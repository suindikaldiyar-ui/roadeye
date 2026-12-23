// Общая часть боевого и демо-режима: фильтр скорости и последовательная отправка кадров в /api/analyze.

import { setTimeout as sleep } from "node:timers/promises";
import { log } from "./log.js";

const L = log("analyze");
const RETRY_DELAYS_MS = [5000, 15_000];
const MAX_QUEUE = 100;
/** Как у /capture: запасной адрес, используется, только если геокодер ничего не вернул */
const FALLBACK_ADDRESS = "Маршрут (авто)";

export const hhmmss = (t) => new Date(t).toLocaleTimeString("ru-RU", { hour12: false });

function where(frame) {
  const speed = Number.isFinite(frame.speedKmh) ? `${Math.round(frame.speedKmh)} км/ч` : "скорость ?";
  return `кадр ${hhmmss(frame.t)} · ${speed} · ${frame.lat.toFixed(5)},${frame.lon.toFixed(5)}`;
}

/** Тот же запрос, что делает /capture; вместо cookie входа — токен воркера */
async function postAnalyze(url, workerToken, frame) {
  const body = JSON.stringify({
    imageBase64: frame.jpeg.toString("base64"),
    mimeType: "image/jpeg",
    latitude: Number(frame.lat.toFixed(6)),
    longitude: Number(frame.lon.toFixed(6)),
    address: FALLBACK_ADDRESS,
  });

  for (let attempt = 0; ; attempt++) {
    let status = 0;
    let message;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${workerToken}` },
        body,
        signal: AbortSignal.timeout(90_000),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      status = res.status;
      message = `HTTP ${res.status}${data.error ? `: ${data.error}` : ""}`;
    } catch (err) {
      message = err?.name === "TimeoutError" ? "таймаут" : (err?.cause?.code ?? err?.message);
    }
    const retryable = status === 0 || status === 429 || status >= 500;
    if (!retryable || attempt >= RETRY_DELAYS_MS.length) throw new Error(message);
    L.warn(`${message} — повтор через ${RETRY_DELAYS_MS[attempt] / 1000} с`);
    await sleep(RETRY_DELAYS_MS[attempt]);
  }
}

/** Проверка, что Next-сервер отвечает (любой HTTP-ответ, даже 405, — значит жив) */
export async function analyzeReachable(url) {
  try {
    await fetch(url, { method: "GET", signal: AbortSignal.timeout(5000) });
    return true;
  } catch {
    return false;
  }
}

export class Pipeline {
  constructor(cfg) {
    this.cfg = cfg;
    this.queue = [];
    this.busy = false;
    this.waiters = [];
    this.stats = { parked: 0, sent: 0, failed: 0, saved: 0, dropped: 0 };
  }

  /** frame: { t, jpeg, lat, lon, speedKmh } */
  submit(frame) {
    // стоянка (или скорость неизвестна) — не тратим ИИ и не плодим дубли одного места
    if (!(frame.speedKmh >= this.cfg.minSpeedKmh)) {
      this.stats.parked++;
      L.info(`${where(frame)} → пропущен: скорость ниже ${this.cfg.minSpeedKmh} км/ч`);
      return;
    }
    this.queue.push(frame);
    if (this.queue.length > MAX_QUEUE) {
      this.queue.shift();
      this.stats.dropped++;
      L.warn("очередь на ИИ переполнена — самый старый кадр отброшен");
    }
    void this.run();
  }

  async run() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length) {
        const frame = this.queue.shift();
        try {
          const data = await postAnalyze(this.cfg.analyzeUrl, this.cfg.workerToken, frame);
          this.stats.sent++;
          const saved = Number(data.saved) || 0;
          this.stats.saved += saved;
          const found = Array.isArray(data.defects) ? data.defects : [];
          // какая модель ответила: /api/analyze переключается на запасную при ошибке основной
          const by = data.provider ? ` [${data.provider}${data.fallback ? ", запасной" : ""}]` : "";
          L.info(
            saved
              ? `${where(frame)} → сохранено ${saved}: ${found.map((d) => `${d.type}/${d.severity} ${d.confidence}`).join(", ")}${by}`
              : `${where(frame)} → дефектов нет${by}`
          );
        } catch (err) {
          this.stats.failed++;
          L.error(`${where(frame)} → не отправлен: ${err.message}`);
        }
      }
    } finally {
      this.busy = false;
      this.waiters.splice(0).forEach((resolve) => resolve());
    }
  }

  /** Дождаться, пока очередь опустеет */
  drain() {
    return this.busy || this.queue.length ? new Promise((resolve) => this.waiters.push(resolve)) : Promise.resolve();
  }
}
