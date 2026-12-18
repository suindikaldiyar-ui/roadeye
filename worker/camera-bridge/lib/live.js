// Боевой режим: FLV-поток → кадр раз в INTERVAL_SEC → ждёт GPS → history/full раз в 300 с →
// привязка по времени → фильтр скорости → /api/analyze.

import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { requireLive } from "./config.js";
import { Budget, DailyLimitError } from "./http.js";
import { addSecret, log } from "./log.js";
import { ApiError, AuthError, CityPointApi, TokenManager, errorSummary, items } from "./citypoint.js";
import { requireFfmpeg, startFrames } from "./ffmpeg.js";
import { GpsTrack } from "./gps.js";
import { Pipeline, analyzeReachable, hhmmss } from "./pipeline.js";

const L = log("live");
const MIN = 60_000;

function fmtDur(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} с`;
  if (s < 3600) return `${Math.round(s / 60)} мин`;
  return `${Math.floor(s / 3600)} ч ${Math.round((s % 3600) / 60)} мин`;
}

/** Пауза после ошибки (не меньше minMs) с понятным сообщением */
function backoffFor(err, minMs, what) {
  let ms;
  let level = "warn";
  let hint = "";
  if (err instanceof DailyLimitError) {
    ms = err.resumeAt.getTime() - Date.now();
  } else if (err instanceof AuthError) {
    // не долбим сервер паролем: частые неудачные входы могут заблокировать учётку
    ms = 30 * MIN;
    level = "error";
    hint = " — проверьте CITYPOINT_CLIENT_* / USERNAME / PASSWORD";
  } else if (err instanceof ApiError && [401, 403, 404].includes(err.status)) {
    ms = 15 * MIN;
    level = "error";
    hint = " — проверьте VEHICLE_ID / CHANNEL и права учётки (--check)";
  } else {
    ms = MIN;
  }
  ms = Math.max(ms, minMs);
  L[level](`${what}: ${err.message}${hint}; следующая попытка через ${fmtDur(ms)}`);
  return ms;
}

export async function runLive(cfg) {
  requireLive(cfg);
  await requireFfmpeg(cfg.ffmpegPath);

  const budget = new Budget({ stateDir: cfg.stateDir, dailyLimit: cfg.api.dailyLimit, reserve: cfg.api.dailyReserve });
  const auth = new TokenManager(cfg, budget);
  const api = new CityPointApi(cfg, budget, auth);
  const track = new GpsTrack({
    maxGapSec: cfg.maxGpsGapSec,
    velocityFactor: cfg.velocityFactor,
    keepSec: cfg.frameMaxAgeSec + 600,
  });
  const pipeline = new Pipeline(cfg);
  const historyMs = cfg.historyIntervalSec * 1000;
  const maxPending = Math.ceil(cfg.frameMaxAgeSec / cfg.intervalSec) + 10;
  const stats = { nofix: 0, expired: 0 };

  const shutdown = new AbortController();
  const pause = (ms) => sleep(ms, undefined, { signal: shutdown.signal }).catch(() => {});
  /** Кадры, ждущие GPS-точек: { t, jpeg } по возрастанию t */
  let pending = [];
  let session = null;

  L.info(
    `старт: ТС ${cfg.vehicleId}, канал ${cfg.channel}, кадр раз в ${cfg.intervalSec} с, история GPS раз в ${cfg.historyIntervalSec} с, ` +
      `порог скорости ${cfg.minSpeedKmh} км/ч (Velocity в ${cfg.velocityUnit})`
  );
  L.info(
    `ИИ: ${cfg.analyzeUrl}; лимит API ${cfg.api.dailyLimit}/сутки, запас ${cfg.api.dailyReserve}, использовано сегодня ${budget.usedToday()}`
  );
  if (!(await analyzeReachable(cfg.analyzeUrl))) {
    L.warn(`${cfg.analyzeUrl} не отвечает — кадры будут теряться, пока Next-сервер не запущен`);
  }

  function onFrame(jpeg) {
    // время кадра = момент получения минус задержка живого видео
    const t = Date.now() - cfg.videoLatencySec * 1000;
    pending.push({ t, jpeg });
    if (pending.length > maxPending) {
      pending.shift();
      stats.expired++;
    }
    L.debug(`кадр ${hhmmss(t)} (${Math.round(jpeg.length / 1024)} КБ) ждёт GPS`);
  }

  async function streamSession() {
    const res = await api.openVideo(cfg.vehicleId, cfg.channel);
    const type = res.headers.get("content-type") ?? "";
    if (res.status !== 200 || /json|text|html/i.test(type)) {
      const text = await res.readText();
      throw new ApiError(res.status, `видео: HTTP ${res.status}: ${errorSummary(text)}`);
    }
    if (res.redirected) {
      // в ссылке на видеосервер может быть токен — в логах только хост
      const origin = new URL(res.url).origin;
      addSecret(res.url, `${origin}/…`);
      L.info(`видеопоток открыт (видеосервер ${origin})`);
    } else {
      L.info("видеопоток открыт");
    }

    const started = Date.now();
    let frames = 0;
    let lastFrameAt = started;
    session = startFrames({
      ffmpegPath: cfg.ffmpegPath,
      input: { kind: "stdin", stream: Readable.fromWeb(res.body) },
      intervalSec: cfg.intervalSec,
      maxWidth: cfg.frameMaxWidth,
      onFrame: (jpeg) => {
        frames++;
        lastFrameAt = Date.now();
        onFrame(jpeg);
      },
    });
    // поток «завис» без кадров — закрываем и переподключаемся
    const stallMs = Math.max(MIN, cfg.intervalSec * 4000);
    const watchdog = setInterval(() => {
      if (Date.now() - lastFrameAt > stallMs) {
        L.warn(`нет кадров ${fmtDur(stallMs)} — закрываю поток`);
        session?.stop();
      }
    }, 5000);
    try {
      const { code, stderr } = await session.done;
      if (code !== 0 && stderr && !shutdown.signal.aborted) {
        L.warn(`ffmpeg завершился с кодом ${code}: ${stderr.split("\n").slice(-3).join(" | ")}`);
      }
    } finally {
      clearInterval(watchdog);
      session = null;
      res.cancel();
    }
    return { frames, durationMs: Date.now() - started };
  }

  async function videoLoop() {
    let offlineMs = 0;
    let shortRuns = 0;
    while (!shutdown.signal.aborted) {
      let wait;
      try {
        const { frames, durationMs } = await streamSession();
        offlineMs = 0;
        // каждое переподключение — запрос из суточного лимита: короткие сессии подряд — увеличиваем паузу
        shortRuns = durationMs >= 2 * MIN ? 0 : shortRuns + 1;
        wait = shortRuns === 0 ? 15_000 : Math.min(5 * MIN, 30_000 * 2 ** (shortRuns - 1));
        if (!shutdown.signal.aborted) {
          L.info(`видеопоток закрыт через ${fmtDur(durationMs)}, кадров ${frames}; переподключение через ${fmtDur(wait)}`);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 503) {
          // регистратор не на связи (машина заглушена / вне зоны): 1 → 2 → 4 → 8 → 15 мин
          offlineMs = offlineMs ? Math.min(offlineMs * 2, 15 * MIN) : MIN;
          wait = offlineMs;
          L.info(`регистратор не на связи (503) — следующая попытка через ${fmtDur(wait)}`);
        } else {
          wait = backoffFor(err, 0, "видео");
        }
      }
      await pause(wait);
    }
  }

  function dropExpired() {
    const cutoff = Date.now() - cfg.frameMaxAgeSec * 1000;
    const before = pending.length;
    pending = pending.filter((f) => f.t >= cutoff);
    if (pending.length < before) {
      stats.expired += before - pending.length;
      L.info(`кадров без GPS дольше ${fmtDur(cfg.frameMaxAgeSec * 1000)}: ${before - pending.length} — отброшены`);
    }
  }

  function matchPending() {
    const waiting = [];
    for (const f of pending) {
      const fix = track.locate(f.t);
      if (fix.status === "wait") {
        waiting.push(f);
      } else if (fix.status === "nofix") {
        stats.nofix++;
        L.info(`кадр ${hhmmss(f.t)} пропущен: ${fix.reason}`);
      } else {
        pipeline.submit({ t: f.t, jpeg: f.jpeg, lat: fix.lat, lon: fix.lon, speedKmh: fix.speedKmh });
      }
    }
    pending = waiting;
  }

  async function historyLoop() {
    let wait = historyMs;
    while (!shutdown.signal.aborted) {
      await pause(wait);
      wait = historyMs;
      if (shutdown.signal.aborted) break;
      dropExpired();
      // кадров нет (поток закрыт / машина офлайн) — историю не запрашиваем, бережём лимит
      if (!pending.length) continue;
      try {
        // с запасом назад: точки могут приходить «архивом» с задержкой, дубликаты отсеет GpsTrack
        const since = Math.max(
          pending[0].t - cfg.maxGpsGapSec * 1000 - MIN,
          Date.now() - (cfg.frameMaxAgeSec + 300) * 1000
        );
        const added = track.add(items(await api.historyFull(cfg.vehicleId, new Date(since))));
        matchPending();
        const s = pipeline.stats;
        L.info(
          `GPS +${added} точек · ждут GPS ${pending.length}, без GPS ${stats.nofix}, отброшено ${stats.expired} · ` +
            `в ИИ ${s.sent}, на стоянке ${s.parked}, ошибок ${s.failed}, дефектов сохранено ${s.saved} · ` +
            `API сегодня ${budget.usedToday()}/${cfg.api.dailyLimit}`
        );
      } catch (err) {
        wait = backoffFor(err, historyMs, "история GPS");
      }
    }
  }

  const done = Promise.all([videoLoop(), historyLoop()]);
  return {
    done,
    stop() {
      shutdown.abort();
      session?.stop();
    },
  };
}
