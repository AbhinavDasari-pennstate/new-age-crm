import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keptTemplateForm, TPL_FORM_COOKIE } from "../../../../../lib/template-form";
import { ENV, fakeFetch, staffCookie } from "../../../../../lib/test-support";
import { POST } from "./route";

const ID = "99999999-9999-4999-8999-999999999991";
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: staffCookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return new NextRequest("https://app.test/staff/setup/templates/action", { method: "POST", body: form, headers });
};
const location = (r: Response) => r.headers.get("location");
const sent = (calls: { body: string }[], i = 0): { p_id: string | null; p_fields: Record<string, unknown> } => JSON.parse(calls[i]?.body ?? "{}");

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const sms = { code: "open_day", name: "Open day", channel: "sms", language: "en", category: "marketing", body: "Open day on {#var#}.", dlt_template_id: "1107170000000000001", dlt_header: "NEWAGE", dlt_category: "promotional", active: "1",
  // fields of other channels that a stale form may still carry
  wa_template_name: "leftover", wa_approval_status: "approved", subject: "leftover" };

describe("POST /staff/setup/templates/action", () => {
  it("sends the purpose the message about documents needs, and leaves every other template's purpose to the database (R2-M5)", async () => {
    const f = fakeFetch({ save_template: { json: { saved: true } } });
    vi.stubGlobal("fetch", f.fetch);
    await POST(post({ ...sms, category: "utility", body: "Sign in to see which document. Ref {{ref}}", system_use: "document_deficiency" }));
    expect(sent(f.calls).p_fields).toMatchObject({ system_use: "document_deficiency", consent_purpose: "application_processing" });
    const g = fakeFetch({ save_template: { json: { saved: true } } });
    vi.stubGlobal("fetch", g.fetch);
    await POST(post(sms));
    expect(sent(g.calls).p_fields).not.toHaveProperty("consent_purpose");
  });

  it("refuses a reminder for an unfinished application without the link slot, and the slot in any other text, before the database is called (R2-M3)", async () => {
    const f = fakeFetch({ save_template: { json: { saved: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const wa = { ...sms, channel: "whatsapp", category: "utility", body: "Finish it. Ref {{ref}}" };
    expect(location(await POST(post({ ...wa, system_use: "draft_reminder" })))).toBe("https://app.test/staff/setup/templates?error=tpl_needs_resume");
    expect(location(await POST(post({ ...wa, body: "Finish it here: {{resume}} Ref {{ref}}" })))).toBe("https://app.test/staff/setup/templates?error=tpl_resume_only");
    expect(f.calls).toEqual([]);
    expect(location(await POST(post({ ...wa, system_use: "draft_reminder", body: "Finish it here: {{resume}}" })))).toBe("https://app.test/staff/setup/templates?done=saved");
    expect(sent(f.calls).p_fields).toMatchObject({ system_use: "draft_reminder", body: "Finish it here: {{resume}}" });
  });

  it("takes the unpaid fee reminder as the draft one: it needs the link slot and the application consent (R2-M6)", async () => {
    const f = fakeFetch({ save_template: { json: { saved: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const wa = { ...sms, channel: "whatsapp", category: "utility", body: "Your fee is waiting. Ref {{ref}}", system_use: "fee_reminder" };
    expect(location(await POST(post(wa)))).toBe("https://app.test/staff/setup/templates?error=tpl_needs_resume");
    expect(f.calls).toEqual([]);
    expect(location(await POST(post({ ...wa, body: "Your fee is waiting: {{resume}}" })))).toBe("https://app.test/staff/setup/templates?done=saved");
    expect(sent(f.calls).p_fields).toMatchObject({ system_use: "fee_reminder", consent_purpose: "application_processing" });
  });

  it("saves an SMS template with its DLT fields and nothing from the other channels", async () => {
    const f = fakeFetch({ save_template: { json: { saved: true, id: ID } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post(sms)))).toBe("https://app.test/staff/setup/templates?done=saved");
    expect(sent(f.calls)).toEqual({
      p_id: null,
      p_fields: { code: "open_day", name: "Open day", channel: "sms", language: "en", category: "marketing", body: "Open day on {#var#}.", system_use: "", active: true, subject: "", dlt_template_id: "1107170000000000001", dlt_header: "NEWAGE", dlt_category: "promotional", wa_template_name: "", wa_approval_status: "" },
    });
  });

  it("saves a WhatsApp template (draft until the provider approves it) and an email, each with its own fields", async () => {
    const f = fakeFetch({ save_template: { json: { saved: true } } });
    vi.stubGlobal("fetch", f.fetch);
    await POST(post({ ...sms, id: ID, channel: "whatsapp", category: "utility", body: "Hi {{1}}", wa_template_name: "app_update", wa_approval_status: "", dlt_template_id: "x" }));
    expect(sent(f.calls).p_id).toBe(ID);
    expect(sent(f.calls).p_fields).toMatchObject({ channel: "whatsapp", wa_template_name: "app_update", wa_approval_status: "draft", dlt_template_id: "", dlt_header: "", dlt_category: "", subject: "" });
    await POST(post({ ...sms, channel: "email", category: "utility", subject: "Your application", body: "Hi {{1}}" }));
    expect(sent(f.calls, 1).p_fields).toMatchObject({ channel: "email", subject: "Your application", wa_template_name: "", wa_approval_status: "", dlt_template_id: "" });
  });

  it("saves the breach notice text (email, then SMS) with its system use, so the administrator can register and edit it (R1-M13)", async () => {
    const f = fakeFetch({ save_template: { json: { saved: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const items = "{{1}} {{2}} {{3}} {{4}} {{5}}";
    expect(location(await POST(post({ ...sms, id: ID, channel: "email", category: "utility", subject: "A notice about your information", body: items, system_use: "breach_notice" })))).toBe("https://app.test/staff/setup/templates?done=saved");
    expect(sent(f.calls, 0).p_fields).toMatchObject({ channel: "email", system_use: "breach_notice", subject: "A notice about your information", body: items });
    expect(location(await POST(post({ ...sms, id: ID, category: "utility", body: items, system_use: "breach_notice" })))).toBe("https://app.test/staff/setup/templates?done=saved");
    expect(sent(f.calls, 1).p_fields).toMatchObject({ channel: "sms", system_use: "breach_notice", dlt_template_id: "1107170000000000001" });
  });

  it("refuses a shape the database would refuse, without asking it", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    for (const bad of [{ channel: "fax" }, { category: "spam" }, { language: "fr" }, { code: "" }, { body: "" }, { dlt_category: "loud" }, { system_use: "other" }, { body: "x".repeat(1601) }, { channel: "email", subject: "" }] as Record<string, string>[]) {
      expect(location(await POST(post({ ...sms, ...bad }))), JSON.stringify(bad)).toBe("https://app.test/staff/setup/templates?error=bad_input");
    }
    expect(f.calls).toEqual([]);
  });

  it("returns the database's reasons as codes the page has sentences for", async () => {
    const reasons: [Record<string, unknown>, string][] = [
      [{ saved: false, code: "bad_variables" }, "bad_words"], [{ saved: false, code: "invalid", constraint: "templates_dlt_class" }, "tpl_dlt_class"], [{ saved: false, code: "duplicate" }, "tpl_duplicate"],
      [{ saved: false, code: "invalid" }, "invalid"], [{ saved: false, code: "invalid", constraint: "something_new" }, "invalid"],
      [{ saved: false, code: "bad_change" }, "bad_change"], [{ saved: false, code: "no_access" }, "no_access"], [{ saved: false, code: "mfa_required" }, "mfa_required"],
    ];
    for (const [json, code] of reasons) {
      vi.stubGlobal("fetch", fakeFetch({ save_template: { json } }).fetch);
      expect(location(await POST(post(sms)))).toBe(`https://app.test/staff/setup/templates?error=${code}`);
    }
  });

  it("names the field a broken rule of the table is about, so the page can say it in a sentence", async () => {
    const rules: [string, string][] = [
      ["templates_dlt_template_id_check", "tpl_dlt_id"], ["templates_dlt_header_check", "tpl_dlt_header"], ["templates_wa_template_name_check", "tpl_wa_name"], ["templates_code_check", "tpl_code"],
      ["templates_name_check", "tpl_name"], ["templates_subject_check", "tpl_subject"], ["templates_body_check", "tpl_body"], ["templates_dlt_class", "tpl_dlt_class"], ["templates_system_use", "tpl_system"],
      ["templates_vars_match", "bad_words"],
    ];
    for (const [constraint, code] of rules) {
      vi.stubGlobal("fetch", fakeFetch({ save_template: { json: { saved: false, code: "invalid", constraint } } }).fetch);
      expect(location(await POST(post(sms))), constraint).toBe(`https://app.test/staff/setup/templates?error=${code}`);
    }
  });

  it("sends the person back to the form with what they typed, in a short sealed cookie for this page only, when a save is refused", async () => {
    vi.stubGlobal("fetch", fakeFetch({ save_template: { json: { saved: false, code: "invalid", constraint: "templates_dlt_template_id_check" } } }).fetch);
    const typed = { ...sms, id: ID, dlt_template_id: "12", body: "Open day on {#var#}. Ref {{ref}} नमस्ते" };
    const res = await POST(post(typed));
    const set = res.headers.getSetCookie().find((s) => s.startsWith(`${TPL_FORM_COOKIE}=`)) ?? "";
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/Path=\/staff\/setup\/templates/);
    expect(set).toMatch(/Max-Age=120/);
    expect(set).not.toContain("Open day");
    expect(keptTemplateForm(/=([^;]*)/.exec(set)?.[1], ENV.SESSION_SECRET ?? "")).toEqual({
      id: ID, code: "open_day", name: "Open day", channel: "sms", language: "en", category: "marketing", subject: "leftover", body: typed.body, dlt_template_id: "12", dlt_header: "NEWAGE",
      dlt_category: "promotional", wa_template_name: "leftover", wa_approval_status: "approved", system_use: "", active: "1",
    });
  });

  it("keeps the form for a shape it refused itself, and sets no cookie when the save went through", async () => {
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    const refused = await POST(post({ ...sms, code: "" }));
    expect(location(refused)).toBe("https://app.test/staff/setup/templates?error=bad_input");
    expect(refused.headers.getSetCookie().some((s) => s.startsWith(`${TPL_FORM_COOKIE}=`))).toBe(true);
    vi.stubGlobal("fetch", fakeFetch({ save_template: { json: { saved: true, id: ID } } }).fetch);
    expect((await POST(post(sms))).headers.getSetCookie().filter((s) => s.startsWith(`${TPL_FORM_COOKIE}=`) && !/Max-Age=0/.test(s))).toEqual([]);
  });

  it("is refused for a person who did not come from college sign-in, and for another site", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post(sms, { origin: "https://app.test", cookie: staffCookie("email") })))).toContain("/staff/sign-in");
    expect((await POST(post(sms, { origin: "https://evil.test", cookie: staffCookie() }))).status).toBe(403);
    expect(f.calls).toEqual([]);
  });
});
