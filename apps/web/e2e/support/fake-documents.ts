// The documents functions of the fake backend: just enough of api.* and api.svc_* for the pages, the routes and the real
// scan pass to run end to end. The SQL tests prove the real ones.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

export type FakeDocument = {
  id: string; applicationId: string; type: string; source: string; issuer: string | null; scanStatus: string; scanNote: string | null; verification: string; rejectionReason: string | null;
  uploadedAt: string | null; scannedAt: string | null; key: string; uploadId: string | null; size: number; sha256: string; contentType: string; deleted: boolean;
};
export type FakeApplication = {
  id: string; number: string | null; owner: string; child: string | null; programmes: { en: string; hi: string }[]; open: boolean; required: { type: string; for: string }[];
  /** The applicant's own name and date of birth, which a DigiLocker document has to match. */
  name: string; dob: string;
};
/** A document in the person's DigiLocker; `file` is a fixture of the Aadhaar check. */
export type WalletDocument = { ref: string; type: string; issuer: string; file: string };
export type DocumentSeed = { applications?: Partial<FakeApplication>[]; documents?: Partial<FakeDocument>[]; digilocker?: boolean; wallet?: WalletDocument[] };

const WALLET: WalletDocument[] = [{ ref: "dl-class-12", type: "class_12", issuer: "CBSE", file: "chromium-marksheet.pdf" }];

let applications: FakeApplication[] = [];
let documents: FakeDocument[] = [];
let deletions: { id: string; key: string }[] = [];
/** Whether the college has an approval for fetching documents, as settings.digilocker_documents_ref. */
let digilocker = false;
let wallet = WALLET;

export function resetDocuments(): void {
  applications = [];
  documents = [];
  deletions = [];
  digilocker = false;
  wallet = WALLET;
}

export const documentsState = () => ({ applications, documents, deletions });

/** `owner` is the signed-in person the spec set up; a seeded application without one is theirs. */
export function seedDocuments(seed: DocumentSeed, owner: string): void {
  digilocker = seed.digilocker ?? digilocker;
  wallet = seed.wallet ?? wallet;
  for (const a of seed.applications ?? []) {
    applications.push({
      id: randomUUID(), number: `NA-APP-${applications.length + 1}`, owner, child: null, name: "Meera Rao", dob: "1980-01-01", programmes: [{ en: "BSc Physics", hi: "बीएससी भौतिकी" }], open: true,
      required: [{ type: "class_10", for: "all" }, { type: "class_12", for: "all" }, { type: "photo", for: "all" }, { type: "income_certificate", for: "if_applies" }, { type: "passport", for: "nri_foreign" }],
      ...a,
    });
  }
  for (const d of seed.documents ?? []) {
    documents.push({
      id: randomUUID(), applicationId: applications[0]?.id ?? "", type: "class_10", source: "upload", issuer: null, scanStatus: "clean", scanNote: null, verification: "pending", rejectionReason: null,
      uploadedAt: new Date().toISOString(), scannedAt: null, key: `${d.scanStatus && d.scanStatus !== "clean" ? "quarantine" : "documents"}/${randomUUID()}`,
      uploadId: null, size: 3, sha256: "0".repeat(64), contentType: "application/pdf", deleted: false, ...d,
    });
  }
}

type Answer = { status: number; body: unknown };
const ok = (body: unknown): Answer => ({ status: 200, body });
const live = (d: FakeDocument) => !d.deleted;
const mine = (sub: string, applicationId: string) => applications.find((a) => a.id === applicationId && a.owner === sub);
const myDocument = (sub: string, id: unknown) => documents.find((d) => d.id === id && live(d) && mine(sub, d.applicationId));
const drop = (d: FakeDocument) => {
  d.deleted = true;
  deletions.push({ id: randomUUID(), key: d.key });
};

export function documentsRpc(name: string, args: Record<string, unknown>, sub: string): Answer | null {
  if (name === "my_documents") {
    return ok({
      digilocker,
      applications: applications.filter((a) => a.owner === sub).map((a) => ({
        application_id: a.id, application_number: a.number, child: a.child, programmes: a.programmes, open: a.open, required: a.required,
        documents: documents.filter((d) => d.applicationId === a.id && live(d)).map((d) => ({
          id: d.id, type: d.type, source: d.source, issuer: d.issuer, scan_status: d.scanStatus, scan_note: d.scanNote, verification_status: d.verification,
          rejection_reason: d.rejectionReason, uploaded_at: d.uploadedAt, scanned_at: d.scannedAt,
        })),
      })),
    });
  }
  if (name === "start_document") {
    const a = mine(sub, String(args.p_application_id));
    if (!a) return ok({ status: "denied" });
    if (!a.open) return ok({ status: "closed" });
    const same = documents.filter((d) => d.applicationId === a.id && d.type === args.p_doc_type && live(d));
    if (same.some((d) => d.verification === "verified")) return ok({ status: "verified" });
    const again = same.find((d) => d.source === "upload" && d.sha256 === args.p_sha256 && d.size === args.p_size && d.scanStatus === "pending" && !d.uploadedAt);
    if (again) return ok({ status: "started", document_id: again.id, key: again.key, upload_id: again.uploadId, resumed: true });
    for (const d of same.filter((x) => x.scanStatus !== "clean")) drop(d);
    const d: FakeDocument = {
      id: randomUUID(), applicationId: a.id, type: String(args.p_doc_type), source: "upload", issuer: null, scanStatus: "pending", scanNote: null, verification: "pending", rejectionReason: null,
      uploadedAt: null, scannedAt: null, key: `quarantine/${randomUUID()}`, uploadId: null, size: Number(args.p_size), sha256: String(args.p_sha256), contentType: String(args.p_content_type), deleted: false,
    };
    documents.push(d);
    return ok({ status: "started", document_id: d.id, key: d.key, upload_id: null, resumed: false });
  }
  if (name === "document_upload_opened") {
    const d = myDocument(sub, args.p_document_id);
    if (!d || d.uploadedAt || d.scanStatus !== "pending") return ok(false);
    d.uploadId = String(args.p_upload_id);
    return ok(true);
  }
  if (name === "my_upload") {
    const d = myDocument(sub, args.p_document_id);
    return ok(d && d.source === "upload" ? { key: d.key, upload_id: d.uploadId, size_bytes: d.size, finished: d.uploadedAt !== null } : null);
  }
  if (name === "finish_document") {
    const d = myDocument(sub, args.p_document_id);
    if (!d) return ok({ status: "denied" });
    d.uploadedAt ??= new Date().toISOString();
    return ok({ status: "finished" });
  }
  if (name === "open_document") {
    const d = documents.find((x) => x.id === args.p_document_id && mine(sub, x.applicationId));
    if (!d) return ok({ granted: false, code: "no_access" });
    return ok(d.scanStatus === "clean" && live(d) ? { granted: true, key: d.key, content_type: d.contentType } : { granted: false, code: "not_ready" });
  }
  return null;
}

