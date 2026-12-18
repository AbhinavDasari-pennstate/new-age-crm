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
