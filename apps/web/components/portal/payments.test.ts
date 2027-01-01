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
