// The Seat Matrix and merit rules functions of the fake backend: the same answers and codes as api.seat_matrix, api.save_seats,
// api.merit_rules and api.save_merit_rules (supabase/migrations/20261231230200), with the real rules check of
// packages/core/src/merit, and the merit list and score functions (the same file and 20261231231000), ranked by the real engine.
// The pgTAP files prove the real ones.
import { CATEGORIES, rankMerit, rulesProblem, type Category, type Horizontal, type MeritApplicant, type MeritCell, type MeritEntry, type Rules } from "@newage/core/merit";

type Seat = { programme_id: string; intake_id: string; quota: string; category: string; horizontal: string; sanctioned: number };
/** Seats an offer holds and seats confirmed, by "category:horizontal": what is taken (R2-M9). A published list takes none. */
type Allotment = { programme_id: string; intake_id: string; quota: string; held: Record<string, number>; confirmed: Record<string, number> };
/** A published list: how many seats it gave from each cell, by "category:horizontal". */
type Publication = { programme_id: string; intake_id: string; quota: string; at: string; taken: Record<string, number> };
type RuleRow = { programme_id: string; intake_id: string; version: number; rules: Rules; saved_at: string; saved_by_name: string };
type Intake = { id: string; academic_year: string; opens_on: string | null; closes_on: string | null };

export type MeritSeed = {
  seats?: { programme: string; quota?: string; category: string; horizontal?: string; sanctioned: number }[];
  published?: { programme: string; quota?: string; at?: string; taken: Record<string, number> }[];
  allotted?: { programme: string; quota?: string; held?: Record<string, number>; confirmed?: Record<string, number> }[];
  rules?: { programme: string; rules: Rules; saved_by_name?: string; saved_at?: string }[];
  /** The programmes the merit officer works. */
  mine?: string[];
  /** Intakes of the college in place of the ones the fake starts with. */
  intakes?: Intake[];
  /** People who sent an application with their documents verified. */
  applicants?: SeedApplicant[];
  /** How many more sent one that is still being checked. */
  checking?: { programme: string; quota?: string; count: number }[];
  /** A draft made by the account with this id, from the people and rules seeded so far. */
  drafts?: { programme: string; quota?: string; by: string; by_name: string }[];
};
export type SeedApplicant = {
  programme: string; quota?: string; number: string; first: string; last: string; category?: Category; horizontals?: Horizontal[];
  class_12?: string; entrance?: string; born?: string;
  /** A category the person wrote that no verified certificate proves: they count under general. */
  said?: Category;
};
type Person = SeedApplicant & { application_id: string; lead_id: string; intake_id: string };
type List = {
  programme_id: string; intake_id: string; quota: string; run_id: string; rule_version: number; generated_by: string; generated_by_name: string;
  generated_at: string; published_at: string | null; published_by_name: string | null; entries: MeritEntry[];
};
type Import = Record<string, unknown> & { intake_id: string; programme_ids: string[] };

let seats: Seat[] = [];
let published: Publication[] = [];
let allotted: Allotment[] = [];
let versions: RuleRow[] = [];
let mine: string[] = [];
let intakes: Intake[] | null = null;
let people: Person[] = [];
let checking: { programme_id: string; intake_id: string; quota: string; count: number }[] = [];
let lists: List[] = [];
let imports: Import[] = [];
let serial = 0;
const id = (prefix: string): string => `${prefix}-5555-4555-8555-${String(++serial).padStart(12, "0")}`;

export function resetMerit(): void {
  people = [];
  checking = [];
  lists = [];
  imports = [];
  seats = [];
  published = [];
  allotted = [];
  versions = [];
  mine = [];
  intakes = null;
}
export const meritState = () => ({ seats, published, versions, lists, imports });

const today = () => new Date().toISOString().slice(0, 10);
/** The one that opened last, as app.merit_intake: the latest that has opened, else the latest. */
const pickIntake = (all: Intake[]): Intake | undefined => [...all].sort((a, b) => Number((b.opens_on ?? "") <= today()) - Number((a.opens_on ?? "") <= today()) || (b.opens_on ?? "").localeCompare(a.opens_on ?? ""))[0];

