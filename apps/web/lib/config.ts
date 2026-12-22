import { clientIp } from "@newage/core/auth";
import type { AppEnv } from "@newage/core/crypto";
import { createHmac } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Server configuration, read when a request needs it. A missing name is reported by name, never by value, and
// the pages then say sign-in is not set up. No default stands in for a secret.
export class ConfigError extends Error {}

type Env = Record<string, string | undefined>;

function reader(env: Env) {
  const missing: string[] = [];
  return {
    need(name: string): string {
      const v = env[name]?.trim();
      if (!v) missing.push(name);
      return v ?? "";
    },
    opt: (name: string): string => env[name]?.trim() ?? "",
    done(): void {
      if (missing.length > 0) throw new ConfigError(`Missing configuration: ${missing.join(", ")}`);
    },
  };
}

function strong(name: string, value: string): void {
  if (value.length < 32) throw new ConfigError(`${name} must be at least 32 characters`);
}

export type BaseConfig = { supabaseUrl: string; anonKey: string; sessionSecret: string; appUrl: string; secureCookies: boolean; trustedHops: number };

export function baseConfig(env: Env = process.env): BaseConfig {
  const r = reader(env);
  const c = { supabaseUrl: r.need("SUPABASE_URL"), anonKey: r.need("SUPABASE_ANON_KEY"), sessionSecret: r.need("SESSION_SECRET"), appUrl: r.need("APP_URL").replace(/\/$/, "") };
  r.done();
  strong("SESSION_SECRET", c.sessionSecret);
  const hops = Number(r.opt("TRUSTED_PROXY_HOPS") || "1");
  return { ...c, secureCookies: c.appUrl.startsWith("https://"), trustedHops: Number.isInteger(hops) && hops >= 0 ? hops : 1 };
}

export type OtpConfig = BaseConfig & { serviceKey: string; hashSecret: string; turnstileSecret: string; turnstileSiteKey: string; turnstileUrl: string | undefined };

export function otpConfig(env: Env = process.env): OtpConfig {
  const base = baseConfig(env);
  const r = reader(env);
  const c = { serviceKey: r.need("SUPABASE_SERVICE_ROLE_KEY"), hashSecret: r.need("OTP_HASH_SECRET"), turnstileSecret: r.need("TURNSTILE_SECRET"), turnstileSiteKey: r.need("TURNSTILE_SITE_KEY") };
  r.done();
  strong("OTP_HASH_SECRET", c.hashSecret);
  return { ...base, ...c, turnstileUrl: r.opt("TURNSTILE_VERIFY_URL") || undefined };
}

export type SmsHookConfig = BaseConfig & { serviceKey: string; hashSecret: string; hookSecret: string; senderId: string; templateId: string; templateText: string; gatewayUrl: string; gatewayKey: string };

export function smsHookConfig(env: Env = process.env): SmsHookConfig {
  const base = baseConfig(env);
  const r = reader(env);
  const c = {
    serviceKey: r.need("SUPABASE_SERVICE_ROLE_KEY"), hashSecret: r.need("OTP_HASH_SECRET"), hookSecret: r.need("SEND_SMS_HOOK_SECRET"),
    senderId: r.need("DLT_SENDER_ID"), templateId: r.need("DLT_TEMPLATE_ID"), templateText: r.need("DLT_TEMPLATE_TEXT"),
    gatewayUrl: r.need("SMS_GATEWAY_URL"), gatewayKey: r.need("SMS_GATEWAY_KEY"),
  };
  r.done();
  return { ...base, ...c };
}

export const requestIp = (headers: Headers, hops: number): string | null => clientIp(headers.get("x-forwarded-for"), hops);

// In dev and test a root key derived from the session secret stands in for KMS (blueprint 2.4). The enquiry and the lead
// screens both use it, so a phone number gives the same blind index on either side.
export const localContactRoot = (sessionSecret: string): Buffer => createHmac("sha256", sessionSecret).update("local-contact-root").digest();

// What the lead screens need to protect a phone number or an email address (blueprint 4.4). The wrapped blind-index key is
// a KMS data key; in dev and test the local root above stands in for KMS, and nowhere else may.
export type CryptoConfig = { appEnv: "dev" | "test" | "staging" | "production"; college: string; blindIndexKeyWrapped: Buffer; localRoot: Buffer | undefined };

