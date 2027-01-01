// The Seat Matrix and merit rules functions of the fake backend: the same answers and codes as api.seat_matrix, api.save_seats,
// api.merit_rules and api.save_merit_rules (supabase/migrations/20261231100200), with the real rules check of
// packages/core/src/merit. The pgTAP files prove the real ones. The merit list and score pages add their functions here.
import { CATEGORIES, rulesProblem, type Rules } from "@newage/core/merit";

type Seat = { programme_id: string; intake_id: string; quota: string; category: string; horizontal: string; sanctioned: number };
/** A published list: how many seats it gave from each cell, by "category:horizontal". */
type Publication = { programme_id: string; intake_id: string; quota: string; at: string; taken: Record<string, number> };
type RuleRow = { programme_id: string; intake_id: string; version: number; rules: Rules; saved_at: string; saved_by_name: string };
type Intake = { id: string; academic_year: string; opens_on: string | null; closes_on: string | null };

export type MeritSeed = {
  seats?: { programme: string; quota?: string; category: string; horizontal?: string; sanctioned: number }[];
  published?: { programme: string; quota?: string; at?: string; taken: Record<string, number> }[];
  rules?: { programme: string; rules: Rules; saved_by_name?: string; saved_at?: string }[];
  /** The programmes the merit officer works. */
  mine?: string[];
  /** Intakes of the college in place of the ones the fake starts with. */
  intakes?: Intake[];
};

let seats: Seat[] = [];
let published: Publication[] = [];
let versions: RuleRow[] = [];
let mine: string[] = [];
let intakes: Intake[] | null = null;

export function resetMerit(): void {
  seats = [];
  published = [];
  versions = [];
  mine = [];
  intakes = null;
}
export const meritState = () => ({ seats, published, versions });

const today = () => new Date().toISOString().slice(0, 10);
/** The one that opened last, as app.merit_intake: the latest that has opened, else the latest. */
const pickIntake = (all: Intake[]): Intake | undefined => [...all].sort((a, b) => Number((b.opens_on ?? "") <= today()) - Number((a.opens_on ?? "") <= today()) || (b.opens_on ?? "").localeCompare(a.opens_on ?? ""))[0];

export function seedMerit(seed: MeritSeed, baseIntakes: Intake[]): void {
  intakes = seed.intakes ?? intakes;
  mine = seed.mine ?? mine;
  const intake = pickIntake(intakes ?? baseIntakes)!.id;
  for (const s of seed.seats ?? []) seats.push({ programme_id: s.programme, intake_id: intake, quota: s.quota ?? "general", category: s.category, horizontal: s.horizontal ?? "none", sanctioned: s.sanctioned });
  for (const p of seed.published ?? []) published.push({ programme_id: p.programme, intake_id: intake, quota: p.quota ?? "general", at: p.at ?? new Date().toISOString(), taken: p.taken });
  for (const r of seed.rules ?? []) {
    const n = versions.filter((v) => v.programme_id === r.programme && v.intake_id === intake).length;
    versions.push({ programme_id: r.programme, intake_id: intake, version: n + 1, rules: r.rules, saved_at: r.saved_at ?? new Date().toISOString(), saved_by_name: r.saved_by_name ?? "Meera Merit" });
  }
}

