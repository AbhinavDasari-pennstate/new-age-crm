import { AADHAAR_MARKER, verhoeffCheckDigit } from "@newage/core/aadhaar";
import { openSession, sealSession, type SessionData } from "@newage/core/auth";
import { fromPgBytea } from "@newage/core/crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sealValue } from "../../../../../lib/apply-save";
import { contactCrypto } from "../../../../../lib/leads-crypto";
import { cryptoEnv, ENV, fakeFetch, jwt, tokenResponse, type Call } from "../../../../../lib/test-support";
import { POST } from "./route";

const APP = "11111111-1111-4111-8111-000000000001";
const LEAD = "22222222-2222-4222-8222-000000000002";
const AADHAAR = `23412341234${verhoeffCheckDigit("23412341234")}`;
const now = () => Math.floor(Date.now() / 1000);

const session = (over: Partial<SessionData> = {}): SessionData => ({ kind: "applicant", sub: "u1", accessToken: "AT", refreshToken: "RT", accessExp: now() + 3000, issuedAt: now() - 60, lastActive: now() - 10, ...over });
const cookie = (s: SessionData) => `na_session=${sealSession(s, ENV.SESSION_SECRET ?? "")}`;

function post(body: BodyInit, type: string | null, opts: { session?: SessionData | null; origin?: string } = {}): NextRequest {
  const s = opts.session === undefined ? session() : opts.session;
  return new NextRequest("https://app.test/api/v1/application/save", {
    method: "POST",
    body,
    headers: { origin: opts.origin ?? "https://app.test", ...(type ? { "content-type": type } : {}), ...(s ? { cookie: cookie(s) } : {}) },
  });
}
const save = (values: Record<string, unknown>, opts: Parameters<typeof post>[2] = {}, application = APP) => POST(post(JSON.stringify({ application, values }), "application/json", opts));
function formPost(entries: [string, string][], opts: Parameters<typeof post>[2] = {}): Promise<Response> {
  const form = new FormData();
  for (const [k, v] of entries) form.append(k, v);
  return POST(post(form, null, opts));
}

const saved = (c: Call) => {
  const args = JSON.parse(c.body) as { p_values: Record<string, unknown>; p_sealed: Record<string, unknown> };
  return { json: { saved: true, fields: Object.fromEntries(Object.keys({ ...args.p_values, ...args.p_sealed }).map((k) => [k, { ok: true }])) } };
};
type Routes = Parameters<typeof fakeFetch>[0];
function backend(extra: Routes = {}) {
  const f = fakeFetch({ "rpc/save_application_fields": saved, "rpc/my_applications": { json: [{ id: APP, lead_id: LEAD }] }, "rpc/log_access_denied": { json: {} }, ...extra });
  vi.stubGlobal("fetch", f.fetch);
  const call = (name: string) => f.calls.filter((c) => c.url.includes(`rpc/${name}`));
  return { ...f, call, args: () => JSON.parse(call("save_application_fields")[0]!.body) as { p_application_id: string; p_values: Record<string, unknown>; p_sealed: Record<string, string> } };
}
const open = async (bytea: string, key: string) => (await contactCrypto()).env.decrypt(fromPgBytea(bytea), { field: `application.${key}`, subjectId: LEAD });

