import type { Metadata } from "next";
import { LanguageSwitch } from "@/components/Language";
import Logo from "@/components/Logo";
import { authEnv, safeNextPath } from "@/lib/auth";
import { translate } from "@/lib/i18n";
import { serverLang } from "@/lib/serverLang";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: translate(await serverLang(), "Вход — RoadEye"),
    robots: { index: false, follow: false },
  };
}

const ERRORS: Record<string, string> = {
  password: "Неверный пароль. Попробуйте ещё раз.",
  limit: "Слишком много неверных попыток. Подождите 15 минут.",
  config: "Вход не настроен на сервере. Обратитесь к администратору.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  // имена недостающих переменных не секрет, а без них вход всё равно не работает
  const { problems } = authEnv();
  const lang = await serverLang();
  const t = (text: string, vars?: Record<string, string>) => translate(lang, text, vars);
  const params = await searchParams;
  const next = safeNextPath(params.next);
  const error = problems.length ? null : ERRORS[params.error ?? ""];

  return (
    <main className="relative flex min-h-[100dvh] items-center justify-center bg-slate-100 px-4 py-10">
      <LanguageSwitch className="absolute right-4 top-4 bg-slate-200" />
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <Logo className="h-12 w-12" />
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
            RoadEye
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {t("Вход в админ-панель")}
          </p>
        </div>

        <form
          method="post"
          action="/api/auth/login"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
        >
          <input type="hidden" name="next" value={next} />
          <label htmlFor="password" className="block text-sm font-medium text-slate-700">
            {t("Пароль")}
          </label>
          <input
            id="password"
            name="password"
            type="password"
            required
            autoFocus
            autoComplete="current-password"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "login-error" : undefined}
            disabled={problems.length > 0}
            // text-base: на iPhone поле меньше 16px увеличивает страницу при фокусе
            className="mt-1.5 block min-h-[48px] w-full rounded-md border border-slate-300 bg-white px-3 text-base text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 disabled:bg-slate-50"
            placeholder={t("Введите пароль")}
          />

          {error && (
            <p
              id="login-error"
              role="alert"
              className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
            >
              {t(error)}
            </p>
          )}
          {problems.length > 0 && (
            <p
              role="alert"
              className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
            >
              {t("Вход не настроен: на сервере не заданы {names}.", { names: problems.join(", ") })}
            </p>
          )}

          <button
            type="submit"
            disabled={problems.length > 0}
            className="mt-4 inline-flex min-h-[48px] w-full items-center justify-center rounded-md bg-slate-900 px-4 text-base font-medium text-white transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-400"
          >
            {t("Войти")}
          </button>
        </form>

        <p className="mt-4 text-center text-xs text-slate-400">
          {t("Вход сохраняется на этом устройстве 30 дней.")}
        </p>
        <p className="mt-2 text-center text-sm">
          <a href="/" className="text-slate-600 underline-offset-4 hover:underline">
            {t("На главный экран")}
          </a>
        </p>
      </div>
    </main>
  );
}
