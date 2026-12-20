"use server";

import { containsAadhaar } from "@newage/core/aadhaar";
import { rpc } from "@newage/core/auth";
import { revealContact, type RevealRpc } from "@newage/core/crypto";
import { baseConfig, ConfigError } from "../../../../lib/config";
import { contactCrypto } from "../../../../lib/leads-crypto";
import { requireStaff } from "../../../../lib/session-server";

export type RevealState = { field: string; value?: string; code?: string } | null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELDS = ["phone", "email", "alt_phone"] as const;
type Row = { granted: boolean; code: string; ciphertext: string | null };

// Show one contact value. With no reason it is the everyday read (api.read_contact: a counsellor on their own lead, a team
// leader on the team's, a tele-caller's phone). With a reason it is api.reveal, which the administrator and the DPO use. The
// database checks the right and writes the audit row; the value is decrypted here and goes to the browser in this one answer.
export async function revealAction(_prev: RevealState, form: FormData): Promise<RevealState> {
  const session = await requireStaff();
  const lead = String(form.get("lead") ?? "");
  const field = FIELDS.find((f) => f === String(form.get("field") ?? ""));
  const reason = String(form.get("reason") ?? "").trim();
  if (!UUID.test(lead) || !field) return { field: "", code: "bad_input" };
  if (form.has("reason") && reason.length < 8) return { field, code: "reason_short" };
  if (containsAadhaar(reason)) return { field, code: "has_aadhaar" };
  try {
    const cfg = baseConfig();
    const call = async (fn: string, args: Record<string, unknown>): Promise<Row> => {
      const rows = await rpc<Row[]>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: session.accessToken }, fn, args);
      return rows[0] ?? { granted: false, code: "no_access", ciphertext: null };
    };
    const asked: RevealRpc = reason
      ? (f, id, why) => call("reveal", { p_field: f, p_subject_id: id, p_reason: why })
      : (f, id) => call("read_contact", { p_field: f, p_lead_id: id });
    const r = await revealContact((await contactCrypto()).env, asked, field, lead, reason);
    return r.granted ? { field, value: r.value } : { field, code: r.code };
  } catch (e) {
    return { field, code: e instanceof ConfigError ? "crypto" : "failed" };
  }
}
