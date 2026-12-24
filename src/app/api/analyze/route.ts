import { NextResponse, type NextRequest } from "next/server";
import { supabase } from "@/lib/supabaseClient";
import { SESSION_COOKIE, requestIdentity } from "@/lib/auth";
import { AiUnavailable, detectDefects, hidePrivate, preparePhoto, type DetectedDefect } from "@/lib/ai/detect";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface NominatimAddress {
  road?: string;
  house_number?: string;
  pedestrian?: string;
  city?: string;
  town?: string;
  village?: string;
  suburb?: string;
}

/** Собираем человекочитаемый адрес из частей ответа Nominatim */
function buildAddress(addr: NominatimAddress | undefined): string | null {
  if (!addr) return null;
  const street = addr.road ?? addr.pedestrian;
  const locality = addr.city ?? addr.town ?? addr.village ?? addr.suburb;
  const parts: string[] = [];
  if (street) {
    parts.push(addr.house_number ? `${street}, ${addr.house_number}` : street);
  }
  if (locality) parts.push(locality);
  return parts.length > 0 ? parts.join(", ") : null;
}

/**
 * Обратное геокодирование через Nominatim (OSM), без ключа.
 * Любая ошибка/таймаут/пустой ответ → null (не бросает исключение).
 */
async function reverseGeocode(
  lat: number,
  lon: number
): Promise<string | null> {
  const url =
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2` +
    `&lat=${lat}&lon=${lon}&accept-language=ru`;

  console.log("[geocode] запрос к Nominatim:", url);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "RoadEye/1.0" },
      signal: controller.signal,
      cache: "no-store",
    });
    console.log("[geocode] HTTP статус:", res.status);

    if (!res.ok) {
      const errText = await res.text().catch(() => "(не удалось прочитать тело)");
      console.error("[geocode] не-OK ответ:", res.status, errText);
      return null;
    }

    const data = (await res.json()) as {
      display_name?: string;
      address?: NominatimAddress;
    };
    console.log("[geocode] тело ответа:", JSON.stringify(data));

    const resolved = buildAddress(data.address) ?? data.display_name ?? null;
    console.log("[geocode] итоговый адрес:", resolved);
    return resolved;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      console.error("[geocode] Nominatim timeout");
    } else {
      console.error(
        "[geocode] ошибка запроса:",
        err instanceof Error ? err.message : String(err)
      );
    }
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

const PHOTO_BUCKET = "defect-photos";

/**
 * Загрузка кадра в публичный Storage-bucket через anon-клиент (best-effort).
 * При любой ошибке → null (дефект всё равно сохранится), ошибка в лог [photo].
 */
async function uploadFrame(photo: Buffer): Promise<string | null> {
  try {
    const name = `${crypto.randomUUID()}.jpg`;
    const { error } = await supabase.storage
      .from(PHOTO_BUCKET)
      .upload(name, photo, { contentType: "image/jpeg" });
    if (error) {
      console.error("[photo] ошибка загрузки в Storage:", error.message);
      return null;
    }
    const { data } = supabase.storage.from(PHOTO_BUCKET).getPublicUrl(name);
    console.log("[photo] загружено:", data.publicUrl);
    return data.publicUrl ?? null;
  } catch (err) {
    console.error(
      "[photo] исключение при загрузке:",
      err instanceof Error ? err.message : String(err)
    );
    return null;
  }
}

/** Тот же дефект в этом радиусе уже на карте — вторую запись не создаём */
const SAME_PLACE_M = 20;
/** Запись с камеры могла быть сделана раньше, но не старше этого */
const MAX_AGE_MS = 60 * 24 * 3600_000;

/** Какие типы дефектов уже отмечены рядом и ещё не устранены */
async function knownNearby(lat: number, lng: number): Promise<Set<string>> {
  const dLat = SAME_PLACE_M / 111_320;
  const dLng = dLat / Math.cos((lat * Math.PI) / 180);
  const { data, error } = await supabase
    .from("defects")
    .select("type")
    .neq("status", "fixed")
    .gte("latitude", lat - dLat)
    .lte("latitude", lat + dLat)
    .gte("longitude", lng - dLng)
    .lte("longitude", lng + dLng);
  if (error) console.warn("[db] поиск соседних дефектов:", error.message);
  return new Set((data ?? []).map((row) => String(row.type)));
}

/** PostgREST: в таблице нет такой колонки / нет такой таблицы — не выполнен supabase/002-ai.sql */
const isMissing = (code: string | undefined) => code === "PGRST204" || code === "PGRST205";

/** Дата съёмки из запроса, если она правдоподобна; иначе — сейчас */
function shotAt(value: unknown): string {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  const age = Date.now() - time;
  return new Date(age > 0 && age < MAX_AGE_MS ? time : Date.now()).toISOString();
}

export async function POST(request: NextRequest) {
  // Только вошедшие (/capture, /camera, «Загрузить фото») или camera-bridge с WORKER_TOKEN —
  // чужие не должны тратить деньги на ИИ. Middleware проверяет то же самое, это вторая линия.
  const who = await requestIdentity(
    request.cookies.get(SESSION_COOKIE)?.value,
    request.headers.get("authorization")
  );
  if (!who) {
    return NextResponse.json(
      { error: "Нужен вход: откройте сайт и войдите заново." },
      { status: 401 }
    );
  }

  let body: {
    imageBase64?: string;
    latitude?: number;
    longitude?: number;
    address?: string;
    shotAt?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Некорректное тело запроса." }, { status: 400 });
  }
  // address из тела — запасной вариант, если геокодер ничего не вернёт
  const { imageBase64, latitude, longitude, address } = body;
  if (!imageBase64) {
    return NextResponse.json({ error: "Не передано изображение." }, { status: 400 });
  }
  if (typeof latitude !== "number" || typeof longitude !== "number") {
    return NextResponse.json(
      { error: "Не заданы координаты (latitude/longitude)." },
      { status: 400 }
    );
  }

  let prepared: Awaited<ReturnType<typeof preparePhoto>>;
  try {
    prepared = await preparePhoto(Buffer.from(imageBase64, "base64"));
  } catch (err) {
    if (err instanceof AiUnavailable) return NextResponse.json({ error: err.message }, { status: 502 });
    return NextResponse.json(
      { error: "Не удалось открыть изображение. Подойдёт JPEG, PNG или WebP." },
      { status: 400 }
    );
  }
  const { photo, width, height } = prepared;

  let result: Awaited<ReturnType<typeof detectDefects>>;
  try {
    result = await detectDefects(photo, width, height);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: message, provider: null },
      { status: err instanceof AiUnavailable ? 502 : 500 }
    );
  }
  const { defects, condition, provider, fallbackReason, usage } = result;
  /** Проверка прошла, но не так, как задумано: сотрудник должен это видеть */
  const warnings: string[] = [];
  if (fallbackReason) {
    warnings.push(`Основной ИИ не ответил (${fallbackReason}). Кадры смотрит запасной ${provider}, он ошибается чаще.`);
  }
  const detectedAt = shotAt(body.shotAt);
  const answer = { condition, provider, warnings, usage };

  // журнал проверенных мест: по нему отчёт считает пройденные километры и чистые участки
  const { error: checkError } = await supabase.from("road_checks").insert({
    checked_at: detectedAt,
    latitude,
    longitude,
    condition,
    defects: defects.length,
    model: provider,
  });
  if (checkError) {
    console.warn(`[db] road_checks: ${checkError.message}`);
    warnings.push(
      isMissing(checkError.code)
        ? "Проверенные километры не сохраняются: база не обновлена, выполните supabase/002-ai.sql."
        : `Проверенные километры не сохраняются: ${checkError.message}`
    );
  }

  if (!defects.length) return NextResponse.json({ defects: [], saved: 0, ...answer });

  const known = await knownNearby(latitude, longitude);
  const marked: (DetectedDefect & { known: boolean })[] = defects.map((d) => ({
    ...d,
    known: known.has(d.type),
  }));
  const fresh = marked.filter((d) => !d.known);
  if (!fresh.length) return NextResponse.json({ defects: marked, saved: 0, ...answer });

  // --- Адрес: геокодированный → ручной → null ---
  const manualAddress = address?.trim() ? address.trim() : null;
  const resolvedAddress = (await reverseGeocode(latitude, longitude)) ?? manualAddress;

  // --- Загрузка кадра в Storage (best-effort): один кадр → один photo_url ---
  // не вышло закрасить номера — сохраняем без фото: страница открытая
  const publicPhoto = await hidePrivate(photo, width, height, result.hide).catch((err) => {
    console.error("[photo] номера не закрашены:", err instanceof Error ? err.message : err);
    return null;
  });
  const photoUrl = publicPhoto && (await uploadFrame(publicPhoto));

  // --- Сохранение в Supabase ---
  const rows = fresh.map((d) => ({
    type: d.type,
    severity: d.severity,
    ai_confidence: d.confidence,
    latitude,
    longitude,
    address: resolvedAddress,
    photo_url: photoUrl,
    status: "new",
    source: "ai",
    detected_at: detectedAt,
    box: d.box,
    description: d.description || null,
  }));
  let { error: insertError } = await supabase.from("defects").insert(rows);
  if (isMissing(insertError?.code)) {
    console.warn("[db] нет колонок box/description — выполните supabase/002-ai.sql");
    const old = rows.map(({ box: _box, description: _description, ...row }) => row);
    ({ error: insertError } = await supabase.from("defects").insert(old));
  }
  if (insertError) {
    return NextResponse.json(
      {
        error: `Дефекты распознаны, но не сохранены: ${insertError.message}`,
        defects: marked,
        saved: 0,
        ...answer,
      },
      { status: 500 }
    );
  }
  return NextResponse.json({ defects: marked, saved: fresh.length, ...answer });
}
