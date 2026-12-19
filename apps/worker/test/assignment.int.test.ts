import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ID } from "@newage/core/rbac";

// R1-M8 acceptance: 1,000 enquiries created in parallel are all given an owner by one job cycle, none left unassigned.
// The enquiries are created as the director through the real api.create_lead (with the "assign now" step off, so they wait, as
// leads from a form or a bulk load would), then the service role runs api.svc_run_assignment once, limited to this run's leads so
// that nothing else in the database is touched. Needs the local stack and the probe fixture, like the PostgREST probe; it runs
// after `pnpm test:int` (see vitest.int-load.config.ts) because it adds a thousand leads.
const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Run \`supabase start\` and export its status (see the postgrest-probe job in .github/workflows/ci.yml).`);
  return v;
};
const apiUrl = need("PROBE_API_URL").replace(/\/$/, "");
const anonKey = need("PROBE_ANON_KEY");
const jwtSecret = need("PROBE_JWT_SECRET");
const rest = `${apiUrl}/rest/v1`;

const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString("base64url");
function mint(claims: Record<string, unknown>): string {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64(claims);
  return `${head}.${body}.${createHmac("sha256", jwtSecret).update(`${head}.${body}`).digest("base64url")}`;
}
const now = Math.floor(Date.now() / 1000);
const director = mint({ aud: "authenticated", role: "authenticated", sub: ID.staff.DIR, aal: "aal2", iat: now, exp: now + 1700 });
const service = mint({ aud: "authenticated", role: "service_role", iat: now, exp: now + 1700 });

async function rpc<T>(token: string, fn: string, body: unknown): Promise<{ status: number; json: T }> {
  const res = await fetch(`${rest}/rpc/${fn}`, { method: "POST", headers: { apikey: anonKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : null) as T };
}

const COUNT = 1000;
const RUN = randomBytes(4).toString("hex");
const SOURCE = `int-assign-${RUN}`;

type Created = { created: boolean; id?: string; code?: string };
type Row = { id: string; owner_id: string | null; team_id: string | null; programme_ids: string[] };

// One enquiry as the app would send it: ciphertext (random bytes stand in for it), a blind index, a mask in the shape the table
// accepts. Half want programme 1 (rule 1: team A), half programme 2 (the catch-all: team B).
function enquiry(i: number): Record<string, unknown> {
  const digits = String(i % 100).padStart(2, "0");
  return {
    p_id: randomUUID(), p_first_name: `Load${i}`, p_last_name: RUN, p_dob: "2000-01-01",
    p_phone_enc: `\\x${randomBytes(24).toString("hex")}`, p_phone_bidx: `int-${RUN}-${i}`, p_phone_masked: `98xxxxxx${digits}`,
    p_email_enc: null, p_email_bidx: null, p_email_masked: null,
    p_state: "Kerala", p_city: "Kochi", p_programme_ids: [i % 2 === 0 ? ID.p1 : ID.p2], p_source: SOURCE, p_assign_now: false,
  };
}

// At most this many requests in flight: PostgREST queues the rest on its own connection pool, and the point is that they overlap.
async function inParallel<T>(n: number, width: number, run: (i: number) => Promise<T>): Promise<T[]> {
  const out: T[] = new Array<T>(n);
  let next = 0;
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (next < n) {
        const i = next++;
        out[i] = await run(i);
      }
    }),
  );
  return out;
}

async function allRows(): Promise<Row[]> {
  const rows: Row[] = [];
  for (let offset = 0; ; offset += 200) {
    const page = await rpc<Row[]>(director, "search_leads", { p_filters: { source: SOURCE }, p_limit: 200, p_offset: offset, p_sort: "recent", p_total: false });
    expect(page.status).toBe(200);
    rows.push(...page.json);
    if (page.json.length < 200) return rows;
  }
}

