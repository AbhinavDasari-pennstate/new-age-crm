import { describe, expect, it } from "vitest";
import { admissionsContact, baseConfig, ConfigError, otpConfig, smsHookConfig } from "./config";

const BASE = { SUPABASE_URL: "https://x.supabase.test", SUPABASE_ANON_KEY: "anon", SESSION_SECRET: "s".repeat(32), APP_URL: "https://app.example/" };

describe("admissionsContact", () => {
  it("is the phone and the email the college set, either alone is enough, and nothing when neither is set", () => {
    expect(admissionsContact({ ADMISSIONS_PHONE: " +91 98765 11111 ", ADMISSIONS_EMAIL: "admissions@college.test" })).toEqual({ phone: "+91 98765 11111", email: "admissions@college.test" });
    expect(admissionsContact({ ADMISSIONS_EMAIL: "admissions@college.test" })).toEqual({ phone: undefined, email: "admissions@college.test" });
    expect(admissionsContact({ ADMISSIONS_PHONE: "+91 98765 11111", ADMISSIONS_EMAIL: " " })).toEqual({ phone: "+91 98765 11111", email: undefined });
    expect(admissionsContact({})).toBeNull();
  });
});

describe("config", () => {
  it("reads the base settings and treats https as secure cookies", () => {
    expect(baseConfig(BASE)).toMatchObject({ supabaseUrl: "https://x.supabase.test", appUrl: "https://app.example", secureCookies: true, trustedHops: 1 });
    expect(baseConfig({ ...BASE, APP_URL: "http://127.0.0.1:3100" }).secureCookies).toBe(false);
  });
  it("names what is missing and never prints a value", () => {
    const err = (() => { try { baseConfig({ SESSION_SECRET: "short-but-present-value" }); } catch (e) { return e as Error; } })();
    expect(err).toBeInstanceOf(ConfigError);
    expect(err?.message).toBe("Missing configuration: SUPABASE_URL, SUPABASE_ANON_KEY, APP_URL");
    expect(err?.message).not.toContain("short-but-present-value");
  });
  it("refuses a short session secret", () => {
    expect(() => baseConfig({ ...BASE, SESSION_SECRET: "short" })).toThrow(/at least 32/);
  });
  it("needs the Turnstile and hashing settings for OTP, and the DLT settings for the SMS hook", () => {
    expect(() => otpConfig(BASE)).toThrow(/SUPABASE_SERVICE_ROLE_KEY, OTP_HASH_SECRET, TURNSTILE_SECRET, TURNSTILE_SITE_KEY/);
    expect(() => smsHookConfig(BASE)).toThrow(/SEND_SMS_HOOK_SECRET, DLT_SENDER_ID, DLT_TEMPLATE_ID, DLT_TEMPLATE_TEXT, SMS_GATEWAY_URL, SMS_GATEWAY_KEY/);
    const otp = otpConfig({ ...BASE, SUPABASE_SERVICE_ROLE_KEY: "svc", OTP_HASH_SECRET: "h".repeat(32), TURNSTILE_SECRET: "t", TURNSTILE_SITE_KEY: "k" });
    expect(otp.turnstileUrl).toBeUndefined();
  });
  it("falls back to one trusted hop when the setting is not a number", () => {
    expect(baseConfig({ ...BASE, TRUSTED_PROXY_HOPS: "two" }).trustedHops).toBe(1);
    expect(baseConfig({ ...BASE, TRUSTED_PROXY_HOPS: "0" }).trustedHops).toBe(0);
  });
});
