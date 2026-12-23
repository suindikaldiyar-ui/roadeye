import { Overpass } from "next/font/google";

/** Шрифт дорожных указателей — для открытой страницы и отчёта */
export const overpass = Overpass({
  subsets: ["latin", "cyrillic", "cyrillic-ext"],
  variable: "--font-overpass",
});
