// Чтение координат, которые видеорегистратор пишет прямо на кадре:
//   51.13.49658N51.21.41642E = 51°13.49658' с. ш., 51°21.41642' в. д.
// Доли минуты — целое число стотысячных, дополненное нулями только до ЧЕТЫРЁХ цифр:
// «12.5389» = 12.05389', «26.0777» = 26.00777'. Проверено по истории GPS из API за ту же
// секунду; прочитать как 12.5389' — ошибка около километра.
// Без ИИ и без сети: сравниваем надпись с шаблонами символов этой камеры.
// Если уверенности нет — возвращаем null: лучше пропустить кадр, чем поставить точку не туда.

import { GLYPHS, GLYPH_HEIGHT } from "./gpsOverlayGlyphs";

export interface PixelImage {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

export interface GpsReading {
  lat: number;
  lng: number;
  text: string;
  /** Совпадение с шаблонами, 0..1 */
  score: number;
}

/** Где на кадре надпись с координатами (доли ширины и высоты кадра) */
export const GPS_ROI = { x: 0.025, y: 0.9, w: 0.29, h: 0.05 };

/** Пропорции кадра камеры (2592×1920). Плеер может растянуть видео — тогда шире и буквы */
const NATIVE_ASPECT = 2592 / 1920;

const MIN_SCORE = 0.8;
const MIN_MARGIN = 0.012;
const MIN_CONTRAST = 60;
const BEAM = 120;
/** Просвет между символами в пикселях шаблона: по кадрам камеры 1–2, после «N» — 5 */
const GAPS = [0, 1, 2, 3];
const GAPS_AFTER_N = [3, 4, 5, 6, 7];

const DIGITS = "0123456789";
/**
 * Какие символы могут идти дальше: ГГ.М.доли, затем N или E. Минут одна-две цифры,
 * долей четыре или пять, причём пять — только если первая не ноль.
 */
function nextSymbols(text: string): string {
  const half = text.includes("N") ? text.slice(text.indexOf("N") + 1) : text;
  const end = text.includes("N") ? "E" : "N";
  const [degrees, minutes, fraction] = half.split(".");
  if (minutes === undefined) return degrees.length < 2 ? DIGITS : ".";
  if (fraction === undefined) return minutes.length === 0 ? DIGITS : minutes.length === 1 ? DIGITS + "." : ".";
  if (fraction.length < 4) return DIGITS;
  return fraction.length === 5 || fraction[0] === "0" ? end : DIGITS + end;
}
/** Самая длинная надпись: «51.13.49658N51.21.41642E» */
const MAX_SYMBOLS = 24;

interface Glyph {
  width: number;
  px: Float32Array;
}

const TEMPLATES: Record<string, Glyph> = Object.fromEntries(
  Object.entries(GLYPHS).map(([ch, rows]) => {
    const width = rows[0].length;
    const px = new Float32Array(width * GLYPH_HEIGHT);
    rows.forEach((row, y) => {
      for (let x = 0; x < width; x++) px[y * width + x] = Number(row[x]) / 9;
    });
    return [ch, { width, px }];
  })
);

/** Яркость 0..1: фон (медиана) → 0, буквы (почти самые яркие точки) → 1 */
function normalizedGray(img: PixelImage): Float32Array | null {
  const n = img.width * img.height;
  const gray = new Uint8Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const v = (img.data[p] * 77 + img.data[p + 1] * 150 + img.data[p + 2] * 29) >> 8;
    gray[i] = v;
    hist[v]++;
  }
  const quantile = (q: number) => {
    let left = n * q;
    for (let v = 0; v < 256; v++) {
      left -= hist[v];
      if (left < 0) return v;
    }
    return 255;
  };
  const lo = quantile(0.5);
  const hi = quantile(0.985);
  if (hi - lo < MIN_CONTRAST) return null;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.min(1, Math.max(0, (gray[i] - lo) / (hi - lo)));
  return out;
}

