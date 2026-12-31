"use client";

import { useState } from "react";
import { useLanguage } from "./Language";
import type { Box, DefectType, Severity } from "@/lib/types";
import { SEVERITY_COLORS, SEVERITY_FILLS, TYPE_LABELS, formatConfidence } from "@/lib/constants";

export interface PhotoMark {
  type: DefectType;
  severity: Severity;
  confidence?: number | null;
  box?: Box | null;
}

/** Фото целиком, дефекты обведены рамками цвета серьёзности */
export function PhotoWithMarks({
  src,
  marks,
  labels = true,
  className = "",
}: {
  src: string;
  marks: PhotoMark[];
  labels?: boolean;
  className?: string;
}) {
  const { t } = useLanguage();
  return (
    <div className={`relative overflow-hidden ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={t("Фото дороги")} className="block h-auto w-full" />
      {marks.map((mark, i) => {
        if (!mark.box) return null;
        const { x, y, w, h } = mark.box;
        const color = SEVERITY_COLORS[mark.severity];
        // подпись сверху рамки, а у верхнего края фото — снизу; у правого края — вровень с рамкой справа
        const vertical = y > 0.14 ? "bottom-full" : "top-full";
        const side = x + w > 0.8 ? "right-0" : "left-0";
        return (
          <div
            key={i}
            className="absolute rounded-[2px]"
            style={{
              left: `${x * 100}%`,
              top: `${y * 100}%`,
              width: `${w * 100}%`,
              height: `${h * 100}%`,
              outline: `${labels ? 3 : 2}px solid ${color}`,
              boxShadow: "0 0 0 5px rgb(0 0 0 / 0.35)",
            }}
          >
            {labels && (
              <span
                className={`absolute ${vertical} ${side} my-1.5 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-semibold text-white`}
                style={{ background: SEVERITY_FILLS[mark.severity] }}
              >
                {t(TYPE_LABELS[mark.type])}
                {mark.confidence != null && ` ${formatConfidence(mark.confidence)}`}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Крупный план дефекта: фото увеличено так, чтобы рамка с окружением заняла весь блок */
export function DefectCloseup({
  src,
  box,
  severity,
  className = "",
}: {
  src: string;
  box?: Box | null;
  severity: Severity;
  className?: string;
}) {
  const { t } = useLanguage();
  const [ratio, setRatio] = useState<number | null>(null);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);

  let style: React.CSSProperties = { width: "100%", height: "100%", objectFit: "cover" };
  let mark: React.CSSProperties | null = null;
  if (box && ratio && frame) {
    const blockW = frame.clientWidth;
    const blockH = frame.clientHeight;
    // во сколько раз растянуть фото шириной 1 (высота 1/ratio), чтобы вокруг рамки остался запас
    const fit = Math.min(blockW / (box.w * 2.2), blockH / ((box.h * 2.2) / ratio));
    const cover = Math.max(blockW, blockH * ratio);
    const width = Math.max(cover, Math.min(fit, blockW * 9));
    const height = width / ratio;
    const shift = (center: number, size: number, block: number) =>
      Math.min(0, Math.max(block - size, block / 2 - center * size));
    const left = shift(box.x + box.w / 2, width, blockW);
    const top = shift(box.y + box.h / 2, height, blockH);
    style = { position: "absolute", left, top, width, height, maxWidth: "none" };
    mark = {
      left: left + box.x * width,
      top: top + box.y * height,
      width: box.w * width,
      height: box.h * height,
      outline: `2px solid ${SEVERITY_COLORS[severity]}`,
    };
  }

  return (
    <div ref={setFrame} className={`relative overflow-hidden bg-slate-200 ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={t("Дефект крупным планом")}
        style={style}
        ref={(img) => {
          // фото из кэша браузера события load не пришлёт
          if (img?.complete && img.naturalWidth && ratio === null) setRatio(img.naturalWidth / img.naturalHeight);
        }}
        onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
      />
      {mark && <div className="absolute rounded-[2px]" style={mark} />}
    </div>
  );
}
