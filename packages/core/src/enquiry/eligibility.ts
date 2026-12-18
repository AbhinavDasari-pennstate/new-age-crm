import type { Bilingual, EligibilityRule } from "./catalogue";

// The eligibility checker (blueprint 7.0 step 0). It runs in the browser on marks the visitor types and stores nothing:
// no request leaves the page. This is the whole rule, so a test can pin it.

export type Marks = { overall: string; subjects: string[] };
export type Shortfall = { kind: "overall"; need: number; have: number } | { kind: "subject"; name: Bilingual; need: number; have: number };
export type EligibilityResult =
  | { status: "no_rule" }
  | { status: "incomplete" }
  | { status: "meets" }
  | { status: "below"; shortfalls: Shortfall[] };

const percent = (s: string | undefined): number | null => {
  const t = (s ?? "").trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n >= 0 && n <= 100 ? n : null;
};

export function evaluateEligibility(rule: EligibilityRule | null, marks: Marks): EligibilityResult {
  if (rule === null) return { status: "no_rule" };
  const overall = percent(marks.overall);
  const subjects = rule.subjects.map((_s, i) => percent(marks.subjects[i]));
  if (overall === null || subjects.some((s) => s === null)) return { status: "incomplete" };
  const shortfalls: Shortfall[] = [];
  if (overall < rule.min_percent) shortfalls.push({ kind: "overall", need: rule.min_percent, have: overall });
  rule.subjects.forEach((s, i) => {
    const have = subjects[i] as number;
    if (have < s.min_percent) shortfalls.push({ kind: "subject", name: s.name, need: s.min_percent, have });
  });
  return shortfalls.length === 0 ? { status: "meets" } : { status: "below", shortfalls };
}
