"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Overview } from "@/lib/overview";
import { SEVERITY_FILLS, SEVERITY_MEANING, TYPE_LABELS } from "@/lib/constants";
import { formatDay, formatKm, formatPeriod, plural } from "@/lib/text";
import type { Lang } from "@/lib/i18n";
import { LanguageSwitch, useLanguage } from "../Language";
import { DefectCloseup } from "../DefectPhoto";
import { ConditionShare, DayColumns, RepairProgress, StreetBars } from "./Charts";
import Hero from "./Hero";

const REFRESH_MS = 20_000;
const URGENT_SHOWN = 6;

const defects = (n: number) => `${n}\u00a0${plural(n, "дефект", "дефекта", "дефектов")}`;

/** Главный вывод одной фразой: её и читают со сцены */
export function headline(o: Overview, lang: Lang): string {
  const open = o.defects.filter((d) => d.status !== "fixed");
  const dangerous = open.filter((d) => d.severity === "high").length;
  const fixed = o.defects.length - open.length;
  const parts: string[] = [];
  if (lang === "kk") {
    if (o.km >= 0.1) parts.push(`Камера ${formatKm(o.km)}\u00a0км жолды тексерді.`);
    if (o.defects.length) {
      parts.push(
        `${o.defects.length}\u00a0ақау табылды, ` +
          (dangerous ? `оның ішінде қозғалысқа қауіптісі:\u00a0${dangerous}.` : "қозғалысқа қауіптісі жоқ.")
      );
    } else if (o.frames) parts.push("Ақау табылған жоқ.");
    if (fixed) parts.push(`Жөнделгені:\u00a0${fixed}.`);
    return parts.join(" ");
  }
  if (o.km >= 0.1) {
    parts.push(`Камера проверила ${formatKm(o.km)}\u00a0км дорог.`);
  }
  if (o.defects.length) {
    parts.push(
      `Найдено ${defects(o.defects.length)}` +
        (dangerous
          ? `, ${dangerous}\u00a0${plural(dangerous, "опасен", "опасны", "опасны")} для движения.`
          : ", опасных для движения нет.")
    );
  } else if (o.frames) parts.push("Дефектов не найдено.");
  if (fixed) parts.push(`Уже устранено:\u00a0${fixed}.`);
  return parts.join(" ");
}

/** За какие дни данные и сколько кадров посмотрел ИИ */
function coverage(o: Overview, lang: Lang): string {
  const period = formatPeriod(o.from!, o.to!, lang);
  const frames = o.frames.toLocaleString("ru-RU");
  if (lang === "kk") return `${period} деректері.${o.frames ? ` ЖИ қараған кадр саны:\u00a0${frames}.` : ""}`;
  return `Данные ${period}.${o.frames ? ` ИИ посмотрел ${frames} ${plural(o.frames, "кадр", "кадра", "кадров")}.` : ""}`;
}

