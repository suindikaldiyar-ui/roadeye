import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

/**
 * Имя собираем на ходу: process.env.NEXT_PUBLIC_… Next вписывает в сборку намертво,
 * и смена базы в настройках сервера ни на что не влияет до пересборки.
 */
const setting = (name: string) => process.env[name]?.trim();

/** Клиент создаётся при первом запросе: сборка сайта на сервере проходит и без ключей */
function connect(): SupabaseClient {
  if (client) return client;
  const url = setting("NEXT_PUBLIC_SUPABASE_URL");
  // Новые проекты Supabase называют ключ publishable, старые — anon. Новый важнее:
  // старый мог остаться в настройках сервера от прежней базы
  const key = setting("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") || setting("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  if (!url || !key) {
    throw new Error(
      "Отсутствуют переменные окружения Supabase: NEXT_PUBLIC_SUPABASE_URL и NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (или NEXT_PUBLIC_SUPABASE_ANON_KEY)"
    );
  }
  client = createClient(url, key, {
    global: {
      // Запрещаем Next кэшировать ответы Supabase — всегда свежие данные из базы
      fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
    },
  });
  return client;
}

export const supabase = new Proxy({} as SupabaseClient, {
  get(_, name) {
    const real = connect();
    const value = Reflect.get(real, name, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
});
