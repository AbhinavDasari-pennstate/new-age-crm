import { sealSession } from "@newage/core/auth";
import { documentsRuntime } from "@newage/core/documents";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DIGILOCKER_COOKIE, PURPOSE_DIGILOCKER } from "../../../../lib/parent-flow";
import { openValue, sealValue } from "../../../../lib/signed";
import { ENQUIRY_ENV, fakeFetch } from "../../../../lib/test-support";
import { GET as callback } from "./callback/route";
import { POST as start } from "./start/route";

const APPLICATION = "00000000-0000-4000-8000-00000000a001";
const DOC = "00000000-0000-4000-8000-00000000d001";
const KEY = "quarantine/00000000-0000-4000-8000-00000000f001";
const PDF = "%PDF-1.7 a marksheet";
const SECRET = ENQUIRY_ENV.SESSION_SECRET!;
const now = () => Math.floor(Date.now() / 1000);
const session = (sub = "u1") => `na_session=${sealSession({ kind: "applicant", sub, accessToken: "AT", refreshToken: "RT", accessExp: now() + 3000, issuedAt: now() - 60, lastActive: now() - 10 }, SECRET)}`;

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "na-dl-routes-"));
  for (const [k, v] of Object.entries({ ...ENQUIRY_ENV, DOCUMENT_STORE_DIR: dir, DIGILOCKER_BASE_URL: "https://dl.test", DIGILOCKER_CLIENT_ID: "client-1" })) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

type Routes = Parameters<typeof fakeFetch>[0];
const net = (routes: Routes) => {
  const f = fakeFetch(routes);
  vi.stubGlobal("fetch", f.fetch);
  return f;
};
const sent = (f: ReturnType<typeof net>) => f.calls.map((c) => c.url.replace("https://sb.test/rest/v1/rpc/", "").replace("https://dl.test/", "dl:"));
const body = (f: ReturnType<typeof net>, what: string) => JSON.parse(f.calls[sent(f).indexOf(what)]!.body) as unknown;

/** my_documents as the database answers it, for one application. */
const mine = (over: { digilocker?: boolean; open?: boolean; consent_needed?: boolean; documents?: object[] } = {}) => ({
  json: {
    digilocker: over.digilocker ?? true,
    applications: [{ application_id: APPLICATION, application_number: "APP-1", child: null, programmes: [], open: over.open ?? true, consent_needed: over.consent_needed ?? false, required: [{ type: "class_12", for: "all" }], documents: over.documents ?? [] }],
  },
});

// ---- start ------------------------------------------------------------------------------------------------------------------

const post = (form: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: session() }) =>
  start(new NextRequest("https://app.test/api/v1/digilocker/start", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(form).toString() }));
const asked = { for: "documents", application_id: APPLICATION, doc_type: "class_12", lang: "en" };
const where = (res: Response) => res.headers.get("location") ?? "";
const kept = (res: Response) => openValue<Record<string, unknown>>(new RegExp(`${DIGILOCKER_COOKIE}=([^;]*)`).exec(res.headers.get("set-cookie") ?? "")?.[1], SECRET, PURPOSE_DIGILOCKER, now());

