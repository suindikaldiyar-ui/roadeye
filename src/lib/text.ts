import { MONTHS_KK, type Lang } from "./i18n";

/** 1 дефект, 2 дефекта, 5 дефектов */
export function plural(n: number, one: string, few: string, many: string): string {
  const tens = Math.abs(n) % 100;
  const ones = tens % 10;
  if (tens > 10 && tens < 20) return many;
  if (ones === 1) return one;
  return ones > 1 && ones < 5 ? few : many;
}

const kmFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
export const formatKm = (km: number) => kmFormat.format(km);

const dateFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" });
const fullDateFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const parts = (day: string) => {
  const [year, month, date] = day.split("-").map(Number);
  return { year, date, month: MONTHS_KK[month - 1] };
};

/** «2026-12-22» → «22 декабря» / «22 желтоқсан» */
export function formatDay(day: string, lang: Lang = "ru"): string {
  if (lang === "ru") return dateFormat.format(new Date(`${day}T00:00:00Z`));
  const { date, month } = parts(day);
  return `${date} ${month}`;
}

/** «22 декабря 2026» / «2026 жылғы 22 желтоқсан» */
export function formatFullDay(day: string, lang: Lang = "ru"): string {
  if (lang === "ru") return fullDateFormat.format(new Date(`${day}T00:00:00Z`)).replace(/\s*г\.$/, "");
  return `${parts(day).year} жылғы ${formatDay(day, lang)}`;
}

/** «с 1 по 23 декабря 2026» / «2026 жылғы 1–23 желтоқсан» */
export function formatPeriod(from: string, to: string, lang: Lang = "ru"): string {
  if (from === to) return formatFullDay(to, lang);
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  if (lang === "kk") {
    if (sameMonth) return `${parts(to).year} жылғы ${parts(from).date}–${formatDay(to, lang)}`;
    return `${formatFullDay(from, lang)} – ${sameYear ? formatDay(to, lang) : formatFullDay(to, lang)}`;
  }
  const start = sameMonth ? Number(from.slice(8)) : sameYear ? formatDay(from) : formatFullDay(from);
  return `с ${start} по ${formatFullDay(to)}`;
}
