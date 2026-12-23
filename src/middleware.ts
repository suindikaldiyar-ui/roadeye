import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, requestIdentity, verifySessionToken, authEnv } from "@/lib/auth";

/** Открыто без входа */
const PUBLIC_PATHS = ["/login", "/api/auth/login", "/api/auth/logout"];

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const env = authEnv();
  const cookie = request.cookies.get(SESSION_COOKIE)?.value;

  if (PUBLIC_PATHS.includes(pathname)) {
    // уже вошли — со страницы входа сразу на дашборд
    if (pathname === "/login" && (await verifySessionToken(cookie, env.secret))) {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/")) {
    const who = await requestIdentity(cookie, request.headers.get("authorization"), env);
    // токен воркера годится только для отправки кадров
    if (who === "session" || (who === "worker" && pathname === "/api/analyze")) {
      return NextResponse.next();
    }
    return NextResponse.json(
      { error: "Нужен вход: откройте сайт и войдите заново." },
      { status: 401 }
    );
  }

  if (await verifySessionToken(cookie, env.secret)) return NextResponse.next();

  const login = new URL("/login", request.url);
  if (pathname !== "/") login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

export const config = {
  // всё, кроме статики Next и картинок
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|ico|webp)$).*)"],
};
