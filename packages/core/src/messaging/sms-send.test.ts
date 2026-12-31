import { describe, expect, it } from "vitest";
import { parseWithdrawLink } from "../privacy/withdraw-link";
import { LocalProvider } from "./local-provider";
import { ProviderError } from "./provider";
import { MessageSender } from "./send";
import { claimed, StubApi, template, testCrypto, testSecret } from "./test-support";

// R1-M10 acceptance: an unregistered template is refused; a promotional send without a do-not-disturb scrub is refused. The same
// holds for each channel's own registration. A refusal sends nothing: the provider is never called.

const PROMO = { channel: "sms" as const, category: "marketing" as const, body: "Open day on {#var#}.", variable_count: 1, dlt_template_id: "1107170000000000001", dlt_header: "NEWAGE", dlt_category: "promotional" as const, wa_template_name: null, wa_approval_status: null };
const SERVICE = { ...PROMO, category: "utility" as const, body: "Dear {#var#}, your file is ready.", dlt_template_id: "1107170000000000002", dlt_category: "service_implicit" as const };

async function setup() {
  const c = await testCrypto();
  const api = new StubApi();
  const local = new LocalProvider({ webhookSecret: testSecret() });
  const providers = local.providers();
  const sender = (p = providers) => new MessageSender({ api, env: c.env, providers: p });
  return { c, api, local, providers, sender };
}

describe("sending an SMS", () => {
  it("refuses a template that is not registered on the DLT portal, and sends nothing", async () => {
    const s = await setup();
    for (const missing of [{ dlt_template_id: null }, { dlt_header: null }, { dlt_category: null }]) {
      s.api.sends = [await claimed(s.c.env, { template: template({ ...SERVICE, ...missing }), values: ["Asha"] })];
      await s.sender().run(10);
    }
    expect(s.local.sent).toEqual([]);
    expect(s.api.markedFailed.map((f) => f.code)).toEqual(["template_unregistered", "template_unregistered", "template_unregistered"]);
    expect(s.api.markedSent).toEqual([]);
  });

  it("refuses a promotional SMS when no do-not-disturb scrub is configured", async () => {
    const s = await setup();
    s.api.sends = [await claimed(s.c.env, { template: template(PROMO), values: ["Sunday"] })];
    await s.sender({ ...s.providers, dnd: null }).run(10);
    expect(s.local.sent).toEqual([]);
    expect(s.api.markedFailed).toEqual([{ sendId: expect.any(String), code: "dnd_not_configured" }]);
  });

  it("refuses a promotional SMS to a number on the register", async () => {
    const s = await setup();
    s.local.dnd.add("+919876543210");
    s.api.sends = [await claimed(s.c.env, { template: template(PROMO), values: ["Sunday"] })];
    await s.sender().run(10);
    expect(s.local.sent).toEqual([]);
    expect(s.api.markedFailed.map((f) => f.code)).toEqual(["dnd"]);
  });

  it("sends nothing and tries again later when the register cannot be reached", async () => {
    const s = await setup();
    s.local.dndDown = true;
    s.api.sends = [await claimed(s.c.env, { template: template(PROMO), values: ["Sunday"], attempts: 1 })];
    const r = await s.sender().run(10);
    expect(s.local.sent).toEqual([]);
    expect(r.retried).toBe(1);
    expect(s.api.markedFailed).toEqual([{ sendId: expect.any(String), code: "dnd_unavailable", retryAfterSeconds: 60 }]);
  });

  it("sends a scrubbed promotional SMS with the registered id, header and text", async () => {
    const s = await setup();
    s.api.sends = [await claimed(s.c.env, { template: template(PROMO), values: ["Sunday"], to: "+919812345678" })];
    expect(await s.sender().run(10)).toMatchObject({ sent: 1, failed: 0 });
    expect(s.local.sent).toEqual([expect.objectContaining({ channel: "sms", to: "+919812345678", text: "Open day on Sunday.", senderId: "NEWAGE", templateId: "1107170000000000001" })]);
    expect(s.api.markedSent).toHaveLength(1);
  });

  it("sends a service SMS without a scrub: a service message is not promotional", async () => {
    const s = await setup();
    s.local.dndDown = true;
    s.api.sends = [await claimed(s.c.env, { template: template(SERVICE), values: ["Asha"] })];
    expect(await s.sender({ ...s.providers, dnd: null }).run(10)).toMatchObject({ sent: 1 });
    expect(s.local.sent[0]?.text).toBe("Dear Asha, your file is ready.");
  });

  it("puts the text that went out on the timeline, encrypted for the profile", async () => {
    const s = await setup();
    const job = await claimed(s.c.env, { template: template(SERVICE), values: ["Asha"] });
    s.api.sends = [job];
    await s.sender().run(10);
    const written = s.api.markedSent[0];
    expect(await s.c.env.decrypt(written?.bodyEnc as Buffer, { field: "message_body", subjectId: job.subject_id })).toBe("Dear Asha, your file is ready.");
    expect(written?.bodyEnc.toString("utf8")).not.toContain("Asha");
  });

  it("refuses values that are the wrong number, empty, over long or hold a line break", async () => {
    const s = await setup();
    for (const values of [[], ["a", "b"], [""], ["x".repeat(201)], ["line\nbreak"], ["bell\u0007"]]) {
      s.api.sends = [await claimed(s.c.env, { template: template(SERVICE), values })];
      await s.sender().run(10);
    }
    expect(s.local.sent).toEqual([]);
    expect(s.api.markedFailed.map((f) => f.code)).toEqual(Array(6).fill("bad_variables"));
  });

  it("does not open a destination bound to another profile", async () => {
    const s = await setup();
    const job = await claimed(s.c.env, { template: template(SERVICE), values: ["Asha"] });
    s.api.sends = [{ ...job, subject_id: "11111111-1111-4111-8111-111111111111" }];
    await s.sender().run(10);
    expect(s.local.sent).toEqual([]);
    expect(s.api.markedFailed.map((f) => f.code)).toEqual(["send_error"]);
  });

  it("refuses an operator rejection for good, and does not repeat it", async () => {
    const s = await setup();
    s.local.failNext("sms", new ProviderError("template not registered", "dlt_rejected", false));
    s.api.sends = [await claimed(s.c.env, { template: template(SERVICE), values: ["Asha"] })];
    expect(await s.sender().run(10)).toMatchObject({ failed: 1, retried: 0 });
    expect(s.api.markedFailed.map((f) => f.code)).toEqual(["dlt_rejected"]);
  });
});

