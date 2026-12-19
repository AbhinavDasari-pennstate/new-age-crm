import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cryptoEnv, ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import { POST } from "./route";

const LEAD = "88888888-8888-4888-8888-888888888881";
const REQ = "99999999-9999-4999-8999-999999999991";
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: staffCookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/staff/privacy/export", { method: "POST", body: form, headers });
};
const raw = { enquiry_ref: "NA-26-000123", profiles: [{ first_name: "Asha" }], consents: [], timeline: [], follow_ups: [], requests: [] };

beforeEach(async () => { for (const [k, v] of Object.entries({ ...ENV, ...(await cryptoEnv()) })) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /staff/privacy/export", () => {
  it("asks for the profile of an open access request and answers with a file that is never cached", async () => {
    const f = fakeFetch({ privacy_export: { json: { granted: true, code: "ok", data: raw } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ request: REQ, lead: LEAD }));
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_lead_id: LEAD, p_request_id: REQ });
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="newage-data-NA-26-000123.json"');
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    const file = JSON.parse(await res.text());
    expect(file).toMatchObject({ format: "newage-personal-data-v1", enquiry_ref: "NA-26-000123", profiles: [{ first_name: "Asha" }], unreadable_notes: 0 });
  });

  it("goes back to the request, not to a file, when the database refuses", async () => {
    vi.stubGlobal("fetch", fakeFetch({ privacy_export: { json: { granted: false, code: "no_access" } } }).fetch);
    const res = await POST(post({ request: REQ, lead: LEAD }));
    expect(res.headers.get("location")).toBe(`https://app.test/staff/privacy/${REQ}?error=not_permitted`);
    expect(res.headers.get("content-disposition")).toBeNull();
  });

  it("does not ask for an id of the wrong shape, nor for another site", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ request: "1; drop table", lead: LEAD }))).headers.get("location")).toBe("https://app.test/staff/privacy?error=bad_input");
    expect((await POST(post({ request: REQ, lead: LEAD }, { origin: "https://evil.test", cookie: staffCookie() }))).status).toBe(403);
    expect(f.calls).toEqual([]);
  });
});