const tokens = (name: string) => name.toLowerCase().split(/[\s.,'"_-]+/).filter(Boolean);

/** api.svc_digilocker_document: whose application, and then whose document. */
function digilockerDocument(args: Record<string, unknown>): { status: string; document_id?: string; key?: string } {
  if (!digilocker) return { status: "method_unavailable" };
  const a = mine(String(args.p_user_id), String(args.p_application_id));
  if (!a) return { status: "denied" };
  if (!a.open) return { status: "closed" };
  const same = documents.filter((d) => d.applicationId === a.id && d.type === args.p_doc_type && live(d));
  if (same.some((d) => d.verification === "verified")) return { status: "verified" };
  const holder = tokens(String(args.p_holder_name));
  const asked = tokens(a.name);
  if (!asked.length || !asked.every((t) => holder.includes(t))) return { status: "name_mismatch" };
  if (args.p_holder_dob && args.p_holder_dob !== a.dob) return { status: "dob_mismatch" };
  for (const d of same.filter((x) => x.scanStatus !== "clean")) drop(d);
  const d: FakeDocument = {
    id: randomUUID(), applicationId: a.id, type: String(args.p_doc_type), source: "digilocker", issuer: String(args.p_issuer), scanStatus: "pending", scanNote: null, verification: "pending", rejectionReason: null,
    uploadedAt: null, scannedAt: null, key: `quarantine/${randomUUID()}`, uploadId: null, size: Number(args.p_size), sha256: String(args.p_sha256), contentType: String(args.p_content_type), deleted: false,
  };
  documents.push(d);
  return { status: "started", document_id: d.id, key: d.key };
}

/** The stand-in gateway's two document calls, in the contract of core/documents/digilocker.ts. NOT the real service. */
export function digilockerGateway(route: string, asked: Record<string, unknown>, holder: { name: string; dob: string }): { status: number; json?: unknown; bytes?: Buffer } | null {
  if (route === "documents") {
    if (asked.code !== "dl-ok") return { status: 403 };
    return { status: 200, json: { access: "dl-access-1", documents: wallet.map(({ ref, type, issuer }) => ({ ref, type, issuer, holder })) } };
  }
  if (route === "document") {
    const found = wallet.find((d) => d.ref === asked.ref);
    if (asked.access !== "dl-access-1" || !found) return { status: 403 };
    return { status: 200, bytes: readFileSync(path.join(__dirname, "../../../../packages/core/src/documents/fixtures", found.file)) };
  }
  return null;
}

export function documentsService(name: string, args: Record<string, unknown>): Answer | null {
  if (name === "svc_digilocker_document") return ok(digilockerDocument(args));
  if (name === "svc_documents_to_scan") {
    return ok(documents.filter((d) => live(d) && d.uploadedAt && d.scanStatus === "pending").map((d) => ({ id: d.id, key: d.key, sha256: d.sha256, size_bytes: d.size, content_type: d.contentType, waiting_seconds: 0 })));
  }
  if (name === "svc_document_result") {
    const d = documents.find((x) => x.id === args.p_id && live(x) && x.scanStatus === "pending");
    if (!d) return ok(false);
    d.scannedAt = new Date().toISOString();
    if (args.p_status !== "clean") {
      d.scanStatus = String(args.p_status);
      d.scanNote = (args.p_note as string | null) ?? null;
      return ok(true);
    }
    for (const other of documents.filter((x) => x.applicationId === d.applicationId && x.type === d.type && x.id !== d.id && live(x))) drop(other);
    Object.assign(d, { scanStatus: "clean", key: d.key.replace(/^quarantine\//, "documents/") });
    return ok(true);
  }
  if (name === "svc_files_to_delete") return ok(deletions);
  if (name === "svc_file_deleted") {
    deletions = deletions.filter((x) => x.id !== args.p_id);
    return ok(true);
  }
  return null;
}
