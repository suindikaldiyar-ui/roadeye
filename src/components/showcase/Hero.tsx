"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { Overview, PublicDefect } from "@/lib/overview";
import type { DefectType } from "@/lib/types";
import { SEVERITY_FILLS, SEVERITY_MEANING, formatConfidence } from "@/lib/constants";
import { formatDay } from "@/lib/text";
import { useLanguage } from "../Language";
import ScanStrip, { type MarkPosition } from "./ScanStrip";
import { useSize } from "./useSize";

const RoadMap = dynamic(() => import("./RoadMap"), {
  ssr: false,
  loading: () => <div className="h-full w-full bg-concrete" />,
});

/** Сколько показываем одну находку */
const SHOW_MS = 11_000;
/** На экране показа — самые важные; полный список в отчёте */
const MAX_SHOWN = 30;

const HERE: Record<DefectType, string> = {
  pothole: "Здесь яма",
  crack: "Здесь трещина",
  manhole: "Здесь разбит люк",
};

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

export default function Hero({ overview }: { overview: Overview }) {
  const { lang, t, place, about } = useLanguage();
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const rootSize = useSize(rootRef);

  const queue = useMemo(
    () => overview.defects.filter((d) => d.photo && d.box && d.status !== "fixed").slice(0, MAX_SHOWN),
    [overview.defects]
  );
  const [currentId, setCurrentId] = useState<string | null>(queue[0]?.id ?? null);
  const index = Math.max(0, queue.findIndex((d) => d.id === currentId));
  const current: PublicDefect | null = queue[index] ?? null;

  const [paused, setPaused] = useState(false);
  const [mark, setMark] = useState<MarkPosition | null>(null);
  // карту сдвинули рукой — точка уже не в её середине, линию убираем
  const [moved, setMoved] = useState(false);
  const still = reduced;

  const go = useCallback(
    (step: number) => {
      if (!queue.length) return;
      setMark(null);
      setMoved(false);
      setCurrentId(queue[(index + step + queue.length) % queue.length].id);
    },
    [queue, index]
  );

  useEffect(() => {
    if (paused || reduced || queue.length < 2) return;
    const timer = setTimeout(() => go(1), SHOW_MS);
    return () => clearTimeout(timer);
  }, [paused, reduced, queue.length, go]);

  // новая находка — показываем её сразу, это главное событие экрана
  const knownRef = useRef(new Set(overview.defects.map((d) => d.id)));
  useEffect(() => {
    const fresh = queue.find((d) => !knownRef.current.has(d.id));
    overview.defects.forEach((d) => knownRef.current.add(d.id));
    if (!fresh) return;
    setMark(null);
    setMoved(false);
    setCurrentId(fresh.id);
  }, [overview.defects, queue]);

  // линия: от рамки вниз до края кадра и дальше к точке в середине карты
  let leader: string | null = null;
  if (mark && !moved && rootSize && rootRef.current && mapRef.current) {
    const root = rootRef.current.getBoundingClientRect();
    const map = mapRef.current.getBoundingClientRect();
    const targetX = map.left - root.left + map.width / 2;
    const targetY = map.top - root.top + map.height / 2;
    const knee = map.top - root.top + 14;
    if (targetY - 16 > knee) {
      leader = `M ${mark.x} ${mark.bottom} V ${knee} L ${targetX} ${targetY - 16}`;
    }
  }

  return (
    <section ref={rootRef} aria-label={t("Находки камеры")} className="relative">
      {current ? (
        <ScanStrip key={current.id} defect={current} still={still} onFound={setMark} />
      ) : (
        <div className="flex aspect-[16/10] w-full items-center justify-center bg-[#2a3138] px-6 sm:aspect-[3/1] lg:max-h-[42dvh]">
          <p className="max-w-xl text-center text-xl leading-snug text-white sm:text-2xl">
            {t(overview.frames
              ? "На проверенных дорогах дефектов с фото пока нет. Как только камера найдёт дефект, кадр появится здесь."
              : "Проверка дорог ещё не начиналась. Здесь появится кадр с камеры, а на карте — точное место дефекта.")}
          </p>
        </div>
      )}

      <div className={`grid ${current ? "lg:grid-cols-[minmax(0,1fr)_minmax(380px,34%)]" : ""}`}>
        <div ref={mapRef} className="isolate h-[46vh] min-h-[300px] lg:h-[max(320px,calc(100dvh-4rem-min(52dvh,29.64vw)))]">
          <RoadMap
            segments={overview.segments}
            defects={overview.defects}
            focus={current}
            still={still}
            onDrag={() => setMoved(true)}
            onSelect={(id) => {
              if (!queue.some((d) => d.id === id) || id === current?.id) return;
              setMark(null);
              setMoved(false);
              setPaused(true);
              setCurrentId(id);
            }}
          />
        </div>

        <div className={`flex-col gap-4 bg-concrete p-4 sm:p-5 ${current ? "flex" : "hidden"}`}>
          {current && (
            <div className="flex flex-1 flex-col rounded-[14px] bg-sign p-2 text-white">
              {/* белая кайма внутри синего щита, как у дорожного указателя */}
              <div className="flex flex-1 flex-col rounded-[9px] border-2 border-white px-5 pb-4 pt-5" aria-live="polite">
                <p className="text-[clamp(1.9rem,2.7vw,2.9rem)] font-extrabold leading-[1.02]">{t(HERE[current.type])}</p>
                <p className="mt-2 text-xl font-semibold leading-snug [text-wrap:balance]">
                  {current.address ? place(current.address) : t("Адрес уточняется")}
                </p>
                <p
                  className="mt-3 w-fit rounded px-2.5 pb-1 pt-1.5 text-base font-bold leading-none"
                  style={{ background: SEVERITY_FILLS[current.severity] }}
                >
                  {t(SEVERITY_MEANING[current.severity])}
                </p>
                {current.description && (
                  <p className="mt-3 text-base leading-snug text-white/90">{about(current.description)}</p>
                )}
                <p className="mt-auto pt-4 text-sm tabular-nums leading-snug text-white/85">
                  {current.lat.toFixed(5)}, {current.lng.toFixed(5)}
                  <br />
                  {t("Снято {day}", { day: formatDay(current.date, lang) })}
                  {current.confidence !== null && `, ${t("ИИ уверен на {value}", { value: formatConfidence(current.confidence) })}`}
                </p>
              </div>
            </div>
          )}
          {queue.length > 1 && (
            <div className="flex items-center gap-2">
              <Control label={t("Предыдущая находка")} onClick={() => go(-1)}>
                <path d="M15 5l-7 7 7 7" />
              </Control>
              {!reduced && (
                <Control label={t(paused ? "Продолжить показ" : "Остановить показ")} onClick={() => setPaused((p) => !p)}>
                  {paused ? <path d="M8 5l11 7-11 7z" /> : <path d="M8 5v14M16 5v14" />}
                </Control>
              )}
              <Control label={t("Следующая находка")} onClick={() => go(1)}>
                <path d="M9 5l7 7-7 7" />
              </Control>
              <p className="ml-1 text-base tabular-nums text-ink/80">
                {t("{i} из {n}", { i: index + 1, n: queue.length })}
              </p>
              <button
                type="button"
                onClick={() => {
                  if (document.fullscreenElement) void document.exitFullscreen();
                  else void document.documentElement.requestFullscreen?.();
                }}
                className="ml-auto min-h-[44px] rounded-md px-3 text-base font-semibold text-sign underline-offset-4 hover:underline"
              >
                {t("На весь экран")}
              </button>
            </div>
          )}
        </div>
      </div>

      {leader && (
        <svg aria-hidden className="pointer-events-none absolute inset-0 z-[1] h-full w-full">
          <path d={leader} fill="none" stroke="#17212b" strokeWidth={7} strokeLinejoin="round" pathLength={1} className="scan-leader" />
          <path d={leader} fill="none" stroke="#ffc629" strokeWidth={3.5} strokeLinejoin="round" pathLength={1} className="scan-leader" />
        </svg>
      )}
    </section>
  );
}

function Control({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex h-11 w-11 items-center justify-center rounded-md bg-white text-ink transition-colors hover:bg-white/60"
    >
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        {children}
      </svg>
    </button>
  );
}
