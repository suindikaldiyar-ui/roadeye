import { NextResponse } from "next/server";
import { getOverview } from "@/lib/overview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Сводка для открытой страницы: обновляет экран без перезагрузки */
export async function GET() {
  try {
    return NextResponse.json(await getOverview(), { headers: { "Cache-Control": "public, max-age=10" } });
  } catch (err) {
    console.error("[overview]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "База данных не отвечает." }, { status: 503 });
  }
}
