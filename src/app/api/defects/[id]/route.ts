import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, requestIdentity } from "@/lib/auth";
import { supabase } from "@/lib/supabaseClient";
import type { DefectStatus } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUSES: DefectStatus[] = ["new", "in_progress", "fixed", "rejected"];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Смена статуса дефекта — только администратор */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const who = await requestIdentity(request.cookies.get(SESSION_COOKIE)?.value, null);
  if (who !== "session") {
    return NextResponse.json({ error: "Нужен вход." }, { status: 401 });
  }
  const { id } = await params;
  const { status } = (await request.json().catch(() => ({}))) as { status?: DefectStatus };
  if (!UUID.test(id) || !status || !STATUSES.includes(status)) {
    return NextResponse.json({ error: "Неверный дефект или статус." }, { status: 400 });
  }
  const { data, error } = await supabase
    .from("defects")
    .update({ status, status_changed_at: new Date().toISOString() })
    .eq("id", id)
    .select("id");
  if (error) {
    // 42501 — нет права на изменение, 23514 — статус не разрешён, PGRST204 — нет колонки
    const outdated = ["42501", "23514", "PGRST204"].includes(error.code ?? "");
    return NextResponse.json(
      {
        error: outdated
          ? "База не обновлена: выполните supabase/002-ai.sql в Supabase → SQL Editor."
          : `Статус не сохранён: ${error.message}`,
      },
      { status: 500 }
    );
  }
  if (!data?.length) return NextResponse.json({ error: "Такого дефекта нет." }, { status: 404 });
  return NextResponse.json({ status });
}
