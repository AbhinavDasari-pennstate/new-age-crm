import { feePerLabel, formatInr, type Lang, type Programme } from "@newage/core/enquiry-client";

const LEVEL: Record<string, [string, string]> = { UG: ["Undergraduate", "स्नातक"], PG: ["Postgraduate", "स्नातकोत्तर"], PhD: ["Doctorate (PhD)", "डॉक्टरेट (पीएचडी)"], Diploma: ["Diploma", "डिप्लोमा"] };
export const levelLabel = (level: string, lang: Lang): string => LEVEL[level]?.[lang === "hi" ? 1 : 0] ?? level;

export function durationLabel(months: number | null, lang: Lang): string | null {
  if (months === null) return null;
  if (months % 12 === 0) {
    const y = months / 12;
    return lang === "hi" ? `${y} वर्ष` : `${y} ${y === 1 ? "year" : "years"}`;
  }
  return lang === "hi" ? `${months} महीने` : `${months} months`;
}

/** "Fees from ₹45,000 a year", from the first fee line; null when the college has listed none. */
export function feeHeadline(p: Programme, lang: Lang): string | null {
  const first = p.fees[0];
  if (!first) return null;
  return `${lang === "hi" ? "फ़ीस" : "Fees"} ${formatInr(first.amount_inr, lang)} ${feePerLabel(first.per, lang)}`;
}
