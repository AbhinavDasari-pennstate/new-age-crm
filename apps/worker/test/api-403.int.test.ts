import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { postgrestDeniedSink, withAccessDeniedAudit } from "@newage/core/audit";
import { ID } from "@newage/core/rbac";

// Access events at the real HTTP layer (blueprint 4.5 item 10, roadmap R1-M4 acceptance): a refused reveal, a 403 and a 401
// each write one access_denied row; a P3 single-record read and an export each write one privileged_read row.
// It runs in the postgrest-probe CI job, against the local stack with the probe fixture loaded, like postgrest-probe.int.test.ts.
// The log is read back through api.list_audit as the director, which is itself the access path the product will use.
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
function mint(sub: string, aal: "aal1" | "aal2"): string {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const now = Math.floor(Date.now() / 1000);
  const body = b64({ aud: "authenticated", role: "authenticated", sub, aal, iat: now, exp: now + 300 });
  return `${head}.${body}.${createHmac("sha256", jwtSecret).update(`${head}.${body}`).digest("base64url")}`;
}

type AuditRow = { id: number; actor_id: string | null; actor_label: string | null; ip: string | null; action: string; table_name: string | null; row_id: string | null; detail: Record<string, unknown> };
async function rpc(token: string, fn: string, body: unknown): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${rest}/rpc/${fn}`, { method: "POST", headers: { apikey: anonKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, json: text ? (JSON.parse(text) as unknown) : null };
}
const director = mint(ID.staff.DIR, "aal2");
async function auditRows(action: string): Promise<AuditRow[]> {
  const r = await rpc(director, "list_audit", { p_limit: 500, p_action: action });
  if (r.status !== 200) throw new Error(`list_audit answered ${r.status}`);
  return r.json as AuditRow[];
}
const count = (rows: AuditRow[], pred: (r: AuditRow) => boolean) => rows.filter(pred).length;

// The layer in front of PostgREST, as the product will run it: forwards the request, and reports every 401 and 403 it answers.
const forward = withAccessDeniedAudit(
  async (req) => {
    const url = new URL(req.url);
    return fetch(`${rest}${url.pathname.replace(/^\/api\/v1/, "")}`, { method: req.method, headers: { apikey: anonKey, authorization: req.headers.get("authorization") ?? `Bearer ${anonKey}`, "content-type": "application/json" }, body: req.method === "GET" ? undefined : await req.text() });
  },
  postgrestDeniedSink({ baseUrl: rest, anonKey }),
  { onError: (e) => { throw e; } },
);
const viaLayer = (path: string, token: string | null, body: unknown = {}) =>
  forward(new Request(`https://app.example.test/api/v1${path}`, { method: "POST", headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "x-forwarded-for": "10.9.9.9, 203.0.113.50", "x-request-id": "int-test" }, body: JSON.stringify(body) }));

const CNS = ID.staff.CNS_A;
// The route is stored as routePattern() makes it, which keeps the layer's prefix: /api/v1/rpc/..., not /rpc/....
const LAYER = "/api/v1";
const httpDenied = (route: string, actor: (r: AuditRow) => boolean) => (r: AuditRow) => r.detail.kind === "http" && r.detail.route === route && actor(r);

