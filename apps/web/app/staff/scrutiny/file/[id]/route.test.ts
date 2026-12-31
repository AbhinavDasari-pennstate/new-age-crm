import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../../lib/test-support";
import { GET } from "./route";

const DOC = "33333333-3333-4333-8333-333333333333";
const KEY = "documents/44444444-4444-4444-8444-444444444444";

const get = async (open: object, headers: Record<string, string> = {}, id = DOC, cookie = staffCookie()) => {
  const f = fakeFetch({ open_document: { json: open } });
  vi.stubGlobal("fetch", f.fetch);
  const res = await GET(new NextRequest(`https://app.test/staff/scrutiny/file/${id}`, { headers: { cookie, ...headers } }), { params: Promise.resolve({ id }) });
  return { res, calls: f.calls };
};

beforeEach(() => {
  for (const [k, v] of Object.entries({ ...ENV, APP_ENV: "test", DOCUMENT_STORE_DIR: `${process.env.TEMP ?? "/tmp"}/newage-scrutiny-route-test` })) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the officer's file address", () => {
  it("asks the database once and sends the person to a short link", async () => {
    const { res, calls } = await get({ granted: true, key: KEY, content_type: "image/jpeg" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toMatch(/^https:\/\/app\.test\/api\/v1\/files\?op=get&/);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(calls.map((c) => c.url.split("/").at(-1))).toEqual(["open_document"]);
  });

  it("says a sentence, with no link, when the database refuses", async () => {
    const { res } = await get({ granted: false, code: "no_access" });
    expect(res.status).toBe(403);
    expect(res.headers.get("location")).toBeNull();
    expect(await res.text()).toContain("You cannot open this file.");
  });

  it("opens nothing for another site, a person not signed in as staff, or an address that names no file", async () => {
    const open = { granted: true, key: KEY, content_type: "image/jpeg" };
    for (const r of [await get(open, { "sec-fetch-site": "cross-site" }), await get(open, {}, "nonsense"), await get(open, {}, DOC, staffCookie("email"))]) {
      expect(r.res.headers.get("location") ?? "").not.toContain("/api/v1/files");
      expect(r.calls).toEqual([]);
    }
  });

  it("says so where there is no store", async () => {
    vi.stubEnv("APP_ENV", "production");
    const { res, calls } = await get({ granted: true, key: KEY, content_type: "image/jpeg" });
    expect(res.status).toBe(503);
    expect(calls).toEqual([]);
  });
});
