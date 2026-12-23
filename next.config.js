const onHosting = __dirname.includes("/vhosts/");

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(onHosting && {
    // на виртуальном хостинге мало памяти и процессов: собираем в один поток,
    // а типы уже проверены до выкладки (npx tsc --noEmit)
    typescript: { ignoreBuildErrors: true },
    experimental: {
      cpus: 1,
      webpackMemoryOptimizations: true,
      parallelServerCompiles: false,
      parallelServerBuildTraces: false,
    },
  }),
  reactStrictMode: true,
  // /_next/image выключен: сайт показывает фото обычным <img>, а открытый обработчик
  // чужих картинок на своём сервере — лишняя дверь для атаки
  images: { unoptimized: true },
  poweredByHeader: false,
};

module.exports = nextConfig;
