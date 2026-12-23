import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, requestIdentity } from "@/lib/auth";
import { cameraStatus } from "@/lib/cameraServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Настроена ли живая камера и чем закончилась последняя попытка */
export async function GET(request: NextRequest) {
  const who = await requestIdentity(request.cookies.get(SESSION_COOKIE)?.value, null);
  if (who !== "session") {
    return NextResponse.json({ error: "Нужен вход." }, { status: 401 });
  }
  return NextResponse.json(cameraStatus(), { headers: { "Cache-Control": "no-store" } });
}
