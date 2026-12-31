// The parent-led start and the turning-18 handover, as the fake backend answers them (R1-M7). Like the rest of the fake, it
// mirrors the contracts the SQL tests prove (parent_start, turning18, identity_recovery, frozen_profile) and proves nothing
// about the database: it lets the pages be driven end to end and lets a spec look at what "the database" holds at each step.
import { isAdultOn, isoToday } from "@newage/core/enquiry";
import type { Consent, Enquiry, State } from "./fake-backend";

type Recorded = { method: string; documentType: string; at: string; by: string };
type Case = { status: "open" | "recovery" | "handed_over"; windowEndsOn: string; claimant: string | null; claimantContact: string | null; sealedMask: string | null; requestedAt: string | null; recorded: Recorded | null };
export type Child = {
  leadId: string; ownerId: string; ref: string; firstName: string; lastName: string; dob: string; relation: string; programmeIds: string[]; noticeId: string; purposes: string[];
  contactMasked: string; case: Case | null;
  // After a handover the student owns the profile and the parent keeps a name-and-reference view.
  handedTo: string | null; formerParent: string | null; superseded: boolean; handedOverAt?: string;
};
type Parent = { verified: boolean; method: string | null };
export type Audit = { action: string; actor: string; leadId: string | null };
type FP = {
  path: { signoff: string | null; digilocker: string | null };
  parents: Map<string, Parent>; links: { ref: string; hint: string | null }[]; children: Child[]; told: { to: string; leadId: string; kind: string }[]; audit: Audit[];
};

const blank = (): FP => ({ path: { signoff: null, digilocker: null }, parents: new Map(), links: [], children: [], told: [], audit: [] });
let fp: FP = blank();
export const resetParent = (): void => {
  fp = blank();
};
export const parentState = () => ({
  path: fp.path, parents: [...fp.parents.entries()].map(([id, p]) => ({ id, ...p })), links: fp.links, children: fp.children, told: fp.told, audit: fp.audit,
});

type Caller = { sub: string | undefined; roles: string[]; aal: string | undefined; isStaff: boolean };
type Answer = { status: number; body: unknown };
const ok = (body: unknown): Answer => ({ status: 200, body });
const denied = (message: string): Answer => ({ status: 403, body: { code: "42501", message } });
const yearsAgo = (years: number, extraDays = 0): string => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() - extraDays);
  return d.toISOString().slice(0, 10);
};
const plusDays = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const pathState = (): { open: boolean; method: "interim_declaration" | "digilocker" | null } => ({ open: fp.path.signoff !== null, method: fp.path.signoff === null ? null : fp.path.digilocker ? "digilocker" : "interim_declaration" });

/** The newest notice for a language, as the public function returns it, with the parent section as its body. */
function parentNotice(st: State, lang: string): { id: string; version: number; language: string; body: unknown } | null {
  const n = st.notices.filter((x) => x.language === lang).sort((a, b) => b.version - a.version)[0];
  return n?.body.parent ? { id: n.id, version: n.version, language: n.language, body: n.body.parent } : null;
}

/** The words a person saw: the parent section of the notice for a consent a parent gave, the main section for the student's own. */
function labelOf(st: State, purpose: string, byParent: boolean): Record<string, string | undefined> {
  return Object.fromEntries(st.notices.filter((n) => n.version === 1).map((n) => [n.language, [...((byParent ? n.body.parent : undefined) ?? n.body).purposes, ...((byParent ? n.body.application_parent : n.body.application)?.purposes ?? [])].find((x) => x.purpose === purpose)?.label]));
}

function consentsOf(st: State, c: Child): unknown[] {
  const last = new Map<string, Consent>();
  for (const x of st.consents.filter((k) => k.leadId === c.leadId)) last.set(x.purpose, x);
  return [...last.values()].sort((a, b) => a.purpose.localeCompare(b.purpose)).map((k) => ({
    purpose: k.purpose, state: k.kind === "withdrawn" ? "withdrawn" : c.superseded && k.channel !== "portal" ? "superseded" : "given", since: new Date().toISOString(), superseded_at: c.superseded && k.channel !== "portal" ? c.handedOverAt ?? null : null, given_by: c.relation, label: labelOf(st, k.purpose, k.channel === "parent_path" || (k.purpose === "application_processing" && !c.handedTo)),
  }));
}

