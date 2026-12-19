import { openSession, type SessionData } from "@newage/core/auth";
import { PARENT_PURPOSES, type ParentPurpose, type ParentRelation } from "@newage/core/parent";
import { baseConfig } from "./config";
import { nowSeconds, SESSION_COOKIE } from "./session-server";
import { openValue } from "./signed";

// What travels between the steps of the parent-led start and the student's claim. Each value is a short-lived, sealed
// (encrypted) cookie that only this server can read; none of it is put in an address. Nothing about a child is written
// to the database until the last step, so the child's details are never kept anywhere but the form in front of the parent.
//
//   na_par   after the parent asked for a code: the contact the code went to, and the link's two random parts. Not trusted
//            for anything but showing the next page: the contact is only used once the code has proved it.
//   na_parc  after the code was right: which account, and the contact that code proved. Made only by the code step, bound
//            to the account, so a contact typed into a later form can never be paired with someone else's session.
//   na_parn  after the parent consented: the notice, the choices and the relation, for this one child.
//   na_clm   the student's claim: their own contact, the profile's reference and date of birth, until the code is right.
//   na_typf  after a refusal: the name or the reference that was typed, so the form is not emptied. Never in an address.
export const PARENT_COOKIE = "na_par";
export const PARENT_CONTACT_COOKIE = "na_parc";
export const PARENT_CONSENT_COOKIE = "na_parn";
export const CLAIM_COOKIE = "na_clm";
// The state of a DigiLocker round trip (NOT VERIFIED against the real service), bound to the account that started it.
export const TYPED_COOKIE = "na_typf";
export const PURPOSE_TYPED = "typed-form";
export const TYPED_SECONDS = 300;
export const DIGILOCKER_COOKIE = "na_dl";
export const PURPOSE_DIGILOCKER = "digilocker";
export const PARENT_SECONDS = 900;
export const PARENT_CONTACT_SECONDS = 3600;
export const PURPOSE_PARENT = "parent-start";
export const PURPOSE_PARENT_CONTACT = "parent-contact";
export const PURPOSE_PARENT_CONSENT = "parent-consent";
export const PURPOSE_CLAIM = "claim";

const text = (v: unknown): v is string => typeof v === "string";
const channelOf = (v: unknown): v is "sms" | "email" => v === "sms" || v === "email";
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null);

export type ParentKeep = { channel: "sms" | "email"; contact: string; linkRef: string | null; hint: string | null };
export type ParentContact = { sub: string; channel: "sms" | "email"; contact: string; linkRef: string | null };
export type TypedChild = { firstName: string; lastName: string; state: string; programmeId: string; dob: string; childPhone: string };
export type ParentConsent = { sub: string; noticeId: string; purposes: ParentPurpose[]; relation: ParentRelation; typed?: TypedChild };
/** What a refused form hands back to itself: a name (the adult check) or a reference (the claim), nothing more. */
export type Typed = { name?: string; ref?: string };
export type ClaimKeep = { channel: "sms" | "email"; contact: string; ref: string; dob: string };

export function isParentKeep(v: unknown): v is ParentKeep {
  const o = obj(v);
  return !!o && channelOf(o.channel) && text(o.contact) && (o.linkRef === null || text(o.linkRef)) && (o.hint === null || text(o.hint));
}
export function isParentContact(v: unknown): v is ParentContact {
  const o = obj(v);
  return !!o && text(o.sub) && channelOf(o.channel) && text(o.contact) && (o.linkRef === null || text(o.linkRef));
}
export function isParentConsent(v: unknown): v is ParentConsent {
  const o = obj(v);
  return (
    !!o && text(o.sub) && text(o.noticeId) && Array.isArray(o.purposes) && o.purposes.every((p) => PARENT_PURPOSES.includes(p as ParentPurpose)) &&
    (o.relation === "parent" || o.relation === "legal_guardian")
  );
}
export function readTyped(raw: string | undefined): Typed {
  const v = openValue<unknown>(raw, baseConfig().sessionSecret, PURPOSE_TYPED, nowSeconds());
  const o = obj(v);
  return { ...(o && text(o.name) ? { name: o.name.slice(0, 200) } : {}), ...(o && text(o.ref) ? { ref: o.ref.slice(0, 40) } : {}) };
}
export function isClaimKeep(v: unknown): v is ClaimKeep {
  const o = obj(v);
  return !!o && channelOf(o.channel) && text(o.contact) && text(o.ref) && text(o.dob);
}

/** The signed-in parent and the contact the code proved, or null when either is missing or they are not the same account. */
export function readParent(get: (name: string) => string | undefined): { session: SessionData; contact: ParentContact } | null {
  const cfg = baseConfig();
  const now = nowSeconds();
  const raw = get(SESSION_COOKIE);
  const opened = raw ? openSession(raw, cfg.sessionSecret, now) : null;
  const contact = openValue<unknown>(get(PARENT_CONTACT_COOKIE), cfg.sessionSecret, PURPOSE_PARENT_CONTACT, now);
  if (!opened?.ok || opened.session.kind !== "applicant" || !isParentContact(contact) || contact.sub !== opened.session.sub) return null;
  return { session: opened.session, contact };
}

export function readConsent(get: (name: string) => string | undefined, sub: string): ParentConsent | null {
  const v = openValue<unknown>(get(PARENT_CONSENT_COOKIE), baseConfig().sessionSecret, PURPOSE_PARENT_CONSENT, nowSeconds());
  return isParentConsent(v) && v.sub === sub ? v : null;
}

/** A link's random part and programme hint, checked for the shape the link has; anything else is no link. */
export const linkRefOf = (v: string | null | undefined): string | null => (v && /^[0-9a-f]{16}$/.test(v) ? v : null);
export const hintOf = (v: string | null | undefined): string | null => (v && /^[a-z0-9-]{1,63}$/.test(v) ? v : null);
