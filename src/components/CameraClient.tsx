"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import type { Box, DefectType, RoadCondition, Severity } from "@/lib/types";
import {
  CONDITION_LABELS,
  SEVERITY_COLORS,
  SEVERITY_LABELS,
  TYPE_LABELS,
  formatConfidence,
} from "@/lib/constants";
import { createFrameReader, type FrameReader } from "@/lib/frameReader";
import { collectClips } from "@/lib/clipFiles";
import { sunAltitude } from "@/lib/daylight";
import { plural } from "@/lib/text";

import { PhotoWithMarks } from "./DefectPhoto";
import { LanguageSwitch, useLanguage } from "./Language";
import DefectViewer from "./DefectViewer";

const CameraMap = dynamic(() => import("./CameraMap"), { ssr: false });

type Source = "file" | "tab" | "live";

interface FoundDefect {
  type: DefectType;
  severity: Severity;
  confidence: number;
  box: Box | null;
  description: string;
  /** Такой дефект рядом уже записан */
  known?: boolean;
}

export interface FrameResult {
  id: number;
  time: string;
  lat?: number;
  lng?: number;
  thumb: string;
  /** null — кадр получен с камеры, но в ИИ не отправлялся */
  defects: FoundDefect[] | null;
  condition?: RoadCondition;
  /** Полный кадр: храним только для кадров с дефектами */
  photo?: string;
  /** Отправлен в ИИ, ответа ещё нет */
  pending?: boolean;
  error?: string;
}

interface Clip {
  name: string;
  /** null — запись с сервера, скачивается, когда до неё доходит очередь */
  file: File | null;
  recordingId?: string;
  /** Когда снято, если известно */
  at?: string;
  duration: number | null;
  /** Запись не нужна или её уже нет: второй раз не качаем, запросов к API в сутки мало */
  failure?: Error;
  /** Скачивание, которое уже идёт */
  loading?: Promise<void>;
  /** Отмечена для проверки */
  picked: boolean;
  /** В этом проходе уже пройдена */
  done?: boolean;
  /** Солнце за горизонтом: на такой записи ям почти не видно */
  dark?: boolean;
  /** Сколько кадров посмотрел ИИ, есть ли на них дефекты и сколько из них новых */
  checked?: number;
  damaged?: boolean;
  found?: number;
}

interface Recording {
  id: string;
  at: string;
  lat: number | null;
  lng: number | null;
}

/** Каждый кадр — платный запрос к ИИ: через столько кадров останавливаемся и спрашиваем */
const CONFIRM_EVERY = 80;
/** Машина сместилась меньше — это тот же участок дороги, второй раз не отправляем */
const MIN_MOVE_M = 8;
/** Быстрее скорая не едет: такой скачок координат — ошибка чтения */
const MAX_SPEED_MS = 60;
/** Столько вышел один кадр на первых проверках 24.12.2026; нужно для прикидки до запуска */
const COST_PER_FRAME_USD = 0.004;
/** Обычная длина записи с регистратора */
const CLIP_SEC = 7;
/** Уральск — если у записи нет своих координат */
const CITY = { lat: 51.2278, lng: 51.3865 };
const MAX_ERRORS_IN_ROW = 3;
/** Больше запросов к ИИ одновременно не держим: видео ждёт на паузе */
const MAX_IN_FLIGHT = 3;
/** Столько битых мест в одной записи обходим, дальше берём следующую */
const MAX_BROKEN = 5;
/** Видео не движется дольше — считаем место битым */
const STUCK_MS = 4000;
/** Браузер не ответил на открытие или перемотку */
const VIDEO_WAIT_MS = 10_000;
/** Одна запись скачивается 5–20 секунд; дольше — связь оборвалась */
const DOWNLOAD_WAIT_MS = 120_000;
/** Сколько следующих записей качать заранее, чтобы видео шло без остановок */
const PRELOAD = 1;
const RECORDING_DAYS = 30;
/** Камера дороги снимает 4:3, камера салона — 16:9 */
const MAX_ROAD_ASPECT = 1.5;
/** Ролики короткие — берём кадр чаще; с живой камеры отчёт каждые 7 секунд */
const DEFAULT_INTERVAL: Record<Source, number> = { file: 2, tab: 7, live: 7 };
/** Машина заглушена — проверяем раз в минуту, до двух часов (каждая проверка — запрос из суточного лимита) */
const RETRY_LIVE_MS = 60_000;
const MAX_LIVE_RETRIES = 120;
/** Больше строк в ленте не держим: камера может работать весь день */
const MAX_FEED = 300;
const EMPTY_STATS = { seen: 0, sent: 0, defects: 0, still: 0, noGps: 0, cost: 0 };

const SOURCES: { id: Source; label: string }[] = [
  { id: "file", label: "Записи" },
  { id: "tab", label: "Вкладка CityPoint" },
  { id: "live", label: "Прямое подключение" },
];

function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180;
  const dy = (b.lat - a.lat) * 111_320;
  const dx = (b.lng - a.lng) * 111_320 * Math.cos(((a.lat + b.lat) / 2) * rad);
  return Math.hypot(dx, dy);
}

/** Часы Уральска, где бы ни открыли страницу */
const TIME_ZONE = "Asia/Oral";
const dayOf = (iso: string) =>
  new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: TIME_ZONE });

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE });

/** 1 запись, 2 записи, 5 записей */
function records(n: number) {
  const tens = n % 100;
  const ones = n % 10;
  if (tens > 10 && tens < 20) return `${n} записей`;
  return `${n} ${ones === 1 ? "запись" : ones > 1 && ones < 5 ? "записи" : "записей"}`;
}

const recordingUrl = (id: string) => `/api/camera/recordings/${id}?v=2`;

/** Запись проверять не нужно: снята не камерой дороги или такая уже была */
class SkipClip extends Error {}

/** «51.2249, 51.3569» → координаты; пусто или ошибка — null */
function parseManual(text: string) {
  const m = text.trim().match(/^(\d{1,2}\.\d+)\s*[,; ]\s*(\d{1,3}\.\d+)$/);
  return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
}