const owner = (st: State, c: Child) => ({
  lead_id: c.leadId, enquiry_ref: c.ref, first_name: c.firstName, last_name: c.lastName, relation: c.handedTo ? "self" : c.relation, role: "owner", can_pay: true, contact_masked: c.contactMasked,
  is_adult: isAdultOn(c.dob, isoToday()),
  programmes: c.programmeIds.map((id) => st.programmes.find((p) => p.id === id)).filter(Boolean).map((p) => ({ slug: p!.slug, name: { en: p!.name, hi: p!.name_hi ?? p!.name } })),
  consents: consentsOf(st, c),
  turning18: c.case && !c.handedTo ? { status: c.case.status, window_ends_on: c.case.windowEndsOn, recovery_requested: c.case.requestedAt !== null } : null,
  frozen: null,
});

function myProfiles(st: State, sub: string | undefined): unknown {
  if (!sub) return null;
  const parent = fp.parents.get(sub);
  const mine = fp.children.filter((c) => (c.handedTo ?? c.ownerId) === sub);
  const kept = fp.children.filter((c) => c.formerParent === sub);
  const claimed = fp.children.find((c) => c.case?.claimant === sub && c.handedTo === null);
  if (!parent && mine.length === 0 && kept.length === 0 && !claimed) return null;
  return {
    kind: parent ? "parent" : "student", verified: parent ? parent.verified : true,
    claim: claimed && claimed.case ? { status: claimed.case.status, window_ends_on: claimed.case.windowEndsOn, recovery_requested: claimed.case.requestedAt !== null, rejected: false, enquiry_ref: claimed.ref } : null,
    profiles: [
      ...mine.map((c) => owner(st, c)),
      ...kept.map((c) => ({ lead_id: c.leadId, enquiry_ref: c.ref, first_name: c.firstName, last_name: c.lastName, relation: c.relation, role: "adult_linked", can_pay: true, handed_over_at: c.handedOverAt ?? null })),
    ],
  };
}

/** The student's own enquiry once a handover finished: one profile, its old consents retired, nothing ticked for them. */
/** The profiles a person owns: their own enquiry's, a child's, or the one handed to them at 18. */
export const ownedProfiles = (st: State, sub: string | undefined): string[] => [
  ...st.enquiries.filter((e) => e.userId === sub).map((e) => e.leadId),
  ...fp.children.filter((c) => (c.handedTo ?? c.ownerId) === sub).map((c) => c.leadId),
];

export function handedOverEnquiry(st: State, sub: string | undefined): unknown {
  const c = fp.children.find((x) => x.handedTo === sub);
  if (!c) return undefined;
  const o = owner(st, c);
  return { lead_id: o.lead_id, enquiry_ref: o.enquiry_ref, first_name: o.first_name, contact_masked: o.contact_masked, programmes: o.programmes, parent_linked: c.formerParent !== null, consents: (o.consents as { purpose: string; state: string }[]).map((k) => ({ ...k, notice_version: 1 })) };
}

const audit = (action: string, actor: string | undefined, leadId: string | null): void => {
  fp.audit.push({ action, actor: actor ?? "anonymous", leadId });
};

/** Functions anyone with the public key may call. */
export function publicParentRpc(st: State, name: string, args: Record<string, unknown>): Answer | null {
  if (name === "parent_path_status") return ok(pathState());
  if (name === "public_parent_notice") return ok(parentNotice(st, String(args.p_lang)));
  return null;
}

