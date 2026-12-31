import { PART_BYTES } from "@newage/core/documents-client";
import { documentsRuntime, type DocumentsRuntime } from "@newage/core/documents";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import { sealSession } from "@newage/core/auth";
import { POST as finish } from "./finish/route";
import { POST as open } from "./open/route";
import { POST as part } from "./part/route";
import { POST as parts } from "./parts/route";
import { POST as remove } from "./remove/route";
import { POST as start } from "./start/route";

const APPLICATION = "00000000-0000-4000-8000-00000000a001";
const DOC = "00000000-0000-4000-8000-00000000d001";
const KEY = "quarantine/00000000-0000-4000-8000-00000000f001";
const SIZE = PART_BYTES + 10;
const now = () => Math.floor(Date.now() / 1000);
const cookie = () => `na_session=${sealSession({ kind: "applicant", sub: "u1", accessToken: "AT", refreshToken: "RT", accessExp: now() + 3000, issuedAt: now() - 60, lastActive: now() - 10 }, ENV.SESSION_SECRET ?? "")}`;

let dir = "";
let runtime: DocumentsRuntime;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "na-doc-routes-"));
  for (const [k, v] of Object.entries({ ...ENV, APP_ENV: "test", DOCUMENT_STORE_DIR: dir })) vi.stubEnv(k, v);
  runtime = documentsRuntime(process.env)!;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

