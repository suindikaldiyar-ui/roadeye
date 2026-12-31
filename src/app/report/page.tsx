import type { Metadata } from "next";
import "@fontsource-variable/overpass/wght.css";
import Report from "@/components/showcase/Report";
import { translate } from "@/lib/i18n";
import { getOverview, localDay } from "@/lib/overview";
import { serverLang } from "@/lib/serverLang";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function generateMetadata(): Promise<Metadata> {
  return { title: translate(await serverLang(), "Отчёт о состоянии дорог Уральска — RoadEye") };
}

export default async function ReportPage() {
  const overview = await getOverview();
  return <Report overview={overview} today={localDay(new Date().toISOString())} />;
}
