// pm2 start worker/camera-bridge/ecosystem.config.cjs
// Секретов здесь нет: воркер сам читает .env.local.
module.exports = {
  apps: [
    {
      name: "roadeye-camera-bridge",
      script: "index.js",
      cwd: __dirname,
      autorestart: true,
      // падение → перезапуск с нарастающей паузой
      exp_backoff_restart_delay: 5000,
      // 78 — ошибка конфигурации (нет переменных, нет ffmpeg): перезапуск не поможет
      stop_exit_codes: [78],
      kill_timeout: 10000,
      max_memory_restart: "300M",
      out_file: "logs/out.log",
      error_file: "logs/error.log",
      merge_logs: true,
      // время уже есть в каждой строке лога
      time: false,
    },
  ],
};
