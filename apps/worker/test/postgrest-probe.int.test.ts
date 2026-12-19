import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { ID, loadModel, namedIds, principals, probeMismatches, type Observation, type Principal } from "@newage/core/rbac";

// The PostgREST probe (blueprint 4.5 item 9): every principal calls the real PostgREST with its own
// JWT, and gets exactly what the generated matrix allows. Only schema `api` is exposed.
// It needs a running local stack: the postgrest-probe CI job starts one and exports these three.
const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Run \`supabase start\` and export its status (see the postgrest-probe job in .github/workflows/ci.yml).`);
  return v;
};
const apiUrl = need("PROBE_API_URL").replace(/\/$/, "");
const anonKey = need("PROBE_ANON_KEY");
const jwtSecret = need("PROBE_JWT_SECRET");

const model = loadModel(readFileSync(new URL("../../../rbac.yaml", import.meta.url), "utf8"));
const labels = new Map(namedIds());

const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString("base64url");
// HS256, as the local stack signs. Minted here from the stack's own secret; no token is committed.
function mint(claims: Record<string, unknown>): string {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64(claims);
  return `${head}.${body}.${createHmac("sha256", jwtSecret).update(`${head}.${body}`).digest("base64url")}`;
}
function tokenFor(p: Principal): string {
  if (p.sub === null) return anonKey;
  const now = Math.floor(Date.now() / 1000);
  // Account holders sign in by OTP, which is aal1; staff carry whatever level the case sets.
  return mint({ aud: "authenticated", role: "authenticated", sub: p.sub, aal: p.aal ?? "aal1", iat: now, exp: now + 300 });
}

// Timing, for the log only: how long each kind of request took, so a slow run shows where the time went. Nothing here changes what is called or checked.
const timing = new Map<string, { n: number; ms: number; max: number; slow: number }>();
const started = performance.now();

async function call(token: string, path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<{ status: number; json: unknown }> {
  const t0 = performance.now();
  const res = await fetch(`${apiUrl}/rest/v1/${path}`, {
    method: init.method ?? "GET",
    headers: { apikey: anonKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  const text = await res.text();
  const ms = performance.now() - t0;
  const t = timing.get(path) ?? { n: 0, ms: 0, max: 0, slow: 0 };
  timing.set(path, { n: t.n + 1, ms: t.ms + ms, max: Math.max(t.max, ms), slow: t.slow + (res.status >= 500 ? 1 : 0) });
  return { status: res.status, json: text ? (JSON.parse(text) as unknown) : null };
}

afterAll(() => {
  const rows = [...timing].sort((a, b) => b[1].ms - a[1].ms).map(([path, t]) => `${path}: ${t.n} calls, ${Math.round(t.ms)} ms in all, ${Math.round(t.ms / t.n)} ms each, slowest ${Math.round(t.max)} ms${t.slow ? `, ${t.slow} with status 5xx` : ""}`);
  console.log(`[timing] postgrest probe: ${Math.round(performance.now() - started)} ms from load to the last test; ${[...timing.values()].reduce((a, t) => a + t.n, 0)} requests\n[timing] ${rows.join("\n[timing] ")}`);
});
const denied = (status: number) => status === 401 || status === 403;
const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

async function observe(p: Principal): Promise<Observation> {
  const token = tokenFor(p);
  const who = await call(token, "rpc/whoami", { method: "POST", body: {} });
  const list = await call(token, "rpc/list_leads", { method: "POST", body: { p_limit: 500 } });
  const ids = Array.isArray(list.json) ? (list.json as { id: string }[]).map((r) => labels.get(r.id) ?? r.id).sort(byCode) : [];
  return {
    principal: p.label,
    whoami: denied(who.status) ? "denied" : who.status === 200 ? String((who.json as { kind?: string }).kind) : `status ${who.status}`,
    listLeads: denied(list.status) ? "denied" : list.status === 200 ? ids.join(",") : `status ${list.status}`,
  };
}

describe("postgrest probe", () => {
  it("gives every principal exactly what the matrix allows", async () => {
    const observed = await Promise.all(principals().map(observe));
    expect(observed.length).toBeGreaterThan(20);
    expect(probeMismatches(model, observed)).toEqual([]);
  });

  it("demo: a counsellor cannot see the other team's lead, a team leader sees their whole team", async () => {
    const cns = principals().find((p) => p.label === "CNS_A aal2") as Principal;
    const tl = principals().find((p) => p.label === "TL_A aal2") as Principal;
    const a = await observe(cns);
    const b = await observe(tl);
    expect(a.listLeads).toBe("L1,L4");
    expect(a.listLeads.split(",")).not.toContain("L3");
    expect(b.listLeads).toBe("L1,L2,L4,L6");
  });

  it("reports the caller's own identity", async () => {
    const dir = principals().find((p) => p.label === "DIR aal2") as Principal;
    const who = await call(tokenFor(dir), "rpc/whoami", { method: "POST", body: {} });
    expect(who.status).toBe(200);
    expect(who.json).toMatchObject({ kind: "staff", id: ID.staff.DIR, aal: "aal2", roles: ["DIR"] });
  });

  it("exposes only the api schema: no table is reachable by path, and no other schema by profile", async () => {
    const token = tokenFor(principals().find((p) => p.label === "DIR aal2") as Principal);
    const direct = await call(token, "leads");
    expect(direct.status).toBe(404);
    for (const schema of ["app", "public", "auth"]) {
      const r = await call(token, "leads", { headers: { "Accept-Profile": schema } });
      expect(r.status, `schema ${schema}`).toBe(406);
      expect(r.json, `schema ${schema}`).toMatchObject({ code: "PGRST106" });
    }
  });

  it("refuses a request with a token signed by another secret", async () => {
    const now = Math.floor(Date.now() / 1000);
    const head = b64({ alg: "HS256", typ: "JWT" });
    const body = b64({ aud: "authenticated", role: "authenticated", sub: ID.staff.DIR, aal: "aal2", iat: now, exp: now + 300 });
    const forged = `${head}.${body}.${createHmac("sha256", "not-the-stack-secret").update(`${head}.${body}`).digest("base64url")}`;
    const r = await call(forged, "rpc/list_leads", { method: "POST", body: {} });
    expect(denied(r.status)).toBe(true);
  });
});
