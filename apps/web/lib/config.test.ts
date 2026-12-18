import { describe, expect, it } from "vitest";
import { baseConfig, ConfigError, cryptoConfig, otpConfig, smsHookConfig } from "./config";

const BASE = { SUPABASE_URL: "https://x.supabase.test", SUPABASE_ANON_KEY: "anon", SESSION_SECRET: "s".repeat(32), APP_URL: "https://app.example/" };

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
  it("reads the contact encryption settings, and keeps the local root key out of staging and production", () => {
    const C = { APP_ENV: "dev", COLLEGE_SLUG: "stjohns", BLIND_INDEX_KEY_WRAPPED: Buffer.alloc(60, 1).toString("base64"), LOCAL_KEY_ROOT: Buffer.alloc(32, 2).toString("base64") };
    expect(cryptoConfig(C)).toMatchObject({ appEnv: "dev", college: "stjohns" });
    expect(cryptoConfig(C).blindIndexKeyWrapped).toHaveLength(60);
    expect(() => cryptoConfig({})).toThrow(/APP_ENV, COLLEGE_SLUG, BLIND_INDEX_KEY_WRAPPED/);
    expect(() => cryptoConfig({ ...C, APP_ENV: "production" })).toThrow(/dev and test only/);
    expect(() => cryptoConfig({ ...C, APP_ENV: "qa" })).toThrow(/APP_ENV must be/);
    expect(() => cryptoConfig({ ...C, COLLEGE_SLUG: "St Johns" })).toThrow(/COLLEGE_SLUG/);
    expect(cryptoConfig({ ...C, APP_ENV: "staging", LOCAL_KEY_ROOT: "" }).localRoot).toBeUndefined();
  });
});
