// A stand-in for everything outside this repo that sign-in talks to: Supabase Auth (GoTrue), the college's
// Google or Microsoft account, PostgREST (api.*), Cloudflare Turnstile and the SMS gateway. It runs on this
// machine for the end-to-end tests only. It mimics the contracts the SQL tests prove; it proves nothing about
// the real services. The OTP limits are the same code the unit tests use (InMemoryOtpGate).
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { hashIdentifier, signWebhook } from "@newage/core/auth";
import { InMemoryOtpGate } from "@newage/core/auth-fakes";
import { CORS, parseEnvelope, readBody, type StoredEnvelope } from "@newage/core/observability-fakes";
import { defaultNotices, isAdultOn, isoToday, type NoticeBody } from "@newage/core/enquiry";
import { ANON_KEY, APP, FAKE_PORT, HOOK_SECRET, SERVICE_KEY, TOTP_CODE, TURNSTILE_OK, appEnv } from "./env";
import { accountParentRpc, handedOverEnquiry, takenOver, ownedProfiles, parentState, publicParentRpc, resetParent, serviceParentRpc, setPath, staffParentRpc, turnEighteen } from "./fake-parent";
import { templateRpc } from "./fake-templates";
import { campaignRpc, campaignState, resetCampaigns, seedCampaigns } from "./fake-campaigns";
import { communicationsRpc } from "./fake-communications";
import { arrive, deliverPending, inboxRpc, type FakeConversation } from "./fake-inbox";
import { freshLeads, leadRpc, withdrawnAtOf, type Lead, type LeadsState, type Tpl } from "./fake-leads";
import { applicantRpc, formsRpc, freshApply, seedApply, seedStaffApplications, staffApplicationsRpc, type ApplyState, type FakeMessage, type FormsState, type LinkedFacts } from "./fake-applications";
import { complianceRpc, freshCompliance, type ComplianceState } from "./fake-compliance";
import { freshPrivacy, privacyRpc, privacyService, type PrivacyState } from "./fake-privacy";
import { mydayRpc, seedMyDay, seedMyDayDrafts } from "./fake-myday";
import { emptyOverview, overviewRpc, seedOverview } from "./fake-overview";
import { meritRpc, meritService, meritState, resetMerit, seedMerit, type MeritSeed } from "./fake-merit";
import { digilockerGateway, documentSettingsRpc, documentsRpc, documentsService, documentsState, resetDocuments, seedDocuments, type DocumentSeed } from "./fake-documents";
import { freshPayments, paymentsRpc, paymentsService, type PaymentRow, type PaymentsEnv, type PaymentsState } from "./fake-payments";
import type { Gap, Night } from "../../lib/payments";
import { decideBehindTheirBack, resetScrutiny, scrutinyRpc, scrutinyState, seedScrutiny, type ScrutinySeed } from "./fake-scrutiny";

type Account = { id: string; email: string; staff: boolean; roles: string[] };
const ACCOUNTS: Record<string, Account> = {
  admin: { id: "00000000-0000-4000-8000-0000000000a1", email: "admin@college.test", staff: true, roles: ["ADM"] },
  counsellor: { id: "00000000-0000-4000-8000-0000000000a3", email: "ravi@college.test", staff: true, roles: ["CNS"] },
  leader: { id: "00000000-0000-4000-8000-0000000000a5", email: "tl@college.test", staff: true, roles: ["TL"] },
  stranger: { id: "00000000-0000-4000-8000-0000000000b2", email: "stranger@college.test", staff: false, roles: [] },
  // A team lead beside the counsellor above, for the identity check at 18: one records it, a different one approves.
  teamlead: { id: "00000000-0000-4000-8000-0000000000a6", email: "tara@college.test", staff: true, roles: ["TL"] },
  // One person who is both administrator and team lead: more places than a phone bar holds.
  dual: { id: "00000000-0000-4000-8000-0000000000a7", email: "dual@college.test", staff: true, roles: ["ADM", "TL"] },
  // R1-M12: the Data Protection Officer, who takes privacy requests, and the Director, who is the second person on an erasure.
  dpo: { id: "00000000-0000-4000-8000-0000000000a8", email: "dpo@college.test", staff: true, roles: ["DPO"] },
  director: { id: "00000000-0000-4000-8000-0000000000a9", email: "director@college.test", staff: true, roles: ["DIR"] },
  // R2-M2: the scrutiny officer, whose home is the list of applications.
  scrutiny: { id: "00000000-0000-4000-8000-0000000000aa", email: "scrutiny@college.test", staff: true, roles: ["SCR"] },
  // R2-M5: the merit officer, who may open an application whose documents are complete.
  merit: { id: "00000000-0000-4000-8000-0000000000ab", email: "merit@college.test", staff: true, roles: ["MOF"] },
  // R2-M8: the leadership viewer, who reads totals and nothing else.
  viewer: { id: "00000000-0000-4000-8000-0000000000ac", email: "viewer@college.test", staff: true, roles: ["LDR"] },
  // R2-M6: the accounts officer, whose only page is Payments.
  accounts: { id: "00000000-0000-4000-8000-0000000000af", email: "accounts@college.test", staff: true, roles: ["ACC"] },
  // R3-M3: marketing. They read leads with contact masked, add, import and export them, and nothing else about a person.
  marketing: { id: "00000000-0000-4000-8000-0000000000ad", email: "marketing@college.test", staff: true, roles: ["MKM"] },
  executive: { id: "00000000-0000-4000-8000-0000000000ae", email: "executive@college.test", staff: true, roles: ["MKE"] },
};
const PEOPLE = [
  { id: ACCOUNTS.admin!.id, name: "Asha Admin", work_email: ACCOUNTS.admin!.email, status: "active", roles: [{ membership_id: "00000000-0000-4000-8000-0000000000c1", role: "ADM", team_id: null, valid_to: null }], mfa_enrolled: false, deleted_at: null },
  { id: "00000000-0000-4000-8000-0000000000a3", name: "Ravi Counsellor", work_email: "ravi@college.test", status: "active", roles: [{ membership_id: "00000000-0000-4000-8000-0000000000c3", role: "CNS", team_id: null, valid_to: null }], mfa_enrolled: false, deleted_at: null },
];


const P1 = "33333333-3333-4333-8333-000000000001";
const P2 = "33333333-3333-4333-8333-000000000002";
function seedCatalogue(): Pick<State, "programmes" | "intakes" | "notices"> {
  const body = defaultNotices({ en: "New Age", hi: "न्यू एज" });
  return {
    programmes: [
      {
        id: P1, slug: "bsc-physics", name: "BSc Physics", name_hi: "बीएससी भौतिकी", level: "UG", duration_months: 36,
        summary: { en: "A three year degree in physics with laboratory work in every term.", hi: "तीन वर्ष की भौतिकी की डिग्री, हर सत्र में प्रयोगशाला कार्य के साथ।" },
        fees: [{ label: { en: "Tuition", hi: "ट्यूशन" }, amount_inr: 45000, per: "year" }, { label: { en: "Examination", hi: "परीक्षा" }, amount_inr: 2500, per: "semester" }],
        scholarships: [{ name: { en: "Merit scholarship", hi: "मेरिट छात्रवृत्ति" }, detail: { en: "Half the tuition for the top ten ranks.", hi: "शीर्ष दस रैंक के लिए आधी ट्यूशन फ़ीस।" } }],
        documents: [{ type: "class_12", for: "all" }, { type: "photo", for: "all" }, { type: "income_certificate", for: "if_applies" }, { type: "passport", for: "nri_foreign" }],
        eligibility_rule: { qualification: { en: "Class 12 with science", hi: "विज्ञान के साथ कक्षा 12" }, min_percent: 60, subjects: [{ name: { en: "Physics", hi: "भौतिकी" }, min_percent: 55 }] },
        entrance_basis: "Class 12 marks", entrance_basis_hi: "कक्षा 12 के अंक", prospectus_file: "bsc-physics.pdf", listed: true,
      },
      {
        id: P2, slug: "ma-english", name: "MA English", name_hi: "एमए अंग्रेज़ी", level: "PG", duration_months: 24,
        summary: { en: "Two years of literature and writing.", hi: "दो वर्ष साहित्य और लेखन के।" },
        fees: [], scholarships: [], documents: [], eligibility_rule: {}, entrance_basis: null, entrance_basis_hi: null, prospectus_file: null, listed: true,
      },
    ],
    intakes: [{ id: "44444444-4444-4444-8444-000000000001", academic_year: "2027-28", opens_on: "2027-01-10", closes_on: "2027-06-30" }],
    notices: [
      { id: "11111111-1111-4111-8111-0000000000e1", version: 1, language: "en", body: body.en },
      { id: "11111111-1111-4111-8111-0000000000a1", version: 1, language: "hi", body: body.hi },
    ],
  };
}

