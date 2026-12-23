import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, requestIdentity } from "@/lib/auth";
import { CameraError, openCamera } from "@/lib/cameraServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// иначе Next пытается дочитать бесконечный поток до конца, чтобы положить его в кэш
export const fetchCache = "force-no-store";

/** Живое видео (FLV) с камеры скорой — только для вошедших */
export async function GET(request: NextRequest) {
  const who = await requestIdentity(request.cookies.get(SESSION_COOKIE)?.value, null);
  if (who !== "session") {
    return NextResponse.json({ error: "Нужен вход." }, { status: 401 });
  }
  try {
    const body = await openCamera(request.signal);
    return new Response(body, {
      headers: {
        "Content-Type": "video/x-flv",
        "Cache-Control": "no-store, no-transform",
        // nginx: отдавать поток сразу, не копить
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    const status = err instanceof CameraError ? err.status : 502;
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status });
  }
}
