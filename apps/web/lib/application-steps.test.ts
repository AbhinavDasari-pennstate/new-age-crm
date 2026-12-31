import { describe, expect, it } from "vitest";
import { applicationSteps, type Step } from "./application-steps";
import type { MyApplication } from "./apply-view";

const none: MyApplication["dates"] = {
  enquired_at: null, verified_at: null, submitted_at: null, fee_paid_at: null, documents_at: null, offer_at: null, accepted_at: null,
  fee_received_at: null, checks_at: null, confirmed_at: null, withdrawn_at: null, offer_expires_at: null,
};
const of = (status: MyApplication["status"], fee_charged = true, dates: Partial<MyApplication["dates"]> = {}) => applicationSteps({ status, fee_charged, dates: { ...none, ...dates } });
const current = (s: Step[] | null) => s!.filter((x) => x.state === "current").map((x) => x.key);

describe("applicationSteps", () => {
  it("lists the eleven steps in order, with what is done dated, one current and the rest later", () => {
    const steps = of("draft", true, { enquired_at: "2026-12-01T00:00:00Z", verified_at: "2026-12-02T00:00:00Z", offer_at: "2026-12-09T00:00:00Z" })!;
    expect(steps.map((s) => s.key)).toEqual(["enquiry", "verified", "application", "fee_paid", "documents", "review", "offer", "accepted", "fee_received", "checks", "confirmed"]);
    expect(steps.map((s) => s.state)).toEqual(["done", "done", "current", "later", "later", "later", "later", "later", "later", "later", "later"]);
    // A date is shown only for what has happened, whatever the record holds.
    expect(steps.map((s) => s.date)).toEqual(["2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z", null, null, null, null, null, null, null, null, null]);
  });

  it("has no Fee paid step when the intake charges no application fee", () => {
    expect(of("submitted", false)!.map((s) => s.key)).not.toContain("fee_paid");
    expect(current(of("submitted", false))).toEqual(["documents"]);
  });

  it.each([
    ["draft", "application"], ["submitted", "fee_paid"], ["fee_paid", "documents"], ["under_scrutiny", "documents"], ["docs_verified", "review"],
    ["under_review", "review"], ["offer_issued", "accepted"], ["accepted", "fee_received"], ["fee_received", "checks"], ["checks_complete", "confirmed"],
    ["admission_confirmed", "confirmed"], ["erp_handover_acknowledged", "confirmed"],
  ] as const)("with status %s the current step is %s, and only that one", (status, key) => {
    expect(current(of(status))).toEqual([key]);
  });

  // R2-M5: what an officer works on and what they finish, with a fee and without one.
  it.each([["under_scrutiny", true, "documents"], ["under_scrutiny", false, "documents"], ["docs_verified", true, "review"], ["docs_verified", false, "review"]] as const)(
    "with status %s and a fee charged %s the current step is %s", (status, fee, key) => {
      const steps = of(status, fee)!;
      expect(current(steps)).toEqual([key]);
      expect(steps.filter((s) => s.key === "fee_paid").map((s) => s.state)).toEqual(fee ? ["done"] : []);
    });

  it("dates the confirmed step once the admission is confirmed", () => {
    expect(of("admission_confirmed", true, { confirmed_at: "2026-12-20T00:00:00Z" })!.at(-1)).toEqual({ key: "confirmed", state: "current", date: "2026-12-20T00:00:00Z" });
  });

  // R2-M5: the merit officer can open the documents again, and the record still holds the day they were first complete.
  it("gives the step that is waited on no date from an earlier finish, so it says Now", () => {
    const steps = of("under_scrutiny", true, { documents_at: "2026-12-20T00:00:00Z" })!;
    expect(steps.find((s) => s.key === "documents")).toEqual({ key: "documents", state: "current", date: null });
  });

  it("is null for a withdrawn application, which shows one line instead", () => {
    expect(of("withdrawn")).toBeNull();
  });
});
