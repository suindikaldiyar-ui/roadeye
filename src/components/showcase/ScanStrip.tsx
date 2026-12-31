"use client";

import { useEffect, useRef, useState } from "react";
import type { PublicDefect } from "@/lib/overview";
import { SEVERITY_COLORS, TYPE_LABELS } from "@/lib/constants";
import { useLanguage } from "../Language";
import { useSize } from "./useSize";

/** Сколько луч идёт через весь кадр */
export const SWEEP_MS = 2600;

export interface MarkPosition {
  /** Середина рамки по горизонтали и её нижний край, пиксели внутри полосы */
  x: number;
  bottom: number;
}

/**
 * Кадр с камеры во всю ширину экрана. Луч проходит слева направо и, дойдя до дефекта,
 * оставляет рамку. onFound сообщает, где она, чтобы провести линию к карте.
 */
export default function ScanStrip({
  defect,
  still,
  onFound,
}: {
  defect: PublicDefect;
  /** Без движения: просмотр на паузе или в системе отключена анимация */
  still: boolean;
  onFound: (position: MarkPosition | null) => void;
}) {
  const { t } = useLanguage();
  const ref = useRef<HTMLDivElement>(null);
  const size = useSize(ref);
  const [ratio, setRatio] = useState<number | null>(null);
  const [found, setFound] = useState(false);

  // кадр шире или уже полосы — обрезаем края, но дефект всегда остаётся в поле зрения
  let photo = { left: 0, top: 0, width: 0, height: 0 };
  let mark: { left: number; top: number; width: number; height: number } | null = null;
  if (size && ratio) {
    const width = Math.max(size.width, size.height * ratio);
    const height = width / ratio;
    const box = defect.box ?? { x: 0.5, y: 0.5, w: 0, h: 0 };
    const shift = (center: number, full: number, view: number) =>
      Math.min(0, Math.max(view - full, view / 2 - center * full));
    photo = {
      left: shift(box.x + box.w / 2, width, size.width),
      top: shift(box.y + box.h / 2, height, size.height),
      width,
      height,
    };
    if (defect.box) {
      // рамка с небольшим запасом: мелкая яма вдали не должна потеряться на проекторе
      const pad = 6;
      const w = Math.max(box.w * width + pad * 2, 44);
      const h = Math.max(box.h * height + pad * 2, 30);
      mark = {
        left: photo.left + (box.x + box.w / 2) * width - w / 2,
        top: photo.top + (box.y + box.h / 2) * height - h / 2,
        width: w,
        height: h,
      };
    }
  }

  const markX = mark ? mark.left + mark.width / 2 : null;
  const markBottom = mark ? mark.top + mark.height : null;
  const width = size?.width ?? 0;
  const ready = ratio !== null && width > 0;

  useEffect(() => {
    if (!ready) return;
    if (still) {
      setFound(true);
      return;
    }
    const share = markX === null ? 1 : Math.min(1, Math.max(0, markX / width));
    const timer = setTimeout(() => setFound(true), share * SWEEP_MS);
    return () => clearTimeout(timer);
    // ширина окна во время показа меняться может, луч из-за этого заново не пускаем
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, still]);

  useEffect(() => {
    onFound(found && markX !== null && markBottom !== null ? { x: markX, bottom: markBottom } : null);
  }, [found, markX, markBottom, onFound]);

  const color = SEVERITY_COLORS[defect.severity];
  return (
    <div
      ref={ref}
      className="relative aspect-[16/10] w-full overflow-hidden bg-[#2a3138] sm:aspect-[2/1] lg:aspect-[2048/607] lg:max-h-[52dvh]"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={defect.photo!}
        alt={t("Кадр с камеры: {type}", { type: t(TYPE_LABELS[defect.type]).toLowerCase() })}
        className="absolute max-w-none"
        style={photo}
        ref={(img) => {
          if (img?.complete && img.naturalWidth && ratio === null) setRatio(img.naturalWidth / img.naturalHeight);
        }}
        onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
      />
      {/* кромка луча доходит до края за SWEEP_MS, ещё столько же уходит за край его след */}
      {ready && !still && (
        <div className="scan-beam pointer-events-none absolute inset-y-0 left-0 w-full" style={{ animationDuration: `${SWEEP_MS * 2}ms` }} />
      )}
      {found && mark && (
        <div className={`pointer-events-none absolute ${still ? "" : "scan-lock"}`} style={mark}>
          {/* четыре уголка вместо сплошной рамки: сам дефект остаётся виден */}
          {(["left-0 top-0 border-l-4 border-t-4", "right-0 top-0 border-r-4 border-t-4", "bottom-0 left-0 border-b-4 border-l-4", "bottom-0 right-0 border-b-4 border-r-4"] as const).map(
            (corner) => (
              <span
                key={corner}
                className={`absolute h-[36%] max-h-7 min-h-[10px] w-[30%] max-w-8 min-w-[12px] ${corner}`}
                style={{ borderColor: color, filter: "drop-shadow(0 0 2px #fff) drop-shadow(0 0 1px #fff)" }}
              />
            )
          )}
        </div>
      )}
    </div>
  );
}