export function seedMerit(seed: MeritSeed, baseIntakes: Intake[]): void {
  intakes = seed.intakes ?? intakes;
  mine = seed.mine ?? mine;
  const intake = pickIntake(intakes ?? baseIntakes)!.id;
  for (const s of seed.seats ?? []) seats.push({ programme_id: s.programme, intake_id: intake, quota: s.quota ?? "general", category: s.category, horizontal: s.horizontal ?? "none", sanctioned: s.sanctioned });
  for (const a of seed.allotted ?? []) allotted.push({ programme_id: a.programme, intake_id: intake, quota: a.quota ?? "general", held: a.held ?? {}, confirmed: a.confirmed ?? {} });
  for (const p of seed.published ?? []) published.push({ programme_id: p.programme, intake_id: intake, quota: p.quota ?? "general", at: p.at ?? new Date().toISOString(), taken: p.taken });
  for (const r of seed.rules ?? []) {
    const n = versions.filter((v) => v.programme_id === r.programme && v.intake_id === intake).length;
    versions.push({ programme_id: r.programme, intake_id: intake, version: n + 1, rules: r.rules, saved_at: r.saved_at ?? new Date().toISOString(), saved_by_name: r.saved_by_name ?? "Meera Merit" });
  }
  for (const a of seed.applicants ?? []) people.push({ ...a, application_id: id("55555555"), lead_id: id("66666666"), intake_id: intake });
  for (const c of seed.checking ?? []) checking.push({ programme_id: c.programme, intake_id: intake, quota: c.quota ?? "general", count: c.count });
  for (const d of seed.drafts ?? []) {
    const at = { programme_id: d.programme, intake_id: intake, quota: d.quota ?? "general" };
    const rules = latestRules(at)!;
    const { entries } = rankMerit({ rules: rules.rules, cells: cellsOf(at), applicants: applicantsOf(at) });
    lists.push({ ...at, run_id: id("77777777"), rule_version: rules.version, generated_by: d.by, generated_by_name: d.by_name, generated_at: new Date().toISOString(), published_at: null, published_by_name: null, entries });
  }
}

// ---- who is on a list, and with what ---------------------------------------------------------------------------------------
type Key = { programme_id: string; intake_id: string; quota: string };
const same = (a: Key, b: Key): boolean => a.programme_id === b.programme_id && a.intake_id === b.intake_id && a.quota === b.quota;
const listOf = (k: Key): List | undefined => lists.find((l) => same(l, k));
const peopleOf = (k: Key): Person[] => people.filter((p) => same({ programme_id: p.programme, intake_id: p.intake_id, quota: p.quota ?? "general" }, k));
const latestRules = (k: Key): RuleRow | undefined => versions.filter((v) => v.programme_id === k.programme_id && v.intake_id === k.intake_id).sort((a, b) => b.version - a.version)[0];
const notReady = (k: Key): number => checking.filter((c) => same(c, k)).reduce((n, c) => n + c.count, 0);
const cellId = (s: Seat): string => `${s.programme_id}:${s.quota}:${s.category}:${s.horizontal}`;
const ordered = (k: Key): Seat[] => seats.filter((s) => same(s, k)).sort((a, b) => CATEGORIES.indexOf(a.category as Category) - CATEGORIES.indexOf(b.category as Category) || HORIZONTALS.indexOf(a.horizontal) - HORIZONTALS.indexOf(b.horizontal));
const cellsOf = (k: Key): MeritCell[] => ordered(k).map((s) => ({ id: cellId(s), category: s.category as Category, horizontal: s.horizontal as MeritCell["horizontal"], sanctioned: s.sanctioned }));

function applicantsOf(k: Key): MeritApplicant[] {
  const seatHash = JSON.stringify(cellsOf(k));
  return peopleOf(k).map((p) => {
    const facts = {
      application_id: p.application_id, application_number: p.number, category: p.category ?? "gen", horizontals: p.horizontals ?? [], class_10: null,
      class_12: p.class_12 ?? null, degree: null, entrance: p.entrance ?? null, born: p.born ?? "2008-05-01", sent_at: "2027-01-05T10:00:00+00:00",
    } satisfies Omit<MeritApplicant, "hash">;
    return { ...facts, hash: `${seatHash}|${JSON.stringify(facts)}` };
  });
}

/** As app.merit_stale: the rule, somebody who left, the seats, a fact about somebody on it, or nobody on it ranked. */
function staleOf(l: List): string | null {
  if (l.rule_version !== latestRules(l)?.version) return "rules";
  const now = new Map(applicantsOf(l).map((a) => [a.application_id, a.hash]));
  if (l.entries.some((e) => !now.has(e.application_id))) return "people";
  if (l.entries.some((e) => now.get(e.application_id)!.split("|")[0] !== e.input_hash.split("|")[0])) return "seats";
  if (l.entries.some((e) => now.get(e.application_id) !== e.input_hash)) return "facts";
  return l.entries.every((e) => e.left_out) ? "unranked" : null;
}

