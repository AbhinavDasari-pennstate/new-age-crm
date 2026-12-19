import { ApiError, decodeClaims, isStaffSso, openSession, rpc, type SessionData } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig, type BaseConfig } from "./config";
import { addQuery, safeBack, sameOrigin, to } from "./http";
import { readCappedBody } from "./read-capped";
import { parseLang, type Lang } from "./messages";
import { nowSeconds, SESSION_COOKIE } from "./session-server";

// What every staff form handler needs, checked once: the site is configured, the post came from this site, and the session is a
// staff session that came from college SSO (R1-M4 follow-up 15). The database then decides whether this person may do the thing.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type StaffPost = {
  cfg: BaseConfig;
  session: SessionData;
  lang: Lang;
  form: FormData;
  /** A trimmed text field, "" when missing. */
  get: (k: string) => string;
  /** A field that is an id, or null. */
  uuid: (k: string) => string | null;
  /** Every value of a repeated field that is an id (checkboxes). */
  uuids: (k: string) => string[];
  /** One api function, as the signed-in person. */
  call: <T>(fn: string, args?: Record<string, unknown>) => Promise<T>;
  /** Back to the page the form came from (its `back` field), or the fallback, with a done or error code. */
  back: (fallback: string, q: { done?: string; error?: string }) => NextResponse;
  /** To a path of our own choosing, with codes, and any plain values the page should get back (what the person had chosen). */
  go: (path: string, q?: { done?: string; error?: string; keep?: Record<string, string> }) => NextResponse;
};

/** The short error code for a failure that was raised (a refusal that was returned arrives as its own code). */
export function raisedCode(e: unknown): string {
  if (!(e instanceof ApiError)) return "failed";
  if (e.code === "42501") return "forbidden";
  if (e.code === "23505") return "duplicate";
  if (e.code === "23514") return "check";
  if (e.code === "22023") return "bad_input";
  return "failed";
}

// `maxBytes` is for a route that takes a file: the body is counted as it arrives and refused (413) at the first byte over, so an upload
// is never taken into memory whole. Without it the form is read as before.
export async function staffPost(req: NextRequest, run: (c: StaffPost) => Promise<NextResponse>, opts: { maxBytes?: number } = {}): Promise<NextResponse> {
  let cfg: BaseConfig;
  try {
    cfg = baseConfig();
  } catch {
    return new NextResponse("Sign-in is not set up on this server.", { status: 503 });
  }
  if (!sameOrigin(req.headers, cfg.appUrl)) return new NextResponse(null, { status: 403 });
  const opened = openSession(req.cookies.get(SESSION_COOKIE)?.value ?? "", cfg.sessionSecret, nowSeconds());
  if (!opened.ok || opened.session.kind !== "staff") return to(cfg.appUrl, "/staff/sign-in");
  if (!isStaffSso(decodeClaims(opened.session.accessToken))) return to(cfg.appUrl, "/staff/sign-in?error=sso_required");
  const session = opened.session;
  let form: FormData;
  if (opts.maxBytes === undefined) form = await req.formData();
  else {
    const bytes = await readCappedBody(req.body, opts.maxBytes);
    if (bytes === null) return new NextResponse(null, { status: 413 });
    try {
      form = await new Response(bytes as BodyInit, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
    } catch {
      return new NextResponse(null, { status: 400 });
    }
  }
  const get = (k: string): string => {
    const v = form.get(k);
    return typeof v === "string" ? v.trim() : "";
  };
  const go = (path: string, q: { done?: string; error?: string; keep?: Record<string, string> } = {}): NextResponse => to(cfg.appUrl, addQuery(path, { ...q.keep, done: q.done, error: q.error }));
  return run({
    cfg,
    session,
    lang: parseLang(session.lang),
    form,
    get,
    uuid: (k) => (UUID.test(get(k)) ? get(k) : null),
    uuids: (k) => form.getAll(k).filter((v): v is string => typeof v === "string" && UUID.test(v)),
    call: <T>(fn: string, args: Record<string, unknown> = {}) => rpc<T>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: session.accessToken }, fn, args),
    back: (fallback, q) => go(safeBack(get("back"), fallback), q),
    go,
  });
}
