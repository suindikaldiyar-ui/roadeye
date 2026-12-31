import { KK, KK_PLACES } from "./kk";

export type Lang = "ru" | "kk";
export const LANG_COOKIE = "lang";
export const DEFAULT_LANG: Lang = "ru";

export const parseLang = (value: string | undefined): Lang =>
  value === "kk" || value === "ru" ? value : DEFAULT_LANG;

type Vars = Record<string, string | number>;

const fill = (template: string, vars: Vars) =>
  template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));

const MONTHS_RU = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
export const MONTHS_KK = ["қаңтар", "ақпан", "наурыз", "сәуір", "мамыр", "маусым", "шілде", "тамыз", "қыркүйек", "қазан", "қараша", "желтоқсан"];

interface Pattern {
  test: RegExp;
  names: string[];
  target: string;
}

/** Ключи с {…}: по ним узнаём уже собранный русский текст, например ответ сервера */
let patterns: Pattern[] | null = null;
function allPatterns(): Pattern[] {
  patterns ??= Object.entries(KK)
    .filter(([key]) => /\{\w+\}/.test(key))
    // сначала самые точные: где больше постоянного текста
    .sort(([a], [b]) => b.replace(/\{\w+\}/g, "").length - a.replace(/\{\w+\}/g, "").length)
    .map(([key, target]) => {
      const names: string[] = [];
      const source = key
        .split(/(\{\w+\})/)
        .map((part) => {
          const name = part.match(/^\{(\w+)\}$/)?.[1];
          if (!name) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          names.push(name);
          // {n}, {i}, {more} — всегда числа, остальное — любой текст
          return ["n", "i", "more"].includes(name) ? "(\\d+)" : "(.+)";
        })
        .join("");
      return { test: new RegExp(`^${source}$`, "s"), names, target };
    });
  return patterns;
}

function toKazakh(text: string): string {
  const exact = KK[text];
  if (exact !== undefined) return exact;
  const date = text.match(/^(\d{1,2}) ([а-я]+)$/);
  if (date && MONTHS_RU.includes(date[2])) return `${date[1]} ${MONTHS_KK[MONTHS_RU.indexOf(date[2])]}`;
  for (const { test, names, target } of allPatterns()) {
    const match = text.match(test);
    if (match) return fill(target, Object.fromEntries(names.map((name, i) => [name, toKazakh(match[i + 1])])));
  }
  return text;
}

/** Текст интерфейса на нужном языке. Перевода нет — остаётся русский */
export function translate(lang: Lang, text: string, vars?: Vars): string {
  if (lang === "ru") return vars ? fill(text, vars) : text;
  if (!vars) return toKazakh(text);
  return fill(KK[text] ?? text, vars);
}

/** «улица Абая, 12, Уральск»: переводим только известные названия, номер дома не трогаем */
export function placeName(lang: Lang, address: string): string {
  if (lang === "ru") return address;
  return address
    .split(", ")
    .map((part) => KK_PLACES[part] ?? part)
    .join(", ");
}

/** Описание дефекта: первая строка по-русски, вторая — по-казахски */
export function describe(lang: Lang, description: string): string {
  const [ru, kk] = description.split("\n");
  return lang === "ru" ? ru : kk?.trim() || toKazakh(ru);
}
