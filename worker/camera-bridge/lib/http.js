import { setTimeout as sleep } from "node:timers/promises";
import { log } from "./log.js";
import { readJson, writeJson } from "./state.js";

const L = log("api");

const WINDOW_MS = 10_000;
/** Лимиты частоты из документации: запросов за 10 с */
const WINDOW_LIMITS = { standard: 30, dict: 30, history: 40 };
/** Пауза перед повтором при 429 и недоступности сервера (рекомендация поставщика: 2–3–10 с) */
const RETRY_DELAYS_MS = [2000, 3000, 10_000];
const MAX_RETRY_AFTER_MS = 120_000;

export class DailyLimitError extends Error {
  constructor(used, cap, resumeAt) {
    super(`суточный лимит API исчерпан (${used}/${cap}), пауза до ${resumeAt.toISOString()}`);
    this.resumeAt = resumeAt;
  }
}

export class NetworkError extends Error {}

/** Сутки считаем по UTC [проверить у поставщика] */
const utcDay = () => new Date().toISOString().slice(0, 10);

function nextUtcDay() {
  const d = new Date();
  d.setUTCHours(24, 1, 0, 0);
  return d;
}

/**
 * Учёт запросов: окно 10 с на группу методов + суточный счётчик.
 * Счётчик лежит в STATE_DIR/daily.json и перечитывается перед каждым запросом,
 * поэтому его видят и боевой воркер, и параллельный запуск --check, и перезапуски.
 * В счётчик идут все запросы, включая oauth/token.
 */
export class Budget {
  constructor({ stateDir, dailyLimit, reserve = 0 }) {
    this.stateDir = stateDir;
    this.dailyLimit = dailyLimit;
    this.cap = Math.max(1, dailyLimit - reserve);
    this.windows = Object.fromEntries(Object.keys(WINDOW_LIMITS).map((k) => [k, []]));
  }

  usedToday() {
    const s = readJson(this.stateDir, "daily.json", {});
    return s.day === utcDay() ? s.count : 0;
  }

  async take(bucket = "standard") {
    const times = this.windows[bucket] ?? this.windows.standard;
    const max = WINDOW_LIMITS[bucket] ?? WINDOW_LIMITS.standard;
    for (;;) {
      const now = Date.now();
      while (times.length && now - times[0] >= WINDOW_MS) times.shift();
      if (times.length < max) break;
      await sleep(WINDOW_MS - (now - times[0]) + 50);
    }
    const used = this.usedToday();
    if (used >= this.cap) throw new DailyLimitError(used, this.cap, nextUtcDay());
    writeJson(this.stateDir, "daily.json", { day: utcDay(), count: used + 1 });
    times.push(Date.now());
  }
}

function retryAfterMs(headers) {
  const v = headers.get("retry-after");
  if (!v) return 0;
  const sec = Number(v);
  const ms = Number.isFinite(sec) ? sec * 1000 : Date.parse(v) - Date.now();
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS) : 0;
}

export function describeError(err) {
  if (err?.name === "AbortError" || err?.name === "TimeoutError") return "таймаут";
  return err?.cause?.code ?? err?.cause?.message ?? err?.message ?? String(err);
}

const pathOf = (url) => {
  try {
    return new URL(url).pathname;
  } catch {
    return "(url)";
  }
};

/**
 * Запрос к API с учётом лимитов и повторами при 429 / 5xx / сетевых ошибках.
 * stream=false → тело читается целиком в res.text;
 * stream=true  → res.body (ReadableStream), res.readText(), res.cancel().
 * Прочие статусы (4xx) возвращаются вызывающему как есть, без повторов.
 */
export async function apiFetch(budget, url, opts = {}) {
  const {
    method = "GET",
    headers = {},
    body,
    bucket = "standard",
    retry = true,
    retryOn503 = true,
    stream = false,
    timeoutMs = 20_000,
    /** Сколько раз повторять при сбое; каждый повтор тратит суточный лимит */
    retries = RETRY_DELAYS_MS.length,
  } = opts;

  for (let attempt = 0; ; attempt++) {
    await budget.take(bucket);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      const r = await fetch(url, { method, headers, body, signal: controller.signal });
      res = { status: r.status, ok: r.ok, headers: r.headers, url: r.url, redirected: r.redirected };
      if (stream) {
        clearTimeout(timer);
        res.body = r.body;
        res.cancel = () => controller.abort();
        res.readText = async () => {
          const t = setTimeout(() => controller.abort(), 10_000);
          try {
            return await r.text();
          } catch {
            return "";
          } finally {
            clearTimeout(t);
          }
        };
      } else {
        res.text = await r.text();
        clearTimeout(timer);
      }
    } catch (err) {
      clearTimeout(timer);
      if (retry && attempt < retries) {
        L.warn(`${method} ${pathOf(url)}: ${describeError(err)} — повтор через ${RETRY_DELAYS_MS[attempt] / 1000} с`);
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      throw new NetworkError(`${method} ${pathOf(url)}: ${describeError(err)}`);
    }

    const retryable = res.status === 429 || (res.status >= 500 && (res.status !== 503 || retryOn503));
    if (retryable && retry && attempt < retries) {
      const wait = Math.max(RETRY_DELAYS_MS[attempt], retryAfterMs(res.headers));
      L.warn(`${method} ${pathOf(url)}: HTTP ${res.status} — повтор через ${Math.round(wait / 1000)} с`);
      res.cancel?.();
      await sleep(wait);
      continue;
    }
    return res;
  }
}
