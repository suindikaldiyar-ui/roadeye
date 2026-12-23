import type { Metadata } from "next";
// шрифты лежат в проекте: сборка на сервере не зависит от Google Fonts
import "@fontsource-variable/inter/wght.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "RoadEye — мониторинг дефектов дорог",
  description:
    "Оперативная панель мониторинга дефектов дорожного покрытия города Уральск / Орал",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ru">
      <body className="font-sans">{children}</body>
    </html>
  );
}
