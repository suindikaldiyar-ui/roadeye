// Небольшие JSON-файлы состояния в STATE_DIR (в .gitignore).
// Пишем атомарно (tmp + rename), чтобы обрыв процесса не оставил битый файл.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export function readJson(dir, name, fallback) {
  try {
    return JSON.parse(readFileSync(path.join(dir, name), "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(dir, name, data) {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
}