const publicProgramme = (p: Programme) => ({
  id: p.id, slug: p.slug, name: { en: p.name, hi: p.name_hi }, level: p.level, duration_months: p.duration_months, summary: p.summary, fees: p.fees,
  scholarships: p.scholarships, documents: p.documents, eligibility: p.eligibility_rule, entrance_basis: p.entrance_basis, entrance_basis_hi: p.entrance_basis_hi, prospectus_file: p.prospectus_file,
});

// The rules of app.svc_adult_enquiry_impl that the pages depend on (the SQL tests prove the real ones).
function adultEnquiry(a: Record<string, unknown>): Record<string, unknown> {
  st.enquiryCalls.push(a);
  const purposes = (a.p_purposes as string[]) ?? [];
  const notice = st.notices.find((n) => n.id === a.p_notice_id);
  const current = notice && st.notices.filter((n) => n.language === notice.language).every((n) => n.version <= notice.version);
  if (!isAdultOn(String(a.p_dob_declared), isoToday())) return { status: "not_adult" };
  if (!purposes.includes("counselling_contact")) return { status: "counselling_required" };
  if (!notice || !current) return { status: "notice_changed" };
  const ids = (a.p_programme_ids as string[]) ?? [];
  if (ids.some((id) => !st.programmes.some((p) => p.id === id && p.listed))) return { status: "programme_unavailable" };
  const bidx = String(a.p_phone_bidx ?? a.p_email_bidx);
  if (st.enquiries.some((e) => e.userId === a.p_user_id || e.bidx === bidx)) return { status: "taken" };
  // Numbered from 201 so an enquiry never shares a reference with a seeded lead of the staff lists.
  const ref = `NA-26-${String(201 + st.enquiries.length).padStart(6, "0")}`;
  st.enquiries.push({ userId: String(a.p_user_id), leadId: String(a.p_lead_id), ref, firstName: String(a.p_first_name), lastName: (a.p_last_name as string | null) ?? null, state: String(a.p_state), programmeIds: ids, dob: String(a.p_dob_declared), source: String(a.p_source), noticeId: notice.id, bidx });
  for (const purpose of purposes) st.consents.push({ leadId: String(a.p_lead_id), purpose, kind: "given", noticeId: notice.id, channel: String(a.p_source) });
  // The enquiry makes a profile, which the staff lists then show (the contact stays ciphertext, as in the table).
  st.leads.leads.push({
    id: String(a.p_lead_id), enquiry_ref: ref, first_name: String(a.p_first_name), last_name: (a.p_last_name as string | null) ?? null, phone_masked: String(a.p_phone_masked ?? ""), email_masked: (a.p_email_masked as string | null) ?? null,
    state: String(a.p_state), city: null, source: String(a.p_source), stage: "new", sub_reason: null, owner_id: null, team_id: null, programme_ids: ids, verified: true, created_at: new Date().toISOString(), last_activity_at: null,
    duplicate_of: null, merged_at: null, phone_bidx: bidx, not_duplicates: [], phone_enc: (a.p_phone_enc as string | null) ?? null, email_enc: (a.p_email_enc as string | null) ?? null, optIn: [],
  });
  return { status: "created", enquiry_ref: ref, lead_id: a.p_lead_id };
}

function myEnquiry(sub: string | undefined): unknown {
  const e = st.enquiries.find((x) => x.userId === sub);
  if (!e) return null;
  const labels = (purpose: string) => Object.fromEntries(st.notices.filter((n) => n.version === 1).map((n) => [n.language, [...n.body.purposes, ...(n.body.application?.purposes ?? [])].find((x) => x.purpose === purpose)?.label]));
  const last = new Map<string, Consent>();
  for (const c of st.consents.filter((x) => x.leadId === e.leadId)) last.set(c.purpose, c);
  return {
    lead_id: e.leadId, enquiry_ref: e.ref, first_name: e.firstName, contact_masked: "98xxxxxx10", frozen: e.frozenOn ? { erase_on: e.frozenOn } : null,
    programmes: e.programmeIds.map((id) => st.programmes.find((p) => p.id === id)).filter(Boolean).map((p) => ({ slug: p!.slug, name: { en: p!.name, hi: p!.name_hi ?? p!.name } })),
    consents: [...last.values()].sort((a, b) => a.purpose.localeCompare(b.purpose)).map((c) => ({ purpose: c.purpose, state: c.kind, since: new Date().toISOString(), notice_version: 1, label: labels(c.purpose) })),
  };
}

const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString("base64url");
const mask = (e: string): string => (e.indexOf("@") < 2 ? e : `${e[0]}***${e.slice(e.indexOf("@"))}`);

type Factor = { id: string; userId: string; status: "unverified" | "verified" };
type Programme = { id: string; slug: string | null; name: string; name_hi: string | null; level: string; duration_months: number | null; summary: Record<string, string>; fees: unknown[]; scholarships: unknown[]; documents: unknown[]; eligibility_rule: Record<string, unknown>; entrance_basis: string | null; entrance_basis_hi: string | null; prospectus_file: string | null; listed: boolean };
type Intake = { id: string; academic_year: string; opens_on: string | null; closes_on: string | null };
export type Enquiry = { userId: string; leadId: string; ref: string; firstName: string; lastName: string | null; state: string; programmeIds: string[]; dob: string; source: string; noticeId: string; bidx: string; frozenOn?: string };
export type Consent = { leadId: string; purpose: string; kind: "given" | "withdrawn"; noticeId: string; channel: string; retiredAt?: string; at?: string };
export type State = {
  programmes: Programme[];
  intakes: Intake[];
  notices: { id: string; version: number; language: "en" | "hi"; body: NoticeBody }[];
  enquiries: Enquiry[];
  consents: Consent[];
  enquiryCalls: Record<string, unknown>[];
  saves: Record<string, unknown>[];
  gate: InMemoryOtpGate;
  codes: Map<string, { code: string; channel: "email" | "phone" }>; // identifier -> the code Supabase Auth would have sent
  authCodes: Map<string, { user: string; challenge: string }>;
  refresh: Map<string, { user: Account | { id: string; email: string; staff: false; roles: [] }; aal: string; factorIds: string[] }>;
  factors: Factor[];
  outbox: { to: string; code: string }[];
  sms: { to: string; senderId: string; templateId: string; text: string }[];
  analytics: { api_key: string; event: string; distinct_id: string; properties: Record<string, unknown> }[];
  glitchtip: StoredEnvelope[];
  logouts: string[];
  invites: unknown[];
  added: { userId: string; membership_id: string; role: unknown; team_id: null; valid_to: null; programmes: { id: string; name: string }[] }[];
  leads: LeadsState;
  privacy: PrivacyState;
  compliance: ComplianceState;
  forms: FormsState;
  apply: ApplyState;
  pay: PaymentsState;
  // Communications with no message in it, for the spec that reads the empty page.
  noMessages?: boolean;
};
// A spec moves the sign-in gate's clock forward instead of waiting out the resend cooldown.
let skewMs = 0;
const fresh = (): State => ({ ...seedCatalogue(), enquiries: [], consents: [], enquiryCalls: [], saves: [], gate: ((skewMs = 0), new InMemoryOtpGate(() => Date.now() + skewMs)), codes: new Map(), authCodes: new Map(), refresh: new Map(), factors: [], outbox: [], sms: [], analytics: [], glitchtip: [], logouts: [], invites: [], added: [], leads: freshLeads(), privacy: freshPrivacy(), compliance: freshCompliance(), forms: {}, apply: freshApply(), pay: freshPayments() });
let st = fresh();

