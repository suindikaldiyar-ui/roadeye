"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "./Language";
import type { DefectStatus } from "@/lib/types";
import { STATUS_LABELS, STATUS_ORDER } from "@/lib/constants";

export interface StatusTarget {
  id: string;
  status: DefectStatus;
}

const HINTS: Record<DefectStatus, string> = {
  new: "Ждёт решения. Виден на открытой странице.",
  in_progress: "Передан в ремонт.",
  fixed: "Отремонтирован. На открытой странице отмечен зелёным.",
  rejected: "ИИ ошибся. С открытой страницы и из отчёта убран.",
};

/** Решение администратора по дефекту */
export default function StatusControl({ id, status: initial }: StatusTarget) {
  const { t } = useLanguage();
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const [saving, setSaving] = useState<DefectStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function change(next: DefectStatus) {
    if (next === status) return;
    setSaving(next);
    setError(null);
    try {
      const res = await fetch(`/api/defects/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setStatus(next);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Нет связи с сайтом.");
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="border-b border-slate-200 px-4 py-3 sm:px-5">
      <div role="radiogroup" aria-label={t("Статус дефекта")} className="flex flex-wrap gap-2">
        {STATUS_ORDER.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={status === option}
            disabled={saving !== null}
            onClick={() => void change(option)}
            className={`min-h-[44px] rounded-md border px-4 text-sm font-medium transition-colors disabled:opacity-60 ${
              status === option
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-300 text-slate-700 hover:bg-slate-50"
            }`}
          >
            {t(saving === option ? "Сохраняю…" : STATUS_LABELS[option])}
          </button>
        ))}
      </div>
      <p className={`mt-2 text-sm ${error ? "text-red-700" : "text-slate-600"}`} role={error ? "alert" : undefined}>
        {t(error ?? HINTS[status])}
      </p>
    </div>
  );
}
