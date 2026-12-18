import { createHmac } from "node:crypto";
import type { Envelope } from "./envelope";
import type { KeyProvider } from "./keys";

// What the intake path stores for a phone number or an email address (blueprint 2.4, 4.4): the value encrypted into
// lead_contact, a keyed blind index and a masked copy into leads. The blind index lets a duplicate be found without
// the value; the mask is what a list shows. Neither is the value.

// ---- normalisation --------------------------------------------------------------------------------------------------------

const INDIA_MOBILE = /^[6-9]\d{9}$/;

/** E.164 for an Indian mobile number in any usual spelling, or for a foreign number written with its country code. Null otherwise. */
export function normalisePhone(raw: string): string | null {
  const s = raw.trim();
  if (!/^[+\d\s().-]+$/.test(s)) return null;
  let d = s.replace(/[^\d+]/g, "");
  if (d.startsWith("00")) d = "+" + d.slice(2);
  if (d.startsWith("+")) {
    const n = d.slice(1);
    if (!/^\d+$/.test(n)) return null;
    if (n.startsWith("91")) return INDIA_MOBILE.test(n.slice(2)) && n.length === 12 ? "+" + n : null;
    return n.length >= 8 && n.length <= 15 ? "+" + n : null;
  }
  if (!/^\d+$/.test(d)) return null;
  if (d.length === 10 && INDIA_MOBILE.test(d)) return "+91" + d;
  if (d.length === 11 && d.startsWith("0") && INDIA_MOBILE.test(d.slice(1))) return "+91" + d.slice(1);
  if (d.length === 12 && d.startsWith("91") && INDIA_MOBILE.test(d.slice(2))) return "+" + d;
  return null;
}

export function normaliseEmail(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(s) ? s : null;
}

// ---- masks ----------------------------------------------------------------------------------------------------------------

/** 98xxxxxx21: the first two and last two digits. A number with fewer than six digits is hidden whole. */
export function maskPhone(raw: string): string {
  const e164 = normalisePhone(raw);
  const plus = e164 !== null && !e164.startsWith("+91") ? "+" : "";
  const digits = e164 ? (e164.startsWith("+91") ? e164.slice(3) : e164.slice(1)) : raw.replace(/\D/g, "");
  if (digits.length < 6) return "x".repeat(digits.length);
  return plus + digits.slice(0, 2) + "x".repeat(digits.length - 4) + digits.slice(-2);
}

/** p***@g***.com: the first letter of each part and the last label of the domain. */
export function maskEmail(raw: string): string {
  const s = raw.trim().toLowerCase();
  const at = s.lastIndexOf("@");
  if (at < 1) return "***";
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  const head = `${local[0]}***@${domain[0] ?? ""}***`;
  return dot > 0 ? `${head}${domain.slice(dot)}` : head;
}

// ---- blind index ----------------------------------------------------------------------------------------------------------

/**
 * HMAC-SHA256 of the normalised value under a per-college key, base64url. Equal values index equal, so a lookup by
 * phone or email works on the index; without the key the index cannot be recomputed, so a leaked index of a ten digit
 * phone number cannot be reversed by trying all of them. The key is a KMS data key kept wrapped in the app's secrets
 * (BLIND_INDEX_KEY_WRAPPED) and unwrapped once at start.
 */
export class BlindIndexer {
  private constructor(private readonly key: Buffer) {}

  static async fromWrapped(provider: KeyProvider, college: string, wrapped: Buffer): Promise<BlindIndexer> {
    return new BlindIndexer(await provider.decryptDataKey(wrapped, { college, purpose: "blind-index" }));
  }

  private mac(field: "phone" | "email", value: string): string {
    return createHmac("sha256", this.key).update(`${field}|${value}`).digest("base64url");
  }

  phone(raw: string): string | null {
    const n = normalisePhone(raw);
    return n === null ? null : this.mac("phone", n);
  }

  email(raw: string): string | null {
    const n = normaliseEmail(raw);
    return n === null ? null : this.mac("email", n);
  }
}

// ---- store and reveal ------------------------------------------------------------------------------------------------------

export type ContactInput = { phone?: string | null; email?: string | null; altPhone?: string | null };

export type ProtectedContact = {
  /** Columns of app.lead_contact. */
  leadContact: { phone_enc: Buffer | null; email_enc: Buffer | null; alt_phone_enc: Buffer | null };
  /** Columns of app.leads. */
  leads: { phone_bidx: string | null; phone_masked: string | null; email_bidx: string | null; email_masked: string | null };
};

const present = (v: string | null | undefined): string | null => (v && v.trim() !== "" ? v.trim() : null);

/** The values to store for one lead. The encryption is bound to the lead's id: the ciphertext opens only for that lead. */
export async function protectContact(env: Envelope, bidx: BlindIndexer, leadId: string, c: ContactInput): Promise<ProtectedContact> {
  const phone = present(c.phone);
  const email = present(c.email);
  const alt = present(c.altPhone);
  const enc = (v: string | null, field: string) => (v === null ? Promise.resolve(null) : env.encrypt(v, { field, subjectId: leadId }));
  const [phone_enc, email_enc, alt_phone_enc] = await Promise.all([enc(phone, "phone"), enc(email, "email"), enc(alt, "alt_phone")]);
  return {
    leadContact: { phone_enc, email_enc, alt_phone_enc },
    leads: {
      phone_bidx: phone === null ? null : bidx.phone(phone),
      phone_masked: phone === null ? null : maskPhone(phone),
      email_bidx: email === null ? null : bidx.email(email),
      email_masked: email === null ? null : maskEmail(email),
    },
  };
}

/** PostgREST renders bytea as text: a backslash, an x and hex. */
export function fromPgBytea(text: string): Buffer {
  if (!/^\\x([0-9a-fA-F]{2})*$/.test(text)) throw new Error("not a PostgreSQL bytea in hex form");
  return Buffer.from(text.slice(2), "hex");
}

export type RevealResult = { granted: true; value: string } | { granted: false; code: string };

/** api.reveal's answer, as one row. `ciphertext` is bytea text or null. */
export type RevealRpc = (field: string, subjectId: string, reason: string) => Promise<{ granted: boolean; code: string; ciphertext: string | null }>;

/** Ask the database for the ciphertext (which checks the right, the reason and the daily limit and writes the audit row), then decrypt it here. */
export async function revealContact(env: Envelope, rpc: RevealRpc, field: "phone" | "email" | "alt_phone", leadId: string, reason: string): Promise<RevealResult> {
  const r = await rpc(field, leadId, reason);
  if (!r.granted || r.ciphertext === null) return { granted: false, code: r.code };
  return { granted: true, value: await env.decrypt(fromPgBytea(r.ciphertext), { field, subjectId: leadId }) };
}
