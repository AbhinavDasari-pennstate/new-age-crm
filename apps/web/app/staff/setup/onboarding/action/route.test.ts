import { verhoeffCheckDigit } from "@newage/core/aadhaar";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../../lib/test-support";
import { POST } from "./route";

const HERE = "https://app.test/staff/setup/onboarding";
const STAFF = "55555555-5555-4555-8555-555555555555";
const post = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return new NextRequest(`${HERE}/action`, { method: "POST", body: form, headers: { origin: "https://app.test", cookie: staffCookie() } });
};
const body = (calls: { body: string }[], i = 0): Record<string, unknown> => JSON.parse(calls[i]?.body ?? "{}");
const location = (r: Response) => r.headers.get("location");
beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const AADHAAR = (() => {
  const n = "23456789012" + verhoeffCheckDigit("23456789012");
  return `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`;
})();

describe("the signed agreement", () => {
  const FIELDS = { intent: "agreement", version: "2027-01", signed_on: "2027-01-05", college_signatory: "The Registrar", processor_signatory: "A Director", hours: "2", file_key: "agreements/stjohns-2027-01.pdf" };
  it("records the version, the day, both signatories, the hours and where the file is kept", async () => {
    const f = fakeFetch({ record_processing_agreement: { json: { recorded: true, id: "x" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post(FIELDS)))).toBe(`${HERE}?done=agreement`);
    expect(body(f.calls)).toEqual({ p_version: "2027-01", p_signed_on: "2027-01-05", p_college_signatory: "The Registrar", p_processor_signatory: "A Director", p_breach_notice_hours: 2, p_file_key: "agreements/stjohns-2027-01.pdf" });
  });
  it("takes a storage key whose digits happen to pass the Aadhaar check: a key is not typed text about a person", async () => {
    const f = fakeFetch({ record_processing_agreement: { json: { recorded: true, id: "x" } } });
    vi.stubGlobal("fetch", f.fetch);
    const key = `agreements/f47ac10b-58cc-4372-a567-${AADHAAR}.pdf`;
    expect(location(await POST(post({ ...FIELDS, file_key: key })))).toBe(`${HERE}?done=agreement`);
    expect(body(f.calls)).toMatchObject({ p_file_key: key });
  });
  it("turns the database's refusals into codes, and refuses a day that is not a day and hours that are not numbers without asking", async () => {
    vi.stubGlobal("fetch", fakeFetch({ record_processing_agreement: { json: { recorded: false, code: "version_exists" } } }).fetch);
    expect(location(await POST(post(FIELDS)))).toBe(`${HERE}?error=version_exists`);
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ ...FIELDS, signed_on: "yesterday" })))).toBe(`${HERE}?error=bad_date`);
    expect(location(await POST(post({ ...FIELDS, hours: "two" })))).toBe(`${HERE}?error=bad_hours`);
    expect(location(await POST(post({ ...FIELDS, college_signatory: AADHAAR })))).toBe(`${HERE}?error=has_aadhaar`);
    expect(f.calls).toEqual([]);
  });
});

describe("the other four items", () => {
  it("saves the DLT reference, and a blank takes it back", async () => {
    const f = fakeFetch({ set_onboarding_item: { json: { saved: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "dlt", value: " 1101234567890123456 " })))).toBe(`${HERE}?done=saved`);
    expect(body(f.calls)).toEqual({ p_item: "dlt", p_value: "1101234567890123456" });
    await POST(post({ intent: "dlt", value: "" }));
    expect(body(f.calls, 1)).toEqual({ p_item: "dlt", p_value: "" });
  });
  it("confirms billing in INR and the sub-processor register with a yes, and unconfirms with nothing", async () => {
    const f = fakeFetch({ set_onboarding_item: { json: { saved: true } } });
    vi.stubGlobal("fetch", f.fetch);
    await POST(post({ intent: "waba", value: "yes" }));
    await POST(post({ intent: "subs" }));
    expect(body(f.calls, 0)).toEqual({ p_item: "waba_inr", p_value: "yes" });
    expect(body(f.calls, 1)).toEqual({ p_item: "sub_processors", p_value: "" });
  });
  it("names the CERT-In contact by staff id, and refuses what is not an id without asking", async () => {
    const f = fakeFetch({ set_onboarding_item: { json: { saved: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "cert", value: STAFF })))).toBe(`${HERE}?done=saved`);
    expect(body(f.calls)).toEqual({ p_item: "cert_in_contact", p_value: STAFF });
    expect(location(await POST(post({ intent: "cert", value: "a@b.example" })))).toBe(`${HERE}?error=bad_staff`);
    expect(f.calls).toHaveLength(1);
  });
  it("returns the register-empty refusal", async () => {
    vi.stubGlobal("fetch", fakeFetch({ set_onboarding_item: { json: { saved: false, code: "register_empty" } } }).fetch);
    expect(location(await POST(post({ intent: "subs", value: "yes" })))).toBe(`${HERE}?error=register_empty`);
  });
});

describe("finish", () => {
  it("finishes, or says what is still missing", async () => {
    vi.stubGlobal("fetch", fakeFetch({ finish_onboarding: { json: { finished: true } } }).fetch);
    expect(location(await POST(post({ intent: "finish" })))).toBe(`${HERE}?done=finished`);
    vi.stubGlobal("fetch", fakeFetch({ finish_onboarding: { json: { finished: false, code: "incomplete", missing: ["agreement", "dlt"] } } }).fetch);
    expect(location(await POST(post({ intent: "finish" })))).toBe(`${HERE}?missing=agreement%2Cdlt&error=incomplete`);
  });
  it("sends a refusal back as its code, and an unknown intent as bad input", async () => {
    vi.stubGlobal("fetch", fakeFetch({ finish_onboarding: { json: { finished: false, code: "mfa_required" } } }).fetch);
    expect(location(await POST(post({ intent: "finish" })))).toBe(`${HERE}?error=mfa_required`);
    expect(location(await POST(post({ intent: "dance" })))).toBe(`${HERE}?error=bad_input`);
  });
});
