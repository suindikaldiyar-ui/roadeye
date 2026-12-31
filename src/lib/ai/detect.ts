// Поиск дефектов дороги в два шага:
//   1) модель осматривает весь кадр и обводит всё подозрительное;
//   2) каждое место вырезается крупно и проверяется ещё раз — отсеиваются тени, лужи и швы,
//      а рамка садится точнее.
// Второй шаг нужен только кадрам, где что-то нашлось, поэтому на цену почти не влияет.

import type { Box, DefectType, RoadCondition, Severity } from "@/lib/types";
import { addUsage, modelChain, type Usage, type VisionModel } from "./providers";

export interface DetectedDefect {
  type: DefectType;
  severity: Severity;
  confidence: number;
  /** Доли ширины и высоты присланного фото, 0..1 */
  box: Box | null;
  description: string;
}

export interface Detection {
  defects: DetectedDefect[];
  condition: RoadCondition;
  /** Номера машин и лица: их закрашиваем до сохранения фото */
  hide: Box[];
  provider: string;
  /** Почему не ответила основная модель, если кадр смотрела запасная */
  fallbackReason: string | null;
  usage: Usage;
}

export class AiUnavailable extends Error {}

/** Грузим при первом фото: если библиотека не подойдёт серверу, остальной сайт работает */
async function loadSharp() {
  try {
    return (await import("sharp")).default;
  } catch (err) {
    console.error("[ai] sharp не загрузился:", err instanceof Error ? err.message : err);
    throw new AiUnavailable("На сервере не работает обработка фото (sharp).");
  }
}

const TYPES: DefectType[] = ["pothole", "crack", "manhole"];
const SEVERITIES: Severity[] = ["low", "medium", "high"];
const CONDITIONS: RoadCondition[] = ["good", "worn", "bad", "unknown"];

/** С такой уверенностью место уходит на вторую проверку */
const CANDIDATE_CONFIDENCE = 0.35;
/** С такой — после второй проверки попадает в базу */
const MIN_CONFIDENCE = 0.7;
const MAX_CANDIDATES = 6;
/** Вырезка для второй проверки: место с окружением, увеличенное до этой ширины */
const CROP_CONTEXT = 2.6;
const CROP_MIN_SHARE = 0.16;
const CROP_WIDTH = 1024;

const RULES = `Типы дефектов:
- "pothole" — яма: выбоина с разрушенными краями и видимой глубиной, провал, выкрошенный до основания участок.
- "crack" — отчётливая трещина длиннее метра или сетка трещин.
- "manhole" — люк или решётка с проблемой: открыт, провален ниже покрытия или торчит, разбит вокруг.

Серьёзность:
- "high" — опасно ехать: яма шире колеса легкового автомобиля на полосе движения, провал, открытый люк.
- "medium" — яма меньше колеса, сетка трещин, разрушение вокруг люка: нужен плановый ремонт.
- "low" — одиночная трещина, начальное выкрашивание.

Это НЕ дефекты: тени, лужи и мокрые пятна без видимых краёв ямы, снег, лёд, наледь и колея в снегу,
грязь, масляные пятна, следы шин, разметка и её остатки, ровные заплаты, деформационные швы, стыки
плит, целые люки вровень с дорогой, обочина и грунт, капот и панель машины, блики и отражения
в лобовом стекле.

description — одно короткое предложение по-русски для дорожной службы: что повреждено и где
(полоса, край, у бордюра). Размеры в сантиметрах не указывай: по кадру их не измерить.
description_kk — то же предложение на казахском языке (кириллица), например:
"Қозғалыс жолағында жабынның бойлық жарықшағы көрінеді." Яма — шұңқыр, трещина — жарықшақ, люк — люк.
confidence — честная вероятность от 0 до 1, что ремонтная бригада на месте подтвердит дефект.`;

