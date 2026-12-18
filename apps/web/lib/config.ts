import { clientIp } from "@newage/core/auth";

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

// What the lead screens need to protect a phone number or an email address (blueprint 4.4). The wrapped blind-index key is
// a KMS data key; in dev and test a local root key stands in for KMS, and nowhere else may.
export type CryptoConfig = { appEnv: "dev" | "test" | "staging" | "production"; college: string; blindIndexKeyWrapped: Buffer; localRoot: Buffer | undefined };

export function cryptoConfig(env: Env = process.env): CryptoConfig {
  const r = reader(env);
  const appEnv = r.need("APP_ENV");
  const c = { college: r.need("COLLEGE_SLUG"), wrapped: r.need("BLIND_INDEX_KEY_WRAPPED") };
  r.done();
  if (!["dev", "test", "staging", "production"].includes(appEnv)) throw new ConfigError("APP_ENV must be dev, test, staging or production");
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(c.college)) throw new ConfigError("COLLEGE_SLUG must be lowercase letters, digits and -");
  const root = r.opt("LOCAL_KEY_ROOT");
  if (root && appEnv !== "dev" && appEnv !== "test") throw new ConfigError("LOCAL_KEY_ROOT is for dev and test only");
  return {
    appEnv: appEnv as CryptoConfig["appEnv"],
    college: c.college,
    blindIndexKeyWrapped: Buffer.from(c.wrapped, "base64"),
    localRoot: root ? Buffer.from(root, "base64") : undefined,
  };
}
