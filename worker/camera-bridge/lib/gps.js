// Трек из history/full и привязка кадра к координатам по времени (линейная интерполяция).

import { attrs } from "./citypoint.js";

function distanceM(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371e3 * Math.asin(Math.sqrt(h));
}

/** RecordDate по доке в UTC; если зона не указана — считаем UTC, а не локальным временем */
function parseUtc(value) {
  const s = String(value ?? "");
  return Date.parse(/(Z|[+-]\d\d:?\d\d)$/i.test(s) ? s : `${s.replace(" ", "T")}Z`);
}

export class GpsTrack {
  constructor({ maxGapSec, velocityFactor, keepSec }) {
    this.maxGapMs = maxGapSec * 1000;
    this.velocityFactor = velocityFactor;
    this.keepMs = keepSec * 1000;
    this.points = [];
    this.keys = new Set();
  }

  /** Добавляет точки histState; дубликаты (данные приходят «архивом» и внахлёст) отбрасывает по id */
  add(list, now = Date.now()) {
    let added = 0;
    for (const item of list) {
      const a = attrs(item);
      const t = parseUtc(a.RecordDate);
      const lat = Number(a.Lat);
      const lon = Number(a.Lon);
      if (!Number.isFinite(t) || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      if (lat === 0 && lon === 0) continue; // нет GPS-фикса
      const key = String(item?.id ?? a.RecordDate);
      if (this.keys.has(key)) continue;
      const v = a.Velocity == null ? NaN : Number(a.Velocity);
      this.points.push({ key, t, lat, lon, speedKmh: Number.isFinite(v) ? v * this.velocityFactor : NaN });
      this.keys.add(key);
      added++;
    }
    if (added) this.points.sort((p, q) => p.t - q.t);
    this.prune(now);
    return added;
  }

  prune(now = Date.now()) {
    const cutoff = now - this.keepMs;
    if (!this.points.length || this.points[0].t >= cutoff) return;
    this.points = this.points.filter((p) => p.t >= cutoff);
    this.keys = new Set(this.points.map((p) => p.key));
  }

  /**
   * Координаты и скорость в момент t:
   *  ok    — нашлись точки до и после кадра, интерполируем;
   *  wait  — точек после кадра ещё нет (придут со следующим запросом истории);
   *  nofix — привязать нельзя: нет точек до кадра или слишком большой разрыв между ними.
   */
  locate(t) {
    const pts = this.points;
    const last = pts[pts.length - 1];
    if (!last || t > last.t) return { status: "wait" };

    let lo = 0;
    let hi = pts.length - 1;
    let i = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].t <= t) {
        i = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (i < 0) return { status: "nofix", reason: "нет GPS-точек до кадра" };

    const p1 = pts[i];
    const p2 = pts[i + 1];
    if (!p2) {
      // кадр ровно на последней точке
      return Number.isFinite(p1.speedKmh)
        ? { status: "ok", lat: p1.lat, lon: p1.lon, speedKmh: p1.speedKmh }
        : { status: "wait" };
    }

    const gapMs = p2.t - p1.t;
    if (gapMs > this.maxGapMs) {
      return { status: "nofix", reason: `разрыв GPS ${Math.round(gapMs / 1000)} с (стоянка или нет связи)` };
    }
    const f = (t - p1.t) / gapMs;
    // если Velocity нет — скорость по расстоянию между точками
    const speedKmh =
      Number.isFinite(p1.speedKmh) && Number.isFinite(p2.speedKmh)
        ? p1.speedKmh + f * (p2.speedKmh - p1.speedKmh)
        : (distanceM(p1, p2) / (gapMs / 1000)) * 3.6;
    return {
      status: "ok",
      lat: p1.lat + f * (p2.lat - p1.lat),
      lon: p1.lon + f * (p2.lon - p1.lon),
      speedKmh,
    };
  }
}
