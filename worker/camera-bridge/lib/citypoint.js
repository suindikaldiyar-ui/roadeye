// Клиент API телематики v2.1 (Сункар МС / CityPoint): OAuth2 и нужные RoadEye методы.
// См. docs/telematics-api.md. Пункты [проверить] — места, где дока не даёт точного ответа.

import { apiFetch } from "./http.js";
import { addSecret, log, removeSecret } from "./log.js";
import { readJson, writeJson } from "./state.js";

const L = log("auth");
const JSON_ACCEPT = "application/vnd.api+json, application/json";

/** 400/401 от oauth/token: неверные ключи, логин/пароль или протухший refresh_token */
export class AuthError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Payload JWT без проверки подписи — нужен только user_id */
export function decodeJwt(token) {
  try {
    return JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

/** Короткое описание ошибки из тела ответа (OAuth, JSON API или текст) */
export function errorSummary(text) {
  try {
    const j = JSON.parse(text);
    if (Array.isArray(j.errors)) {
      return j.errors.map((e) => [e.status, e.title, e.detail].filter(Boolean).join(" ")).join("; ");
    }
    const parts = [j.error, j.error_description ?? j.message ?? j.hint].filter(Boolean);
    if (parts.length) return parts.join(": ");
  } catch {
    // не JSON
  }
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "(пустой ответ)";
}

/** Ресурсы из ответа JSON API: { data: [...] } | { data: {...} } | [...] */
export function items(body) {
  if (Array.isArray(body)) return body;
  if (Array.isArray(body?.data)) return body.data;
  return body?.data ? [body.data] : [];
}

export const attrs = (item) => item?.attributes ?? item ?? {};

/** Кодирование по RFC 3986: encodeURIComponent не трогает ! ' ( ) *, а дока требует кодировать скобки */
export function rfc3986(s) {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Дата в формате API: YYYY-MM-DDTHH:MM:SSZ (без миллисекунд) */
export const isoSeconds = (d) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

/**
 * POST {URL}/v2.1/oauth/token. params — grant_type и поля для него.
 * 400/401 → AuthError (без повторов); прочие ошибки — ApiError / NetworkError.
 */
export async function requestToken(cfg, budget, params, { retry = true } = {}) {
  const body = new URLSearchParams({
    client_id: cfg.api.clientId,
    client_secret: cfg.api.clientSecret,
    scope: "",
    ...params,
  });
  const res = await apiFetch(budget, `${cfg.api.baseUrl}/v2.1/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: body.toString(),
    retry,
  });
  if (res.status === 400 || res.status === 401) {
    throw new AuthError(`HTTP ${res.status}: ${errorSummary(res.text)}`, res.status);
  }
  if (!res.ok) throw new ApiError(res.status, `oauth/token: HTTP ${res.status}: ${errorSummary(res.text)}`);

  let data;
  try {
    data = JSON.parse(res.text);
  } catch {
    throw new ApiError(res.status, "oauth/token: ответ не JSON");
  }
  if (!data?.access_token) throw new ApiError(res.status, "oauth/token: в ответе нет access_token");
  addSecret(data.access_token);
  addSecret(data.refresh_token);
  return data;
}

/**
 * Токены боевого режима: password grant → дальше refresh_token.
 * refresh_token одноразовый и живёт до года — новую пару сразу сохраняем в STATE_DIR/auth.json,
 * чтобы после перезапуска не входить по паролю (поставщик просит использовать пароль как можно реже).
 */
export class TokenManager {
  constructor(cfg, budget) {
    this.cfg = cfg;
    this.budget = budget;
    this.accessToken = null;
    this.expiresAt = 0;
    this.userId = null;
    this.pending = null;
  }

  async token() {
    if (this.accessToken && Date.now() < this.expiresAt) return this.accessToken;
    this.pending ??= this.obtain().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  /** Вызывается при 401 на обычном запросе: следующий token() получит новый */
  invalidate(token) {
    if (token === this.accessToken) this.expiresAt = 0;
  }

  async obtain() {
    const saved = readJson(this.cfg.stateDir, "auth.json", {});
    if (saved.refreshToken) {
      addSecret(saved.refreshToken);
      try {
        const data = await requestToken(this.cfg, this.budget, {
          grant_type: "refresh_token",
          refresh_token: saved.refreshToken,
        });
        return this.accept(data, "refresh_token");
      } catch (err) {
        if (!(err instanceof AuthError)) throw err;
        L.warn(`refresh_token не принят (${err.message}) — вход по логину и паролю`);
        writeJson(this.cfg.stateDir, "auth.json", {});
      }
    }
    const data = await requestToken(this.cfg, this.budget, {
      grant_type: "password",
      username: this.cfg.api.username,
      password: this.cfg.api.password,
    });
    return this.accept(data, "password");
  }

  accept(data, how) {
    const userId = decodeJwt(data.access_token)?.user_id;
    if (!userId) throw new AuthError("в access_token нет user_id", 0);

    if (data.refresh_token) {
      writeJson(this.cfg.stateDir, "auth.json", { refreshToken: data.refresh_token, savedAt: new Date().toISOString() });
    }
    if (this.accessToken) removeSecret(this.accessToken);
    this.accessToken = data.access_token;
    this.userId = userId;
    const ttl = Number(data.expires_in) || 300;
    // обновляем за 30 с до истечения
    this.expiresAt = Date.now() + Math.max(10, ttl - 30) * 1000;

    const msg = `токен получен (${how}), действует ${ttl} с`;
    if (how === "password") L.info(msg);
    else L.debug(msg);
    return this.accessToken;
  }
}

/**
 * Методы API. auth — { token(), invalidate(token), userId }:
 * TokenManager в боевом режиме или статичный токен в --check.
 */
export class CityPointApi {
  constructor(cfg, budget, auth) {
    this.baseUrl = cfg.api.baseUrl;
    this.budget = budget;
    this.auth = auth;
    this.prefix = { data: cfg.api.dataPrefix, video: cfg.api.videoPrefix };
  }

  url(group, path, query) {
    const qs = query
      ? `?${Object.entries(query)
          .map(([k, v]) => `${rfc3986(k)}=${rfc3986(String(v))}`)
          .join("&")}`
      : "";
    return `${this.baseUrl}${this.prefix[group]}/user/${rfc3986(String(this.auth.userId))}${path}${qs}`;
  }

  /** Запрос с Bearer; на 401 — один повтор со свежим токеном */
  async call(group, path, { query, accept = JSON_ACCEPT, bucket = "standard", ...opts } = {}) {
    for (let attempt = 0; ; attempt++) {
      const token = await this.auth.token();
      const res = await apiFetch(this.budget, this.url(group, path, query), {
        headers: { Authorization: `Bearer ${token}`, Accept: accept },
        bucket,
        ...opts,
      });
      if (res.status === 401 && attempt === 0) {
        res.cancel?.();
        this.auth.invalidate(token);
        continue;
      }
      return res;
    }
  }

  async json(group, path, opts) {
    const res = await this.call(group, path, opts);
    if (!res.ok) throw new ApiError(res.status, `${path}: HTTP ${res.status}: ${errorSummary(res.text)}`);
    try {
      return JSON.parse(res.text);
    } catch {
      throw new ApiError(res.status, `${path}: ответ не JSON`);
    }
  }

  carsStates() {
    return this.json("data", "/cars/states");
  }

  videoRecorders() {
    return this.json("video", "/videoRecorders");
  }

  videoChannels(carId) {
    return this.json("video", `/cars/${rfc3986(String(carId))}/videoChannels`);
  }

  /** Точки GPS с RecordDate >= since (по возрастанию времени) */
  historyFull(carId, since) {
    return this.json("data", `/cars/${rfc3986(String(carId))}/history/full`, {
      bucket: "history",
      query: {
        "filter[histState]": `gte(RecordDate,${isoSeconds(since)})`,
        with_total_count: "false",
        "page[limit]": "2000",
      },
    });
  }

  /** События ТС за период (до 31 дня): тип, время и координаты начала */
  historyEvents(carId, from, to) {
    return this.json("data", `/cars/${rfc3986(String(carId))}/history/events/${isoSeconds(from)}/${isoSeconds(to)}`, {
      bucket: "history",
    });
  }

  /** Записи с регистратора, сохранённые на сервере по событиям; доступны и при выключенной машине */
  videoEvidence(carId, from, to, offset = 0) {
    return this.json(
      "data",
      `/cars/${rfc3986(String(carId))}/history/events/${isoSeconds(from)}/${isoSeconds(to)}/videoEvidence`,
      { bucket: "history", query: { "page[limit]": "500", "page[offset]": String(offset) } }
    );
  }

  /** Файл записи (MP4) */
  openEvidence(carId, eventId) {
    return this.call(
      "data",
      `/cars/${rfc3986(String(carId))}/history/events/${rfc3986(String(eventId))}/videoEvidence/video/download`,
      // запись приходит за 10–20 с, при нагрузке дольше: ждём с запасом, а повторяем только раз
      { accept: "*/*", bucket: "history", stream: true, timeoutMs: 45_000, retries: 1 }
    );
  }

  /**
   * Online-видео (FLV). 303 → fetch сам переходит на видеосервер
   * (Authorization при переходе на другой хост не передаётся).
   * 503 здесь значит «устройство не на связи» — не повторяем, решает вызывающий.
   */
  openVideo(carId, channelId) {
    return this.call("video", `/cars/${rfc3986(String(carId))}/videoChannels/${rfc3986(String(channelId))}/video`, {
      // в документации video/flv, но сервер Сункар МС отвечает на него 406 (проверено 23.12.2026)
      accept: "*/*",
      stream: true,
      retryOn503: false,
    });
  }
}

/** id машины в carState [проверить]: связь car, поле CarId или id самого ресурса */
export function carIdOf(item) {
  const a = attrs(item);
  return item?.relationships?.car?.data?.id ?? a.CarId ?? a.CarID ?? a.car_id ?? item?.id;
}
