import { redactAadhaar } from "@newage/core/aadhaar";
import { fromPgBytea } from "@newage/core/crypto";
import { contactCrypto } from "./leads-crypto";

// What a person writes in a request, and what the DPO writes back, is kept encrypted like a note: under the profile's own id, so the
// ciphertext opens only for that profile. The database holds bytes it cannot read.
const FIELD = "request";

/** The text as the bytea the api functions take (a backslash, an x and hex), or null for no text. */
export async function sealRequestText(leadId: string, text: string): Promise<string | null> {
  // An Aadhaar number is never kept, even encrypted (blueprint C-4): a person or the DPO may have pasted one into a request.
  const t = redactAadhaar(text.trim()).text;
  if (t === "") return null;
  const { env } = await contactCrypto();
  return `\\x${(await env.encrypt(t, { field: FIELD, subjectId: leadId })).toString("hex")}`;
}

/** The text back, or null when there is none or it cannot be opened (a request that outlived its key is shown without its text). */
export async function openRequestText(leadId: string, bytea: string | null): Promise<string | null> {
  if (!bytea) return null;
  try {
    const { env } = await contactCrypto();
    return await env.decrypt(fromPgBytea(bytea), { field: FIELD, subjectId: leadId });
  } catch {
    return null;
  }
}