describe("the other channels", () => {
  it("sends only a WhatsApp template its provider has approved", async () => {
    const s = await setup();
    for (const t of [{ wa_approval_status: "submitted" as const }, { wa_approval_status: "rejected" as const }, { wa_template_name: null }]) {
      s.api.sends = [await claimed(s.c.env, { template: template(t), values: ["Asha"] })];
      await s.sender().run(10);
    }
    expect(s.local.sent).toEqual([]);
    expect(s.api.markedFailed.map((f) => f.code)).toEqual(["template_unregistered", "template_unregistered", "template_unregistered"]);
    s.api.sends = [await claimed(s.c.env, { template: template({ wa_template_name: "update_wa", language: "hi" }), values: ["Asha"] })];
    await s.sender().run(10);
    expect(s.local.sent).toEqual([expect.objectContaining({ channel: "whatsapp", templateName: "update_wa", variables: ["Asha"] })]);
  });

  it("sends WhatsApp free text for a reply, and never as SMS", async () => {
    const s = await setup();
    s.api.sends = [await claimed(s.c.env, { template: null, text: "Yes, the office is open until 5." })];
    await s.sender().run(10);
    expect(s.local.sent).toEqual([expect.objectContaining({ channel: "whatsapp", text: "Yes, the office is open until 5." })]);
    s.api.sends = [await claimed(s.c.env, { template: null, text: "Hello", channel: "sms" })];
    await s.sender().run(10);
    expect(s.local.sent).toHaveLength(1);
    expect(s.api.markedFailed.map((f) => f.code)).toEqual(["text_not_allowed"]);
  });

  it("sends an email with its subject, to the address it was bound to", async () => {
    const s = await setup();
    s.api.sends = [await claimed(s.c.env, { template: template({ channel: "email", subject: "Your application", wa_template_name: null, wa_approval_status: null }), values: ["Asha"], to: "asha@example.org" })];
    await s.sender().run(10);
    expect(s.local.sent).toEqual([expect.objectContaining({ channel: "email", to: "asha@example.org", subject: "Your application", text: "Hi Asha" })]);
  });

  it("puts the person's enquiry reference in the footer of every channel whose registered text has the slot", async () => {
    const s = await setup();
    const ref = "NA-27-000123";
    s.api.sends = [
      await claimed(s.c.env, { template: template({ ...SERVICE, body: "Dear {#var#}, your file is ready. Ref {{ref}}" }), values: ["Asha"], ref }),
      await claimed(s.c.env, { template: template({ body: "Hi {{1}}. Ref {{ref}}" }), values: ["Asha"], ref }),
      await claimed(s.c.env, { template: template({ channel: "email", subject: "Your application", wa_template_name: null, wa_approval_status: null, body: "Hi {{1}}.\n\nRef {{ref}}" }), values: ["Asha"], ref, to: "asha@example.org" }),
    ];
    const jobs = [...s.api.sends];
    await s.sender().run(10);
    const texts = s.local.sent.map((m) => (m.channel === "whatsapp" ? { variables: m.variables } : { text: m.text }));
    expect(texts).toEqual([{ text: "Dear Asha, your file is ready. Ref NA-27-000123" }, { variables: ["Asha", ref] }, { text: "Hi Asha.\n\nRef NA-27-000123" }]);
    // The timeline keeps what was sent, footer included.
    const kept = await Promise.all(s.api.markedSent.map((m, i) => s.c.env.decrypt(m.bodyEnc, { field: "message_body", subjectId: jobs[i]!.subject_id })));
    expect(kept[1]).toBe("Hi Asha. Ref NA-27-000123");
  });

  describe("the link back to an unfinished application (R2-M3)", () => {
    const APP = "0f0f0f0f-0000-4000-8000-000000000001";
    const BASE = "https://college.example";
    const body = "Your application is waiting: {{resume}}";
    const email = (language: "en" | "hi") => template({ channel: "email", language, subject: "Application", wa_template_name: null, wa_approval_status: null, body, variable_count: 0, system_use: "draft_reminder" });

    it("is the application's opaque id on the web app's address, with the language of a Hindi text", async () => {
      const s = await setup();
      const sender = new MessageSender({ api: s.api, env: s.c.env, providers: s.providers, withdraw: { baseUrl: BASE, secret: "x".repeat(32) } });
      s.api.sends = [
        await claimed(s.c.env, { template: email("en"), resume: APP, ref: "NA-27-000123", to: "a@example.org", purpose: "application_processing" }),
        await claimed(s.c.env, { template: email("hi"), resume: APP, to: "b@example.org", purpose: "application_processing" }),
        await claimed(s.c.env, { template: template({ body, variable_count: 0 }), resume: APP, purpose: "application_processing" }),
      ];
      expect(await sender.run(10)).toMatchObject({ sent: 3, failed: 0 });
      const [en, hi, wa] = s.local.sent;
      expect(en!.text).toBe(`Your application is waiting: ${BASE}/account/resume/${APP}`);
      expect(hi!.text).toBe(`Your application is waiting: ${BASE}/account/resume/${APP}?lang=hi`);
      expect(wa!.variables).toEqual([`${BASE}/account/resume/${APP}`]);
    });

    it("sends nothing with no application id, no web address, or an id that is not one", async () => {
      const s = await setup();
      const send = async (withUrl: boolean, resume: string | null) => {
        s.api.sends = [await claimed(s.c.env, { template: email("en"), resume, to: "a@example.org" })];
        await new MessageSender({ api: s.api, env: s.c.env, providers: s.providers, ...(withUrl ? { withdraw: { baseUrl: BASE, secret: "x".repeat(32) } } : {}) }).run(10);
      };
      await send(true, null);
      await send(false, APP);
      await send(true, "../../staff");
      expect(s.local.sent).toHaveLength(0);
      expect(s.api.markedFailed.map((f) => f.code)).toEqual(["no_resume_link", "no_resume_link", "no_resume_link"]);
    });
  });

  describe("the withdraw link in the footer of a marketing message (R1-M12)", () => {
    const REF = "NA-27-000123";
    const BASE = "https://college.example";
    const MARKETING = { category: "marketing" as const, consent_purpose: "marketing_whatsapp" };
    const linkOf = (text: string): string => /https?:\/\/\S+/.exec(text)?.[0] ?? "";
    const withLink = async () => {
      const s = await setup();
      const secret = testSecret();
      return { ...s, secret, sender: () => new MessageSender({ api: s.api, env: s.c.env, providers: s.providers, withdraw: { baseUrl: BASE, secret } }) };
    };

    it("puts a signed link for the purpose of the send in the text, whatever the channel, in the language of the template", async () => {
      const s = await withLink();
      s.api.sends = [
        await claimed(s.c.env, { template: template({ ...PROMO, body: "Open day {#var#}. Ref {{ref}} Stop: {{withdraw}}" }), values: ["Sunday"], ref: REF, purpose: "marketing_sms" }),
        await claimed(s.c.env, { template: template({ channel: "email", language: "hi", subject: "Offers", wa_template_name: null, wa_approval_status: null, body: "Hi {{1}}.\nStop: {{withdraw}}" }), values: ["Asha"], ref: REF, to: "asha@example.org", purpose: "marketing_email" }),
      ];
      expect(await s.sender().run(10)).toMatchObject({ sent: 2, failed: 0 });
      const [sms, mail] = s.local.sent.map((m) => (m.channel === "whatsapp" ? "" : m.text));
      expect(parseWithdrawLink(s.secret, linkOf(sms!))).toEqual({ enquiryRef: REF, purpose: "marketing_sms", lang: "en" });
      expect(parseWithdrawLink(s.secret, linkOf(mail!))).toEqual({ enquiryRef: REF, purpose: "marketing_email", lang: "hi" });
      expect(sms).toContain(`${BASE}/privacy/withdraw?`);
    });

    it("sends it to WhatsApp as the variable after the reference, which is the variable after the ones staff type", async () => {
      const s = await withLink();
      s.api.sends = [await claimed(s.c.env, { template: template({ ...MARKETING, body: "Hi {{1}}. Ref {{ref}} Stop: {{withdraw}}" }), values: ["Asha"], ref: REF, purpose: "marketing_whatsapp" })];
      await s.sender().run(10);
      const v = s.local.sent.map((m) => (m.channel === "whatsapp" ? m.variables : []))[0]!;
      expect(v.slice(0, 2)).toEqual(["Asha", REF]);
      expect(v).toHaveLength(3);
      expect(parseWithdrawLink(s.secret, v[2]!)).toEqual({ enquiryRef: REF, purpose: "marketing_whatsapp", lang: "en" });
    });

    it("sends nothing when the sender has no way to make the link, or the send is not on a purpose a link can withdraw, or has no reference", async () => {
      const s = await withLink();
      const text = { ...MARKETING, body: "Hi {{1}}. Stop: {{withdraw}}" };
      s.api.sends = [await claimed(s.c.env, { template: template(text), values: ["Asha"], ref: REF, purpose: "marketing_whatsapp" })];
      await new MessageSender({ api: s.api, env: s.c.env, providers: s.providers }).run(10);
      s.api.sends = [await claimed(s.c.env, { template: template(text), values: ["Asha"], ref: REF, purpose: "counselling_contact" })];
      await s.sender().run(10);
      s.api.sends = [await claimed(s.c.env, { template: template(text), values: ["Asha"], ref: null, purpose: "marketing_whatsapp" })];
      await s.sender().run(10);
      expect(s.local.sent).toEqual([]);
      expect(s.api.markedFailed.map((f) => f.code)).toEqual(["no_withdraw_link", "no_withdraw_link", "no_withdraw_link"]);
    });

    it("leaves a text without the slot as it was, with or without the means to make a link", async () => {
      const s = await withLink();
      s.api.sends = [await claimed(s.c.env, { template: template({ body: "Hi {{1}}. Ref {{ref}}" }), values: ["Asha"], ref: REF })];
      await s.sender().run(10);
      s.api.sends = [await claimed(s.c.env, { template: template({ body: "Hi {{1}}." }), values: ["Asha"] })];
      await new MessageSender({ api: s.api, env: s.c.env, providers: s.providers }).run(10);
      expect(s.local.sent.map((m) => (m.channel === "whatsapp" ? m.variables : []))).toEqual([["Asha", REF], ["Asha"]]);
    });
  });

  it("does not send a text with the slot when the send has no profile to take a reference from", async () => {
    const s = await setup();
    s.api.sends = [await claimed(s.c.env, { template: template({ body: "Hi {{1}}. Ref {{ref}}" }), values: ["Asha"], ref: null })];
    await s.sender().run(10);
    expect(s.local.sent).toEqual([]);
    expect(s.api.markedFailed.map((f) => f.code)).toEqual(["no_reference"]);
  });

  it("refuses a template whose channel is not the send's", async () => {
    const s = await setup();
    s.api.sends = [{ ...(await claimed(s.c.env, { template: template(), values: ["Asha"] })), channel: "email" }];
    await s.sender().run(10);
    expect(s.local.sent).toEqual([]);
  });

  it("sends nothing on a channel with no provider", async () => {
    const s = await setup();
    s.api.sends = [await claimed(s.c.env, { template: template(), values: ["Asha"] })];
    await s.sender({ ...s.providers, whatsapp: null }).run(10);
    expect(s.api.markedFailed.map((f) => f.code)).toEqual(["no_provider"]);
  });
});

describe("a message goes at most once", () => {
  it("is not sent again when it could not be recorded as sent", async () => {
    const s = await setup();
    s.api.markSentFails = true;
    s.api.sends = [await claimed(s.c.env, { template: template(), values: ["Asha"] })];
    expect(await s.sender().run(10)).toMatchObject({ sent: 0, unrecorded: 1 });
    expect(s.local.sent).toHaveLength(1);
    expect(s.api.markedFailed).toEqual([]);
    await s.sender().run(10);
    expect(s.local.sent).toHaveLength(1);
  });
  it("backs off longer after each attempt of a retryable failure", async () => {
    const s = await setup();
    for (const attempts of [1, 2, 3]) {
      s.local.failNext("whatsapp", new ProviderError("busy", "provider_busy", true));
      s.api.sends = [await claimed(s.c.env, { template: template(), values: ["Asha"], attempts })];
      await s.sender().run(10);
    }
    expect(s.api.markedFailed.map((f) => f.retryAfterSeconds)).toEqual([60, 120, 240]);
  });
});
