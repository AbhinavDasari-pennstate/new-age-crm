// One place for the addresses and secrets the end-to-end run uses. They are test values for a fake backend on
// this machine; nothing here opens a real service.
import { createCipheriv, createHmac, generateKeyPairSync, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";

// Another session on this machine may hold the usual ports; E2E_APP_PORT and E2E_FAKE_PORT move the run.
import path from "node:path";

export const FAKE_PORT = Number(process.env.E2E_FAKE_PORT ?? 3199);
export const APP_PORT = Number(process.env.E2E_APP_PORT ?? 3100);
// A second copy of the app with no messaging provider configured, as a real deployment is until a provider is chosen: one spec uses it.
export const OFF_PORT = Number(process.env.E2E_OFF_PORT ?? 3101);
export const OFF_APP = `http://127.0.0.1:${OFF_PORT}`;
export const FAKE = `http://127.0.0.1:${FAKE_PORT}`;
// The payment gateway stand-in (e2e/support/gateway-server.ts). Its port follows the app's, so lanes and sessions that move the app move it too.
export const GATEWAY_PORT = Number(process.env.E2E_GATEWAY_PORT ?? APP_PORT + 10_000);
export const GATEWAY = `http://localhost:${GATEWAY_PORT}`;
export const APP = `http://127.0.0.1:${APP_PORT}`;
export const SESSION_SECRET = "e2e-session-secret-0123456789-abcdefghij";
export const HOOK_SECRET = `v1,whsec_${Buffer.from("e2e-hook-secret-key-0123456789").toString("base64")}`;
export const SERVICE_KEY = "e2e-service-key";
export const ANON_KEY = "e2e-anon-key";
export const TOTP_CODE = "123456";
export const TURNSTILE_OK = "e2e-ok-token";

export const COLLEGE_SLUG = "e2e-college";

// The messaging webhook secret: worked out from the session secret, so the app and the specs agree without a value written down.
export const MESSAGING_WEBHOOK_SECRET = createHmac("sha256", SESSION_SECRET).update("e2e-messaging-webhook").digest("hex");

// The blind-index key, wrapped under the local root the way LocalKeyProvider wraps a data key (a key per college from the
// root, AES-256-GCM, the college and purpose as associated data). The root is the one the app derives from the session
// secret in dev and test (localContactRoot in lib/config.ts). Made fresh when the run starts, so no wrapped key is stored
// in the repository; env.test.ts opens the result with the real provider and the app's own derivation.
function wrappedBlindIndexKey(): string {
  const root = createHmac("sha256", SESSION_SECRET).update("local-contact-root").digest();
  const wrapKey = createHmac("sha256", root).update(`wrap|${COLLEGE_SLUG}`).digest();
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", wrapKey, nonce);
  c.setAAD(Buffer.from(`college=${COLLEGE_SLUG};purpose=blind-index`));
  const body = Buffer.concat([c.update(randomBytes(32)), c.final()]);
  return Buffer.concat([nonce, body, c.getAuthTag()]).toString("base64");
}

// The public half of a Web Push (VAPID) key pair, made when the run starts so no key is ever committed (a secret scanner reads every ref).
// A real P-256 point: 0x04, x, y, in base64url (87 characters). The private half is not needed here; the run never sends a push.
function vapidPublicKey(): string {
  const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" });
  return Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x ?? "", "base64url"), Buffer.from(jwk.y ?? "", "base64url")]).toString("base64url");
}

// Where the import file store keeps a sheet between the upload and the end of the import. One folder per app port, so a spec can see
// that it is empty after an import.
export const IMPORT_STORE_DIR = path.join(tmpdir(), "newage-e2e-imports", String(APP_PORT));

// The folder the app keeps uploaded documents in, one per app port; a spec runs the real scan pass over the same folder.
export const DOCUMENT_STORE_DIR = path.join(tmpdir(), "newage-e2e-documents", String(APP_PORT));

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
  // Contact data is encrypted for the college. Test values only: the blind-index key wrapped for college "e2e-college" under
  // the local root the app derives from SESSION_SECRET (dev and test builds only).
  COLLEGE_SLUG,
  BLIND_INDEX_KEY_WRAPPED: wrappedBlindIndexKey(),
  APP_ENV: "test",
  // Messaging runs on the local provider only: nothing leaves this machine, and no real provider is configured anywhere.
  MESSAGING_PROVIDER: "local",
  MESSAGING_WEBHOOK_SECRET,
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
  // The stand-in for DigiLocker the fake backend hosts. NOT the real service.
  DIGILOCKER_BASE_URL: `${FAKE}/digilocker`,
  DIGILOCKER_CLIENT_ID: "e2e-digilocker-client",
  PROSPECTUS_DIR: path.join(__dirname, "prospectus"),
  VAPID_PUBLIC_KEY: vapidPublicKey(),
  IMPORT_STORE_DIR,
  DOCUMENT_STORE_DIR,
  // Online payment through the stand-in, never the real gateway.
  PAYMENT_GATEWAY: "local",
  PAYMENT_GATEWAY_URL: GATEWAY,
};

// The same app, on its own port, with sending and online payment switched off.
export const offEnv: Record<string, string> = { ...appEnv, PORT: String(OFF_PORT), APP_URL: OFF_APP, MESSAGING_PROVIDER: "", PAYMENT_GATEWAY: "" };