const clock = (sec: number) =>
  `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

/** Пауза через Web Worker: в свёрнутом окне обычный setTimeout браузер сильно замедляет */
function createSleeper() {
  const url = URL.createObjectURL(
    new Blob(["onmessage=e=>setTimeout(()=>postMessage(e.data.id),e.data.ms)"])
  );
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  const waiting = new Map<number, () => void>();
  let next = 0;
  worker.onmessage = (e: MessageEvent<number>) => {
    waiting.get(e.data)?.();
    waiting.delete(e.data);
  };
  return {
    sleep: (ms: number) =>
      new Promise<void>((resolve) => {
        waiting.set(++next, resolve);
        worker.postMessage({ id: next, ms });
      }),
    dispose: () => worker.terminate(),
  };
}

function once(target: EventTarget, event: string, failEvent = "error"): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => (off(), reject(new Error("видео не открылось"))), VIDEO_WAIT_MS);
    const off = () => {
      clearTimeout(timer);
      target.removeEventListener(event, ok);
      target.removeEventListener(failEvent, fail);
    };
    const ok = () => (off(), resolve());
    const fail = () => (off(), reject(new Error("браузер не смог открыть видео")));
    target.addEventListener(event, ok);
    target.addEventListener(failEvent, fail);
  });
}

/** Скачивание с пределом по времени; оборвавшееся пробуем ещё раз */
async function download(url: string): Promise<{ res: Response; blob: Blob | null }> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_WAIT_MS) });
      return { res, blob: res.ok ? await res.blob() : null };
    } catch {
      if (attempt >= 1) throw new Error("Запись не скачалась: нет связи с сайтом.");
    }
  }
}

async function readInfo(file: File): Promise<{ duration: number; aspect: number }> {
  const probe = document.createElement("video");
  probe.preload = "metadata";
  probe.src = URL.createObjectURL(file);
  try {
    await once(probe, "loadedmetadata");
    return { duration: probe.duration, aspect: probe.videoWidth / probe.videoHeight };
  } finally {
    URL.revokeObjectURL(probe.src);
  }
}

export default function CameraClient() {
  const { t, about } = useLanguage();
  const videoRef = useRef<HTMLVideoElement>(null);
  const readerRef = useRef<FrameReader | null>(null);

  const [source, setSource] = useState<Source>("file");
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [running, setRunning] = useState(false);
  const [askMore, setAskMore] = useState(false);
  const [message, setMessage] = useState<{
    kind: "error" | "info";
    text: string;
    /** Показать ссылку на отчёт */
    report?: boolean;
  } | null>(null);

  const [clips, setClipsState] = useState<Clip[]>([]);
  // цикл проверки запускается сразу после открытия, до следующей отрисовки
  const clipsRef = useRef<Clip[]>([]);
  const setClips = useCallback((next: Clip[]) => {
    clipsRef.current = next;
    setClipsState(next);
  }, []);
  /** Поля записей меняем на месте (их держит цикл проверки), а экран обновляем так */
  const refreshClips = useCallback(() => setClipsState([...clipsRef.current]), []);
  const [shown, setShown] = useState<Clip | null>(null);
  const [loadingClip, setLoadingClip] = useState(false);
  const [recordings, setRecordings] = useState<Recording[] | null>(null);
  const [progress, setProgress] = useState<{ clip: number; time: number } | null>(null);

  const [intervalSec, setIntervalSec] = useState(DEFAULT_INTERVAL.file);
  /** Выключен — камера работает и отчитывается, но без платных запросов и записи в базу */
  const [aiOn, setAiOn] = useState(false);
  const [cropRoad, setCropRoad] = useState(true);
  const [manual, setManual] = useState("");
  const [position, setPosition] = useState<{ lat: number; lng: number; fromFrame: boolean } | null>(
    null
  );

  const [frames, setFrames] = useState<FrameResult[]>([]);
  const [stats, setStats] = useState(EMPTY_STATS);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [opened, setOpened] = useState<FrameResult | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const disconnectRef = useRef<(() => void) | null>(null);
  const retryRef = useRef({ timer: 0, count: 0 });
  const resumeRef = useRef({ clip: 0, time: 0 });
  const lastSentRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastSeenRef = useRef<{ lat: number; lng: number; at: number } | null>(null);
  const lastThumbRef = useRef("");
  /** Хэш видео → номер записи, где оно встретилось первым */
  const seenClipsRef = useRef(new Map<string, string>());
  /** Запись, которую человек открыл последней: опоздавшие скачивания её не вытеснят */
  const viewRef = useRef<Clip | null>(null);
  const autoStartRef = useRef(false);
  const sentRef = useRef(0);
  const confirmAtRef = useRef(CONFIRM_EVERY);
  const errorsRef = useRef(0);
  const inFlightRef = useRef(new Set<Promise<void>>());
  const frameIdRef = useRef(0);
  /** Растёт при смене видео: ответы по старому видео в новую ленту не попадают */
  const sessionRef = useRef(0);
  // настройки можно менять на ходу: цикл проверки читает свежие значения отсюда
  const settingsRef = useRef({ intervalSec, aiOn, cropRoad, manual, source });
  settingsRef.current = { intervalSec, aiOn, cropRoad, manual, source };

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
    setLoadingClip(false);
  }, []);

  const disconnect = useCallback(() => {
    stop();
    disconnectRef.current?.();
    disconnectRef.current = null;
    clearTimeout(retryRef.current.timer);
    setWaiting(false);
    setConnected(false);
    setConnecting(false);
    setAskMore(false);
    setPosition(null);
  }, [stop]);

  useEffect(() => disconnect, [disconnect]);
  useEffect(
    () => () => {
      readerRef.current?.dispose();
      readerRef.current = null;
    },
    []
  );

  function resetResults() {
    sessionRef.current += 1;
    setFrames([]);
    setStats(EMPTY_STATS);
    setWarnings([]);
    resumeRef.current = { clip: 0, time: 0 };
    lastSentRef.current = null;
    lastSeenRef.current = null;
    lastThumbRef.current = "";
    sentRef.current = 0;
    confirmAtRef.current = CONFIRM_EVERY;
    errorsRef.current = 0;
    setProgress(null);
    for (const clip of clipsRef.current) clip.done = false;
  }

  function chooseSource(next: Source) {
    if (next === source) return;
    disconnect();
    resetResults();
    setClips([]);
    setMessage(null);
    setIntervalSec(DEFAULT_INTERVAL[next]);
    setSource(next);
  }

  // --- Источники видео ---

  async function openFiles(list: FileList | null) {
    if (!list?.length) return;
    disconnect();
    resetResults();
    setMessage(null);
    setConnecting(true);
    const { clips: files, problems } = await collectClips(Array.from(list));
    const ready: Clip[] = [];
    for (const file of files) {
      try {
        ready.push({ name: file.name, file, duration: (await readInfo(file)).duration, picked: true });
      } catch (err) {
        problems.push(`${file.name}: ${(err as Error).message}`);
      }
    }
    setConnecting(false);
    setClips(ready);
    if (problems.length) setMessage({ kind: "error", text: problems.join("; ") });
    if (!ready.length) return;
    await showClip(ready[0]);
    setConnected(true);
    if (!settingsRef.current.aiOn) void start();
  }

  /** Записи дороги, которые регистратор уже передал на сервер; машина может быть выключена */
  async function loadRecordings() {
    setMessage(null);
    setConnecting(true);
    try {
      const res = await fetch(`/api/camera/recordings?days=${RECORDING_DAYS}`);
      const data = (await res.json()) as { recordings?: Recording[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setRecordings(data.recordings ?? []);
    } catch (err) {
      setMessage({ kind: "error", text: (err as Error).message });
    } finally {
      setConnecting(false);
    }
  }

  async function openRecordings(list: Recording[]) {
    disconnect();
    resetResults();
    seenClipsRef.current.clear();
    setMessage(null);
    setConnecting(true);
    // по порядку поездки: от ранних к поздним
    const next: Clip[] = [...list]
      .sort((a, b) => a.at.localeCompare(b.at))
      .map((r, i) => {
        const dark = sunAltitude(new Date(r.at), r.lat ?? CITY.lat, r.lng ?? CITY.lng) < 0;
        return {
          name: `${dayOf(r.at)}, запись ${i + 1}`,
          file: null,
          recordingId: r.id,
          at: r.at,
          duration: null,
          dark,
          picked: !dark,
        };
      });
    setClips(next);
    setConnected(true);
    setConnecting(false);
    // первую дневную показываем сразу; что проверять, выбирает человек
    for (const clip of [...next.filter((c) => !c.dark), ...next.filter((c) => c.dark)]) {
      if (await view(clip)) return;
      if (clipsRef.current !== next) return; // уже открыли другой день
      if (!(clip.failure instanceof SkipClip)) return; // нет связи — остальные не перебираем
    }
  }

  /** Показать запись, не запуская проверку. true — видео открылось */
  async function view(clip: Clip): Promise<boolean> {
    setMessage(null);
    setLoadingClip(true);
    setShown(clip);
    viewRef.current = clip;
    // недосмотренная запись начнётся сначала: в плеере теперь другая
    resumeRef.current = { clip: 0, time: 0 };
    try {
      await loadClip(clip);
      if (viewRef.current !== clip) return false;
      await showClip(clip);
      return true;
    } catch (err) {
      if (viewRef.current === clip && !(err instanceof SkipClip)) {
        setMessage({ kind: "error", text: (err as Error).message });
      }
      return false;
    } finally {
      if (viewRef.current === clip) setLoadingClip(false);
      refreshClips();
    }
  }

  /** Скачивает запись с сервера; повторный вызов ждёт то же скачивание */
  function loadClip(clip: Clip): Promise<void> {
    if (clip.failure) return Promise.reject(clip.failure);
    if (clip.file) return Promise.resolve();
    clip.loading ??= (async () => {
      const { res, blob } = await download(recordingUrl(clip.recordingId!));
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        const text = data.error ?? `HTTP ${res.status}`;
        const error = res.status === 422 ? new SkipClip(text) : new Error(text);
        if (res.status === 404) clip.failure = error;
        throw error;
      }
      const file = new File([blob!], clip.name, { type: "video/mp4" });
      const info = await readInfo(file);
      // то же правило, что на сервере (MAX_ROAD_ASPECT), — на случай старой копии в кэше браузера
      if (info.aspect > MAX_ROAD_ASPECT) throw new SkipClip("Запись не с камеры дороги.");
      const hash = res.headers.get("X-Recording-Hash") ?? "";
      const owner = seenClipsRef.current.get(hash);
      if (hash && owner && owner !== clip.recordingId) throw new SkipClip("Такая запись уже была.");
      seenClipsRef.current.set(hash, clip.recordingId!);
      clip.file = file;
      clip.duration = info.duration;
    })()
      .catch((err) => {
        if (err instanceof SkipClip) {
          clip.failure = err;
          clip.picked = false;
        }
        throw err;
      })
      .finally(() => {
        clip.loading = undefined;
      });
    return clip.loading;
  }

  async function showClip(clip: Clip) {
    await loadClip(clip);
    setShown(clip);
    const file = clip.file!;
    const video = videoRef.current!;
    disconnectRef.current?.();
    const url = URL.createObjectURL(file);
    disconnectRef.current = () => {
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    };
    video.src = url;
    await once(video, "loadeddata");
  }

  async function openTab() {
    setMessage(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setMessage({
        kind: "error",
        text: "Этот браузер не умеет показывать другую вкладку. Откройте страницу на компьютере в Chrome или Edge.",
      });
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 10 },
        audio: false,
      });
    } catch {
      return; // пользователь закрыл окно выбора
    }
    resetResults();
    const video = videoRef.current!;
    video.srcObject = stream;
    disconnectRef.current = () => {
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    };
    stream.getVideoTracks()[0].addEventListener("ended", () => {
      disconnect();
      setMessage({ kind: "info", text: "Показ вкладки остановлен." });
    });
    await video.play().catch(() => {});
    setConnected(true);
  }

  /** auto — повторная попытка после ожидания: ленту не чистим и отчёт запускаем сами */
  async function openLive(auto = false) {
    if (!auto) {
      retryRef.current.count = 0;
      setMessage(null);
    }
    setWaiting(false);
    setConnecting(true);
    const status = await fetch("/api/camera/status")
      .then((r) => r.json() as Promise<{ ready?: boolean; error?: string | null }>)
      .catch(() => ({ ready: false, error: "Сайт не отвечает." }));
    if (!status.ready) {
      setConnecting(false);
      setMessage({ kind: "error", text: status.error ?? "Камера пока недоступна." });
      return;
    }
    const mpegts = (await import("mpegts.js")).default;
    if (!mpegts.isSupported()) {
      setConnecting(false);
      setMessage({ kind: "error", text: "Этот браузер не поддерживает живое видео. Откройте Chrome или Edge." });
      return;
    }
    if (!auto) resetResults();
    const video = videoRef.current!;
    const player = mpegts.createPlayer(
      // звук не нужен, а его кодек у регистраторов браузер часто не понимает
      { type: "flv", isLive: true, hasAudio: false, url: "/api/camera/stream" },
      { enableStashBuffer: false, liveBufferLatencyChasing: true }
    );
    disconnectRef.current = () => player.destroy();
    const fail = async (fallback: string) => {
      const wasRunning = abortRef.current !== null;
      disconnect();
      const session = sessionRef.current;
      const s = await fetch("/api/camera/status")
        .then((r) => r.json() as Promise<{ error?: string | null; offline?: boolean }>)
        .catch(() => null);
      if (session !== sessionRef.current) return;
      // ждать есть смысл, если машина выключена или поток оборвался без причины
      const temporary = s !== null && (s.offline || !s.error);
      if (!temporary || retryRef.current.count >= MAX_LIVE_RETRIES) {
        setMessage({ kind: "error", text: s?.error ?? fallback });
        return;
      }
      setMessage({
        kind: "info",
        text: `${s.error ?? fallback} Проверяю каждую минуту: как только камера включится, видео откроется само.`,
      });
      retryRef.current.count += 1;
      autoStartRef.current = wasRunning || !settingsRef.current.aiOn;
      setWaiting(true);
      retryRef.current.timer = window.setTimeout(() => void openLive(true), RETRY_LIVE_MS);
    };
    player.on(mpegts.Events.ERROR, () => fail("Видео с камеры прервалось."));
    player.on(mpegts.Events.LOADING_COMPLETE, () => fail("Камера закрыла поток."));
    player.attachMediaElement(video);
    player.load();
    video.addEventListener(
      "playing",
      () => {
        setConnecting(false);
        setConnected(true);
        if (!auto) return;
        setMessage(null);
        if (autoStartRef.current) void start();
      },
      { once: true }
    );
    void Promise.resolve(player.play()).catch(() => {});
  }

  // --- Один кадр: координаты → ИИ → лента ---

  const analyze = useCallback(
    async (rowId: number, image: string, place: { lat: number; lng: number }, clip?: Clip) => {
      // «Остановить» не обрывает уже отправленный кадр: он оплачен, результат дойдёт в ленту
      const session = sessionRef.current;
      const finish = (r: Partial<FrameResult>) =>
        setFrames((list) =>
          list.map((f) => (f.id === rowId ? { ...f, pending: false, ...r } : f))
        );
      let error: string;
      let needLogin = false;
      try {
        const res = await fetch("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            imageBase64: image.slice(image.indexOf(",") + 1),
            latitude: place.lat,
            longitude: place.lng,
            address: "Камера (авто)",
            shotAt: clip?.at,
          }),
        });
        const data = await res.json();
        if (session !== sessionRef.current) return;
        if (Array.isArray(data.warnings)) {
          const fresh = data.warnings as string[];
          // тот же список — та же ссылка, чтобы не перерисовывать экран на каждый кадр
          setWarnings((old) => (old.join() === fresh.join() ? old : fresh));
        }
        if (res.ok) {
          const defects: FoundDefect[] = data.defects ?? [];
          errorsRef.current = 0;
          // одна яма видна на нескольких кадрах подряд: считаем её один раз
          const fresh = defects.filter((d) => !d.known).length;
          if (clip) {
            clip.checked = (clip.checked ?? 0) + 1;
            clip.found = (clip.found ?? 0) + fresh;
            clip.damaged ||= defects.length > 0;
            refreshClips();
          }
          finish({
            defects,
            condition: data.condition,
            photo: defects.length ? image : undefined,
          });
          setStats((s) => ({
            ...s,
            defects: s.defects + fresh,
            cost: s.cost + (data.usage?.costUsd ?? 0),
          }));
          return;
        }
        error = data.error ?? `HTTP ${res.status}`;
        needLogin = res.status === 401;
        // распознано, но не сохранилось: за кадр заплачено, находку всё равно показываем
        if (data.defects?.length) finish({ defects: data.defects, photo: image });
      } catch (err) {
        if (session !== sessionRef.current) return;
        error = err instanceof Error ? err.message : "нет связи с сайтом";
      }
      finish({ error });
      if (needLogin) {
        stop();
        setMessage({ kind: "error", text: error });
      } else if (++errorsRef.current >= MAX_ERRORS_IN_ROW) {
        stop();
        setMessage({ kind: "error", text: `Проверка остановлена, ИИ не отвечает: ${error}` });
      }
    },
    [stop, refreshClips]
  );

  const processFrame = useCallback(
    async (time: string, at: number, clip?: Clip) => {
      const video = videoRef.current!;
      if (!video.videoWidth || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      const { aiOn: useAi, cropRoad: crop, manual: manualText, source: src } = settingsRef.current;
      const session = sessionRef.current;
      readerRef.current ??= createFrameReader();
      const frame = await readerRef.current.read(video, { trim: src === "tab", crop, image: useAi });
      if (session !== sessionRef.current) return;
      const { reading, thumb, image } = frame;

      let place: { lat: number; lng: number } | null = null;
      if (reading) {
        const seen = lastSeenRef.current;
        lastSeenRef.current = { ...reading, at };
        const jumped =
          seen !== null &&
          distanceM(seen, reading) > 150 + MAX_SPEED_MS * Math.max(1, Math.abs(at - seen.at));
        if (!jumped) place = reading;
      } else {
        place = parseManual(manualText);
      }
      setPosition(place && { ...place, fromFrame: Boolean(reading) });
      setStats((s) => ({ ...s, seen: s.seen + 1, noGps: s.noGps + (place ? 0 : 1) }));

      const add = (r: Partial<FrameResult>) => {
        const row = { id: ++frameIdRef.current, time, thumb, defects: null, ...place, ...r };
        setFrames((list) => [row, ...list].slice(0, MAX_FEED));
        return row.id;
      };

      // живая картинка всегда хоть немного меняется; точная копия — видео встало
      const frozen = src !== "file" && thumb === lastThumbRef.current;
      lastThumbRef.current = thumb;
      if (frozen) {
        add({ error: "Картинка не меняется: видео на паузе или камера зависла" });
        return;
      }

      if (!useAi || !image) {
        add({});
        return;
      }
      if (!place) return;
      if (reading && lastSentRef.current && distanceM(lastSentRef.current, place) < MIN_MOVE_M) {
        setStats((s) => ({ ...s, still: s.still + 1 }));
        return;
      }
      lastSentRef.current = place;
      sentRef.current += 1;
      setStats((s) => ({ ...s, sent: s.sent + 1 }));
      const request = analyze(add({ pending: true }), image, place, clip).finally(() => {
        inFlightRef.current.delete(request);
      });
      inFlightRef.current.add(request);
    },
    [analyze]
  );

  // --- Цикл проверки ---

  async function start() {
    setMessage(null);
    setAskMore(false);
    errorsRef.current = 0;
    if (sentRef.current >= confirmAtRef.current) confirmAtRef.current = sentRef.current + CONFIRM_EVERY;
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    setRunning(true);

    const needConfirm = () => {
      if (sentRef.current < confirmAtRef.current) return false;
      stop();
      setAskMore(true);
      return true;
    };

    const sleeper = createSleeper();
    /** Место для следующего запроса к ИИ */
    const freeSlot = async () => {
      while (inFlightRef.current.size >= MAX_IN_FLIGHT) await Promise.race(inFlightRef.current);
    };
    try {
      if (settingsRef.current.source === "file") {
        if (await runClips(signal, needConfirm, sleeper.sleep, freeSlot)) {
          await Promise.all(inFlightRef.current);
          if (signal.aborted) return;
          resumeRef.current = { clip: 0, time: 0 };
          setProgress(null);
          const { aiOn: paid } = settingsRef.current;
          for (const clip of clipsRef.current) {
            // оплаченные записи снимаем с отметки, чтобы случайно не проверить второй раз
            if (paid && clip.done && clip.recordingId) clip.picked = false;
            clip.done = false;
          }
          refreshClips();
          setMessage({
            kind: "info",
            text: paid
              ? "Проверка закончена. Результат уже на главном экране и в отчёте."
              : "Записи прошли до конца. ИИ был выключен, в базу ничего не записано.",
            report: paid,
          });
        }
        return;
      }
      while (!signal.aborted && !needConfirm()) {
        const began = Date.now();
        await freeSlot();
        await processFrame(new Date().toLocaleTimeString("ru-RU"), began / 1000);
        await sleeper.sleep(Math.max(0, settingsRef.current.intervalSec * 1000 - (Date.now() - began)));
      }
    } catch (err) {
      if (!signal.aborted) setMessage({ kind: "error", text: (err as Error).message });
    } finally {
      sleeper.dispose();
      refreshClips(); // место остановки лежит в ref: без этого кнопка не узнает о нём
      if (abortRef.current === controller) stop();
    }
  }

  /**
   * Проигрывает записи подряд с обычной скоростью и по ходу снимает кадры.
   * true — дошли до конца; иначе место остановки лежит в resumeRef.
   */
  async function runClips(
    signal: AbortSignal,
    needConfirm: () => boolean,
    sleep: (ms: number) => Promise<void>,
    freeSlot: () => Promise<void>
  ): Promise<boolean> {
    const list = clipsRef.current;
    const video = videoRef.current!;
    let failed = 0;
    viewRef.current = null;
    const waiting = () => list.filter((c) => c.picked && !c.done);
    for (;;) {
      const paused = list[resumeRef.current.clip];
      const from = paused?.picked && !paused.done ? resumeRef.current.time : 0;
      const clip = from > 0 ? paused : waiting()[0];
      if (!clip) break;
      const i = list.indexOf(clip);
      setProgress({ clip: i, time: from });
      for (const upcoming of waiting().filter((c) => c !== clip).slice(0, PRELOAD)) loadClip(upcoming).catch(() => {});
      if (from === 0) {
        lastSeenRef.current = null; // другой ролик — другое место
        if (!clip.file) setLoadingClip(true);
        try {
          await loadClip(clip);
          if (signal.aborted) return false;
          await showClip(clip);
          failed = 0;
        } catch (err) {
          if (signal.aborted) return false;
          clip.done = true;
          resumeRef.current = { clip: 0, time: 0 };
          refreshClips();
          if (err instanceof SkipClip) continue;
          // одна битая запись не должна остановить проверку всего дня
          const error = (err as Error).message;
          if (++failed >= MAX_ERRORS_IN_ROW) throw err;
          setFrames((rows) =>
            [
              { id: ++frameIdRef.current, time: clip.name, thumb: "", defects: null, error },
              ...rows,
            ].slice(0, MAX_FEED)
          );
          continue;
        } finally {
          if (!signal.aborted) setLoadingClip(false);
        }
      } else video.currentTime = from;

      let broken = 0;
      let brokenAt = 0;
      let movedAt = Date.now();
      let lastTime = -1;
      let replayed = false;
      for (let next = from; !video.ended; await sleep(40)) {
        if (signal.aborted || (video.currentTime >= next && needConfirm())) {
          video.pause();
          resumeRef.current = { clip: i, time: next };
          return false;
        }
        if (video.currentTime !== lastTime || video.paused || document.hidden) {
          lastTime = video.currentTime;
          movedAt = Date.now();
        }
        // бывает, что на битом месте браузер не сообщает об ошибке, а просто замирает
        const stuck = Date.now() - movedAt > STUCK_MS;
        if (stuck && !replayed) {
          // чаще всего помогает открыть запись заново; снятые кадры второй раз не берём
          replayed = true;
          await showClip(clip).catch(() => {});
          movedAt = Date.now();
          continue;
        }
        if (video.error || stuck) {
          movedAt = Date.now();
          // на битом кадре браузер бросает файл целиком: открываем заново со следующего ключевого
          // кадра (они идут раз в секунду), теряем только эту секунду
          const after = Math.floor(Math.max(video.currentTime, brokenAt)) + 1.1;
          brokenAt = after;
          if (after >= clip.duration! || ++broken > MAX_BROKEN) break;
          try {
            await showClip(clip);
            const seeked = once(video, "seeked");
            video.currentTime = after;
            await seeked;
          } catch {
            // и здесь битое — на следующем проходе шагнём ещё на секунду
          }
          next = Math.max(next, after);
          continue;
        }
        if (video.currentTime < next) {
          // браузер сам ставит видео на паузу, когда страницу не видно
          if (video.paused) await video.play().catch(() => {});
          continue;
        }
        if (inFlightRef.current.size >= MAX_IN_FLIGHT) {
          video.pause();
          await freeSlot();
        }
        const t = video.currentTime;
        setProgress({ clip: i, time: t });
        const label = clip.recordingId
          ? `${clip.name}, ${Math.round(t)} сек`
          : list.length > 1
            ? `${i + 1} · ${clock(t)}`
            : clock(t);
        const shot = processFrame(label, t, clip);
        if (video.paused) await video.play().catch(() => {});
        await shot;
        next += settingsRef.current.intervalSec;
      }
      // скачанные записи в памяти не копим: повторно их отдаст кэш браузера
      if (clip.recordingId) clip.file = null;
      clip.done = true;
      resumeRef.current = { clip: 0, time: 0 };
      refreshClips();
    }
    return !signal.aborted;
  }

  // --- Экран ---

  // у записей с сервера длина известна только после скачивания
  const fromServer = clips.some((c) => c.recordingId);
  const totalSec = clips.reduce((n, c) => n + (c.duration ?? 0), 0);
  const expected = clips.reduce((n, c) => n + Math.ceil((c.duration ?? 0) / intervalSec), 0);
  const recordingDays = Array.from(new Set((recordings ?? []).map((r) => dayOf(r.at))));
  const lastFound = frames.find((f) => f.photo && f.defects?.length);
  const manualBad = manual.trim() !== "" && !parseManual(manual);
  const paused = !running && (resumeRef.current.time > 0 || clips.some((c) => c.done));
  const left = clips.filter((c) => c.picked && !c.done);
  const price = left.length * Math.ceil(CLIP_SEC / intervalSec) * COST_PER_FRAME_USD;
  const setPicked = (test: (clip: Clip) => boolean) => {
    for (const clip of clips) clip.picked = !(clip.failure instanceof SkipClip) && test(clip);
    refreshClips();
  };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-slate-100 lg:h-[100dvh]">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
        <Link
          href="/admin"
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-slate-300 px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 lg:min-h-[36px]"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" aria-hidden>
            <path d="M15 18l-6-6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {t("Админ-панель")}
        </Link>
        <h1 className="text-lg font-bold tracking-tight text-slate-900">{t("Камера скорой")}</h1>
        <LanguageSwitch className="ml-auto sm:order-last sm:ml-0" />
        <div role="tablist" aria-label={t("Источник видео")} className="flex w-full gap-1 rounded-lg bg-slate-100 p-1 sm:ml-auto sm:w-auto">
          {SOURCES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={source === s.id}
              onClick={() => chooseSource(s.id)}
              className={`min-h-[40px] flex-1 rounded-md px-3 text-sm font-medium transition-colors sm:flex-none lg:min-h-[32px] ${
                source === s.id ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {t(s.label)}
            </button>
          ))}
        </div>
      </header>

      <main className="grid min-h-0 flex-1 gap-4 p-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] sm:p-5">
        {/* Видео и управление */}
        <section className="flex min-h-0 flex-col gap-3 lg:overflow-y-auto">
          <div className="relative aspect-[4/3] w-full shrink-0 overflow-hidden rounded-xl bg-slate-900">
            <video
              ref={videoRef}
              muted
              playsInline
              controls={connected && source === "file" && !running}
              className="h-full w-full object-contain"
            />
            {connected && loadingClip && (
              <p role="status" className="absolute inset-x-0 top-1/2 mx-auto w-fit -translate-y-1/2 rounded-lg bg-slate-900/85 px-4 py-2.5 text-sm text-white">
                {t("Загружаю запись…")}
              </p>
            )}
            {!connected && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-slate-900 px-6 text-center">
                <p className="max-w-sm text-sm leading-relaxed text-slate-300">
                  {source === "file" &&
                    (recordings === null
                      ? t("Записи дороги, которые камера уже передала на сервер. Машина может быть выключена.")
                      : recordings.length === 0
                        ? t("За {n} дней записей дороги нет.", { n: RECORDING_DAYS })
                        : t("За {n} дней: {list}. Выберите день.", { n: RECORDING_DAYS, list: t(records(recordings.length)) }))}
                  {source === "tab" &&
                    t("Откройте камеру на video.citypoint.ru в соседней вкладке. Нажмите кнопку, выберите эту вкладку, разверните в ней видео на весь экран и вернитесь сюда.")}
                  {source === "live" &&
                    t("Видео идёт с регистратора напрямую через API. Поток расходует трафик SIM-карты и сам отключается через 30 минут.")}
                </p>
                {source === "file" ? (
                  <>
                    {recordings === null ? (
                      <button
                        type="button"
                        disabled={connecting}
                        onClick={() => void loadRecordings()}
                        className="min-h-[48px] rounded-lg bg-white px-5 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-200 disabled:opacity-60"
                      >
                        {t(connecting ? "Загружаю…" : "Показать записи с камеры")}
                      </button>
                    ) : (
                      recordings.length > 0 && (
                        <ul className="grid max-h-[55%] w-full max-w-md grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
                          {recordingDays.map((day) => {
                            const list = recordings.filter((r) => dayOf(r.at) === day);
                            return (
                              <li key={day}>
                                <button
                                  type="button"
                                  disabled={connecting}
                                  onClick={() => void openRecordings(list)}
                                  className="w-full rounded-lg bg-white/10 px-3 py-2.5 text-left text-white transition-colors hover:bg-white/20 disabled:opacity-60"
                                >
                                  <span className="block text-sm font-semibold">{t(day)}</span>
                                  <span className="block text-xs text-slate-300">{t(records(list.length))}</span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )
                    )}
                    <label className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg px-4 text-sm font-medium text-slate-300 underline-offset-4 transition-colors focus-within:ring-2 focus-within:ring-sky-400 hover:text-white hover:underline">
                      {t(connecting && recordings !== null ? "Открываю…" : "Или выбрать файл с компьютера")}
                      <input
                        type="file"
                        multiple
                        accept="video/*,.rar,.zip"
                        className="sr-only"
                        onChange={(e) => {
                          void openFiles(e.target.files);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={connecting}
                    onClick={() => {
                      if (waiting) {
                        disconnect();
                        setMessage(null);
                      } else void (source === "tab" ? openTab() : openLive());
                    }}
                    className="min-h-[48px] rounded-lg bg-white px-5 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-200 disabled:opacity-60"
                  >
                    {t(connecting ? "Подключаюсь…" : waiting ? "Не ждать" : source === "tab" ? "Выбрать вкладку" : "Подключиться")}
                  </button>
                )}
              </div>
            )}
            {connected && position && (running || source !== "file") && (
              <p className="absolute bottom-3 right-3 rounded-md bg-slate-900/80 px-2.5 py-1.5 text-xs tabular-nums text-white">
                {position.lat.toFixed(5)}, {position.lng.toFixed(5)}
                <span className="ml-2 text-slate-300">
                  {t(position.fromFrame ? "GPS с кадра" : "введены вручную")}
                </span>
              </p>
            )}
          </div>

          {message && (
            <p
              role={message.kind === "error" ? "alert" : "status"}
              className={`rounded-lg px-4 py-3 text-sm ${
                message.kind === "error" ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800"
              }`}
            >
              {message.text.split("; ").map((part) => t(part)).join("; ")}
              {message.report && (
                <Link href="/report" className="ml-2 font-semibold underline underline-offset-4">
                  {t("Открыть отчёт")}
                </Link>
              )}
            </p>
          )}

          {warnings.length > 0 && (
            <ul role="status" className="grid gap-1.5 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {warnings.map((text) => (
                <li key={text}>{t(text)}</li>
              ))}
            </ul>
          )}

          {askMore && (
            <p role="alert" className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {t("Отправлено кадров: {n}. Каждый кадр — платный запрос к ИИ. Нажмите «Продолжить», чтобы проверить ещё {more}.", {
                n: stats.sent,
                more: CONFIRM_EVERY,
              })}
            </p>
          )}

          {connected && (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => (running ? stop() : void start())}
                  disabled={!running && (manualBad || (source === "file" && left.length === 0))}
                  className={`min-h-[48px] flex-1 rounded-lg px-5 text-sm font-semibold text-white transition-colors disabled:opacity-50 sm:flex-none ${
                    running ? "bg-red-600 hover:bg-red-700" : "bg-slate-900 hover:bg-slate-700"
                  }`}
                >
                  {running
                    ? t("Остановить")
                    : fromServer && left.length === 0
                      ? t("Отметьте записи")
                      : t(askMore || paused ? "Продолжить" : aiOn ? "Искать дефекты" : "Запустить") +
                      (fromServer ? `, ${t(records(left.length))}` : "")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    disconnect();
                    resetResults();
                    setClips([]);
                    setMessage(null);
                  }}
                  className="min-h-[48px] rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
                >
                  {t(source !== "file" ? "Отключить" : fromServer ? "Другой день" : "Другие записи")}
                </button>
                {source === "file" && (
                  <p className="w-full text-sm text-slate-500 sm:ml-auto sm:w-auto">
                    {fromServer
                      ? running && progress
                        ? t("Идёт {name}", { name: t(clips[progress.clip].name) })
                        : aiOn && left.length > 0
                          ? t("Проверка обойдётся примерно в ${price}", { price: price.toFixed(2) })
                          : ""
                      : progress
                        ? clips.length > 1
                          ? t("Ролик {i} из {n}", { i: progress.clip + 1, n: clips.length })
                          : clock(progress.time)
                        : `${clips.length > 1 ? `${t("Роликов: {n}", { n: clips.length })}, ` : ""}${clock(totalSec)}, ${t("до {n} кадров", { n: expected })}`}
                  </p>
                )}
              </div>

              {fromServer && (
                <div className="mt-4 border-t border-slate-100 pt-3">
                  <div className="flex flex-wrap items-center gap-x-1 text-sm">
                    <p className="mr-auto font-medium text-slate-900">{t("Что проверить")}</p>
                    {(
                      [
                        ["Дневные", (c: Clip) => !c.dark],
                        ["Все", () => true],
                        ["Снять отметки", () => false],
                      ] as [string, (c: Clip) => boolean][]
                    ).map(([label, test]) => (
                      <button
                        key={label}
                        type="button"
                        disabled={running}
                        onClick={() => setPicked(test)}
                        className="min-h-[44px] rounded-md px-2.5 font-medium text-sky-700 underline-offset-4 hover:underline disabled:opacity-50"
                      >
                        {t(label)}
                      </button>
                    ))}
                  </div>
                  <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
                    {clips.map((clip, i) => {
                      const skipped = clip.failure instanceof SkipClip;
                      return (
                        <li
                          key={clip.recordingId}
                          className={`flex items-center ${shown === clip ? "bg-sky-50" : ""}`}
                        >
                          <label className="flex min-h-[48px] w-12 shrink-0 cursor-pointer items-center justify-center">
                            <input
                              type="checkbox"
                              checked={clip.picked}
                              disabled={running || skipped}
                              onChange={(e) => {
                                clip.picked = e.target.checked;
                                refreshClips();
                              }}
                              aria-label={t("Проверить запись {n}", { n: i + 1 })}
                              className="h-5 w-5 rounded border-slate-300 accent-slate-900 disabled:opacity-40"
                            />
                          </label>
                          <button
                            type="button"
                            disabled={running || skipped}
                            aria-current={shown === clip ? "true" : undefined}
                            onClick={() => void view(clip)}
                            className="flex min-h-[48px] min-w-0 flex-1 flex-wrap items-center gap-x-3 py-1.5 pr-3 text-left text-sm disabled:cursor-default"
                          >
                            <span className={`font-medium ${skipped ? "text-slate-400" : "text-slate-900"}`}>
                              {t("Запись {n}", { n: i + 1 })}
                            </span>
                            <span className="tabular-nums text-slate-600">{t("около {time}", { time: timeOf(clip.at!) })}</span>
                            {clip.dark && !skipped && <span className="text-slate-500">{t("темно")}</span>}
                            <span
                              className={`ml-auto ${clip.found ? "font-semibold text-red-700" : "text-slate-500"}`}
                            >
                              {skipped
                                ? t(clip.failure!.message)
                                : clip.checked
                                  ? clip.found
                                    ? t("Найдено: {n}", { n: clip.found })
                                    : clip.damaged
                                      ? t("Уже на карте")
                                      : t("Дефектов нет")
                                  : ""}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-2 text-sm text-slate-500">
                    {t("Нажмите на запись, чтобы посмотреть её бесплатно. Проверяются только отмеченные.")}
                  </p>
                </div>
              )}

              <div className="mt-4 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
                <label className="flex min-h-[44px] items-center gap-2.5 text-sm text-slate-700 sm:col-span-2">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={aiOn}
                    disabled={running}
                    onChange={(e) => {
                      resetResults();
                      setMessage(null);
                      setAskMore(false);
                      setAiOn(e.target.checked);
                    }}
                    className="h-5 w-5 shrink-0 rounded border-slate-300 accent-slate-900 disabled:opacity-50"
                  />
                  <span>
                    <span className="block font-medium text-slate-900">{t("Искать дефекты через ИИ")}</span>
                    <span className="block text-slate-500">
                      {aiOn
                        ? stats.sent
                          ? t("Расход: около ${cost} за {frames}. Дефекты сразу попадают на дашборд.", {
                              cost: stats.cost.toFixed(2),
                              frames: t(`${stats.sent} ${plural(stats.sent, "кадр", "кадра", "кадров")}`),
                            })
                          : t("Каждый кадр — платный запрос. Дефекты сразу попадают на дашборд.")
                        : t("Выключено: только видео, время и координаты. В базу ничего не пишется.")}
                    </span>
                  </span>
                </label>
                <label className="block text-sm text-slate-700">
                  {t("Отчёт каждые")}
                  <select
                    value={intervalSec}
                    onChange={(e) => setIntervalSec(Number(e.target.value))}
                    className="mt-1 block min-h-[44px] w-full rounded-md border border-slate-300 bg-white px-3 text-base sm:text-sm"
                  >
                    {[1, 2, 3, 5, 7, 10, 15].map((n) => (
                      <option key={n} value={n}>
                        {t("{n} сек", { n })}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm text-slate-700">
                  {t("Координаты, если GPS на кадре не читается")}
                  <input
                    value={manual}
                    onChange={(e) => setManual(e.target.value)}
                    placeholder="51.2249, 51.3569"
                    aria-invalid={manualBad}
                    className={`mt-1 block min-h-[44px] w-full rounded-md border px-3 text-base sm:text-sm ${
                      manualBad ? "border-red-500" : "border-slate-300"
                    }`}
                  />
                </label>
                <label className="flex min-h-[44px] items-center gap-2.5 text-sm text-slate-700 sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={cropRoad}
                    onChange={(e) => setCropRoad(e.target.checked)}
                    className="h-5 w-5 rounded border-slate-300 accent-slate-900"
                  />
                  {t("Отправлять только дорогу, без неба и капота")}
                </label>
              </div>
            </div>
          )}

          {lastFound && (
            <button
              type="button"
              onClick={() => setOpened(lastFound)}
              className="block w-full shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white text-left transition-colors hover:border-slate-400"
            >
              <PhotoWithMarks src={lastFound.photo!} marks={lastFound.defects!} />
              <span className="block px-4 py-3">
                <span className="block text-sm font-semibold text-slate-900">
                  {t("Последняя находка: {list}", { list: lastFound.defects!.map((d) => t(TYPE_LABELS[d.type]).toLowerCase()).join(", ") })}
                </span>
                <span className="mt-1 block text-sm leading-relaxed text-slate-600">
                  {about(lastFound.defects![0].description)}
                </span>
              </span>
            </button>
          )}
        </section>

        {/* Карта и результаты */}
        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="isolate h-64 shrink-0 lg:h-[42%]">
            <CameraMap frames={frames} />
          </div>
          <dl className="grid grid-cols-3 divide-x divide-slate-200 border-y border-slate-200 text-center">
            {(aiOn
              ? [
                  ["Проверено кадров", stats.sent],
                  ["Найдено дефектов", stats.defects],
                  ["Пропущено", stats.still + stats.noGps],
                ]
              : [
                  ["Получено кадров", stats.seen],
                  ["GPS прочитан", stats.seen - stats.noGps],
                  ["Без GPS", stats.noGps],
                ]
            ).map(([label, value]) => (
              <div key={label} className="flex flex-col-reverse px-2 py-2.5">
                <dt className="text-xs text-slate-500">{t(label as string)}</dt>
                <dd className="text-xl font-bold tabular-nums text-slate-900">{value}</dd>
              </div>
            ))}
          </dl>
          {stats.still + stats.noGps > 0 && (aiOn || source === "tab") && (
            <p className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600">
              {[
                stats.still && t("машина стояла: {n}", { n: stats.still }),
                stats.noGps && t("не прочитан GPS: {n}", { n: stats.noGps }),
              ]
                .filter(Boolean)
                .join(", ")}
              {stats.noGps > 0 &&
                source === "tab" &&
                `. ${t("Разверните камеру на весь экран, чтобы надпись с координатами была видна целиком.")}`}
            </p>
          )}
          <ul className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto">
            {frames.length === 0 && (
              <li className="px-4 py-8 text-center text-sm text-slate-500">
                {aiOn
                  ? t("Здесь появятся проверенные кадры. Найденные дефекты сразу попадают на дашборд.")
                  : t("Здесь каждые {n} сек будет появляться отчёт: кадр, время и координаты машины.", { n: intervalSec })}
              </li>
            )}
            {frames.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-3 py-2.5">
                {f.thumb ? (
                  <PhotoWithMarks
                    src={f.thumb}
                    marks={f.defects ?? []}
                    labels={false}
                    className="w-40 shrink-0 rounded bg-slate-200"
                  />
                ) : (
                  <div className="h-12 w-40 shrink-0 rounded bg-slate-200" />
                )}
                <div className="min-w-0 flex-1">
                  {f.error && <p className="text-sm text-red-700 [overflow-wrap:anywhere]">{t(f.error)}</p>}
                  {f.error && !f.defects?.length ? null : f.pending ? (
                    <p className="text-sm text-slate-500">{t("Проверяю…")}</p>
                  ) : f.defects === null ? (
                    <p className="text-sm text-slate-600">
                      {t(f.lat === undefined ? "Кадр получен, GPS не прочитан" : "Кадр получен")}
                    </p>
                  ) : f.defects.length === 0 ? (
                    <p className="text-sm text-slate-600">
                      {t("Дефектов нет")}
                      {f.condition && `, ${t(CONDITION_LABELS[f.condition])}`}
                    </p>
                  ) : (
                    <ul className="flex flex-wrap gap-x-3 gap-y-1">
                      {f.defects.map((d, i) => (
                        <li key={i} className="flex items-center gap-1.5 text-sm font-medium text-slate-900">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ background: SEVERITY_COLORS[d.severity] }}
                            title={t(SEVERITY_LABELS[d.severity])}
                          />
                          {t(TYPE_LABELS[d.type])} {formatConfidence(d.confidence)}
                          {d.known && <span className="font-normal text-slate-500">{t("уже на карте")}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {f.defects?.[0] && (
                    <p className="mt-0.5 text-sm leading-snug text-slate-600">{about(f.defects[0].description)}</p>
                  )}
                  {f.photo && (
                    <button
                      type="button"
                      onClick={() => setOpened(f)}
                      className="mt-0.5 text-sm font-medium text-sky-700 underline-offset-4 hover:underline"
                    >
                      {t("Открыть фото")}
                    </button>
                  )}
                  <p className="mt-0.5 text-xs tabular-nums text-slate-500">
                    {t(f.time)}
                    {f.lat !== undefined && `, ${f.lat.toFixed(5)}, ${f.lng!.toFixed(5)}`}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </main>

      {opened?.photo && (
        <DefectViewer
          src={opened.photo}
          defects={opened.defects ?? []}
          title={t(opened.time)}
          lat={opened.lat}
          lng={opened.lng}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  );
}
