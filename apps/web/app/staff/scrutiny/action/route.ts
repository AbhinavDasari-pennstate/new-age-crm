import { ApiError } from "@newage/core/auth";
import { DOCUMENT_TYPES } from "@newage/core/documents-client";
import type { NextRequest, NextResponse } from "next/server";
import { REJECTION_CODES, type Queue } from "../../../../lib/scrutiny";
import { staffPost, type StaffPost } from "../../../../lib/staff-route";

// The officer's forms: verify, reject, ask, drop and finish. The database decides and says what happened; only its answer
// becomes the line on the next page, as a short code. Nothing the officer wrote is ever put into an address.

const QUEUE = "/staff/scrutiny";
const oneOf = (allowed: readonly string[], v: string): string => (allowed.includes(v) ? v : "");

/** After asking or finishing: the same application if it still has something to do, else the oldest, else the queue. */
async function onward(c: StaffPost, application: string, keep: Record<string, string>, done: string): Promise<NextResponse> {
  let rows: { id: string }[];
  try {
    const q = await c.call<Queue>("scrutiny_queue", { p_filters: {}, p_limit: 200 });
    rows = q.granted ? q.rows : [];
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    // The action happened; only where to go next could not be read.
    return c.go(`${QUEUE}/${application}`, { keep, done });
  }
  if (rows.some((r) => r.id === application)) return c.go(`${QUEUE}/${application}`, { keep, done });
  const next = rows[0]?.id;
  return c.go(next ? `${QUEUE}/${next}` : QUEUE, { keep: { ...keep, last: "1" }, done });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const application = c.uuid("application_id");
    const intent = c.get("intent");
    const doc = oneOf(DOCUMENT_TYPES, c.get("doc"));
    if (!application) return c.go(QUEUE, { error: "failed" });
    const page = `${QUEUE}/${application}`;
    const here = (error: string, keep: Record<string, string> = {}) => c.go(page, { keep: { ...(doc ? { doc } : {}), ...keep }, error });
    /** The refusals every action can give. */
    const refused = (status: string) => (status === "closed" || status === "no_access" ? c.go(QUEUE, { error: status }) : here("failed"));
    try {
      if (intent === "verify" || intent === "reject") {
        const document = c.uuid("document_id");
        const expected = oneOf(["pending", "verified", "rejected"], c.get("expected"));
        if (!document || !expected || !doc) return here("failed");
        const reason = intent === "reject" ? oneOf(REJECTION_CODES, c.get("reason")) : "";
        if (intent === "reject" && !reason) return here("reason");
        const r = await c.call<{ status: string }>("decide_document", {
          p_document_id: document, p_decision: intent === "verify" ? "verified" : "rejected",
          p_reason_code: reason || null, p_note: intent === "reject" ? c.get("note") || null : null, p_expected: expected,
        });
        if (r.status === "verified" || r.status === "rejected") {
          const next = oneOf(DOCUMENT_TYPES, c.get("next"));
          // A rejection on a finished application opens its documents again, and the next page says so.
          const reopened = r.status === "rejected" && c.get("was") === "docs_verified";
          return c.go(page, { keep: { ...(next ? { doc: next } : {}), of: doc }, done: reopened ? "reopened" : r.status });
        }
        if (r.status === "changed" || r.status === "not_ready") return here(r.status);
        if (r.status === "bad_input") return here("words", { reason });
        if (r.status === "aadhaar") return here("aadhaar", { reason });
        return refused(r.status);
      }
      if (intent === "ask") {
        const types = c.form.getAll("types").filter((t): t is string => typeof t === "string" && (DOCUMENT_TYPES as readonly string[]).includes(t));
        if (types.length === 0) return here("tick");
        const r = await c.call<{ status: string; count?: number; message?: string }>("raise_deficiency", { p_application_id: application, p_types: types });
        if (r.status === "raised") return await onward(c, application, { n: String(r.count ?? 0), msg: r.message ?? "other" }, "asked");
        if (r.status === "nothing_new") return here("nothing_new");
        return r.status === "bad_input" ? here("tick") : refused(r.status);
      }
      if (intent === "drop" && doc) {
        const r = await c.call<{ status: string }>("drop_deficiency", { p_application_id: application, p_doc_type: doc });
        if (r.status === "dropped") return c.go(page, { keep: { doc, of: doc }, done: "dropped" });
        return r.status === "not_found" ? here("not_asked") : refused(r.status);
      }
      if (intent === "finish") {
        const r = await c.call<{ status: string }>("finish_scrutiny", { p_application_id: application });
        if (r.status === "finished") return await onward(c, application, {}, "finished");
        return r.status === "incomplete" ? here("incomplete") : refused(r.status);
      }
      return here("failed");
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      return here("failed");
    }
  });
}
