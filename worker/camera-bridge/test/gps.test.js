import assert from "node:assert/strict";
import { test } from "node:test";
import { GpsTrack } from "../lib/gps.js";

const T0 = Date.parse("2026-12-18T10:00:00Z");
const point = (id, sec, lat, lon, v) => ({
  type: "histState",
  id: String(id),
  attributes: { RecordDate: new Date(T0 + sec * 1000).toISOString().replace(/\.\d+Z$/, "Z"), Lat: lat, Lon: lon, Velocity: v },
});

function track(opts = {}) {
  return new GpsTrack({ maxGapSec: 60, velocityFactor: 1, keepSec: 3600, ...opts });
}

test("интерполяция координат и скорости между точками", () => {
  const g = track();
  g.add([point(1, 0, 51.0, 51.0, 40), point(2, 10, 51.001, 51.002, 60)], T0);
  const fix = g.locate(T0 + 5000);
  assert.equal(fix.status, "ok");
  assert.ok(Math.abs(fix.lat - 51.0005) < 1e-9);
  assert.ok(Math.abs(fix.lon - 51.001) < 1e-9);
  assert.equal(fix.speedKmh, 50);
});

test("кадр новее последней точки — ждём, раньше первой — без GPS", () => {
  const g = track();
  g.add([point(1, 0, 51, 51, 40), point(2, 10, 51, 51, 40)], T0);
  assert.equal(g.locate(T0 + 11_000).status, "wait");
  assert.equal(g.locate(T0 - 1000).status, "nofix");
});

test("большой разрыв между точками — без GPS", () => {
  const g = track({ maxGapSec: 30 });
  g.add([point(1, 0, 51, 51, 40), point(2, 120, 51.01, 51, 40)], T0);
  const fix = g.locate(T0 + 60_000);
  assert.equal(fix.status, "nofix");
  assert.match(fix.reason, /разрыв GPS 120 с/);
});

test("дубликаты по id отбрасываются, точки сортируются, единицы скорости переводятся", () => {
  const g = track({ velocityFactor: 3.6 }); // м/с → км/ч
  assert.equal(g.add([point(2, 10, 51, 51, 10), point(1, 0, 51, 51, 10)], T0), 2);
  assert.equal(g.add([point(1, 0, 51, 51, 10), point(3, 20, 51, 51, 10)], T0), 1);
  assert.deepEqual(
    g.points.map((p) => p.key),
    ["1", "2", "3"]
  );
  assert.equal(g.locate(T0 + 5000).speedKmh, 36);
});

test("нет Velocity — скорость по расстоянию между точками; время без зоны считается UTC", () => {
  const g = track();
  // 0.001° широты ≈ 111 м за 10 с ≈ 40 км/ч
  g.add(
    [
      { id: "a", attributes: { RecordDate: "2026-12-18 10:00:00", Lat: 51.0, Lon: 51.0 } },
      { id: "b", attributes: { RecordDate: "2026-12-18 10:00:10", Lat: 51.001, Lon: 51.0 } },
    ],
    T0
  );
  const fix = g.locate(T0 + 5000);
  assert.equal(fix.status, "ok");
  assert.ok(fix.speedKmh > 39 && fix.speedKmh < 41, `скорость ${fix.speedKmh}`);
});

test("точки без фикса (0,0) и старше keepSec не хранятся", () => {
  const g = track({ keepSec: 60 });
  g.add([point(1, 0, 0, 0, 0), point(2, 10, 51, 51, 30), point(3, 100, 51, 51, 30)], T0 + 130_000);
  assert.deepEqual(
    g.points.map((p) => p.key),
    ["3"]
  );
});
