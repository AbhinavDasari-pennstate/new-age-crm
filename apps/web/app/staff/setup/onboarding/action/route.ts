import { ApiError } from "@newage/core/auth";
import { containsAadhaar } from "@newage/core/aadhaar";
import type { NextRequest, NextResponse } from "next/server";
import { raisedCode, staffPost } from "../../../../../lib/staff-route";

// The onboarding checklist (R1-M13): the signed processing agreement, the DLT reference, billing in INR, the CERT-In contact and the sub-processor register.
// The database decides who may (setup.manage, with a second factor) and what is missing; this checks the shape of the form and turns each result into a code.
const HERE = "/staff/setup/onboarding";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type Reply = { code?: string; missing?: string[] } & Record<string, unknown>;

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const intent = c.get("intent");
    const fail = (code: string) => c.go(HERE, { error: code });
    try {
      if (intent === "agreement") {
        const signed = c.get("signed_on");
        if (!DAY.test(signed)) return fail("bad_date");
        const hours = /^\d$/.test(c.get("hours")) ? Number(c.get("hours")) : null;
        if (hours === null) return fail("bad_hours");
        const typed = [c.get("version"), c.get("college_signatory"), c.get("processor_signatory"), c.get("file_key")];
        if (typed.some(containsAadhaar)) return fail("has_aadhaar");
        const r = await c.call<Reply & { recorded?: boolean }>("record_processing_agreement", {
          p_version: c.get("version"), p_signed_on: signed, p_college_signatory: c.get("college_signatory"), p_processor_signatory: c.get("processor_signatory"), p_breach_notice_hours: hours, p_file_key: c.get("file_key"),
        });
        return r.recorded ? c.go(HERE, { done: "agreement" }) : fail(r.code ?? "failed");
      }
      if (intent === "finish") {
        const r = await c.call<Reply & { finished?: boolean }>("finish_onboarding");
        if (r.finished) return c.go(HERE, { done: "finished" });
        return c.go(HERE, { error: r.code ?? "failed", ...(Array.isArray(r.missing) ? { keep: { missing: r.missing.join(",") } } : {}) });
      }
      const item = { dlt: "dlt", waba: "waba_inr", cert: "cert_in_contact", subs: "sub_processors" }[intent];
      if (!item) return fail("bad_input");
      const value = c.get("value");
      if (intent === "cert" && value !== "" && !ID.test(value)) return fail("bad_staff");
      // A staff id is a UUID, whose digits can look like a number to the detector: only typed text is checked.
      if (intent !== "cert" && containsAadhaar(value)) return fail("has_aadhaar");
      const r = await c.call<Reply & { saved?: boolean }>("set_onboarding_item", { p_item: item, p_value: value });
      return r.saved ? c.go(HERE, { done: "saved" }) : fail(r.code ?? "failed");
    } catch (e) {
      if (e instanceof ApiError) return fail(raisedCode(e));
      throw e;
    }
  });
}
