import type { MyApplication } from "./apply-view";

// The steps of an application (blueprint 7.34), from what the college tells the applicant: the status, whether a fee is charged, and the dates.
export type StepKey = "enquiry" | "verified" | "application" | "fee_paid" | "documents" | "review" | "offer" | "accepted" | "fee_received" | "checks" | "confirmed";
export type Step = { key: StepKey; state: "done" | "current" | "later"; date: string | null };

const DATE: Record<StepKey, keyof MyApplication["dates"] | null> = {
  enquiry: "enquired_at", verified: "verified_at", application: "submitted_at", fee_paid: "fee_paid_at", documents: "documents_at", review: null,
  offer: "offer_at", accepted: "accepted_at", fee_received: "fee_received_at", checks: "checks_at", confirmed: "confirmed_at",
};

// Where an application stands: the step that is waited on now. Once admitted, that is the last step, which then carries its date.
const NOW: Record<Exclude<MyApplication["status"], "withdrawn">, StepKey> = {
  draft: "application", submitted: "fee_paid", fee_paid: "documents", under_scrutiny: "documents", docs_verified: "review", under_review: "review",
  offer_issued: "accepted", accepted: "fee_received", fee_received: "checks", checks_complete: "confirmed", admission_confirmed: "confirmed", erp_handover_acknowledged: "confirmed",
};

/** The steps in order, or null for a withdrawn application, which is told in one line. */
export function applicationSteps({ status, fee_charged, dates }: Pick<MyApplication, "status" | "fee_charged" | "dates">): Step[] | null {
  if (status === "withdrawn") return null;
  const keys = (Object.keys(DATE) as StepKey[]).filter((k) => fee_charged || k !== "fee_paid");
  // With no fee, a sent application waits for its documents.
  const now = keys.indexOf(NOW[status] === "fee_paid" && !fee_charged ? "documents" : NOW[status]);
  return keys.map((key, i) => {
    const field = DATE[key];
    const state = i < now ? "done" : i === now ? "current" : "later";
    // Only what is finished has a date: the record keeps the day of an earlier finish for a step that was opened again. The last
    // step is the exception, being where an admitted application stands.
    return { key, state, date: field && (state === "done" || (state === "current" && key === "confirmed")) ? dates[field] : null };
  });
}