describe("access events through PostgREST", () => {
  it("writes one access_denied row for a 403 the layer answers", async () => {
    const before = count(await auditRows("access_denied"), httpDenied(`${LAYER}/rpc/audit_ship_batch`, (r) => r.actor_id === CNS));
    const res = await viaLayer("/rpc/audit_ship_batch", mint(CNS, "aal2"));
    expect(res.status).toBe(403);
    const rows = await auditRows("access_denied");
    expect(count(rows, httpDenied(`${LAYER}/rpc/audit_ship_batch`, (r) => r.actor_id === CNS))).toBe(before + 1);
    const mine = rows.find(httpDenied(`${LAYER}/rpc/audit_ship_batch`, (r) => r.actor_id === CNS));
    expect(mine?.detail).toMatchObject({ kind: "http", code: "403", route: `${LAYER}/rpc/audit_ship_batch`, method: "POST" });
    // The caller wrote "10.9.9.9" to the left of the entry our proxy added; only the proxy's entry is passed on.
    expect(mine?.ip ?? "").not.toContain("10.9.9.9");
    expect(mine?.ip ?? "").toContain("203.0.113.50");
  });

  it("writes one access_denied row for a 401 with no token, as the anonymous role", async () => {
    const before = count(await auditRows("access_denied"), httpDenied(`${LAYER}/rpc/list_audit`, (r) => r.actor_label === "anonymous"));
    const res = await viaLayer("/rpc/list_audit", null);
    expect(res.status).toBe(401);
    expect(count(await auditRows("access_denied"), httpDenied(`${LAYER}/rpc/list_audit`, (r) => r.actor_label === "anonymous"))).toBe(before + 1);
  });

  it("writes nothing for a request that is allowed", async () => {
    const before = (await auditRows("access_denied")).length;
    const res = await viaLayer("/rpc/whoami", mint(CNS, "aal2"));
    expect(res.status).toBe(200);
    expect((await auditRows("access_denied")).length).toBe(before);
  });

  it("writes one access_denied row for a refused reveal, and returns no ciphertext", async () => {
    const mineReveal = (r: AuditRow) => r.actor_id === CNS && r.detail.kind === "reveal" && r.detail.code === "not_permitted";
    const before = count(await auditRows("access_denied"), mineReveal);
    const r = await rpc(mint(CNS, "aal2"), "reveal", { p_field: "phone", p_subject_id: ID.lead.L1, p_reason: "counsellor asks for the number" });
    expect(r.status).toBe(200);
    expect(r.json).toEqual([{ granted: false, code: "not_permitted", ciphertext: null }]);
    expect(count(await auditRows("access_denied"), mineReveal)).toBe(before + 1);
  });

  it("writes one reveal row for a granted reveal, and returns the ciphertext only", async () => {
    const mine = (r: AuditRow) => r.actor_id === ID.staff.DIR && r.row_id === ID.lead.L1;
    const before = count(await auditRows("reveal"), mine);
    const r = await rpc(director, "reveal", { p_field: "phone", p_subject_id: ID.lead.L1, p_reason: "parent called back, confirming number" });
    expect(r.status).toBe(200);
    const row = (r.json as { granted: boolean; code: string; ciphertext: string }[])[0];
    expect(row?.granted).toBe(true);
    expect(row?.ciphertext).toMatch(/^\\x[0-9a-f]+$/);
    expect(count(await auditRows("reveal"), mine)).toBe(before + 1);
  });

  it("writes one privileged_read row for a single-record P3 read", async () => {
    const mine = (r: AuditRow) => r.actor_id === ID.staff.DIR && r.table_name === "lead_sensitive" && r.row_id === ID.lead.L1;
    const before = count(await auditRows("privileged_read"), mine);
    const r = await rpc(director, "get_lead_sensitive", { p_lead_id: ID.lead.L1 });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ granted: true, code: "ok" });
    expect(count(await auditRows("privileged_read"), mine)).toBe(before + 1);
  });

  it("writes one privileged_read row for an export", async () => {
    const mine = (r: AuditRow) => r.actor_id === ID.staff.DIR && r.detail.kind === "export";
    const before = count(await auditRows("privileged_read"), mine);
    const r = await rpc(director, "export_leads_masked", { p_limit: 100 });
    expect(r.status).toBe(200);
    const body = r.json as { granted: boolean; rows: { phone_masked: string | null }[] };
    expect(body.granted).toBe(true);
    expect(body.rows.length).toBeGreaterThan(0);
    const rows = await auditRows("privileged_read");
    expect(count(rows, mine)).toBe(before + 1);
    expect(rows.find(mine)?.detail.rows).toBe(body.rows.length);
  });

  it("does not let a caller read the log without a second factor", async () => {
    const r = await rpc(mint(ID.staff.DIR, "aal1"), "list_audit", { p_limit: 5 });
    expect(r.status).toBe(200);
    expect(r.json).toEqual([]);
  });
});
