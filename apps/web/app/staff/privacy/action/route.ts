import { ApiError, decodeClaims } from "@newage/core/auth";
import { isEnquiryRef } from "@newage/core/privacy";
import type { NextRequest, NextResponse } from "next/server";
import { otpConfig, requestIp } from "../../../../lib/config";
import { OUTCOMES_BY_KIND } from "../../../../lib/privacy-copy";
import { sealRequestText } from "../../../../lib/privacy-crypto";
import { dpoFooter, IDENTIFIED_COOKIE, IDENTIFIED_PURPOSE, IDENTIFIED_SECONDS, isIdentified, privacyIdentifier, serviceCall } from "../../../../lib/privacy-server";
import type { RequestRow } from "../../../../lib/privacy-api";
import { aalOf, nowSeconds, setShortCookie } from "../../../../lib/session-server";
import { openValue, sealValue } from "../../../../lib/signed";
import { raisedCode, staffPost, type StaffPost } from "../../../../lib/staff-route";

// Every form on the DPO's pages (R1-M12). One route, one intent a form: identify a person, record their request, answer it, correct a
// profile, send an erasure for the second approval, place or lift a legal hold, set a retention period, approve or refuse an erasure.
// The database decides who may; this route only turns a form into the call and a result into a code on the way back.
const NEW = "/staff/privacy/new";
const HOME = "/staff/privacy";
const KINDS = ["access", "correction", "erasure", "grievance", "nomination"];
const REF = /^NA-\d{2}-\d{6}$/;

type Reply = { code?: string } & Record<string, unknown>;

async function requestById(c: StaffPost, id: string): Promise<RequestRow | null> {
  const rows = await c.call<RequestRow[]>("list_privacy_requests", { p_status: null, p_limit: 1, p_id: id });
  return Array.isArray(rows) ? (rows[0] ?? null) : null;
}

