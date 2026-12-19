import { maskEmail, maskPhone } from "../crypto/contact";
import type { AdultEnquiryOutcome, AdultEnquiryRow, ContactProtector, EnquiryWriter, ProtectedForDb } from "./service";

// For tests and the local run. Production code never imports this file.

/**
 * Deterministic stand-ins for a blind index and ciphertext: the same contact gives the same index. The mask is the real one
 * (maskPhone, maskEmail), because the database refuses a mask of any other shape.
 */
export class FakeContactProtector implements ContactProtector {
  calls: { leadId: string; contact: { phone?: string; email?: string } }[] = [];
  async protect(leadId: string, contact: { phone?: string; email?: string }): Promise<ProtectedForDb> {
    this.calls.push({ leadId, contact });
    const enc = (v: string | undefined): string | null => (v === undefined ? null : `\\x${Buffer.from(`enc:${leadId}:${v}`).toString("hex")}`);
    return {
      phone_bidx: contact.phone === undefined ? null : `bidx:${contact.phone}`, phone_masked: contact.phone === undefined ? null : maskPhone(contact.phone), phone_enc: enc(contact.phone),
      email_bidx: contact.email === undefined ? null : `bidx:${contact.email}`, email_masked: contact.email === undefined ? null : maskEmail(contact.email), email_enc: enc(contact.email),
    };
  }
}

/** The rules of app.svc_adult_enquiry_impl that matter to the service: one account per user, a contact belongs to one profile. */
export class InMemoryEnquiryWriter implements EnquiryWriter {
  rows: AdultEnquiryRow[] = [];
  outcome: AdultEnquiryOutcome["status"] | null = null;
  private refs = 0;
  async createAdultEnquiry(row: AdultEnquiryRow): Promise<AdultEnquiryOutcome> {
    if (this.outcome && this.outcome !== "created") return { status: this.outcome };
    const bidx = row.contact.phone_bidx ?? row.contact.email_bidx;
    if (this.rows.some((r) => r.userId === row.userId || (r.contact.phone_bidx ?? r.contact.email_bidx) === bidx)) return { status: "taken" };
    this.rows.push(row);
    this.refs += 1;
    return { status: "created", enquiryRef: `NA-27-${String(this.refs).padStart(6, "0")}`, leadId: row.leadId };
  }
}
