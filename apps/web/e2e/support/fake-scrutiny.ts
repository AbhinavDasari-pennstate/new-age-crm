// The scrutiny functions of the fake backend: the same answers and codes as api.scrutiny_* and the three actions
// (supabase/migrations/20261224210100 and 210300), over the files of fake-documents.ts, so what an officer decides is what the
// applicant's own page shows. The SQL tests prove the real ones.
import { DOCUMENT_TYPES } from "@newage/core/documents-client";
import { randomUUID } from "node:crypto";
import { asksFrom, documentsState, seedDocuments, type FakeApplication, type FakeDocument } from "./fake-documents";

export type FakeCase = {
  leadId: string; status: string; quota: string; since: string;
  /** What the applicant wrote, by document type, as api.scrutiny_application sends it (sealed values already sealed). */
  typed: Record<string, Record<string, unknown>>;
  /** Mandatory types besides those asked of everyone (what the database works out from the person's answers). */
  mandatory: string[];
};
export type FakeDeficiency = { applicationId: string; type: string; reason: string; note: string | null; raisedAt: string; message: string; code: string | null; open: boolean };
export type ScrutinySeed = {
  cases: (Partial<FakeCase> & { hoursAgo?: number; application: Partial<FakeApplication>; documents?: Partial<FakeDocument>[] })[];
  /** What raise_deficiency answers for the message: "queued", or why none went. */
  message?: string;
  /** The names of the programmes the officer works; all of the college's when left out. */
  mine?: string[];
};
type Decided = FakeDocument & { rejectionCode?: string | null; decidedAt?: string | null; decidedBy?: string | null };

let cases = new Map<string, FakeCase>();
let asked: FakeDeficiency[] = [];
// What api.my_documents tells the applicant: the open ones of their application.
asksFrom((id) => asked.filter((q) => q.applicationId === id && q.open).map((q) => ({ type: q.type, reason_code: q.reason, note: q.note, raised_at: q.raisedAt })));
/** One entry for each audit row the real functions would write for a look. */
let looks: { fn: string; type: string | null; applicationId?: string; documentId?: string }[] = [];
let message = "no_template";
let mine: string[] | null = null;

export function resetScrutiny(): void {
  cases = new Map();
  asked = [];
  looks = [];
  message = "no_template";
  mine = null;
}
export const scrutinyState = () => ({ cases: Object.fromEntries(cases), asked, looks });

/** `applicant` is the signed-in person the spec set up; an application that names no owner is someone else's. */
export function seedScrutiny(seed: ScrutinySeed, applicant: string): void {
  message = seed.message ?? message;
  mine = seed.mine ?? mine;
  for (const c of seed.cases) {
    const application = { id: randomUUID(), owner: applicant, ...c.application };
    seedDocuments({ applications: [application] }, applicant);
    // The documents are added apart, so they belong to this application and not the first.
    seedDocuments({ documents: (c.documents ?? []).map((d) => ({ ...d, applicationId: application.id })) }, applicant);
    cases.set(application.id, {
      leadId: c.leadId ?? randomUUID(), status: c.status ?? "under_scrutiny", quota: c.quota ?? "general",
      since: c.since ?? new Date(Date.now() - (c.hoursAgo ?? 24) * 3600_000).toISOString(), typed: c.typed ?? {}, mandatory: c.mandatory ?? [],
    });
  }
}

/** What another officer does, for the page that was open meanwhile. */
export function decideBehindTheirBack(documentId: string, status: "verified" | "rejected"): boolean {
  const d = documentsState().documents.find((x) => x.id === documentId) as Decided | undefined;
  if (!d) return false;
  Object.assign(d, { verification: status, rejectionCode: status === "rejected" ? "unclear" : null, decidedAt: new Date().toISOString(), decidedBy: "Neel Officer" });
  return true;
}

type Answer = { status: number; body: unknown };
const ok = (body: unknown): Answer => ({ status: 200, body });
export type Officer = { roles: string[]; aal?: string; isStaff: boolean; name?: string };
type Programme = { id: string; name: string; name_hi: string | null };

const IN_QUEUE = ["fee_paid", "under_scrutiny"];
const appOf = (id: string) => documentsState().applications.find((a) => a.id === id);
const filesOf = (id: string) => (documentsState().documents as Decided[]).filter((d) => d.applicationId === id && !d.deleted);
const clean = (id: string) => filesOf(id).filter((d) => d.scanStatus === "clean");
const openAsk = (id: string) => asked.filter((q) => q.applicationId === id && q.open);
/** A message for the request is waiting, being sent or sent. */
const live = (q: FakeDeficiency) => q.message === "queued" || q.message === "sent";
const mandatory = (id: string): string[] => [...new Set([...(appOf(id)?.required.filter((r) => r.for === "all").map((r) => r.type) ?? []), ...(cases.get(id)?.mandatory ?? [])])];