/** How long to wait, in whole minutes, as a number in the address: the page words it. */
const minutes = (seconds: number): number => Math.max(1, Math.ceil(seconds / 60));

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const intent = c.get("intent");
    const actor = decodeClaims(c.session.accessToken).sub;
    const at = (id: string): string => `${HOME}/${id}`;
    const done = (path: string, code: string) => c.go(path, { done: code });
    const fail = (path: string, code: string) => c.go(path, { error: code });
    const refused = (path: string, r: Reply, fallback = "failed") => fail(path, typeof r.code === "string" ? r.code : fallback);
    try {
      // ---- identifying a person ------------------------------------------------------------------------------------------
      if (intent === "identify_start" || intent === "identify_check" || intent === "identify_reset") {
        if (intent === "identify_reset") {
          const res = c.go(NEW);
          setShortCookie(res, IDENTIFIED_COOKIE, "", 0, "/staff/privacy", c.cfg);
          return res;
        }
        // The code goes to a person's phone or email, so only a session at the second factor may ask for one.
        if (!actor || aalOf(c.session) !== "aal2") return fail(NEW, "mfa_required");
        const ids = await privacyIdentifier(otpConfig());
        if (intent === "identify_start") {
          const ref = c.get("ref").toUpperCase();
          if (!REF.test(ref) || !isEnquiryRef(ref)) return fail(NEW, "unknown");
          const r = await ids.start(actor, ref, requestIp(req.headers, c.cfg.trustedHops));
          if (r.status === "rate_limited" || r.status === "locked") return c.go(`${NEW}?wait=${minutes(r.retryAfterSeconds)}`, { error: r.status });
          if (r.status !== "sent") return fail(NEW, r.status);
          const res = done(NEW, "code_sent");
          setShortCookie(res, IDENTIFIED_COOKIE, sealValue({ actor, ref, step: "code", masked: r.masked }, c.cfg.sessionSecret, IDENTIFIED_PURPOSE, nowSeconds() + IDENTIFIED_SECONDS), IDENTIFIED_SECONDS, "/staff/privacy", c.cfg);
          return res;
        }
        const held = openValue<unknown>(req.cookies.get(IDENTIFIED_COOKIE)?.value, c.cfg.sessionSecret, IDENTIFIED_PURPOSE, nowSeconds());
        if (!isIdentified(held) || held.actor !== actor || held.step !== "code") return fail(NEW, "expired");
        const r = await ids.finish(actor, held.ref, c.get("code"));
        if (r.status === "locked") return c.go(`${NEW}?wait=${minutes(r.retryAfterSeconds)}`, { error: "locked" });
        if (r.status !== "identified") return fail(NEW, "wrong_code");
        const res = done(NEW, "identified");
        setShortCookie(res, IDENTIFIED_COOKIE, sealValue({ actor, ref: held.ref, step: "ok", leadId: r.leadId }, c.cfg.sessionSecret, IDENTIFIED_PURPOSE, nowSeconds() + IDENTIFIED_SECONDS), IDENTIFIED_SECONDS, "/staff/privacy", c.cfg);
        return res;
      }

      // ---- recording the request of the person who was identified ----------------------------------------------------------
      if (intent === "create_request") {
        const held = openValue<unknown>(req.cookies.get(IDENTIFIED_COOKIE)?.value, c.cfg.sessionSecret, IDENTIFIED_PURPOSE, nowSeconds());
        if (!isIdentified(held) || held.actor !== actor || held.step !== "ok") return fail(NEW, "expired");
        const kind = c.get("kind");
        if (!KINDS.includes(kind)) return fail(NEW, "bad_kind");
        if (c.get("details").length > 4000) return fail(NEW, "too_long");
        const sealed = await sealRequestText(held.leadId, c.get("details"));
        const r = await serviceCall<Reply & { created?: boolean; request_id?: string }>(otpConfig(), "svc_create_privacy_request", { p_actor: actor, p_lead_id: held.leadId, p_kind: kind, p_details_enc: sealed });
        if (!r.created || !r.request_id) return refused(NEW, r);
        const res = done(at(r.request_id), "created");
        setShortCookie(res, IDENTIFIED_COOKIE, "", 0, "/staff/privacy", c.cfg);
        return res;
      }

      // ---- one request ------------------------------------------------------------------------------------------------------
      const id = c.uuid("request");
      if (intent === "respond" || intent === "correct" || intent === "submit_erasure") {
        if (!id) return fail(HOME, "bad_input");
        const row = await requestById(c, id);
        if (!row) return fail(HOME, "unknown_request");
        const page = at(id);
        if (intent === "submit_erasure") {
          const r = await c.call<Reply & { submitted?: boolean }>("submit_erasure", { p_request_id: id });
          return r.submitted ? done(page, "submitted") : refused(page, r);
        }
        const reply = c.get("reply");
        if (reply.length > 4000) return fail(page, "too_long");
        const text = [reply, dpoFooter()].filter(Boolean).join("\n\n");
        const sealed = await sealRequestText(row.lead_id, text);
        if (intent === "respond") {
          const outcome = c.get("outcome");
          if (!(OUTCOMES_BY_KIND[row.kind] ?? []).includes(outcome)) return fail(page, "bad_outcome");
          const r = await c.call<Reply & { responded?: boolean }>("respond_privacy_request", { p_request_id: id, p_outcome: outcome, p_response_enc: sealed });
          return r.responded ? done(page, outcome === "refused" ? "refused" : "replied") : refused(page, r);
        }
        const fields: Record<string, string> = {};
        for (const k of ["first_name", "last_name", "state", "city"]) if (c.get(k) !== "") fields[k] = c.get(k);
        const r = await c.call<Reply & { corrected?: boolean }>("apply_correction", { p_request_id: id, p_fields: fields, p_response_enc: sealed });
        return r.corrected ? done(page, "corrected") : refused(page, r);
      }

      // ---- the director decides an erasure -------------------------------------------------------------------------------------
      if (intent === "decide") {
        const approve = c.get("decision") === "approve";
        if (!id || (c.get("decision") !== "approve" && c.get("decision") !== "refuse")) return fail("/staff/privacy/approvals", "bad_input");
        const r = await c.call<Reply & { decided?: boolean }>("decide_erasure", { p_request_id: id, p_approve: approve });
        // A director's refusal does not close the request: it goes back to the DPO, who replies to the person the usual way.
        return r.decided ? done("/staff/privacy/approvals", approve ? "approved" : "returned") : refused("/staff/privacy/approvals", r);
      }

      // ---- a legal hold --------------------------------------------------------------------------------------------------------
      if (intent === "hold" || intent === "lift") {
        const lead = c.uuid("lead");
        if (!lead || !id) return fail(HOME, "bad_input");
        const r = await c.call<Reply & { set?: boolean }>("set_legal_hold", { p_lead_id: lead, p_hold: intent === "hold" });
        return r.set ? done(at(id), intent === "hold" ? "hold" : "hold_lifted") : refused(at(id), r);
      }

      // ---- a retention period ----------------------------------------------------------------------------------------------------
      if (intent === "retention") {
        const rule = c.get("rule");
        const raw = c.get("days");
        const days = raw === "" ? null : Number(raw);
        if (!/^[a-z_]{3,60}$/.test(rule) || (days !== null && (!Number.isInteger(days) || days < 0 || days > 36500))) return fail("/staff/privacy/retention", "bad_input");
        const r = await c.call<Reply & { saved?: boolean }>("set_retention_period", { p_rule_key: rule, p_period_days: days });
        // A period under the floor comes back with what was typed, so the page can say which number was too short.
        const page = r.code === "below_floor" && days !== null ? `/staff/privacy/retention?tried=${days}` : "/staff/privacy/retention";
        return r.saved ? done("/staff/privacy/retention", "retention") : refused(page, r);
      }
      return fail(HOME, "bad_input");
    } catch (e) {
      if (e instanceof ApiError) return fail(HOME, raisedCode(e));
      throw e;
    }
  });
}
