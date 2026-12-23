import { openSession, rpc, type SessionData } from "@newage/core/auth";
import { DIGILOCKER_TYPES, documentsRuntime, type DigiLockerType } from "@newage/core/documents";
import { DigiLockerError } from "@newage/core/parent";
import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { EnquiryConfig } from "./config";
import { FETCH_OUTCOMES, parseMyDocuments, type FetchOutcome } from "./documents";
import { to, withQuery } from "./http";
import type { Lang } from "./messages";
import { DIGILOCKER_COOKIE, PURPOSE_DIGILOCKER } from "./parent-flow";
import { digiLockerDocuments } from "./services";
import { api, nowSeconds, SESSION_COOKIE, setShortCookie } from "./session-server";
import { sealValue } from "./signed";

// The two ends of fetching a document from DigiLocker. NOT VERIFIED against the real service. The database decides whose
// application it is and whether the name and date of birth are the right person's; nothing is kept until it has said yes.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isType = (v: unknown): v is DigiLockerType => (DIGILOCKER_TYPES as readonly unknown[]).includes(v);
const page = (lang: Lang): string => withQuery("/account/documents", { lang });
/** Back at the application it was for: a parent has one for each child. The page says nothing for one that is not theirs. */
const said = (lang: Lang, dl: FetchOutcome, doc: DigiLockerType, app: string): string => `${withQuery("/account/documents", { dl, doc, app, lang })}#application-${app}`;

/** What the sealed cookie of a document fetch holds; every field is checked again on the way back. */
export type DocumentTrip = { state?: unknown; sub?: unknown; application?: unknown; type?: unknown };

const applicant = (req: NextRequest, cfg: EnquiryConfig): SessionData | null => {
  const raw = req.cookies.get(SESSION_COOKIE)?.value;
  const opened = raw ? openSession(raw, cfg.sessionSecret, nowSeconds()) : null;
  return opened?.ok && opened.session.kind === "applicant" ? opened.session : null;
};

export async function startDocumentFetch(req: NextRequest, cfg: EnquiryConfig, form: FormData, lang: Lang): Promise<NextResponse> {
  const session = applicant(req, cfg);
  if (!session) return to(cfg.appUrl, withQuery("/sign-in", { lang }));
  const application = String(form.get("application_id") ?? "");
  const type = String(form.get("doc_type") ?? "");
  if (!UUID.test(application) || !isType(type)) return to(cfg.appUrl, page(lang));
  const back = (dl: FetchOutcome) => to(cfg.appUrl, said(lang, dl, type, application));
  const mine = await api(session, "my_documents").then(parseMyDocuments, () => null);
  if (!mine) return back("failed");
  const app = mine.applications.find((a) => a.id === application);
  // Not an application of theirs: nothing to do, and nothing to tell.
  if (!app) return to(cfg.appUrl, page(lang));
  if (!app.open) return back(app.consentNeeded ? "consent_needed" : "closed");
  if (app.documents.some((d) => d.type === type && d.verification === "verified")) return back("verified");
  const gateway = digiLockerDocuments(cfg);
  if (!mine.digilocker || !gateway || !documentsRuntime(process.env)) return back("unavailable");
  const state = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(gateway.authorizeUrl(state), 303);
  setShortCookie(res, DIGILOCKER_COOKIE, sealValue({ kind: "documents", state, sub: session.sub, lang, application, type }, cfg.sessionSecret, PURPOSE_DIGILOCKER, nowSeconds() + 600), 600, "/", cfg);
  return res;
}

export async function finishDocumentFetch(req: NextRequest, cfg: EnquiryConfig, trip: DocumentTrip, lang: Lang): Promise<NextResponse> {
  // The cookie is spent whatever happens next.
  const done = (path: string) => {
    const res = to(cfg.appUrl, path);
    setShortCookie(res, DIGILOCKER_COOKIE, "", 0, "/", cfg);
    return res;
  };
  const session = applicant(req, cfg);
  const url = new URL(req.url);
  const { application, type } = trip;
  // Someone else's way back, or a trip nobody started: nothing is asked and nothing is said.
  if (!session || trip.sub !== session.sub || trip.state !== url.searchParams.get("state") || typeof application !== "string" || !isType(type)) return done(page(lang));
  const back = (dl: FetchOutcome) => done(said(lang, dl, type, application));
  const gateway = digiLockerDocuments(cfg);
  try {
    const runtime = documentsRuntime(process.env);
    if (!gateway || !runtime) return back("unavailable");
    // No code means they did not approve.
    const { access, documents } = await gateway.list(url.searchParams.get("code") ?? "");
    const doc = documents.find((d) => d.type === type);
    if (!doc) return back("none");
    const { bytes, contentType } = await gateway.fetch(access, doc.ref);
    const row = await rpc<{ status: string; document_id?: string; key?: string }>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.serviceKey, token: cfg.serviceKey }, "svc_digilocker_document", {
      p_user_id: session.sub, p_application_id: application, p_doc_type: type, p_issuer: doc.issuer, p_issuer_ref: doc.ref, p_holder_name: doc.holder.name, p_holder_dob: doc.holder.dob,
      p_size: bytes.length, p_sha256: createHash("sha256").update(bytes).digest("hex"), p_content_type: contentType,
    });
    if (row.status !== "started" || !row.document_id || !row.key) return back((FETCH_OUTCOMES as readonly string[]).includes(row.status) ? (row.status as FetchOutcome) : "failed");
    await runtime.store.put(row.key, bytes, contentType);
    const finished = await api<{ status: string }>(session, "finish_document", { p_document_id: row.document_id });
    return back(finished.status === "finished" ? "ok" : "failed");
  } catch (e) {
    // Nothing is logged: this code holds a name and a date of birth.
    return back(e instanceof DigiLockerError ? (e.code === "declined" ? "declined" : "unavailable") : "failed");
  }
}
