import type { Metadata } from "next";
import Showcase from "@/components/showcase/Showcase";
import { overpass } from "@/lib/fonts";
import { getOverview, type Overview } from "@/lib/overview";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export const metadata: Metadata = {
  title: "RoadEye — состояние дорог Уральска",
  description: "Где в Уральске разбита дорога: фото с камеры, точное место на карте и ход ремонта.",
};

/** Открытая страница: без пароля и без служебных данных */
export default async function Page() {
  let overview: Overview;
  try {
    overview = await getOverview();
  } catch (err) {
    console.error("[overview]", err instanceof Error ? err.message : err);
    return (
      <main className={`${overpass.variable} flex min-h-[100dvh] items-center justify-center bg-white p-6 font-road text-ink`}>
        <div className="max-w-md">
          <h1 className="text-2xl font-extrabold">Данные временно недоступны</h1>
          <p className="mt-2 text-lg leading-snug">База не отвечает. Обновите страницу через минуту.</p>
        </div>
      </main>
    );
  }
  return (
    <div className={overpass.variable}>
      <Showcase initial={overview} />
    </div>
  );
}
