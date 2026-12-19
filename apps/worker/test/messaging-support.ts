import { BlindIndexer, Envelope, LocalKeyProvider, protectContact } from "@newage/core/crypto";
import { toPgBytea } from "@newage/core/leads";
import { PostgrestMessagingApi, type MessagingApi } from "@newage/core/messaging";
import { ID } from "@newage/core/rbac";
import { createHmac, randomBytes, randomUUID } from "node:crypto";

// What the three messaging integration tests share. They talk to the real PostgREST of the local stack (the postgrest-probe job's
// environment), with tokens signed by the stack's own secret, and keep their own keys: made fresh for each run, never written down.
const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Run \`supabase start\` and export its status (see the postgrest-probe job in .github/workflows/ci.yml).`);
  return v;
};
export const apiUrl = need("PROBE_API_URL").replace(/\/$/, "");
export const anonKey = need("PROBE_ANON_KEY");
const jwtSecret = need("PROBE_JWT_SECRET");

const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString("base64url");
export function mint(claims: Record<string, unknown>): string {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64(claims);
  return `${head}.${body}.${createHmac("sha256", jwtSecret).update(`${head}.${body}`).digest("base64url")}`;
}
const now = Math.floor(Date.now() / 1000);
const staff = (sub: string): string => mint({ aud: "authenticated", role: "authenticated", sub, aal: "aal2", iat: now, exp: now + 1700 });
export const tokens = {
  director: staff(ID.staff.DIR), admin: staff(ID.staff.ADM), counsellor: staff(ID.staff.CNS_A), teamLeader: staff(ID.staff.TL_A),
  applicant: mint({ aud: "authenticated", role: "authenticated", sub: ID.holder.APL, aal: "aal1", iat: now, exp: now + 1700 }),
  service: mint({ aud: "authenticated", role: "service_role", iat: now, exp: now + 1700 }),
};

