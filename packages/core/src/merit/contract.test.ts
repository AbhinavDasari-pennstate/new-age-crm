import { describe, expect, it } from "vitest";
import { rankMerit, type MeritApplicant, type MeritCell } from "./engine";
import type { Rules } from "./rules";

// The database and the engine agree on their shapes. The two literals below are the SAME as in
// supabase/tests/database/merit_lists.test.sql, which expects the first from api.merit_inputs and saves the second with
// api.svc_save_merit_draft. Change both files together. The database's hashes are written h-1, h-2, h-3 in both.

const inputs = {
  granted: true, code: "ok", rule_version: 1,
  rules: { weights: { class_12: 40, entrance: 60 }, entrance_out_of: 800, tie_breaks: ["older"], conversions: [] },
  cells: [
    { id: "00000000-0000-4000-8000-000000000061", category: "gen", horizontal: "none", sanctioned: 1 },
    { id: "00000000-0000-4000-8000-000000000062", category: "sc", horizontal: "none", sanctioned: 1 },
  ],
  applicants: [
    { application_id: "00000000-0000-4000-8000-000000000201", application_number: "A-1", category: "gen", horizontals: ["women"],
      class_10: null, class_12: "91.20", degree: null, entrance: "612", born: "2008-01-02", sent_at: "2027-01-01T10:00:00+00:00", hash: "h-1" },
    { application_id: "00000000-0000-4000-8000-000000000202", application_number: "A-2", category: "sc", horizontals: [],
      class_10: null, class_12: "80.00", degree: null, entrance: "500", born: "2008-01-03", sent_at: "2027-01-02T10:00:00+00:00", hash: "h-2" },
    { application_id: "00000000-0000-4000-8000-000000000203", application_number: "A-3", category: "gen", horizontals: [],
      class_10: null, class_12: "70.00", degree: null, entrance: null, born: "2008-01-04", sent_at: "2027-01-03T10:00:00+00:00", hash: "h-3" },
  ],
};

const entries = [
  { application_id: "00000000-0000-4000-8000-000000000201", category: "gen", rank_overall: 1, rank_category: 1, score: 82.38,
    seat_matrix_id: "00000000-0000-4000-8000-000000000061", parts: { class_12: "91.20", entrance: "612" }, tied_by: null, input_hash: "h-1", left_out: null },
  { application_id: "00000000-0000-4000-8000-000000000202", category: "sc", rank_overall: 2, rank_category: 1, score: 69.5,
    seat_matrix_id: "00000000-0000-4000-8000-000000000062", parts: { class_12: "80.00", entrance: "500" }, tied_by: null, input_hash: "h-2", left_out: null },
  { application_id: "00000000-0000-4000-8000-000000000203", category: "gen", rank_overall: null, rank_category: null, score: null,
    seat_matrix_id: null, parts: { class_12: "70.00" }, tied_by: null, input_hash: "h-3", left_out: "no_entrance" },
];

describe("the contract between api.merit_inputs, the engine and api.svc_save_merit_draft", () => {
  it("makes from the database's answer the entries the database takes", () => {
    expect(
      rankMerit({ rules: inputs.rules as Rules, cells: inputs.cells as MeritCell[], applicants: inputs.applicants as MeritApplicant[] }).entries,
    ).toEqual(entries);
  });
});
