"use client";

import type { Defect } from "@/lib/types";
import {
  TYPE_LABELS,
  STATUS_LABELS,
  STATUS_STYLES,
  formatDate,
} from "@/lib/constants";
import SeverityBadge from "./SeverityBadge";
import AiBadge from "./AiBadge";
import { DefectCloseup } from "./DefectPhoto";
import { useLanguage } from "./Language";

export default function DefectCard({
  defect,
  active,
  onClick,
  onOpenPhoto,
}: {
  defect: Defect;
  active: boolean;
  onClick: () => void;
  onOpenPhoto: () => void;
}) {
  const { t, place, about } = useLanguage();
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full rounded-lg border p-3 text-left transition-colors ${
        active
          ? "border-slate-400 bg-slate-50 ring-1 ring-slate-300"
          : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
      }`}
    >
      {defect.photo_url && (
        <span
          role="button"
          tabIndex={-1}
          onClick={(e) => {
            e.stopPropagation();
            onOpenPhoto();
          }}
          className="mb-2 block overflow-hidden rounded-md"
          title={t("Открыть фото в полном размере")}
        >
          <DefectCloseup
            src={defect.photo_url}
            box={defect.box}
            severity={defect.severity}
            className="h-32 w-full"
          />
        </span>
      )}

      <div className="flex items-start justify-between gap-2">
        <span className="flex items-center gap-1.5">
          <span className="text-sm font-semibold text-slate-900">
            {t(TYPE_LABELS[defect.type])}
          </span>
          {defect.source === "ai" && (
            <AiBadge confidence={defect.ai_confidence} />
          )}
        </span>
        <SeverityBadge severity={defect.severity} />
      </div>

      {defect.description && (
        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-700">{about(defect.description)}</p>
      )}

      <p className="mt-1 line-clamp-1 text-xs text-slate-600">
        {defect.address ? place(defect.address) : t("Адрес не указан")}
      </p>

      <p className="mt-0.5 text-[11px] tabular-nums text-slate-400">
        📍 {defect.latitude.toFixed(4)}, {defect.longitude.toFixed(4)}
      </p>

      <div className="mt-2 flex items-center justify-between">
        <span className="text-[11px] text-slate-400">
          {formatDate(defect.detected_at)}
        </span>
        <span
          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${
            STATUS_STYLES[defect.status]
          }`}
        >
          {t(STATUS_LABELS[defect.status])}
        </span>
      </div>
    </button>
  );
}
