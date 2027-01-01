import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createKeyProvider, Envelope } from "../crypto";
import { openExport, type RawExport } from "./export";

const A = "77777777-7777-4777-8777-00000000000a";
const B = "77777777-7777-4777-8777-00000000000b";
const env = new Envelope(createKeyProvider({ env: "test", localRoot: randomBytes(32) }), "unit");
const seal = async (id: string, text: string): Promise<string> => (await env.encrypt(text, { field: "note", subjectId: id })).toString("base64");

describe("openExport", () => {
  it("opens notes under the profile each was written for, and carries no internal id", async () => {
    const raw: RawExport = {
      enquiry_ref: "NA-27-000001",
      profiles: [{ first_name: "Asha" }],
      consents: [{ purpose: "counselling_contact", state: "given" }],
      timeline: [
        { subject_id: A, kind: "note", direction: null, outcome: null, duration_seconds: null, occurred_at: "2027-01-01T00:00:00Z", body_enc: await seal(A, "asked about fees") },
        { subject_id: B, kind: "call", direction: "outbound", outcome: "reached", duration_seconds: 60, occurred_at: "2027-01-02T00:00:00Z", body_enc: await seal(B, "second profile of the same person") },
        { subject_id: A, kind: "created", direction: null, outcome: null, duration_seconds: null, occurred_at: "2027-01-03T00:00:00Z", body_enc: null },
      ],
      follow_ups: [{ subject_id: A, due_at: "2027-02-01T00:00:00Z", status: "open", completed_at: null, note_enc: await seal(A, "ring on Monday") }],
      requests: [],
      applications: [{ status: "under_review" }], applicants: [{ legal_name: "Asha" }], academic_records: [{ board: "CBSE" }], guardians: [{ relation: "mother" }],
      payments: [{ status: "captured" }], offers: [{ status: "issued" }], held_not_included: ["category"],
      document_requests: [{ type: "category_certificate", reason_code: "unclear", note: "Stamp.", asked_at: "2027-06-01T00:00:00Z", closed_at: null }],
      documents: [{ type: "photo", source: "upload", uploaded_at: "2027-05-30T00:00:00Z", verification_status: "rejected", rejection_code: "wrong_person", rejection_reason: "Someone else.", decided_at: "2027-06-04T00:00:00Z" }],
      entrance_scores: [{ programme: "BA", score: 612.5, label: "CUET UG 2027", at: "2027-06-05T00:00:00Z" }],
      merit_places: [{ programme: "BA", academic_year: "2027-28", quota: "general", category: "gen", rank_overall: 3, rank_category: 3, score: 88.5, left_out: null, published_at: "2027-06-20T00:00:00Z" }],
    };
    const out = await openExport(env, raw, new Date("2027-03-01T00:00:00Z"));
    expect(out).toMatchObject({
      applications: raw.applications, applicants: raw.applicants, academic_records: raw.academic_records, guardians: raw.guardians,
      payments: raw.payments, offers: raw.offers, held_not_included: ["category"], document_requests: raw.document_requests, documents: raw.documents, entrance_scores: raw.entrance_scores, merit_places: raw.merit_places,
    });
    expect(out.timeline.map((l) => l.note)).toEqual(["asked about fees", "second profile of the same person", null]);
    expect(out.follow_ups[0]?.note).toBe("ring on Monday");
    expect(out.unreadable_notes).toBe(0);
    expect(out.exported_at).toBe("2027-03-01T00:00:00.000Z");
    const text = JSON.stringify(out);
    expect(text).not.toContain(A);
    expect(text).not.toContain("subject_id");
    expect(text).not.toContain("body_enc");
  });

  it("counts a note it cannot open and goes on, instead of failing the whole file or guessing", async () => {
    const raw: RawExport = {
      enquiry_ref: "NA-27-000001", profiles: [], consents: [], requests: [], follow_ups: [],
      applications: [], applicants: [], academic_records: [], guardians: [], payments: [], offers: [], held_not_included: [], document_requests: [], documents: [], entrance_scores: [], merit_places: [],
      timeline: [{ subject_id: B, kind: "note", direction: null, outcome: null, duration_seconds: null, occurred_at: "2027-01-01T00:00:00Z", body_enc: await seal(A, "written under another profile") }],
    };
    const out = await openExport(env, raw);
    expect(out.timeline[0]?.note).toBeNull();
    expect(out.unreadable_notes).toBe(1);
  });
});
