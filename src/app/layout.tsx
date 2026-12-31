import type { Metadata } from "next";
// шрифты лежат в проекте: сборка на сервере не зависит от Google Fonts
import "@fontsource-variable/inter/wght.css";
import "./globals.css";
import { LanguageProvider } from "@/components/Language";
import { translate } from "@/lib/i18n";
import { serverLang } from "@/lib/serverLang";

export async function generateMetadata(): Promise<Metadata> {
  const lang = await serverLang();
  return {
    title: translate(lang, "RoadEye — мониторинг дефектов дорог"),
    description: translate(lang, "Оперативная панель мониторинга дефектов дорожного покрытия города Уральск / Орал"),
  };
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const lang = await serverLang();
  return (
    <html lang={lang}>
      <body className="font-sans">
        <LanguageProvider initial={lang}>{children}</LanguageProvider>
      </body>
    </html>
  );
}
