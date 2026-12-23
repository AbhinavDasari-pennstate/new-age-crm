import { ApiError } from "@newage/core/auth";
import { applyFormEdit } from "@newage/core/forms";
import { randomInt } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { anchorOf, boxOf, builderEdit, FORM_COOKIE, isIntent, type ApplicationForm, type Typed } from "../../../../../lib/forms-builder";
import { to, withQuery } from "../../../../../lib/http";
import { nowSeconds, setShortCookie } from "../../../../../lib/session-server";
import { sealValue } from "../../../../../lib/signed";
import { raisedCode, staffPost } from "../../../../../lib/staff-route";

// The form builder's one post handler. A change is made to the draft it reads and saved under the revision the page showed,
// so a stale page changes nothing. The database decides who may (setup.manage, with a second factor) and checks the form
// again; this turns every refusal into a code and keeps what was typed for the box it came from.
const LIST = "/staff/setup/forms";
const KEEP_SECONDS = 300;
const random = (): number => randomInt(0, 2 ** 32) / 2 ** 32;

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const programme = c.uuid("programme");
    if (!programme) return c.go(LIST, { error: "bad_input" });
    const page = `${LIST}/${programme}`;
    const intent = c.get("intent");
    const revision = c.get("revision");
    if (!/^\d{1,9}$/.test(revision) || (intent !== "publish" && !isIntent(intent))) return c.go(page, { error: "bad_input" });
    const box = boxOf(intent, c.get);
    const refuse = (error: string): NextResponse => {
      // A stale page shows the form as it now stands.
      if (!box || error === "changed") return c.go(page, { error });
      const res = to(c.cfg.appUrl, `${withQuery(page, { edit: box, error })}#edit`);
      const values = Object.fromEntries([...c.form.entries()].filter((e): e is [string, string] => typeof e[1] === "string").map(([k, v]) => [k, v.slice(0, 4000)]));
      // ponytail: a browser drops a cookie over 4096 bytes, so a very long box of options comes back as it was saved.
      const typed: Typed = { programme, edit: box, values, picked: c.form.getAll("field").map(String).slice(0, 150) };
      setShortCookie(res, FORM_COOKIE, sealValue(typed, c.cfg.sessionSecret, "form", nowSeconds() + KEEP_SECONDS), KEEP_SECONDS, LIST, c.cfg);
      return res;
    };
    try {
      if (!isIntent(intent)) {
        const r = await c.call<{ published: boolean; code: string }>("publish_application_form", { p_programme_id: programme, p_revision: Number(revision) });
        return c.go(page, r.published ? { done: "published" } : { error: r.code });
      }
      const current = await c.call<ApplicationForm>("get_application_form", { p_programme_id: programme });
      if (!current.granted) return refuse(current.code);
      if (current.revision !== Number(revision)) return refuse("changed");
      const posted = { get: c.get, all: (k: string) => c.form.getAll(k).map(String) };
      const edit = builderEdit(intent, posted, current.definition, current.published_version !== null);
      if (typeof edit === "string") return refuse(edit);
      const next = applyFormEdit(current.definition, edit, random);
      if (!next.ok) return refuse(next.code);
      const saved = await c.call<{ saved: boolean; code: string }>("save_application_form", { p_programme_id: programme, p_definition: next.definition, p_revision: current.revision });
      if (!saved.saved) return refuse(saved.code);
      const anchor = anchorOf(edit, current.definition, next.definition);
      return to(c.cfg.appUrl, `${withQuery(page, { done: "saved" })}${anchor && `#${anchor}`}`);
    } catch (e) {
      if (e instanceof ApiError) return refuse(raisedCode(e));
      throw e;
    }
  });
}
