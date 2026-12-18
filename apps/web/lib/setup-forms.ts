export type SubReason = { code: string; name_en: string; name_hi: string };

/** "code | English | Hindi" per line, as typed in the stage form. Null when a line is not in that form. */
export function parseReasons(text: string): SubReason[] | null {
  const out: SubReason[] = [];
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const [code, en, hi, ...rest] = line.split("|").map((p) => p.trim());
    if (!code || !en || !hi || rest.length > 0) return null;
    out.push({ code, name_en: en, name_hi: hi });
  }
  return out;
}

/** The same lines, to put back in the form for editing. */
export const reasonsText = (r: SubReason[]): string => r.map((x) => `${x.code} | ${x.name_en} | ${x.name_hi}`).join("\n");
