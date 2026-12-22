import { fromPgBytea } from "@newage/core/crypto";
import { contactCrypto } from "./leads-crypto";
import type { FieldResult, SaveValue } from "./apply-saver";
import { checkValue, isSealed } from "./apply-values";
import type { AppView, MyApplication } from "./apply-view";

// The server side of saving an application: values are checked and normalised, the sealed ones are encrypted under the
// profile's id and the field's name, and api.save_application_fields does the rest. Nothing here logs a value.

const aad = (leadId: string, key: string) => ({ field: `application.${key}`, subjectId: leadId });

/** The text as the bytea the api function takes: a backslash, an x and hex. */
export async function sealValue(leadId: string, key: string, text: string): Promise<string> {
  const { env } = await contactCrypto();
  return `\\x${(await env.encrypt(text, aad(leadId, key))).toString("hex")}`;
}

/** The text back, or null when it cannot be opened: the page then shows an empty box and says so. */
async function openValue(leadId: string, key: string, bytea: string): Promise<string | null> {
  try {
    const { env } = await contactCrypto();
    return await env.decrypt(fromPgBytea(bytea), aad(leadId, key));
  } catch {
    return null;
  }
}

/** Every stored value of a view in the clear, and the keys of the sealed ones that could not be opened. */
export async function openValues(view: AppView): Promise<{ values: Record<string, SaveValue>; unreadable: Set<string> }> {
  const values: Record<string, SaveValue> = {};
  const unreadable = new Set<string>();
  await Promise.all(
    view.sections.flatMap((s) => s.fields).map(async (f) => {
      if (f.sealed !== undefined) {
        const text = await openValue(view.application.lead_id, f.key, f.sealed);
        if (text === null) unreadable.add(f.key);
        else values[f.key] = text;
      } else if (f.value !== undefined) {
        // A box holds text: a mark of 0 is an answer, and no mark is an empty box.
        values[f.key] = typeof f.value === "string" ? f.value : f.value.map((r) => ({ name: r.name, marks: String(r.marks ?? ""), out_of: String(r.out_of ?? "") }));
      }
    }),
  );
  return { values, unreadable };
}

export type SaveAnswer = { saved: true; fields: Record<string, FieldResult> } | { saved: false; code: string };
type Call = <T>(fn: string, args?: Record<string, unknown>) => Promise<T>;

/** Saves the named values of a draft. `lead` is the profile the database gave; without it, it is asked for, never taken from the request. */
export async function saveValues(call: Call, application: string, raw: [string, unknown][], lead?: string): Promise<SaveAnswer> {
  const fields: Record<string, FieldResult> = {};
  const plain: Record<string, SaveValue> = {};
  const sealed: Record<string, SaveValue> = {};
  const redacted: Record<string, SaveValue> = {};
  const now = new Date();
  for (const [key, value] of raw) {
    const checked = checkValue(key, value, now);
    if (!checked.ok) {
      fields[key] = { ok: false, code: checked.code };
      continue;
    }
    if (checked.redacted) redacted[key] = checked.value;
    (isSealed(key) ? sealed : plain)[key] = checked.value;
  }
  if (Object.values(sealed).some((v) => v !== "")) {
    const leadId = lead ?? (await call<MyApplication[]>("my_applications")).find((a) => a.id === application)?.lead_id;
    if (!leadId) return { saved: false, code: "no_access" };
    for (const [key, value] of Object.entries(sealed)) if (value !== "") sealed[key] = await sealValue(leadId, key, value as string);
  }
  if (Object.keys(plain).length + Object.keys(sealed).length === 0) return { saved: true, fields };
  const answer = await call<SaveAnswer>("save_application_fields", { p_application_id: application, p_values: plain, p_sealed: sealed });
  if (!answer.saved) return { saved: false, code: answer.code };
  for (const [key, result] of Object.entries(answer.fields)) {
    const taken = redacted[key];
    // What is left after an Aadhaar number was taken out may not fit the field at all: the number is then the reason.
    fields[key] = taken === undefined ? result : result.ok ? { ok: true, value: taken } : { ok: false, code: "aadhaar" };
  }
  return { saved: true, fields };
}