/** Functions only the app's own server may call (the service key). */
export function serviceParentRpc(st: State, name: string, args: Record<string, unknown>): Answer | null {
  const sub = String(args.p_user_id ?? "");
  switch (name) {
    case "svc_parent_link_open":
      if (!pathState().open) return ok({ status: "closed" });
      fp.links.push({ ref: String(args.p_link_ref), hint: (args.p_programme_hint as string | null) ?? null });
      return ok({ status: "opened" });
    case "svc_parent_begin": {
      if (!pathState().open) return ok({ status: "closed" });
      // An account that already has an adult enquiry of its own is not a parent's account.
      if (st.enquiries.some((e: Enquiry) => e.userId === sub) || fp.children.some((c) => (c.handedTo ?? "") === sub)) return ok({ status: "taken" });
      const known = fp.parents.get(sub) ?? { verified: false, method: null };
      fp.parents.set(sub, known);
      return ok({ status: "ready", verified: known.verified });
    }
    case "svc_parent_verify": {
      if (!pathState().open) return ok({ status: "closed" });
      const parent = fp.parents.get(sub);
      if (!parent) return ok({ status: "not_ready" });
      if (args.p_method === "digilocker" && pathState().method !== "digilocker") return ok({ status: "method_unavailable" });
      if (!isAdultOn(String(args.p_parent_dob), isoToday())) return ok({ status: "not_adult" });
      parent.verified = true;
      parent.method = String(args.p_method);
      audit("parent_verified", sub, null);
      return ok({ status: "verified" });
    }
    case "svc_parent_create_child": {
      if (!pathState().open) return ok({ status: "closed" });
      const parent = fp.parents.get(sub);
      if (!parent?.verified) return ok({ status: "not_verified" });
      const leadId = String(args.p_lead_id);
      const already = fp.children.find((c) => c.leadId === leadId);
      if (already) return ok({ status: "already_added", lead_id: already.leadId });
      if (isAdultOn(String(args.p_child_dob), isoToday())) return ok({ status: "child_is_adult" });
      const purposes = (args.p_purposes as string[]) ?? [];
      const notice = st.notices.find((n) => n.id === args.p_notice_id);
      const current = notice && st.notices.filter((n) => n.language === notice.language).every((n) => n.version <= notice.version);
      if (!notice?.body.parent || !current) return ok({ status: "notice_changed" });
      if (!purposes.includes("counselling_contact")) return ok({ status: "counselling_required" });
      const ids = (args.p_programme_ids as string[]) ?? [];
      if (ids.some((id) => !st.programmes.some((p) => p.id === id && p.listed))) return ok({ status: "programme_unavailable" });
      if (fp.children.filter((c) => c.ownerId === sub).length >= 8) return ok({ status: "too_many" });
      const ref = `NA-26-${String(900 + fp.children.length + 1).padStart(6, "0")}`;
      fp.children.push({
        leadId, ownerId: sub, ref, firstName: String(args.p_first_name), lastName: String(args.p_last_name ?? ""), dob: String(args.p_child_dob), relation: String(args.p_relation), programmeIds: ids, noticeId: notice.id,
        purposes, contactMasked: String(args.p_phone_masked ?? args.p_email_masked ?? ""), case: null, handedTo: null, formerParent: null, superseded: false,
      });
      for (const purpose of purposes) st.consents.push({ leadId, purpose, kind: "given", noticeId: notice.id, channel: "parent_path" });
      audit("child_created", sub, leadId);
      return ok({ status: "created", enquiry_ref: ref, lead_id: leadId });
    }
    case "svc_turning18_claim_start": {
      const c = fp.children.find((x) => x.ref === String(args.p_enquiry_ref).toUpperCase() && x.dob === String(args.p_dob) && x.case?.status === "open" && x.handedTo === null);
      if (!c?.case) return ok({ status: "not_found" });
      if (fp.parents.has(sub) || st.enquiries.some((e) => e.userId === sub) || fp.children.some((x) => (x.handedTo ?? x.ownerId) === sub)) return ok({ status: "has_profile" });
      if (c.case.claimant && c.case.claimant !== sub) return ok({ status: "taken" });
      c.case.claimant = sub;
      c.case.claimantContact = String(args.p_contact_masked);
      c.case.sealedMask = null;
      audit("claim_started", sub, c.leadId);
      return ok({ status: "started", claim_status: c.case.status, lead_id: c.leadId });
    }
    case "svc_turning18_claim_seal": {
      const c = fp.children.find((x) => x.case?.claimant === sub && x.handedTo === null);
      if (!c?.case) return ok({ status: "not_started" });
      c.case.sealedMask = String(args.p_phone_masked ?? args.p_email_masked ?? "");
      return ok({ status: "sealed" });
    }
    case "svc_turning18_request_recovery": {
      const c = fp.children.find((x) => x.case?.claimant === sub && x.handedTo === null);
      if (!c?.case) return ok({ status: "not_started" });
      c.case.status = "recovery";
      c.case.requestedAt = new Date().toISOString();
      audit("recovery_requested", sub, c.leadId);
      return ok({ status: "requested" });
    }
    case "svc_turning18_claim_digilocker": {
      const c = fp.children.find((x) => x.case?.claimant === sub && x.handedTo === null);
      if (!c?.case) return ok({ status: "not_started" });
      // A match is the name and the date of birth on the profile, both. Then it moves at once, with no staff step.
      const norm = (v: string): string => v.trim().toLowerCase().replace(/\s+/g, " ");
      if (c.dob !== String(args.p_dob) || norm(String(args.p_name)) !== norm(`${c.firstName} ${c.lastName}`)) return ok({ status: "no_match" });
      handOver(c, sub);
      audit("claim_digilocker_matched", sub, c.leadId);
      return ok({ status: "claimed" });
    }
    default:
      return null;
  }
}

