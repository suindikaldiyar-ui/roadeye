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

/** «2026-12-22» → «22 декабря» */
export const formatDay = (day: string) => dateFormat.format(new Date(`${day}T00:00:00Z`));
export const formatFullDay = (day: string) =>
  fullDateFormat.format(new Date(`${day}T00:00:00Z`)).replace(/\s*г\.$/, "");

/** «с 1 по 23 декабря 2026» */
export function formatPeriod(from: string, to: string): string {
  if (from === to) return formatFullDay(to);
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  return `с ${sameMonth ? Number(from.slice(8)) : formatDay(from)} по ${formatFullDay(to)}`;
}
