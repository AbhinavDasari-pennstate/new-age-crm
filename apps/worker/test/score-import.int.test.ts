import { randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { fromPgBytea } from "@newage/core/crypto";
import { defaultNotices, PostgrestEnquiryWriter } from "@newage/core/enquiry";
import { FakeContactProtector } from "@newage/core/enquiry-fakes";
import { SAMPLE_FORM } from "@newage/core/forms-sample";
import { checksumOf, importScores, type ScoreCandidate, type ScorePort } from "@newage/core/merit";
import { ID } from "@newage/core/rbac";
import { auditRows, crypto as keys, holderToken, rpc, serviceKey, staffToken, type AuditRow } from "./privacy-support";
import { anonKey, apiUrl, newUser, stackFetch } from "./support/stack";

// R2-M8 through PostgREST: a score file whose checksum fails stores nothing; the same file with the right one stores its scores and
// the import; a second file replaces the value. The import runs as the web server does it (packages/core/src/merit): the candidates
// as the merit officer, the sealed roll number opened, the save with the service key. It sends a real application first and
// publishes a form on the fixture's second programme, so it runs after `pnpm test:int` (vitest.int-load.config.ts).
const admin = staffToken(ID.staff.ADM);
const officer = staffToken(ID.staff.MOF);
const RUN = randomBytes(4).toString("hex");
const LABEL = `Int scores ${RUN}`;
const ROLL = `CU${RUN.toUpperCase()}`;

async function ask<T = Record<string, unknown>>(token: string, fn: string, body: unknown = {}): Promise<T> {
  const r = await rpc<T>(token, fn, body);
  expect(r.status, `${fn}: ${JSON.stringify(r.json)}`).toBe(200);
  return r.json;
}

let intakeId = "";
let applicationNumber = "";

beforeAll(async () => {
  const notices = defaultNotices({ en: "Score College", hi: "स्कोर कॉलेज" });
  const notice = await ask<{ en: string }>(serviceKey, "svc_publish_consent_notice", { p_en: notices.en, p_hi: notices.hi });

  await ask(admin, "save_programme", { p: { id: ID.p2, name: "MSc Data", slug: `scores-${RUN}`, level: "PG", summary: { en: "s", hi: "सा" }, listed: true } });
  intakeId = await ask<string>(admin, "save_intake", { p: { academic_year: "2027-28", opens_on: "2020-01-01" } });
  const definition = {
    sections: [...SAMPLE_FORM.sections, { id: "test", title: { en: "Entrance test", hi: "प्रवेश परीक्षा" }, fields: [{ key: "test_roll_number", required: true, label: { en: "Roll number", hi: "रोल नंबर" } }] }],
  };
  const form = await ask<{ revision: number }>(admin, "get_application_form", { p_programme_id: ID.p2 });
  const saved = await ask<{ code: string; revision: number }>(admin, "save_application_form", { p_programme_id: ID.p2, p_definition: definition, p_revision: form.revision });
  expect(saved.code).toBe("ok");
  expect(await ask(admin, "publish_application_form", { p_programme_id: ID.p2, p_revision: saved.revision })).toMatchObject({ code: "ok" });

  const user = await newUser("scores");
  const leadId = randomUUID();
  const writer = new PostgrestEnquiryWriter({ baseUrl: apiUrl, serviceKey, anonKey, fetch: stackFetch });
  const made = await writer.createAdultEnquiry({
    userId: user.id, leadId, contact: await new FakeContactProtector().protect(leadId, { email: user.email }),
    draft: { firstName: "Int", lastName: "Scores", state: "Telangana", programmeId: null, dob: "2000-01-01", channel: "email", contact: user.email, purposes: ["counselling_contact"], noticeId: notice.en, source: "web_enquiry" },
  });
  expect(made.status).toBe("created");
  const applicant = holderToken(user.id);
  expect(await ask(applicant, "give_application_consent", { p_lead_id: leadId, p_notice_id: notice.en })).toMatchObject({ status: "given" });
  const { id } = await ask<{ id: string }>(applicant, "start_application", { p_lead_id: leadId, p_intake_id: intakeId, p_programme_ids: [ID.p2] });
  // The roll number is sealed as the apply page seals it.
  const sealed = (await (await keys()).env.encrypt(ROLL, { field: "application.test_roll_number", subjectId: leadId })).toString("hex");
  await ask(applicant, "save_application_fields", {
    p_application_id: id,
    p_values: { legal_name: "Int Scores", gender: "female", nationality: "Indian", domicile_state: "Telangana", quota: "general", father_name: "Int Parent", class12_board: "CBSE", class12_year: 2025, class12_percentage: "91.5", category: "gen", accessibility_support: "no", q_whyus001: "Data." },
    p_sealed: { test_roll_number: `\\x${sealed}` },
  });
  const sent = await ask<{ submitted: boolean; application_number: string }>(applicant, "submit_application", { p_application_id: id });
  expect(sent).toMatchObject({ submitted: true });
  applicationNumber = sent.application_number;
});

const port: ScorePort = {
  candidates: async () => (await ask<{ candidates: ScoreCandidate[] }>(officer, "score_candidates", { p_intake_id: intakeId, p_programme_ids: [ID.p2] })).candidates,
  open: async (c) => (await keys()).env.decrypt(fromPgBytea(c.roll_enc as string), { field: "application.test_roll_number", subjectId: c.lead_id }),
  save: (args) => ask<{ status: string; import_id?: string; matched?: number }>(serviceKey, "svc_import_scores", args),
};
const run = (csv: string, checksum?: string) => {
  const bytes = new TextEncoder().encode(csv);
  return importScores({ actor: ID.staff.MOF, intakeId, programmeIds: [ID.p2], label: LABEL, bytes, checksum: checksum ?? checksumOf(bytes), numberHeading: "", scoreHeading: "" }, port);
};
type Import = { label: string; sha256: string; heading: string; rows_total: number; matched: number; errors: unknown[] };
const imports = async (): Promise<Import[]> => (await ask<{ imports: Import[] }>(officer, "score_imports", { p_intake_id: intakeId })).imports.filter((i) => i.label === LABEL);

const last = async (action: string): Promise<number> => (await auditRows(action, 1))[0]?.id ?? 0;
const marks = async () => ({ insert: await last("insert"), update: await last("update"), access_denied: await last("access_denied") });
const since = async (action: "insert" | "update" | "access_denied", table: string, mark: Awaited<ReturnType<typeof marks>>): Promise<AuditRow[]> =>
  (await auditRows(action)).filter((r) => r.id > mark[action] && r.table_name === table);

describe("a score file", () => {
  it("stores nothing on a wrong checksum, stores on the right one, and a second file replaces the value", async () => {
    const roll = ROLL.toLowerCase().replace("cu", "cu ");
    const first = `Roll No,Score\n${roll},612\nNOBODY-${RUN},5\n`;

    const before = await marks();
    expect(await run(first, checksumOf(new TextEncoder().encode("another file")))).toEqual({ status: "checksum" });
    expect(await imports()).toEqual([]);
    expect(await since("insert", "score_imports", before)).toEqual([]);
    expect(await since("insert", "entrance_scores", before)).toEqual([]);
    const denied = await since("access_denied", "score_imports", before);
    expect(denied).toHaveLength(1);
    expect(denied[0]?.detail).toMatchObject({ kind: "score_import", code: "checksum" });

    const stored = await marks();
    expect(await run(first)).toMatchObject({ status: "imported", matched: 1, errors: [{ row: 3, reason: "not_found" }] });
    expect(await imports()).toMatchObject([{ sha256: checksumOf(new TextEncoder().encode(first)), heading: "Score", rows_total: 2, matched: 1, errors: [{ row: 3, reason: "not_found" }] }]);
    expect(await since("insert", "entrance_scores", stored)).toHaveLength(1);

    // The same person by application number, another score: the row is changed, not added. The value itself is not readable
    // through the API here; score_import.test.sql reads it.
    const again = await marks();
    expect(await run(`Application Number,Total Marks\n${applicationNumber},640.5\n`)).toMatchObject({ status: "imported", matched: 1, heading: "Total Marks" });
    expect(await imports()).toHaveLength(2);
    expect(await since("update", "entrance_scores", again)).toHaveLength(1);
    expect(await since("insert", "entrance_scores", again)).toEqual([]);
  });
});
