"use client";

import { useLanguage } from "@/components/Language";

export default function ReportError({ reset }: { reset: () => void }) {
  const { t } = useLanguage();
  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-white p-6 text-ink">
      <div className="max-w-md">
        <h1 className="text-2xl font-bold">{t("Отчёт не открылся")}</h1>
        <p className="mt-2 text-lg leading-snug">{t("База данных не отвечает.")}</p>
        <button type="button" onClick={reset} className="mt-4 min-h-[48px] rounded-md bg-sign px-5 font-bold text-white">
          {t("Попробовать снова")}
        </button>
      </div>
    </main>
  );
}