/** Строки надписи: самая высокая полоса подряд идущих рядов, где есть буквы */
function textRows(px: Float32Array, width: number, height: number) {
  let best: { top: number; bottom: number } | null = null;
  let start = -1;
  for (let y = 0; y <= height; y++) {
    let lit = 0;
    if (y < height) for (let x = 0; x < width; x++) if (px[y * width + x] > 0.5) lit++;
    if (lit >= width * 0.015) {
      if (start < 0) start = y;
    } else if (start >= 0) {
      if (!best || y - start > best.bottom - best.top) best = { top: start, bottom: y };
      start = -1;
    }
  }
  return best && best.bottom - best.top >= 9 ? best : null;
}

/** Билинейная выборка полосы текста в высоту шаблонов */
function resample(
  px: Float32Array,
  width: number,
  height: number,
  top: number,
  textHeight: number,
  stretch: number
) {
  const sy = textHeight / GLYPH_HEIGHT;
  const sx = sy * stretch;
  const outWidth = Math.floor(width / sx);
  const out = new Float32Array(outWidth * GLYPH_HEIGHT);
  // при уменьшении усредняем несколько точек, иначе тонкие штрихи пропадают
  const nx = Math.max(1, Math.round(sx));
  const ny = Math.max(1, Math.round(sy));
  const at = (x: number, y: number) => {
    const cx = Math.min(width - 1, Math.max(0, x));
    const cy = Math.min(height - 1, Math.max(0, y));
    const x0 = Math.floor(cx);
    const y0 = Math.floor(cy);
    const x1 = Math.min(width - 1, x0 + 1);
    const y1 = Math.min(height - 1, y0 + 1);
    const fx = cx - x0;
    const fy = cy - y0;
    return (
      (px[y0 * width + x0] * (1 - fx) + px[y0 * width + x1] * fx) * (1 - fy) +
      (px[y1 * width + x0] * (1 - fx) + px[y1 * width + x1] * fx) * fy
    );
  };
  for (let y = 0; y < GLYPH_HEIGHT; y++) {
    for (let x = 0; x < outWidth; x++) {
      let sum = 0;
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++)
          sum += at((x + (i + 0.5) / nx) * sx - 0.5, top + (y + (j + 0.5) / ny) * sy - 0.5);
      out[y * outWidth + x] = sum / (nx * ny);
    }
  }
  return { px: out, width: outWidth };
}

interface Path {
  x: number;
  error: number;
  columns: number;
  text: string;
}

