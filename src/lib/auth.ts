// Простой вход для пилота: один пароль на всех (DASHBOARD_PASSWORD) + подписанная cookie.
// Только Web Crypto — работает и в middleware (edge), и в маршрутах (nodejs).

export const SESSION_COOKIE = "roadeye_session";
export const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60;

const TOKEN_VERSION = "v1";
const MIN_SECRET_LENGTH = 32;
const encoder = new TextEncoder();

export interface AuthEnv {
  password: string;
  secret: string;
  workerToken: string;
  /** Чего не хватает, чтобы вход работал (пусто — всё настроено) */
  problems: string[];
}

export function authEnv(): AuthEnv {
  const password = process.env.DASHBOARD_PASSWORD ?? "";
  const secret = process.env.AUTH_SECRET ?? "";
  const workerToken = process.env.WORKER_TOKEN ?? "";
  const problems: string[] = [];
  if (!password) problems.push("DASHBOARD_PASSWORD");
  if (secret.length < MIN_SECRET_LENGTH) {
    problems.push(`AUTH_SECRET (не короче ${MIN_SECRET_LENGTH} символов)`);
  }
  return { password, secret, workerToken, problems };
}

function base64url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const b of new Uint8Array(bytes)) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return base64url(await crypto.subtle.sign("HMAC", key, encoder.encode(data)));
}

/** Сравнение за постоянное время: сравниваем SHA-256, чтобы не выдать и длину */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/** Значение cookie: v1.<срок действия, unix-секунды>.<HMAC> */
export async function createSessionToken(secret: string): Promise<string> {
  const payload = `${TOKEN_VERSION}.${Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SEC}`;
  return `${payload}.${await hmac(secret, payload)}`;
}

export async function verifySessionToken(
  token: string | undefined,
  secret: string
): Promise<boolean> {
  if (!token || secret.length < MIN_SECRET_LENGTH) return false;
  const [version, exp, sig] = token.split(".");
  if (version !== TOKEN_VERSION || !exp || !sig) return false;
  const expiresAt = Number(exp);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now() / 1000) return false;
  return safeEqual(sig, await hmac(secret, `${version}.${exp}`));
}

/**
 * Кто делает запрос: "session" — вошедший пользователь, "worker" — camera-bridge
 * с Authorization: Bearer <WORKER_TOKEN>, null — никто.
 */
export async function requestIdentity(
  sessionCookie: string | undefined,
  authorization: string | null,
  env: AuthEnv = authEnv()
): Promise<"session" | "worker" | null> {
  if (await verifySessionToken(sessionCookie, env.secret)) return "session";
  const bearer = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (bearer && env.workerToken && (await safeEqual(bearer, env.workerToken))) {
    return "worker";
  }
  return null;
}

/** Главная страница администратора */
export const ADMIN_PATH = "/admin";

/** Куда вернуть после входа: только внутренние пути, без петли на /login и без /api */
export function safeNextPath(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/")) return ADMIN_PATH;
  if (value.startsWith("//") || value.startsWith("/\\")) return ADMIN_PATH;
  // адрес уходит в заголовок Location: ничего, кроме обычных символов ссылки
  if (!/^[\w\-./?=&%]+$/.test(value)) return ADMIN_PATH;
  if (value === "/" || value.startsWith("/login") || value.startsWith("/api")) return ADMIN_PATH;
  return value;
}

/**
 * Переход относительным адресом. NextResponse.redirect требует полный, а за nginx сервер
 * знает себя как localhost:3000 — и отправил бы туда же браузер посетителя.
 */
export function redirectTo(path: string): Response {
  return new Response(null, { status: 303, headers: { Location: path } });
}
