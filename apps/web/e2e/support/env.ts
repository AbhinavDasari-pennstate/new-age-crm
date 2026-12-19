// One place for the addresses and secrets the end-to-end run uses. They are test values for a fake backend on
// this machine; nothing here opens a real service.
// Another session on this machine may hold the usual ports; E2E_APP_PORT and E2E_FAKE_PORT move the run.
import path from "node:path";

export const FAKE_PORT = Number(process.env.E2E_FAKE_PORT ?? 3199);
export const APP_PORT = Number(process.env.E2E_APP_PORT ?? 3100);
export const FAKE = `http://127.0.0.1:${FAKE_PORT}`;
export const APP = `http://127.0.0.1:${APP_PORT}`;
export const SESSION_SECRET = "e2e-session-secret-0123456789-abcdefghij";
export const HOOK_SECRET = `v1,whsec_${Buffer.from("e2e-hook-secret-key-0123456789").toString("base64")}`;
export const SERVICE_KEY = "e2e-service-key";
export const ANON_KEY = "e2e-anon-key";
export const TOTP_CODE = "123456";
export const TURNSTILE_OK = "e2e-ok-token";

export const appEnv: Record<string, string> = {
  PORT: String(APP_PORT),
  HOSTNAME: "127.0.0.1",
  APP_URL: APP,
  SUPABASE_URL: FAKE,
  SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  SESSION_SECRET,
  OTP_HASH_SECRET: "e2e-otp-hash-secret-0123456789-abcdefgh",
  TURNSTILE_SECRET: "e2e-turnstile-secret",
  TURNSTILE_SITE_KEY: "e2e-site-key",
  TURNSTILE_VERIFY_URL: `${FAKE}/turnstile/siteverify`,
  TURNSTILE_SCRIPT_URL: `${FAKE}/turnstile/api.js`,
  SEND_SMS_HOOK_SECRET: HOOK_SECRET,
  DLT_SENDER_ID: "NWAGEC",
  DLT_TEMPLATE_ID: "1107000000000000001",
  DLT_TEMPLATE_TEXT: "{#var#} is your New Age sign-in code.",
  SMS_GATEWAY_URL: `${FAKE}/sms/send`,
  SMS_GATEWAY_KEY: "e2e-gateway-key",
  APP_ENV: "test",
  // The college's own analytics server is the fake backend, so a spec can see exactly what the app sends it.
  // The college's own error tracker is the fake backend too: the browser and the server both send their errors there.
  GLITCHTIP_DSN: `http://e2ekey@127.0.0.1:${FAKE_PORT}/__glitchtip/1`,
  RELEASE: "sha-e2e0e2e",
  ANALYTICS_PROVIDER: "posthog",
  ANALYTICS_URL: `${FAKE}/__analytics`,
  ANALYTICS_KEY: "e2e-analytics-key",
  COLLEGE_NAME_HI: "न्यू एज",
  DPO_NAME: "Dr Meera Rao",
  DPO_EMAIL: "dpo@newage.test",
  DPO_PHONE: "+91 98765 00000",
  ADMISSIONS_PHONE: "+91 98765 11111",
  ADMISSIONS_EMAIL: "admissions@newage.test",
  PROSPECTUS_DIR: path.join(__dirname, "prospectus"),
};
