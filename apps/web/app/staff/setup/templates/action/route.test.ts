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

const PAGE = "https://app.test/staff/setup/templates";
const NEW = `${PAGE}/new`;
const saved = { json: { saved: true, id: ID } };

describe("POST /staff/setup/templates/action, a draft", () => {
  it("is saved as a draft for everybody: no DLT id, no class, no active, and the WhatsApp answer left empty", async () => {
    const f = fakeFetch({ save_template: saved });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post(sms)))).toBe(`${PAGE}/${ID}?done=saved`);
    expect(sent(f.calls)).toEqual({
      p_id: null,
      p_fields: { code: "open_day", name: "Open day", channel: "sms", language: "en", category: "marketing", body: "Open day on {#var#}.", system_use: "", subject: "", approval_status: "draft", dlt_template_id: "", dlt_header: "NEWAGE", dlt_category: "", wa_template_name: "", wa_approval_status: "" },
    });
  });

  it("takes the unpaid fee reminder as the draft one: it needs the link slot and the application consent (R2-M6)", async () => {
    const f = fakeFetch({ save_template: saved });
    vi.stubGlobal("fetch", f.fetch);
    const wa = { ...sms, channel: "whatsapp", category: "utility", body: "Your fee is waiting. Ref {{ref}}", system_use: "fee_reminder" };
    expect(location(await POST(post(wa)))).toBe(`${NEW}?error=tpl_needs_resume`);
    expect(f.calls).toEqual([]);
    expect(location(await POST(post({ ...wa, body: "Your fee is waiting: {{resume}}" })))).toBe(`${PAGE}/${ID}?done=saved`);
    expect(sent(f.calls).p_fields).toMatchObject({ system_use: "fee_reminder", consent_purpose: "application_processing", approval_status: "draft" });
  });

  it("keeps each channel's own fields only, and stores the text with plain line breaks", async () => {
    const f = fakeFetch({ save_template: saved });
    vi.stubGlobal("fetch", f.fetch);
    await POST(post({ ...sms, id: ID, channel: "whatsapp", category: "utility", body: "Hi {{1}}\r\nSee you\r\n", wa_template_name: "app_update" }));
    expect(sent(f.calls).p_id).toBe(ID);
    expect(sent(f.calls).p_fields).toMatchObject({ channel: "whatsapp", body: "Hi {{1}}\nSee you", wa_template_name: "app_update", dlt_header: "", subject: "" });
    await POST(post({ ...sms, channel: "email", category: "utility", subject: "Your application", body: "Hi {{1}}" }));
    expect(sent(f.calls, 1).p_fields).toMatchObject({ channel: "email", subject: "Your application", wa_template_name: "", dlt_header: "" });
  });

  it("sends the purpose the message about documents needs, and leaves every other template's purpose to the database (R2-M5)", async () => {
    const f = fakeFetch({ save_template: saved });
    vi.stubGlobal("fetch", f.fetch);
    await POST(post({ ...sms, category: "utility", body: "Sign in to see which document. Ref {{ref}}", system_use: "document_deficiency" }));
    expect(sent(f.calls).p_fields).toMatchObject({ system_use: "document_deficiency", consent_purpose: "application_processing" });
    await POST(post(sms));
    expect(sent(f.calls, 1).p_fields).not.toHaveProperty("consent_purpose");
  });

  it("refuses a reminder for an unfinished application without the link slot, and the slot in any other text, before the database is called (R2-M3)", async () => {
    const f = fakeFetch({ save_template: saved });
    vi.stubGlobal("fetch", f.fetch);
    const wa = { ...sms, channel: "whatsapp", category: "utility", body: "Finish it. Ref {{ref}}" };
    expect(location(await POST(post({ ...wa, system_use: "draft_reminder" })))).toBe(`${NEW}?error=tpl_needs_resume`);
    expect(location(await POST(post({ ...wa, body: "Finish it here: {{resume}} Ref {{ref}}" })))).toBe(`${NEW}?error=tpl_resume_only`);
    expect(f.calls).toEqual([]);
    expect(location(await POST(post({ ...wa, system_use: "draft_reminder", body: "Finish it here: {{resume}}" })))).toBe(`${PAGE}/${ID}?done=saved`);
  });

  it("saves the message about a lost seat as part of the application, with no link slot", async () => {
    const f = fakeFetch({ save_template: saved });
    vi.stubGlobal("fetch", f.fetch);
    await POST(post({ ...sms, category: "utility", body: "The seat was gone. Ref {{ref}}", system_use: "seat_lost" }));
    expect(sent(f.calls).p_fields).toMatchObject({ system_use: "seat_lost", consent_purpose: "application_processing" });
  });
  it("saves the breach notice text with its system use, so the administrator can register and edit it (R1-M13)", async () => {
    const f = fakeFetch({ save_template: saved });
    vi.stubGlobal("fetch", f.fetch);
    const items = "{{1}} {{2}} {{3}} {{4}} {{5}}";
    await POST(post({ ...sms, id: ID, channel: "email", category: "utility", subject: "A notice about your information", body: items, system_use: "breach_notice" }));
    expect(sent(f.calls, 0).p_fields).toMatchObject({ channel: "email", system_use: "breach_notice", subject: "A notice about your information", body: items });
  });

  it("refuses a shape the database would refuse, without asking it", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    for (const bad of [{ channel: "fax" }, { category: "spam" }, { language: "fr" }, { code: "" }, { body: "" }, { system_use: "other" }, { body: "x".repeat(1601) }, { channel: "email", subject: "" }] as Record<string, string>[]) {
      expect(location(await POST(post({ ...sms, ...bad }))), JSON.stringify(bad)).toBe(`${NEW}?error=bad_input`);
    }
    expect(f.calls).toEqual([]);
  });

  it("goes back to the form it came from: the edit page, or the new page with the language it was translating", async () => {
    vi.stubGlobal("fetch", fakeFetch({ save_template: { json: { saved: false, code: "duplicate" } } }).fetch);
    expect(location(await POST(post({ ...sms, id: ID })))).toBe(`${PAGE}/${ID}?error=tpl_duplicate`);
    expect(location(await POST(post({ ...sms, from: ID, language: "hi" })))).toBe(`${NEW}?from=${ID}&language=hi&error=tpl_duplicate`);
    expect(location(await POST(post({ ...sms, from: "../x" })))).toBe(`${NEW}?error=tpl_duplicate`);
  });

  it("returns the database's reasons as codes the page has sentences for", async () => {
    const reasons: [Record<string, unknown>, string][] = [
      [{ saved: false, code: "bad_variables" }, "bad_words"], [{ saved: false, code: "duplicate" }, "tpl_duplicate"], [{ saved: false, code: "cannot_publish" }, "cannot_publish"],
      [{ saved: false, code: "setup_only" }, "setup_only"], [{ saved: false, code: "locked" }, "locked"], [{ saved: false, code: "invalid" }, "invalid"],
      [{ saved: false, code: "invalid", constraint: "something_new" }, "invalid"], [{ saved: false, code: "bad_change" }, "bad_change"], [{ saved: false, code: "no_access" }, "no_access"], [{ saved: false, code: "mfa_required" }, "mfa_required"],
    ];
    for (const [json, code] of reasons) {
      vi.stubGlobal("fetch", fakeFetch({ save_template: { json } }).fetch);
      expect(location(await POST(post(sms)))).toBe(`${NEW}?error=${code}`);
    }
  });

  it("names the field a broken rule of the table is about, so the page can say it in a sentence", async () => {
    const rules: [string, string][] = [
      ["templates_dlt_header_check", "tpl_dlt_header"], ["templates_wa_template_name_check", "tpl_wa_name"], ["templates_code_check", "tpl_code"], ["templates_name_check", "tpl_name"],
      ["templates_subject_check", "tpl_subject"], ["templates_body_check", "tpl_body"], ["templates_dlt_class", "tpl_dlt_class"], ["templates_system_use", "tpl_system"], ["templates_vars_match", "bad_words"],
    ];
    for (const [constraint, code] of rules) {
      vi.stubGlobal("fetch", fakeFetch({ save_template: { json: { saved: false, code: "invalid", constraint } } }).fetch);
      expect(location(await POST(post(sms))), constraint).toBe(`${NEW}?error=${code}`);
    }
  });

  it("sends the person back to the form with what they typed, in a short sealed cookie for these pages only, when a save is refused", async () => {
    vi.stubGlobal("fetch", fakeFetch({ save_template: { json: { saved: false, code: "duplicate" } } }).fetch);
    const res = await POST(post({ ...sms, id: ID, body: "Open day on {#var#}. Ref {{ref}}\r\nनमस्ते" }));
    const set = res.headers.getSetCookie().find((s) => s.startsWith(`${TPL_FORM_COOKIE}=`)) ?? "";
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/Path=\/staff\/setup\/templates/);
    expect(set).toMatch(/Max-Age=120/);
    expect(set).not.toContain("Open day");
    expect(keptTemplateForm(/=([^;]*)/.exec(set)?.[1], ENV.SESSION_SECRET ?? "")).toEqual({
      id: ID, code: "open_day", name: "Open day", channel: "sms", language: "en", category: "marketing", subject: "leftover", body: "Open day on {#var#}. Ref {{ref}}\nनमस्ते", dlt_template_id: "1107170000000000001", dlt_header: "NEWAGE",
      dlt_category: "promotional", wa_template_name: "leftover", wa_approval_status: "approved", system_use: "", active: "1", note: "",
    });
  });

  it("keeps the form for a shape it refused itself, and sets no cookie when the save went through", async () => {
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    const refused = await POST(post({ ...sms, code: "" }));
    expect(refused.headers.getSetCookie().some((s) => s.startsWith(`${TPL_FORM_COOKIE}=`))).toBe(true);
    vi.stubGlobal("fetch", fakeFetch({ save_template: saved }).fetch);
    expect((await POST(post(sms))).headers.getSetCookie().filter((s) => s.startsWith(`${TPL_FORM_COOKIE}=`) && !/Max-Age=0/.test(s))).toEqual([]);
  });
});

