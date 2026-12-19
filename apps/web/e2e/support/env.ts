// One place for the addresses and secrets the end-to-end run uses. They are test values for a fake backend on
// this machine; nothing here opens a real service.
import { createCipheriv, createHmac, randomBytes } from "node:crypto";

// Another session on this machine may hold the usual ports; E2E_APP_PORT and E2E_FAKE_PORT move the run.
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

const LOCAL_KEY_ROOT = "CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk=";
const COLLEGE_SLUG = "e2e-college";

// The blind-index key, wrapped under the local root the way LocalKeyProvider wraps a data key (a key per college from the
// root, AES-256-GCM, the college and purpose as associated data). Made fresh when the run starts, so no wrapped key is
// stored in the repository; env.test.ts opens the result with the real provider.
function wrappedBlindIndexKey(): string {
  const wrapKey = createHmac("sha256", Buffer.from(LOCAL_KEY_ROOT, "base64")).update(`wrap|${COLLEGE_SLUG}`).digest();
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", wrapKey, nonce);
  c.setAAD(Buffer.from(`college=${COLLEGE_SLUG};purpose=blind-index`));
  const body = Buffer.concat([c.update(randomBytes(32)), c.final()]);
  return Buffer.concat([nonce, body, c.getAuthTag()]).toString("base64");
}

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
  // Contact data is encrypted for the college. Test values only: a local key root (dev and test builds only) and the
  // blind-index key wrapped under it for college "e2e-college".
  APP_ENV: "test",
  COLLEGE_SLUG,
  LOCAL_KEY_ROOT,
  BLIND_INDEX_KEY_WRAPPED: wrappedBlindIndexKey(),
};
