"use client";

import dynamic from "next/dynamic";

// Видео, захват вкладки и Leaflet — только в браузере
const CameraClient = dynamic(() => import("@/components/CameraClient"), {
  ssr: false,
  loading: () => (
    <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
      Загрузка…
    </div>
  ),
});

export default function CameraPage() {
  return <CameraClient />;
}
