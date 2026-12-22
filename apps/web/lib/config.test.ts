import { describe, expect, it } from "vitest";
import { admissionsContact, baseConfig, ConfigError, cryptoConfig, importStoreConfig, localContactRoot, otpConfig, smsHookConfig, vapidPublicKey } from "./config";

const BASE = { SUPABASE_URL: "https://x.supabase.test", SUPABASE_ANON_KEY: "anon", SESSION_SECRET: "s".repeat(32), APP_URL: "https://app.example/" };

describe("admissionsContact", () => {
  it("is the phone and the email the college set, either alone is enough, and nothing when neither is set", () => {
    expect(admissionsContact({ ADMISSIONS_PHONE: " +91 98765 11111 ", ADMISSIONS_EMAIL: "admissions@college.test" })).toEqual({ phone: "+91 98765 11111", email: "admissions@college.test" });
    expect(admissionsContact({ ADMISSIONS_EMAIL: "admissions@college.test" })).toEqual({ phone: undefined, email: "admissions@college.test" });
    expect(admissionsContact({ ADMISSIONS_PHONE: "+91 98765 11111", ADMISSIONS_EMAIL: " " })).toEqual({ phone: "+91 98765 11111", email: undefined });
    expect(admissionsContact({})).toBeNull();
  });
});

describe("vapidPublicKey", () => {
  it("is the public key of the college when it is a P-256 point in base64url, and nothing otherwise (the control then stays off)", () => {
    const key = "B".repeat(87);
    expect(vapidPublicKey({ VAPID_PUBLIC_KEY: ` ${key} ` })).toBe(key);
    expect(vapidPublicKey({})).toBeNull();
    expect(vapidPublicKey({ VAPID_PUBLIC_KEY: "short" })).toBeNull();
    expect(vapidPublicKey({ VAPID_PUBLIC_KEY: `${key.slice(1)}+` })).toBeNull();
  });
});

describe("importStoreConfig", () => {
  it("is a folder in dev and test, the one named or a default, S3 in staging and production, and nothing anywhere else", () => {
    expect(importStoreConfig({ APP_ENV: "test", IMPORT_STORE_DIR: " /tmp/imports " })).toEqual({ dir: "/tmp/imports" });
    expect(importStoreConfig({ APP_ENV: "dev" })).toEqual({ dir: expect.stringMatching(/newage-imports$/) });
    // Staging and production are S3 whatever IMPORT_STORE_DIR says; anything else has no store.
    expect(importStoreConfig({ APP_ENV: "staging", IMPORT_STORE_DIR: "/tmp/x" })).toEqual({ s3: true });
    expect(importStoreConfig({ APP_ENV: "production" })).toEqual({ s3: true });
    expect(() => importStoreConfig({ APP_ENV: "preview", IMPORT_STORE_DIR: "/tmp/x" })).toThrow(ConfigError);
    expect(() => importStoreConfig({})).toThrow(/APP_ENV/);
    expect(() => importStoreConfig({})).toThrow(ConfigError);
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
  it("reads the contact encryption settings, and keeps the local root key out of staging and production", () => {
    const C = { APP_ENV: "dev", COLLEGE_SLUG: "stjohns", BLIND_INDEX_KEY_WRAPPED: Buffer.alloc(60, 1).toString("base64"), SESSION_SECRET: "s".repeat(32) };
    expect(cryptoConfig(C)).toMatchObject({ appEnv: "dev", college: "stjohns" });
    // the same root the enquiry derives, so a phone number gives the same blind index on both sides
    expect(cryptoConfig(C).localRoot).toEqual(localContactRoot("s".repeat(32)));
    expect(cryptoConfig(C).blindIndexKeyWrapped).toHaveLength(60);
    expect(() => cryptoConfig({})).toThrow(/APP_ENV, COLLEGE_SLUG, BLIND_INDEX_KEY_WRAPPED/);
    expect(() => cryptoConfig({ ...C, APP_ENV: "qa" })).toThrow(/APP_ENV must be/);
    expect(() => cryptoConfig({ ...C, COLLEGE_SLUG: "St Johns" })).toThrow(/COLLEGE_SLUG/);
    expect(cryptoConfig({ ...C, APP_ENV: "staging" }).localRoot).toBeUndefined();
    expect(cryptoConfig({ ...C, APP_ENV: "production" }).localRoot).toBeUndefined();
    expect(cryptoConfig({ ...C, SESSION_SECRET: undefined }).localRoot).toBeUndefined();
  });
});
