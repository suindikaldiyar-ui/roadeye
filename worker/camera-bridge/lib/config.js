import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addSecret } from "./log.js";

export const WORKER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(WORKER_DIR, "..", "..");

/** Код выхода «ошибка конфигурации»: pm2 не перезапускает воркер с этим кодом (stop_exit_codes) */
export const EXIT_CONFIG = 78;

export class ConfigError extends Error {}

/**
 * Переменные окружения: реальное окружение > worker/camera-bridge/.env.local > .env.local в корне.
 * process.loadEnvFile не перезаписывает уже заданные переменные.
 */
export function loadEnv() {
  for (const file of [path.join(WORKER_DIR, ".env.local"), path.join(REPO_ROOT, ".env.local")]) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

function str(name, fallback = "") {
  const v = process.env[name];
  return v === undefined || v.trim() === "" ? fallback : v.trim();
}

function num(name, fallback, { min = -Infinity, max = Infinity } = {}) {
  const raw = str(name);
  if (raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new ConfigError(`${name}: ожидалось число, получено «${raw}»`);
  return Math.min(max, Math.max(min, n));
}

function prefix(name, fallback) {
  const p = str(name, fallback).replace(/\/+$/, "");
  return p.startsWith("/") ? p : `/${p}`;
}

/** Множитель Velocity → км/ч. Единицы в доке не указаны [проверить], по умолчанию км/ч */
const VELOCITY_FACTORS = { kmh: 1, ms: 3.6, knots: 1.852 };

export function buildConfig() {
  const velocityUnit = str("VELOCITY_UNIT", "kmh");
  if (!VELOCITY_FACTORS[velocityUnit]) {
    throw new ConfigError(`VELOCITY_UNIT: допустимо kmh | ms | knots, получено «${velocityUnit}»`);
  }

  const cfg = {
    api: {
      baseUrl: str("CITYPOINT_API_URL").replace(/\/+$/, ""),
      clientId: str("CITYPOINT_CLIENT_ID"),
      clientSecret: str("CITYPOINT_CLIENT_SECRET"),
      username: str("CITYPOINT_USERNAME"),
      password: str("CITYPOINT_PASSWORD"),
      // В доке встречаются оба префикса; у Сункар МС оба раздела отвечают на /v2.1 (--check 23.12.2026)
      dataPrefix: prefix("CITYPOINT_DATA_PREFIX", "/v2.1"),
      videoPrefix: prefix("CITYPOINT_VIDEO_PREFIX", "/v2.1"),
      dailyLimit: num("CITYPOINT_DAILY_LIMIT", 500, { min: 1 }),
      // Запас, который боевой режим не трогает (на --check и ручные запросы)
      dailyReserve: num("CITYPOINT_DAILY_RESERVE", 50, { min: 0 }),
    },
    vehicleId: str("VEHICLE_ID"),
    channel: str("CHANNEL"),
    intervalSec: num("INTERVAL_SEC", 15, { min: 2 }),
    // Поставщик просит историю не чаще раза в 300 с — меньше не даём
    historyIntervalSec: num("HISTORY_INTERVAL_SEC", 300, { min: 300 }),
    minSpeedKmh: num("MIN_SPEED_KMH", 5, { min: 0 }),
    velocityFactor: VELOCITY_FACTORS[velocityUnit],
    velocityUnit,
    maxGpsGapSec: num("MAX_GPS_GAP_SEC", 60, { min: 5 }),
    videoLatencySec: num("VIDEO_LATENCY_SEC", 2, { min: 0 }),
    frameMaxAgeSec: num("FRAME_MAX_AGE_SEC", 900, { min: 300 }),
    frameMaxWidth: num("FRAME_MAX_WIDTH", 1280, { min: 320 }),
    analyzeUrl: str("ANALYZE_URL", "http://localhost:3000/api/analyze"),
    // Authorization: Bearer для /api/analyze — без него сайт ответит 401
    workerToken: str("WORKER_TOKEN"),
    ffmpegPath: str("FFMPEG_PATH", "ffmpeg"),
    stateDir: path.resolve(WORKER_DIR, str("STATE_DIR", ".state")),
    logLevel: str("LOG_LEVEL", "info"),
  };

  addSecret(cfg.api.clientSecret);
  addSecret(cfg.api.password);
  addSecret(cfg.workerToken);
  return cfg;
}

/** Нужен везде, где кадры уходят в /api/analyze (боевой и демо-режим) */
export function requireWorkerToken(cfg) {
  if (!cfg.workerToken) {
    throw new ConfigError("Не задан WORKER_TOKEN — тот же, что в переменных окружения сайта (.env.local)");
  }
}

/** Проверка адреса API: только HTTPS (http — лишь для localhost в тестах) и не сервер CityPoint */
function checkBaseUrl(baseUrl) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new ConfigError(`CITYPOINT_API_URL: некорректный адрес`);
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !local) {
    throw new ConfigError("CITYPOINT_API_URL: API работает только по HTTPS");
  }
  // docs/telematics-api.md: ключи выданы Сункар МС, на сервер CityPoint их не отправлять
  if (/(^|\.)citypoint\.ru$/i.test(url.hostname)) {
    throw new ConfigError(
      "CITYPOINT_API_URL указывает на сервер CityPoint, а ключи выданы Сункар МС (https://api.suncarms.kz) — запрос не отправлен"
    );
  }
}

export function requireApi(cfg, { password = false } = {}) {
  const missing = [];
  if (!cfg.api.baseUrl) missing.push("CITYPOINT_API_URL");
  if (!cfg.api.clientId) missing.push("CITYPOINT_CLIENT_ID");
  if (!cfg.api.clientSecret) missing.push("CITYPOINT_CLIENT_SECRET");
  if (password) {
    if (!cfg.api.username) missing.push("CITYPOINT_USERNAME");
    if (!cfg.api.password) missing.push("CITYPOINT_PASSWORD");
  }
  if (missing.length) throw new ConfigError(`Не заданы переменные: ${missing.join(", ")} (.env.local)`);
  checkBaseUrl(cfg.api.baseUrl);
}

export function requireLive(cfg) {
  requireApi(cfg, { password: true });
  requireWorkerToken(cfg);
  const missing = [];
  if (!cfg.vehicleId) missing.push("VEHICLE_ID");
  if (!cfg.channel) missing.push("CHANNEL");
  if (missing.length) {
    throw new ConfigError(
      `Не заданы переменные: ${missing.join(", ")} — посмотрите id машины и канала через --check`
    );
  }
}