beforeEach(async () => {
  for (const [k, v] of Object.entries({ ...ENV, ...(await cryptoEnv()) })) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("who may save", () => {
  it("refuses a post from another site and calls nothing", async () => {
    const b = backend();
    const res = await save({ legal_name: "Asha" }, { origin: "https://evil.test" });
    expect(res.status).toBe(403);
    expect(b.call("save_application_fields")).toHaveLength(0);
  });

  it("answers a save without a session, a staff session or an idle one with session ended", async () => {
    const b = backend();
    for (const s of [null, session({ kind: "staff" }), session({ lastActive: now() - 31 * 60 })]) {
      const res = await save({ legal_name: "Asha" }, { session: s });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ code: "session" });
    }
    expect(b.call("save_application_fields")).toHaveLength(0);
  });

  it("sends a form post without a session to sign-in, saying why", async () => {
    backend();
    for (const s of [null, session({ lastActive: now() - 31 * 60 })]) {
      const res = await formPost([["application", APP], ["s", "about"]], { session: s });
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("https://app.test/sign-in?expired=unsaved");
    }
  });

  it("moves the idle clock on a save, so typing keeps the session alive", async () => {
    backend();
    const res = await save({ legal_name: "Asha" }, { session: session({ lastActive: now() - 29 * 60 }) });
    const set = res.headers.getSetCookie().find((c) => c.startsWith("na_session="))!;
    const opened = openSession(decodeURIComponent(set.slice("na_session=".length).split(";")[0]!), ENV.SESSION_SECRET!, now());
    expect(opened.ok && opened.session.lastActive).toBeGreaterThanOrEqual(now() - 1);
  });

  it("refreshes a token about to lapse, which the page guard never sees on an api call", async () => {
    const b = backend({ "/auth/v1/token": { json: tokenResponse({ aal: "aal1", exp: 9999999999 }) } });
    const res = await save({ legal_name: "Asha" }, { session: session({ accessExp: now() + 30 }) });
    expect(res.status).toBe(200);
    expect(b.call("save_application_fields")[0]!.headers.authorization).toBe(`Bearer ${jwt({ aal: "aal1", exp: 9999999999 })}`);
  });
});

describe("what is refused before anything is read", () => {
  it("a body over the cap, a body that is not the shape, and keys no form could have", async () => {
    const b = backend();
    expect((await save({ q_whyus001: "a".repeat(200_000) })).status).toBe(413);
    expect((await POST(post("{", "application/json"))).status).toBe(400);
    expect((await save({ legal_name: "A" }, {}, "nope")).status).toBe(400);
    for (const key of ["__proto__", "a b", "x".repeat(60)]) {
      const res = await POST(post(`{"application":"${APP}","values":{${JSON.stringify(key)}:"1"}}`, "application/json"));
      expect(await res.json()).toEqual({ saved: false, code: "unknown_field" });
    }
    expect(b.calls).toHaveLength(0);
  });
});

describe("one field saved as it is typed", () => {
  it("writes a plain answer without reading the application, so no read of protected values is logged", async () => {
    const b = backend();
    const res = await save({ legal_name: "  Asha Verma " });
    expect(await res.json()).toEqual({ saved: true, fields: { legal_name: { ok: true } } });
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(b.args()).toEqual({ p_application_id: APP, p_values: { legal_name: "Asha Verma" }, p_sealed: {} });
    expect(b.calls.map((c) => c.url.split("/").at(-1))).toEqual(["save_application_fields"]);
  });

  it("encrypts a sealed value under the profile the database names, whatever the request says", async () => {
    const b = backend();
    await POST(post(JSON.stringify({ application: APP, lead_id: "someone-else", values: { father_phone: "98765 43210", passport_no: "" } }), "application/json"));
    const { p_values, p_sealed } = b.args();
    expect(p_values).toEqual({});
    expect(p_sealed.passport_no).toBe("");
    expect(p_sealed.father_phone).toMatch(/^\\x[0-9a-f]+$/);
    expect(await open(p_sealed.father_phone!, "father_phone")).toBe("+919876543210");
    expect(b.calls.every((c) => !c.body.includes("9876543210"))).toBe(true);
  });

  it("is refused as no access when the application is not one of this person's", async () => {
    const b = backend({ "rpc/my_applications": { json: [] } });
    const res = await save({ father_phone: "9876543210" });
    expect(await res.json()).toEqual({ saved: false, code: "no_access" });
    expect(b.call("save_application_fields")).toHaveLength(0);
  });

  it("never lets an Aadhaar number reach the database, and says so", async () => {
    const b = backend();
    const res = await save({ q_whyus001: `it is ${AADHAAR}`, apaar_id: AADHAAR });
    expect(await res.json()).toEqual({ saved: true, fields: { q_whyus001: { ok: true, value: `it is ${AADHAAR_MARKER}` }, apaar_id: { ok: false, code: "aadhaar" } } });
    expect(b.calls.every((c) => !c.body.includes(AADHAAR))).toBe(true);
    expect(b.args().p_sealed).toEqual({});
  });

  it("says what the web tier refused and what the database refused, field by field", async () => {
    const b = backend({ "rpc/save_application_fields": { json: { saved: true, fields: { legal_name: { ok: false, code: "locked" } } } } });
    const res = await save({ legal_name: "Asha", class12_year: "1800" });
    expect(await res.json()).toEqual({ saved: true, fields: { legal_name: { ok: false, code: "locked" }, class12_year: { ok: false, code: "bad_value" } } });
    expect(b.args().p_values).toEqual({ legal_name: "Asha" });
  });

  it.each(["unknown_field", "no_access", "already_submitted", "consent_needed", "closed"])("passes on the database's refusal %s", async (code) => {
    backend({ "rpc/save_application_fields": { json: { saved: false, code } } });
    expect(await (await save({ legal_name: "Asha" })).json()).toEqual({ saved: false, code });
  });

  it("answers a database failure as one to try again, and logs nothing", async () => {
    backend({ "rpc/save_application_fields": { status: 500, json: { message: "bad value Asha Verma" } } });
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "info")];
    const res = await save({ legal_name: "Asha Verma" });
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("Asha");
    for (const l of logs) expect(l).not.toHaveBeenCalled();
  });
});

