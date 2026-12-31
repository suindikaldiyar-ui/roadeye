"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import type { Overview } from "@/lib/overview";
import {
  SEVERITY_FILLS,
  SEVERITY_MEANING,
  STATUS_LABELS,
  TYPE_LABELS,
  formatConfidence,
} from "@/lib/constants";
import { formatDay, formatFullDay, formatKm, formatPeriod } from "@/lib/text";
import { DefectCloseup, PhotoWithMarks } from "../DefectPhoto";
import { ConditionShare, RepairProgress, StreetBars } from "./Charts";
import { LanguageSwitch, useLanguage } from "../Language";
import { headline } from "./Showcase";

const RoadMap = dynamic(() => import("./RoadMap"), { ssr: false });

/** Подробно, с фото — только самое важное; остальное в таблице */
const DETAILED = 12;

export default function Report({ overview, today }: { overview: Overview; today: string }) {
  const { lang, t, place, about } = useLanguage();
  const { defects, streets, km, from, to } = overview;
  const open = defects.filter((d) => d.status !== "fixed");
  const detailed = open.filter((d) => d.photo).slice(0, DETAILED);
  const perKm = km >= 1 ? open.length / km : null;

  return (
    <div className="min-h-[100dvh] bg-concrete font-road text-ink print:bg-white">
      <div className="no-print sticky top-0 z-[1100] flex flex-wrap items-center gap-2 border-b border-ink/15 bg-white px-4 py-2 sm:px-6">
        <Link href="/" className="flex min-h-[44px] items-center px-1 text-base font-semibold text-sign underline-offset-4 hover:underline">
          {t("На главный экран")}
        </Link>
        <LanguageSwitch className="ml-auto" />
        <button
          type="button"
          onClick={() => window.print()}
          className="min-h-[44px] rounded-md bg-sign px-5 text-base font-bold text-white transition-colors hover:bg-sign-deep"
        >
          {t("Сохранить в PDF")}
        </button>
      </div>

      <article className="report-sheet mx-auto my-6 max-w-[210mm] bg-white px-5 py-8 sm:px-[16mm] sm:py-[16mm] print:my-0 print:max-w-none print:p-0">
        <header className="rounded-[12px] bg-sign p-2 text-white">
          <div className="rounded-[8px] border-2 border-white px-6 py-6">
            <h1 className="text-[2rem] font-extrabold leading-[1.08]">{t("Отчёт о состоянии дорог города Уральска")}</h1>
            <p className="mt-3 text-lg">
              {from && to ? t("Проверка {period}", { period: formatPeriod(from, to, lang) }) : t("Проверок пока не было")}
            </p>
          </div>
        </header>

        <section className="mt-8">
          <p className="text-2xl font-bold leading-snug">
            {headline(overview, lang) || t("Данные появятся после первой проверки дорог.")}
          </p>
          {perKm !== null && (
            <p className="mt-3 text-lg leading-snug text-ink/85">
              {t("В среднем {n} неустранённого дефекта на километр проверенной дороги.", {
                n: perKm.toLocaleString("ru-RU", { maximumFractionDigits: 1 }),
              })}
            </p>
          )}
        </section>

        {(defects.length > 0 || overview.segments.length > 0) && (
          <section className="mt-8 break-inside-avoid">
            <h2 className="mb-3 text-xl font-bold">{t("Карта проверки")}</h2>
            <div className="isolate h-[95mm] overflow-hidden rounded border border-ink/15">
              <RoadMap segments={overview.segments} defects={defects} fit still />
            </div>
            <p className="mt-2 text-sm text-ink/80">
              {t(
                "Линии — проверенные дороги: зелёные ровные, жёлтые изношенные, красные разбитые, серые не видно. Точки — дефекты, зелёные уже устранены."
              )}
            </p>
          </section>
        )}

        <div className="mt-8 grid gap-8 sm:grid-cols-2 print:grid-cols-2">
          {km >= 0.1 && (
            <section className="break-inside-avoid">
              <h2 className="mb-3 text-xl font-bold">{t("Состояние покрытия, {km} км", { km: formatKm(km) })}</h2>
              <ConditionShare overview={overview} narrow />
            </section>
          )}
          {defects.length > 0 && (
            <section className="break-inside-avoid">
              <h2 className="mb-3 text-xl font-bold">{t("Ход ремонта")}</h2>
              <RepairProgress overview={overview} narrow />
            </section>
          )}
        </div>

        {streets.length > 0 && (
          <section className="mt-10 break-inside-avoid">
            <h2 className="mb-3 text-xl font-bold">{t("Улицы по числу неустранённых дефектов")}</h2>
            <StreetBars streets={streets} limit={12} />
          </section>
        )}

        {detailed.length > 0 && (
          <section className="mt-10">
            <ol>
              {detailed.map((d, i) => (
                <li key={d.id} className="mt-8 break-inside-avoid">
                  {/* заголовок раздела внутри первого пункта: на печати он не отрывается от него */}
                  {i === 0 && <h2 className="mb-4 text-xl font-bold">{t("Дефекты, которые нужно устранить первыми")}</h2>}
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-ink/20 pt-4">
                    <h3 className="text-lg font-bold">
                      {i + 1}. {t(TYPE_LABELS[d.type])}, {d.address ? place(d.address) : t("адрес уточняется")}
                    </h3>
                    <span
                      className="rounded px-2 pb-0.5 pt-1 text-sm font-bold leading-none text-white"
                      style={{ background: SEVERITY_FILLS[d.severity] }}
                    >
                      {t(SEVERITY_MEANING[d.severity])}
                    </span>
                  </div>
                  <div className="mt-3 grid items-start gap-4 sm:grid-cols-[1.7fr_1fr] print:grid-cols-[1.7fr_1fr]">
                    <PhotoWithMarks src={d.photo!} marks={[d]} className="rounded" />
                    <div className="text-base leading-snug">
                      {d.box && (
                        <DefectCloseup src={d.photo!} box={d.box} severity={d.severity} className="mb-3 aspect-[16/9] w-full rounded" />
                      )}
                      {d.description && <p>{about(d.description)}</p>}
                      <p className="mt-2 text-sm tabular-nums text-ink/80">
                        {d.lat.toFixed(5)}, {d.lng.toFixed(5)}
                        <br />
                        {t("Снято {day}", { day: formatFullDay(d.date, lang) })}
                        {d.confidence !== null && (
                          <>
                            <br />
                            {t("Уверенность ИИ {value}", { value: formatConfidence(d.confidence) })}
                          </>
                        )}
                        <br />
                        {t("Статус: {status}", { status: t(STATUS_LABELS[d.status]).toLowerCase() })}
                      </p>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}

        {defects.length > 0 && (
          <section className="mt-10">
            <h2 className="text-xl font-bold">{t("Все дефекты")}</h2>
            <div className="overflow-x-auto print:overflow-visible">
              <table className="report-table mt-3 w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b-2 border-ink">
                    {["№", "Дефект", "Срочность", "Адрес и координаты", "Дата", "Статус"].map((h) => (
                      <th key={h} scope="col" className="py-2 pr-3 font-bold">
                        {t(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {defects.map((d, i) => (
                    <tr key={d.id} className="border-b border-ink/15 align-top">
                      <td className="py-2 pr-3 tabular-nums">{i + 1}</td>
                      <td className="py-2 pr-3">{t(TYPE_LABELS[d.type])}</td>
                      <td className="py-2 pr-3">{t(SEVERITY_MEANING[d.severity])}</td>
                      <td className="py-2 pr-3">
                        {d.address ? place(d.address) : t("Адрес уточняется")}
                        <br />
                        <span className="tabular-nums text-ink/75">
                          {d.lat.toFixed(5)}, {d.lng.toFixed(5)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3">{formatDay(d.date, lang)}</td>
                      <td className="py-2">{t(STATUS_LABELS[d.status])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <section className="mt-10 break-inside-avoid border-t border-ink/20 pt-5 text-sm leading-relaxed text-ink/85">
          <h2 className="text-base font-bold text-ink">{t("Как получены данные")}</h2>
          <p className="mt-1.5 max-w-[72ch]">
            {t(
              "Дорогу снимает видеорегистратор служебной машины. Кадры проверяет ИИ: он отмечает дефект, затем рассматривает это место крупно и подтверждает или снимает отметку. Координаты — это положение машины в момент съёмки, сам дефект может быть на 10–30 метров впереди. Километры считаются без повторных проездов. Под снегом, ночью и в луже дефект может остаться незамеченным, поэтому перед ремонтом место осматривает человек."
            )}
          </p>
          <p className="mt-3">{t("Отчёт составлен {day} системой RoadEye.", { day: formatFullDay(today, lang) })}</p>
        </section>
      </article>
    </div>
  );
}
