import { DOCUMENT_TYPES } from "@newage/core/documents-client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../../lib/test-support";
import { POST } from "./route";

const HERE = "https://app.test/staff/setup/documents";
const PROG = "33333333-3333-4333-8333-000000000001";
const BACK = `${HERE}?edit=${PROG}`;

const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: staffCookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return new NextRequest(`${HERE}/action`, { method: "POST", body: form, headers });
};
const notAsked = Object.fromEntries(DOCUMENT_TYPES.map((t) => [`for_${t}`, "no"]));
const programme = (over: Record<string, string> = {}): Record<string, string> => ({ kind: "required", programme_id: PROG, ...notAsked, ...over });
const location = (r: Response) => r.headers.get("location");
const body = (calls: { body: string }[]): Record<string, unknown> => JSON.parse(calls[0]?.body ?? "{}");
const answer = (name: string, a: { status?: number; json: unknown }) => {
  const f = fakeFetch({ [name]: a });
  vi.stubGlobal("fetch", f.fetch);
  return f;
};

beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("what a programme asks for", () => {
  it("sends the whole list, one entry for each type that is asked, and returns to the page", async () => {
    const f = answer("set_required_documents", { json: { status: "saved" } });
    const out = await POST(post(programme({ for_photo: "all", for_class_10: "all", for_passport: "nri_foreign", for_income_certificate: "if_applies" })));
    expect(location(out)).toBe(`${HERE}?done=saved`);
    expect(out.status).toBe(303);
    expect(body(f.calls)).toEqual({
      p_programme_id: PROG,
      p_required: [{ type: "class_10", for: "all" }, { type: "income_certificate", for: "if_applies" }, { type: "photo", for: "all" }, { type: "passport", for: "nri_foreign" }],
    });
  });

  it("sends an empty list when nothing is asked", async () => {
    const f = answer("set_required_documents", { json: { status: "saved" } });
    await POST(post(programme()));
    expect(body(f.calls)).toEqual({ p_programme_id: PROG, p_required: [] });
  });

  it("refuses an unknown type, an unknown answer and a missing answer, and sends nothing", async () => {
    const f = answer("set_required_documents", { json: { status: "saved" } });
    const short = programme();
    delete short.for_photo;
    for (const fields of [programme({ for_aadhaar: "all" }), programme({ for_class_10: "everyone" }), programme({ for_class_10: "" }), short]) {
      expect(location(await POST(post(fields)))).toBe(`${BACK}&error=bad_input#edit`);
    }
    expect(f.calls).toEqual([]);
  });

  it("refuses a programme id that is not one, without putting it in the address", async () => {
    const f = answer("set_required_documents", { json: { status: "saved" } });
    expect(location(await POST(post(programme({ programme_id: "<b>x</b>" }))))).toBe(`${HERE}?error=bad_input`);
    expect(f.calls).toEqual([]);
  });

  it.each([
    [{ json: { status: "denied" } }, "forbidden"],
    [{ json: { status: "not_found" } }, "not_found"],
    [{ json: { status: "what" } }, "failed"],
    [{ status: 403, json: { code: "42501", message: "setup.manage required" } }, "forbidden"],
    [{ status: 400, json: { code: "22023", message: "each entry" } }, "failed"],
    [{ status: 500, json: {} }, "failed"],
  ])("goes back to the open form when the database answers %j", async (a, code) => {
    answer("set_required_documents", a);
    expect(location(await POST(post(programme())))).toBe(`${BACK}&error=${code}#edit`);
  });
});

describe("the DigiLocker approval reference", () => {
  const REF = "DL-APPROVAL-2026-77";

  it("records it, trimmed, and never puts it in the address", async () => {
    const f = answer("set_digilocker_documents", { json: { status: "saved" } });
    const out = await POST(post({ kind: "digilocker", ref: `  ${REF} ` }));
    expect(location(out)).toBe(`${HERE}?done=saved`);
    expect(body(f.calls)).toEqual({ p_ref: REF });
  });

  it("clears it with a blank, whatever else is in the form", async () => {
    const f = answer("set_digilocker_documents", { json: { status: "saved" } });
    expect(location(await POST(post({ kind: "clear", ref: REF })))).toBe(`${HERE}?done=saved`);
    expect(body(f.calls)).toEqual({ p_ref: "" });
  });

  it.each([
    [{ json: { status: "denied" } }, "forbidden"],
    [{ status: 403, json: { code: "42501", message: "setup.manage required" } }, "forbidden"],
    [{ status: 400, json: { code: "22023", message: "longer" } }, "failed"],
  ])("says so when the database answers %j, without the reference", async (a, code) => {
    answer("set_digilocker_documents", a);
    expect(location(await POST(post({ kind: "digilocker", ref: REF })))).toBe(`${HERE}?error=${code}`);
  });

  it("takes 200 characters and refuses 201 without asking", async () => {
    const f = answer("set_digilocker_documents", { json: { status: "saved" } });
    expect(location(await POST(post({ kind: "digilocker", ref: "r".repeat(200) })))).toBe(`${HERE}?done=saved`);
    expect(location(await POST(post({ kind: "digilocker", ref: "r".repeat(201) })))).toBe(`${HERE}?error=too_long`);
    expect(f.calls).toHaveLength(1);
  });

  it("refuses a save with no reference field and a form of no known kind", async () => {
    const f = answer("set_digilocker_documents", { json: { status: "saved" } });
    expect(location(await POST(post({ kind: "digilocker" })))).toBe(`${HERE}?error=bad_input`);
    expect(location(await POST(post({ ref: "x" })))).toBe(`${HERE}?error=bad_input`);
    expect(f.calls).toEqual([]);
  });
});

describe("who may post", () => {
  it("refuses another site and sends a person with no staff session to sign in", async () => {
    const f = answer("set_digilocker_documents", { json: { status: "saved" } });
    expect((await POST(post({ kind: "clear" }, { origin: "https://elsewhere.test", cookie: staffCookie() }))).status).toBe(403);
    for (const cookie of ["", staffCookie("google", "applicant")]) {
      expect(location(await POST(post({ kind: "clear" }, { origin: "https://app.test", cookie })))).toBe("https://app.test/staff/sign-in");
    }
    expect(f.calls).toEqual([]);
  });
});
