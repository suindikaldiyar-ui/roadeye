// Данные открытой страницы и отчёта. Отдаём только то, что можно показывать всем:
// без времени проезда и положения машины — по ним было бы видно, где сейчас скорая.

import { supabase } from "./supabaseClient";
import { distanceM } from "./geo";
import type { Defect, RoadCondition, Severity } from "./types";

export interface PublicDefect {
  id: string;
  type: Defect["type"];
  severity: Severity;
  status: Defect["status"];
  lat: number;
  lng: number;
  street: string | null;
  address: string | null;
  photo: string | null;
  box: Defect["box"];
  description: string | null;
  confidence: number | null;
  /** ГГГГ-ММ-ДД по времени Уральска */
  date: string;
}

export interface StreetSummary {
  street: string;
  high: number;
  medium: number;
  low: number;
  total: number;
}

export interface Overview {
  /** Первый и последний день проверок */
  from: string | null;
  to: string | null;
  /** Километры дорог без повторных проездов */
  km: number;
  frames: number;
  /** Километры по состоянию покрытия */
  condition: Record<RoadCondition, number>;
  /** Проверенные участки: [широта, долгота, широта, долгота, состояние] */
  segments: [number, number, number, number, RoadCondition][];
  defects: PublicDefect[];
  streets: StreetSummary[];
  /** Находки по дням, без пропусков между первым и последним днём */
  days: { date: string; count: number }[];
}

export interface CheckRow {
  latitude: number;
  longitude: number;
  condition: RoadCondition;
  checked_at: string;
}

const PAGE = 1000;
const MAX_ROWS = 30_000;
/** Соседние кадры дальше друг от друга — это разные записи, путь между ними неизвестен */
const MAX_STEP_M = 150;
/** Клетка примерно 25×25 м: повторный проезд по ней километры не добавляет */
const CELL_LAT = 0.000225;
const CELL_LNG = 0.00036;
const MAX_SEGMENTS = 6000;

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Oral" });
export const localDay = (iso: string) => dayFormat.format(new Date(iso));

/** «улица Абая, 12, Орал» → «улица Абая»; служебные подписи камеры адресом не считаем */
function streetOf(address: string | null): string | null {
  if (!address || /\(авто\)/.test(address)) return null;
  return address.split(",")[0].trim() || null;
}

const RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

export function summarize(defects: Defect[], checks: CheckRow[]): Overview {
  const visible: PublicDefect[] = defects
    .filter((d) => d.status !== "rejected")
    .map((d) => ({
      id: d.id,
      type: d.type,
      severity: d.severity,
      status: d.status,
      lat: d.latitude,
      lng: d.longitude,
      street: streetOf(d.address),
      address: streetOf(d.address) ? d.address : null,
      photo: d.photo_url,
      box: d.box ?? null,
      description: d.description ?? null,
      confidence: d.ai_confidence,
      date: localDay(d.detected_at),
    }));

  const condition: Overview["condition"] = { good: 0, worn: 0, bad: 0, unknown: 0 };
  const segments: Overview["segments"] = [];
  const passed = new Set<string>();
  let meters = 0;
  checks.forEach((check, i) => {
    const prev = checks[i - 1];
    if (!prev) return;
    const a = { lat: prev.latitude, lng: prev.longitude };
    const b = { lat: check.latitude, lng: check.longitude };
    const step = distanceM(a, b);
    if (step < 1 || step > MAX_STEP_M) return;
    const cell = `${Math.round((a.lat + b.lat) / 2 / CELL_LAT)}:${Math.round((a.lng + b.lng) / 2 / CELL_LNG)}`;
    if (passed.has(cell)) return;
    passed.add(cell);
    meters += step;
    condition[check.condition] += step / 1000;
    if (segments.length < MAX_SEGMENTS) segments.push([a.lat, a.lng, b.lat, b.lng, check.condition]);
  });

  const streets = new Map<string, StreetSummary>();
  for (const d of visible) {
    if (d.status === "fixed" || !d.street) continue;
    const row = streets.get(d.street) ?? { street: d.street, high: 0, medium: 0, low: 0, total: 0 };
    row[d.severity] += 1;
    row.total += 1;
    streets.set(d.street, row);
  }

  const dates = [...checks.map((c) => localDay(c.checked_at)), ...visible.map((d) => d.date)].sort();
  const from = dates[0] ?? null;
  const to = dates[dates.length - 1] ?? null;
  const days: Overview["days"] = [];
  if (from && to) {
    const perDay = new Map<string, number>();
    for (const d of visible) perDay.set(d.date, (perDay.get(d.date) ?? 0) + 1);
    for (let t = Date.parse(from); t <= Date.parse(to) && days.length < 400; t += 24 * 3600_000) {
      const date = new Date(t).toISOString().slice(0, 10);
      days.push({ date, count: perDay.get(date) ?? 0 });
    }
  }

  return {
    from,
    to,
    km: meters / 1000,
    frames: checks.length,
    condition,
    segments,
    // сначала опасное, внутри — самое свежее
    defects: visible.sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.date.localeCompare(a.date)),
    streets: Array.from(streets.values()).sort((a, b) => b.high - a.high || b.total - a.total),
    days,
  };
}

/** PostgREST отдаёт не больше 1000 строк за раз — читаем страницами */
async function readAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];
  while (rows.length < MAX_ROWS) {
    const { data, error } = await page(rows.length, rows.length + PAGE - 1);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    const part = (data ?? []) as T[];
    rows.push(...part);
    if (part.length < PAGE) break;
  }
  return rows;
}

const CACHE_MS = 15_000;
let cache: { at: number; value: Promise<Overview> } | null = null;

async function load(): Promise<Overview> {
  const defects = await readAll<Defect>((from, to) =>
    supabase.from("defects").select("*").order("detected_at", { ascending: false }).range(from, to)
  );
  const checks = await readAll<CheckRow>((from, to) =>
    supabase
      .from("road_checks")
      .select("latitude,longitude,condition,checked_at")
      .order("id", { ascending: true })
      .range(from, to)
  ).catch((err: Error & { code?: string }) => {
    // таблица появляется после supabase/002-ai.sql; без неё показываем дефекты без километров
    if (err.code === "PGRST205") return [];
    throw err;
  });
  return summarize(defects, checks);
}

/** Страница открыта всем, поэтому базу беспокоим не чаще раза в 15 секунд */
export function getOverview(): Promise<Overview> {
  if (!cache || Date.now() - cache.at > CACHE_MS) {
    const value = load();
    cache = { at: Date.now(), value };
    value.catch(() => {
      if (cache?.value === value) cache = null;
    });
  }
  return cache.value;
}
