import { ApiError, openSession, rpc, touchSession, type SessionData } from "@newage/core/auth";
import { postgrestDeniedSink, withAccessDeniedAudit } from "@newage/core/audit";
import { NextResponse, type NextRequest } from "next/server";
import { shownKeys } from "../../../../../lib/apply-fields";
import { openValues, saveValues } from "../../../../../lib/apply-save";
import type { SaveValue, SubjectRow } from "../../../../../lib/apply-saver";
import { checkValue } from "../../../../../lib/apply-values";
import type { AppField, ViewAnswer } from "../../../../../lib/apply-view";
import { baseConfig, type BaseConfig } from "../../../../../lib/config";
import { addQuery, sameOrigin, to } from "../../../../../lib/http";
import { parseLang } from "../../../../../lib/messages";
import { readCappedBody, readCappedForm } from "../../../../../lib/read-capped";
import { gotrue, newSessionData, nowSeconds, SESSION_COOKIE, setSession } from "../../../../../lib/session-server";

// The one route that saves an application's answers: the fields that changed, as JSON, while a person types; or a whole
// section as a plain form post, with or without JavaScript. The page guard (proxy.ts) does not run on api routes, so this
// route keeps the session's clocks and tokens itself: a person who types for an hour is not signed out under their hands.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[a-z][A-Za-z0-9_]{0,39}$/;
// Room for a section of long answers in Hindi (three bytes a letter in a multipart post).
const FORM_BYTES = 1024 * 1024;
const JSON_BYTES = 128 * 1024;
const REFRESH_WITHIN_SECONDS = 120;

type Call = <T>(fn: string, args?: Record<string, unknown>) => Promise<T>;
type Ended = { expired?: "idle" | "absolute" | "refresh" };

const answer = (body: unknown, status = 200): NextResponse => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, private" } });

async function liveSession(req: NextRequest, cfg: BaseConfig): Promise<SessionData | Ended> {
  const raw = req.cookies.get(SESSION_COOKIE)?.value;
  const now = nowSeconds();
  const opened = raw ? openSession(raw, cfg.sessionSecret, now) : null;
  if (!opened?.ok) return opened && (opened.reason === "idle" || opened.reason === "absolute") ? { expired: opened.reason } : {};
  if (opened.session.kind !== "applicant") return {};
  const session = touchSession(opened.session, now);
  if (session.accessExp - now >= REFRESH_WITHIN_SECONDS) return session;
  try {
    const fresh = await gotrue(cfg).refresh(session.refreshToken);
    return newSessionData(session.kind, fresh, now, { issuedAt: session.issuedAt, ...(session.lang ? { lang: session.lang } : {}) });
  } catch {
    return { expired: "refresh" };
  }
}

function parseJson(bytes: Uint8Array): { application: string; values: [string, unknown][] } | null {
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes)) as { application?: unknown; values?: unknown };
    const { application, values } = body;
    if (typeof application !== "string" || !UUID.test(application) || typeof values !== "object" || values === null || Array.isArray(values)) return null;
    const entries = Object.entries(values);
    return entries.length > 0 && entries.length <= 200 ? { application, values: entries } : null;
  } catch {
    return null;
  }
}

/** One field as the form holds it: a string, or for subjects the rows its three boxes make. Null when it was not posted. */
function posted(form: FormData, f: AppField): string | SubjectRow[] | null {
  const name = `a.${f.key}`;
  if (f.type === "subjects") {
    if (!form.has(`${name}.name`)) return null;
    const [names, marks, outOf] = ["name", "marks", "out_of"].map((part) => form.getAll(`${name}.${part}`).map(String)) as [string[], string[], string[]];
    return names.map((n, i) => ({ name: n, marks: marks[i] ?? "", out_of: outOf[i] ?? "" }));
  }
  const v = form.get(name);
  return typeof v === "string" ? v : null;
}

