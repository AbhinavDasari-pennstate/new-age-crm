import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { BlindIndexer, createKeyProvider, Envelope } from "@newage/core/crypto";
import { EnvelopeContactProtector } from "@newage/core/enquiry";
import { ID } from "@newage/core/rbac";

// What the three privacy integration tests share: the stack's address and keys, tokens for the fixture's people, one function that
// creates a real adult enquiry the way the web server does (a real auth user, real encryption, api.svc_adult_enquiry), and the audit
// log read back through api.list_audit as the director. Needs the local stack and the probe fixture, like the PostgREST probe.
export const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Run \`supabase start\` and export its status (see the postgrest-probe job in .github/workflows/ci.yml).`);
  return v;
};
export const apiUrl = need("PROBE_API_URL").replace(/\/$/, "");
export const anonKey = need("PROBE_ANON_KEY");
const jwtSecret = need("PROBE_JWT_SECRET");
const rest = `${apiUrl}/rest/v1`;

const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString("base64url");
export function mint(claims: Record<string, unknown>): string {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const now = Math.floor(Date.now() / 1000);
  const body = b64({ aud: "authenticated", iat: now, exp: now + 1700, ...claims });
  return `${head}.${body}.${createHmac("sha256", jwtSecret).update(`${head}.${body}`).digest("base64url")}`;
}
export const staffToken = (sub: string, aal: "aal1" | "aal2" = "aal2"): string => mint({ role: "authenticated", sub, aal });
export const holderToken = (sub: string): string => mint({ role: "authenticated", sub, aal: "aal1" });
export const serviceKey = mint({ role: "service_role" });
export const DPO = ID.staff.DPO;
export const DIR = ID.staff.DIR;

export async function rpc<T = unknown>(token: string, fn: string, body: unknown = {}): Promise<{ status: number; json: T }> {
  const res = await fetch(`${rest}/rpc/${fn}`, { method: "POST", headers: { apikey: anonKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : null) as T };
}
export const svc = <T = unknown>(fn: string, body: unknown = {}) => rpc<T>(serviceKey, fn, body);

export type AuditRow = { id: number; actor_id: string | null; actor_label: string | null; action: string; table_name: string | null; row_id: string | null; fields: string[] | null; detail: Record<string, unknown> };
/** The newest audit rows of one action, read as the director through api.list_audit. */
export async function auditRows(action: string, limit = 500): Promise<AuditRow[]> {
  const r = await rpc<AuditRow[]>(staffToken(DIR), "list_audit", { p_limit: limit, p_action: action });
  if (r.status !== 200) throw new Error(`list_audit answered ${r.status}`);
  return r.json;
}

// The keys a college's contacts are protected under, local to this test run: nothing derived from a real secret, nothing committed.
const provider = createKeyProvider({ env: "test", localRoot: randomBytes(32) });
export const COLLEGE = "int-privacy";
let cached: Promise<{ env: Envelope; protector: EnvelopeContactProtector }> | null = null;
export function crypto(): Promise<{ env: Envelope; protector: EnvelopeContactProtector }> {
  cached ??= (async () => {
    const wrapped = (await provider.generateDataKey({ college: COLLEGE, purpose: "blind-index" })).wrapped;
    const bidx = await BlindIndexer.fromWrapped(provider, COLLEGE, wrapped);
    const env = new Envelope(provider, COLLEGE);
    return { env, protector: new EnvelopeContactProtector(env, bidx) };
  })();
  return cached;
}

// The sign-in service's admin interface: a real user to hang the profile on.
export async function newUser(email: string): Promise<string> {
  const res = await fetch(`${apiUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: anonKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email, email_confirm: true }),
  });
  if (!res.ok) throw new Error(`could not create a test user: ${res.status}`);
  return ((await res.json()) as { id: string }).id;
}

/** A random phone that normalises, so the blind index of one test never meets another's. */
export const randomPhone = (): string => `+91${["6", "7", "8", "9"][Math.floor(Math.random() * 4)]}${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

export type Enquiry = { leadId: string; enquiryRef: string; userId: string; phone: string };
/** One adult enquiry, written the way the app writes it: the contact encrypted under the lead's own id, a blind index, a mask, consents. */
export async function createEnquiry(o: { firstName: string; purposes?: string[]; phone?: string }): Promise<Enquiry> {
  const { protector } = await crypto();
  const phone = o.phone ?? randomPhone();
  const leadId = randomUUID();
  const userId = await newUser(`int-${randomBytes(6).toString("hex")}@privacy.invalid`);
  const c = await protector.protect(leadId, { phone });
  const r = await svc<{ status?: string; enquiry_ref?: string; lead_id?: string }>("svc_adult_enquiry", {
    p_user_id: userId, p_lead_id: leadId, p_first_name: o.firstName, p_last_name: null, p_state: "Kerala", p_programme_ids: [], p_dob_declared: "1999-04-02",
    p_source: "web_enquiry", p_notice_id: ID.notice.n1, p_purposes: o.purposes ?? ["counselling_contact", "marketing_email"],
    p_phone_bidx: c.phone_bidx, p_phone_masked: c.phone_masked, p_phone_enc: c.phone_enc, p_email_bidx: null, p_email_masked: null, p_email_enc: null,
  });
  if (r.json?.status !== "created" || !r.json.enquiry_ref || !r.json.lead_id) throw new Error(`the enquiry was not created: ${JSON.stringify(r.json)}`);
  return { leadId: r.json.lead_id, enquiryRef: r.json.enquiry_ref, userId, phone };
}