const defectFields = {
  type: { type: "string", enum: TYPES },
  severity: { type: "string", enum: SEVERITIES },
  confidence: { type: "number" },
  x1: { type: "integer" },
  y1: { type: "integer" },
  x2: { type: "integer" },
  y2: { type: "integer" },
  description: { type: "string" },
  description_kk: { type: "string" },
};

const strictObject = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const { x1, y1, x2, y2 } = defectFields;

const SURVEY_SCHEMA = strictObject({
  condition: { type: "string", enum: CONDITIONS },
  defects: { type: "array", items: strictObject(defectFields) },
  hide: { type: "array", items: strictObject({ x1, y1, x2, y2 }) },
});

const REVIEW_SCHEMA = strictObject({
  results: {
    type: "array",
    items: strictObject({ number: { type: "integer" }, confirmed: { type: "boolean" }, ...defectFields }),
  },
});

const coordinates = (model: VisionModel, width: number, height: number) =>
  model.units === "pixels"
    ? `x1, y1, x2, y2 — рамка в пикселях этой картинки (${width}×${height}), начало координат в левом верхнем углу.`
    : `x1, y1, x2, y2 — рамка по шкале от 0 до 1000 по ширине и по высоте картинки, начало в левом верхнем углу.`;

const surveyPrompt = (model: VisionModel, width: number, height: number) =>
  `Ты инженер, который обследует состояние городских дорог. На картинке кадр камеры автомобиля
или фото дороги. Осмотри проезжую часть от ближнего края кадра до расстояния, на котором покрытие
ещё различимо, и обведи каждый дефект.

${RULES}

${coordinates(model, width, height)}
Рамка — плотно по краям самого повреждения, без лишнего асфальта. Одно повреждение — одна рамка.
Включай и сомнительные места, но с честной низкой уверенностью: их проверят отдельно.
Дефектов нет — верни пустой список.

condition — состояние покрытия на кадре в целом: "good" — ровное, "worn" — изношенное, есть мелкие
повреждения, "bad" — разбитое, "unknown" — дороги не видно (снег, темнота, нет дороги в кадре).

hide — рамки номерных знаков машин и лиц людей, которые хотя бы частично можно разобрать: перед
публикацией фото их закрасят. Рамка вокруг самого знака, а не всей машины. Нет — пустой список.`;

const reviewPrompt = (count: number) =>
  `Ты старший инженер и перепроверяешь находки помощника. Ниже ${count} увеличенных фрагментов
одного дорожного кадра: в центре каждого — место, которое помощник посчитал дефектом. Помощник часто
ошибается, поэтому подтверждай только то, что видишь сам.

${RULES}

Для каждого фрагмента верни number, confirmed и свои значения остальных полей. Рамка — плотно
по краям повреждения внутри фрагмента. Не подтверждаешь — confirmed: false, причина в description.`;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Рамка модели → доли картинки; null — рамка вырожденная */
function toBox(item: Record<string, unknown>, model: VisionModel, width: number, height: number) {
  const [w, h] = model.units === "pixels" ? [width, height] : [1000, 1000];
  const xs = [Number(item.x1) / w, Number(item.x2) / w].map((v) => clamp(v, 0, 1));
  const ys = [Number(item.y1) / h, Number(item.y2) / h].map((v) => clamp(v, 0, 1));
  if ([...xs, ...ys].some((v) => !Number.isFinite(v))) return null;
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const box = { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  return box.w < 0.002 || box.h < 0.002 ? null : box;
}

function toDefect(raw: unknown, model: VisionModel, width: number, height: number) {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  if (!TYPES.includes(item.type as DefectType)) return null;
  if (!SEVERITIES.includes(item.severity as Severity)) return null;
  const confidence = Number(item.confidence);
  return {
    type: item.type as DefectType,
    severity: item.severity as Severity,
    confidence: Number.isFinite(confidence) ? clamp(confidence, 0, 1) : 0,
    box: toBox(item, model, width, height),
    // две строки: по-русски и по-казахски (разбирает describe в lib/i18n.ts)
    description: [sentence(item.description), sentence(item.description_kk)].filter(Boolean).join("\n"),
  } satisfies DetectedDefect;
}

const sentence = (value: unknown) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 300) : "";

