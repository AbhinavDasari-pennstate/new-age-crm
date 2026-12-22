import { beforeAll, describe, expect, it } from "vitest";
import { defaultNotices, PostgrestEnquiryWriter } from "@newage/core/enquiry";
import { FakeContactProtector } from "@newage/core/enquiry-fakes";
import { SAMPLE_FORM } from "@newage/core/forms-sample";
import { ID } from "@newage/core/rbac";
import { cfg } from "./support/flows";
import { call, newUser, serviceToken, userToken } from "./support/stack";

// R2-M2 through PostgREST, with the applicant's own token: what the database refuses and stores when a person fills in an
// application. The college's administrator sets the programme, the intake and the form up with the staff functions first.
// It runs in the postgrest-flows CI job, against a fresh local stack with the probe fixture.
const admin = userToken(ID.staff.ADM, "aal2");
type Answer = Record<string, unknown> & { id?: string; code?: string; fields?: Record<string, { ok: boolean; code?: string; value?: unknown }> };
async function ask(token: string, fn: string, body: unknown): Promise<Answer> {
  const r = await call(token, fn, body);
  expect(r.status, `${fn}: ${JSON.stringify(r.json)}`).toBe(200);
  return r.json as Answer;
}

let applicant: string;
let applicationId: string;
type Read = { sections: { fields: { key: string; value?: unknown }[] }[] };
const stored = async (key: string): Promise<unknown> => {
  const read = (await ask(applicant, "get_my_application", { p_application_id: applicationId })) as unknown as Read;
  return read.sections.flatMap((s) => s.fields).find((f) => f.key === key)?.value;
};
const save = (values: Record<string, unknown>, sealed: Record<string, string> = {}): Promise<Answer> =>
  ask(applicant, "save_application_fields", { p_application_id: applicationId, p_values: values, p_sealed: sealed });

beforeAll(async () => {
  const names = { en: "Flows College", hi: "फ़्लोज़ कॉलेज" };
  const notices = defaultNotices(names);
  const published = await ask(serviceToken(), "svc_publish_consent_notice", { p_en: notices.en, p_hi: notices.hi });

  const tag = crypto.randomUUID().slice(0, 8);
  const programmeId = (await ask(admin, "save_programme", {
    p: { name: `Forms ${tag}`, name_hi: "फ़ॉर्म", slug: `forms-${tag}`, level: "UG", summary: { en: "s", hi: "सा" }, listed: true },
  })) as unknown as string;
  const intakeId = (await ask(admin, "save_intake", { p: { academic_year: "2027-28", opens_on: "2020-01-01" } })) as unknown as string;
  const saved = await ask(admin, "save_application_form", { p_programme_id: programmeId, p_definition: SAMPLE_FORM, p_revision: 0 });
  expect(saved.code).toBe("ok");
  expect((await ask(admin, "publish_application_form", { p_programme_id: programmeId, p_revision: saved.revision })).code).toBe("ok");

  const user = await newUser("applicant");
  const leadId = crypto.randomUUID();
  const out = await new PostgrestEnquiryWriter(cfg).createAdultEnquiry({
    userId: user.id, leadId, contact: await new FakeContactProtector().protect(leadId, { email: user.email }),
    draft: { firstName: "Asha", lastName: "Rao", state: "Telangana", programmeId: null, dob: "2000-01-01", channel: "email", contact: user.email, purposes: ["counselling_contact"], noticeId: published.en as string, source: "web_enquiry" },
  });
  expect(out.status).toBe("created");
  applicant = userToken(user.id);
  expect((await ask(applicant, "give_application_consent", { p_lead_id: leadId, p_notice_id: published.en })).status).toBe("given");
  const started = await ask(applicant, "start_application", { p_lead_id: leadId, p_intake_id: intakeId, p_programme_ids: [programmeId] });
  applicationId = started.id as string;
  expect(applicationId).toBeTruthy();
});

describe("an application through PostgREST", () => {
  it("stores nothing when a save names a field the form does not ask", async () => {
    expect(await save({ legal_name: "Asha Rao", not_a_field: "x" })).toMatchObject({ saved: false, code: "unknown_field" });
    expect(await stored("legal_name")).toBeUndefined();
  });

  it("refuses a value of the wrong type, and a sealed field sent in the clear", async () => {
    expect((await save({ class12_percentage: "most of it" })).fields?.class12_percentage).toEqual({ ok: false, code: "bad_value" });
    expect(await save({ father_phone: "9876543210" })).toMatchObject({ saved: false, code: "unknown_field" });
    expect(await stored("class12_percentage")).toBeUndefined();
  });

  it("takes an Aadhaar number out of free text, and says what was stored", async () => {
    const answer = await save({ q_whyus001: "My number is 2345 6789 0124, please note it." });
    expect(answer.fields?.q_whyus001).toEqual({ ok: true, value: "My number is [Aadhaar removed], please note it." });
    expect(await stored("q_whyus001")).toBe("My number is [Aadhaar removed], please note it.");
  });

  it("answers no_access to another person", async () => {
    const other = userToken((await newUser("other")).id);
    expect(await ask(other, "get_my_application", { p_application_id: applicationId })).toEqual({ granted: false, code: "no_access" });
    expect(await ask(other, "save_application_fields", { p_application_id: applicationId, p_values: { legal_name: "X" }, p_sealed: {} })).toMatchObject({ code: "no_access" });
  });

  it("refuses an incomplete application and takes a complete one, once", async () => {
    const early = await ask(applicant, "submit_application", { p_application_id: applicationId });
    expect(early).toMatchObject({ submitted: false, code: "incomplete" });
    expect(early.missing).toContainEqual({ section: "about", key: "legal_name" });
    const filled = await save(
      { legal_name: "Asha Rao", gender: "female", nationality: "Indian", domicile_state: "Telangana", quota: "general", father_name: "Ravi Rao", class12_board: "CBSE", class12_year: 2025, class12_percentage: "91.5", category: "sc", accessibility_support: "no" },
      { category_certificate_no: "\\x0102" },
    );
    expect(Object.values(filled.fields ?? {}).every((f) => f.ok)).toBe(true);
    const sent = await ask(applicant, "submit_application", { p_application_id: applicationId });
    expect(sent).toMatchObject({ submitted: true, code: "ok" });
    expect(sent.application_number).toMatch(/^NA-A\d{2}-\d{6}$/);
    expect(await ask(applicant, "submit_application", { p_application_id: applicationId })).toMatchObject({ submitted: false, code: "already_submitted", application_number: sent.application_number });
  });
});