/** The signed-in account's functions. `null` means this module does not know the name. */
export function accountParentRpc(st: State, name: string, args: Record<string, unknown>, who: Caller): Answer | null {
  switch (name) {
    case "my_profiles":
      return ok(myProfiles(st, who.sub));
    case "linked_profile": {
      const c = fp.children.find((x) => x.leadId === args.p_lead_id && x.formerParent === who.sub);
      if (!c) return ok({ granted: false, code: "no_access" });
      return ok({ granted: true, first_name: c.firstName, last_name: c.lastName, enquiry_ref: c.ref, fees_due: [], payments: [], offers: [], ...st.apply.linked[c.leadId] });
    }
    case "remove_parent_link": {
      const c = fp.children.find((x) => x.leadId === args.p_lead_id && x.handedTo === who.sub);
      if (!c) return ok({ removed: false, code: "no_access" });
      const had = c.formerParent !== null;
      c.formerParent = null;
      return ok({ removed: had, code: had ? "ok" : "none" });
    }
    case "withdraw_consent": {
      // A parent withdraws for a child they own. Anything else is the adult enquiry's, which the caller answers.
      const c = fp.children.find((x) => x.leadId === args.p_lead_id && x.ownerId === who.sub && x.handedTo === null);
      if (!c) return null;
      const last = [...st.consents].reverse().find((x) => x.leadId === c.leadId && x.purpose === args.p_purpose);
      if (!last || last.kind === "withdrawn") return ok({ status: "not_given" });
      st.consents.push({ leadId: c.leadId, purpose: last.purpose, kind: "withdrawn", noticeId: last.noticeId, channel: "portal", at: new Date().toISOString() });
      audit("consent_withdrawn_by_parent", who.sub, c.leadId);
      return ok({ status: "withdrawn", purpose: last.purpose });
    }
    case "give_consent": {
      const c = fp.children.find((x) => x.leadId === args.p_lead_id && x.handedTo === who.sub);
      if (!c || !isAdultOn(c.dob, isoToday())) return ok({ status: "denied" });
      const notice = st.notices.find((n) => n.id === args.p_notice_id);
      const current = notice && st.notices.filter((n) => n.language === notice.language).every((n) => n.version <= notice.version);
      if (!notice || !current) return ok({ status: "notice_changed" });
      const purposes = (args.p_purposes as string[]) ?? [];
      if (purposes.length === 0) return ok({ status: "nothing_chosen" });
      for (const purpose of purposes) st.consents.push({ leadId: c.leadId, purpose, kind: "given", noticeId: notice.id, channel: "portal" });
      audit("consent_given_by_student", who.sub, c.leadId);
      return ok({ status: "given" });
    }
    default:
      return null;
  }
}

// One step: the student owns the profile, the parent keeps a name and a reference, old consents are retired, the parent is told.
function handOver(c: Child, student: string): void {
  c.handedTo = student;
  // The profile's contact becomes the one the student proved with the code, and the parent's leaves it.
  if (c.case?.sealedMask) c.contactMasked = c.case.sealedMask;
  c.formerParent = c.ownerId;
  c.superseded = true;
  c.handedOverAt = new Date().toISOString();
  if (c.case) c.case.status = "handed_over";
  fp.told.push({ to: c.ownerId, leadId: c.leadId, kind: "handover_done" });
}

const mayRecord = (roles: string[]): boolean => roles.some((r) => r === "CNS" || r === "TL" || r === "DIR");
const mayApprove = (roles: string[]): boolean => roles.some((r) => r === "TL" || r === "DIR");

