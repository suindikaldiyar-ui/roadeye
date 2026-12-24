// Живое видео с регистратора скорой для сайта. Ключи и токены остаются на сервере.
// API-клиент общий с воркером camera-bridge: у них один суточный счётчик запросов
// и один одноразовый refresh_token (worker/camera-bridge/.state).

import path from "node:path";
import { mp4FrameSize } from "./mp4";
import { ConfigError, buildConfig, requireApi } from "../../worker/camera-bridge/lib/config.js";
import { Budget, DailyLimitError, NetworkError } from "../../worker/camera-bridge/lib/http.js";
import {
  AuthError,
  CityPointApi,
  TokenManager,
  attrs,
  errorSummary,
  items,
} from "../../worker/camera-bridge/lib/citypoint.js";

/** После отказа по логину/паролю не пробуем снова: частые ошибки могут заблокировать учётку */
const AUTH_COOLDOWN_MS = 15 * 60_000;
/** Поток расходует трафик SIM-карты регистратора — забытая вкладка не должна висеть сутками */
const MAX_SESSION_MS = 30 * 60_000;
/** Данные записи не идут дольше — соединение оборвалось */
const DOWNLOAD_STALL_MS = 15_000;

export class CameraError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Регистратор выключен вместе с машиной — есть смысл подождать и повторить */
    readonly offline = false
  ) {
    super(message);
  }
}

/** Ответ apiFetch в режиме потока (в JS-клиенте эти поля добавляются по ходу) */
interface VideoResponse {
  status: number;
  headers: Headers;
  body?: ReadableStream<Uint8Array> | null;
  readText?: () => Promise<string>;
  cancel?: () => void;
}

/** Запись с регистратора, сохранённая на сервере поставщика */
export interface Recording {
  id: string;
  /** Начало события, UTC */
  at: string;
  type: string;
  lat: number | null;
  lng: number | null;
}

/** Список записей меняется редко, а запросов в сутки ограниченное число */
const LIST_TTL_MS = 5 * 60_000;
export const MAX_RECORDING_DAYS = 30;
const RECORDING_ID = /^\d+\.video_event$/;
/**
 * События дороги. Записи о водителе (ремень, телефон, зевота) на сайт не попадают ни в списке,
 * ни по прямой ссылке. Но и у события дороги запись бывает из салона — см. MAX_ROAD_ASPECT.
 */
const ROAD_EVENT = /distance|collision|lane|pedestrian|road_sign/i;
const isRoadEvent = (type: string) => ROAD_EVENT.test(type) && !/driver/i.test(type);

/**
 * Камера дороги пишет 2592×1920 (4:3), камера салона — 1920×1080 (16:9). В салоне видны лица
 * бригады, поэтому такие записи отсекаем на сервере, до отправки в браузер.
 */
const MAX_ROAD_ASPECT = 1.5;

interface CameraState {
  api: CityPointApi | null;
  /** Закрыть текущий поток: одновременно открыт только один, новый зритель забирает его */
  closeActive: (() => void) | null;
  blockedUntil: number;
  lastError: string | null;
  offline: boolean;
  recordings?: { days: number; loadedAt: number; list: Recording[] };
  /** Завершится, когда скачается последняя запись в очереди */
  downloads?: Promise<void>;
}

// globalThis: маршруты собираются в разные бандлы, а состояние нужно одно
const holder = globalThis as typeof globalThis & { __roadeyeCamera?: CameraState };
const state: CameraState = (holder.__roadeyeCamera ??= {
  api: null,
  closeActive: null,
  blockedUntil: 0,
  lastError: null,
  offline: false,
});

function config() {
  const cfg = buildConfig();
  // после сборки код лежит в .next, поэтому папку воркера считаем от корня проекта
  cfg.stateDir = path.resolve("worker/camera-bridge", process.env.STATE_DIR?.trim() || ".state");
  requireApi(cfg, { password: true });
  const missing: string[] = [];
  if (!cfg.vehicleId) missing.push("VEHICLE_ID");
  if (!cfg.channel) missing.push("CHANNEL");
  if (missing.length) throw new ConfigError(`Не заданы переменные: ${missing.join(", ")}`);
  return cfg;
}

