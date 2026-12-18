import { Noto_Sans_Devanagari, Noto_Serif_Devanagari } from "next/font/google";

// Both faces are fetched once at build time and served from /_next/static, so the browser never
// calls Google. They are variable fonts: one file per script covers every weight. Only the Latin
// file is preloaded; the Devanagari file loads through unicode-range the first time Hindi shows.
export const sans = Noto_Sans_Devanagari({
  subsets: ["latin"],
  variable: "--font-na-sans",
  display: "swap",
  fallback: ["system-ui", "sans-serif"],
});

export const serif = Noto_Serif_Devanagari({
  subsets: ["latin"],
  variable: "--font-na-serif",
  display: "swap",
  fallback: ["Georgia", "serif"],
});

export const fontVariables = `${sans.variable} ${serif.variable}`;
