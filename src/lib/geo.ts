export interface Point {
  lat: number;
  lng: number;
}

/** Расстояние в метрах; на городских расстояниях плоской формулы достаточно */
export function distanceM(a: Point, b: Point): number {
  const dy = (b.lat - a.lat) * 111_320;
  const dx = (b.lng - a.lng) * 111_320 * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot(dx, dy);
}