describe("starting a fetch from DigiLocker", () => {
  it("sends the person to approve documents, and remembers what was asked for in a sealed cookie bound to them", async () => {
    net({ my_documents: mine() });
    const res = await post({ ...asked, lang: "hi" });
    const url = new URL(where(res));
    expect([res.status, url.origin + url.pathname, url.searchParams.get("scope")]).toEqual([303, "https://dl.test/authorize", "documents"]);
    expect(url.searchParams.get("redirect_uri")).toBe("https://app.test/api/v1/digilocker/callback");
    expect(kept(res)).toEqual({ kind: "documents", state: url.searchParams.get("state"), sub: "u1", lang: "hi", application: APPLICATION, type: "class_12" });
    expect(url.search).not.toContain(APPLICATION);
  });

  it.each<[string, Parameters<typeof mine>[0], Record<string, string>, string]>([
    ["the college has no approval", { digilocker: false }, {}, "unavailable"],
    ["the application is closed", { open: false }, {}, "closed"],
    ["the consent was withdrawn", { open: false, consent_needed: true }, {}, "consent_needed"],
    ["the college has checked that document", { documents: [{ id: "d", type: "class_12", scan_status: "clean", verification_status: "verified" }] }, {}, "verified"],
    ["no gateway is set up", {}, { DIGILOCKER_BASE_URL: "" }, "unavailable"],
    ["there is no file store", {}, { APP_ENV: "staging", COLLEGE_SLUG: "stjohns", BLIND_INDEX_KEY_WRAPPED: "d3JhcHBlZA==" }, "unavailable"],
  ])("goes back with the reason when %s", async (_why, over, env, outcome) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    net({ my_documents: mine(over) });
    const res = await post(asked);
    expect(where(res)).toBe(`https://app.test/account/documents?dl=${outcome}&doc=class_12&app=${APPLICATION}#application-${APPLICATION}`);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it.each([
    ["an application that is not theirs", { application_id: "00000000-0000-4000-8000-00000000a999" }],
    ["a type DigiLocker does not give", { doc_type: "passport" }],
    ["an id that is not one", { application_id: "1; drop" }],
  ])("does nothing, and says nothing, for %s", async (_why, over) => {
    net({ my_documents: mine() });
    const res = await post({ ...asked, ...over });
    expect(where(res)).toBe("https://app.test/account/documents");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("says it did not work when the list cannot be read", async () => {
    net({ my_documents: { status: 500 } });
    expect(where(await post(asked))).toBe(`https://app.test/account/documents?dl=failed&doc=class_12&app=${APPLICATION}#application-${APPLICATION}`);
  });

  it("is refused from another site, and needs a signed-in applicant", async () => {
    net({});
    expect((await post(asked, { origin: "https://evil.test", cookie: session() })).status).toBe(403);
    expect(where(await post({ ...asked, lang: "hi" }, { origin: "https://app.test" }))).toBe("https://app.test/sign-in?lang=hi");
  });

  it("leaves the parent and claim starts as they were", async () => {
    net({});
    for (const [kind, page] of [["parent", "/parent/start"], ["claim", "/claim"]] as const) {
      expect(where(await post({ for: kind, lang: "en" }, { origin: "https://app.test" }))).toBe(`https://app.test${page}`);
      const res = await post({ for: kind, lang: "en" });
      expect(new URL(where(res)).searchParams.get("scope")).toBeNull();
      expect(kept(res)).toEqual({ kind, state: new URL(where(res)).searchParams.get("state"), sub: "u1", lang: "en" });
    }
  });
});

// ---- the way back -----------------------------------------------------------------------------------------------------------

const trip = (over: Record<string, unknown> = {}) => `${DIGILOCKER_COOKIE}=${sealValue({ kind: "documents", state: "s1", sub: "u1", lang: "en", application: APPLICATION, type: "class_12", ...over }, SECRET, PURPOSE_DIGILOCKER, now() + 600)}`;
const back = (query = "code=dl-ok&state=s1", cookie = `${session()}; ${trip()}`) => callback(new NextRequest(`https://app.test/api/v1/digilocker/callback?${query}`, { headers: { cookie } }));
const marksheet = { ref: "ref-12", type: "class_12", issuer: "CBSE", holder: { name: "Meera Rao", dob: "2008-04-09" } };
const gateway = (documents: object[] = [marksheet], file: { text?: string; status?: number } = { text: PDF }): Routes => ({
  "https://dl.test/documents": { json: { access: "pass-1", documents } },
  "https://dl.test/document": file,
});
const stored = { svc_digilocker_document: { json: { status: "started", document_id: DOC, key: KEY } }, finish_document: { json: { status: "finished" } } };
const outcome = (dl: string) => `https://app.test/account/documents?dl=${dl}&doc=class_12&app=${APPLICATION}#application-${APPLICATION}`;
const cleared = (res: Response) => expect(res.headers.get("set-cookie")).toMatch(new RegExp(`${DIGILOCKER_COOKIE}=;.*Max-Age=0`, "i"));
const file = () => documentsRuntime(process.env)!.store.get(KEY);

describe("coming back from DigiLocker with a document", () => {
  it("takes the first of the wanted type, has the database judge it as this person, stores it at the key given and finishes it", async () => {
    const f = net({ ...gateway([{ ...marksheet, type: "class_10", ref: "ref-10" }, marksheet, { ...marksheet, ref: "older" }]), ...stored });
    const res = await back();
    expect(where(res)).toBe(outcome("ok"));
    cleared(res);
    expect(sent(f)).toEqual(["dl:documents", "dl:document", "svc_digilocker_document", "finish_document"]);
    expect(body(f, "dl:document")).toEqual({ access: "pass-1", ref: "ref-12" });
    expect(body(f, "svc_digilocker_document")).toEqual({
      p_user_id: "u1", p_application_id: APPLICATION, p_doc_type: "class_12", p_issuer: "CBSE", p_issuer_ref: "ref-12", p_holder_name: "Meera Rao", p_holder_dob: "2008-04-09",
      p_size: PDF.length, p_sha256: createHash("sha256").update(PDF).digest("hex"), p_content_type: "application/pdf",
    });
    // The database's service door for the new row, the person's own token to finish it.
    expect(f.calls.map((c) => c.headers.authorization).slice(2)).toEqual(["Bearer service-key", "Bearer AT"]);
    expect(Buffer.from((await file())!).toString()).toBe(PDF);
    expect(where(res)).not.toMatch(/pass-1|Meera|2008/);
  });

  it.each([
    ["name_mismatch", "name_mismatch"], ["dob_mismatch", "dob_mismatch"], ["too_many", "too_many"], ["closed", "closed"], ["consent_needed", "consent_needed"], ["verified", "verified"],
    ["method_unavailable", "failed"], ["denied", "failed"], ["bad_input", "failed"],
  ])("stores nothing when the database answers %s", async (status, say) => {
    const f = net({ ...gateway(), svc_digilocker_document: { json: { status } } });
    const res = await back();
    expect(where(res)).toBe(outcome(say));
    cleared(res);
    expect(sent(f)).not.toContain("finish_document");
    expect(await file()).toBeNull();
  });

  it("says so when the document is not in their DigiLocker", async () => {
    const f = net(gateway([{ ...marksheet, type: "class_10" }]));
    const res = await back();
    expect(where(res)).toBe(outcome("none"));
    cleared(res);
    expect(sent(f)).toEqual(["dl:documents"]);
  });

  it("says they did not approve, and asks the gateway nothing, when they come back without a code", async () => {
    const f = net({});
    const res = await back("error=access_denied&state=s1");
    expect(where(res)).toBe(outcome("declined"));
    cleared(res);
    expect(f.calls).toEqual([]);
  });

  it.each<[string, Routes, string]>([
    ["refuses the code", { "https://dl.test/documents": { status: 403 } }, "declined"],
    ["is down", { "https://dl.test/documents": { status: 500 } }, "unavailable"],
    ["answers a list in an odd shape", { "https://dl.test/documents": { json: { documents: [] } } }, "unavailable"],
    ["sends a file that is not a PDF or a JPEG", gateway([marksheet], { text: "<html>" }), "unavailable"],
    ["sends a file over the limit", gateway([marksheet], { text: `%PDF-${"x".repeat(10_485_760)}` }), "unavailable"],
  ])("stores nothing when DigiLocker %s", async (_why, routes, say) => {
    const f = net(routes);
    const res = await back();
    expect(where(res)).toBe(outcome(say));
    cleared(res);
    expect(sent(f)).not.toContain("svc_digilocker_document");
  });

  it("says it did not work when the file cannot be stored, or the upload cannot be finished", async () => {
    for (const finish of [{ json: { status: "denied" } }, { status: 401, json: { code: "PGRST301" } }]) {
      net({ ...gateway(), ...stored, finish_document: finish });
      expect(where(await back())).toBe(outcome("failed"));
    }
    const blocked = join(dir, "a-file");
    writeFileSync(blocked, "");
    vi.stubEnv("DOCUMENT_STORE_DIR", blocked);
    const f = net({ ...gateway(), ...stored });
    const res = await back();
    expect(where(res)).toBe(outcome("failed"));
    cleared(res);
    expect(sent(f)).not.toContain("finish_document");
  });

  it.each<[string, string, string]>([
    ["the wrong state", "code=dl-ok&state=other", `${session()}; ${trip()}`],
    ["another account", "code=dl-ok&state=s1", `${session("u2")}; ${trip()}`],
    ["no session", "code=dl-ok&state=s1", trip()],
    ["a type DigiLocker does not give", "code=dl-ok&state=s1", `${session()}; ${trip({ type: "passport" })}`],
  ])("does nothing for a callback with %s", async (_why, query, cookie) => {
    const f = net({});
    const res = await back(query, cookie);
    expect(where(res)).toBe("https://app.test/account/documents");
    cleared(res);
    expect(f.calls).toEqual([]);
  });

  it("sends a callback with no cookie where it always went", async () => {
    const f = net({});
    expect(where(await back("code=dl-ok&state=s1", session()))).toBe("https://app.test/parent/start");
    expect(f.calls).toEqual([]);
  });

  it("keeps the language", async () => {
    net(gateway([]));
    expect(where(await back("code=dl-ok&state=s1", `${session()}; ${trip({ lang: "hi" })}`))).toBe(outcome("none").replace("#", "&lang=hi#"));
  });
});
