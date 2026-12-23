import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/app/**/*.{ts,tsx}",
    "./src/components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // открытая страница и отчёт: краски дорожного указателя и разметки
        sign: { DEFAULT: "#0a4fa3", deep: "#083c7d" },
        lane: "#ffc629",
        ink: "#17212b",
        concrete: "#eef1f4",
      },
      fontFamily: {
        sans: ["var(--font-inter)", "system-ui", "sans-serif"],
        road: ["var(--font-overpass)", "var(--font-inter)", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;
