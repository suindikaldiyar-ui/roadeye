/** Высота солнца над горизонтом в градусах; точности в градус хватает, чтобы отличить день от ночи */
export function sunAltitude(date: Date, lat: number, lng: number): number {
  const rad = Math.PI / 180;
  const days = date.getTime() / 86_400_000 - 10_957.5; // от полудня 1 января 2000
  const anomaly = (357.528 + 0.9856003 * days) * rad;
  const longitude = (280.46 + 0.9856474 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * rad;
  const tilt = 23.439 * rad;
  const declination = Math.asin(Math.sin(tilt) * Math.sin(longitude));
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude));
  const sidereal = (280.46062 + 360.98564737 * days + lng) * rad;
  const hourAngle = sidereal - ascension;
  return (
    Math.asin(
      Math.sin(lat * rad) * Math.sin(declination) + Math.cos(lat * rad) * Math.cos(declination) * Math.cos(hourAngle)
    ) / rad
  );
}
