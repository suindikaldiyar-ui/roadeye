// --demo: кадры из локального видео (в реальном темпе), фиксированные координаты и скорость.
// Дальше всё как в боевом режиме: тот же фильтр скорости и та же отправка в /api/analyze.

import { existsSync } from "node:fs";
import path from "node:path";
import { ConfigError, requireWorkerToken } from "./config.js";
import { log } from "./log.js";
import { requireFfmpeg, startFrames } from "./ffmpeg.js";
import { Pipeline, analyzeReachable } from "./pipeline.js";

const L = log("demo");

export async function runDemo(cfg, { file, lat, lng, speedKmh }) {
  if (!file || !existsSync(file)) throw new ConfigError(`видеофайл не найден: ${file ?? "(не указан)"}`);
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) {
    throw new ConfigError("координаты: --demo <видеофайл> <lat> <lng>, например 51.2333 51.3667");
  }
  requireWorkerToken(cfg);
  await requireFfmpeg(cfg.ffmpegPath);
  if (!(await analyzeReachable(cfg.analyzeUrl))) {
    throw new ConfigError(`${cfg.analyzeUrl} не отвечает — запустите Next-сервер (npm run dev) или задайте ANALYZE_URL`);
  }

  const pipeline = new Pipeline(cfg);
  let frames = 0;
  L.info(
    `${path.basename(file)}: кадр раз в ${cfg.intervalSec} с видео, координаты ${lat}, ${lng}, скорость ${speedKmh} км/ч → ${cfg.analyzeUrl}`
  );

  const ff = startFrames({
    ffmpegPath: cfg.ffmpegPath,
    input: { kind: "file", path: file },
    intervalSec: cfg.intervalSec,
    maxWidth: cfg.frameMaxWidth,
    onFrame: (jpeg) => {
      frames++;
      pipeline.submit({ t: Date.now(), jpeg, lat, lon: lng, speedKmh });
    },
  });
  process.once("SIGINT", () => ff.stop());

  const { code, stderr } = await ff.done;
  if (code !== 0 && stderr) L.error(`ffmpeg завершился с кодом ${code}: ${stderr}`);
  await pipeline.drain();

  const s = pipeline.stats;
  L.info(
    `готово: кадров ${frames}, отправлено в ИИ ${s.sent}, пропущено по скорости ${s.parked}, ошибок ${s.failed}, дефектов сохранено ${s.saved}`
  );
  return code === 0 && s.failed === 0 ? 0 : 1;
}