type Answer = { status: number; body: unknown };
const ok = (body: unknown): Answer => ({ status: 200, body });
export type Caller = { roles: string[]; aal?: string; isStaff: boolean; name: string };
type Programme = { id: string; name: string; name_hi: string | null };
const WIDE_AGGREGATE = ["DIR", "LDR", "ADM", "DPO"];
const QUOTAS = ["general", "management", "nri", "foreign", "supernumerary"];
const HORIZONTALS = ["none", "pwd", "women", "defence"];
const sorted = (v: unknown): string => JSON.stringify(v, (_, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

export function meritRpc(name: string, args: Record<string, unknown>, who: Caller, programmes: Programme[], baseIntakes: Intake[]): Answer | null {
  if (!["seat_matrix", "save_seats", "merit_rules", "save_merit_rules"].includes(name)) return null;
  const all = intakes ?? baseIntakes;
  const has = (...r: string[]) => who.isStaff && r.some((x) => who.roles.includes(x));
  const ids = programmes.map((p) => p.id);
  const manage = has("ADM", "DIR") ? ids : has("MOF") ? ids.filter((id) => mine.includes(id)) : [];
  const generate = has("MOF") ? ids.filter((id) => mine.includes(id)) : [];
  const publish = has("DIR");
  const aggregate = WIDE_AGGREGATE.some((r) => has(r));
  const mfa = who.aal === "aal2";
  const names = (p: Programme) => ({ en: p.name, hi: p.name_hi ?? p.name });

  if (name === "seat_matrix") {
    const refused = !(publish || aggregate || manage.length || generate.length) ? "no_access" : !mfa ? "mfa_required" : null;
    const intake = args.p_intake_id ? all.find((i) => i.id === args.p_intake_id) : pickIntake(all);
    if (refused || (args.p_intake_id && !intake)) return ok({ granted: false, code: refused ?? "no_access" });
    const rows = programmes
      .filter((p) => aggregate || publish || manage.includes(p.id) || generate.includes(p.id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => {
        const canManage = manage.includes(p.id);
        const detail = publish || generate.includes(p.id);
        const own = seats.filter((s) => s.programme_id === p.id && s.intake_id === intake?.id);
        const takenOf = (s: Seat) => published.filter((x) => x.programme_id === p.id && x.intake_id === intake?.id && x.quota === s.quota).reduce((n, x) => n + (x.taken[`${s.category}:${s.horizontal}`] ?? 0), 0);
        const total = own.reduce((n, s) => n + s.sanctioned, 0);
        const filled = own.reduce((n, s) => n + takenOf(s), 0);
        const quotas = QUOTAS.filter((q) => own.some((s) => s.quota === q)).map((q) => ({
          quota: q,
          published_at: published.filter((x) => x.programme_id === p.id && x.intake_id === intake?.id && x.quota === q).map((x) => x.at).sort().at(-1) ?? null,
          cells: own
            .filter((s) => s.quota === q)
            .sort((a, b) => CATEGORIES.indexOf(a.category as never) - CATEGORIES.indexOf(b.category as never) || HORIZONTALS.indexOf(a.horizontal) - HORIZONTALS.indexOf(b.horizontal))
            .map((s) => ({ id: `${p.id}:${q}:${s.category}:${s.horizontal}`, category: s.category, horizontal: s.horizontal, sanctioned: s.sanctioned, ...(detail ? { filled: takenOf(s), remaining: s.sanctioned - takenOf(s) } : {}) })),
        }));
        return { id: p.id, name: names(p), can_manage: canManage, detail, total, filled, remaining: total - filled, ...(canManage || detail ? { quotas } : {}) };
      });
    return ok({ granted: true, code: "ok", intakes: [...all].sort((a, b) => (b.opens_on ?? "").localeCompare(a.opens_on ?? "")), intake_id: intake?.id ?? null, programmes: rows });
  }

  const programme = String(args.p_programme_id);
  const intakeId = String(args.p_intake_id);

  if (name === "save_seats") {
    if (!manage.includes(programme) || !mfa) return ok({ status: "no_access" });
    const cells = args.p_cells as { category: string; horizontal: string; sanctioned: number }[];
    const quota = String(args.p_quota);
    if (!QUOTAS.includes(quota) || !all.some((i) => i.id === intakeId) || cells.some((c) => !Number.isInteger(c.sanctioned) || c.sanctioned < 0 || c.sanctioned > 10000)) return ok({ status: "bad_input" });
    const detail = publish || generate.includes(programme);
    const lists = published.filter((x) => x.programme_id === programme && x.intake_id === intakeId && x.quota === quota);
    const at = (c: { category: string; horizontal: string }) => seats.find((s) => s.programme_id === programme && s.intake_id === intakeId && s.quota === quota && s.category === c.category && s.horizontal === c.horizontal);
    const below = cells.some((c) => {
      const old = at(c);
      if (!old) return false;
      const taken = lists.reduce((n, x) => n + (x.taken[`${c.category}:${c.horizontal}`] ?? 0), 0);
      return c.sanctioned < taken || (!detail && c.sanctioned < old.sanctioned && lists.length > 0);
    });
    if (below) return ok({ status: "below_filled" });
    for (const c of cells) {
      const old = at(c);
      if (old) old.sanctioned = c.sanctioned;
      else seats.push({ programme_id: programme, intake_id: intakeId, quota, category: c.category, horizontal: c.horizontal, sanctioned: c.sanctioned });
    }
    return ok({ status: "saved" });
  }

  const rows = versions.filter((v) => v.programme_id === programme && v.intake_id === intakeId).sort((a, b) => b.version - a.version);

  if (name === "merit_rules") {
    const refused = !(publish || manage.includes(programme) || generate.includes(programme)) ? "no_access" : !mfa ? "mfa_required" : all.some((i) => i.id === intakeId) ? null : "no_access";
    if (refused) return ok({ granted: false, code: refused });
    const p = programmes.find((x) => x.id === programme);
    const shown = rows.map(({ version, rules, saved_at, saved_by_name }) => ({ version, rules, saved_at, saved_by_name }));
    return ok({ granted: true, code: "ok", programme: p ? { id: p.id, name: names(p) } : null, academic_year: all.find((i) => i.id === intakeId)?.academic_year ?? null, latest: shown[0] ?? null, versions: shown });
  }

  if (!manage.includes(programme) || !all.some((i) => i.id === intakeId) || !mfa) return ok({ status: "no_access" });
  const problem = args.p_rules ? rulesProblem(args.p_rules) : "bad_shape";
  if (problem) return ok({ status: "bad_rules", problem });
  const latest = rows[0];
  if (latest && sorted(latest.rules) === sorted(args.p_rules)) return ok({ status: "same", version: latest.version });
  if ((Number(args.p_expected_version) || 0) !== (latest?.version ?? 0)) return ok({ status: "changed" });
  const version = (latest?.version ?? 0) + 1;
  versions.push({ programme_id: programme, intake_id: intakeId, version, rules: args.p_rules as Rules, saved_at: new Date().toISOString(), saved_by_name: who.name });
  return ok({ status: "saved", version });
}