export async function rpc<T>(token: string, fn: string, body: unknown): Promise<{ status: number; json: T }> {
  const res = await fetch(`${apiUrl}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: anonKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : null) as T };
}

/** The worker's database client, as the service role. The gateway wants the stack's key in `apikey`; the token is the service role's. */
export const serviceApi = (): MessagingApi =>
  new PostgrestMessagingApi({ baseUrl: apiUrl, serviceKey: tokens.service, fetch: (url, init) => fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), apikey: anonKey } }) });

/** Keys for this run only. */
export async function runKeys(college = "int-college"): Promise<{ env: Envelope; bidx: BlindIndexer }> {
  const provider = new LocalKeyProvider(randomBytes(32));
  const wrapped = (await provider.generateDataKey({ college, purpose: "blind-index" })).wrapped;
  return { env: new Envelope(provider, college), bidx: await BlindIndexer.fromWrapped(provider, college, wrapped) };
}

/** A number no other run has used. */
export const freshNumber = (): string => `+91${["6", "7", "8", "9"][randomBytes(1)[0]! % 4]}${String(randomBytes(4).readUInt32BE() % 1_000_000_000).padStart(9, "0")}`;

/** One adult profile holding this number, made by the director through api.create_lead with the contact protected the way the app does. */
export async function createLead(keys: { env: Envelope; bidx: BlindIndexer }, phone: string, source: string): Promise<string> {
  const id = randomUUID();
  const p = await protectContact(keys.env, keys.bidx, id, { phone });
  const r = await rpc<{ created: boolean; id?: string; code?: string }>(tokens.director, "create_lead", {
    p_id: id, p_first_name: "Int", p_last_name: "Messaging", p_dob: "2000-01-01", p_phone_enc: toPgBytea(p.leadContact.phone_enc), p_phone_bidx: p.leads.phone_bidx, p_phone_masked: p.leads.phone_masked,
    p_email_enc: null, p_email_bidx: null, p_email_masked: null, p_state: "Kerala", p_city: "Kochi", p_programme_ids: [ID.p1], p_source: source, p_assign_now: false,
  });
  if (r.status !== 200 || !r.json.created) throw new Error(`create_lead answered ${r.status} ${JSON.stringify(r.json)}`);
  return id;
}

type TemplateRow = { id: string; system_use: string | null; active: boolean; channel: string; language: string };
/** The active template of this system use for WhatsApp in English: the college's own if it has one, else one the administrator enters now. */
export async function ensureSystemTemplate(use: "unknown_sender_reply" | "otp_fallback"): Promise<string> {
  const have = await rpc<TemplateRow[]>(tokens.admin, "list_templates", {});
  const found = have.json.find((t) => t.system_use === use && t.active && t.channel === "whatsapp" && t.language === "en");
  if (found) return found.id;
  const otp = use === "otp_fallback";
  const code = `int_${use}_${randomBytes(3).toString("hex")}`;
  const r = await rpc<{ saved: boolean; id?: string; code?: string }>(tokens.admin, "save_template", {
    p_id: null,
    p_fields: {
      code, name: `Int ${use}`, channel: "whatsapp", language: "en", category: otp ? "authentication" : "utility", body: otp ? "{{1}} is your code" : "Thanks for writing. Send your enquiry at the college website.",
      wa_template_name: code, wa_approval_status: "approved", system_use: use, active: true,
    },
  });
  if (!r.json.saved || !r.json.id) throw new Error(`save_template answered ${r.status} ${JSON.stringify(r.json)}`);
  return r.json.id;
}

/**
 * The probe's fixture has rows of its own that the messaging job would pick up: an inbound event with no readable text (EV1) and a queued send
 * addressed to a number its profile no longer holds (MS1, cancelled as `contact_changed` by the first cancel step). They are not these tests'
 * business, so each test puts them aside first and its counts are then its own: the event is marked processed, the send is cancelled.
 */
export async function settleFixture(api: MessagingApi): Promise<void> {
  await api.finishEvent(ID.event.e1, "fixture");
  await api.cancelBlockedSends();
}

/** What the job's steps failed with, for the CI log: the step and the error's class and code, never its message. */
export const onCycleError = (step: string, err: unknown): void => {
  const e = err as { name?: string; code?: string; status?: number };
  console.error(`[cycle] step ${step} failed: ${e.name ?? "Error"} code=${e.code ?? "none"} status=${e.status ?? "none"}`);
};

/**
 * A person who enquired the way the web does: a sign-in account on the stack's own auth, one profile holding a phone, and the consent to be contacted
 * (api.svc_adult_enquiry, with the contact protected the way the app does). The account's token is minted as the others are, so the person can
 * withdraw. The notice is the fixture's, which lists counselling_contact.
 */
export async function enquire(keys: { env: Envelope; bidx: BlindIndexer }, phone: string = freshNumber()): Promise<{ leadId: string; phone: string; token: string }> {
  const signUp = await fetch(`${apiUrl}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email: `int-${randomBytes(6).toString("hex")}@example.com`, password: randomBytes(12).toString("hex") }),
  });
  const account = (await signUp.json()) as { user?: { id?: string }; id?: string };
  const userId = account.user?.id ?? account.id;
  if (!signUp.ok || !userId) throw new Error(`the stack's sign-up answered ${signUp.status}`);
  const leadId = randomUUID();
  const p = await protectContact(keys.env, keys.bidx, leadId, { phone });
  const r = await rpc<{ status?: string }>(tokens.service, "svc_adult_enquiry", {
    p_user_id: userId, p_lead_id: leadId, p_first_name: "Int", p_last_name: "Enquirer", p_state: "Kerala", p_programme_ids: [], p_dob_declared: "2000-01-01", p_source: "web_enquiry",
    p_notice_id: ID.notice.n1, p_purposes: ["counselling_contact"], p_phone_bidx: p.leads.phone_bidx, p_phone_masked: p.leads.phone_masked, p_phone_enc: toPgBytea(p.leadContact.phone_enc),
    p_email_bidx: null, p_email_masked: null, p_email_enc: null,
  });
  if (r.status !== 200 || r.json?.status !== "created") throw new Error(`svc_adult_enquiry answered ${r.status} ${JSON.stringify(r.json)}`);
  return { leadId, phone, token: mint({ aud: "authenticated", role: "authenticated", sub: userId, aal: "aal1", iat: now, exp: now + 1700 }) };
}
