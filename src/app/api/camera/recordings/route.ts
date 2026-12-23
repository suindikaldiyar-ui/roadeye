import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, requestIdentity } from "@/lib/auth";
import { CameraError, MAX_RECORDING_DAYS, listRecordings } from "@/lib/cameraServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

/** Список записей с камеры: ?days=1..30, только камера дороги */
export async function GET(request: NextRequest) {
  const who = await requestIdentity(request.cookies.get(SESSION_COOKIE)?.value, null);
  if (who !== "session") {
    return NextResponse.json({ error: "Нужен вход." }, { status: 401 });
  }
  const days = Number(request.nextUrl.searchParams.get("days") ?? 7);
  if (!Number.isInteger(days) || days < 1 || days > MAX_RECORDING_DAYS) {
    return NextResponse.json({ error: `days: целое число от 1 до ${MAX_RECORDING_DAYS}.` }, { status: 400 });
  }
  try {
    const recordings = await listRecordings(days);
    return NextResponse.json({ recordings }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const status = err instanceof CameraError ? err.status : 502;
    return NextResponse.json({ error: (err as Error).message }, { status });
  }
}
