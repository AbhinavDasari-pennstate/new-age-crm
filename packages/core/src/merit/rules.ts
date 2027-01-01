// The merit rules document of a programme and intake (app.merit_rules.rules): its type, the check, and the reader of the posted
// form. The check answers the codes of app.merit_rules_problem, in the same order; the database has the last word.

export const PARTS = ["class_10", "class_12", "degree", "entrance"] as const;
export type Part = (typeof PARTS)[number];
export const TIE_BREAKS = [...PARTS, "older", "applied_first"] as const;
export type TieBreak = (typeof TIE_BREAKS)[number];
export const CATEGORIES = ["gen", "ews", "obc_ncl", "sc", "st"] as const;
export type Category = (typeof CATEGORIES)[number];
/** In the order their seats are tried. */
export const HORIZONTALS = ["pwd", "women", "defence"] as const;
export type Horizontal = (typeof HORIZONTALS)[number];

export type Conversion = { from: Category | Horizontal; to: Category | "same" };
export type Rules = { weights: Partial<Record<Part, number>>; entrance_out_of?: number; tie_breaks: TieBreak[]; conversions: Conversion[] };
export type RulesProblem = "bad_shape" | "bad_weight" | "weights_sum" | "tie_breaks" | "entrance_out_of" | "conversions";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const in_ = (list: readonly string[], v: unknown): boolean => typeof v === "string" && list.includes(v);

function conversionOk(c: unknown): c is Conversion {
  if (!isObject(c) || Object.keys(c).length !== 2 || typeof c.from !== "string" || typeof c.to !== "string") return false;
  if (in_(HORIZONTALS, c.from)) return c.to === "same";
  return c.from !== "gen" && in_(CATEGORIES, c.from) && in_(CATEGORIES, c.to) && c.to !== c.from;
}

export function rulesProblem(p: unknown): RulesProblem | null {
  if (!isObject(p) || Object.keys(p).some((k) => !["weights", "entrance_out_of", "tie_breaks", "conversions"].includes(k))) return "bad_shape";
  const { weights, tie_breaks, conversions, entrance_out_of: outOf } = p;
  if (!isObject(weights) || !Array.isArray(tie_breaks) || !Array.isArray(conversions)) return "bad_shape";
  const parts = Object.entries(weights);
  if (parts.some(([k, w]) => !in_(PARTS, k) || typeof w !== "number" || !Number.isInteger(w) || w < 1 || w > 100)) return "bad_weight";
  if (parts.reduce((sum, [, w]) => sum + (w as number), 0) !== 100) return "weights_sum";
  if (tie_breaks.some((t) => !in_(TIE_BREAKS, t)) || new Set(tie_breaks).size !== tie_breaks.length) return "tie_breaks";
  const usesEntrance = "entrance" in weights || tie_breaks.includes("entrance");
  if (usesEntrance !== (outOf !== undefined) || (outOf !== undefined && !(typeof outOf === "number" && outOf > 0 && outOf <= 100000))) return "entrance_out_of";
  if (conversions.length > 12 || !conversions.every(conversionOk) || new Set(conversions.map((c) => `${(c as Conversion).from}>${(c as Conversion).to}`)).size !== conversions.length) return "conversions";
  return null;
}

/**
 * The posted form: weight_class_10, weight_class_12, weight_degree, weight_entrance (empty: not used), entrance_out_of, tie_1 to
 * tie_6 (empty: nothing), and from_1 to_1 up to from_12 to_12 (both empty: no row). What is not a plain number is left as typed,
 * so the check names the field's own problem.
 */
export function rulesFromForm(form: { get(name: string): unknown }): { rules: Rules } | { problem: RulesProblem } {
  const text = (name: string): string => {
    const v = form.get(name);
    return typeof v === "string" ? v.trim() : "";
  };
  const number = (v: string, shape: RegExp): number | string => (shape.test(v) ? Number(v) : v);
  const weights: Record<string, number | string> = {};
  for (const part of PARTS) {
    const v = text(`weight_${part}`);
    if (v) weights[part] = number(v, /^\d{1,3}$/);
  }
  const outOf = text("entrance_out_of");
  const conversions = Array.from({ length: 12 }, (_, i) => ({ from: text(`from_${i + 1}`), to: text(`to_${i + 1}`) })).filter((c) => c.from || c.to);
  const rules = {
    weights,
    ...(outOf ? { entrance_out_of: number(outOf, /^\d{1,6}(\.\d{1,8})?$/) } : {}),
    tie_breaks: TIE_BREAKS.map((_, i) => text(`tie_${i + 1}`)).filter(Boolean),
    conversions,
  };
  const problem = rulesProblem(rules);
  return problem ? { problem } : { rules: rules as unknown as Rules };
}
