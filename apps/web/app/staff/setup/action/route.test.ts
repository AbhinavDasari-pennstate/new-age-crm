import { sealSession } from "@newage/core/auth";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch } from "../../../../lib/test-support";
import { openValue } from "../../../../lib/signed";
import { POST } from "./route";

const now = () => Math.floor(Date.now() / 1000);
const cookie = (kind = "staff") => `na_session=${sealSession({ kind: kind as "staff", sub: "u1", accessToken: "AT", refreshToken: "RT", accessExp: now() + 3000, issuedAt: now() - 60, lastActive: now() - 10 }, ENV.SESSION_SECRET ?? "")}`;
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: cookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/staff/setup/action", { method: "POST", body: form, headers });
};
const programme = { kind: "programme", name: "BSc Physics", level: "UG", name_hi: "बीएससी भौतिकी", slug: "bsc-physics", summary_en: "x", summary_hi: "य", listed: "on", fees: "Tuition | ट्यूशन | 45000 | year" };

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /staff/setup/action", () => {
  it("saves a programme as the signed-in person and says so", async () => {
    const f = fakeFetch({ save_programme: { json: "33333333-3333-4333-8333-000000000001" } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(programme));
    expect(res.headers.get("location")).toBe("https://app.test/staff/setup?done=programme");
    expect(f.calls[0]?.url).toBe("https://sb.test/rest/v1/rpc/save_programme");
    expect(f.calls[0]?.headers.authorization).toBe("Bearer AT");
    expect(JSON.parse(f.calls[0]?.body ?? "{}").p).toMatchObject({ name: "BSc Physics", slug: "bsc-physics", listed: true, fees: [{ amount_inr: 45000, per: "year" }] });
  });
  it("saves an intake", async () => {
    const f = fakeFetch({ save_intake: { json: "x" } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ kind: "intake", academic_year: "2027-28", opens_on: "2027-01-01", closes_on: "2027-06-30" }));
    expect(res.headers.get("location")).toBe("https://app.test/staff/setup?done=intake");
    expect(JSON.parse(f.calls[0]?.body ?? "{}").p).toEqual({ academic_year: "2027-28", opens_on: "2027-01-01", closes_on: "2027-06-30" });
  });
  it("sends a badly formed line back with its number and keeps what was typed in a sealed cookie", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ ...programme, fees: "Tuition | 45000" }));
    expect(res.headers.get("location")).toBe("https://app.test/staff/setup?edit=new&error=fees&line=1");
    expect(f.calls).toEqual([]);
    const set = res.headers.getSetCookie().find((c) => c.startsWith("na_setup=")) ?? "";
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/Path=\/staff\/setup/);
    expect(openValue<Record<string, string>>(/=([^;]*)/.exec(set)?.[1], ENV.SESSION_SECRET ?? "", "setup", now())).toMatchObject({ name: "BSc Physics", fees: "Tuition | 45000" });
  });
  it("keeps a long bilingual form, refused on one line, inside the 4096 bytes a browser takes for one cookie", async () => {
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    // Summaries of 400 characters in both languages, with the other long boxes filled in as a real programme would.
    const en = (n: number) => Array.from({ length: 200 }, (_, i) => ["laboratory", "theory", "seminar", "project", "viva", "field", "visit", "tutorial", "reading", "practical"][(i * 7 + (i >> 2)) % 10] + String(i % 13)).join(" ").slice(0, n);
    const hi = (n: number) => Array.from({ length: 200 }, (_, i) => ["प्रयोगशाला", "सिद्धांत", "संगोष्ठी", "परियोजना", "मौखिकी", "क्षेत्र", "भ्रमण", "अभ्यास", "पठन", "प्रायोगिक"][(i * 7 + (i >> 2)) % 10] + String(i % 13)).join(" ").slice(0, n);
    const long = { ...programme, fees: "Tuition | ट्यूशन | 45000 | year\nTuition | ट्यूशन | abc | year", summary_en: en(400), summary_hi: hi(400), qualification_en: en(200), qualification_hi: hi(200), min_percent: "60", subjects: `Physics | भौतिकी | 55\nChemistry | रसायन | 55`, scholarships: `Merit | मेरिट | ${en(150)} | ${hi(150)}`, requirements: `${en(150)} | ${hi(150)}`, entrance_basis: en(300), entrance_basis_hi: hi(300) };
    const res = await POST(post(long));
    expect(res.headers.get("location")).toMatch(/error=fees&line=2/);
    const set = res.headers.getSetCookie().find((c) => c.startsWith("na_setup=")) ?? "";
    expect(set.length).toBeLessThan(4096);
    expect(openValue<Record<string, string>>(/=([^;]*)/.exec(set)?.[1], ENV.SESSION_SECRET ?? "", "setup", now())).toMatchObject({ summary_en: long.summary_en, summary_hi: long.summary_hi, scholarships: long.scholarships });
  });
  it("shows the database's refusal as a code, whatever its text", async () => {
    vi.stubGlobal("fetch", fakeFetch({ save_programme: { status: 403, json: { code: "42501", message: "setup.manage required" } } }).fetch);
    expect((await POST(post(programme))).headers.get("location")).toBe("https://app.test/staff/setup?edit=new&error=forbidden");
    vi.stubGlobal("fetch", fakeFetch({ save_programme: { status: 409, json: { code: "23505", message: "dup" } } }).fetch);
    expect((await POST(post({ ...programme, id: "33333333-3333-4333-8333-000000000001" }))).headers.get("location")).toBe("https://app.test/staff/setup?edit=33333333-3333-4333-8333-000000000001&error=duplicate");
  });
  it("refuses another site, a missing session and an applicant session, asking nobody", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post(programme, { origin: "https://evil.test", cookie: cookie() }))).status).toBe(403);
    expect((await POST(post(programme, { origin: "https://app.test" }))).headers.get("location")).toBe("https://app.test/staff/sign-in");
    expect((await POST(post(programme, { origin: "https://app.test", cookie: cookie("applicant") }))).headers.get("location")).toBe("https://app.test/staff/sign-in");
    expect(f.calls).toEqual([]);
  });
});
