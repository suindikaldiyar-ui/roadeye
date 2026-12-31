import type { Overview, StreetSummary } from "@/lib/overview";
import type { RoadCondition, Severity } from "@/lib/types";
import {
  CONDITION_COLORS,
  SEVERITY_COLORS,
  SEVERITY_MEANING,
  SEVERITY_ORDER,
} from "@/lib/constants";
import { formatDay, formatKm } from "@/lib/text";
import { useLanguage } from "../Language";

export function Swatch({ color }: { color: string }) {
  return <span aria-hidden className="mt-[0.3em] inline-block h-3 w-3 shrink-0 rounded-[3px]" style={{ background: color }} />;
}

/** Полоса из частей целого; подписи со значениями — в легенде под ней */
export function ShareBar({
  parts,
  narrow = false,
}: {
  /** Подписи в один столбец */
  narrow?: boolean;
  parts: { key: string; label: string; value: number; text: string; color: string }[];
}) {
  const shown = parts.filter((p) => p.value > 0);
  const total = shown.reduce((sum, p) => sum + p.value, 0);
  return (
    <div>
      <div className="flex h-6 gap-[2px]" aria-hidden>
        {shown.map((p) => (
          <div
            key={p.key}
            title={`${p.label}: ${p.text}`}
            className="min-w-[4px] first:rounded-l last:rounded-r"
            style={{ width: `${(p.value / total) * 100}%`, background: p.color }}
          />
        ))}
      </div>
      <dl className={`mt-3 grid gap-x-6 gap-y-2 text-base ${narrow ? "" : "sm:grid-cols-2"}`}>
        {parts.map((p) => (
          <div key={p.key} className="flex gap-2.5">
            <Swatch color={p.color} />
            <dt className="text-ink/80">{p.label}</dt>
            <dd className="ml-auto whitespace-nowrap font-semibold tabular-nums">{p.text}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const CONDITION_NAMES: Record<RoadCondition, string> = {
  good: "Ровное покрытие",
  worn: "Изношенное",
  bad: "Разбитое",
  unknown: "Не видно из-за снега или темноты",
};

export function ConditionShare({ overview, narrow }: { overview: Overview; narrow?: boolean }) {
  const { t } = useLanguage();
  return (
    <ShareBar
      narrow={narrow}
      parts={(["good", "worn", "bad", "unknown"] as const).map((key) => ({
        key,
        label: t(CONDITION_NAMES[key]),
        value: overview.condition[key],
        text: t("{n} км", { n: formatKm(overview.condition[key]) }),
        color: CONDITION_COLORS[key],
      }))}
    />
  );
}

export function RepairProgress({ overview, narrow }: { overview: Overview; narrow?: boolean }) {
  const { t } = useLanguage();
  const count = (status: string) => overview.defects.filter((d) => d.status === status).length;
  return (
    <ShareBar
      narrow={narrow}
      parts={[
        { key: "new", label: t("Ждут ремонта"), value: count("new"), text: String(count("new")), color: "#0a4fa3" },
        { key: "in_progress", label: t("В работе"), value: count("in_progress"), text: String(count("in_progress")), color: "#e8a200" },
        { key: "fixed", label: t("Устранено"), value: count("fixed"), text: String(count("fixed")), color: "#1d7a4c" },
      ]}
    />
  );
}

export function SeverityLegend() {
  const { t } = useLanguage();
  return (
    <ul className="flex flex-wrap gap-x-6 gap-y-1 text-base text-ink/80">
      {SEVERITY_ORDER.map((s) => (
        <li key={s} className="flex gap-2">
          <Swatch color={SEVERITY_COLORS[s]} />
          {t(SEVERITY_MEANING[s])}
        </li>
      ))}
    </ul>
  );
}

export function StreetBars({ streets, limit = 8 }: { streets: StreetSummary[]; limit?: number }) {
  const { t, place } = useLanguage();
  const shown = streets.slice(0, limit);
  const max = Math.max(1, ...shown.map((s) => s.total));
  return (
    <div>
      <SeverityLegend />
      <ol className="mt-4 grid gap-3.5">
        {shown.map((s) => (
          <li key={s.street}>
            <p className="text-base font-semibold leading-tight">{place(s.street)}</p>
            <div className="mt-1.5 flex items-center gap-2.5">
              <div className="flex h-4 gap-[2px]" style={{ width: `${(s.total / max) * 86}%` }}>
                {SEVERITY_ORDER.filter((key: Severity) => s[key] > 0).map((key) => (
                  <div
                    key={key}
                    title={`${t(SEVERITY_MEANING[key])}: ${s[key]}`}
                    className="last:rounded-r"
                    style={{ width: `${(s[key] / s.total) * 100}%`, background: SEVERITY_COLORS[key] }}
                  />
                ))}
              </div>
              <span className="text-base font-semibold tabular-nums">{s.total}</span>
            </div>
            <span className="sr-only">
              {SEVERITY_ORDER.map((key) => `${t(SEVERITY_MEANING[key])}: ${s[key]}`).join(", ")}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Находки по дням: столбик на день, подписан только самый высокий */
export function DayColumns({ days }: { days: Overview["days"] }) {
  const { lang, t } = useLanguage();
  const shown = days.slice(-31);
  const max = Math.max(1, ...shown.map((d) => d.count));
  const peak = shown.findIndex((d) => d.count === max);
  return (
    <figure>
      <div className="flex h-44 items-end gap-[3px] border-b border-ink/25 pt-6" role="img" aria-label={t("Находки по дням, больше всего {n} — {day}", { n: max, day: formatDay(shown[Math.max(0, peak)].date, lang) })}>
        {shown.map((d, i) => (
          <div key={d.date} title={`${formatDay(d.date, lang)}: ${d.count}`} className="group relative flex h-full flex-1 items-end justify-center">
            <div
              className="w-full max-w-6 rounded-t bg-sign transition-colors group-hover:bg-sign-deep"
              style={{ height: `${(d.count / max) * 100}%` }}
            />
            {i === peak && d.count > 0 && (
              <span className="absolute text-sm font-bold tabular-nums" style={{ bottom: "calc(100% + 2px)" }}>
                {d.count}
              </span>
            )}
          </div>
        ))}
      </div>
      <figcaption className="mt-2 flex justify-between text-sm text-ink/75">
        <span>{formatDay(shown[0].date, lang)}</span>
        {shown.length > 1 && <span>{formatDay(shown[shown.length - 1].date, lang)}</span>}
      </figcaption>
    </figure>
  );
}
