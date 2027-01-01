import { describe, expect, it } from "vitest";
import { feeState, paymentView, type MyPayments } from "./payments";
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
