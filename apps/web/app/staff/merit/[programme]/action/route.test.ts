import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie, type Call } from "../../../../../lib/test-support";
import { POST } from "./route";

// The two presses of a merit list: the draft is ranked here from what the officer may read and saved with the service key, and the
// director's publish is the database's own function, as the director.
const PROGRAMME = "33333333-3333-4333-8333-000000000001";
const INTAKE = "44444444-4444-4444-8444-000000000001";
const RUN = "88888888-8888-4888-8888-888888888888";
const PAGE = `https://app.test/staff/merit/${PROGRAMME}?intake=${INTAKE}&quota=general`;
const INPUTS = {
  granted: true, code: "ok", rule_version: 3, rules: { weights: { class_12: 100 }, tie_breaks: [], conversions: [] },
  cells: [{ id: "c1", category: "gen", horizontal: "none", sanctioned: 1 }],
  applicants: [80, 91].map((mark, i) => ({ application_id: `a${i}`, application_number: `NA-${i}`, category: "gen", horizontals: [], class_10: null, class_12: String(mark), degree: null, entrance: null, born: null, sent_at: null, hash: `h${i}` })),
};
const post = (fields: Record<string, string>, cookie = staffCookie()) => {
  const form = new FormData();
  for (const [k, v] of Object.entries({ intake: INTAKE, quota: "general", ...fields })) form.set(k, v);
  return new NextRequest(`https://app.test/staff/merit/${PROGRAMME}/action`, { method: "POST", body: form, headers: { origin: "https://app.test", cookie } });
};
const go = async (fields: Record<string, string>, cookie?: string) => (await POST(post(fields, cookie), { params: Promise.resolve({ programme: PROGRAMME }) })).headers.get("location");
const fn = (c: Call) => c.url.split("/").pop();

beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /staff/merit/[programme]/action", () => {
  it("draft: ranks what the officer read and saves it with the service key, naming the officer", async () => {
    const f = fakeFetch({ merit_inputs: { json: INPUTS }, svc_save_merit_draft: { json: { status: "saved" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(await go({ intent: "draft" })).toBe(`${PAGE}&done=draft`);
    expect(f.calls.map(fn)).toEqual(["merit_inputs", "svc_save_merit_draft"]);
    expect(f.calls[0]?.headers.authorization).not.toContain("service-key");
    expect(f.calls[1]?.headers.authorization).toBe("Bearer service-key");
    const sent = JSON.parse(f.calls[1]?.body ?? "{}");
    expect(sent).toMatchObject({ p_actor: "u1", p_programme_id: PROGRAMME, p_intake_id: INTAKE, p_quota: "general", p_rule_version: 3 });
    expect(sent.p_entries.map((e: { application_id: string; rank_overall: number; seat_matrix_id: string | null }) => [e.application_id, e.rank_overall, e.seat_matrix_id])).toEqual([["a1", 1, "c1"], ["a0", 2, null]]);
  });

  it("draft: tries once more when something changed underneath, then says to press again", async () => {
    const f = fakeFetch({ merit_inputs: { json: INPUTS }, svc_save_merit_draft: { json: { status: "changed" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(await go({ intent: "draft" })).toBe(`${PAGE}&error=changed`);
    expect(f.calls.map(fn)).toEqual(["merit_inputs", "svc_save_merit_draft", "merit_inputs", "svc_save_merit_draft"]);
  });

  it("draft: without the second factor nothing is read, and a missing rule saves nothing", async () => {
    const f = fakeFetch({ merit_inputs: { json: { granted: true, code: "no_rules" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(await go({ intent: "draft" }, staffCookie("google", "staff", { aal: "aal1" }))).toBe(`${PAGE}&error=mfa_required`);
    expect(f.calls).toEqual([]);
    expect(await go({ intent: "draft" })).toBe(`${PAGE}&error=no_rules`);
    expect(f.calls.map(fn)).toEqual(["merit_inputs"]);
  });

  it("publish: sends the run that was read, as the director, and brings back the database's answer", async () => {
    let status = "published";
    const f = fakeFetch({ publish_merit_list: () => ({ json: { status } }) });
    vi.stubGlobal("fetch", f.fetch);
    expect(await go({ intent: "publish", run: RUN })).toBe(`${PAGE}&done=published`);
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_programme_id: PROGRAMME, p_intake_id: INTAKE, p_quota: "general", p_run_id: RUN });
    status = "own_draft";
    expect(await go({ intent: "publish", run: RUN })).toBe(`${PAGE}&error=own_draft`);
  });

  it("a form without an intake or with no such press changes nothing", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(await go({ intent: "draft", intake: "x" })).toBe("https://app.test/staff/merit?error=bad_input");
    expect(await go({ intent: "publish", run: "x" })).toBe(`${PAGE}&error=bad_input`);
    expect(await go({ intent: "other" })).toBe(`${PAGE}&error=bad_input`);
    expect(f.calls).toEqual([]);
  });
});
