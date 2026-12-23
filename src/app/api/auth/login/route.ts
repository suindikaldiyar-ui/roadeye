import { NextResponse } from "next/server";
import {
  ADMIN_PATH,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SEC,
  authEnv,
  createSessionToken,
  redirectTo,
  safeEqual,
  safeNextPath,
} from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Пауза после неверного пароля — тормозит перебор */
const FAIL_DELAY_MS = 1000;

/** Сайт открыт всем, поэтому перебор пароля ограничиваем: 10 ошибок с адреса за 15 минут */
const MAX_FAILS = 10;
const FAIL_WINDOW_MS = 15 * 60_000;
const fails = new Map<string, { count: number; until: number }>();

function clientAddress(request: Request): string {
  // nginx дописывает настоящий адрес последним, начало заголовка мог прислать сам клиент
  const forwarded = request.headers.get("x-forwarded-for")?.split(",") ?? [];
  return request.headers.get("x-real-ip") ?? forwarded[forwarded.length - 1]?.trim() ?? "direct";
}

/** POST из формы /login (работает и без JS): пароль → cookie на 30 дней → редирект */
export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const password = String(form?.get("password") ?? "");
  const next = safeNextPath(form?.get("next"));
  const env = authEnv();

  const back = (error: string) => {
    const params = new URLSearchParams({ error });
    if (next !== ADMIN_PATH) params.set("next", next);
    return redirectTo(`/login?${params}`);
  };

  if (env.problems.length) return back("config");
  const address = clientAddress(request);
  const record = fails.get(address);
  if (record && record.until < Date.now()) fails.delete(address);
  if ((fails.get(address)?.count ?? 0) >= MAX_FAILS) return back("limit");

  if (!password || !(await safeEqual(password, env.password))) {
    const count = (fails.get(address)?.count ?? 0) + 1;
    fails.set(address, { count, until: Date.now() + FAIL_WINDOW_MS });
    await new Promise((r) => setTimeout(r, FAIL_DELAY_MS));
    return back("password");
  }

  fails.delete(address);
  const response = new NextResponse(null, { status: 303, headers: { Location: next } });
  response.cookies.set(SESSION_COOKIE, await createSessionToken(env.secret), {
    httpOnly: true,
    // на http://localhost в разработке Secure-cookie часть браузеров не сохраняет
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SEC,
  });
  return response;
}
