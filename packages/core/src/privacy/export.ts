import type { Envelope } from "../crypto";

// The access export (blueprint 7.30, C-1): what the college holds about a person, as a file they can keep. The database function
// api.privacy_export returns the P2 data of the person's own profiles (the profile and the duplicates merged into it, never a sibling
// profile under the same parent) with the notes still encrypted; this opens them with the profile's own id and drops the internal ids,
// so the file holds readable text and nothing the person cannot read. The contact is the masked copy: the college does not hand a
// phone number to a download link. Sensitive fields (P3) are not in the file; the reply that goes with it says how to ask for them.

export type RawExport = {
  enquiry_ref: string;
  profiles: Record<string, unknown>[];
  consents: Record<string, unknown>[];
  timeline: { subject_id: string; kind: string; direction: string | null; outcome: string | null; duration_seconds: number | null; occurred_at: string; body_enc: string | null }[];
  follow_ups: { subject_id: string; due_at: string; status: string; completed_at: string | null; note_enc: string | null }[];
  requests: Record<string, unknown>[];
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
    unreadable_notes: unreadable,
  };
}