const listOf = (json: unknown, key: string): unknown[] => {
  const value = (json as Record<string, unknown> | null)?.[key];
  return Array.isArray(value) ? value : [];
};

/** Место дефекта с окружением — в пикселях исходного фото */
function cropArea(box: Box, width: number, height: number) {
  const w = clamp(Math.max(box.w * CROP_CONTEXT, CROP_MIN_SHARE) * width, 1, width);
  const h = clamp(Math.max(box.h * CROP_CONTEXT * height, w * 0.5), 1, height);
  const left = clamp((box.x + box.w / 2) * width - w / 2, 0, width - w);
  const top = clamp((box.y + box.h / 2) * height - h / 2, 0, height - h);
  return {
    left: Math.floor(left),
    top: Math.floor(top),
    width: Math.max(1, Math.floor(w)),
    height: Math.max(1, Math.floor(h)),
  };
}

async function review(
  model: VisionModel,
  photo: Buffer,
  width: number,
  height: number,
  candidates: DetectedDefect[]
): Promise<{ defects: DetectedDefect[]; usage: Usage }> {
  const sharp = await loadSharp();
  const crops = await Promise.all(
    candidates.map(async (candidate) => {
      const area = cropArea(candidate.box!, width, height);
      const { data, info } = await sharp(photo)
        .extract(area)
        .resize({ width: CROP_WIDTH })
        .jpeg({ quality: 90 })
        .toBuffer({ resolveWithObject: true });
      return { area, base64: data.toString("base64"), width: info.width, height: info.height };
    })
  );
  const { json, usage } = await model.ask({
    prompt: reviewPrompt(crops.length),
    images: crops.map((crop, i) => ({
      base64: crop.base64,
      mimeType: "image/jpeg",
      label: `Фрагмент ${i + 1}. ${coordinates(model, crop.width, crop.height)}`,
    })),
    schemaName: "road_review",
    schema: REVIEW_SCHEMA,
  });

  const defects: DetectedDefect[] = [];
  for (const raw of listOf(json, "results")) {
    const { number, confirmed } = raw as { number?: unknown; confirmed?: unknown };
    const index = Number(number) - 1;
    const crop = crops[index];
    if (confirmed !== true || !crop) continue;
    const defect = toDefect(raw, model, crop.width, crop.height);
    if (!defect) continue;
    const inner = defect.box;
    defects.push({
      ...defect,
      // рамка внутри вырезки → рамка на всём фото; не дала — остаётся первая
      box: inner
        ? {
            x: (crop.area.left + inner.x * crop.area.width) / width,
            y: (crop.area.top + inner.y * crop.area.height) / height,
            w: (inner.w * crop.area.width) / width,
            h: (inner.h * crop.area.height) / height,
          }
        : candidates[index].box,
    });
  }
  return { defects, usage };
}

const overlap = (a: Box, b: Box) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.min(a.w * a.h, b.w * b.h);
};

/** Две вырезки могли показать одно и то же повреждение — оставляем более уверенную находку */
function unique(defects: DetectedDefect[]) {
  const kept: DetectedDefect[] = [];
  for (const d of [...defects].sort((a, b) => b.confidence - a.confidence)) {
    const same = kept.some((k) => k.type === d.type && k.box && d.box && overlap(k.box, d.box) > 0.5);
    if (!same) kept.push(d);
  }
  return kept;
}