function listAnswer(k: Key, show: string, limit: number, offset: number, who: Caller, programme: Programme | undefined, year: string | undefined) {
  const l = listOf(k);
  const person = new Map(peopleOf(k).map((p) => [p.application_id, p]));
  const entries = (l?.entries ?? []).filter((e) => person.has(e.application_id));
  const shown = entries
    .filter((e) => (show === "all" ? true : show === "waiting" ? !e.left_out && !e.seat_matrix_id : show === "left_out" ? !!e.left_out : e.category === show))
    .sort((a, b) => (a.rank_overall ?? 1e9) - (b.rank_overall ?? 1e9) || person.get(a.application_id)!.number.localeCompare(person.get(b.application_id)!.number));
  const cells = ordered(k);
  return {
    granted: true, code: "ok", programme: programme ? { id: programme.id, name: { en: programme.name, hi: programme.name_hi ?? programme.name } } : null,
    academic_year: year ?? null, quota: k.quota, state: l?.published_at ? "published" : l ? "draft" : "none", run_id: l?.run_id ?? null,
    stale: l && !l.published_at ? staleOf(l) : null, own_draft: !!l && l.generated_by === who.sub, rule_version: l?.rule_version ?? null,
    latest_rule_version: latestRules(k)?.version ?? null, rules: l ? (versions.find((v) => v.programme_id === k.programme_id && v.intake_id === k.intake_id && v.version === l.rule_version)?.rules ?? null) : null,
    generated_at: l?.generated_at ?? null, generated_by_name: l?.generated_by_name ?? null, published_at: l?.published_at ?? null, published_by_name: l?.published_by_name ?? null,
    cells: cells.map((s) => ({ id: cellId(s), category: s.category, horizontal: s.horizontal, sanctioned: s.sanctioned, given: entries.filter((e) => e.seat_matrix_id === cellId(s)).length })),
    counts: {
      ranked: entries.filter((e) => !e.left_out).length, seated: entries.filter((e) => e.seat_matrix_id).length,
      waiting: entries.filter((e) => !e.left_out && !e.seat_matrix_id).length, left_out: entries.filter((e) => e.left_out).length,
      new_since: peopleOf(k).filter((p) => !entries.some((e) => e.application_id === p.application_id)).length, not_ready: notReady(k),
    },
    total: shown.length,
    rows: shown.slice(offset, offset + limit).map((e) => {
      const p = person.get(e.application_id)!;
      const s = cells.find((x) => cellId(x) === e.seat_matrix_id);
      return {
        application_id: e.application_id, application_number: p.number, first_name: p.first, last_name: p.last, category: e.category,
        rank_overall: e.rank_overall, rank_category: e.rank_category, score: e.score, parts: e.parts, tied_by: e.tied_by,
        seat: s ? { category: s.category, horizontal: s.horizontal } : null, left_out: e.left_out, unproven: !!p.said, said: p.said ?? null,
      };
    }),
  };
}

/** The two functions the web server calls with the service key, naming the person it acts for. */
export function meritService(name: string, args: Record<string, unknown>, accounts: { id: string; roles: string[] }[]): Answer | null {
  if (name !== "svc_save_merit_draft" && name !== "svc_import_scores") return null;
  const generate = accounts.find((a) => a.id === args.p_actor)?.roles.includes("MOF") ? mine : [];

  if (name === "svc_save_merit_draft") {
    const k = { programme_id: String(args.p_programme_id), intake_id: String(args.p_intake_id), quota: String(args.p_quota) };
    if (!generate.includes(k.programme_id)) return ok({ status: "no_access" });
    if (listOf(k)?.published_at) return ok({ status: "published" });
    const entries = args.p_entries as MeritEntry[];
    const now = applicantsOf(k);
    if (args.p_rule_version !== latestRules(k)?.version || entries.length !== now.length || entries.some((e) => now.find((a) => a.application_id === e.application_id)?.hash !== e.input_hash)) return ok({ status: "changed" });
    if (entries.length === 0) return ok({ status: "empty" });
    lists = lists.filter((l) => !same(l, k));
    lists.push({ ...k, run_id: id("77777777"), rule_version: Number(args.p_rule_version), generated_by: String(args.p_actor), generated_by_name: "Meera Merit", generated_at: new Date().toISOString(), published_at: null, published_by_name: null, entries });
    return ok({ status: "saved" });
  }

  const programmeIds = args.p_programme_ids as string[];
  if (!programmeIds.length || !programmeIds.every((p) => generate.includes(p))) return ok({ status: "no_access" });
  if (String(args.p_expected_sha256).toLowerCase() !== String(args.p_sha256).toLowerCase()) return ok({ status: "checksum" });
  const scores = args.p_scores as { application_id: string; score: number }[];
  if (!scores.length) return ok({ status: "nothing_matched" });
  for (const s of scores) {
    const p = people.find((x) => x.application_id === s.application_id);
    if (p) p.entrance = String(s.score);
  }
  const importId = id("88888888");
  imports.unshift({
    id: importId, intake_id: String(args.p_intake_id), programme_ids: programmeIds, label: args.p_label, sha256: args.p_sha256, heading: args.p_heading,
    rows_total: args.p_rows_total, matched: scores.length, counts: args.p_counts, errors: args.p_errors, at: new Date().toISOString(), by_name: "Meera Merit",
  });
  return ok({ status: "imported", import_id: importId, matched: scores.length });
}

