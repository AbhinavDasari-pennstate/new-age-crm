import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openValue } from "../../../../../lib/signed";
import { ENV, fakeFetch, staffCookie } from "../../../../../lib/test-support";
import { POST } from "./route";

const PROGRAMME = "33333333-3333-4333-8333-000000000001";
const PAGE = `https://app.test/staff/setup/forms/${PROGRAMME}`;
const now = () => Math.floor(Date.now() / 1000);
const ROOM = { key: "q_room0001", required: false, type: "choice", label: { en: "Room", hi: "कमरा" }, options: [{ value: "Shared", en: "Shared", hi: "साझा" }] };
const DEFINITION = { sections: [{ id: "s_one", title: { en: "One", hi: "एक" }, fields: [ROOM] }] };
const read = (extra: Record<string, unknown> = {}) => ({ json: { granted: true, code: "ok", definition: DEFINITION, revision: 4, source: "draft", published_version: null, published_at: null, ...extra } });
const saved = { json: { saved: true, code: "ok", revision: 5 } };

const post = (fields: [string, string][] | Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: staffCookie() }) => {
  const form = new FormData();
  for (const [k, v] of Array.isArray(fields) ? fields : Object.entries(fields)) form.append(k, v);
  return new NextRequest("https://app.test/staff/setup/forms/action", { method: "POST", body: form, headers });
};
const at = { programme: PROGRAMME, revision: "4" };
const serve = (routes: Parameters<typeof fakeFetch>[0]) => {
  const f = fakeFetch(routes);
  vi.stubGlobal("fetch", f.fetch);
  return f;
};
const where = (res: Response) => res.headers.get("location");
const sent = (f: ReturnType<typeof fakeFetch>, fn: string) => JSON.parse(f.calls.find((c) => c.url.endsWith(`/${fn}`))?.body ?? "null");
const kept = (res: Response) => {
  const cookie = (res as unknown as { headers: Headers }).headers.getSetCookie().find((c) => c.startsWith("na_form=")) ?? "";
  return { cookie, value: openValue<{ programme: string; edit: string; values: Record<string, string>; picked: string[] }>(/=([^;]*)/.exec(cookie)?.[1], ENV.SESSION_SECRET ?? "", "form", now()) };
};

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /staff/setup/forms/action", () => {
  it("makes one change to the form it read and saves it under the revision the page showed", async () => {
    const f = serve({ get_application_form: read(), save_application_form: saved });
    const res = await POST(post({ ...at, intent: "add_section", title_en: "Marks", title_hi: "अंक" }));
    expect(where(res)).toMatch(new RegExp(`^${PAGE}\\?done=saved#s-s_[A-Za-z0-9]{8}$`));
    const body = sent(f, "save_application_form");
    expect(body).toMatchObject({ p_programme_id: PROGRAMME, p_revision: 4 });
    expect(body.p_definition.sections.map((s: { title: { en: string } }) => s.title.en)).toEqual(["One", "Marks"]);
  });

  it("adds every ticked field at once", async () => {
    const f = serve({ get_application_form: read(), save_application_form: saved });
    const res = await POST(post([["programme", PROGRAMME], ["revision", "4"], ["intent", "add_fields"], ["section", "s_one"], ["field", "quota"], ["field", "legal_name"]]));
    expect(where(res)).toBe(`${PAGE}?done=saved#s-s_one`);
    expect(sent(f, "save_application_form").p_definition.sections[0].fields.map((x: { key: string }) => x.key)).toEqual(["q_room0001", "legal_name", "quota"]);
  });

  it("writes a field's condition and options as the boxes send them", async () => {
    const f = serve({ get_application_form: read(), save_application_form: saved });
    await POST(post({ ...at, intent: "add_own", section: "s_one", label_en: "Why", label_hi: "क्यों", type: "text", required: "1", show_if: "q_room0001:Shared", help_en: "", help_hi: "" }));
    const added = sent(f, "save_application_form").p_definition.sections[0].fields[1];
    expect(added).toMatchObject({ required: true, type: "text", show_if: { field: "q_room0001", value: "Shared" } });
    expect(added).not.toHaveProperty("help");
  });

  it("does not save a page that is behind: someone else changed the form", async () => {
    const f = serve({ get_application_form: read({ revision: 5 }) });
    expect(where(await POST(post({ ...at, intent: "field_remove", key: "q_room0001" })))).toBe(`${PAGE}?error=changed`);
    expect(f.calls).toHaveLength(1);
    serve({ get_application_form: read(), save_application_form: { json: { saved: false, code: "changed", revision: 6 } } });
    expect(where(await POST(post({ ...at, intent: "field_remove", key: "q_room0001" })))).toBe(`${PAGE}?error=changed`);
  });

  it("refuses an edit before saving and keeps what was typed in a sealed cookie for that box", async () => {
    const f = serve({ get_application_form: read() });
    const res = await POST(post({ ...at, intent: "add_own", section: "s_one", label_en: "Why", label_hi: "", type: "text" }));
    expect(where(res)).toBe(`${PAGE}?edit=own-s_one&error=missing_label#edit`);
    expect(f.calls).toHaveLength(1);
    const { cookie, value } = kept(res);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/staff\/setup\/forms/);
    expect(value).toMatchObject({ programme: PROGRAMME, edit: "own-s_one", values: { label_en: "Why", type: "text" } });
    expect(where(await POST(post({ ...at, intent: "add_own", section: "s_one", label_en: "W", label_hi: "क", type: "choice", options: "no hindi" })))).toBe(`${PAGE}?edit=own-s_one&error=bad_options#edit`);
  });

  it("passes on the database's refusal of a question, with what was typed", async () => {
    serve({ get_application_form: read(), save_application_form: { json: { saved: false, code: "use_own_field" } } });
    const res = await POST(post({ ...at, intent: "add_own", section: "s_one", label_en: "Your caste", label_hi: "आपकी जाति", type: "text" }));
    expect(where(res)).toBe(`${PAGE}?edit=own-s_one&error=use_own_field#edit`);
    expect(kept(res).value?.values.label_en).toBe("Your caste");
  });

  it("keeps the type of a question once the form has a published version", async () => {
    const change = { ...at, intent: "change_field", key: "q_room0001", label_en: "Room", label_hi: "कमरा", type: "text", options: "Shared | साझा" };
    const before = serve({ get_application_form: read(), save_application_form: saved });
    await POST(post(change));
    expect(sent(before, "save_application_form").p_definition.sections[0].fields[0].type).toBe("text");
    const after = serve({ get_application_form: read({ published_version: 1 }), save_application_form: saved });
    await POST(post(change));
    expect(sent(after, "save_application_form").p_definition.sections[0].fields[0]).toMatchObject({ type: "choice", options: [{ value: "Shared" }] });
  });

  it("publishes the revision the page showed, and passes a refusal on", async () => {
    const f = serve({ publish_application_form: { json: { published: true, code: "ok", version: 1 } } });
    expect(where(await POST(post({ ...at, intent: "publish" })))).toBe(`${PAGE}?done=published`);
    expect(sent(f, "publish_application_form")).toEqual({ p_programme_id: PROGRAMME, p_revision: 4 });
    serve({ publish_application_form: { json: { published: false, code: "empty_section" } } });
    expect(where(await POST(post({ ...at, intent: "publish" })))).toBe(`${PAGE}?error=empty_section`);
  });

  it("shows a role that may not, and a raised refusal, as codes", async () => {
    serve({ get_application_form: { json: { granted: false, code: "not_permitted" } } });
    expect(where(await POST(post({ ...at, intent: "field_remove", key: "q_room0001" })))).toBe(`${PAGE}?error=not_permitted`);
    serve({ publish_application_form: { json: { published: false, code: "mfa_required" } } });
    expect(where(await POST(post({ ...at, intent: "publish" })))).toBe(`${PAGE}?error=mfa_required`);
    serve({ publish_application_form: { status: 403, json: { code: "42501", message: "no" } } });
    expect(where(await POST(post({ ...at, intent: "publish" })))).toBe(`${PAGE}?error=forbidden`);
  });

  it("refuses bad input without asking the database", async () => {
    const f = serve({});
    expect(where(await POST(post({ programme: "../x", revision: "4", intent: "publish" })))).toBe("https://app.test/staff/setup/forms?error=bad_input");
    for (const bad of [{ revision: "x" }, { revision: "-1" }, { revision: "" }, { intent: "drop" }, { intent: "" }]) {
      expect(where(await POST(post({ ...at, intent: "publish", ...bad })))).toBe(`${PAGE}?error=bad_input`);
    }
    expect(f.calls).toEqual([]);
  });

  it("refuses another site and anyone who is not staff from college sign-in, asking nobody", async () => {
    const f = serve({});
    const fields = { ...at, intent: "publish" };
    expect((await POST(post(fields, { origin: "https://evil.test", cookie: staffCookie() }))).status).toBe(403);
    expect(where(await POST(post(fields, { origin: "https://app.test" })))).toBe("https://app.test/staff/sign-in");
    expect(where(await POST(post(fields, { origin: "https://app.test", cookie: staffCookie("google", "applicant") })))).toBe("https://app.test/staff/sign-in");
    expect(where(await POST(post(fields, { origin: "https://app.test", cookie: staffCookie("email") })))).toBe("https://app.test/staff/sign-in?error=sso_required");
    expect(f.calls).toEqual([]);
  });
});
