import { NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SEC,
  authEnv,
  createSessionToken,
  safeEqual,
  safeNextPath,
} from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Пауза после неверного пароля — тормозит перебор */
const FAIL_DELAY_MS = 1000;

/** POST из формы /login (работает и без JS): пароль → cookie на 30 дней → редирект */
export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const password = String(form?.get("password") ?? "");
  const next = safeNextPath(form?.get("next"));
  const env = authEnv();

  const back = (error: string) => {
    const url = new URL("/login", request.url);
    url.searchParams.set("error", error);
    if (next !== "/") url.searchParams.set("next", next);
    return NextResponse.redirect(url, 303);
  };

  if (env.problems.length) return back("config");
  if (!password || !(await safeEqual(password, env.password))) {
    await new Promise((r) => setTimeout(r, FAIL_DELAY_MS));
    return back("password");
  }

  const response = NextResponse.redirect(new URL(next, request.url), 303);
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
