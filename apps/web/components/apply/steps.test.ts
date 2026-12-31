import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MyApplication, OptionsAnswer } from "../../lib/apply-view";
import { ApplicationSteps } from "./steps";

const dates = { enquired_at: null, verified_at: null, submitted_at: null, fee_paid_at: null, documents_at: null, offer_at: null, accepted_at: null, fee_received_at: null, checks_at: null, confirmed_at: null, withdrawn_at: null, offer_expires_at: null };
const a = { id: "a1", lead_id: "l1", status: "under_scrutiny", fee_charged: false, dates, application_number: "NA-A27-000001", academic_year: "2027-28", programmes: [] } as unknown as MyApplication;
const html = (asked: number, lang: "en" | "hi" = "en") => renderToStaticMarkup(createElement(ApplicationSteps, { a, lang, options: null as OptionsAnswer | null, admissions: null, documents: "/account/documents", asked }));

describe("the Documents step", () => {
  it("says how many documents the college asks for", () => {
    expect(html(2)).toContain("Documents: the college asks you for 2");
    expect(html(1, "hi")).toContain("दस्तावेज़");
  });

  it("does not say the college will tell you if it needs something once it has", () => {
    expect(html(0)).toContain("It will tell you if it needs anything");
    expect(html(2)).not.toContain("It will tell you if it needs anything");
  });

  it("is the plain link when nothing is asked", () => {
    expect(html(0)).not.toContain("asks you");
    expect(html(0)).toContain('href="/account/documents"');
  });
});
