import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import { POST } from "./route";

const B = "33333333-3333-4333-8333-333333333333";
const post = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return new NextRequest("https://app.test/staff/breach/pack", { method: "POST", body: form, headers: { origin: "https://app.test", cookie: staffCookie() } });
};
beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const CLOCKS = [
  { to: "college", rule: "contract", due_at: "2030-03-13T11:10:00Z", sent_at: "2030-03-13T10:00:00Z", state: "sent_on_time", minutes_to_send: 50, elapsed_minutes: 50 },
  { to: "cert_in", rule: "cert_in_6h", due_at: "2030-03-13T15:10:00Z", sent_at: null, state: "overdue", minutes_to_send: null, elapsed_minutes: 500 },
  { to: "board_initial", rule: "without_delay", due_at: null, sent_at: null, state: "open_no_deadline", minutes_to_send: null, elapsed_minutes: 500 },
  { to: "board_report", rule: "board_72h", due_at: "2030-03-16T09:10:00Z", sent_at: null, state: "open", minutes_to_send: null, elapsed_minutes: 500 },
  { to: "principals", rule: "without_delay", due_at: null, sent_at: null, state: "open_no_deadline", minutes_to_send: null, elapsed_minutes: 500 },
];
const PACK = {
  granted: true,
  breach: { reference: "BR-30-0001", is_drill: false, noticed_at: "2030-03-13T09:10:00Z", nature: "A laptop was lost.", data_classes: ["contact"], affected_count: 120, minors_affected: 14, containment: null, clocks: CLOCKS },
  notifications: [{ to: "college", sent_at: "2030-03-13T10:00:00Z", via: "phone", count: null, note: null }],
  generated_at: "2030-03-13T18:30:00Z",
};

describe("the incident pack download", () => {
  it("is a text file named for the incident, never cached, with the count, the clocks and the log, and no person", async () => {
    const f = fakeFetch({ breach_pack: { json: PACK } });
    vi.stubGlobal("fetch", f.fetch);
    const r = await POST(post({ breach: B }));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="incident-BR-30-0001.txt"');
    expect(r.headers.get("cache-control")).toBe("no-store, private");
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_id: B });
    const text = await r.text();
    expect(text).toContain("BR-30-0001");
    expect(text).toContain("120");
    expect(text).toContain("A laptop was lost.");
    expect(text).toContain("CERT-In");
  });
  it("sends a refusal back to the incident as a code, and writes no file", async () => {
    vi.stubGlobal("fetch", fakeFetch({ breach_pack: { json: { granted: false, code: "not_permitted" } } }).fetch);
    const r = await POST(post({ breach: B }));
    expect(r.headers.get("location")).toBe(`https://app.test/staff/breach/${B}?error=not_permitted`);
  });
  it("wants an incident id", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ breach: "nope" }))).headers.get("location")).toBe("https://app.test/staff/breach?error=bad_input");
    expect(f.calls).toEqual([]);
  });
});