describe("assignment under load", () => {
  it("assigns 1,000 parallel enquiries within one job cycle and leaves none unassigned", async () => {
    // Timing, for the log only (nothing below changes what is called or asserted): the time of each phase, and for the creates the
    // spread of one request's time and what any failed one answered, so a slow or failing run shows where the time went.
    const started = Date.now();
    const lap = (() => { let t = performance.now(); return (label: string): void => { const now = performance.now(); console.log(`[timing] ${label}: ${Math.round(now - t)} ms`); t = now; }; })();
    const each: number[] = [];
    // 25, not 100: every create_lead waits on the one audit-chain lock, so 100 in flight overran PostgREST's pool wait (PGRST003) on slow runners.
    const made = await inParallel(COUNT, 25, async (i) => {
      const t0 = performance.now();
      const r = await rpc<Created>(director, "create_lead", enquiry(i));
      each.push(performance.now() - t0);
      return r;
    });
    lap(`${COUNT} create_lead calls, 25 in flight`);
    const sorted = [...each].sort((a, b) => a - b);
    const at = (q: number): number => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0);
    const answers = new Map<string, number>();
    for (const r of made) {
      const code = r.status === 200 ? (r.json.created ? "created" : `refused ${String(r.json.code)}`) : `status ${r.status} ${String((r.json as { code?: string } | null)?.code ?? "")}`.trim();
      answers.set(code, (answers.get(code) ?? 0) + 1);
    }
    console.log(`[timing] one create_lead request: median ${at(0.5)} ms, 90th ${at(0.9)} ms, 99th ${at(0.99)} ms, slowest ${at(1)} ms, about ${Math.round((COUNT / (Date.now() - started)) * 1000)} a second; answers ${JSON.stringify([...answers])}`);
    expect(made.filter((r) => r.status !== 200 || !r.json.created).map((r) => `${r.status} ${JSON.stringify(r.json)}`.slice(0, 120))).toEqual([]);
    const ids = made.map((r) => r.json.id as string);
    expect(new Set(ids).size).toBe(COUNT);

    // They wait: nobody owns them yet.
    const before = await rpc<{ in_view: number; unassigned: number }>(director, "lead_counts", { p_filters: { source: SOURCE } });
    lap("lead_counts before");
    expect(before.json).toMatchObject({ in_view: COUNT, unassigned: COUNT });

    // One job cycle.
    const ran = await rpc<number>(service, "svc_run_assignment", { p_limit: 5000, p_lead_ids: ids });
    lap("svc_run_assignment, one cycle");
    expect(ran.status).toBe(200);
    expect(ran.json).toBe(COUNT);

    const after = await rpc<{ in_view: number; unassigned: number }>(director, "lead_counts", { p_filters: { source: SOURCE } });
    lap("lead_counts after");
    expect(after.json).toMatchObject({ in_view: COUNT, unassigned: 0 });

    // Round robin by team and programme: programme 1 went to team A, programme 2 to team B, and inside a team nobody holds more than
    // one lead more than anybody else.
    const rows = await allRows();
    lap("search_leads, every page");
    expect(rows).toHaveLength(COUNT);
    expect(rows.filter((r) => r.owner_id === null)).toEqual([]);
    for (const r of rows) expect(r.team_id, `team of ${r.id}`).toBe(r.programme_ids[0] === ID.p1 ? ID.teamA : ID.teamB);
    for (const team of [ID.teamA, ID.teamB]) {
      const per = new Map<string, number>();
      for (const r of rows.filter((x) => x.team_id === team)) per.set(r.owner_id as string, (per.get(r.owner_id as string) ?? 0) + 1);
      const counts = [...per.values()];
      expect(counts.reduce((a, b) => a + b, 0)).toBe(COUNT / 2);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    }

    // A second cycle finds nothing, and moves nobody.
    const again = await rpc<number>(service, "svc_run_assignment", { p_limit: 5000, p_lead_ids: ids });
    lap("svc_run_assignment, second cycle");
    expect(again.json).toBe(0);
    console.log(`assignment load: ${COUNT} created in parallel and assigned in ${Date.now() - started} ms`);
  });

  it("refuses the job to anyone but the service role", async () => {
    expect([401, 403]).toContain((await rpc(director, "svc_run_assignment", {})).status);
  });
});
