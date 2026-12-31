"use client";

import dynamic from "next/dynamic";
import { useLanguage } from "@/components/Language";

function Loading() {
  return <>{useLanguage().t("Загрузка…")}</>;
}

// Видео, захват вкладки и Leaflet — только в браузере
const CameraClient = dynamic(() => import("@/components/CameraClient"), {
  ssr: false,
  loading: () => (
    <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
      <Loading />
    </div>
  ),
});

export default function CameraPage() {
  return <CameraClient />;
}
