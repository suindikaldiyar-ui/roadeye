// --check: одна попытка получить токен; если получилось — список ТС, регистраторов и видеоканалов.

import { requireApi } from "./config.js";
import { Budget } from "./http.js";
import { print } from "./log.js";
import { ApiError, AuthError, CityPointApi, attrs, carIdOf, decodeJwt, items, requestToken } from "./citypoint.js";

/** Сколько машин опрашивать на видеоканалы (каждая — отдельный запрос из суточного лимита) */
const MAX_CARS_FOR_CHANNELS = 10;

const fieldList = (obj) => Object.keys(obj ?? {}).join(", ") || "—";

/**
 * В доке встречаются оба префикса (/v2.1 и /api/v2.1). Пробуем заданный, на 404 — второй
 * и подсказываем, какую переменную выставить. Подтвердившийся префикс больше не перебираем:
 * 404 у машины без регистратора — это «нет каналов», а не «не тот префикс».
 */
async function withPrefixFallback(api, confirmed, group, label, fn) {
  if (confirmed.has(group)) return fn();
  try {
    const result = await fn();
    confirmed.add(group);
    return result;
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404)) throw err;
    const was = api.prefix[group];
    api.prefix[group] = was === "/v2.1" ? "/api/v2.1" : "/v2.1";
    let result;
    try {
      result = await fn();
    } catch (err2) {
      api.prefix[group] = was;
      throw err2;
    }
    confirmed.add(group);
    const envName = group === "video" ? "CITYPOINT_VIDEO_PREFIX" : "CITYPOINT_DATA_PREFIX";
    print(`  ! ${label}: с префиксом ${was} — 404, с ${api.prefix[group]} — работает. Задайте ${envName}=${api.prefix[group]}`);
    return result;
  }
}

async function step(title, fn) {
  print();
  print(title);
  try {
    await fn();
  } catch (err) {
    print(`  ✖ ${err.message}`);
  }
}