function tokens(user: { id: string; email: string }, aal: "aal1" | "aal2", provider: string, refreshToken?: string) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub: user.id, email: user.email, aal, exp: now + 3600, iat: now, app_metadata: { provider }, user_metadata: { email_verified: true }, amr: [{ method: provider === "email" || provider === "phone" ? "otp" : "oauth" }, ...(aal === "aal2" ? [{ method: "totp" }] : [])] };
  const refresh = refreshToken ?? randomBytes(12).toString("hex");
  st.refresh.set(refresh, { user: user as Account, aal, factorIds: [] });
  return { access_token: `e2e.${b64(claims)}.sig`, refresh_token: refresh, expires_in: 3600, user: { id: user.id } };
}
const claimsOf = (auth: string | undefined): { sub?: string; email?: string; aal?: string; app_metadata?: { provider?: string } } => {
  try {
    return JSON.parse(Buffer.from((auth ?? "").replace("Bearer ", "").split(".")[1] ?? "", "base64url").toString());
  } catch {
    return {};
  }
};

async function body(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}
const json = (res: ServerResponse, status: number, data: unknown): void => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
};
const fail = (res: ServerResponse, status: number, code: string, message: string): void => json(res, status, { code, message });

async function sendHook(phone: string, code: string): Promise<boolean> {
  const raw = JSON.stringify({ user: { phone: phone.replace("+", "") }, sms: { otp: code, phone: phone.replace("+", "") } });
  const ts = Math.floor(Date.now() / 1000);
  const r = await fetch(`${APP}/api/v1/hooks/send-sms`, { method: "POST", body: raw, headers: { "webhook-id": `msg_${ts}`, "webhook-timestamp": String(ts), "webhook-signature": signWebhook(HOOK_SECRET, `msg_${ts}`, ts, raw) } });
  return r.ok;
}

const complianceEnv = () => ({ c: st.compliance, leads: st.leads, people: PEOPLE.map((p) => ({ id: p.id, name: p.name, status: p.status })), enquiries: st.enquiries });
const privacyEnv = () => ({ p: st.privacy, leads: st.leads, enquiries: st.enquiries, consents: st.consents, notices: st.notices });

// Who may pay for a profile, as app.may_pay says it: its owner, or the parent an adult still lets pay (the fake's former parent).
const paymentsEnv = (sub: string | undefined, staff: PaymentsEnv["staff"] = null): PaymentsEnv => ({
  staff, intakes: st.intakes, staffName: (id) => Object.values(ACCOUNTS).find((a) => a.id === id)?.email.split("@")[0] ?? "",
  p: st.pay, apps: st.apply.apps, linked: st.apply.linked,
  mayPay: (leadId) => (ownedProfiles(st, sub).includes(leadId) ? "applicant" : parentState().children.some((c) => c.leadId === leadId && c.formerParent === sub) ? "guardian" : null),
  consented: (leadId) => st.consents.filter((c) => c.leadId === leadId && c.purpose === "application_processing").at(-1)?.kind === "given",
  name: (leadId) => {
    if (st.pay.names[leadId]) return st.pay.names[leadId]!;
    const own = st.enquiries.find((e) => e.leadId === leadId) ?? parentState().children.find((c) => c.leadId === leadId);
    return own ? `${own.firstName} ${own.lastName ?? ""}`.trim() : "";
  },
});

// The college's templates, set aside by a spec that shows the empty Templates page and then puts them back (same ids, so sends still point at them).
let stashed: Tpl[] | null = null;