async function inspect(model: VisionModel, photo: Buffer, width: number, height: number) {
  const survey = await model.ask({
    prompt: surveyPrompt(model, width, height),
    images: [{ base64: photo.toString("base64"), mimeType: "image/jpeg" }],
    schemaName: "road_survey",
    schema: SURVEY_SCHEMA,
  });
  const rawCondition = (survey.json as { condition?: RoadCondition } | null)?.condition;
  const condition = rawCondition && CONDITIONS.includes(rawCondition) ? rawCondition : "unknown";
  const candidates = listOf(survey.json, "defects")
    .map((raw) => toDefect(raw, model, width, height))
    .filter((d): d is DetectedDefect => d !== null && d.box !== null)
    .filter((d) => d.confidence >= CANDIDATE_CONFIDENCE)
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, MAX_CANDIDATES);
  const hide = listOf(survey.json, "hide")
    .map((raw) => (raw && typeof raw === "object" ? toBox(raw as Record<string, unknown>, model, width, height) : null))
    .filter((box): box is Box => box !== null);
  if (!candidates.length) return { defects: [], condition, hide, usage: survey.usage };

  const checked = await review(model, photo, width, height, candidates);
  return {
    defects: unique(checked.defects.filter((d) => d.confidence >= MIN_CONFIDENCE)),
    condition,
    hide,
    usage: addUsage(survey.usage, checked.usage),
  };
}

/** Фото любого формата → JPEG с учётом поворота, как его видит человек */
export async function preparePhoto(input: Buffer) {
  const sharp = await loadSharp();
  const { data, info } = await sharp(input)
    .rotate()
    .resize({ width: 2560, height: 2560, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer({ resolveWithObject: true });
  return { photo: data, width: info.width, height: info.height };
}

/** Рамка крупнее — не номер и не лицо, а ошибка: закрасили бы полкадра */
const HIDE_MAX_AREA = 0.03;

/**
 * Фото для хранения: оно попадёт на открытую страницу, поэтому номера и лица закрашены
 * крупной мозаикой. Восстановить их из файла нельзя.
 */
export async function hidePrivate(photo: Buffer, width: number, height: number, boxes: Box[]): Promise<Buffer> {
  const sharp = await loadSharp();
  const patches = await Promise.all(
    boxes
      .filter((box) => box.w * box.h <= HIDE_MAX_AREA)
      .map(async (box) => {
        // запас по краям: рамка модели бывает на несколько пикселей в стороне
        const padX = box.w * 0.25 + 0.002;
        const padY = box.h * 0.35 + 0.002;
        const left = Math.floor(clamp(box.x - padX, 0, 1) * width);
        const top = Math.floor(clamp(box.y - padY, 0, 1) * height);
        const w = Math.max(1, Math.min(width - left, Math.ceil((box.w + padX * 2) * width)));
        const h = Math.max(1, Math.min(height - top, Math.ceil((box.h + padY * 2) * height)));
        const mosaic = await sharp(photo)
          .extract({ left, top, width: w, height: h })
          .resize(4, 2, { fit: "fill" })
          .png()
          .toBuffer();
        return { input: await sharp(mosaic).resize(w, h, { fit: "fill", kernel: "nearest" }).png().toBuffer(), left, top };
      })
  );
  if (!patches.length) return photo;
  return sharp(photo).composite(patches).jpeg({ quality: 88 }).toBuffer();
}

export async function detectDefects(photo: Buffer, width: number, height: number): Promise<Detection> {
  const models = modelChain();
  if (!models.length) {
    throw new AiUnavailable("Не задан ключ ИИ: добавьте OPENAI_API_KEY в .env.local на сервере.");
  }
  const failures: string[] = [];
  for (const [i, model] of Array.from(models.entries())) {
    try {
      const result = await inspect(model, photo, width, height);
      const { inputTokens, outputTokens, costUsd } = result.usage;
      console.log(
        `[ai] ${model.name}${i ? " (запасной)" : ""}: дефектов ${result.defects.length}, ` +
          `токены ${inputTokens}+${outputTokens}${costUsd === null ? "" : `, $${costUsd.toFixed(4)}`}`
      );
      return { ...result, provider: model.name, fallbackReason: failures.join("; ") || null };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failures.push(`${model.name}: ${message}`);
      console.warn(`[ai] ${model.name} не справился: ${message}`);
    }
  }
  throw new AiUnavailable(`ИИ не ответил. ${failures.join("; ")}`);
}