export async function runCheck(cfg, { grant }) {
  requireApi(cfg, { password: grant === "password" });
  // --check может тратить и запас, который не трогает боевой режим
  const budget = new Budget({ stateDir: cfg.stateDir, dailyLimit: cfg.api.dailyLimit, reserve: 0 });

  print(`Сервер: ${new URL(cfg.api.baseUrl).origin}`);
  print(`1) POST /v2.1/oauth/token, grant_type=${grant} — одна попытка, без повторов`);

  let data;
  try {
    data = await requestToken(
      cfg,
      budget,
      grant === "password"
        ? { grant_type: "password", username: cfg.api.username, password: cfg.api.password }
        : { grant_type: "client_credentials" },
      { retry: false }
    );
  } catch (err) {
    if (err instanceof AuthError) {
      print(`  ✖ Сервер отклонил запрос: ${err.message}`);
      print(
        grant === "client_credentials"
          ? "    Похоже, client_credentials для этих ключей не включён. По документации нужен password grant: добавьте CITYPOINT_USERNAME и CITYPOINT_PASSWORD и запустите --check=password."
          : "    Проверьте CITYPOINT_CLIENT_ID / CITYPOINT_CLIENT_SECRET / CITYPOINT_USERNAME / CITYPOINT_PASSWORD."
      );
    } else {
      print(`  ✖ Токен не получен: ${err.message}`);
    }
    return 1;
  }

  const claims = decodeJwt(data.access_token);
  print(
    `  ✔ Токен получен: ${data.token_type ?? "?"}, действует ${data.expires_in ?? "?"} с, refresh_token: ${data.refresh_token ? "есть" : "нет"}`
  );
  print(`    поля JWT: ${claims ? fieldList(claims) : "(токен не JWT)"}`);
  const userId = claims?.user_id;
  if (!userId) {
    print("  ✖ В токене нет user_id — без него методы /user/<user_id>/... недоступны.");
    print("    Для client_credentials это ожидаемо: нужен password grant (CITYPOINT_USERNAME / CITYPOINT_PASSWORD), затем --check=password.");
    return 2;
  }
  print(`    user_id: ${userId}`);

  // токен из --check живёт только в памяти этого процесса и нигде не сохраняется
  const auth = { userId, token: async () => data.access_token, invalidate() {} };
  const api = new CityPointApi(cfg, budget, auth);
  const confirmed = new Set();
  let carIds = [];

  await step("2) Транспортные средства (cars/states)", async () => {
    const list = items(await withPrefixFallback(api, confirmed, "data", "cars/states", () => api.carsStates()));
    print(`  всего: ${list.length}`);
    if (list[0]) {
      print(`  поля carState: ${fieldList(attrs(list[0]))}`);
      if (list[0].relationships) print(`  связи: ${fieldList(list[0].relationships)}`);
    }
    for (const item of list) {
      const a = attrs(item);
      const timeKey = Object.keys(a).find((k) => /date|time/i.test(k));
      const id = carIdOf(item);
      carIds.push(id);
      const mark = String(id) === cfg.vehicleId ? "   ← VEHICLE_ID" : "";
      print(
        `  • ТС ${id}: Lat ${a.Lat ?? "?"}, Lon ${a.Lon ?? "?"}, Velocity ${a.Velocity ?? "?"}${timeKey ? `, ${timeKey} ${a[timeKey]}` : ""}${mark}`
      );
    }
  });

  await step("3) Видеорегистраторы (videoRecorders)", async () => {
    const body = await withPrefixFallback(api, confirmed, "video", "videoRecorders", () => api.videoRecorders());
    const list = items(body);
    print(`  всего: ${list.length}`);
    if (list[0]) {
      print(`  поля: ${fieldList(attrs(list[0]))}`);
      if (list[0].relationships) print(`  связи: ${fieldList(list[0].relationships)}`);
    }
    for (const item of list) {
      const a = attrs(item);
      const model = item.relationships?.Model?.data?.id ?? item.relationships?.model?.data?.id;
      print(`  • регистратор ${item.id}: SerialNumber ${a.SerialNumber ?? "?"}${model ? `, модель ${model}` : ""}`);
    }
  });

  await step("4) Видеоканалы по ТС (videoChannels)", async () => {
    if (cfg.vehicleId && !carIds.map(String).includes(cfg.vehicleId)) carIds.unshift(cfg.vehicleId);
    if (!carIds.length) {
      print("  нет id машин — пропускаю");
      return;
    }
    if (carIds.length > MAX_CARS_FOR_CHANNELS) {
      print(`  машин ${carIds.length}, опрашиваю первые ${MAX_CARS_FOR_CHANNELS} (каждая — запрос из суточного лимита)`);
      carIds = carIds.slice(0, MAX_CARS_FOR_CHANNELS);
    }
    for (const carId of carIds) {
      try {
        const list = items(
          await withPrefixFallback(api, confirmed, "video", "videoChannels", () => api.videoChannels(carId))
        );
        if (!list.length) {
          print(`  • ТС ${carId}: каналов нет`);
          continue;
        }
        const channels = list.map((ch) => {
          const a = attrs(ch);
          const mark = String(ch.id) === cfg.channel && String(carId) === cfg.vehicleId ? " ← CHANNEL" : "";
          return `[id ${ch.id}, Number ${a.Number ?? "?"}, «${a.Name ?? ""}»${mark}]`;
        });
        print(`  • ТС ${carId}: ${channels.join(" ")}`);
      } catch (err) {
        print(`  • ТС ${carId}: ${err instanceof ApiError && err.status === 404 ? "нет регистратора / каналов (404)" : err.message}`);
      }
    }
  });

  if (cfg.vehicleId) {
    await step(`5) История GPS ТС ${cfg.vehicleId} за последние 30 мин (history/full)`, async () => {
      const list = items(await api.historyFull(cfg.vehicleId, new Date(Date.now() - 30 * 60_000)));
      print(`  точек: ${list.length}`);
      if (!list.length) return;
      print(`  поля histState: ${fieldList(attrs(list[0]))}`);
      const times = list.map((p) => Date.parse(attrs(p).RecordDate)).filter(Number.isFinite);
      const gaps = times.slice(1).map((t, i) => (t - times[i]) / 1000).sort((a, b) => a - b);
      const speeds = list.map((p) => Number(attrs(p).Velocity)).filter(Number.isFinite);
      if (gaps.length) print(`  интервал между точками: медиана ${gaps[gaps.length >> 1]} с, максимум ${gaps[gaps.length - 1]} с`);
      if (speeds.length) {
        print(
          `  Velocity: максимум ${Math.max(...speeds)} — сверьте со скоростью в веб-интерфейсе (сейчас VELOCITY_UNIT=${cfg.velocityUnit})`
        );
      }
    });
  }

  print();
  print(`Запросов к API сегодня (UTC): ${budget.usedToday()} из ${cfg.api.dailyLimit}`);
  return 0;
}
