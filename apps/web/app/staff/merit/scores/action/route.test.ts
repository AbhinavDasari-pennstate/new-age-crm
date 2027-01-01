import { checksumOf } from "@newage/core/merit";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { contactCrypto } from "../../../../../lib/leads-crypto";
import { cryptoEnv, ENV, fakeFetch, staffCookie, type Call } from "../../../../../lib/test-support";
import { POST } from "./route";

// A score file comes in: read in memory, never stored; the roll numbers are opened here; the save goes with the service key.
const INTAKE = "44444444-4444-4444-8444-000000000001";
const PROGRAMME = "33333333-3333-4333-8333-000000000001";
const IMPORT = "99999999-9999-4999-8999-999999999999";
const LEADS = ["11111111-1111-4111-8111-000000000001", "11111111-1111-4111-8111-000000000002"];
const HOME = "https://app.test/staff/merit/scores";

const post = (over: Record<string, string | File | null> = {}, csv = "Roll No,Score\ncu 771,612\nNA-2,587.5\n") => {
  const bytes = new TextEncoder().encode(csv);
  const form = new FormData();
  const fields: Record<string, string | File | null> = { intake: INTAKE, programme: PROGRAMME, label: "CUET UG 2027", checksum: checksumOf(bytes), file: new File([bytes], "scores.csv"), ...over };
  for (const [k, v] of Object.entries(fields)) if (v !== null) form.set(k, v);
  return new NextRequest(`${HOME}/action`, { method: "POST", body: form, headers: { origin: "https://app.test", cookie: staffCookie() } });
};
const go = async (...args: Parameters<typeof post>) => (await POST(post(...args))).headers.get("location") ?? "";
const fn = (c: Call) => c.url.split("/").pop();
const kept = (location: string) => new URL(location).searchParams;

beforeEach(async () => {
  for (const [k, v] of Object.entries({ ...ENV, ...(await cryptoEnv()) })) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /staff/merit/scores/action", () => {
  it("opens the roll numbers, matches the rows and saves with the service key, naming the officer", async () => {
    const { env } = await contactCrypto();
    const sealed = `\\x${(await env.encrypt("CU771", { field: "application.test_roll_number", subjectId: LEADS[0]! })).toString("hex")}`;
    const candidates = [
      { application_id: "a1", lead_id: LEADS[0], application_number: "NA-1", roll_enc: sealed, programme_ids: [PROGRAMME] },
      // A roll number that cannot be opened counts as none: one damaged value does not stop a whole file.
      { application_id: "a2", lead_id: LEADS[1], application_number: "NA-2", roll_enc: "\\x00", programme_ids: [PROGRAMME] },
    ];
    const f = fakeFetch({ score_candidates: { json: { granted: true, code: "ok", candidates } }, svc_import_scores: { json: { status: "imported", import_id: IMPORT, matched: 2 } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(await go()).toBe(`${HOME}?intake=${INTAKE}&import=${IMPORT}&done=imported`);
    expect(f.calls.map(fn)).toEqual(["score_candidates", "svc_import_scores"]);
    expect(f.calls[0]?.headers.authorization).not.toContain("service-key");
    expect(f.calls[1]?.headers.authorization).toBe("Bearer service-key");
    expect(JSON.parse(f.calls[1]?.body ?? "{}")).toMatchObject({ p_actor: "u1", p_intake_id: INTAKE, p_programme_ids: [PROGRAMME], p_label: "CUET UG 2027", p_heading: "Score", p_scores: [{ application_id: "a1", score: 612 }, { application_id: "a2", score: 587.5 }] });
  });

  it("a wrong checksum reads nothing of the file and nobody's roll number, and keeps the choices but not the words", async () => {
    const f = fakeFetch({ svc_import_scores: { json: { status: "checksum" } } });
    vi.stubGlobal("fetch", f.fetch);
    const location = await go({ checksum: checksumOf(new TextEncoder().encode("another")) });
    expect(f.calls.map(fn)).toEqual(["svc_import_scores"]);
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toMatchObject({ p_scores: [], p_rows_total: 0 });
    expect(Object.fromEntries(kept(location))).toEqual({ intake: INTAKE, programmes: PROGRAMME, sum: checksumOf(new TextEncoder().encode("another")), error: "checksum" });
    expect(location).not.toContain("CUET");
  });

  it("says what is missing before anything is sent anywhere", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    for (const [over, error] of [[{ programme: null }, "no_programme"], [{ label: "" }, "no_label"], [{ label: "x".repeat(81) }, "no_label"], [{ file: null }, "no_file"], [{ checksum: "" }, "checksum_missing"], [{ checksum: "abc" }, "checksum_bad"]] as const) {
      expect(kept(await go(over)).get("error"), error).toBe(error);
    }
    expect(kept(await go({ checksum: "NA-27-000123" })).get("sum")).toBeNull();
    expect(f.calls).toEqual([]);
  });

  it("a programme that is not the officer's is refused by the database, and the heading that is missing is said", async () => {
    const refused = fakeFetch({ score_candidates: { json: { granted: false, code: "no_access" } } });
    vi.stubGlobal("fetch", refused.fetch);
    expect(kept(await go()).get("error")).toBe("no_access");
    expect(refused.calls.map(fn)).toEqual(["score_candidates"]);
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    expect(kept(await go({}, "Name,Score\nA,1\n")).get("error")).toBe("number_column");
  });
});