export default function Showcase({ initial }: { initial: Overview }) {
  const [overview, setOverview] = useState(initial);
  const { lang, t, place, about } = useLanguage();

  // экран на показе открыт часами: новые находки приходят сами
  useEffect(() => {
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const res = await fetch("/api/public/overview").catch(() => null);
      if (res?.ok) setOverview((await res.json()) as Overview);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  const urgent = overview.defects.filter((d) => d.status !== "fixed").slice(0, URGENT_SHOWN);
  // столбцы держим вровень: улиц мало — график дней уходит под них
  const daysLeft = overview.streets.length > 0 && overview.streets.length <= 3;
  const days = overview.defects.length > 0 && overview.days.length > 1 && (
    <section>
      <h2 className="mb-2 text-2xl font-bold">{t("Находки по дням")}</h2>
      <DayColumns days={overview.days} />
    </section>
  );
  const hasData = overview.frames > 0 || overview.defects.length > 0;

  return (
    <div className="min-h-[100dvh] bg-white font-road text-ink">
      <header className="flex h-16 items-center gap-4 px-4 sm:px-6">
        <p className="flex items-baseline gap-3 leading-none">
          <span className="text-2xl font-extrabold">RoadEye</span>
          <span className="hidden text-base text-ink/80 sm:inline">{t("Состояние дорог Уральска")}</span>
        </p>
        <nav className="ml-auto flex items-center gap-1 text-base font-semibold">
          <Link href="/report" className="flex min-h-[44px] items-center rounded-md px-3 text-sign underline-offset-4 hover:underline">
            {t("Отчёт")}
          </Link>
          <Link href="/admin" prefetch={false} className="flex min-h-[44px] items-center rounded-md px-3 text-ink/80 underline-offset-4 hover:underline">
            {t("Вход")}<span className="hidden md:inline">&nbsp;{t("для сотрудников")}</span>
          </Link>
          <LanguageSwitch className="ml-1" />
        </nav>
      </header>

      <main>
        <Hero overview={overview} />

        {hasData && (
          <div className="mx-auto max-w-[1240px] px-4 pb-20 sm:px-6">
            <section className="pt-14 sm:pt-20">
              <h1 className="max-w-[24ch] text-[clamp(1.9rem,4.2vw,3.4rem)] font-extrabold leading-[1.08]">
                {headline(overview, lang)}
              </h1>
              {overview.from && overview.to && (
                <p className="mt-5 text-lg text-ink/80">{coverage(overview, lang)}</p>
              )}
              <Link
                href="/report"
                className="mt-7 inline-flex min-h-[52px] items-center rounded-md bg-sign px-6 text-lg font-bold text-white transition-colors hover:bg-sign-deep"
              >
                {t("Открыть полный отчёт")}
              </Link>
            </section>

            <div className="mt-16 grid gap-x-16 gap-y-14 lg:grid-cols-[1.15fr_1fr]">
              {overview.streets.length > 0 && (
                <div className="grid content-start gap-14">
                  <section>
                    <h2 className="mb-4 text-2xl font-bold">{t("Где ремонт нужнее всего")}</h2>
                    <StreetBars streets={overview.streets} limit={10} />
                  </section>
                  {daysLeft && days}
                </div>
              )}
              <div className="grid content-start gap-14">
                {overview.km >= 0.1 && (
                  <section>
                    <h2 className="mb-4 text-2xl font-bold">{t("Какие дороги проверили")}</h2>
                    <ConditionShare overview={overview} />
                  </section>
                )}
                {overview.defects.length > 0 && (
                  <section>
                    <h2 className="mb-4 text-2xl font-bold">{t("Как идёт ремонт")}</h2>
                    <RepairProgress overview={overview} />
                  </section>
                )}
                {!daysLeft && days}
              </div>
            </div>

            {urgent.length > 0 && (
              <section className="mt-20">
                <h2 className="text-2xl font-bold">{t("Что чинить в первую очередь")}</h2>
                <ul className="mt-6 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
                  {urgent.map((d) => (
                    <li key={d.id}>
                      {d.photo && (
                        <DefectCloseup src={d.photo} box={d.box} severity={d.severity} className="aspect-[16/10] w-full rounded" />
                      )}
                      <p className="mt-3 text-lg font-bold leading-tight">
                        {t(TYPE_LABELS[d.type])}, {d.street ? place(d.street) : t("адрес уточняется")}
                      </p>
                      <p
                        className="mt-1.5 w-fit rounded px-2 pb-0.5 pt-1 text-sm font-bold leading-none text-white"
                        style={{ background: SEVERITY_FILLS[d.severity] }}
                      >
                        {t(SEVERITY_MEANING[d.severity])}
                      </p>
                      {d.description && <p className="mt-2 text-base leading-snug text-ink/85">{about(d.description)}</p>}
                      <p className="mt-2 text-sm tabular-nums text-ink/75">
                        {d.lat.toFixed(5)}, {d.lng.toFixed(5)}, {formatDay(d.date, lang)}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        <section className="bg-concrete">
          <div className="mx-auto max-w-[1240px] px-4 py-16 sm:px-6">
            <h2 className="text-2xl font-bold">{t("Как это работает")}</h2>
            <ol className="mt-6 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ["Камера едет", "Видеорегистратор на служебной машине снимает дорогу во время обычных поездок. Отдельный выезд не нужен."],
                ["ИИ осматривает", "Каждые несколько секунд ИИ проверяет кадр. Подозрительное место он увеличивает и смотрит второй раз."],
                ["Место на карте", "Координаты берутся со спутниковой отметки на самом кадре, адрес определяется по карте."],
                ["Человек решает", "Сотрудник проверяет находку, передаёт её в ремонт и отмечает, когда дефект устранён."],
              ].map(([title, text], i) => (
                <li key={title}>
                  <p className="text-lg font-bold">
                    {i + 1}. {t(title)}
                  </p>
                  <p className="mt-1.5 text-base leading-snug text-ink/85">{t(text)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>

      <footer className="px-4 py-8 text-sm text-ink/75 sm:px-6">
        {t("RoadEye, пилотный проект. Положение служебных машин и запись с камер на этой странице не показываются.")}
      </footer>
    </div>
  );
}
