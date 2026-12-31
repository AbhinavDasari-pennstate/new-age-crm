import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import { POST } from "./route";

const APP_ID = "11111111-1111-4111-8111-111111111111";
const NEXT_ID = "22222222-2222-4222-8222-222222222222";
const DOC = "33333333-3333-4333-8333-333333333333";
const BASE = "https://app.test";

const post = async (fields: Record<string, string | string[]>, routes: Parameters<typeof fakeFetch>[0]) => {
  const f = fakeFetch(routes);
  vi.stubGlobal("fetch", f.fetch);
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const one of [v].flat()) form.append(k, one);
  const res = await POST(new NextRequest(`${BASE}/staff/scrutiny/action`, { method: "POST", body: form, headers: { origin: BASE, cookie: staffCookie() } }));
  const sent = (name: string) => JSON.parse(f.calls.find((c) => c.url.endsWith(`/rpc/${name}`))?.body ?? "null") as Record<string, unknown> | null;
  return { to: res.headers.get("location")?.slice(BASE.length), status: res.status, sent, calls: f.calls };
};
const decide = (status: string) => ({ decide_document: { json: { status } } });
const base = { application_id: APP_ID, doc: "class_10", document_id: DOC, expected: "pending", next: "class_12" };
const queue = (...ids: string[]) => ({ scrutiny_queue: { json: { granted: true, code: "ok", total: ids.length, rows: ids.map((id) => ({ id })) } } });

beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("a decision", () => {
  it("sends what the officer saw, and goes to the next file saying what the database answered", async () => {
    const r = await post({ ...base, intent: "verify" }, decide("verified"));
    expect(r.sent("decide_document")).toEqual({ p_document_id: DOC, p_decision: "verified", p_reason_code: null, p_note: null, p_expected: "pending" });
    expect(r.to).toBe(`/staff/scrutiny/${APP_ID}?doc=class_12&of=class_10&done=verified`);
  });

  it("goes to the application itself when no file is left to check there", async () => {
    const r = await post({ ...base, next: "", intent: "reject", reason: "unclear" }, decide("rejected"));
    expect(r.sent("decide_document")).toMatchObject({ p_decision: "rejected", p_reason_code: "unclear", p_note: null });
    expect(r.to).toBe(`/staff/scrutiny/${APP_ID}?of=class_10&done=rejected`);
  });

  it("stays on the file and decides nothing when somebody else got there first", async () => {
    expect((await post({ ...base, intent: "verify" }, decide("changed"))).to).toBe(`/staff/scrutiny/${APP_ID}?doc=class_10&error=changed`);
    expect((await post({ ...base, intent: "verify" }, decide("not_ready"))).to).toBe(`/staff/scrutiny/${APP_ID}?doc=class_10&error=not_ready`);
    expect((await post({ ...base, intent: "verify" }, decide("closed"))).to).toBe("/staff/scrutiny?error=closed");
    expect((await post({ ...base, intent: "verify" }, decide("no_access"))).to).toBe("/staff/scrutiny?error=no_access");
  });

  it("asks for a reason and for words with another reason, and never puts what was written in the address", async () => {
    const none = await post({ ...base, intent: "reject" }, {});
    expect(none.to).toBe(`/staff/scrutiny/${APP_ID}?doc=class_10&error=reason`);
    const words = await post({ ...base, intent: "reject", reason: "other", note: "" }, decide("bad_input"));
    expect(words.to).toBe(`/staff/scrutiny/${APP_ID}?doc=class_10&reason=other&error=words`);
    const aadhaar = await post({ ...base, intent: "reject", reason: "other", note: "2345 6789 0124" }, decide("aadhaar"));
    expect(aadhaar.to).toBe(`/staff/scrutiny/${APP_ID}?doc=class_10&reason=other&error=aadhaar`);
  });

  it("says nothing changed when the database could not be asked", async () => {
    const r = await post({ ...base, intent: "verify" }, { decide_document: { status: 500, json: { code: "XX000", message: "boom" } } });
    expect(r.to).toBe(`/staff/scrutiny/${APP_ID}?doc=class_10&error=failed`);
  });

  it("refuses a form that names no application or file", async () => {
    expect((await post({ intent: "verify" }, {})).to).toBe("/staff/scrutiny?error=failed");
  });
});

describe("asking and finishing", () => {
  const ask = { intent: "ask", application_id: APP_ID, types: ["class_10", "photo", "nonsense"] };

  it("asks for the ticked ones and says what became of the message", async () => {
    const r = await post(ask, { raise_deficiency: { json: { status: "raised", count: 2, message: "no_template" } }, ...queue(NEXT_ID) });
    expect(r.sent("raise_deficiency")).toEqual({ p_application_id: APP_ID, p_types: ["class_10", "photo"] });
    expect(r.to).toBe(`/staff/scrutiny/${NEXT_ID}?n=2&msg=no_template&last=1&done=asked`);
  });

  it("stays on the application while it still has something to do", async () => {
    const r = await post(ask, { raise_deficiency: { json: { status: "raised", count: 1, message: "queued" } }, ...queue(NEXT_ID, APP_ID) });
    expect(r.to).toBe(`/staff/scrutiny/${APP_ID}?n=1&msg=queued&done=asked`);
  });

  it("goes to the queue when it was the last one", async () => {
    const r = await post(ask, { raise_deficiency: { json: { status: "raised", count: 1, message: "queued" } }, ...queue() });
    expect(r.to).toBe("/staff/scrutiny?n=1&msg=queued&last=1&done=asked");
  });

  it("says when nothing was asked", async () => {
    expect((await post(ask, { raise_deficiency: { json: { status: "nothing_new", count: 0 } } })).to).toBe(`/staff/scrutiny/${APP_ID}?error=nothing_new`);
    expect((await post({ intent: "ask", application_id: APP_ID }, {})).to).toBe(`/staff/scrutiny/${APP_ID}?error=tick`);
  });

  it("finishes and opens the next application", async () => {
    const r = await post({ intent: "finish", application_id: APP_ID }, { finish_scrutiny: { json: { status: "finished", missing: [] } }, ...queue(NEXT_ID) });
    expect(r.to).toBe(`/staff/scrutiny/${NEXT_ID}?last=1&done=finished`);
  });

  it("does not say finished when it was not", async () => {
    const r = await post({ intent: "finish", application_id: APP_ID }, { finish_scrutiny: { json: { status: "incomplete", missing: ["photo"] } } });
    expect(r.to).toBe(`/staff/scrutiny/${APP_ID}?error=incomplete`);
  });

  it("drops a request the college no longer needs", async () => {
    const r = await post({ intent: "drop", application_id: APP_ID, doc: "photo" }, { drop_deficiency: { json: { status: "dropped" } } });
    expect(r.sent("drop_deficiency")).toEqual({ p_application_id: APP_ID, p_doc_type: "photo" });
    expect(r.to).toBe(`/staff/scrutiny/${APP_ID}?doc=photo&of=photo&done=dropped`);
    expect((await post({ intent: "drop", application_id: APP_ID, doc: "photo" }, { drop_deficiency: { json: { status: "not_found" } } })).to).toBe(`/staff/scrutiny/${APP_ID}?doc=photo&error=not_asked`);
  });
});
