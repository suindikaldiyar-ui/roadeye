import type { Metadata } from "next";
import "@fontsource-variable/overpass/wght.css";
import Report from "@/components/showcase/Report";
import { getOverview, localDay } from "@/lib/overview";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export const metadata: Metadata = { title: "Отчёт о состоянии дорог Уральска — RoadEye" };

export default async function ReportPage() {
  const overview = await getOverview();
  return <Report overview={overview} today={localDay(new Date().toISOString())} />;
}
