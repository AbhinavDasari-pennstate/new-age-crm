import { describe, expect, it } from "vitest";
import { badOfficeField, feeState, figureRange, nights, paidElsewhere, parsePaymentFilters, parseRupees, paymentsCsv, paymentsHref, paymentView, type MyPayments, type Night } from "./payments";
import { money } from "./payments-copy";

// What the payer's pages make of the database's answers. The rule that matters: nothing says "due" or offers to pay for money the college
// already has, or is waiting for.
const view = (due: MyPayments["due"] = [], payments: MyPayments["payments"] = []): MyPayments => ({ granted: true, code: "ok", online: true, due, payments });
const due = (over: Partial<MyPayments["due"][number]> = {}): MyPayments["due"][number] => ({
  application_id: "a1", application_number: "NA-A27-000001", purpose: "application_fee", amount_paise: 100_000, due_at: null, code: "due", waiting: null, ...over,
});
const row = (over: Partial<MyPayments["payments"][number]> = {}): MyPayments["payments"][number] => ({
  id: "p1", application_number: "NA-A27-000001", purpose: "application_fee", amount_paise: 100_000, method: "upi", state: "paid", paid_at: "2027-01-01T05:00:00Z", receipt: "NA-R27-000001", ...over,
});
const app = { id: "a1", application_number: "NA-A27-000001" };

describe("money", () => {
  it("is whole rupees with Indian grouping and the sign", () => {
    expect(money(12_500_000, "en")).toBe("₹1,25,000");
    expect(money(100_000, "hi")).toBe("₹1,000");
  });
  it("shows paise only when there are any", () => {
    expect(money(100_050, "en")).toBe("₹1,000.50");
    expect(money(5, "en")).toBe("₹0.05");
  });
});

describe("feeState", () => {
  it("offers to pay only a fee that is due and may be paid online", () => {
    expect(feeState(view([due()]), app, "application_fee", true)).toBe("pay");
    expect(feeState(view([due()]), app, "application_fee", false)).toBe("ask");
  });
  it("never calls a fee due that is waited for", () => {
    expect(feeState(view([due({ waiting: "office" })]), app, "application_fee", true)).toBe("confirming");
    expect(feeState(view([due({ waiting: "gateway" })]), app, "application_fee", false)).toBe("confirming");
    expect(feeState(view([], [row({ state: "checking", receipt: null })]), app, "application_fee", true)).toBe("confirming");
  });
  it("says a settled fee is settled, though the application has not moved on", () => {
    expect(feeState(view([], [row({ purpose: "admission_fee" })]), app, "admission_fee", true)).toBe("paid");
    expect(feeState(view([], [row({ state: "waived", method: "waiver", receipt: null })]), app, "application_fee", true)).toBe("paid");
  });
  it("says nothing of a fee it does not find", () => {
    expect(feeState(view(), app, "application_fee", true)).toBe("none");
    expect(feeState(view([], [row({ application_number: "NA-A27-000009" })]), app, "application_fee", true)).toBe("none");
    expect(feeState(view([due({ application_id: "a2" })]), app, "application_fee", true)).toBe("none");
    expect(feeState(null, app, "application_fee", true)).toBe("unknown");
    expect(feeState({ ...view([due()]), granted: false }, app, "application_fee", true)).toBe("unknown");
  });
  it("tells an admission fee whose time has passed", () => {
    expect(feeState(view([due({ purpose: "admission_fee", code: "expired" })]), app, "admission_fee", true)).toBe("expired");
  });
});