function stateOf(id: string): { state: string; to_check: number; to_ask: number } {
  const files = clean(id);
  const scanning = new Set(filesOf(id).filter((d) => d.scanStatus === "pending" && d.uploadedAt).map((d) => d.type));
  const toCheck = files.filter((d) => d.verification === "pending").length;
  const unverified = mandatory(id).filter((t) => !files.some((d) => d.type === t && d.verification === "verified"));
  const toAsk = unverified.filter((t) => !files.some((d) => d.type === t && d.verification === "pending") && !scanning.has(t) && !openAsk(id).some((q) => q.type === t));
  const state = toCheck ? "check" : toAsk.length ? "ask" : !unverified.length && !scanning.size && !openAsk(id).length ? "finish" : "wait";
  return { state, to_check: toCheck, to_ask: toAsk.length };
}

const person = (a: FakeApplication) => {
  const [first, ...rest] = a.name.split(" ");
  return { first_name: first!, last_name: rest.join(" ") || null };
};
const programmesOf = (a: FakeApplication, all: Programme[]) => a.programmes.map((p) => ({ id: all.find((x) => x.name === p.en)?.id ?? "", name: p }));
const queued = () => [...cases].filter(([, c]) => IN_QUEUE.includes(c.status)).sort((a, b) => a[1].since.localeCompare(b[1].since));
const today = (iso: string | null | undefined) => Boolean(iso) && Date.now() - Date.parse(iso!) < 86_400_000;
const move = (c: FakeCase, to: string) => {
  c.status = to;
};