const own = () => ({ origin: "https://app.test", cookie: cookie() }) as Record<string, string>;
const post = (path: string, body: unknown, headers = own()) =>
  new NextRequest(`https://app.test/api/v1/documents/${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const db = (routes: Parameters<typeof fakeFetch>[0]) => {
  const f = fakeFetch(routes);
  vi.stubGlobal("fetch", f.fetch);
  return f;
};
const names = (f: ReturnType<typeof db>) => f.calls.map((c) => c.url.split("/rpc/")[1]);
const args = (f: ReturnType<typeof db>, fn: string) => JSON.parse(f.calls.find((c) => c.url.endsWith(`/rpc/${fn}`))?.body ?? "null") as unknown;
const read = async (r: Response) => ({ http: r.status, ...((await r.json()) as Record<string, unknown>) });

const asked = { application_id: APPLICATION, doc_type: "class_10", size: SIZE, sha256: "ab".repeat(32), content_type: "application/pdf" };
const started = (upload_id: string | null) => ({ json: { status: "started", document_id: DOC, key: KEY, upload_id, resumed: upload_id !== null } });
const upload = (upload_id: string | null, finished = false) => ({ json: { key: finished ? KEY.replace("quarantine", "documents") : KEY, upload_id, size_bytes: SIZE, finished } });
/** Parts that really are in the folder. */
async function arrive(uploadId: string, which: number[]) {
  for (const n of which) {
    const bytes = n === 1 ? PART_BYTES : 10;
    await runtime.store.receive(await runtime.store.partLink(KEY, uploadId, n, bytes), async () => new Uint8Array(bytes));
  }
}

const ALL = [
  ["start", start, asked],
  ["part", part, { document_id: DOC, part: 1 }],
  ["parts", parts, { document_id: DOC }],
  ["finish", finish, { document_id: DOC }],
] as const;

describe("every documents route", () => {
  it.each(ALL)("%s answers a post from another site with 403, reported, and asks nothing else", async (path, route, body) => {
    const f = db({ log_access_denied: { json: null } });
    const res = await route(post(path, body, { origin: "https://evil.test", cookie: cookie() }));
    expect(res.status).toBe(403);
    expect(names(f)).toEqual(["log_access_denied"]);
  });

  it.each(ALL)("%s answers 401 with no session, or a staff one", async (path, route, body) => {
    const f = db({ log_access_denied: { json: null } });
    for (const headers of [{ origin: "https://app.test" }, { origin: "https://app.test", cookie: staffCookie() }]) {
      expect(await read(await route(post(path, body, headers as Record<string, string>)))).toEqual({ http: 401, status: "signed_out" });
    }
    expect(names(f)).toEqual(["log_access_denied", "log_access_denied"]);
  });

  it.each(ALL)("%s is off where there is no file store", async (path, route, body) => {
    vi.stubEnv("APP_ENV", "production");
    const f = db({});
    expect(await read(await route(post(path, body)))).toEqual({ http: 404, status: "off" });
    expect(f.calls).toEqual([]);
  });

  it.each(ALL)("%s takes only a small JSON object", async (path, route) => {
    const f = db({});
    expect((await route(post(path, "not json"))).status).toBe(400);
    expect((await route(post(path, "[1]"))).status).toBe(400);
    expect((await route(post(path, `{"x":"${"a".repeat(5000)}"}`))).status).toBe(413);
    expect(f.calls).toEqual([]);
  });

  it.each([["part", part], ["parts", parts], ["finish", finish]] as const)("%s refuses what is not a document id", async (path, route) => {
    const f = db({});
    expect((await route(post(path, { document_id: "1 or 1=1", part: 1 }))).status).toBe(400);
    expect(f.calls).toEqual([]);
  });

  it.each(ALL)("%s says signed out when the database refuses the token, denied when it refuses the person", async (path, route, body) => {
    db({ "/rpc/": { status: 401, json: { code: "PGRST301", message: "JWT expired" } }, log_access_denied: { json: null } });
    expect(await read(await route(post(path, body)))).toEqual({ http: 401, status: "signed_out" });
    db({ log_access_denied: { json: null }, "/rpc/": { status: 403, json: { code: "42501", message: "no" } } });
    expect(await read(await route(post(path, body)))).toEqual({ http: 403, status: "denied" });
    db({ "/rpc/": { status: 500, json: { code: "XX000", message: "secret detail" } } });
    const res = await route(post(path, body));
    expect(await res.clone().text()).not.toContain("secret detail");
    expect(await read(res)).toEqual({ http: 502, status: "failed" });
  });
});

describe("start", () => {
  it("opens an upload for a new file and records it, as the signed-in person", async () => {
    const f = db({ start_document: started(null), document_upload_opened: { json: true } });
    const res = await start(post("start", asked));
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await read(res)).toEqual({ http: 200, status: "started", document_id: DOC, have: [] });
    expect(args(f, "start_document")).toEqual({ p_application_id: APPLICATION, p_doc_type: "class_10", p_size: SIZE, p_sha256: "ab".repeat(32), p_content_type: "application/pdf" });
    expect(f.calls[0]?.headers.authorization).toBe("Bearer AT");
    const opened = args(f, "document_upload_opened") as { p_document_id: string; p_upload_id: string };
    expect(opened.p_document_id).toBe(DOC);
    expect(await runtime.store.parts(KEY, opened.p_upload_id)).toEqual([]);
  });

  it("answers the parts that arrived for a file started before", async () => {
    const id = await runtime.store.begin(KEY, "application/pdf");
    await arrive(id, [2]);
    const f = db({ start_document: started(id) });
    expect(await read(await start(post("start", asked)))).toEqual({ http: 200, status: "started", document_id: DOC, have: [2] });
    expect(names(f)).toEqual(["start_document"]);
  });

  it("begins a new upload when the store no longer has the old one", async () => {
    const f = db({ start_document: started("00000000-0000-4000-8000-00000000dead"), document_upload_opened: { json: true } });
    expect(await read(await start(post("start", asked)))).toMatchObject({ status: "started", have: [] });
    expect(names(f)).toEqual(["start_document", "document_upload_opened"]);
  });

  it("has nothing left to send when the file was put together but the database did not hear", async () => {
    const id = await runtime.store.begin(KEY, "application/pdf");
    await arrive(id, [1, 2]);
    await runtime.store.complete(KEY, id, SIZE);
    const f = db({ start_document: started(id) });
    expect(await read(await start(post("start", asked)))).toMatchObject({ status: "started", have: [1, 2] });
    expect(names(f)).toEqual(["start_document"]);
  });

  it.each(["denied", "closed", "consent_needed", "verified", "too_many", "bad_input"])("passes on %s and opens nothing", async (status) => {
    const f = db({ start_document: { json: { status } } });
    expect(await read(await start(post("start", asked)))).toEqual({ http: 200, status });
    expect(names(f)).toEqual(["start_document"]);
  });

  it("refuses a body the database should never see", async () => {
    const f = db({});
    for (const bad of [{ application_id: "x" }, { doc_type: "aadhaar" }, { size: 0 }, { size: 10_485_761 }, { size: 1.5 }, { size: "5" }, { sha256: "zz" }, { content_type: "image/png" }]) {
      expect((await start(post("start", { ...asked, ...bad }))).status).toBe(400);
    }
    expect(f.calls).toEqual([]);
  });
});

describe("part", () => {
  const url = async (r: Response) => new URL(((await r.json()) as { url: string }).url, "https://app.test");

  it("works out each part's exact length from the database, never from the browser", async () => {
    const id = await runtime.store.begin(KEY, "application/pdf");
    db({ my_upload: upload(id) });
    const one = await url(await part(post("part", { document_id: DOC, part: 1, bytes: 3, key: "documents/x" })));
    const two = await url(await part(post("part", { document_id: DOC, part: 2, bytes: 3 })));
    expect([one.pathname, one.searchParams.get("bytes"), one.searchParams.get("key")]).toEqual(["/api/v1/files", String(PART_BYTES), KEY]);
    expect(two.searchParams.get("bytes")).toBe("10");
  });

  it.each([0, 3, -1, 1.5, "1", null])("refuses part number %s", async (n) => {
    db({ my_upload: upload("00000000-0000-4000-8000-00000000beef") });
    expect((await part(post("part", { document_id: DOC, part: n }))).status).toBe(400);
  });

  it("gives no link for another person's document, a finished one or one with no upload", async () => {
    db({ my_upload: { json: null } });
    expect(await read(await part(post("part", { document_id: DOC, part: 1 })))).toEqual({ http: 404, status: "gone" });
    db({ my_upload: upload("00000000-0000-4000-8000-00000000beef", true) });
    expect(await read(await part(post("part", { document_id: DOC, part: 1 })))).toEqual({ http: 200, status: "finished" });
    db({ my_upload: upload(null) });
    expect(await read(await part(post("part", { document_id: DOC, part: 1 })))).toEqual({ http: 404, status: "gone" });
  });
});

describe("parts and finish", () => {
  it("parts says which have arrived", async () => {
    const id = await runtime.store.begin(KEY, "application/pdf");
    await arrive(id, [1]);
    db({ my_upload: upload(id) });
    expect(await read(await parts(post("parts", { document_id: DOC })))).toEqual({ http: 200, status: "ok", have: [1] });
  });

  it("parts says gone when the store or the database no longer knows it", async () => {
    db({ my_upload: upload("00000000-0000-4000-8000-00000000beef") });
    expect(await read(await parts(post("parts", { document_id: DOC })))).toEqual({ http: 404, status: "gone" });
    db({ my_upload: { json: null } });
    expect(await read(await parts(post("parts", { document_id: DOC })))).toEqual({ http: 404, status: "gone" });
  });

  it("finish puts the file together and tells the database, once it is whole", async () => {
    const id = await runtime.store.begin(KEY, "application/pdf");
    await arrive(id, [1]);
    const f = db({ my_upload: upload(id), finish_document: { json: { status: "finished" } } });
    expect(await read(await finish(post("finish", { document_id: DOC })))).toEqual({ http: 200, status: "incomplete", have: [1] });
    expect(names(f)).toEqual(["my_upload"]);
    await arrive(id, [2]);
    expect(await read(await finish(post("finish", { document_id: DOC })))).toEqual({ http: 200, status: "finished" });
    expect(args(f, "finish_document")).toEqual({ p_document_id: DOC });
    expect((await runtime.store.get(KEY))?.length).toBe(SIZE);
  });

  it("finish says start again when the upload is gone, and repeats a finish without touching the store", async () => {
    const gone = db({ my_upload: upload("00000000-0000-4000-8000-00000000beef") });
    expect(await read(await finish(post("finish", { document_id: DOC })))).toEqual({ http: 404, status: "gone" });
    expect(names(gone)).toEqual(["my_upload"]);
    const again = db({ my_upload: upload("00000000-0000-4000-8000-00000000beef", true), finish_document: { json: { status: "finished" } } });
    expect(await read(await finish(post("finish", { document_id: DOC })))).toEqual({ http: 200, status: "finished" });
    expect(names(again)).toEqual(["my_upload", "finish_document"]);
  });

  it("finish passes on a refusal", async () => {
    db({ my_upload: upload("x", true), finish_document: { json: { status: "denied" } } });
    expect(await read(await finish(post("finish", { document_id: DOC })))).toEqual({ http: 200, status: "denied" });
  });
});

describe("open", () => {
  const form = (fields: Record<string, string>, headers = own()) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.set(k, v);
    return new NextRequest("https://app.test/api/v1/documents/open", { method: "POST", body, headers });
  };

  it("sends the person on to a short signed link for a file they may see", async () => {
    const f = db({ open_document: { json: { granted: true, key: KEY.replace("quarantine", "documents"), content_type: "image/jpeg" } } });
    const res = await open(form({ document_id: DOC }));
    expect(res.status).toBe(303);
    const to = new URL(res.headers.get("location")!);
    expect([to.origin, to.pathname, to.searchParams.get("type")]).toEqual(["https://app.test", "/api/v1/files", "image/jpeg"]);
    expect(args(f, "open_document")).toEqual({ p_document_id: DOC });
  });

  it.each([{ granted: false, code: "no_access" }, { granted: false, code: "not_ready" }])("comes back to the page with a plain message on $code", async (answer) => {
    db({ open_document: { json: answer } });
    expect((await open(form({ document_id: DOC, lang: "hi" }))).headers.get("location")).toBe("https://app.test/account/documents?error=open&lang=hi");
  });

  it("does the same with a bad id, a database fault, or no file store", async () => {
    const f = db({ open_document: { status: 500, json: { code: "XX000" } } });
    const back = "https://app.test/account/documents?error=open";
    expect((await open(form({ document_id: "x" }))).headers.get("location")).toBe(back);
    expect(f.calls).toEqual([]);
    expect((await open(form({ document_id: DOC }))).headers.get("location")).toBe(back);
    vi.stubEnv("APP_ENV", "staging");
    expect((await open(form({ document_id: DOC }))).headers.get("location")).toBe(back);
  });

  it("refuses a post from another site", async () => {
    const f = db({ log_access_denied: { json: null } });
    expect((await open(form({ document_id: DOC }, { origin: "https://evil.test", cookie: cookie() }))).status).toBe(403);
    expect(names(f)).toEqual(["log_access_denied"]);
  });
});

describe("POST /api/v1/documents/remove", () => {
  const form = (fields: Record<string, string>, headers = own()) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.set(k, v);
    return new NextRequest("https://app.test/api/v1/documents/remove", { method: "POST", body, headers });
  };
  const at = async (r: Promise<Response>) => (await r).headers.get("location");

  it("takes the file back as the signed-in person", async () => {
    const f = db({ remove_document: { json: { status: "removed" } } });
    expect(await at(remove(form({ document_id: DOC })))).toBe("https://app.test/account/documents?done=removed");
    expect(args(f, "remove_document")).toEqual({ p_document_id: DOC });
  });

  it.each(["too_late", "closed", "denied"])("says why not on %s, in the page's language", async (status) => {
    db({ remove_document: { json: { status } } });
    expect(await at(remove(form({ document_id: DOC, lang: "hi" })))).toBe(`https://app.test/account/documents?error=${status}&lang=hi`);
  });

  it("says it did not work for an id that is not one, an answer it does not know and a refusal that is raised", async () => {
    const f = db({ remove_document: { json: { status: "surprise" } } });
    expect(await at(remove(form({ document_id: "1; drop" })))).toBe("https://app.test/account/documents?error=remove_failed");
    expect(f.calls).toEqual([]);
    expect(await at(remove(form({ document_id: DOC })))).toBe("https://app.test/account/documents?error=remove_failed");
    db({ remove_document: { status: 500, json: { code: "XX000", message: "boom" } } });
    expect(await at(remove(form({ document_id: DOC })))).toBe("https://app.test/account/documents?error=remove_failed");
  });

  it("is refused from another site", async () => {
    const f = db({});
    expect((await remove(form({ document_id: DOC }, { origin: "https://evil.test", cookie: cookie() }))).status).toBe(403);
    expect(names(f).filter((n) => n === "remove_document")).toEqual([]);
  });
});