/** Готова ли живая камера; к API не обращается */
export function cameraStatus(): { ready: boolean; error: string | null; offline: boolean } {
  try {
    config();
  } catch (err) {
    return { ready: false, error: err instanceof Error ? err.message : String(err), offline: false };
  }
  return {
    ready: Date.now() >= state.blockedUntil,
    error: state.lastError,
    offline: state.offline,
  };
}

function explain(err: unknown, what: string): CameraError {
  if (err instanceof CameraError) return err;
  if (err instanceof ConfigError) return new CameraError(err.message, 503);
  if (err instanceof DailyLimitError) {
    return new CameraError("Суточный лимит запросов к API исчерпан, продолжить можно завтра.", 429);
  }
  if (err instanceof AuthError) {
    state.blockedUntil = Date.now() + AUTH_COOLDOWN_MS;
    return new CameraError(
      `API не принял логин или пароль (${err.message}). Следующая попытка — через 15 минут.`,
      502
    );
  }
  if (err instanceof NetworkError) {
    console.error(`[camera] ${what}:`, err.message);
    return new CameraError(`${what}: сервер Сункара не отвечает, попробуйте позже.`, 502);
  }
  return new CameraError(`${what}: ${err instanceof Error ? err.message : String(err)}`, 502);
}

function connect() {
  const cfg = config();
  if (Date.now() < state.blockedUntil) {
    throw new CameraError(state.lastError ?? "Камера временно недоступна.", 503);
  }
  // instanceof, а не !state.api: после горячей перезагрузки кода в памяти остаётся старый клиент
  if (!(state.api instanceof CityPointApi)) {
    const budget = new Budget({
      stateDir: cfg.stateDir,
      dailyLimit: cfg.api.dailyLimit,
      reserve: cfg.api.dailyReserve,
    });
    state.api = new CityPointApi(cfg, budget, new TokenManager(cfg, budget));
  }
  return { cfg, api: state.api };
}

/** Записи за последние дни, новые первыми */
export async function listRecordings(days: number): Promise<Recording[]> {
  const cached = state.recordings;
  if (cached?.days === days && Date.now() - cached.loadedAt < LIST_TTL_MS) return cached.list;
  try {
    const { cfg, api } = connect();
    const to = new Date();
    const from = new Date(to.getTime() - days * 24 * 3600_000);
    // по 500 на страницу; старые идут первыми, поэтому недочитать хвост — потерять свежие записи
    const evidence: any[] = [];
    for (let page = 0; page < 10; page++) {
      const body = await api.videoEvidence(cfg.vehicleId, from, to, evidence.length);
      const part = items(body);
      evidence.push(...part);
      if (!part.length || evidence.length >= Number(body?.meta?.total_count ?? 0)) break;
    }
    const events = new Map<string, Record<string, any>>(
      items(await api.historyEvents(cfg.vehicleId, from, to)).map((e: any) => [String(e.id), attrs(e)])
    );
    const list: Recording[] = [];
    for (const item of evidence) {
      const event = events.get(String(item.id));
      if (!attrs(item).VideoUrl || !event || !RECORDING_ID.test(String(item.id))) continue;
      if (!isRoadEvent(String(event.Type ?? ""))) continue;
      list.push({
        id: String(item.id),
        at: event.BeginRecordDate,
        type: String(event.Type ?? ""),
        lat: event.BeginCoords?.Lat ?? null,
        lng: event.BeginCoords?.Lon ?? null,
      });
    }
    list.sort((a, b) => b.at.localeCompare(a.at));
    state.recordings = { days, loadedAt: Date.now(), list };
    return list;
  } catch (err) {
    throw explain(err, "Не удалось получить список записей");
  }
}

/** Файл записи MP4 */
/**
 * Очередь на скачивание: несколько записей сразу сервер Сункара не успевает отдать,
 * и все они обрываются по таймауту. По одной приходят примерно за 10 секунд.
 */
