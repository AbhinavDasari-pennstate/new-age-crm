import { ApiError } from "@newage/core/auth";

// The staff identity check at 18 (blueprint 7.0 "Turning 18", C-2). A counsellor looked at an identity document, in person or on a
// video call, and records which kind and how. The two lists are the same ones the database holds and enforces; there is no
// field anywhere that could take a document number.
export const METHODS = ["in_person", "video_call"] as const;
export const DOCUMENT_TYPES = ["aadhaar_card", "passport", "driving_licence", "voter_id", "pan_card", "school_id", "other_government_id"] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type CheckAction = { fn: string; args: Record<string, unknown>; done: string };

export function parseCheckAction(form: FormData): CheckAction | { error: string } {
  const get = (k: string): string => String(form.get(k) ?? "").trim();
  if (!UUID.test(get("case_id"))) return { error: "bad_input" };
  const p_case_id = get("case_id");
  switch (get("action")) {
    case "record":
      return (METHODS as readonly string[]).includes(get("method")) && (DOCUMENT_TYPES as readonly string[]).includes(get("document_type"))
        ? { fn: "record_identity_check", args: { p_case_id, p_method: get("method"), p_document_type: get("document_type") }, done: "recorded" }
        : { error: "bad_input" };
    case "approve":
      return { fn: "approve_identity_check", args: { p_case_id }, done: "approved" };
    case "reject":
      return { fn: "reject_identity_check", args: { p_case_id }, done: "rejected" };
    default:
      return { error: "bad_input" };
  }
}

/** What the database answered, as a short code for the address. The page turns it into a sentence. */
export function checkOutcome(answer: { status?: unknown } | null, done: string): string {
  const s = answer?.status;
  if (s === done) return `done=${done}`;
  if (s === "same_person" || s === "denied" || s === "nothing_to_approve" || s === "nothing_to_reject" || s === "not_in_recovery" || s === "already_recorded") return `error=${s}`;
  return "error=failed";
}

export function checkErrorCode(e: unknown): string {
  if (e instanceof ApiError && e.code === "42501") return "forbidden";
  if (e instanceof ApiError && e.code === "22023") return "bad_input";
  return "failed";
}