// ---- the whole section, posted by a form (with or without JavaScript) ---------------------------------------------------

const field = (key: string, type: string, over: Record<string, unknown> = {}) => ({ key, type, required: false, locked: false, label: { en: key, hi: key }, options: [], show_if: [], ...over });
async function view(over: { father?: string; locked?: boolean; quota?: string } = {}) {
  return {
    granted: true,
    application: { id: APP, lead_id: LEAD, status: "draft", programmes: [] },
    consent: true,
    open: true,
    resume_key: null,
    missing: [],
    sections: [
      {
        id: "about",
        title: { en: "About", hi: "About" },
        fields: [
          field("legal_name", "text", over.locked ? { locked: true, value: "Locked Name" } : {}),
          field("quota", "choice", { options: [{ value: "general" }, { value: "nri" }], ...(over.quota ? { value: over.quota } : {}) }),
          field("father_phone", "phone", over.father ? { sealed: await sealValue(LEAD, "father_phone", over.father) } : {}),
          field("nri_note", "text", { show_if: [{ field: "quota", value: "nri" }] }),
        ],
      },
      { id: "nri", title: { en: "NRI", hi: "NRI" }, fields: [field("passport_no", "text", { show_if: [{ field: "quota", value: "nri" }] })] },
      { id: "marks", title: { en: "Marks", hi: "Marks" }, fields: [field("class12_percentage", "percent"), field("class12_subjects", "subjects", { value: [{ name: "Physics", marks: 0, out_of: 100 }, { name: "Sanskrit", marks: null, out_of: null }] })] },
    ],
  };
}

