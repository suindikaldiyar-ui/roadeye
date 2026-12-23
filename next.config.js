/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // /_next/image выключен: сайт показывает фото обычным <img>, а открытый обработчик
  // чужих картинок на своём сервере — лишняя дверь для атаки
  images: { unoptimized: true },
  poweredByHeader: false,
};

module.exports = nextConfig;
