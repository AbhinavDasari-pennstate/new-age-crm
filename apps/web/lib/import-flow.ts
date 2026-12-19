import { protectContact } from "@newage/core/crypto";
import type { CheckDeps, ConsentBasis, CreateResult } from "@newage/core/imports";
import { randomUUID } from "node:crypto";
import { contactCrypto } from "./leads-crypto";
import type { StaffPost } from "./staff-route";

// The pieces the import routes share: what the dry run needs from the server (the college's keys, the programme list, the question
// "which of these contacts are already leads"), and the one lead write.

const CHUNK = 5000; // api.existing_contacts takes at most this many of each

/** Of these blind indexes, the ones that already belong to a lead. The database takes and gives indexes only. */
export async function knownContacts(c: StaffPost, b: { phone: string[]; email: string[] }): Promise<{ phone: string[]; email: string[] }> {
  const out = { phone: [] as string[], email: [] as string[] };
  for (let i = 0; i < Math.max(b.phone.length, b.email.length); i += CHUNK) {
    const r = await c.call<{ phone: string[]; email: string[] } | null>("existing_contacts", { p_phone_indexes: b.phone.slice(i, i + CHUNK), p_email_indexes: b.email.slice(i, i + CHUNK) });
    if (!r) throw new Error("existing_contacts refused");
    out.phone.push(...r.phone);
    out.email.push(...r.email);
  }
  return out;
}

export async function checkDeps(c: StaffPost, basis: ConsentBasis): Promise<CheckDeps> {
  const x = await contactCrypto();
  const programmes = await c.call<{ id: string; name: string }[]>("list_programmes");
  return {
    today: new Date(),
    basis,
    programmes: programmes.map((p) => ({ id: p.id, name: p.name })),
    protect: (leadId, contact) => protectContact(x.env, x.bidx, leadId, contact),
    newId: randomUUID,
    known: (b) => knownContacts(c, b),
  };
}

/** One lead, made the way any lead is: through api.create_lead, so the duplicate pairs, the reference and the assignment rules all apply. */
export const createOne = (c: StaffPost) => async (args: Record<string, unknown>): Promise<CreateResult> => {
  const r = await c.call<{ created: boolean; id?: string; code?: string }>("create_lead", args);
  return r.created && r.id ? { created: true, id: r.id } : { created: false, code: r.code ?? "failed" };
};
