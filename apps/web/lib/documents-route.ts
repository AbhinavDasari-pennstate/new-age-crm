import { ApiError, openSession, rpc } from "@newage/core/auth";
import { postgrestDeniedSink, withAccessDeniedAudit } from "@newage/core/audit";
import { documentsRuntime, type LocalDocumentStore } from "@newage/core/documents";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig, type BaseConfig } from "./config";
import { sameOrigin } from "./http";
import { readCappedBody } from "./read-capped";
import { nowSeconds, SESSION_COOKIE } from "./session-server";
import { missingParts } from "./upload";

// What the four JSON routes of the upload share: this site, a small body, an applicant session, a file store, and then the
// database decides as the signed-in person. Nothing is cached, and a failure never carries the database's words.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const answer = (status: string, more: Record<string, unknown> = {}, http = 200): NextResponse =>
  NextResponse.json({ status, ...more }, { status: http, headers: { "cache-control": "no-store" } });

export const badInput = (): NextResponse => answer("bad_input", {}, 400);
export const gone = (): NextResponse => answer("gone", {}, 404);

export type Upload = { key: string; upload_id: string | null; size_bytes: number; finished: boolean };

export type DocumentsPost = {
  store: LocalDocumentStore;
  body: Record<string, unknown>;
  /** A field of the body that is a uuid, or null. */
  uuid: (k: string) => string | null;
  /** One api function, as the signed-in person. */
  call: <T>(fn: string, args?: Record<string, unknown>) => Promise<T>;
  /** The person's own upload by document id, or null when there is none for them. */
  upload: (documentId: string) => Promise<Upload | null>;
};

/**
 * The part numbers of an upload that have arrived, or null when the upload is gone. A file already put together (the finish
 * reached the store but not the database) has nothing left to send.
 */
export async function arrived(store: LocalDocumentStore, key: string, uploadId: string, size: number): Promise<number[] | null> {
  const parts = await store.parts(key, uploadId);
  if (parts) return parts.map((p) => p.part);
  return (await store.complete(key, uploadId, size)) === "done" ? missingParts(size, []) : null;
}

function parseObject(bytes: Uint8Array): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function documentsPost(req: NextRequest, run: (c: DocumentsPost) => Promise<Response>): Promise<Response> {
  let cfg: BaseConfig;
  try {
    cfg = baseConfig();
  } catch {
    return answer("off", {}, 503);
  }
  const handle = async (r: Request): Promise<Response> => {
    if (!sameOrigin(r.headers, cfg.appUrl)) return answer("denied", {}, 403);
    const bytes = await readCappedBody(r.body, 2048);
    if (bytes === null) return answer("bad_input", {}, 413);
    const body = parseObject(bytes);
    if (!body) return badInput();
    const cookie = (r as NextRequest).cookies.get(SESSION_COOKIE)?.value;
    const opened = cookie ? openSession(cookie, cfg.sessionSecret, nowSeconds()) : null;
    if (!opened?.ok || opened.session.kind !== "applicant") return answer("signed_out", {}, 401);
    const runtime = documentsRuntime(process.env);
    if (!runtime) return answer("off", {}, 404);
    const token = opened.session.accessToken;
    const call = <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => rpc<T>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token }, fn, args);
    try {
      return await run({
        store: runtime.store,
        body,
        uuid: (k) => (typeof body[k] === "string" && UUID.test(body[k]) ? body[k] : null),
        call,
        upload: (documentId) => call<Upload | null>("my_upload", { p_document_id: documentId }),
      });
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.status === 401) return answer("signed_out", {}, 401);
      return e.code === "42501" ? answer("denied", {}, 403) : answer("failed", {}, 502);
    }
  };
  return withAccessDeniedAudit(handle, postgrestDeniedSink({ baseUrl: `${cfg.supabaseUrl.replace(/\/$/, "")}/rest/v1`, anonKey: cfg.anonKey }), { trustedHops: cfg.trustedHops })(req);
}