async function enterQueue(signal: AbortSignal): Promise<() => void> {
  const before = state.downloads;
  let leave!: () => void;
  state.downloads = new Promise((resolve) => (leave = resolve));
  await before;
  if (signal.aborted) {
    leave();
    throw new CameraError("Запрос отменён.", 499);
  }
  return leave;
}

/** Тело ответа целиком. Если данные перестали идти, соединение рвём, а не ждём вечно */
async function readAll(res: VideoResponse): Promise<Buffer> {
  const reader = res.body!.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    let timer: NodeJS.Timeout | undefined;
    const stalled = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new CameraError("Сервер камеры перестал отдавать запись.", 504)),
        DOWNLOAD_STALL_MS
      );
    });
    try {
      const { done, value } = await Promise.race([reader.read(), stalled]);
      if (done) return Buffer.concat(chunks);
      chunks.push(value);
    } catch (err) {
      res.cancel?.();
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function openRecording(
  id: string,
  signal: AbortSignal
): Promise<Buffer> {
  let leave: (() => void) | undefined;
  try {
    // список общий для всех маршрутов; после перезапуска сервера он ещё не загружен
    const known = (list?: Recording[]) => list?.some((r) => r.id === id) ?? false;
    if (!known(state.recordings?.list) && !known(await listRecordings(MAX_RECORDING_DAYS))) {
      throw new CameraError("Среди записей дороги такой нет.", 404);
    }
    const { cfg, api } = connect();
    leave = await enterQueue(signal);
    const res: VideoResponse = await api.openEvidence(cfg.vehicleId, id);
    const type = res.headers.get("content-type") ?? "";
    if (res.status !== 200 || !type.startsWith("video/") || !res.body) {
      const text = (await res.readText?.()) ?? "";
      if (res.status === 404) throw new CameraError("Этой записи на сервере уже нет.", 404);
      throw new CameraError(`API ответил HTTP ${res.status}: ${errorSummary(text)}`, 502);
    }
    signal.addEventListener("abort", () => res.cancel?.(), { once: true });
    const file = await readAll(res);
    const size = mp4FrameSize(file);
    if (!size || size.width / size.height > MAX_ROAD_ASPECT) {
      throw new CameraError("Запись не с камеры дороги, пропущена.", 422);
    }
    return file;
  } catch (err) {
    throw explain(err, "Не удалось открыть запись");
  } finally {
    leave?.();
  }
}

/** Открывает поток FLV. signal — браузер закрыл страницу */
export async function openCamera(signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  try {
    const { cfg, api } = connect();
    const res: VideoResponse = await api.openVideo(cfg.vehicleId, cfg.channel);
    const type = res.headers.get("content-type") ?? "";
    if (res.status !== 200 || /json|text|html/i.test(type) || !res.body) {
      if (res.status === 503) {
        res.cancel?.();
        throw new CameraError(
          "Регистратор не на связи: машина заглушена или вне зоны сети.",
          503,
          true
        );
      }
      const text = (await res.readText?.()) ?? "";
      if (res.status === 404) {
        throw new CameraError("Машина или канал не найдены: проверьте VEHICLE_ID и CHANNEL.", 404);
      }
      throw new CameraError(`API ответил HTTP ${res.status}: ${errorSummary(text)}`, 502);
    }

    state.closeActive?.();
    const close = () => {
      clearTimeout(timer);
      if (state.closeActive === close) state.closeActive = null;
      res.cancel?.();
    };
    const timer = setTimeout(() => {
      state.lastError = "Прошло 30 минут, поток отключён, чтобы не тратить трафик. Подключитесь снова.";
      close();
    }, MAX_SESSION_MS);
    state.closeActive = close;
    if (signal.aborted) close();
    else signal.addEventListener("abort", close, { once: true });

    state.lastError = null;
    state.offline = false;
    return res.body;
  } catch (err) {
    const error = explain(err, "Не удалось открыть камеру");
    state.lastError = error.message;
    state.offline = error.offline;
    throw error;
  }
}
