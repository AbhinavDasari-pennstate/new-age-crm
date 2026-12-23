import { DOCUMENT_TYPES, SCAN_NOTES, SCAN_STATUSES, type DocumentType, type ScanNote, type ScanStatus } from "@newage/core/documents-client";
import type { Lang } from "./messages";

// api.my_documents as the Documents page reads it, and which one thing each row says. A shape the code does not know is
// "could not be loaded", never a page with holes.

export type DocFile = {
  id: string; type: DocumentType; source: string; issuer: string | null; scanStatus: ScanStatus; scanNote: ScanNote | null;
  verification: "pending" | "verified" | "rejected"; rejectionReason: string | null; uploadedAt: string | null; scannedAt: string | null;
};
export type Wanted = { type: DocumentType; whom: "all" | "nri_foreign" | "if_applies" };
export type DocApplication = { id: string; number: string | null; child: string | null; programmes: Record<Lang, string>[]; open: boolean; /** Not open only because the consent to application processing is missing. */ consentNeeded: boolean; required: Wanted[]; documents: DocFile[] };
export type MyDocuments = { digilocker: boolean; applications: DocApplication[] };

/** How a fetch from DigiLocker ended; the page has one line for each, and takes no other word from the address. */
export const FETCH_OUTCOMES = ["ok", "none", "name_mismatch", "dob_mismatch", "declined", "too_many", "closed", "consent_needed", "verified", "unavailable", "failed"] as const;
export type FetchOutcome = (typeof FETCH_OUTCOMES)[number];

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(obj).filter((x) => x !== null) : []);
const text = (v: unknown): string | null => (typeof v === "string" ? v : null);
const oneOf = <T extends string>(allowed: readonly T[], v: unknown): T | null => (allowed.includes(v as T) ? (v as T) : null);

export function parseMyDocuments(json: unknown): MyDocuments | null {
  const r = obj(json);
  if (!r || !Array.isArray(r.applications)) return null;
  return {
    digilocker: r.digilocker === true,
    applications: list(r.applications).flatMap((a) => {
      const id = text(a.application_id);
      if (!id) return [];
      return [{
        id, number: text(a.application_number), child: text(a.child), open: a.open === true, consentNeeded: a.consent_needed === true,
        programmes: list(a.programmes).map((p) => ({ en: text(p.en) ?? "", hi: text(p.hi) ?? text(p.en) ?? "" })),
        required: list(a.required).flatMap((q) => {
          const type = oneOf(DOCUMENT_TYPES, q.type);
          return type ? [{ type, whom: oneOf(["all", "nri_foreign", "if_applies"] as const, q.for) ?? "all" }] : [];
        }),
        documents: list(a.documents).flatMap((d) => {
          const docId = text(d.id);
          const type = oneOf(DOCUMENT_TYPES, d.type);
          const scanStatus = oneOf(SCAN_STATUSES, d.scan_status);
          if (!docId || !type || !scanStatus) return [];
          return [{
            id: docId, type, scanStatus, source: text(d.source) ?? "upload", issuer: text(d.issuer), scanNote: oneOf(SCAN_NOTES, d.scan_note),
            verification: oneOf(["pending", "verified", "rejected"] as const, d.verification_status) ?? "pending",
            rejectionReason: text(d.rejection_reason), uploadedAt: text(d.uploaded_at), scannedAt: text(d.scanned_at),
          }];
        }),
      }];
    }),
  };
}

export type RowStatus =
  | { kind: "checking"; late: boolean }
  | { kind: "unfinished" | "infected" | "error" | "received" | "verified" | "none" }
  | { kind: "refused"; note: ScanNote | null }
  | { kind: "rejected"; reason: string | null }
  | { kind: "digilocker"; issuer: string | null };

export type Row = {
  type: DocumentType;
  group: Wanted["whom"] | "extra";
  status: RowStatus;
  /** A newer attempt is being told about, and the college still has the clean file. */
  hasEarlier: boolean;
  /** The clean file, which can be opened. */
  openId: string | null;
  sentAt: string | null;
  canSend: boolean;
  /** The college is waiting for the person here, so the row's button is the main one. */
  todo: boolean;
};

/** Longer than this in "checking" and the page says they can close it and come back. */
const LATE_MS = 5 * 60_000;
const GROUPS = ["all", "if_applies", "nri_foreign"] as const;

function statusOf(attempt: DocFile | undefined, clean: DocFile | undefined, now: number): RowStatus {
  if (attempt) {
    if (attempt.scanStatus === "refused") return { kind: "refused", note: attempt.scanNote };
    if (attempt.scanStatus === "infected") return { kind: "infected" };
    if (attempt.scanStatus === "error") return { kind: "error" };
    return attempt.uploadedAt ? { kind: "checking", late: now - Date.parse(attempt.uploadedAt) > LATE_MS } : { kind: "unfinished" };
  }
  if (!clean) return { kind: "none" };
  if (clean.verification === "verified") return { kind: "verified" };
  if (clean.verification === "rejected") return { kind: "rejected", reason: clean.rejectionReason };
  // A DigiLocker file waits for the college like any other, but the page says who issued it.
  return clean.source === "digilocker" ? { kind: "digilocker", issuer: clean.issuer } : { kind: "received" };
}

/** Turned away, sent back or left half way: the person has to act, whoever the document is asked from. */
const TO_DO: readonly RowStatus["kind"][] = ["unfinished", "refused", "infected", "error", "rejected"];

export function documentRows(app: DocApplication, now: number): Row[] {
  // A DigiLocker fetch that never finished leaves nothing to carry on with, so the page forgets it.
  const documents = app.documents.filter((d) => d.source !== "digilocker" || d.uploadedAt);
  const wanted = GROUPS.flatMap((g) => app.required.filter((q) => q.whom === g));
  const asked = new Set(wanted.map((q) => q.type));
  const extra = DOCUMENT_TYPES.filter((t) => !asked.has(t) && documents.some((d) => d.type === t));
  return [...wanted, ...extra.map((type) => ({ type, whom: "extra" as const }))].map(({ type, whom }) => {
    const mine = documents.filter((d) => d.type === type);
    const clean = mine.find((d) => d.scanStatus === "clean");
    const verified = mine.some((d) => d.verification === "verified");
    const canSend = app.open && !verified;
    let attempt = mine.findLast((d) => d.scanStatus !== "clean");
    // "Choose the same file again" is only true where a file can still be chosen.
    if (attempt?.scanStatus === "pending" && !attempt.uploadedAt && !canSend) attempt = undefined;
    const status = statusOf(attempt, clean, now);
    return {
      type, group: whom, canSend, status,
      todo: status.kind === "none" ? whom === "all" : TO_DO.includes(status.kind),
      hasEarlier: Boolean(attempt && clean),
      openId: clean?.id ?? null,
      sentAt: attempt?.uploadedAt ?? clean?.uploadedAt ?? null,
    };
  });
}
