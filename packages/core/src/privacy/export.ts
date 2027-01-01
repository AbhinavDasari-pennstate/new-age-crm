import type { Envelope } from "../crypto";

// The access export (blueprint 7.30, C-1): what the college holds about a person, as a file they can keep. The database function
// api.privacy_export returns the P2 data of the person's own profiles (the profile and the duplicates merged into it, never a sibling
// profile under the same parent) with the notes still encrypted; this opens them with the profile's own id and drops the internal ids,
// so the file holds readable text and nothing the person cannot read. The contact is the masked copy: the college does not hand a
// phone number to a download link. The application, records, guardians, payments and offers come as the database names them; sensitive fields (P3) are not in the file, only their names are (held_not_included).

export type RawExport = {
  enquiry_ref: string;
  profiles: Record<string, unknown>[];
  consents: Record<string, unknown>[];
  timeline: { subject_id: string; kind: string; direction: string | null; outcome: string | null; duration_seconds: number | null; occurred_at: string; body_enc: string | null }[];
  follow_ups: { subject_id: string; due_at: string; status: string; completed_at: string | null; note_enc: string | null }[];
  requests: Record<string, unknown>[];
  applications: Record<string, unknown>[];
  applicants: Record<string, unknown>[];
  academic_records: Record<string, unknown>[];
  guardians: Record<string, unknown>[];
  payments: Record<string, unknown>[];
  offers: Record<string, unknown>[];
  /** What the college asked the person for (documents), open and closed. */
  document_requests: Record<string, unknown>[];
  /** Each file held, without the file: its type, where it came from and what the college decided on it. */
  documents: Record<string, unknown>[];
  /** Entrance scores with the label of the file they came in. */
  entrance_scores: Record<string, unknown>[];
  /** Their place on each published merit list. */
  merit_places: Record<string, unknown>[];
  /** The names of what is held and is not in the file (the sensitive fields and the sealed contacts), never a value. */
  held_not_included: string[];
};

export type PersonalExport = {
  format: "newage-personal-data-v1";
  exported_at: string;
  enquiry_ref: string;
  profiles: Record<string, unknown>[];
  consents: Record<string, unknown>[];
  timeline: { kind: string; direction: string | null; outcome: string | null; duration_seconds: number | null; occurred_at: string; note: string | null }[];
  follow_ups: { due_at: string; status: string; completed_at: string | null; note: string | null }[];
  requests: Record<string, unknown>[];
  applications: Record<string, unknown>[];
  applicants: Record<string, unknown>[];
  academic_records: Record<string, unknown>[];
  guardians: Record<string, unknown>[];
  payments: Record<string, unknown>[];
  offers: Record<string, unknown>[];
  /** What the college asked the person for (documents), open and closed. */
  document_requests: Record<string, unknown>[];
  /** Each file held, without the file: its type, where it came from and what the college decided on it. */
  documents: Record<string, unknown>[];
  /** Entrance scores with the label of the file they came in. */
  entrance_scores: Record<string, unknown>[];
  /** Their place on each published merit list. */
  merit_places: Record<string, unknown>[];
  /** The names of what is held and is not in the file (the sensitive fields and the sealed contacts), never a value. */
  held_not_included: string[];
  /** Notes that could not be opened (a key that is gone): counted, never guessed at. */
  unreadable_notes: number;
};

export async function openExport(env: Envelope, raw: RawExport, now: Date = new Date()): Promise<PersonalExport> {
  let unreadable = 0;
  const note = async (subjectId: string, b64: string | null): Promise<string | null> => {
    if (b64 === null) return null;
    try {
      return await env.decrypt(Buffer.from(b64, "base64"), { field: "note", subjectId });
    } catch {
      unreadable += 1;
      return null;
    }
  };
  const timeline = await Promise.all(
    raw.timeline.map(async (l) => ({ kind: l.kind, direction: l.direction, outcome: l.outcome, duration_seconds: l.duration_seconds, occurred_at: l.occurred_at, note: await note(l.subject_id, l.body_enc) })),
  );
  const follow_ups = await Promise.all(raw.follow_ups.map(async (f) => ({ due_at: f.due_at, status: f.status, completed_at: f.completed_at, note: await note(f.subject_id, f.note_enc) })));
  return {
    format: "newage-personal-data-v1",
    exported_at: now.toISOString(),
    enquiry_ref: raw.enquiry_ref,
    profiles: raw.profiles,
    consents: raw.consents,
    timeline,
    follow_ups,
    requests: raw.requests,
    applications: raw.applications,
    applicants: raw.applicants,
    academic_records: raw.academic_records,
    guardians: raw.guardians,
    payments: raw.payments,
    offers: raw.offers,
    document_requests: raw.document_requests,
    documents: raw.documents,
    entrance_scores: raw.entrance_scores,
    merit_places: raw.merit_places,
    held_not_included: raw.held_not_included,
    unreadable_notes: unreadable,
  };
}
