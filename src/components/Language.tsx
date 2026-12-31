"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { DEFAULT_LANG, LANG_COOKIE, describe, placeName, translate, type Lang } from "@/lib/i18n";

interface Language {
  lang: Lang;
  setLang: (lang: Lang) => void;
  /** Текст интерфейса */
  t: (text: string, vars?: Record<string, string | number>) => string;
  /** Адрес или улица */
  place: (address: string) => string;
  /** Описание дефекта от ИИ */
  about: (description: string) => string;
}

const LanguageContext = createContext<Language | null>(null);

export function LanguageProvider({ initial, children }: { initial: Lang; children: React.ReactNode }) {
  const router = useRouter();
  const [lang, setState] = useState<Lang>(initial);
  const setLang = useCallback(
    (next: Lang) => {
      document.cookie = `${LANG_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
      document.documentElement.lang = next;
      setState(next);
      // заголовок вкладки и страницы, собранные на сервере
      router.refresh();
    },
    [router]
  );
  const value = useMemo<Language>(
    () => ({
      lang,
      setLang,
      t: (text, vars) => translate(lang, text, vars),
      place: (address) => placeName(lang, address),
      about: (description) => describe(lang, description),
    }),
    [lang, setLang]
  );
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): Language {
  const value = useContext(LanguageContext);
  if (!value) throw new Error(`LanguageProvider не подключён (язык по умолчанию — ${DEFAULT_LANG})`);
  return value;
}

const LANGUAGES: { id: Lang; label: string; name: string }[] = [
  { id: "kk", label: "ҚАЗ", name: "Қазақша" },
  { id: "ru", label: "РУС", name: "Русский" },
];

/** Переключатель языка: одинаковый на всех экранах */
export function LanguageSwitch({ dark = false, className = "" }: { dark?: boolean; className?: string }) {
  const { lang, setLang, t } = useLanguage();
  return (
    <div
      role="group"
      aria-label={t("Язык")}
      className={`inline-flex shrink-0 rounded-md p-0.5 ${dark ? "bg-white/10" : "bg-slate-100"} ${className}`}
    >
      {LANGUAGES.map(({ id, label, name }) => (
        <button
          key={id}
          type="button"
          lang={id}
          title={name}
          aria-pressed={lang === id}
          onClick={() => lang !== id && setLang(id)}
          className={`min-h-[40px] rounded px-2.5 text-sm font-semibold transition-colors lg:min-h-[32px] ${
            lang === id
              ? dark
                ? "bg-white text-slate-900"
                : "bg-white text-slate-900 shadow-sm"
              : dark
                ? "text-white/80 hover:text-white"
                : "text-slate-600 hover:text-slate-900"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
