// Сборка сайта: npm run build.
// На виртуальном хостинге памяти и процессов мало, поэтому собираем экономно, а весь вывод
// пишем ещё и в build-log.txt рядом с package.json: Plesk показывает только код ошибки.
const { spawn, execSync } = require("node:child_process");
const { createWriteStream } = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.join(__dirname, "..");
const onHosting = root.includes("/vhosts/");
const next = require.resolve("next/dist/bin/next", { paths: [root] });

if (!onHosting) {
  spawn(process.execPath, [next, "build"], { cwd: root, stdio: "inherit" }).on("exit", (code) => process.exit(code ?? 1));
} else {
  const log = createWriteStream(path.join(root, "build-log.txt"));
  const write = (text) => {
    process.stdout.write(text);
    log.write(text);
  };
  const limits = () => {
    try {
      return execSync("ulimit -a", { shell: "/bin/sh", encoding: "utf8" });
    } catch {
      return "";
    }
  };
  const glibc = process.report?.getReport?.().header?.glibcVersionRuntime ?? "нет";
  write(
    `${new Date().toISOString()} Node ${process.version}, glibc ${glibc}, ядер ${os.cpus().length}, ` +
      `свободно ${Math.round(os.freemem() / 1048576)} МБ\n`
  );

  const child = spawn(process.execPath, ["--max-old-space-size=384", next, "build"], {
    cwd: root,
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      RAYON_NUM_THREADS: "1",
      TOKIO_WORKER_THREADS: "1",
      UV_THREADPOOL_SIZE: "2",
    },
  });
  child.stdout.on("data", (chunk) => write(chunk.toString()));
  child.stderr.on("data", (chunk) => write(chunk.toString()));
  child.on("error", (err) => write(`Не запустилось: ${err.message}\n`));
  child.on("close", (code, signal) => {
    if (code === 0) write("\nСБОРКА ГОТОВА\n");
    else {
      write(`\nСБОРКА НЕ УДАЛАСЬ: код ${code}, сигнал ${signal ?? "нет"}\n`);
      if (signal === "SIGKILL") write("Процесс остановил хостинг, скорее всего не хватило памяти.\n");
      write(limits());
    }
    log.end(() => process.exit(code ?? 1));
  });
}
