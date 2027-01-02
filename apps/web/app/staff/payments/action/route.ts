import { ApiError } from "@newage/core/auth";
import type { NextRequest, NextResponse } from "next/server";
import { badOfficeField, indiaDay, parsePaymentFilters, paymentsHref } from "../../../../lib/payments";
import { CHECK_FORM, GAP_FORM, keepTyped, PAYMENT_SEARCH, RECORD_FORM } from "../../../../lib/payments-server";
import { raisedCode, staffPost, type StaffPost } from "../../../../lib/staff-route";

// The forms of the staff's payment pages: search, record an office payment, check one and close a gap. The database decides everything; this
// carries what was typed and turns its answer into a code in the address. Nothing typed goes into an address.
const PAGE = "/staff/payments";

const search = (c: StaffPost): NextResponse => {
  const f = parsePaymentFilters((k) => c.get(k));
  return keepTyped(c.go(paymentsHref(f)), c.cfg, PAYMENT_SEARCH, c.session.sub, f.q ? { q: f.q } : null);
};

const find = (c: StaffPost): NextResponse => {
  const number = c.get("number").slice(0, 80);
  return keepTyped(c.go(`${PAGE}/new`, { keep: { found: "1" } }), c.cfg, RECORD_FORM, c.session.sub, number ? { number } : null);
};

async function record(c: StaffPost): Promise<NextResponse> {
  const v = {
    number: c.get("number").slice(0, 80), purpose: c.get("purpose"), method: c.get("method"), reference: c.get("reference").slice(0, 100),
    bank: c.get("bank").slice(0, 200), received_on: c.get("received_on"), note: c.get("note").slice(0, 600),
  };
  const application = c.uuid("application_id");
  const back = (error: string): NextResponse => keepTyped(c.go(`${PAGE}/new`, { error, keep: { found: "1" } }), c.cfg, RECORD_FORM, c.session.sub, v);
  if (!application) return back("failed");
  if (!v.purpose) return back("purpose");
  const today = indiaDay(new Date());
  const r = await c.call<{ status: string; payment_id: string | null }>("record_office_payment", {
    p_application_id: application, p_purpose: v.purpose, p_method: v.method || null, p_reference: v.reference || null, p_bank: v.bank || null,
    // A day that is not one would be a broken request, not a refusal: the database then says the form is wrong.
    p_received_on: /^\d{4}-\d{2}-\d{2}$/.test(v.received_on) && new Date(`${v.received_on}T00:00:00Z`).toJSON()?.startsWith(v.received_on) ? v.received_on : null,
    p_note: v.note || null,
  });
  if (r.status === "recorded" && r.payment_id) return keepTyped(c.go(`${PAGE}/${r.payment_id}`, { done: "recorded" }), c.cfg, RECORD_FORM, c.session.sub, null);
  return back(r.status === "bad_input" ? (badOfficeField(v, today) ?? "bad_input") : r.status);
}

async function check(c: StaffPost): Promise<NextResponse> {
  const id = c.uuid("payment_id");
  const ok = c.get("ok");
  if (!id || (ok !== "1" && ok !== "0")) return c.go(PAGE, { error: "bad_input" });
  const note = c.get("note").slice(0, 600);
  const r = await c.call<{ status: string }>("check_office_payment", { p_payment_id: id, p_ok: ok === "1", p_note: note || null });
  // no_seat is an answer too: the payment was checked, the seat was gone and the office returns the money.
  const done = r.status === "approved" || r.status === "refused" || r.status === "no_seat";
  return keepTyped(c.go(`${PAGE}/${id}`, done ? { done: r.status } : { error: r.status }), c.cfg, CHECK_FORM, c.session.sub, done || !note ? null : { id, note });
}

async function close(c: StaffPost): Promise<NextResponse> {
  const id = c.uuid("gap_id");
  if (!id) return c.go(`${PAGE}/checks`, { error: "bad_input" });
  const note = c.get("note").slice(0, 600);
  const r = await c.call<{ status: string }>("close_payment_gap", { p_id: id, p_note: note });
  const done = r.status === "closed";
  const res = done ? c.go(`${PAGE}/checks`, { done: "closed" }) : c.go(`${PAGE}/checks#gap-${id}`, { error: r.status, keep: { gap: id } });
  return keepTyped(res, c.cfg, GAP_FORM, c.session.sub, done || !note ? null : { id, note });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    try {
      switch (c.get("intent")) {
        case "search": return search(c);
        case "find": return find(c);
        case "record": return await record(c);
        case "check": return await check(c);
        case "close": return await close(c);
        default: return c.go(PAGE, { error: "bad_input" });
      }
    } catch (e) {
      if (e instanceof ApiError) return c.go(PAGE, { error: raisedCode(e) });
      throw e;
    }
  });
}
