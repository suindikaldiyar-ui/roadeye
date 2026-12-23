// Обработка кадра вне основного потока: чтение GPS и сжатие картинок занимают
// сотни миллисекунд, и на странице видео на это время замирало бы.

import { GPS_ROI, readGpsOverlay } from "./gpsOverlay";

export interface FrameRequest {
  id: number;
  bitmap: ImageBitmap;
  /** Захвачена чужая вкладка: сначала отрезать чёрные поля плеера */
  trim: boolean;
  /** Оставить только дорогу, без неба и капота */
  crop: boolean;
  /** Нужна ли картинка для ИИ */
  image: boolean;
}

export interface FrameReply {
  id: number;
  reading: { lat: number; lng: number } | null;
  /** JPEG в data URL */
  thumb: string;
  image: string | null;
  error?: string;
}

/** Часть кадра с дорогой */
const ROAD = { y: 0.36, h: 0.4 };
const AI_MAX_WIDTH = 1600;
const THUMB_WIDTH = 320;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function draw(bitmap: ImageBitmap, from: Rect, w: number, h: number) {
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, from.x, from.y, from.w, from.h, 0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

/**
 * Видео внутри захваченной вкладки: плеер на весь экран оставляет чёрные поля.
 * Поля не нашлись — считаем, что видео занимает вкладку целиком.
 */
function findPicture(bitmap: ImageBitmap): Rect {
  const full = { x: 0, y: 0, w: bitmap.width, h: bitmap.height };
  const w = 320;
  const h = Math.round((w * full.h) / full.w);
  const { data } = draw(bitmap, full, w, h).ctx.getImageData(0, 0, w, h);
  const lit = (x: number, y: number) => {
    const p = (y * w + x) * 4;
    return data[p] + data[p + 1] + data[p + 2] > 48;
  };
  const column = (x: number) => {
    let n = 0;
    for (let y = 0; y < h; y++) if (lit(x, y)) n++;
    return n > h * 0.1;
  };
  const row = (y: number) => {
    let n = 0;
    for (let x = 0; x < w; x++) if (lit(x, y)) n++;
    return n > w * 0.1;
  };
  let x0 = 0;
  let x1 = w - 1;
  let y0 = 0;
  let y1 = h - 1;
  while (x0 < x1 && !column(x0)) x0++;
  while (x1 > x0 && !column(x1)) x1--;
  while (y0 < y1 && !row(y0)) y0++;
  while (y1 > y0 && !row(y1)) y1--;
  const k = full.w / w;
  const rect = { x: x0 * k, y: y0 * k, w: (x1 - x0 + 1) * k, h: (y1 - y0 + 1) * k };
  // слишком мало осталось — это ночной кадр или заставка, а не поля
  return rect.w < full.w * 0.4 || rect.h < full.h * 0.4 ? full : rect;
}

async function jpeg(canvas: OffscreenCanvas, quality: number): Promise<string> {
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function handle({ id, bitmap, trim, crop, image }: FrameRequest): Promise<FrameReply> {
  const pic = trim ? findPicture(bitmap) : { x: 0, y: 0, w: bitmap.width, h: bitmap.height };

  const roi = {
    x: pic.x + pic.w * GPS_ROI.x,
    y: pic.y + pic.h * GPS_ROI.y,
    w: Math.round(pic.w * GPS_ROI.w),
    h: Math.round(pic.h * GPS_ROI.h),
  };
  const pixels = draw(bitmap, roi, roi.w, roi.h).ctx.getImageData(0, 0, roi.w, roi.h);
  const reading = readGpsOverlay(pixels, pic.w / pic.h);

  const road = crop ? { ...pic, y: pic.y + pic.h * ROAD.y, h: pic.h * ROAD.h } : pic;
  const scaled = (width: number) => draw(bitmap, road, width, (road.h * width) / road.w).canvas;
  return {
    id,
    reading: reading && { lat: reading.lat, lng: reading.lng },
    thumb: await jpeg(scaled(THUMB_WIDTH), 0.7),
    image: image ? await jpeg(scaled(Math.min(AI_MAX_WIDTH, road.w)), 0.85) : null,
  };
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<FrameRequest>) => void) | null;
  postMessage: (reply: FrameReply) => void;
};

scope.onmessage = async (e) => {
  const { id, bitmap } = e.data;
  try {
    scope.postMessage(await handle(e.data));
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    scope.postMessage({ id, reading: null, thumb: "", image: null, error });
  } finally {
    bitmap.close();
  }
};
