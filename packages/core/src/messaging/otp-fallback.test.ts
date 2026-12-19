import { describe, expect, it } from "vitest";
import { LocalProvider } from "./local-provider";
import { ProviderError } from "./provider";
import { WhatsAppOtpFallback } from "./otp-fallback";
import { StubApi, template, testSecret } from "./test-support";

const t = template({ category: "authentication", wa_template_name: "otp_wa", body: "Your code is {{1}}", system_use: "otp_fallback", language: "hi" });

describe("the WhatsApp code fallback", () => {
  it("sends the code as the approved authentication template and says so", async () => {
    const api = new StubApi();
    api.template = t;
    const local = new LocalProvider({ webhookSecret: testSecret() });
    expect(await new WhatsAppOtpFallback({ api, providers: local.providers() }).sendOtp("+919876543210", "482913")).toBe(true);
    expect(local.sent).toEqual([expect.objectContaining({ channel: "whatsapp", to: "+919876543210", templateName: "otp_wa", variables: ["482913"] })]);
  });
  it("does nothing when no template is set, WhatsApp is not configured, or the code is not a code", async () => {
    const api = new StubApi();
    const local = new LocalProvider({ webhookSecret: testSecret() });
    const f = (providers = local.providers()) => new WhatsAppOtpFallback({ api, providers });
    expect(await f().sendOtp("+919876543210", "482913")).toBe(false);
    api.template = t;
    expect(await f({ ...local.providers(), whatsapp: null }).sendOtp("+919876543210", "482913")).toBe(false);
    expect(await f().sendOtp("+919876543210", "not a code")).toBe(false);
    expect(local.sent).toEqual([]);
  });
  it("answers false when the provider refuses", async () => {
    const api = new StubApi();
    api.template = t;
    const local = new LocalProvider({ webhookSecret: testSecret() });
    local.failNext("whatsapp", new ProviderError("no", "wa_rejected", false));
    expect(await new WhatsAppOtpFallback({ api, providers: local.providers() }).sendOtp("+919876543210", "482913")).toBe(false);
  });
});
