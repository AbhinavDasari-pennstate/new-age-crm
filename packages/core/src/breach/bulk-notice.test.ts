import { describe, expect, it } from "vitest";
import { LocalProvider } from "../messaging/local-provider";
import { MessageSender } from "../messaging/send";
import { claimed, StubApi, template, testCrypto, testSecret } from "../messaging/test-support";
import { checkNoticeItems, noticeVars, NOTICE_KEYS } from "./notice";

// R1-M13 acceptance (b): the bulk notice carries the five items. It goes through the one messaging sender and the local provider, to seeded test numbers
// only: nothing is sent to a real person. The bodies below are the ones the migration seeds (supabase/migrations/20261220100200_breach_api.sql).
const EMAIL_EN = { channel: "email" as const, category: "utility" as const, subject: "A data incident that may involve your details", system_use: "breach_notice" as const, variable_count: 5, wa_template_name: null, wa_approval_status: null,
  body: "We are writing to tell you about a data incident that may involve your details.\n\nWhat happened: {{1}}\nLikely consequences for you: {{2}}\nWhat we have done: {{3}}\nWhat you can do: {{4}}\nWho to contact: {{5}}" };
const SMS_EN = { channel: "sms" as const, category: "utility" as const, system_use: "breach_notice" as const, variable_count: 5, wa_template_name: null, wa_approval_status: null,
  body: "Data incident notice. What happened: {#var#} Likely consequences: {#var#} What we have done: {#var#} What you can do: {#var#} Contact: {#var#}" };
const REGISTERED = { dlt_template_id: "1107160000000000001", dlt_header: "COLLEG", dlt_category: "service_implicit" as const };

const checked = checkNoticeItems({ what_happened: "A mailbox was exposed.", consequences: "Your name may be seen.", what_we_did: "We closed it.", what_to_do: "Ignore unknown callers.", contact: "dpo@college.example" });
if (!checked.ok) throw new Error("fixture");
const values = noticeVars(checked.items);

async function setup() {
  const c = await testCrypto();
  const api = new StubApi();
  const local = new LocalProvider({ webhookSecret: testSecret() });
  return { c, api, local, sender: new MessageSender({ api, env: c.env, providers: local.providers() }) };
}

describe("the bulk breach notice through the sender", () => {
  it("sends the email with the five items in their places, to the seeded test address only", async () => {
    const s = await setup();
    s.api.sends = [await claimed(s.c.env, { template: template(EMAIL_EN), values, to: "asha.test@example.invalid", purpose: "breach_notice" })];
    expect(await s.sender.run(10)).toMatchObject({ sent: 1, failed: 0 });
    expect(s.local.sent).toHaveLength(1);
    const sent = s.local.sent[0]!;
    expect(sent).toMatchObject({ channel: "email", to: "asha.test@example.invalid", subject: "A data incident that may involve your details" });
    for (const v of values) expect(sent.text).toContain(v);
    expect(sent.text).toContain("What happened: A mailbox was exposed.");
    expect(sent.text).toContain("Who to contact: dpo@college.example");
    expect(sent.text).not.toMatch(/\{\{\d\}\}/);
  });

  it("sends the SMS with the five items once the template is registered on the DLT portal", async () => {
    const s = await setup();
    s.api.sends = [await claimed(s.c.env, { template: template({ ...SMS_EN, ...REGISTERED }), values, to: "+919800000001", purpose: "breach_notice" })];
    expect(await s.sender.run(10)).toMatchObject({ sent: 1 });
    expect(s.local.sent).toEqual([expect.objectContaining({ channel: "sms", to: "+919800000001", senderId: "COLLEG", templateId: "1107160000000000001" })]);
    expect(s.local.sent[0]!.text).toBe(
      "Data incident notice. What happened: A mailbox was exposed. Likely consequences: Your name may be seen. What we have done: We closed it. What you can do: Ignore unknown callers. Contact: dpo@college.example",
    );
  });

  it("sends nothing by SMS while the template is not registered: it waits for the college to register it", async () => {
    const s = await setup();
    s.api.sends = [await claimed(s.c.env, { template: template({ ...SMS_EN, dlt_template_id: null, dlt_header: null, dlt_category: null }), values, purpose: "breach_notice" })];
    await s.sender.run(10);
    expect(s.local.sent).toEqual([]);
    expect(s.api.markedFailed.map((f) => f.code)).toEqual(["template_unregistered"]);
  });

  it("carries every one of the five items: a template of five slots takes exactly five values", async () => {
    expect(NOTICE_KEYS).toHaveLength(5);
    const s = await setup();
    s.api.sends = [await claimed(s.c.env, { template: template(EMAIL_EN), values: values.slice(0, 4), purpose: "breach_notice" })];
    await s.sender.run(10);
    expect(s.local.sent).toEqual([]);
    expect(s.api.markedFailed.map((f) => f.code)).toEqual(["bad_variables"]);
  });

  it("is not a marketing message: no withdraw link is built for it and no do-not-disturb check is made", async () => {
    const s = await setup();
    s.local.dndDown = true;
    s.api.sends = [await claimed(s.c.env, { template: template({ ...SMS_EN, ...REGISTERED }), values, purpose: "breach_notice" })];
    expect(await s.sender.run(10)).toMatchObject({ sent: 1, retried: 0 });
  });
});