/** The staff functions for the identity check and the path setting. Staff only, second factor required. */
export function staffParentRpc(st: State, name: string, args: Record<string, unknown>, who: Caller): Answer | null {
  switch (name) {
    case "parent_path_settings":
      if (!who.roles.includes("ADM")) return denied("setup.manage required");
      return ok({ signoff_ref: fp.path.signoff, digilocker_ref: fp.path.digilocker, set_at: null, ...pathState() });
    case "set_parent_path": {
      if (!who.roles.includes("ADM")) return ok({ status: "denied" });
      const sign = String(args.p_signoff_ref ?? "").trim() || null;
      const dl = String(args.p_digilocker_ref ?? "").trim() || null;
      if (dl && !sign) return ok({ status: "sign_off_required" });
      fp.path = { signoff: sign, digilocker: dl };
      audit("parent_path_set", who.sub, null);
      return ok({ status: "saved", ...pathState() });
    }
    case "list_identity_checks": {
      if (!mayRecord(who.roles)) return denied("identity.record required");
      return ok(
        fp.children.filter((c) => c.case?.status === "recovery" && c.handedTo === null).map((c) => ({
          case_id: c.leadId, enquiry_ref: c.ref, first_name: c.firstName, last_name: c.lastName, dob: c.dob, claimant_contact: c.case!.claimantContact, requested_at: c.case!.requestedAt,
          recorded: c.case!.recorded ? { method: c.case!.recorded.method, document_type: c.case!.recorded.documentType, at: c.case!.recorded.at, by_me: c.case!.recorded.by === who.sub } : null,
          can_record: c.case!.recorded === null, can_approve: c.case!.recorded !== null && c.case!.recorded.by !== who.sub && mayApprove(who.roles),
        })),
      );
    }
    case "record_identity_check": {
      if (!mayRecord(who.roles)) return ok({ status: "denied" });
      const c = fp.children.find((x) => x.leadId === args.p_case_id);
      if (!c?.case || c.case.status !== "recovery") return ok({ status: "not_in_recovery" });
      if (c.case.recorded) return ok({ status: "already_recorded" });
      c.case.recorded = { method: String(args.p_method), documentType: String(args.p_document_type), at: new Date().toISOString(), by: who.sub ?? "" };
      audit("identity_check_recorded", who.sub, c.leadId);
      return ok({ status: "recorded" });
    }
    case "approve_identity_check": {
      if (!mayApprove(who.roles)) return ok({ status: "denied" });
      const c = fp.children.find((x) => x.leadId === args.p_case_id);
      if (!c?.case?.recorded || c.case.status !== "recovery") return ok({ status: "nothing_to_approve" });
      if (c.case.recorded.by === who.sub) return ok({ status: "same_person" });
      handOver(c, c.case.claimant ?? "");
      audit("identity_check_approved", who.sub, c.leadId);
      return ok({ status: "approved" });
    }
    case "reject_identity_check": {
      if (!mayApprove(who.roles)) return ok({ status: "denied" });
      const c = fp.children.find((x) => x.leadId === args.p_case_id);
      if (!c?.case || c.case.status !== "recovery") return ok({ status: "nothing_to_reject" });
      c.case.status = "open";
      c.case.recorded = null;
      c.case.requestedAt = null;
      // As the real function does: the claim stays the student's, with her sealed contact, so she can ask again.
      audit("identity_check_rejected", who.sub, c.leadId);
      return ok({ status: "rejected" });
    }
    default:
      return null;
  }
}

/** A spec's tool: the daily job's effect for one child, so the spec need not wait eighteen years. */
/** The child takes over their own profile at 18: the parent keeps a name and a reference. */
export function takenOver(leadId: string): boolean {
  const c = fp.children.find((x) => x.leadId === leadId);
  if (!c) return false;
  c.handedTo = `handed-${leadId}`;
  c.formerParent = c.ownerId;
  return true;
}

export function turnEighteen(leadId: string): boolean {
  const c = fp.children.find((x) => x.leadId === leadId);
  if (!c) return false;
  c.dob = yearsAgo(18, 3);
  c.case = { status: "open", windowEndsOn: plusDays(30), claimant: null, claimantContact: null, sealedMask: null, requestedAt: null, recorded: null };
  fp.told.push({ to: c.ownerId, leadId: c.leadId, kind: "turning18_notice" });
  return true;
}

/** A spec's tool: the college records its sign-off, as Setup does. */
export function setPath(signoff: string | null, digilocker: string | null): void {
  fp.path = { signoff, digilocker };
}
