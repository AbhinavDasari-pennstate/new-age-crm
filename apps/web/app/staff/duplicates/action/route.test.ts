import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import { POST } from "./route";

const A = "88888888-8888-4888-8888-888888888881";
const B = "88888888-8888-4888-8888-888888888882";
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: staffCookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/staff/duplicates/action", { method: "POST", body: form, headers });
};
const location = (r: Response) => r.headers.get("location");

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /staff/duplicates/action", () => {
  it("merges into the lead to keep and opens it", async () => {
    const f = fakeFetch({ merge_leads: { json: { merged: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "merge", keep: A, other: B })))).toBe(`https://app.test/staff/leads/${A}?done=merged`);
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_survivor: A, p_duplicate: B, p_choices: {} });
  });

  it("says a pair is not a duplicate", async () => {
    const f = fakeFetch({ dismiss_duplicate: { json: { dismissed: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "dismiss", keep: A, other: B })))).toBe("https://app.test/staff/duplicates?done=dismissed");
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_a: A, p_b: B });
  });

  it("shows a refusal as a code and refuses a pair of one lead or an unknown button", async () => {
    const f = fakeFetch({ merge_leads: { json: { merged: false, code: "not_permitted" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "merge", keep: A, other: B })))).toBe("https://app.test/staff/duplicates?error=not_permitted");
    for (const bad of [{ intent: "merge", keep: A, other: A } as Record<string, string>, { intent: "merge", keep: A }, { intent: "burn", keep: A, other: B }]) {
      expect(location(await POST(post(bad)))).toBe("https://app.test/staff/duplicates?error=bad_input");
    }
    expect(f.calls).toHaveLength(1);
  });

  it("refuses another site and a session that is not college sign-in", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ intent: "merge", keep: A, other: B }, { origin: "https://evil.test", cookie: staffCookie() }))).status).toBe(403);
    expect(location(await POST(post({ intent: "merge", keep: A, other: B }, { origin: "https://app.test", cookie: staffCookie("email") })))).toBe("https://app.test/staff/sign-in?error=sso_required");
    expect(f.calls).toEqual([]);
  });
});
