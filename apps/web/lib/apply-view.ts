import type { FieldType, Words } from "@newage/core/forms";
import type { Condition } from "./apply-fields";

// What api.get_my_application, api.my_applications and api.application_options answer, as the pages read them
// (supabase/migrations/20261223110200_application_writes.sql). An encrypted field's value arrives under `sealed` in place
// of `value`, and is opened on the server only (apply-save.ts).

export type Option = { value: string; en?: string; hi?: string };
export type AppField = {
  key: string;
  type: FieldType;
  /** The encrypted value; absent when empty. Whether a field is encrypted at all is the fixed list's to say. */
  sealed?: string;
  required: boolean;
  locked: boolean;
  label: Words;
  help?: Words;
  options: Option[];
  show_if: Condition[];
  /** Text, or the rows of a marks table, whose numbers the database keeps as numbers. */
  value?: string | { name: string; marks: number | null; out_of: number | null }[];
};
export type AppSection = { id: string; title: Words; fields: AppField[] };
export type ProgrammeRef = { id: string; name: Words; level: string };
export type Application = {
  id: string;
  lead_id: string;
  /** As the applicant is told it (app.applicant_status): a decision reads as under_review. */
  status:
    | "draft"
    | "submitted"
    | "fee_paid"
    | "under_scrutiny"
    | "docs_verified"
    | "under_review"
    | "offer_issued"
    | "accepted"
    | "fee_received"
    | "checks_complete"
    | "admission_confirmed"
    | "erp_handover_acknowledged"
    | "withdrawn";
  application_number: string | null;
  intake_id: string;
  academic_year: string;
  programmes: ProgrammeRef[];
  submitted_at: string | null;
  updated_at: string;
};
export type AppView = { application: Application; consent: boolean; open: boolean; sections: AppSection[]; missing: { section: string; key: string }[]; resume_key: string | null };
export type ViewAnswer = ({ granted: true } & AppView) | { granted: false; code: string };

export type MyApplication = Omit<Application, "intake_id"> & {
  resume_key: string | null;
  resume_section: string | null;
  /** The intake's schedule has an application fee. */
  fee_charged: boolean;
  dates: Record<
    "enquired_at" | "verified_at" | "submitted_at" | "fee_paid_at" | "documents_at" | "offer_at" | "accepted_at" | "fee_received_at" | "checks_at" | "confirmed_at" | "withdrawn_at" | "offer_expires_at",
    string | null
  >;
};
export type Options = {
  granted: true;
  consent: boolean;
  intakes: { id: string; academic_year: string; closes_on: string | null }[];
  programmes: ProgrammeRef[];
};
export type OptionsAnswer = Options | { granted: false; code: string };
