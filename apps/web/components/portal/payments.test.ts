import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MyPayments } from "../../lib/payments";
import { PayLists } from "./payments";

// R2-M6: a payment the college waits for is on the payer's page once.
const due = (waiting: "office" | "gateway"): MyPayments["due"][number] => ({
  application_id: "a1", application_number: "NA-A27-000001", purpose: "application_fee", amount_paise: 100_000, due_at: null, code: "due", waiting,
});
const row = (method: string, over: Partial<MyPayments["payments"][number]> = {}): MyPayments["payments"][number] => ({
  id: "p1", application_number: "NA-A27-000001", purpose: "application_fee", amount_paise: 100_000, method, state: "checking", paid_at: null, receipt: null, ...over,
});
const page = (dues: MyPayments["due"], payments: MyPayments["payments"]): string =>
  renderToStaticMarkup(createElement(PayLists, {
    v: { granted: true, code: "ok", online: true, due: dues, payments }, lang: "en", online: true, admissions: null, heading: (t: string) => createElement("h2", null, t),
  }));
const times = (html: string, words: string): number => html.split(words).length - 1;

describe("PayLists: a lost seat and a difference going back", () => {
  const lost = (method: string, over: Partial<MyPayments["payments"][number]> = {}) =>
    row(method, { purpose: "admission_fee", amount_paise: 5_000_000, state: "no_seat", receipt: "NA-R27-000009", on_waitlist: false, ...over });

  it("says there was no seat, that the whole amount comes back, and offers no receipt", () => {
    const html = page([], [lost("upi")]);
    expect(html).toContain("This payment did not get a seat. The whole amount is being returned.");
    expect(html).not.toContain("waitlist");
    expect(html).not.toContain("NA-R27-000009");
    expect(html).not.toContain("Paid");
  });
  it("names the waitlist only when the database says so", () => {
    const html = page([], [lost("upi", { on_waitlist: true })]);
    expect(html).toContain("The last seat was gone before this payment reached the college. The whole amount is being returned.");
    expect(html).toContain("This application is among those at the front of the waitlist.");
  });
  it("still says why, and names the waitlist, once the money is back, and offers the receipt that says so", () => {
    const html = page([], [lost("upi", { state: "no_seat_returned", on_waitlist: true })]);
    expect(html).toContain("This payment did not get a seat. The whole amount was returned.");
    expect(html).toContain("This application is among those at the front of the waitlist.");
    expect(html).toContain("NA-R27-000009");
  });
  it("says the office returns an office payment, and promises no date", () => {
    expect(page([], [lost("dd")])).toContain("This payment did not get a seat. The admissions office has to return the whole amount.");
    expect(page([], [lost("dd", { on_waitlist: true })])).toContain("The last seat was gone by the time this payment was checked. The admissions office has to return the whole amount.");
  });
  it("says how much of a payment goes back because the new seat costs less", () => {
    const paid = (method: string, part_returned: boolean) => page([], [row(method, { purpose: "admission_fee", amount_paise: 5_000_000, state: "paid", part_paise: 1_000_000, part_returned })]);
    expect(paid("upi", false)).toContain("₹10,000 of this is being returned, because the new seat costs less.");
    expect(paid("upi", true)).toContain("₹10,000 of this was returned, because the new seat costs less.");
    expect(paid("dd", false)).toContain("The admissions office has to return ₹10,000 of this, because the new seat costs less.");
  });
});

describe("PayLists", () => {
  it.each([["office", "dd", "Demand draft"], ["gateway", "upi", "UPI"]] as const)("shows a waiting payment once (%s)", (channel, method, words) => {
    const html = page([due(channel)], [row(method)]);
    expect(times(html, "₹1,000")).toBe(1);
    expect(times(html, `How it was paid: ${words}`)).toBe(1);
    expect(html).not.toContain("Payments made");
  });
  it("keeps listed a payment whose fee is not waiting, and the other payments", () => {
    const html = page([due("gateway")], [row("upi"), row("upi", { id: "p2", application_number: "NA-A27-000002" }), row("card", { id: "p3", state: "paid" })]);
    expect(html).toContain("Payments made");
    expect(html).toContain("NA-A27-000002");
    expect(times(html, "₹1,000")).toBe(3);
  });
});