type Answer = { status: number; body: unknown };
const ok = (body: unknown): Answer => ({ status: 200, body });
export type Caller = { sub?: string; roles: string[]; aal?: string; isStaff: boolean; name: string };
type Programme = { id: string; name: string; name_hi: string | null };
const WIDE_AGGREGATE = ["DIR", "LDR", "ADM", "DPO"];
const QUOTAS = ["general", "management", "nri", "foreign", "supernumerary"];
const HORIZONTALS = ["none", "pwd", "women", "defence"];
const sorted = (v: unknown): string => JSON.stringify(v, (_, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

export function meritRpc(name: string, args: Record<string, unknown>, who: Caller, programmes: Programme[], baseIntakes: Intake[]): Answer | null {
  if (!["seat_matrix", "save_seats", "merit_rules", "save_merit_rules", "merit_home", "merit_waiting", "merit_list", "merit_inputs", "publish_merit_list", "score_candidates", "score_imports"].includes(name)) return null;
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
        const ofCell = (s: Seat, which: "held" | "confirmed") =>
          allotted.filter((x) => x.programme_id === p.id && x.intake_id === intake?.id && x.quota === s.quota).reduce((n, x) => n + (x[which][`${s.category}:${s.horizontal}`] ?? 0), 0);
        const takenOf = (s: Seat) => ofCell(s, "held") + ofCell(s, "confirmed");
        const total = own.reduce((n, s) => n + s.sanctioned, 0);
        const filled = own.reduce((n, s) => n + takenOf(s), 0);
        const quotas = QUOTAS.filter((q) => own.some((s) => s.quota === q)).map((q) => ({
          quota: q,
          published_at: published.filter((x) => x.programme_id === p.id && x.intake_id === intake?.id && x.quota === q).map((x) => x.at).sort().at(-1) ?? null,
          cells: own
            .filter((s) => s.quota === q)
            .sort((a, b) => CATEGORIES.indexOf(a.category as never) - CATEGORIES.indexOf(b.category as never) || HORIZONTALS.indexOf(a.horizontal) - HORIZONTALS.indexOf(b.horizontal))
            .map((s) => ({ id: `${p.id}:${q}:${s.category}:${s.horizontal}`, category: s.category, horizontal: s.horizontal, sanctioned: s.sanctioned, ...(detail ? { filled: takenOf(s), held: ofCell(s, "held"), confirmed: ofCell(s, "confirmed"), remaining: s.sanctioned - takenOf(s) } : {}) })),
        }));
        return { id: p.id, name: names(p), can_manage: canManage, detail, total, filled, remaining: total - filled, ...(canManage || detail ? { quotas } : {}) };
      });
    return ok({ granted: true, code: "ok", intakes: [...all].sort((a, b) => (b.opens_on ?? "").localeCompare(a.opens_on ?? "")), intake_id: intake?.id ?? null, programmes: rows });
  }

  const byOpening = () => [...all].sort((a, b) => (b.opens_on ?? "").localeCompare(a.opens_on ?? ""));

  if (name === "merit_waiting") return ok(publish && mfa ? lists.filter((l) => !l.published_at && l.generated_by !== who.sub && !staleOf(l)).length : 0);

  if (name === "merit_home" || name === "score_imports") {
    const refused = !(publish || generate.length) ? "no_access" : !mfa ? "mfa_required" : null;
    const intake = args.p_intake_id ? all.find((i) => i.id === args.p_intake_id) : pickIntake(all);
    if (refused || (args.p_intake_id && !intake)) return ok({ granted: false, code: refused ?? "no_access" });
    const visible = programmes.filter((p) => publish || generate.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name));
    const head = { granted: true, code: "ok", intakes: byOpening(), intake_id: intake?.id ?? null };
    if (name === "score_imports") {
      const named = (p: Programme) => ({ id: p.id, name: names(p) });
      const found = imports.filter((i) => i.intake_id === intake?.id && (publish || i.programme_ids.some((p) => generate.includes(p))));
      return ok({ ...head, programmes: visible.map(named), imports: found.map((i) => ({ ...i, programmes: programmes.filter((p) => i.programme_ids.includes(p.id)).map(named) })) });
    }
    const rows = visible.flatMap((p) =>
      QUOTAS.flatMap((quota) => {
        const k = { programme_id: p.id, intake_id: intake?.id ?? "", quota };
        const total = ordered(k).reduce((n, s) => n + s.sanctioned, 0);
        const ready = peopleOf(k).length;
        if (!total && !ready && !notReady(k)) return [];
        const l = listOf(k);
        const entries = l?.entries ?? [];
        const ranked = entries.filter((e) => !e.left_out).length;
        const seated = entries.filter((e) => e.seat_matrix_id).length;
        return [{
          programme_id: p.id, name: names(p), quota, seats: total, ready, not_ready: notReady(k), state: l?.published_at ? "published" : l ? "draft" : "none",
          generated_at: l?.generated_at ?? null, generated_by_name: l?.generated_by_name ?? null, published_at: l?.published_at ?? null,
          published_by_name: l?.published_by_name ?? null, rule_version: latestRules(k)?.version ?? null, ranked, seated, waiting: ranked - seated,
        }];
      }),
    );
    return ok({ ...head, rows });
  }

  if (name === "score_candidates") {
    const ids = args.p_programme_ids as string[];
    const refused = !(ids.length && ids.every((p) => generate.includes(p))) ? "no_access" : !mfa ? "mfa_required" : null;
    if (refused) return ok({ granted: false, code: refused });
    const found = people.filter((p) => p.intake_id === args.p_intake_id && ids.includes(p.programme));
    return ok({ granted: true, code: "ok", candidates: found.map((p) => ({ application_id: p.application_id, lead_id: p.lead_id, application_number: p.number, roll_enc: null, programme_ids: [p.programme] })) });
  }

  const programme = String(args.p_programme_id);
  const intakeId = String(args.p_intake_id);
  const key = { programme_id: programme, intake_id: intakeId, quota: String(args.p_quota) };

  if (name === "merit_list") {
    const refused = !(publish || generate.includes(programme)) ? "no_access" : !mfa ? "mfa_required" : null;
    if (refused || !all.some((i) => i.id === intakeId)) return ok({ granted: false, code: refused ?? "no_access" });
    return ok(listAnswer(key, String(args.p_show), Number(args.p_limit), Number(args.p_offset), who, programmes.find((p) => p.id === programme), all.find((i) => i.id === intakeId)?.academic_year));
  }

  if (name === "merit_inputs") {
    const refused = !generate.includes(programme) ? "no_access" : !mfa ? "mfa_required" : null;
    if (refused) return ok({ granted: false, code: refused });
    const latest = latestRules(key);
    const cells = cellsOf(key);
    if (!latest) return ok({ granted: true, code: "no_rules" });
    if (!cells.some((c) => c.sanctioned > 0)) return ok({ granted: true, code: "no_seats" });
    return ok({ granted: true, code: "ok", rule_version: latest.version, rules: latest.rules, cells, applicants: applicantsOf(key) });
  }

  if (name === "publish_merit_list") {
    const l = listOf(key);
    const status = !publish || !mfa ? "no_access" : !l ? "no_draft" : l.published_at ? "already" : l.run_id !== args.p_run_id ? "changed" : l.generated_by === who.sub ? "own_draft" : staleOf(l) ? "stale" : "published";
    if (status === "published" && l) {
      l.published_at = new Date().toISOString();
      l.published_by_name = who.name;
      const taken: Record<string, number> = {};
      for (const e of l.entries) {
        const s = ordered(key).find((x) => cellId(x) === e.seat_matrix_id);
        if (s) taken[`${s.category}:${s.horizontal}`] = (taken[`${s.category}:${s.horizontal}`] ?? 0) + 1;
      }
      published.push({ ...key, at: l.published_at, taken });
    }
    return ok({ status });
  }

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
      const cell = `${c.category}:${c.horizontal}`;
      const here = allotted.filter((x) => x.programme_id === programme && x.intake_id === intakeId && x.quota === quota);
      const taken = here.reduce((n, x) => n + (x.held[cell] ?? 0) + (x.confirmed[cell] ?? 0), 0);
      // ponytail: the database adds taken and promised, leaving out who is both; the fake takes the larger of the two.
      const promised = lists.reduce((n, x) => n + (x.taken[cell] ?? 0), 0);
      return c.sanctioned < Math.max(taken, promised) || (!detail && c.sanctioned < old.sanctioned && (lists.length > 0 || here.length > 0));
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
