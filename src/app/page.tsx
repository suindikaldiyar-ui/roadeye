import type { Metadata } from "next";
import "@fontsource-variable/overpass/wght.css";
import Showcase from "@/components/showcase/Showcase";
import { translate } from "@/lib/i18n";
import { getOverview, type Overview } from "@/lib/overview";
import { serverLang } from "@/lib/serverLang";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function generateMetadata(): Promise<Metadata> {
  const lang = await serverLang();
  return {
    title: translate(lang, "RoadEye — состояние дорог Уральска"),
    description: translate(lang, "Где в Уральске разбита дорога: фото с камеры, точное место на карте и ход ремонта."),
  };
}

/** Открытая страница: без пароля и без служебных данных */
export default async function Page() {
  let overview: Overview;
  try {
    overview = await getOverview();
  } catch (err) {
    console.error("[overview]", err instanceof Error ? err.message : err);
    const lang = await serverLang();
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-white p-6 font-road text-ink">
        <div className="max-w-md">
          <h1 className="text-2xl font-extrabold">{translate(lang, "Данные временно недоступны")}</h1>
          <p className="mt-2 text-lg leading-snug">{translate(lang, "База не отвечает. Обновите страницу через минуту.")}</p>
        </div>
      </main>
    );
  }
  return <Showcase initial={overview} />;
}
