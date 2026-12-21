import { ApiError, openSession, rpc, type SessionData } from "@newage/core/auth";
import { postgrestDeniedSink, withAccessDeniedAudit } from "@newage/core/audit";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig, type BaseConfig } from "./config";
import { addQuery, sameOrigin, to } from "./http";
import { readCappedForm } from "./read-capped";
import { parseLang, type Lang } from "./messages";
import { nowSeconds, SESSION_COOKIE } from "./session-server";

// What every form handler of the applicant and parent portal needs, checked once: the site is configured, the post came from this site (a
// post from another site is a 403, which the layer around the handler reports as an access_denied event), and the session is an applicant
// session. The database then decides what this person may do.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ApplicantPost = {
  cfg: BaseConfig;
  session: SessionData;
  lang: Lang;
  /** A trimmed text field, "" when missing. */
  get: (k: string) => string;
  uuid: (k: string) => string | null;
  /** One api function, as the signed-in person. */
  call: <T>(fn: string, args?: Record<string, unknown>) => Promise<T>;
  /** To a path of this site, with codes and the language. */
  go: (path: string, q?: { done?: string; error?: string }) => NextResponse;
};

export async function applicantPost(req: NextRequest, run: (c: ApplicantPost) => Promise<Response>): Promise<Response> {
  let cfg: BaseConfig;
  try {
    cfg = baseConfig();
  } catch {
    return new NextResponse("Sign-in is not set up on this server.", { status: 503 });
  }
  const handle = async (r: Request): Promise<Response> => {
    if (!sameOrigin(r.headers, cfg.appUrl)) return new NextResponse(null, { status: 403 });
    const form = await readCappedForm(r);
    if (form instanceof NextResponse) return form;
    const cookie = (r as NextRequest).cookies.get(SESSION_COOKIE)?.value;
    const opened = cookie ? openSession(cookie, cfg.sessionSecret, nowSeconds()) : null;
    const lang = parseLang(String(form.get("lang") ?? (opened?.ok ? opened.session.lang : "") ?? ""));
    if (!opened?.ok || opened.session.kind !== "applicant") return to(cfg.appUrl, addQuery("/sign-in", { lang: lang === "en" ? undefined : lang }));
    const session = opened.session;
    const get = (k: string): string => {
      const v = form.get(k);
      return typeof v === "string" ? v.trim() : "";
    };
    return run({
      cfg,
      session,
      lang,
      get,
      uuid: (k) => (UUID.test(get(k)) ? get(k) : null),
      call: <T>(fn: string, args: Record<string, unknown> = {}) => rpc<T>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: session.accessToken }, fn, args),
      go: (path, q = {}) => to(cfg.appUrl, addQuery(path, { done: q.done, error: q.error, lang: lang === "en" ? undefined : lang })),
    });
  };
  return withAccessDeniedAudit(handle, postgrestDeniedSink({ baseUrl: `${cfg.supabaseUrl.replace(/\/$/, "")}/rest/v1`, anonKey: cfg.anonKey }), { trustedHops: cfg.trustedHops })(req);
}

/** The short error code for a failure that was raised (a refusal that was returned arrives as its own code). */
export const raisedFailure = (e: unknown): string => (e instanceof ApiError && e.code === "42501" ? "forbidden" : "failed");
