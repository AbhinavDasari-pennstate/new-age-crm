import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import { POST } from "./route";
import { POST as EXPORT } from "../export/route";

// The forms of the staff's payment pages: nothing a person typed goes into an address, and the file cannot run in a spreadsheet.
const ID = "11111111-1111-4111-8111-111111111111";
const post = (fields: Record<string, string>, path = "action") => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest(`https://app.test/staff/payments/${path}`, { method: "POST", body: form, headers: { origin: "https://app.test", cookie: staffCookie() } });
};
const where = (res: Response) => res.headers.get("location")!;

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const office = { intent: "record", number: "NA-A27-000007", application_id: ID, purpose: "application_fee", method: "dd", reference: "12", bank: "State Bank", received_on: "2026-12-30", note: "Brought by the father" };

describe("POST /staff/payments/action", () => {
  it("keeps a search number and a refused form out of the address, and names the box that was wrong", async () => {
    vi.stubGlobal("fetch", fakeFetch({ record_office_payment: { json: { status: "bad_input", payment_id: null } } }).fetch);
    const searched = await POST(post({ intent: "search", q: "NA-A27-000007", state: "paid" }));
    expect(where(searched)).toBe("https://app.test/staff/payments?state=paid&searched=1");
    const refused = await POST(post(office));
    expect(where(refused)).toBe("https://app.test/staff/payments/new?found=1&error=reference");
    const sealed = refused.headers.getSetCookie().join(" ");
    expect(sealed).toContain("na_payment_record=");
    expect(sealed).not.toMatch(/NA-A27|State Bank|father/);
    const found = await POST(post({ intent: "find", number: "NA-A27-000007" }));
    expect(where(found)).toBe("https://app.test/staff/payments/new?found=1");
  });

  it("sends no amount, ever, and passes the database's own code on", async () => {
    const f = fakeFetch({ record_office_payment: { json: { status: "reference_used", payment_id: null } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(where(await POST(post({ ...office, amount: "1", amount_paise: "1" })))).toContain("error=reference_used");
    expect(JSON.parse(f.calls[0]!.body)).toEqual({ p_application_id: ID, p_purpose: "application_fee", p_method: "dd", p_reference: "12", p_bank: "State Bank", p_received_on: "2026-12-30", p_note: "Brought by the father" });
  });

  it("goes to the payment after recording and after a check, with codes only", async () => {
    vi.stubGlobal("fetch", fakeFetch({ record_office_payment: { json: { status: "recorded", payment_id: ID } }, check_office_payment: { json: { status: "own" } }, close_payment_gap: { json: { status: "closed" } } }).fetch);
    expect(where(await POST(post(office)))).toBe(`https://app.test/staff/payments/${ID}?done=recorded`);
    expect(where(await POST(post({ intent: "check", payment_id: ID, ok: "1", note: "seen it" })))).toBe(`https://app.test/staff/payments/${ID}?error=own`);
    expect(where(await POST(post({ intent: "check", payment_id: ID, note: "seen it" })))).toBe("https://app.test/staff/payments?error=bad_input");
    expect(where(await POST(post({ intent: "close", gap_id: ID, note: "Returned by NEFT" })))).toBe("https://app.test/staff/payments/checks?done=closed");
  });
});

describe("POST /staff/payments/export", () => {
  const row = {
    application_number: "NA-A27-000007", receipt_number: "NA-R27-000001", purpose: "application_fee", channel: "online", method: "upi", amount_paise: 100_000, state: "paid",
    paid_at: "2026-12-30T05:00:00Z", settled_at: null, settlement_id: "=1+1", gateway_payment_id: "pay_x", returned_paise: null, returned_at: null, name: "Asha Rao", phone: "9876543210",
  };

  it("gives a file with no name, phone or email that a spreadsheet cannot run, never cached", async () => {
    const f = fakeFetch({ export_payments: { json: { granted: true, code: "ok", rows: [row], cut: false } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await EXPORT(post({ from: "2026-12-01", to: "2026-12-31" }, "export"));
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="payments-2026-12-01-to-2026-12-31.csv"');
    expect(res.headers.get("cache-control")).toContain("no-store");
    const text = await res.text();
    expect(text).toContain("'=1+1");
    expect(text).not.toMatch(/Asha|9876543210/);
    expect(JSON.parse(f.calls[0]!.body)).toEqual({ p_from: "2026-12-01", p_to: "2026-12-31" });
  });

  it("refuses a file that would be cut, and says why a file is refused", async () => {
    vi.stubGlobal("fetch", fakeFetch({ export_payments: { json: { granted: true, code: "ok", rows: [row], cut: true } } }).fetch);
    expect(where(await EXPORT(post({ from: "2026-12-01", to: "" }, "export")))).toBe("https://app.test/staff/payments?from=2026-12-01&error=too_many");
    vi.stubGlobal("fetch", fakeFetch({ export_payments: { json: { granted: false, code: "bad_input" } } }).fetch);
    expect(where(await EXPORT(post({}, "export")))).toBe("https://app.test/staff/payments?error=bad_range");
  });
});