describe("paymentView: one payment after coming back", () => {
  const open = { state: "open" as const, failed: false };
  it("shows a receipt whenever the payment has one", () => {
    expect(paymentView(open, row())).toBe("receipt");
    expect(paymentView(open, row({ state: "refunded" }))).toBe("receipt");
  });
  it("names what happened to the others", () => {
    expect(paymentView(open, row({ state: "waived", method: "waiver", receipt: null }))).toBe("waived");
    expect(paymentView(open, row({ state: "refunding", receipt: null }))).toBe("returning");
    expect(paymentView(open, row({ state: "refunded", receipt: null }))).toBe("returned");
    expect(paymentView(open, row({ state: "checking", receipt: null }))).toBe("confirming");
    expect(paymentView(open, row({ state: "checking", method: "dd", receipt: null }))).toBe("office");
    // An authorisation that went back, whose fee was then paid by another try: the gateway sends the payer to this page.
    expect(paymentView({ state: "paid", failed: false }, row({ state: "checking", receipt: null }))).toBe("already");
  });
  it("never reads as paid when the payment got no seat, even though it carries a receipt number", () => {
    expect(paymentView(open, row({ state: "no_seat", purpose: "admission_fee" }))).toBe("no_seat");
    expect(paymentView({ state: "no_seat", failed: false }, row({ state: "no_seat", purpose: "admission_fee", receipt: null }))).toBe("no_seat");
    // Another try of that offer, which the list does not carry: no "pay again" and no "confirming".
    expect(paymentView({ state: "no_seat", failed: true }, undefined)).toBe("no_seat_other");
  });
  it("for a try the list does not carry, asks the checkout", () => {
    expect(paymentView(open, undefined)).toBe("confirming");
    expect(paymentView({ state: "waiting", failed: false }, undefined)).toBe("confirming");
    // Payments switched off after the money left: still being confirmed, never "nothing was taken".
    expect(paymentView({ state: "closed", failed: false }, undefined)).toBe("confirming");
    expect(paymentView({ state: "paid", failed: false }, undefined)).toBe("already");
    expect(paymentView({ state: "paid", failed: true }, undefined)).toBe("already");
    expect(paymentView({ state: "open", failed: true }, undefined)).toBe("failed");
    expect(paymentView({ state: "closed", failed: true }, undefined)).toBe("failed_closed");
    expect(paymentView({ state: "waiting", failed: true }, undefined)).toBe("confirming");
  });
});

// ---- the staff's pages (R2-M6 T5) ----------------------------------------------------------------------------------------------

describe("the filters of the staff's list", () => {
  const from = (q: Record<string, string>) => parsePaymentFilters((k) => q[k]);

  it("keeps only values the database knows, and a real date", () => {
    expect(from({ state: "to_check", purpose: "admission_fee", channel: "office", from: "2027-01-01", to: "2027-01-31", q: " NA-A27-000001 " })).toEqual({
      state: "to_check", purpose: "admission_fee", channel: "office", from: "2027-01-01", to: "2027-01-31", q: "NA-A27-000001",
    });
    expect(from({ state: "started", purpose: "x", channel: "cash", from: "yesterday", to: "2027-02-30", q: "" })).toEqual({});
  });

  it("never writes the typed number into an address", () => {
    const href = paymentsHref({ state: "paid", q: "NA-A27-000001" });
    expect(href).toBe("/staff/payments?state=paid&searched=1");
    expect(paymentsHref({})).toBe("/staff/payments");
    expect(paymentsHref({ from: "2027-01-01" }, { page: "2" })).toBe("/staff/payments?from=2027-01-01&page=2");
  });

  it("counts the figures from the first of the month until today unless days were chosen", () => {
    expect(figureRange({}, "2027-03-09")).toEqual({ from: "2027-03-01", to: "2027-03-09" });
    expect(figureRange({ from: "2027-01-15" }, "2027-03-09")).toEqual({ from: "2027-01-15", to: "2027-03-09" });
    expect(figureRange({ to: "2027-02-20" }, "2027-03-09")).toEqual({ from: "2027-02-01", to: "2027-02-20" });
  });
});

describe("the nightly checks as a list of nights", () => {
  const night = (day: string, status = "done") => ({ day, status }) as Night;

  it("names every night since the first, newest first, and says which did not run", () => {
    // 03:00 in India on 9 January: the night of the 8th is due.
    const out = nights([night("2027-01-07"), night("2027-01-05")], new Date("2027-01-08T21:30:00Z"));
    expect(out.map((n) => [n.day, n.check?.status ?? null])).toEqual([["2027-01-08", null], ["2027-01-07", "done"], ["2027-01-06", null], ["2027-01-05", "done"]]);
  });

  it("does not call last night missed before two in the morning, and lists at most fourteen", () => {
    expect(nights([night("2027-01-07")], new Date("2027-01-08T19:30:00Z")).map((n) => n.day)).toEqual(["2027-01-07"]);
    const old = nights([night("2026-11-01")], new Date("2027-01-08T21:30:00Z"));
    expect(old).toHaveLength(14);
    expect(old[0]?.day).toBe("2027-01-08");
    expect(nights([], new Date())).toEqual([]);
  });
});