describe("a whole section posted as a form", () => {
  const BASE: [string, string][] = [["application", APP], ["s", "about"]];
  const where = (res: Response) => {
    expect(res.status).toBe(303);
    return res.headers.get("location")!.replace("https://app.test", "");
  };

  it("saves what was posted and goes to the next section that asks something", async () => {
    const b = backend({ "rpc/get_my_application": { json: await view() } });
    const res = await formPost([...BASE, ["a.legal_name", "Asha"], ["a.quota", "general"], ["a.father_phone", "9876543210"]]);
    expect(where(res)).toBe(`/account/application/${APP}?s=marks`);
    expect(b.args().p_values).toEqual({ legal_name: "Asha", quota: "general" });
    expect(await open(b.args().p_sealed.father_phone!, "father_phone")).toBe("+919876543210");
    expect(b.call("get_my_application")).toHaveLength(1);
    expect(b.call("my_applications")).toHaveLength(0);
  });

  it("does not write a sealed value again when it did not change, nor a locked field", async () => {
    const b = backend({ "rpc/get_my_application": { json: await view({ father: "+919876543210", locked: true }) } });
    await formPost([...BASE, ["a.legal_name", "Other"], ["a.father_phone", "98765 43210"]]);
    expect(b.call("save_application_fields")).toHaveLength(0);
  });

  it("does not write marks again when they did not change: the database holds them as numbers", async () => {
    const b = backend({ "rpc/get_my_application": { json: await view() } });
    const rows = [["Physics", "0", "100"], ["Sanskrit", "", ""], ["", "", ""]];
    await formPost([["application", APP], ["s", "marks"], ...rows.flatMap((r) => ["name", "marks", "out_of"].map((part, i): [string, string] => [`a.class12_subjects.${part}`, r[i]!]))]);
    expect(b.call("save_application_fields")).toHaveLength(0);
  });

  it("stays on the section when an answer opens a new field on it", async () => {
    backend({ "rpc/get_my_application": { json: await view() } });
    expect(where(await formPost([...BASE, ["a.quota", "nri"]]))).toBe(`/account/application/${APP}?s=about#f-nri_note`);
  });

  it("goes where the button says: back, a section, or the check page", async () => {
    backend({ "rpc/get_my_application": { json: await view() } });
    expect(where(await formPost([["application", APP], ["s", "marks"], ["a.class12_percentage", "80"], ["to", "back"]]))).toBe(`/account/application/${APP}?s=about`);
    expect(where(await formPost([["application", APP], ["s", "marks"], ["a.class12_percentage", "80"]]))).toBe(`/account/application/${APP}/check`);
    expect(where(await formPost([...BASE, ["to", "check"]]))).toBe(`/account/application/${APP}/check`);
  });

  it("comes back with codes and no answer in the address when something was not saved", async () => {
    const b = backend({ "rpc/get_my_application": { json: await view() } });
    const res = await formPost([...BASE, ["a.legal_name", `Asha ${AADHAAR}`], ["a.father_phone", "12"], ["to", "check"], ["lang", "hi"]]);
    const to = where(res);
    expect(to).toBe(`/account/application/${APP}?s=about&bad=father_phone.bad_value&took=legal_name&lang=hi#f-father_phone`);
    expect(to).not.toContain("Asha");
    expect(b.args().p_values).toEqual({ legal_name: `Asha ${AADHAAR_MARKER}` });
  });

  it("says the whole save was refused, and takes a long Hindi answer", async () => {
    backend({ "rpc/get_my_application": { json: await view() }, "rpc/save_application_fields": { json: { saved: false, code: "closed" } } });
    expect(where(await formPost([...BASE, ["a.legal_name", "अ".repeat(500)]]))).toBe(`/account/application/${APP}?s=about&error=closed`);
  });

  it.each([[{ open: false }, "closed"], [{ consent: false }, "consent_needed"]])("says that nothing was saved when the draft can no longer be typed in: %o", async (over, code) => {
    const b = backend({ "rpc/get_my_application": { json: { ...(await view()), ...over } } });
    expect(where(await formPost([...BASE, ["a.legal_name", "Asha"]]))).toBe(`/account/application/${APP}?error=${code}`);
    expect(b.call("save_application_fields")).toHaveLength(0);
  });

  it("goes to the application's page, which says so, when it is not this person's", async () => {
    const b = backend({ "rpc/get_my_application": { json: { granted: false, code: "no_access" } } });
    expect(where(await formPost([...BASE, ["a.legal_name", "Asha"]]))).toBe(`/account/application/${APP}`);
    expect(b.call("save_application_fields")).toHaveLength(0);
  });
});