describe("POST /staff/setup/templates/action, a move", () => {
  const SEEN = "2027-01-01T04:05:06.123456+00:00";
  const move = (fields: Record<string, string>) => post({ id: ID, seen: SEEN, ...fields });

  it("sends the move with the text's updated_at as it was read, and the fields of that move only", async () => {
    const f = fakeFetch({ move_template: { json: { moved: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(move({ move: "approve", dlt_template_id: "1107170000000000001", dlt_header: "NEWAGE", dlt_category: "service_implicit" })))).toBe(`${PAGE}/${ID}?done=moved_approve`);
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_id: ID, p_action: "approve", p_seen: SEEN, p_fields: { dlt_template_id: "1107170000000000001", dlt_header: "NEWAGE", dlt_category: "service_implicit", wa_template_name: "" } });
    await POST(move({ move: "reject", note: "Wrong\r\nheader" }));
    expect(JSON.parse(f.calls[1]?.body ?? "{}")).toMatchObject({ p_action: "reject", p_fields: { note: "Wrong header" } });
    await POST(move({ move: "submit" }));
    expect(JSON.parse(f.calls[2]?.body ?? "{}")).toMatchObject({ p_action: "submit", p_fields: {} });
  });

  it("refuses a move it does not know, or without the id and the time, without asking the database", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(move({ move: "delete" })))).toBe(`${PAGE}/${ID}?error=bad_input`);
    expect(location(await POST(post({ id: ID, move: "submit" })))).toBe(`${PAGE}/${ID}?error=bad_input`);
    expect(location(await POST(post({ id: "no", seen: SEEN, move: "submit" })))).toBe(`${PAGE}?error=bad_input`);
    expect(f.calls).toEqual([]);
  });

  it("returns each refusal as a code, marks the field a missing value is about, and keeps what was typed", async () => {
    const reasons: [Record<string, unknown>, string][] = [
      [{ moved: false, code: "cannot_publish" }, "cannot_publish"], [{ moved: false, code: "changed" }, "changed"], [{ moved: false, code: "bad_state" }, "bad_state"],
      [{ moved: false, code: "note_required" }, "note_required"], [{ moved: false, code: "use_taken" }, "use_taken"], [{ moved: false, code: "setup_only" }, "setup_only"],
      [{ moved: false, code: "invalid", constraint: "templates_dlt_template_id_check" }, "tpl_dlt_id"], [{ moved: false, code: "invalid", constraint: "templates_dlt_header_check" }, "tpl_dlt_header"],
      [{ moved: false, code: "invalid", constraint: "templates_dlt_category_check" }, "tpl_dlt_class_missing"], [{ moved: false, code: "invalid", constraint: "templates_dlt_class" }, "tpl_dlt_class"], [{ moved: false, code: "invalid", constraint: "templates_wa_template_name_check" }, "tpl_wa_name"],
    ];
    for (const [json, code] of reasons) {
      vi.stubGlobal("fetch", fakeFetch({ move_template: { json } }).fetch);
      const res = await POST(move({ move: "approve", dlt_header: "NEWAGE" }));
      expect(location(res)).toBe(`${PAGE}/${ID}?error=${code}`);
      const set = res.headers.getSetCookie().find((s) => s.startsWith(`${TPL_FORM_COOKIE}=`)) ?? "";
      expect(keptTemplateForm(/=([^;]*)/.exec(set)?.[1], ENV.SESSION_SECRET ?? "")).toMatchObject({ id: ID, dlt_header: "NEWAGE" });
    }
    vi.stubGlobal("fetch", fakeFetch({ move_template: { json: { moved: false, code: "not_found" } } }).fetch);
    expect(location(await POST(move({ move: "on" })))).toBe(`${PAGE}?error=not_found`);
  });
});

describe("POST /staff/setup/templates/action, who may post", () => {
  it("is refused for a person who did not come from college sign-in, and for another site", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post(sms, { origin: "https://app.test", cookie: staffCookie("email") })))).toContain("/staff/sign-in");
    expect((await POST(post(sms, { origin: "https://evil.test", cookie: staffCookie() }))).status).toBe(403);
    expect(f.calls).toEqual([]);
  });
});
