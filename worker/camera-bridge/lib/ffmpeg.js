import { spawn } from "node:child_process";
import { ConfigError } from "./config.js";

/**
 * Конец JPEG, начинающегося с SOI в позиции start: индекс сразу после EOI,
 * -1 — кадр ещё не дочитан, -2 — мусор вместо маркера.
 * Идём по сегментам (у них есть длина), а в сжатых данных после SOS
 * пропускаем 0xFF00 (byte stuffing) и RSTn — так случайный 0xFFD9 внутри таблиц не обрежет кадр.
 */
export function findJpegEnd(buf, start) {
  let i = start + 2;
  while (i + 1 < buf.length) {
    if (buf[i] !== 0xff) return -2;
    const marker = buf[i + 1];
    if (marker === 0xff) {
      i += 1; // байты-заполнители
      continue;
    }
    if (marker === 0xd9) return i + 2;
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    if (i + 3 >= buf.length) return -1;
    const segEnd = i + 2 + buf.readUInt16BE(i + 2);
    if (marker !== 0xda) {
      i = segEnd;
      continue;
    }
    // SOS: сжатые данные до следующего «настоящего» маркера
    let j = segEnd;
    for (;;) {
      if (j + 1 >= buf.length) return -1;
      if (buf[j] !== 0xff) {
        j += 1;
        continue;
      }
      const m = buf[j + 1];
      if (m === 0x00 || (m >= 0xd0 && m <= 0xd7)) j += 2;
      else if (m === 0xff) j += 1;
      else break;
    }
    i = j;
  }
  return -1;
}

/** Нарезка потока MJPEG (image2pipe) на отдельные кадры */
export function jpegSplitter(onFrame) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    for (;;) {
      let start = buf.indexOf(Buffer.from([0xff, 0xd8]));
      if (start < 0) {
        // 0xFF в конце может быть началом SOI из следующего куска
        buf = buf.length && buf[buf.length - 1] === 0xff ? buf.subarray(buf.length - 1) : Buffer.alloc(0);
        return;
      }
      const end = findJpegEnd(buf, start);
      if (end === -1) {
        buf = buf.subarray(start);
        return;
      }
      if (end === -2) {
        buf = buf.subarray(start + 2); // битый кадр — ищем следующий SOI
        continue;
      }
      onFrame(Buffer.from(buf.subarray(start, end)));
      buf = buf.subarray(end);
    }
  };
}

export async function requireFfmpeg(ffmpegPath) {
  const ok = await new Promise((resolve) => {
    const p = spawn(ffmpegPath, ["-version"], { stdio: "ignore", windowsHide: true });
    p.on("error", () => resolve(false));
    p.on("close", (code) => resolve(code === 0));
  });
  if (!ok) {
    throw new ConfigError(
      `ffmpeg не найден (FFMPEG_PATH=${ffmpegPath}). Установите: winget install Gyan.FFmpeg и откройте новый терминал`
    );
  }
}

/**
 * Запускает ffmpeg, который отдаёт JPEG-кадр не чаще раза в intervalSec секунд.
 * input: { kind: "stdin", stream } — FLV из API; { kind: "file", path } — локальное видео в реальном темпе (-re).
 * Декодируем только ключевые кадры (-skip_frame nokey): дешевле для CPU и без «серых» кадров
 * в начале живого потока. select берёт первый ключевой кадр после истечения интервала.
 */
export function startFrames({ ffmpegPath, input, intervalSec, maxWidth, onFrame }) {
  const args = ["-hide_banner", "-loglevel", "error", "-nostats", "-skip_frame", "nokey"];
  if (input.kind === "stdin") args.push("-f", "flv", "-i", "pipe:0");
  else args.push("-re", "-i", input.path);
  args.push(
    "-an",
    "-vf",
    `select='isnan(prev_selected_t)+gte(t-prev_selected_t,${intervalSec})',scale='min(${maxWidth},iw)':-2`,
    "-fps_mode",
    "vfr",
    "-c:v",
    "mjpeg",
    "-q:v",
    "5",
    "-f",
    "image2pipe",
    "-flush_packets",
    "1",
    "pipe:1"
  );

  const child = spawn(ffmpegPath, args, {
    stdio: [input.kind === "stdin" ? "pipe" : "ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let stderrTail = "";
  child.stdout.on("data", jpegSplitter(onFrame));
  child.stderr.on("data", (d) => {
    stderrTail = (stderrTail + d.toString()).slice(-2000);
  });

  if (input.kind === "stdin") {
    child.stdin.on("error", () => {}); // EPIPE, если ffmpeg уже вышел
    input.stream.on("error", () => child.stdin.end());
    input.stream.pipe(child.stdin);
  }

  const done = new Promise((resolve, reject) => {
    child.on("error", (err) => reject(err));
    child.on("close", (code) => resolve({ code, stderr: stderrTail.trim() }));
  });

  return {
    done,
    stop() {
      input.stream?.destroy();
      child.kill();
    },
  };
}
