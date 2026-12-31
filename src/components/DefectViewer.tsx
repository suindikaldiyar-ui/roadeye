"use client";

import { useEffect, useRef } from "react";
import type { Box, DefectType, Severity } from "@/lib/types";
import StatusControl, { type StatusTarget } from "./StatusControl";
import { SEVERITY_COLORS, SEVERITY_LABELS, TYPE_LABELS, formatConfidence } from "@/lib/constants";
import { useLanguage } from "./Language";
import { DefectCloseup, PhotoWithMarks } from "./DefectPhoto";

export interface ViewedDefect {
  type: DefectType;
  severity: Severity;
  confidence?: number | null;
  box?: Box | null;
  description?: string | null;
  known?: boolean;
}

/** Фото во весь экран: рамки, крупные планы и описание каждого дефекта */
export default function DefectViewer({
  src,
  defects,
  title,
  lat,
  lng,
  onClose,
  status,
}: {
  src: string;
  defects: ViewedDefect[];
  title: string;
  lat?: number;
  lng?: number;
  onClose: () => void;
  /** Запись в базе, статус которой можно сменить */
  status?: StatusTarget;
}) {
  const { t, about } = useLanguage();
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      aria-label={title}
      className="m-auto max-h-[92dvh] w-[min(1200px,94vw)] overflow-y-auto rounded-xl bg-white p-0 shadow-2xl backdrop:bg-slate-950/70"
    >
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
        <h2 className="min-w-0 flex-1 text-base font-semibold text-slate-900 [overflow-wrap:anywhere]">{title}</h2>
        {lat !== undefined && lng !== undefined && (
          <a
            href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}`}
            target="_blank"
            rel="noreferrer"
            className="order-last w-full shrink-0 text-sm tabular-nums text-sky-700 underline-offset-4 hover:underline sm:order-none sm:w-auto"
          >
            {lat.toFixed(5)}, {lng.toFixed(5)}
          </a>
        )}
        <button
          type="button"
          onClick={onClose}
          className="min-h-[40px] shrink-0 rounded-md border border-slate-300 px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
        >
          {t("Закрыть")}
        </button>
      </div>
      <PhotoWithMarks src={src} marks={defects} className="bg-slate-900" />
      {status && <StatusControl key={status.id} {...status} />}
      <ul className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        {defects.map((d, i) => (
          <li key={i} className="flex gap-4">
            {d.box && (
              <DefectCloseup
                src={src}
                box={d.box}
                severity={d.severity}
                className="h-28 w-36 shrink-0 rounded-lg sm:h-36 sm:w-48"
              />
            )}
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-x-2 text-base font-semibold text-slate-900">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ background: SEVERITY_COLORS[d.severity] }}
                />
                {t(TYPE_LABELS[d.type])}
                <span className="text-sm font-normal text-slate-500">
                  {t("Серьёзность").toLowerCase()}: {t(SEVERITY_LABELS[d.severity]).toLowerCase()}
                </span>
              </p>
              {d.confidence != null && (
                <p className="mt-0.5 text-sm text-slate-600">{t("Уверенность ИИ {value}", { value: formatConfidence(d.confidence) })}</p>
              )}
              {d.description && (
                <p className="mt-1.5 text-sm leading-relaxed text-slate-700">{about(d.description)}</p>
              )}
              {d.known && <p className="mt-1.5 text-sm text-slate-500">{t("Уже есть на карте, повторно не записан.")}</p>}
            </div>
          </li>
        ))}
      </ul>
    </dialog>
  );
}