export function scrutinyRpc(name: string, args: Record<string, unknown>, who: Officer, programmes: Programme[]): Answer | null {
  const officer = who.isStaff && who.roles.some((r) => r === "SCR" || r === "MOF");
  if (name === "open_document") {
    if (!officer) return null;
    const d = (documentsState().documents as Decided[]).find((x) => x.id === args.p_document_id && !x.deleted);
    const c = d && cases.get(d.applicationId);
    if (!d || !c || (!IN_QUEUE.includes(c.status) && !who.roles.includes("MOF"))) return ok({ granted: false, code: "no_access" });
    if (d.scanStatus !== "clean") return ok({ granted: false, code: "not_ready" });
    looks.push({ fn: name, type: d.type, documentId: d.id });
    return ok({ granted: true, key: d.key, content_type: d.contentType });
  }
  if (!["scrutiny_queue", "scrutiny_summary", "scrutiny_application", "decide_document", "raise_deficiency", "drop_deficiency", "finish_scrutiny"].includes(name)) return null;
  const refusal = !officer ? "no_access" : who.aal !== "aal2" ? "mfa_required" : null;

  if (name === "scrutiny_queue") {
    if (refusal) return ok({ granted: false, code: refusal });
    const f = (args.p_filters ?? {}) as { show?: string; programme_id?: string };
    const found = queued()
      .map(([id, c]) => ({ id, c, a: appOf(id)!, ...stateOf(id) }))
      .filter((r) => (r.state === "wait") === (f.show === "waiting") && (!f.programme_id || programmesOf(r.a, programmes).some((p) => p.id === f.programme_id)));
    const offset = Number(args.p_offset ?? 0);
    return ok({
      granted: true, code: "ok", total: found.length,
      rows: found.slice(offset, offset + Number(args.p_limit ?? 50)).map((r) => ({
        id: r.id, application_number: r.a.number, ...person(r.a), programmes: programmesOf(r.a, programmes), academic_year: "2027-28", quota: r.c.quota, status: r.c.status,
        since: r.c.since, state: r.state, to_check: r.to_check, to_ask: r.to_ask, minor: false,
      })),
    });
  }
  if (name === "scrutiny_summary") {
    if (refusal) return ok({ granted: false, code: refusal });
    const all = queued().map(([id, c]) => ({ id, since: c.since, ...stateOf(id) }));
    const inQueue = all.filter((r) => r.state !== "wait");
    const decided = documentsState().documents as Decided[];
    return ok({
      granted: true, code: "ok", in_queue: inQueue.length, waiting: all.length - inQueue.length,
      oldest_hours: inQueue[0] ? Math.floor((Date.now() - Date.parse(inQueue[0].since)) / 3600_000) : null, oldest_id: inQueue[0]?.id ?? null,
      verified_today: decided.filter((d) => cases.has(d.applicationId) && d.verification === "verified" && today(d.decidedAt)).length,
      deficiencies_today: asked.filter((q) => today(q.raisedAt)).length, median_minutes: null,
      programmes: programmes.filter((p) => !mine || mine.includes(p.name)).sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ id: p.id, name: { en: p.name, hi: p.name_hi ?? p.name } })),
    });
  }

  const id = String(args.p_application_id ?? (documentsState().documents.find((d) => d.id === args.p_document_id)?.applicationId ?? ""));
  const c = cases.get(id);
  const gate = refusal || !c ? "no_access" : !IN_QUEUE.includes(c.status) && !(who.roles.includes("MOF") && c.status === "docs_verified") ? "closed" : "ok";

  if (name === "scrutiny_application") {
    if (gate !== "ok") return ok({ granted: false, code: gate });
    const a = appOf(id)!;
    const type = typeof args.p_doc_type === "string" ? args.p_doc_type : null;
    looks.push({ fn: name, type, applicationId: id });
    const files = filesOf(id);
    const types = DOCUMENT_TYPES.filter((t) => a.required.some((r) => r.type === t) || files.some((d) => d.type === t) || openAsk(id).some((q) => q.type === t));
    return ok({
      granted: true, code: "ok", typed: type ? (c!.typed[type] ?? {}) : null,
      header: { id, lead_id: c!.leadId, application_number: a.number, ...person(a), date_of_birth: a.dob, programmes: programmesOf(a, programmes), academic_year: "2027-28", quota: c!.quota, status: c!.status, minor: false },
      documents: types.map((t) => {
        const f = files.find((d) => d.type === t && d.scanStatus === "clean");
        const q = openAsk(id).find((x) => x.type === t);
        return {
          type: t, for: a.required.find((r) => r.type === t)?.for ?? null, mandatory: mandatory(id).includes(t),
          document: f ? {
            id: f.id, content_type: f.contentType, source: f.source, issuer: f.issuer, uploaded_at: f.uploadedAt, verification_status: f.verification,
            rejection_code: f.rejectionCode ?? null, rejection_reason: f.rejectionReason, decided_at: f.decidedAt ?? null, decided_by_name: f.decidedBy ?? null,
          } : null,
          newer: files.some((d) => d.type === t && d.scanStatus === "pending" && d.uploadedAt) ? "checking" : null,
          deficiency: q ? { reason_code: q.reason, note: q.note, raised_at: q.raisedAt, message: q.message, code: q.code } : null,
        };
      }),
      can_finish: stateOf(id).state === "finish" && IN_QUEUE.includes(c!.status),
    });
  }
  if (gate !== "ok") return ok(name === "finish_scrutiny" ? { status: gate, missing: [] } : { status: gate });
  const kase = c!;

  if (name === "decide_document") {
    const d = (documentsState().documents as Decided[]).find((x) => x.id === args.p_document_id)!;
    const decision = String(args.p_decision);
    const note = String(args.p_note ?? "").trim() || null;
    const reason = args.p_reason_code as string | null;
    if (decision === "rejected") {
      if (!reason || (reason === "other" && !note) || (note?.length ?? 0) > 200) return ok({ status: "bad_input" });
      if (note && /\d{4}\s?\d{4}\s?\d{4}/.test(note)) return ok({ status: "aadhaar" });
    }
    if (d.deleted || d.verification !== args.p_expected) return ok({ status: "changed" });
    if (d.scanStatus !== "clean") return ok({ status: "not_ready" });
    Object.assign(d, { verification: decision, rejectionCode: decision === "rejected" ? reason : null, rejectionReason: decision === "rejected" ? note : null, decidedAt: new Date().toISOString(), decidedBy: who.name ?? "Sana Scrutiny" });
    if (kase.status === "fee_paid" || (kase.status === "docs_verified" && decision === "rejected")) move(kase, "under_scrutiny");
    if (decision === "verified") for (const q of openAsk(id)) if (q.type === d.type) q.open = false;
    return ok({ status: decision });
  }
  if (name === "raise_deficiency") {
    const types = [...new Set((args.p_types as string[] | null) ?? [])];
    if (!types.length) return ok({ status: "bad_input" });
    let count = 0;
    for (const type of types) {
      const f = filesOf(id).filter((d) => d.type === type);
      if (f.some((d) => (d.scanStatus === "clean" && d.verification !== "rejected") || (d.scanStatus === "pending" && d.uploadedAt))) continue;
      const file = f.find((d) => d.scanStatus === "clean");
      const reason = file ? (file.rejectionCode ?? "other") : "missing";
      const note = file?.rejectionReason ?? null;
      const open = openAsk(id).find((q) => q.type === type);
      if (open && open.reason === reason && open.note === note && live(open)) continue;
      if (open) open.open = false;
      asked.push({ applicationId: id, type, reason, note, raisedAt: new Date().toISOString(), message: message === "queued" ? "queued" : "none", code: message === "queued" ? null : message, open: true });
      count++;
    }
    // The one message stands for every open request that has none.
    if (count) for (const q of openAsk(id)) if (!live(q)) Object.assign(q, { message: message === "queued" ? "queued" : "none", code: message === "queued" ? null : message });
    return ok(count ? { status: "raised", count, message } : { status: "nothing_new", count: 0 });
  }
  if (name === "drop_deficiency") {
    const open = openAsk(id).find((q) => q.type === args.p_doc_type);
    if (open) open.open = false;
    return ok({ status: open ? "dropped" : "not_found" });
  }
  if (stateOf(id).state !== "finish") return ok({ status: "incomplete", missing: mandatory(id).filter((t) => !clean(id).some((d) => d.type === t && d.verification === "verified")) });
  move(kase, "docs_verified");
  return ok({ status: "finished", missing: [] });
}
