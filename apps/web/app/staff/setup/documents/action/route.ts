import { ApiError, openSession, rpc } from "@newage/core/auth";
import { DOCUMENT_TYPES } from "@newage/core/documents-client";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig } from "../../../../../lib/config";
import { sameOrigin, to } from "../../../../../lib/http";
import { readCappedForm } from "../../../../../lib/read-capped";
import { nowSeconds, SESSION_COOKIE } from "../../../../../lib/session-server";

const PAGE = "/staff/setup/documents";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ASKED_OF: readonly string[] = ["all", "nri_foreign", "if_applies"];

type Required = { type: string; for: string }[];

/** The list a programme's form asks for, or null when the form is not the one the page sends: every type once, each with a known answer. */
function requiredFrom(form: FormData): Required | null {
  if ([...form.keys()].some((k) => k.startsWith("for_") && !(DOCUMENT_TYPES as readonly string[]).includes(k.slice(4)))) return null;
  const list: Required = [];
  for (const type of DOCUMENT_TYPES) {
    const of = form.get(`for_${type}`);
    if (of === "no") continue;
    if (typeof of !== "string" || !ASKED_OF.includes(of)) return null;
    list.push({ type, for: of });
  }
  return list;
}

// What a programme asks for, and the college's DigiLocker approval. The database decides who may (setup.manage, second factor).
export async function POST(req: NextRequest): Promise<NextResponse> {
  let cfg;
  try {
    cfg = baseConfig();
  } catch {
    return new NextResponse("Sign-in is not set up on this server.", { status: 503 });
  }
  if (!sameOrigin(req.headers, cfg.appUrl)) return new NextResponse(null, { status: 403 });
  const opened = openSession(req.cookies.get(SESSION_COOKIE)?.value ?? "", cfg.sessionSecret, nowSeconds());
  if (!opened.ok || opened.session.kind !== "staff") return to(cfg.appUrl, "/staff/sign-in");
  const form = await readCappedForm(req);
  if (form instanceof NextResponse) return form;

  const kind = form.get("kind");
  const id = String(form.get("programme_id") ?? "");
  const programme = kind === "required" && UUID.test(id) ? id : null;
  const back = (error: string): NextResponse => to(cfg.appUrl, programme ? `${PAGE}?edit=${programme}&error=${error}#edit` : `${PAGE}?error=${error}`);

  let call: [string, Record<string, unknown>];
  if (kind === "required") {
    const list = requiredFrom(form);
    if (!programme || !list) return back("bad_input");
    call = ["set_required_documents", { p_programme_id: programme, p_required: list }];
  } else if (kind === "digilocker") {
    const ref = form.get("ref");
    if (typeof ref !== "string") return back("bad_input");
    if (ref.trim().length > 200) return back("too_long");
    call = ["set_digilocker_documents", { p_ref: ref.trim() }];
  } else if (kind === "clear") {
    call = ["set_digilocker_documents", { p_ref: "" }];
  } else {
    return back("bad_input");
  }

  try {
    const out = await rpc<{ status?: string } | null>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: opened.session.accessToken }, ...call);
    if (out?.status === "saved") return to(cfg.appUrl, `${PAGE}?done=saved`);
    return back(out?.status === "denied" ? "forbidden" : out?.status === "not_found" ? "not_found" : "failed");
  } catch (e) {
    return back(e instanceof ApiError && e.code === "42501" ? "forbidden" : "failed");
  }
}
