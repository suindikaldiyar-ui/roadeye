import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

/** Клиент создаётся при первом запросе: сборка сайта на сервере проходит и без ключей */
function connect(): SupabaseClient {
  if (client) return client;
  // через переменную: иначе Next впишет значения в сборку, и новый ключ потребует пересборки
  const env = process.env;
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  // Новые проекты Supabase называют этот же ключ publishable — принимаем оба имени
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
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
