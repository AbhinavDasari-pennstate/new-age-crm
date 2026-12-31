import { protectContact } from "@newage/core/crypto";
import { defaultNotices } from "@newage/core/enquiry";
import { updateLeadContactArgs } from "@newage/core/leads";
import { LocalProvider, runMessagingCycle } from "@newage/core/messaging";
import { ID } from "@newage/core/rbac";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { freshNumber, mint, onCycleError, rpc, runKeys, serviceApi, settleFixture, tokens } from "./messaging-support";

// R2-M5: an officer asks for a document. The applicant is told once, by the college's own message, and not at all after withdrawing
// the consent for application processing. The fixture's A1 (profile L1, programme P1) is under scrutiny; its officer holds P1.
const now = Math.floor(Date.now() / 1000);
const staff = (sub: string): string => mint({ aud: "authenticated", role: "authenticated", sub, aal: "aal2", iat: now, exp: now + 1700 });
const officer = staff(ID.staff.SCR);
const LEAD = ID.lead.L1;

type Template = { id: string; system_use: string | null; active: boolean };
type Asked = { type: string; deficiency: { reason_code: string; message: string; code: string | null } | null };
const asked = async (type: string): Promise<Asked["deficiency"]> =>
  (await rpc<{ documents: Asked[] }>(officer, "scrutiny_application", { p_application_id: ID.application.a1, p_doc_type: null })).json.documents.find((d) => d.type === type)?.deficiency ?? null;
const raise = async (type: string) => (await rpc<unknown>(officer, "raise_deficiency", { p_application_id: ID.application.a1, p_types: [type] })).json;

async function ensureTemplate(): Promise<void> {
  const have = await rpc<Template[]>(tokens.admin, "list_templates", {});
  if (have.json.some((t) => t.system_use === "document_deficiency" && t.active)) return;
  const code = `int_documents_${randomBytes(3).toString("hex")}`;
  const r = await rpc<{ saved: boolean }>(tokens.admin, "save_template", {
    p_id: null,
    p_fields: {
      code, name: "Int documents", channel: "whatsapp", language: "en", category: "utility", consent_purpose: "application_processing",
      body: "The college needs a document from you. Sign in to see which.", wa_template_name: code, wa_approval_status: "approved", system_use: "document_deficiency", active: true,
    },
  });
  expect(r.json).toMatchObject({ saved: true });
}

describe("a document asked for", () => {
  it("is written down, told once, and not told after the consent is withdrawn", async () => {
    const api = serviceApi();
    const keys = await runKeys();
    await settleFixture(api);
    await ensureTemplate();
    // A number this run can read, then the agreement, which is bound to the number it was given with.
    const phone = freshNumber();
    const contact = await rpc<unknown>(tokens.director, "update_lead_contact", updateLeadContactArgs(LEAD, await protectContact(keys.env, keys.bidx, LEAD, { phone })));
    expect(contact.json).toEqual({ updated: true });
    const notices = defaultNotices({ en: "College One", hi: "College One" });
    const { en } = (await rpc<{ en: string }>(tokens.service, "svc_publish_consent_notice", { p_en: notices.en, p_hi: notices.hi })).json;
    await rpc(tokens.applicant, "withdraw_consent", { p_lead_id: LEAD, p_purpose: "application_processing" });
    expect((await rpc(tokens.applicant, "give_application_consent", { p_lead_id: LEAD, p_notice_id: en })).json).toEqual({ status: "given" });

    expect(await raise("transfer_certificate")).toEqual({ status: "raised", count: 1, message: "queued" });
    expect(await asked("transfer_certificate")).toMatchObject({ reason_code: "missing", message: "queued" });
    const audit = await rpc<{ table_name: string; actor_id: string | null }[]>(staff(ID.staff.DPO), "list_audit", { p_limit: 100, p_action: "insert" });
    expect(audit.json.filter((a) => a.table_name === "deficiencies" && a.actor_id === ID.staff.SCR).length).toBeGreaterThan(0);

    const local = new LocalProvider({ webhookSecret: randomBytes(24).toString("hex") });
    const cycle = async () => expect((await runMessagingCycle({ api, ...keys, providers: local.providers(), onError: onCycleError })).errors).toEqual([]);
    const mine = () => local.sent.filter((m) => m.to === phone);
    await cycle();
    await cycle();
    expect(mine()).toHaveLength(1);
    expect(await asked("transfer_certificate")).toMatchObject({ message: "sent" });

    await rpc(tokens.applicant, "withdraw_consent", { p_lead_id: LEAD, p_purpose: "application_processing" });
    expect(await raise("migration")).toEqual({ status: "raised", count: 1, message: "withdrawn" });
    expect(await asked("migration")).toMatchObject({ reason_code: "missing", message: "none", code: "withdrawn" });
    await cycle();
    expect(mine()).toHaveLength(1);
  });
});
