"use client";

import Link from "next/link";
import type { Defect } from "@/lib/types";
import { LanguageSwitch, useLanguage } from "./Language";
import Logo from "./Logo";
import StatsBar from "./StatsBar";

export default function Header({
  defects,
  onOpenUpload,
}: {
  defects: Defect[];
  onOpenUpload: () => void;
}) {
  const { t } = useLanguage();
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-3.5">
        <div className="flex items-center gap-3">
          <Logo />
          <div>
            <h1 className="text-lg font-bold leading-tight tracking-tight text-slate-900">
              RoadEye
            </h1>
            <p className="whitespace-nowrap text-xs text-slate-500">{t("Админ-панель")}</p>
          </div>
        </div>

        <div className="contents">
          <div className="lg:ml-auto">
            <StatsBar defects={defects} />
          </div>
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2">
          <Link
            href="/camera"
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 lg:min-h-0 lg:py-1.5"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none">
              <path
                d="M3 6h13v10H3zM16 9h3l2 3v4h-5M7 19a2 2 0 100-4 2 2 0 000 4zM17 19a2 2 0 100-4 2 2 0 000 4zM9.5 8.5v4M7.5 10.5h4"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {t("Камера")}
          </Link>
          <Link
            href="/capture"
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 lg:min-h-0 lg:py-1.5"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none">
              <path
                d="M23 7l-7 5 7 5V7zM1 5h15v14H1z"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {t("Запись маршрута")}
          </Link>
          <button
            type="button"
            onClick={onOpenUpload}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 lg:min-h-0 lg:py-1.5"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none">
              <path
                d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M12 4v12m0-12L8 8m4-4l4 4"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {t("Загрузить фото")}
          </button>
          <Link
            href="/report"
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-700 lg:min-h-0 lg:py-1.5"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none">
              <path
                d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5Z"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinejoin="round"
              />
              <path
                d="M14 3v5h5M9 13h6M9 17h6"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {t("Отчёт")}
          </Link>
          <Link
            href="/"
            className="inline-flex min-h-[44px] items-center rounded-md px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 lg:min-h-0 lg:py-1.5"
          >
            {t("Главная")}
          </Link>
          <LanguageSwitch />
          {/* выход — POST-формой, cookie httpOnly из JS не удалить */}
          <form method="post" action="/api/auth/logout" className="shrink-0">
            <button
              type="submit"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 lg:min-h-0 lg:py-1.5"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none">
                <path
                  d="M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3M10 17l5-5-5-5M15 12H3"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {t("Выйти")}
            </button>
          </form>
          </div>
        </div>
      </div>
    </header>
  );
}
