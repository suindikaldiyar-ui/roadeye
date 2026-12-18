// Логирование с маскировкой секретов: всё, что уходит в консоль, проходит через redact().

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
let minLevel = LEVELS.info;

/** Известные секретные значения → чем их заменить в логе */
const secrets = new Map();

/**
 * Регистрирует значение, которое нельзя показывать в логе (secret, пароль, токены, ссылки на поток).
 * Короткие значения не регистрируем, чтобы не «зачёркивать» случайные совпадения.
 */
export function addSecret(value, replacement = "***") {
  if (typeof value === "string" && value.length >= 6) secrets.set(value, replacement);
}

export function removeSecret(value) {
  secrets.delete(value);
}

const PATTERNS = [
  // Authorization: Bearer <token>
  [/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer ***"],
  // JWT целиком
  [/eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, "***jwt***"],
  // секреты в query-строке
  [
    /([?&](?:access_token|refresh_token|token|key|secret|client_secret|password|sig|signature)=)[^&\s"']+/gi,
    "$1***",
  ],
  // секреты в JSON / form-urlencoded
  [/("(?:access_token|refresh_token|client_secret|password)"\s*:\s*")[^"]*"/gi, '$1***"'],
  [/((?:^|[&\s])(?:access_token|refresh_token|client_secret|password)=)[^&\s]+/gi, "$1***"],
];

export function redact(input) {
  let text = typeof input === "string" ? input : String(input);
  // длинные значения первыми, чтобы не оставлять «хвостов»
  const known = [...secrets.entries()].sort((a, b) => b[0].length - a[0].length);
  for (const [value, replacement] of known) {
    text = text.split(value).join(replacement);
  }
  for (const [re, replacement] of PATTERNS) {
    text = text.replace(re, replacement);
  }
  return text;
}

export function setLogLevel(level) {
  if (LEVELS[level]) minLevel = LEVELS[level];
}

function stamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function format(arg) {
  if (arg instanceof Error) return arg.message;
  if (typeof arg === "string") return arg;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

function write(level, tag, args) {
  if (LEVELS[level] < minLevel) return;
  const line = redact(`${stamp()} ${level.toUpperCase().padEnd(5)} [${tag}] ${args.map(format).join(" ")}`);
  if (LEVELS[level] >= LEVELS.warn) console.error(line);
  else console.log(line);
}

/** Логгер с тегом подсистемы: log("auth").info(...) */
export function log(tag) {
  return {
    debug: (...a) => write("debug", tag, a),
    info: (...a) => write("info", tag, a),
    warn: (...a) => write("warn", tag, a),
    error: (...a) => write("error", tag, a),
  };
}

/** Безопасный вывод «как есть» (для таблиц --check), тоже через redact */
export function print(text = "") {
  console.log(redact(text));
}