async function saveSection(form: FormData, call: Call, cfg: BaseConfig, lang: "en" | "hi"): Promise<Response> {
  const application = String(form.get("application") ?? "");
  if (!UUID.test(application)) return new NextResponse(null, { status: 400 });
  const page = `/account/application/${application}`;
  const l = lang === "en" ? undefined : lang;
  const go = (path: string, q: Record<string, string | undefined> = {}, hash = "") => to(cfg.appUrl, addQuery(path, { ...q, lang: l }) + hash);
  const wanted = String(form.get("s") ?? "");

  const view = await call<ViewAnswer>("get_my_application", { p_application_id: application });
  // The application's own page says why it cannot be changed, or that nothing was found.
  if (!view.granted || view.application.status !== "draft" || !view.consent || !view.open) return go(page);
  const section = view.sections.find((s) => s.id === wanted);
  if (!section) return go(page);

  const stored = await openValues(view);
  const picked: [string, unknown][] = [];
  const inForm = new Set<string>();
  for (const f of section.fields) {
    const value = posted(form, f);
    if (value === null) continue;
    inForm.add(f.key);
    if (f.locked) continue;
    // Only what changed is written: an encrypted value is not sealed again, one that cannot be opened is not wiped by its
    // empty box, and the place to continue from stays where the person last typed.
    const checked = checkValue(f.key, value, new Date());
    if (checked.ok && JSON.stringify(checked.value) === JSON.stringify(stored.values[f.key] ?? (f.type === "subjects" ? [] : ""))) continue;
    picked.push([f.key, value]);
  }
  const result = picked.length > 0 ? await saveValues(call, application, picked, view.application.lead_id) : { saved: true as const, fields: {} };
  const here = { s: section.id };
  if (!result.saved) return go(page, { ...here, error: result.code });

  const values: Record<string, SaveValue> = { ...stored.values };
  for (const [key, value] of picked) {
    if (!result.fields[key]?.ok) continue;
    const checked = checkValue(key, value, new Date());
    if (checked.ok) values[key] = checked.value;
  }
  const results = Object.entries(result.fields);
  const bad = results.filter(([, r]) => !r.ok).map(([k, r]) => `${k}.${r.code}`);
  const took = results.filter(([, r]) => r.ok && r.value !== undefined).map(([k]) => k);
  const first = results.find(([, r]) => !r.ok)?.[0] ?? took[0];
  if (first !== undefined) return go(page, { ...here, bad: bad.join(",") || undefined, took: took.join(",") || undefined }, `#f-${first}`);

  const all = view.sections.flatMap((s) => s.fields);
  const before = shownKeys(all, (k) => String(stored.values[k] ?? ""));
  const shown = shownKeys(all, (k) => String(values[k] ?? ""));
  const asked = view.sections.filter((s) => s.fields.some((f) => shown.has(f.key)));
  const button = String(form.get("to") ?? "");
  if (button === "check") return go(`${page}/check`);
  if (button === "choices") return go("/account/apply", { lead: view.application.lead_id, app: application });
  if (view.sections.some((s) => s.id === button)) return go(page, { s: button });
  const at = view.sections.indexOf(section);
  if (button === "back") {
    const previous = asked.filter((s) => view.sections.indexOf(s) < at).at(-1);
    return previous ? go(page, { s: previous.id }) : go("/account");
  }
  // An answer that opened a field on this page: stay, so the field is seen.
  const opened = section.fields.find((f) => shown.has(f.key) && !before.has(f.key) && !f.locked && !inForm.has(f.key));
  if (opened) return go(page, here, `#f-${opened.key}`);
  const next = asked.find((s) => view.sections.indexOf(s) > at);
  return next ? go(page, { s: next.id }) : go(`${page}/check`);
}

export async function POST(req: NextRequest): Promise<Response> {
  let cfg: BaseConfig;
  try {
    cfg = baseConfig();
  } catch {
    return new NextResponse("Sign-in is not set up on this server.", { status: 503 });
  }
  const handle = async (r: Request): Promise<Response> => {
    if (!sameOrigin(r.headers, cfg.appUrl)) return new NextResponse(null, { status: 403 });
    const json = (r.headers.get("content-type") ?? "").startsWith("application/json");
    let body: ReturnType<typeof parseJson> = null;
    let form: FormData | null = null;
    if (json) {
      const bytes = await readCappedBody(r.body, JSON_BYTES);
      if (bytes === null) return new NextResponse(null, { status: 413 });
      body = parseJson(bytes);
      if (!body) return new NextResponse(null, { status: 400 });
    } else {
      const read = await readCappedForm(r, FORM_BYTES);
      if (read instanceof NextResponse) return read;
      form = read;
    }
    const lang = parseLang(String(form?.get("lang") ?? ""));
    const session = await liveSession(r as NextRequest, cfg);
    if (!("accessToken" in session)) {
      if (json) return answer({ code: "session" }, 401);
      return to(cfg.appUrl, addQuery("/sign-in", { expired: session.expired, lang: lang === "en" ? undefined : lang }));
    }
    if (body && body.values.some(([k]) => !KEY.test(k))) return answer({ saved: false, code: "unknown_field" });
    const call: Call = <T>(fn: string, args: Record<string, unknown> = {}) => rpc<T>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: session.accessToken }, fn, args);

    let res: Response;
    try {
      res = body ? answer(await saveValues(call, body.application, body.values)) : await saveSection(form!, call, cfg, lang);
    } catch (e) {
      // Nothing is logged: an error's words can carry an answer. A form post cannot keep what was typed, so it says so.
      const status = e instanceof ApiError ? e.status : 0;
      const code = e instanceof ApiError && e.code === "42501" ? "forbidden" : "failed";
      if (json) return status === 401 ? answer({ code: "session" }, 401) : code === "forbidden" ? answer({ saved: false, code }) : answer({ code }, 503);
      const id = String(form!.get("application") ?? "");
      return to(cfg.appUrl, addQuery(UUID.test(id) ? `/account/application/${id}` : "/account", { s: String(form!.get("s") ?? ""), error: code, lang: lang === "en" ? undefined : lang }));
    }
    setSession(res as NextResponse, session, cfg);
    return res;
  };
  return withAccessDeniedAudit(handle, postgrestDeniedSink({ baseUrl: `${cfg.supabaseUrl.replace(/\/$/, "")}/rest/v1`, anonKey: cfg.anonKey }), { trustedHops: cfg.trustedHops })(req);
}
