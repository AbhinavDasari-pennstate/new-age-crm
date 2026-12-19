import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
      [{ saved: false, code: "bad_variables" }, "bad_words"], [{ saved: false, code: "invalid", constraint: "templates_dlt_class" }, "invalid"], [{ saved: false, code: "duplicate" }, "duplicate"],
      [{ saved: false, code: "bad_change" }, "bad_change"], [{ saved: false, code: "no_access" }, "no_access"], [{ saved: false, code: "mfa_required" }, "mfa_required"],
    ];
    for (const [json, code] of reasons) {
      vi.stubGlobal("fetch", fakeFetch({ save_template: { json } }).fetch);
      expect(location(await POST(post(sms)))).toBe(`https://app.test/staff/setup/templates?error=${code}`);
    }
  });

  it("is refused for a person who did not come from college sign-in, and for another site", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post(sms, { origin: "https://app.test", cookie: staffCookie("email") })))).toContain("/staff/sign-in");
    expect((await POST(post(sms, { origin: "https://evil.test", cookie: staffCookie() }))).status).toBe(403);
    expect(f.calls).toEqual([]);
  });
});