describe("which box of an office payment was wrong", () => {
  const dd = { method: "dd", reference: "123456", bank: "State Bank", received_on: "2027-01-01", note: "" };
  const at = (over: Partial<typeof dd>) => badOfficeField({ ...dd, ...over }, "2027-01-02");

  it("names the box the database's rules turn down", () => {
    expect(at({})).toBeNull();
    expect(at({ method: "" })).toBe("method");
    expect(at({ reference: "12 34" })).toBe("reference");
    expect(at({ reference: "x".repeat(21) })).toBe("reference");
    expect(at({ method: "bank_transfer", reference: "x".repeat(40), bank: "" })).toBeNull();
    expect(at({ bank: " " })).toBe("bank");
    expect(at({ received_on: "2027-01-03" })).toBe("received_on");
    expect(at({ received_on: "2026-01-01" })).toBe("received_on");
    expect(at({ received_on: "" })).toBe("received_on");
    expect(at({ note: "n".repeat(301) })).toBe("note");
    expect(at({ method: "waiver", reference: "", bank: "" })).toBe("note");
    expect(at({ method: "waiver", reference: "", bank: "", note: "Scholarship" })).toBeNull();
  });
});

describe("rupees typed for a fee", () => {
  it("become paise, nothing is no fee, and anything else is refused", () => {
    expect(parseRupees("1,25,000")).toBe(12_500_000);
    expect(parseRupees("₹ 500.5")).toBe(50_050);
    expect(parseRupees("")).toBe(0);
    expect(parseRupees("0")).toBe(0);
    expect(parseRupees("10,00,000")).toBe(100_000_000);
    for (const bad of ["1000001", "-1", "five", "1.234", "1e5"]) expect(parseRupees(bad), bad).toBeNull();
  });
});

describe("the accounts file", () => {
  const row = {
    application_number: "NA-A27-000001", receipt_number: "NA-R27-000001", purpose: "application_fee", channel: "office", method: "dd", amount_paise: 100_050,
    state: "paid", paid_at: "2027-01-01T20:00:00Z", settled_at: null, settlement_id: "=HYPERLINK(1)", gateway_payment_id: null, returned_paise: null, returned_at: null,
  } as const;

  it("holds no name, phone or email, writes rupees and India dates, and no cell can run as a formula", () => {
    const csv = paymentsCsv([row, { ...row, application_number: null, receipt_number: null, settlement_id: "@x", returned_paise: 100_050, returned_at: "2027-01-02T05:00:00Z" }]);
    const [head, first, second] = csv.split("\r\n");
    expect(head).toBe("Application number,Receipt number,Fee,How it came,Method,Amount (rupees),Status,Paid on,Settled on,Settlement,Payment id,Returned (rupees),Returned on");
    expect(head).not.toMatch(/name|phone|email/i);
    expect(first).toBe("NA-A27-000001,NA-R27-000001,application_fee,office,dd,1000.50,paid,2027-01-02,,'=HYPERLINK(1),,,");
    expect(second).toBe(",,application_fee,office,dd,1000.50,paid,2027-01-02,,'@x,,1000.50,2027-01-02");
  });
});

describe("paidElsewhere", () => {
  const other = (state: "paid" | "waived" | "refused" | "confirming") => ({ state });
  it("is true when another payment of the fee settled it, or the database just said so", () => {
    expect(paidElsewhere([other("refused"), other("paid")], undefined)).toBe(true);
    expect(paidElsewhere([other("waived")], undefined)).toBe(true);
    expect(paidElsewhere([], "already_paid")).toBe(true);
  });
  it("is false otherwise", () => {
    expect(paidElsewhere([other("refused"), other("confirming")], "bad_input")).toBe(false);
    expect(paidElsewhere([], undefined)).toBe(false);
  });
});