/** Лучшая расшифровка строки: перебор символов слева направо с ограничением по формату */
function decode(strip: { px: Float32Array; width: number }) {
  const { px, width } = strip;
  let first = -1;
  for (let x = 0; x < width && first < 0; x++)
    for (let y = 0; y < GLYPH_HEIGHT; y++)
      if (px[y * width + x] > 0.5) {
        first = x;
        break;
      }
  if (first < 0) return null;

  // Ошибка символа в позиции x (сумма по пикселям), с памятью
  const cache = new Map<string, number>();
  const glyphError = (ch: string, x: number) => {
    const key = ch + x;
    const known = cache.get(key);
    if (known !== undefined) return known;
    const g = TEMPLATES[ch];
    let e = 0;
    for (let y = 0; y < GLYPH_HEIGHT; y++)
      for (let i = 0; i < g.width; i++)
        e += Math.abs(px[y * width + x + i] - g.px[y * g.width + i]);
    e /= GLYPH_HEIGHT;
    cache.set(key, e);
    return e;
  };

  const finished: Path[] = [];
  let beam: Path[] = [-1, 0, 1]
    .map((d) => first + d)
    .filter((x) => x >= 0)
    .map((x) => ({ x, error: 0, columns: 0, text: "" }));
  for (let i = 0; i < MAX_SYMBOLS && beam.length; i++) {
    const next = new Map<string, Path>();
    for (const p of beam) {
      const allowed = nextSymbols(p.text);
      for (const gap of i === 0 ? [0] : p.text.endsWith("N") ? GAPS_AFTER_N : GAPS) {
        const x = p.x + gap;
        for (const ch of allowed) {
          const w = TEMPLATES[ch].width;
          if (x + w > width) continue;
          const cand = {
            x: x + w,
            error: p.error + glyphError(ch, x),
            columns: p.columns + w,
            text: p.text + ch,
          };
          const key = `${cand.x}|${cand.text}`;
          const old = next.get(key);
          if (!old || cand.error < old.error) next.set(key, cand);
        }
      }
    }
    beam = [];
    const ranked = Array.from(next.values()).sort((a, b) => a.error / a.columns - b.error / b.columns);
    for (const p of ranked) {
      if (p.text.endsWith("E")) {
        // после «E» ничего яркого быть не должно: иначе прочитана только часть надписи
        let tail = 0;
        for (let x = p.x + 2; x < Math.min(width, p.x + 14); x++)
          for (let y = 0; y < GLYPH_HEIGHT; y++) tail += px[y * width + x];
        finished.push({ ...p, error: p.error + tail / GLYPH_HEIGHT });
      } else if (beam.length < BEAM) beam.push(p);
    }
  }
  if (!finished.length) return null;
  finished.sort((a, b) => a.error / a.columns - b.error / b.columns);
  const best = finished[0];
  const rival = finished.find((p) => p.text !== best.text);
  const score = (p: Path) => 1 - p.error / p.columns;
  return {
    text: best.text,
    score: score(best),
    // насколько лучше ближайшего другого варианта, в пересчёте на один символ
    margin: rival ? (rival.error - best.error) / 14 : 1,
  };
}

/** «51.13.49658N51.21.41642E» → градусы; null, если это не координаты */
export function parseGpsText(text: string): { lat: number; lng: number } | null {
  const m = text.match(/^(\d{2})\.(\d{1,2})\.(\d{4,5})N(\d{2})\.(\d{1,2})\.(\d{4,5})E$/);
  if (!m) return null;
  const latMin = Number(m[2]) + Number(m[3]) / 100_000;
  const lngMin = Number(m[5]) + Number(m[6]) / 100_000;
  if (latMin >= 60 || lngMin >= 60) return null;
  const lat = Number(m[1]) + latMin / 60;
  const lng = Number(m[4]) + lngMin / 60;
  // Казахстан: всё, что вне его границ, — ошибка чтения или нет спутников (нули)
  if (lat < 40 || lat > 56 || lng < 46 || lng > 88) return null;
  return { lat, lng };
}

/**
 * Координаты из вырезанной области GPS_ROI.
 * frameAspect — отношение сторон всего кадра: если плеер растянул видео, учитываем это.
 */
export function readGpsOverlay(roi: PixelImage, frameAspect: number): GpsReading | null {
  const gray = normalizedGray(roi);
  if (!gray) return null;
  const rows = textRows(gray, roi.width, roi.height);
  if (!rows) return null;

  const stretched = frameAspect / NATIVE_ASPECT;
  const stretches = Math.abs(stretched - 1) < 0.03 ? [1] : [1, stretched];
  let best: ReturnType<typeof decode> = null;
  for (const stretch of stretches) {
    // край строки на мелком видео размыт: пробуем сдвиг границ на полпикселя
    for (const d of [0, 0.5]) {
      const strip = resample(
        gray,
        roi.width,
        roi.height,
        rows.top + d,
        rows.bottom - rows.top - 2 * d,
        stretch
      );
      const res = decode(strip);
      if (res && (!best || res.score > best.score)) best = res;
    }
  }
  if (!best || best.score < MIN_SCORE || best.margin < MIN_MARGIN) return null;
  const pos = parseGpsText(best.text);
  return pos && { ...pos, text: best.text, score: best.score };
}
