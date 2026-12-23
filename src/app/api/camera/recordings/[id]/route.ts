import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, requestIdentity } from "@/lib/auth";
import { CameraError, openRecording } from "@/lib/cameraServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

/** Одна запись с камеры дороги (MP4) — только для вошедших; 422 — запись оказалась из салона */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const who = await requestIdentity(request.cookies.get(SESSION_COOKIE)?.value, null);
  if (who !== "session") {
    return NextResponse.json({ error: "Нужен вход." }, { status: 401 });
  }
  try {
    const { id } = await params;
    const file = await openRecording(id, request.signal);
    return new Response(new Uint8Array(file), {
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": String(file.length),
        // API отдаёт одно и то же видео для разных событий — страница узнаёт повторы по хэшу
        "X-Recording-Hash": createHash("sha1").update(file).digest("hex"),
        // запись не меняется: повторный просмотр не тратит лимит запросов
        "Cache-Control": "private, max-age=86400, immutable",
      },
    });
  } catch (err) {
    const status = err instanceof CameraError ? err.status : 502;
    return NextResponse.json({ error: (err as Error).message }, { status });
  }
}