export function cryptoConfig(env: Env = process.env): CryptoConfig {
  const r = reader(env);
  const appEnv = r.need("APP_ENV");
  const c = { college: r.need("COLLEGE_SLUG"), wrapped: r.need("BLIND_INDEX_KEY_WRAPPED") };
  const secret = r.opt("SESSION_SECRET");
  r.done();
  if (!["dev", "test", "staging", "production"].includes(appEnv)) throw new ConfigError("APP_ENV must be dev, test, staging or production");
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(c.college)) throw new ConfigError("COLLEGE_SLUG must be lowercase letters, digits and -");
  return {
    appEnv: appEnv as CryptoConfig["appEnv"],
    college: c.college,
    blindIndexKeyWrapped: Buffer.from(c.wrapped, "base64"),
    localRoot: (appEnv === "dev" || appEnv === "test") && secret ? localContactRoot(secret) : undefined,
  };
}

// The college's Data Protection Officer, shown in the footer of every public page and on the privacy page. A notice that
// names no one to ask is not a notice, so the enquiry refuses to run without it (enquiryConfig). A phone or an email is enough.
export type Dpo = { name: string; email: string | undefined; phone: string | undefined };

export function dpoContact(env: Env = process.env): Dpo | null {
  const name = env.DPO_NAME?.trim();
  const email = env.DPO_EMAIL?.trim();
  const phone = env.DPO_PHONE?.trim();
  if (!name || (!email && !phone)) return null;
  return { name, email: email || undefined, phone: phone || undefined };
}

// Where a parent is sent while parent-led enquiries are closed: the admissions office, by phone or email. Either is enough;
// with neither set the page says to ask the office and gives no number. Unlike the DPO this is never required.
export type Admissions = { phone: string | undefined; email: string | undefined };

export function admissionsContact(env: Env = process.env): Admissions | null {
  const phone = env.ADMISSIONS_PHONE?.trim();
  const email = env.ADMISSIONS_EMAIL?.trim();
  return phone || email ? { phone: phone || undefined, email: email || undefined } : null;
}

// Web Push for staff (R1-M9). Only the public half of the VAPID key pair is the app's: it goes to the browser so a device can subscribe.
// The private half belongs to the worker that sends. A missing or malformed key turns the reminders control off; nothing else changes.
export function vapidPublicKey(env: Env = process.env): string | null {
  const k = env.VAPID_PUBLIC_KEY?.trim();
  // An uncompressed P-256 point is 65 bytes: 87 characters of base64url.
  return k && /^[A-Za-z0-9_-]{87}$/.test(k) ? k : null;
}

// Where an uploaded import sheet waits between the upload and the end of the import (blueprint 7.10). A folder in dev and test; the
// documents bucket in staging and production, never a folder next to the data. A server that does not say it is one of the four has
// no store.
export type ImportStoreConfig = { dir: string } | { s3: true };

export function importStoreConfig(env: Env = process.env): ImportStoreConfig {
  const appEnv = env.APP_ENV?.trim();
  if (appEnv === "staging" || appEnv === "production") return { s3: true };
  if (appEnv !== "dev" && appEnv !== "test") throw new ConfigError("APP_ENV must be dev, test, staging or production; imports are off");
  return { dir: env.IMPORT_STORE_DIR?.trim() || join(tmpdir(), "newage-imports") };
}

export type EnquiryConfig = OtpConfig & { appEnv: AppEnv; collegeSlug: string; blindIndexWrapped: string | undefined; dpo: Dpo };

const APP_ENVS: readonly string[] = ["dev", "test", "staging", "production"];

// What the adult enquiry needs on top of sign-in. APP_ENV has no default: a server that forgot to say which environment it
// is must not fall back to the one that allows a local key (blueprint 2.4).
export function enquiryConfig(env: Env = process.env): EnquiryConfig {
  const base = otpConfig(env);
  const r = reader(env);
  const appEnv = r.need("APP_ENV");
  r.done();
  if (!APP_ENVS.includes(appEnv)) throw new ConfigError("APP_ENV must be dev, test, staging or production");
  const local = appEnv === "dev" || appEnv === "test";
  const slug = r.opt("COLLEGE_SLUG") || (local ? "dev" : "");
  const wrapped = r.opt("BLIND_INDEX_KEY_WRAPPED") || undefined;
  if (!local && (!slug || !wrapped)) throw new ConfigError("Missing configuration: COLLEGE_SLUG, BLIND_INDEX_KEY_WRAPPED");
  const dpo = dpoContact(env);
  if (!dpo) throw new ConfigError("Missing configuration: DPO_NAME and DPO_EMAIL or DPO_PHONE");
  return { ...base, appEnv: appEnv as AppEnv, collegeSlug: slug, blindIndexWrapped: wrapped, dpo };
}