async function rpc(name: string, args: Record<string, unknown>, auth: string | undefined, res: ServerResponse): Promise<void> {
  const bearer = (auth ?? "").replace("Bearer ", "");
  if (name.startsWith("svc_otp_")) {
    if (bearer !== SERVICE_KEY) return fail(res, 401, "42501", "permission denied");
    const g = st.gate;
    if (name === "svc_otp_gate") {
      const r = await g.gate(args.p_channel as "sms", String(args.p_identifier_hash), String(args.p_ip_hash));
      return json(res, 200, r.allowed ? { allowed: true, ticket_id: r.ticketId } : { allowed: false, reason: r.reason, retry_after_seconds: r.retryAfterSeconds });
    }
    if (name === "svc_otp_consume") return json(res, 200, await g.consume(args.p_channel as "sms", String(args.p_identifier_hash)));
    if (name === "svc_otp_mark_whatsapp") return json(res, 200, await g.markWhatsApp(String(args.p_identifier_hash)));
    if (name === "svc_otp_via") return json(res, 200, await g.via(String(args.p_identifier_hash)));
    const v = name === "svc_otp_verify_status" ? await g.verifyStatus(String(args.p_identifier_hash)) : await g.recordVerify(String(args.p_identifier_hash), args.p_success === true);
    return json(res, 200, v.locked ? { locked: true, retry_after_seconds: v.retryAfterSeconds } : { locked: false });
  }
  if (name === "public_programmes") return json(res, 200, st.programmes.filter((p) => p.listed).map(publicProgramme));
  if (name === "public_intakes") return json(res, 200, st.intakes.map((i) => ({ academic_year: i.academic_year, opens_on: i.opens_on, closes_on: i.closes_on })));
  if (name === "public_notice") {
    const n = st.notices.filter((x) => x.language === args.p_lang).sort((a, b) => b.version - a.version)[0];
    return json(res, 200, n ?? null);
  }
  if (name === "svc_store_inbound_events") {
    if (bearer !== SERVICE_KEY) return fail(res, 401, "42501", "permission denied");
    const events = (args.p_events ?? []) as { provider: string; event_id: string }[];
    const fresh = events.filter((e) => !st.leads.inbound.some((x) => x.provider === e.provider && x.event_id === e.event_id));
    st.leads.inbound.push(...fresh);
    return json(res, 200, { stored: fresh.length, duplicates: events.length - fresh.length });
  }
  if (name === "svc_adult_enquiry") {
    if (bearer !== SERVICE_KEY) return fail(res, 401, "42501", "permission denied");
    return json(res, 200, adultEnquiry(args));
  }
  if (name === "log_access_denied") return json(res, 200, null);
  const pub = publicParentRpc(st, name, args);
  if (pub) return json(res, pub.status, pub.body);
  if (name.startsWith("svc_parent_") || name.startsWith("svc_turning18_")) {
    if (bearer !== SERVICE_KEY) return fail(res, 401, "42501", "permission denied");
    const out = serviceParentRpc(st, name, args);
    if (out) return json(res, out.status, out.body);
  }
  if (name.startsWith("svc_")) {
    // The privacy functions the server calls with the service key and no person's token (R1-M12).
    if (bearer !== SERVICE_KEY) return fail(res, 401, "42501", "permission denied");
    const merit = meritService(name, args, Object.values(ACCOUNTS));
    if (merit) return json(res, merit.status, merit.body);
    const docs = documentsService(name, args);
    if (docs) return json(res, docs.status, docs.body);
    const pays = paymentsService(paymentsEnv(undefined), name, args);
    if (pays !== undefined) return json(res, 200, pays);
    const svc = privacyService(privacyEnv(), name, args, Object.values(ACCOUNTS).filter((a) => a.roles.includes("DPO")).map((a) => a.id));
    if (svc) return json(res, svc.status, svc.data);
  }
  if (bearer === ANON_KEY || !bearer) return fail(res, 401, "42501", "permission denied");
  const c = claimsOf(auth);
  const holder = { sub: c.sub, roles: Object.values(ACCOUNTS).find((a) => a.id === c.sub)?.roles ?? [], aal: c.aal, isStaff: Object.values(ACCOUNTS).some((a) => a.id === c.sub && a.staff) };
  const merits = meritRpc(name, args, { ...holder, name: Object.values(ACCOUNTS).find((a) => a.id === c.sub)?.email.split("@")[0] ?? "" }, st.programmes, st.intakes);
  if (merits) return json(res, merits.status, merits.body);
  const scrutiny = scrutinyRpc(name, args, holder, st.programmes);
  if (scrutiny) return json(res, scrutiny.status, scrutiny.body);
  const docs = documentsRpc(name, args, c.sub ?? "") ?? documentSettingsRpc(name, args, holder, st.programmes);
  if (docs) return json(res, docs.status, docs.body);
  const pays = paymentsRpc(paymentsEnv(c.sub, holder.isStaff ? { id: c.sub!, roles: holder.roles, aal: holder.aal ?? "aal1" } : null), name, args);
  if (pays !== undefined) return json(res, 200, pays);
  const mine = accountParentRpc(st, name, args, holder);
  if (mine) return json(res, mine.status, mine.body);
  if (name === "my_enquiry") return json(res, 200, handedOverEnquiry(st, c.sub) ?? myEnquiry(c.sub));
  if (name === "withdraw_consent") {
    const e = st.enquiries.find((x) => x.userId === c.sub && x.leadId === args.p_lead_id);
    if (!e) return json(res, 200, { status: "denied" });
    const last = [...st.consents].reverse().find((x) => x.leadId === e.leadId && x.purpose === args.p_purpose);
    // Only a consent in force can be withdrawn: one the handover at 18 retired was the parent's, and the adult has nothing to withdraw.
    if (!last || last.kind === "withdrawn" || last.retiredAt) return json(res, 200, { status: "not_given" });
    st.consents.push({ leadId: e.leadId, purpose: last.purpose, kind: "withdrawn", noticeId: last.noticeId, channel: "portal", at: new Date().toISOString() });
    return json(res, 200, { status: "withdrawn", purpose: last.purpose });
  }
  const account = Object.values(ACCOUNTS).find((a) => a.id === c.sub);
  const isStaff = account?.staff === true;
  const aal2 = c.aal === "aal2";
  const priv = privacyRpc(privacyEnv(), name, args, { id: c.sub ?? "", roles: account?.roles ?? [], aal: c.aal ?? "aal1", staff: isStaff, name: account ? account.email.split("@")[0]! : "" });
  if (priv) return json(res, priv.status, priv.data);
  const comp = complianceRpc(complianceEnv(), name, args, { id: c.sub ?? "", roles: account?.roles ?? [], aal: c.aal ?? "aal1", staff: isStaff, name: account ? (PEOPLE.find((p) => p.id === account.id)?.name ?? account.email.split("@")[0]!) : "" });
  if (comp) return json(res, comp.status, comp.data);
  const form = formsRpc(st.forms, st.programmes, name, args, { staff: isStaff, roles: account?.roles ?? [], aal: c.aal ?? "aal1" });
  if (form) return json(res, 200, form);
  const staffList = staffApplicationsRpc({ apply: st.apply, programmes: st.programmes, intakes: st.intakes, leads: st.leads.leads }, name, args, { id: c.sub ?? "", staff: isStaff, roles: account?.roles ?? [], aal: c.aal ?? "aal1" });
  if (staffList !== undefined) return json(res, 200, staffList);
  const application = applicantRpc({ apply: st.apply, forms: st.forms, programmes: st.programmes, intakes: st.intakes, consents: st.consents, notices: st.notices, owned: ownedProfiles(st, c.sub) }, name, args);
  if (application !== undefined) return json(res, 200, application);
  if (name === "claim_staff_access") {
    if (c.app_metadata?.provider !== "google" && c.app_metadata?.provider !== "azure") return fail(res, 403, "42501", "sso_required");
    if (!isStaff) return fail(res, 403, "42501", "no_invitation");
    return json(res, 200, { roles: account.roles });
  }
  if (name === "whoami") return json(res, 200, isStaff ? { kind: "staff", id: c.sub, aal: c.aal, roles: account.roles, teams: [] } : { kind: "none", aal: c.aal });
  if (!isStaff) return fail(res, 403, "42501", "user.manage required");
  if (name === "list_staff") return json(res, 200, PEOPLE.map((p) => ({ ...p, roles: [...p.roles, ...st.added.filter((r) => r.userId === p.id)], work_email: aal2 ? p.work_email : mask(p.work_email), mfa_enrolled: st.factors.some((f) => f.userId === p.id && f.status === "verified") })));
  if (name === "staff_mfa_summary") return json(res, 200, { active: PEOPLE.length, without_mfa: PEOPLE.filter((p) => !st.factors.some((f) => f.userId === p.id && f.status === "verified")).length });
  if (name === "list_membership_grants") return json(res, 200, []);
  // Reading the lists needs a staff account only; changing them needs the second factor (like the real functions).
  if (name === "list_programmes") return json(res, 200, st.programmes);
  if (name === "list_intakes") return json(res, 200, st.intakes);
  const who = { id: c.sub ?? "", name: account?.email ?? "", roles: account?.roles ?? [], aal: c.aal ?? "aal1" };
  // What the staff screens ask the consent ledger (the person's page and a test both write to it).
  const withdrawnAt = (leadId: string): string | null => withdrawnAtOf(st.consents, leadId);
  const led = templateRpc(st.leads, name, args, who) ?? campaignRpc(st.leads, name, args, who, Date.now() + skewMs) ?? leadRpc(st.leads, name, args, who, withdrawnAt) ?? mydayRpc(st.leads, name, args, who, withdrawnAt) ?? inboxRpc(st.leads, name, args, who, Date.now() + skewMs) ?? overviewRpc(st.leads, name, args, who, Date.now() + skewMs) ?? communicationsRpc(name, args, who, Date.now() + skewMs, st.noMessages === true);
  if (led) return json(res, led.status, led.data);
  if (!aal2) return fail(res, 403, "42501", "second factor required");
  const theirs = staffParentRpc(st, name, args, holder);
  if (theirs) return json(res, theirs.status, theirs.body);
  if (name === "save_programme" || name === "save_intake") {
    const p = args.p as Record<string, unknown>;
    st.saves.push({ name, p });
    if (name === "save_intake") {
      const row: Intake = { id: String(p.id ?? `44444444-4444-4444-8444-${String(st.intakes.length + 1).padStart(12, "0")}`), academic_year: String(p.academic_year), opens_on: (p.opens_on as string) || null, closes_on: (p.closes_on as string) || null };
      st.intakes = [...st.intakes.filter((i) => i.id !== row.id), row];
      return json(res, 200, row.id);
    }
    if (p.listed === true && (!p.slug || !p.name_hi || !(p.summary as Record<string, string>).en || !(p.summary as Record<string, string>).hi)) return fail(res, 400, "23514", "programmes_listed_complete");
    const row: Programme = {
      id: String(p.id ?? `33333333-3333-4333-8333-${String(st.programmes.length + 1).padStart(12, "0")}`), slug: (p.slug as string) || null, name: String(p.name), name_hi: (p.name_hi as string) || null, level: String(p.level),
      duration_months: p.duration_months ? Number(p.duration_months) : null, summary: p.summary as Record<string, string>, fees: p.fees as unknown[], scholarships: p.scholarships as unknown[], documents: st.programmes.find((x) => x.id === p.id)?.documents ?? [],
      eligibility_rule: p.eligibility_rule as Record<string, unknown>, entrance_basis: (p.entrance_basis as string) || null, entrance_basis_hi: (p.entrance_basis_hi as string) || null, prospectus_file: (p.prospectus_file as string) || null, listed: p.listed === true,
    };
    st.programmes = [...st.programmes.filter((x) => x.id !== row.id), row];
    return json(res, 200, row.id);
  }
  // As api.staff_queue does: a scrutiny or merit role needs a programme of this college.
  const needsProgrammes = ["SCR", "MOF"].includes(String(args.p_role_code));
  const chosen = st.programmes.filter((x) => ((args.p_programme_ids ?? []) as string[]).includes(x.id)).map((x) => ({ id: x.id, name: x.name }));
  if ((name === "invite_staff" || name === "grant_membership") && needsProgrammes && chosen.length === 0) return fail(res, 400, "22023", "programmes required");
  if (name === "grant_membership") {
    st.added.push({ userId: String(args.p_staff_user_id), membership_id: `00000000-0000-4000-8000-0000000000e${st.added.length + 1}`, role: args.p_role_code, team_id: null, valid_to: null, programmes: chosen });
    return json(res, 200, { grant_id: "00000000-0000-4000-8000-0000000000d2", status: "applied" });
  }
  if (name === "invite_staff") {
    st.invites.push(args);
    return json(res, 200, { grant_id: "00000000-0000-4000-8000-0000000000d1", status: "approved", second_approval_required: false });
  }
  return fail(res, 404, "42883", `no such function ${name}`);
}

