#!/usr/bin/env node
// RoadEye camera-bridge: кадры с видеорегистратора машины → /api/analyze. Подробности — README.md.

import { ConfigError, EXIT_CONFIG, buildConfig, loadEnv } from "./lib/config.js";
import { log, print, setLogLevel } from "./lib/log.js";

const L = log("bridge");

const USAGE = `Использование (из корня репозитория):
  node worker/camera-bridge                              боевой режим (VEHICLE_ID, CHANNEL, логин/пароль)
  node worker/camera-bridge --check                      проверка ключей: client_credentials, одна попытка
  node worker/camera-bridge --check=password             то же через логин/пароль
  node worker/camera-bridge --demo <видео> <lat> <lng> [--speed <км/ч>]
                                                         кадры из файла, координаты фиксированные`;

async function main(argv) {
  loadEnv();
  const cfg = buildConfig();
  setLogLevel(cfg.logLevel);
  const [mode, ...rest] = argv;

  if (mode === "--help" || mode === "-h") {
    print(USAGE);
    return 0;
  }

  if (mode === "--check" || mode === "--check=password") {
    const { runCheck } = await import("./lib/check.js");
    return runCheck(cfg, { grant: mode === "--check=password" ? "password" : "client_credentials" });
  }

  if (mode === "--demo") {
    const [file, lat, lng] = rest;
    const speedAt = rest.indexOf("--speed");
    const speedKmh = speedAt >= 0 ? Number(rest[speedAt + 1]) : 20;
    if (!Number.isFinite(speedKmh)) throw new ConfigError("--speed: ожидалось число км/ч");
    const { runDemo } = await import("./lib/demo.js");
    return runDemo(cfg, { file, lat: Number(lat), lng: Number(lng), speedKmh });
  }

  if (mode === undefined) {
    const { runLive } = await import("./lib/live.js");
    const live = await runLive(cfg);
    for (const signal of ["SIGINT", "SIGTERM"]) {
      process.once(signal, () => {
        L.info(`${signal}: останавливаюсь`);
        live.stop();
      });
    }
    await live.done;
    return 0;
  }

  print(USAGE);
  return 64;
}

/** Выход после того, как консоль допишет вывод (на Windows запись в терминал асинхронная) */
function exit(code) {
  process.exitCode = code;
  process.stdout.write("", () => process.stderr.write("", () => process.exit(code)));
}

// страховка: случайная ошибка в фоне не должна ронять воркер
process.on("unhandledRejection", (err) => L.error("необработанная ошибка:", err?.stack ?? err));

main(process.argv.slice(2)).then(exit, (err) => {
  if (err instanceof ConfigError) {
    L.error(err.message);
    exit(EXIT_CONFIG);
    return;
  }
  L.error(err?.stack ?? err);
  exit(1);
});