// Like the real script, it fills in each widget once the page has been parsed.
const TURNSTILE_JS = `function run(){document.querySelectorAll('.cf-turnstile').forEach(function(d){var i=document.createElement('input');i.type='hidden';i.name='cf-turnstile-response';i.value='${TURNSTILE_OK}';d.appendChild(i)})}if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',run)}else{run()}`;

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${FAKE_PORT}`);
  const path = url.pathname;
  const auth = req.headers.authorization;
  try {
    if (path === "/__health") return json(res, 200, { ok: true });
    if (path === "/__test/advance") { skewMs += Number(url.searchParams.get("ms") ?? 0); return json(res, 200, { ok: true }); }
    if (path === "/__test/reset") { st = fresh(); stashed = null; resetParent(); resetDocuments(); resetScrutiny(); resetMerit(); resetCampaigns(); digilocker = { name: "Meera Rao", dob: "1980-01-01" }; digilockerDeclines = false; return json(res, 200, { ok: true }); }
    // The college records its lawyer sign-off (and, optionally, a DigiLocker approval), as Setup does; with no sign-off the parent path is closed.
    if (path === "/__test/parent-path") { setPath(url.searchParams.get("signoff") || null, url.searchParams.get("digilocker") || null); return json(res, 200, { ok: true }); }
    // What the daily turning-18 job does for one child, so a spec need not wait eighteen years.
    // A verified date of birth under 18 on a profile no parent owns: the profile is held, and erased on this day.
    if (path === "/__test/freeze") { const e = st.enquiries[0]; if (e) e.frozenOn = new Date(Date.now() + 15 * 86_400_000).toISOString(); return json(res, 200, { ok: !!e }); }
    // The handover at 18 retires what was agreed for the first enquiry (R1-M7): the rows stay, they are no longer in force.
    if (path === "/__test/retire-consents") { const e = st.enquiries[0]; for (const c of st.consents) if (e && c.leadId === e.leadId && c.kind === "given") c.retiredAt = new Date().toISOString(); return json(res, 200, { ok: !!e }); }
    if (path === "/__test/apply-seed") { const open = seedApply(st.forms, st.programmes); st.intakes = [...st.intakes.filter((i) => i.id !== open.id), open]; return json(res, 200, { ok: true }); }
    if (path === "/__test/hand-over") return json(res, 200, { ok: takenOver(url.searchParams.get("lead") ?? "") });
    if (path === "/__test/applications-seed") { seedStaffApplications(st.apply, st.programmes, st.intakes[0]!.id, st.leads.leads); return json(res, 200, { ok: true }); }
    if (path === "/__test/application-set") {
      const { index = 0, ...patch } = JSON.parse(await body(req)) as { index?: number };
      const row = st.apply.apps[index];
      if (row) Object.assign(row, patch);
      return json(res, 200, { ok: !!row });
    }
    if (path === "/__test/message-add") {
      const m = JSON.parse(await body(req)) as Omit<FakeMessage, "id" | "occurred_at"> & { ago?: number };
      const { ago = 0, ...line } = m;
      st.apply.messages.push({ ...line, id: randomUUID(), occurred_at: new Date(Date.now() - ago).toISOString() });
      return json(res, 200, { ok: true });
    }
    if (path === "/__test/linked-facts") {
      const { leadId, ...facts } = JSON.parse(await body(req)) as LinkedFacts & { leadId: string };
      st.apply.linked[leadId] = facts;
      return json(res, 200, { ok: true });
    }
    // Every application moved to a later status, as the officer and the later milestones move it.
    if (path === "/__test/apply-status") { for (const a of st.apply.apps) Object.assign(a, { status: url.searchParams.get("s"), number: a.number ?? "NA-A27-000001", submittedAt: a.submittedAt ?? new Date().toISOString() }); return json(res, 200, { ok: true }); }
    // Payments: switch online payment on or off, add an offer's fee, an office entry or a sent application, or mark a try as refused.
    if (path === "/__test/payments") {
      const s = JSON.parse((await body(req)) || "{}") as { on?: boolean; offer?: { index?: number; amount: number; status: "issued" | "accepted"; expiresAt: string }; office?: { index?: number; method: string }; refused?: string; application?: { leadId: string; by: string };
        applicants?: { number: string; name: string }[]; taken?: { number: string; method: string; amount?: number; returning?: number }; nights?: Night[]; gaps?: Gap[]; closed?: string[];
        seats?: { number: string; method: string; amount: number; status: "created" | "captured" | "captured_no_seat" | "refunded"; onWaitlist?: boolean; part?: { paise: number; returned: boolean }; seatGone?: boolean; balance?: boolean }[] };
      if (s.on !== undefined) st.pay.on = s.on;
      if (s.application) {
        st.apply.apps.push({ id: randomUUID(), leadId: s.application.leadId, intakeId: st.intakes[0]!.id, programmeIds: [st.programmes[0]!.id], status: "submitted", feeCharged: true, number: "NA-A27-000007", submittedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), answers: {}, resumeKey: null });
        st.consents.push({ leadId: s.application.leadId, purpose: "application_processing", kind: "given", noticeId: st.notices[0]!.id, channel: s.application.by });
      }
      // For the staff's pages: sent applications that owe the application fee, an online payment taken for one, and what the nightly check found.
      for (const who of s.applicants ?? []) {
        const leadId = randomUUID();
        st.pay.names[leadId] = who.name;
        st.apply.apps.push({ id: randomUUID(), leadId, intakeId: st.intakes[0]!.id, programmeIds: [st.programmes[0]!.id], status: "submitted", feeCharged: true, number: who.number, submittedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), answers: {}, resumeKey: null });
      }
      if (s.taken) {
        const a = st.apply.apps.find((x) => x.number === s.taken!.number)!;
        const now = new Date().toISOString();
        st.pay.rows.push({ id: randomUUID(), appId: a.id, payer: "applicant", purpose: "application_fee", amount: s.taken.amount ?? 100_000, channel: "online", method: s.taken.method, status: "captured", orderId: "order_T1", ref: "pay_T1", receipt: `NA-R27-${String(++st.pay.receipts).padStart(6, "0")}`, capturedAt: now, updatedAt: now });
        a.status = "fee_paid";
        if (s.taken.returning) st.pay.rows.push({ id: randomUUID(), appId: a.id, payer: "applicant", purpose: "application_fee", amount: s.taken.returning, channel: "online", method: s.taken.method, status: "duplicate", orderId: "order_T2", ref: "pay_T2", receipt: null, capturedAt: now, updatedAt: now });
      }
      // Admission fees as the seats leave them (R2-M9). A demand draft or a transfer is the office's.
      for (const p of s.seats ?? []) {
        const a = st.apply.apps.find((x) => x.number === p.number)!;
        const now = new Date().toISOString();
        const office = p.method === "dd" || p.method === "bank_transfer";
        st.pay.rows.push({
          id: randomUUID(), appId: a.id, payer: "applicant", purpose: "admission_fee", amount: p.amount, channel: office ? "office" : "online", method: p.method, status: p.status,
          orderId: office ? null : "order_S", ref: office ? null : "pay_S", receipt: p.status === "created" ? null : `NA-R27-${String(++st.pay.receipts).padStart(6, "0")}`,
          capturedAt: p.status === "created" ? null : now, updatedAt: now, ...(p.onWaitlist ? { onWaitlist: true } : {}), ...(p.part ? { part: p.part } : {}), ...(p.seatGone ? { seatGone: true } : {}), ...(p.balance ? { balance: true } : {}),
          ...(office ? { office: { reference: "0045127781", bank: "State Bank of India", receivedOn: now.slice(0, 10), note: null, recordedBy: ACCOUNTS.counsellor!.id } } : {}),
        });
      }
      // The person's record is restricted, frozen or removed from here on.
      for (const n of s.closed ?? []) st.apply.apps.find((x) => x.number === n)!.closed = true;
      if (s.nights) st.pay.nights.push(...s.nights);
      if (s.gaps) st.pay.gaps.push(...s.gaps);
      if (s.offer) st.pay.offers[st.apply.apps[s.offer.index ?? 0]!.id] = s.offer;
      if (s.office) {
        const row: PaymentRow = { id: randomUUID(), appId: st.apply.apps[s.office.index ?? 0]!.id, payer: "applicant", purpose: "application_fee", amount: 100_000, channel: "office", method: s.office.method, status: "created", orderId: null, ref: null, receipt: null, capturedAt: null, updatedAt: new Date().toISOString() };
        st.pay.rows.push(row);
      }
      if (s.refused) for (const r of st.pay.rows) if (r.id === s.refused) r.status = "failed";
      return json(res, 200, { ok: true, rows: st.pay.rows });
    }
    if (path === "/__test/apply-close") { for (const i of st.intakes) i.closes_on = "2020-01-01"; return json(res, 200, { ok: true }); }
    if (path === "/__test/turn-18") return json(res, 200, { ok: turnEighteen(url.searchParams.get("lead") ?? "") });
    if (path === "/__test/new-notice") {
      // The college publishes the next version of the notice (the same words, a new id), as the database does.
      for (const n of [...st.notices]) st.notices.push({ ...n, id: n.id.replace(/.$/, "9"), version: n.version + 1 });
      return json(res, 200, { ok: true });
    }
    // The person DigiLocker will vouch for (name and date of birth), and the stand-in for DigiLocker itself, in the contract of
    // core/parent/digilocker.ts. NOT the real service: it proves only that the pages and routes keep their side of that contract.
    if (path === "/__test/digilocker") { digilocker = { name: url.searchParams.get("name") ?? digilocker.name, dob: url.searchParams.get("dob") ?? digilocker.dob }; return json(res, 200, { ok: true }); }
    if (path === "/__test/digilocker-declines") { digilockerDeclines = true; return json(res, 200, { ok: true }); }
    if (path === "/digilocker/authorize") {
      const answer = digilockerDeclines ? "error=access_denied" : "code=dl-ok";
      res.writeHead(302, { Location: `${url.searchParams.get("redirect_uri")}?${answer}&state=${encodeURIComponent(url.searchParams.get("state") ?? "")}` });
      return void res.end();
    }
    if (path === "/digilocker/exchange") {
      const b = JSON.parse((await body(req)) || "{}") as { code?: string };
      return b.code === "dl-ok" ? json(res, 200, { token_ref: "dl-ref-1", name: digilocker.name, dob: digilocker.dob }) : fail(res, 403, "403", "declined");
    }
    if (path === "/digilocker/documents" || path === "/digilocker/document") {
      const answer = digilockerGateway(path.slice("/digilocker/".length), JSON.parse((await body(req)) || "{}") as Record<string, unknown>, digilocker)!;
      if (!answer.bytes) return json(res, answer.status, answer.json ?? {});
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      return void res.end(answer.bytes);
    }
    if (path === "/__test/state") return json(res, 200, { outbox: st.outbox, sms: st.sms, analytics: st.analytics, glitchtip: st.glitchtip, logouts: st.logouts, invites: st.invites, factors: st.factors, enquiries: st.enquiries, consents: st.consents, parent: parentState(), enquiryCalls: st.enquiryCalls, saves: st.saves, programmes: st.programmes, audit: st.leads.audit, leads: st.leads.leads, timeline: st.leads.lines, tasks: st.leads.tasks, privacy: st.privacy, compliance: st.compliance, inbound: st.leads.inbound, sends: st.leads.sends, templates: st.leads.templates, forms: st.forms, apply: st.apply, myday: st.leads.myday, inbox: st.leads.inbox.conversations });
    if (path === "/__test/third-duplicate") {
      // A third enquiry with the phone of the two duplicates (Neha Iyer): a pair can be merged and then the survivor is paired again.
      const x = st.leads.leads.find((l) => l.phone_bidx === "bidx-dup");
      if (x) st.leads.leads.push({ ...x, id: "00000000-0000-4000-8000-000000000008", enquiry_ref: "NA-26-000008", owner_id: null, team_id: null, duplicate_of: null, merged_at: null, programme_ids: [...x.programme_ids] });
      return json(res, 200, { ok: true });
    }
    // Applications and their documents for a spec. They are the first enquirer's unless the seed names an owner.
    if (path === "/__test/documents-seed") { seedDocuments(JSON.parse((await body(req)) || "{}") as DocumentSeed, st.enquiries[0]?.userId ?? ""); return json(res, 200, { ok: true }); }
    if (path === "/__test/scrutiny-seed") { seedScrutiny(JSON.parse((await body(req)) || "{}") as ScrutinySeed, st.enquiries[0]?.userId ?? ""); return json(res, 200, { ok: true }); }
    if (path === "/__test/scrutiny-state") return json(res, 200, scrutinyState());
    if (path === "/__test/merit-seed") { seedMerit(JSON.parse((await body(req)) || "{}") as MeritSeed, st.intakes); return json(res, 200, { ok: true }); }
    if (path === "/__test/merit-state") return json(res, 200, meritState());
    if (path === "/__test/scrutiny-decided") return json(res, 200, { ok: decideBehindTheirBack(url.searchParams.get("document") ?? "", url.searchParams.get("status") === "rejected" ? "rejected" : "verified") });
    if (path === "/__test/documents-state") return json(res, 200, documentsState());
    if (path === "/__test/inbox-seed") {
      // Profiles and threads for a spec: the text of each message is already encrypted by the spec, bound to its conversation.
      const seed = JSON.parse((await body(req)) || "{}") as { leads?: Partial<Lead>[]; conversations?: (Omit<FakeConversation, "messages" | "pending" | "last_inbound_at" | "hold"> & { hold?: boolean; last_inbound_ago?: number; messages: { direction: "inbound" | "outbound"; body_enc: string; ago: number; status?: string; actor?: string; lead_id?: string | null; picked?: boolean }[] })[] };
      for (const l of seed.leads ?? []) st.leads.leads.push({ ...st.leads.leads[0]!, id: l.id!, enquiry_ref: l.enquiry_ref!, first_name: l.first_name!, last_name: l.last_name ?? null, phone_masked: l.phone_masked ?? "98xxxxxx00", phone_bidx: l.phone_bidx!, owner_id: l.owner_id ?? null, team_id: null, stage: "new", sub_reason: null, duplicate_of: null, merged_at: null, not_duplicates: [], optIn: l.optIn ?? ["whatsapp", "sms"], restricted: l.restricted ?? false });
      for (const c of seed.conversations ?? []) {
        const msgs = c.messages.map((m) => ({ id: randomUUID(), direction: m.direction, kind: c.channel, body_enc: m.body_enc, delivery_status: m.status ?? null, failure_code: null, template_name: null, occurred_at: new Date(Date.now() + skewMs - m.ago).toISOString(), actor_id: m.actor ?? null, lead_id: m.lead_id ?? null, picked: m.picked ?? false }));
        const last = Math.max(...msgs.filter((m) => m.direction === "inbound").map((m) => Date.parse(m.occurred_at)));
        st.leads.inbox.conversations.push({ id: c.id, channel: c.channel, phone_bidx: c.phone_bidx, phone_masked: c.phone_masked, last_inbound_at: new Date(Number.isFinite(last) ? last : Date.now() + skewMs).toISOString(), unread_count: c.unread_count, assigned_to: c.assigned_to ?? null, selected_lead_id: c.selected_lead_id ?? null, hold: c.hold ?? !st.leads.leads.some((l) => !l.duplicate_of && l.phone_bidx === c.phone_bidx), messages: msgs, pending: [] });
      }
      return json(res, 200, { ok: true });
    }
    if (path === "/__test/inbox-arrive") return json(res, 200, { ok: arrive(st.leads, url.searchParams.get("conversation") ?? "", url.searchParams.get("body_enc") ?? "", Date.now() + skewMs) });
    if (path === "/__test/inbox-deliver") return json(res, 200, { delivered: deliverPending(st.leads, () => url.searchParams.get("body_enc"), Date.now() + skewMs) });
    // A row on the consent ledger of a staff-side profile, as the person's page or a front desk would write it: ?lead=<id>&kind=withdrawn|given[&at=<iso>][&purpose=...].
    if (path === "/__test/consent") {
      const kind = url.searchParams.get("kind") === "given" ? "given" : "withdrawn";
      st.consents.push({ leadId: url.searchParams.get("lead") ?? "", purpose: url.searchParams.get("purpose") ?? "counselling_contact", kind, noticeId: st.notices[0]?.id ?? "", channel: "portal", at: url.searchParams.get("at") ?? new Date().toISOString() });
      return json(res, 200, { ok: true });
    }
    if (path === "/__test/myday-seed") { seedMyDay(st.leads); return json(res, 200, { ok: true }); }
    if (path === "/__test/myday-drafts") { seedMyDayDrafts(st.leads); return json(res, 200, { ok: true }); }
    if (path === "/__test/overview-seed") { seedOverview(st.leads); return json(res, 200, { ok: true }); }
    if (path === "/__test/overview-empty") { emptyOverview(st.leads); return json(res, 200, { ok: true }); }
    if (path === "/__test/campaigns-seed") { seedCampaigns(st.leads, url.searchParams.get("what") ?? "base", Date.parse(url.searchParams.get("now") ?? "") || Date.now()); return json(res, 200, { ok: true }); }
    if (path === "/__test/campaigns-state") return json(res, 200, campaignState());
    if (path === "/__test/communications-empty") { st.noMessages = true; return json(res, 200, { ok: true }); }
    if (path === "/__test/message-line") {
      // What the worker would have written after a send or a reply: one message line on a lead's timeline, its text already encrypted by the spec.
      const q = Object.fromEntries(url.searchParams);
      const lead = st.leads.leads.find((l) => l.id === q.lead);
      if (!lead) return json(res, 404, { ok: false });
      const outbound = q.direction === "outbound";
      st.leads.lines.push({
        id: `10000000-0000-4000-8000-${String(st.leads.lines.length + 1).padStart(12, "0")}`, lead_id: lead.id, kind: q.kind ?? "whatsapp", direction: q.direction ?? "inbound", outcome: null, duration_seconds: null,
        body_enc: q.body_enc ?? null, detail: null, actor_id: outbound && q.actor !== "system" ? "00000000-0000-4000-8000-0000000000a3" : null, actor_kind: outbound && q.actor !== "system" ? "staff" : "system", occurred_at: new Date(Date.now() - Number(q.ago ?? 0)).toISOString(),
        delivery_status: q.status ?? null, failure_code: q.failure ?? null, template_name: q.template ?? null,
      });
      return json(res, 200, { ok: true });
    }
    if (path === "/__test/otp-whatsapp") {
      // What the Send SMS hook does when the SMS operator refuses a code and the WhatsApp fallback takes it: note it on the number's newest request.
      const phone = url.searchParams.get("phone") ?? "";
      const marked = await st.gate.markWhatsApp(hashIdentifier(appEnv.OTP_HASH_SECRET ?? "", phone));
      return json(res, 200, { ok: marked });
    }
    if (path === "/__test/send") {
      // A row of the pending list, as the worker leaves it: waiting, failed or stopped.
      const q = Object.fromEntries(url.searchParams);
      const lead = st.leads.leads.find((l) => l.id === q.lead);
      const tpl = st.leads.templates.find((t) => t.name === q.template);
      if (!lead || !tpl) return json(res, 404, { ok: false });
      st.leads.sends.push({
        id: `20000000-0000-4000-8000-${String(st.leads.sends.length + 1).padStart(12, "0")}`, lead_id: lead.id, channel: tpl.channel, template_id: tpl.id, status: (q.status ?? "queued") as "queued" | "sending" | "sent" | "failed" | "cancelled",
        cancel_code: q.code ?? null, created_at: new Date(Date.now() - Number(q.ago ?? 0)).toISOString(), queued_by: "00000000-0000-4000-8000-0000000000a3", vars_enc: null,
      });
      return json(res, 200, { ok: true });
    }
    if (path === "/__test/templates") {
      // None at all (an empty Templates page), or only an email one added to the three the college starts with.
      const op = url.searchParams.get("op");
      if (op === "clear") { stashed = st.leads.templates; st.leads.templates = []; }
      if (op === "restore" && stashed) { st.leads.templates = stashed; stashed = null; }
      if (op === "email")
        st.leads.templates.push({ id: "30000000-0000-4000-8000-000000000001", code: "welcome_mail", name: "Welcome email", channel: "email", language: "en", category: "utility", subject: "Welcome to the college", body: "Hello {{1}}, thank you for your enquiry.\n\nRef {{ref}}", variable_count: 1, consent_purpose: "counselling_contact", dlt_template_id: null, dlt_header: null, dlt_category: null, wa_template_name: null, wa_approval_status: null, system_use: null, active: true });
      if (op === "system")
        st.leads.templates.push({ id: "30000000-0000-4000-8000-000000000002", code: "unknown_reply", name: "Reply to an unknown number", channel: "sms", language: "en", category: "utility", subject: null, body: "Thank you for writing to the college. Please call the admissions office on the number on our website.", variable_count: 0, consent_purpose: "counselling_contact", dlt_template_id: "1107170000000000009", dlt_header: "NEWAGE", dlt_category: "service_implicit", wa_template_name: null, wa_approval_status: null, system_use: "unknown_sender_reply", active: true });
      if (op === "unready") st.leads.templates = st.leads.templates.filter((t) => t.channel === "sms" && t.category === "marketing");
      return json(res, 200, { ok: true });
    }
    if (path === "/__test/clear-stages") { st.leads.stages = []; return json(res, 200, { ok: true }); }
    if (path === "/__test/seed-factor") {
      // A staff member who already set up an authenticator, so the next sign-in asks for the code only.
      st.factors.push({ id: "00000000-0000-4000-8000-0000000000f1", userId: ACCOUNTS.admin!.id, status: "verified" });
      return json(res, 200, { ok: true });
    }
    if (path.startsWith("/__glitchtip/")) {
      // The college's own error tracker (GlitchTip): the Sentry envelope endpoint, with the cross-origin headers a browser needs.
      if (req.method === "OPTIONS") { res.writeHead(204, CORS); return void res.end(); }
      st.glitchtip.push(parseEnvelope(await readBody(req), path));
      res.writeHead(200, { ...CORS, "Content-Type": "application/json" });
      return void res.end('{"id":"fake"}');
    }
    if (path === "/__analytics/capture/") {
      // The college's own analytics server: PostHog's capture call. What it receives is what a spec checks.
      st.analytics.push(JSON.parse(await body(req)) as State["analytics"][number]);
      return json(res, 200, { status: 1 });
    }
    if (path === "/turnstile/api.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); return void res.end(TURNSTILE_JS); }
    if (path === "/turnstile/siteverify") {
      const form = new URLSearchParams(await body(req));
      return json(res, 200, { success: form.get("response") === TURNSTILE_OK && form.get("secret") === appEnv.TURNSTILE_SECRET });
    }
    if (path === "/sms/send") {
      if (auth !== `Bearer ${appEnv.SMS_GATEWAY_KEY}`) return fail(res, 401, "401", "bad key");
      st.sms.push(JSON.parse(await body(req)) as State["sms"][number]);
      return json(res, 202, { id: `m-${st.sms.length}` });
    }

    // The college account chooser (stands in for Google or Microsoft).
    if (path === "/auth/v1/authorize") {
      const q = url.searchParams;
      const links = Object.entries(ACCOUNTS).map(([k, a]) => `<li><a href="/idp/pick?user=${k}&redirect_to=${encodeURIComponent(q.get("redirect_to") ?? "")}&code_challenge=${encodeURIComponent(q.get("code_challenge") ?? "")}&provider=${q.get("provider")}">${a.email}</a></li>`).join("");
      res.writeHead(200, { "Content-Type": "text/html" });
      return void res.end(`<!doctype html><html lang="en"><head><title>Choose an account</title></head><body><main><h1>Choose an account (${q.get("provider")})</h1><ul>${links}</ul></main></body></html>`);
    }
    if (path === "/idp/pick") {
      const code = randomBytes(10).toString("hex");
      st.authCodes.set(code, { user: url.searchParams.get("user") ?? "", challenge: url.searchParams.get("code_challenge") ?? "" });
      provider = url.searchParams.get("provider") ?? "google";
      res.writeHead(302, { Location: `${url.searchParams.get("redirect_to")}?code=${code}` });
      return void res.end();
    }
    if (path === "/auth/v1/token") {
      const b = JSON.parse((await body(req)) || "{}") as Record<string, string>;
      if (url.searchParams.get("grant_type") === "pkce") {
        const rec = st.authCodes.get(b.auth_code ?? "");
        st.authCodes.delete(b.auth_code ?? "");
        if (!rec || createHash("sha256").update(b.code_verifier ?? "").digest("base64url") !== rec.challenge) return fail(res, 400, "400", "invalid grant");
        return json(res, 200, tokens(ACCOUNTS[rec.user]!, "aal1", provider));
      }
      const r = st.refresh.get(b.refresh_token ?? "");
      if (!r) return fail(res, 400, "400", "invalid refresh token");
      return json(res, 200, tokens(r.user, r.aal as "aal1", "google"));
    }
    if (path === "/auth/v1/user") {
      const c = claimsOf(auth);
      return json(res, 200, { id: c.sub, email: c.email, factors: st.factors.filter((f) => f.userId === c.sub).map((f) => ({ id: f.id, factor_type: "totp", status: f.status })) });
    }
    if (path === "/auth/v1/factors" && req.method === "POST") {
      const c = claimsOf(auth);
      const f: Factor = { id: `00000000-0000-4000-8000-${String(randomInt(1e11, 9e11))}`, userId: c.sub ?? "", status: "unverified" };
      st.factors.push(f);
      return json(res, 200, { id: f.id, type: "totp", totp: { qr_code: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#000"/></svg>', secret: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/New%20Age" } });
    }
    const factorRoute = /^\/auth\/v1\/factors\/([^/]+)(?:\/(challenge|verify))?$/.exec(path);
    if (factorRoute) {
      const [, id, action] = factorRoute;
      const f = st.factors.find((x) => x.id === id);
      if (!f) return fail(res, 404, "404", "no such factor");
      if (req.method === "DELETE") { st.factors = st.factors.filter((x) => x !== f); return json(res, 200, { id }); }
      if (action === "challenge") return json(res, 200, { id: `ch-${randomBytes(4).toString("hex")}` });
      if (action === "verify") {
        const b = JSON.parse(await body(req)) as { code?: string };
        if (b.code !== TOTP_CODE) return fail(res, 400, "400", "invalid TOTP code");
        f.status = "verified";
        const c = claimsOf(auth);
        const acct = Object.values(ACCOUNTS).find((a) => a.id === c.sub)!;
        return json(res, 200, tokens(acct, "aal2", "google"));
      }
    }
    if (path === "/auth/v1/logout") { st.logouts.push((auth ?? "").replace("Bearer ", "")); return json(res, 204, {}); }

    if (path === "/auth/v1/otp") {
      const b = JSON.parse(await body(req)) as { email?: string; phone?: string };
      const code = String(randomInt(100000, 999999));
      if (b.email) {
        st.codes.set(b.email, { code, channel: "email" });
        st.outbox.push({ to: b.email, code });
        return json(res, 200, {});
      }
      st.codes.set(b.phone ?? "", { code, channel: "phone" });
      st.outbox.push({ to: b.phone ?? "", code });
      // Supabase Auth hands the code to the Send SMS hook; a hook that refuses makes the request fail.
      return (await sendHook(b.phone ?? "", code)) ? json(res, 200, {}) : fail(res, 500, "500", "Error sending sms");
    }
    if (path === "/auth/v1/verify") {
      const b = JSON.parse(await body(req)) as { email?: string; phone?: string; token?: string };
      const id = b.email ?? b.phone ?? "";
      const rec = st.codes.get(id);
      if (!rec || rec.code !== b.token) return fail(res, 403, "403", "Token has expired or is invalid");
      st.codes.delete(id);
      return json(res, 200, tokens({ id: `00000000-0000-4000-8000-${hashIdentifier("x", id).slice(0, 12)}`, email: id }, "aal1", rec.channel));
    }

    const m = /^\/rest\/v1\/rpc\/([a-z0-9_]+)$/.exec(path);
    if (m) return await rpc(m[1] ?? "", JSON.parse((await body(req)) || "{}") as Record<string, unknown>, auth, res);
    fail(res, 404, "404", `no route ${path}`);
  } catch (e) {
    fail(res, 500, "500", String(e));
  }
});
let provider = "google";
let digilocker = { name: "Meera Rao", dob: "1980-01-01" };
let digilockerDeclines = false;

server.listen(FAKE_PORT, "127.0.0.1", () => console.log(`fake backend on ${FAKE_PORT}`));
