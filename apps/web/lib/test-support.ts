import { sealSession } from "@newage/core/auth";
import { LocalKeyProvider, type KeyContext, type KmsApi } from "@newage/core/crypto";
import { localContactRoot } from "./config";

// Shared by the route tests: a complete environment and a fetch that answers by address.
export const ENV: Record<string, string> = {
  SUPABASE_URL: "https://sb.test",
  SUPABASE_ANON_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-key",
  SESSION_SECRET: "session-secret-0123456789-0123456789",
  OTP_HASH_SECRET: "hash-secret-0123456789-0123456789-ab",
  APP_URL: "https://app.test",
  TURNSTILE_SECRET: "ts-secret",
  TURNSTILE_SITE_KEY: "ts-site",
  TURNSTILE_VERIFY_URL: "https://turnstile.test/verify",
  SEND_SMS_HOOK_SECRET: `v1,whsec_${Buffer.from("hook-secret-key-0123456789").toString("base64")}`,
  DLT_SENDER_ID: "NWAGEC",
  DLT_TEMPLATE_ID: "1107000000000000001",
  DLT_TEMPLATE_TEXT: "{#var#} is your New Age code.",
  SMS_GATEWAY_URL: "https://sms.test/send",
  SMS_GATEWAY_KEY: "gw-key",
};

export type Call = { url: string; method: string; headers: Record<string, string>; body: string };
type Answer = { status?: number; json?: unknown; text?: string };

// Answers every call by the first matching address fragment and records it. An address nobody expected fails the test.
export function fakeFetch(routes: Record<string, Answer | ((c: Call) => Answer)>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])),
      body: init?.body instanceof URLSearchParams ? init.body.toString() : String(init?.body ?? ""),
    };
    calls.push(call);
    const key = Object.keys(routes).find((k) => call.url.includes(k));
    if (!key) throw new Error(`Unexpected call to ${call.url}`);
    const a = routes[key];
    const ans = typeof a === "function" ? a(call) : (a as Answer);
    return new Response(ans.text ?? JSON.stringify(ans.json ?? {}), { status: ans.status ?? 200 });
  }) as typeof fetch;
  return { fetch: fn, calls };
}

export const jwt = (claims: object): string => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
export const tokenResponse = (claims: object = { aal: "aal1", exp: 9999999999 }, id = "u1") => ({ access_token: jwt(claims), refresh_token: "r1", expires_in: 3600, user: { id } });

// ---- staff pages: a staff session that came from college SSO, and the contact-crypto settings -----------------------------

const nowS = () => Math.floor(Date.now() / 1000);

/** The cookie of a staff session whose access token says it came from Google or Azure sign-in (or another provider, to test the refusal). */
export function staffCookie(provider = "google", kind: "staff" | "applicant" = "staff", claims: Record<string, unknown> = {}): string {
  const token = jwt({ aal: "aal2", exp: nowS() + 3000, app_metadata: { provider }, ...claims });
  return `na_session=${sealSession({ kind, sub: "u1", accessToken: token, refreshToken: "RT", accessExp: nowS() + 3000, issuedAt: nowS() - 60, lastActive: nowS() - 10 }, ENV.SESSION_SECRET ?? "")}`;
}

/** The local root the app derives in dev and test from the session secret above. */
export const TEST_KEY_ROOT = localContactRoot(ENV.SESSION_SECRET ?? "");

/** APP_ENV, COLLEGE_SLUG and the wrapped blind-index key for the local test key root. */
export async function cryptoEnv(): Promise<Record<string, string>> {
  const wrapped = (await new LocalKeyProvider(TEST_KEY_ROOT).generateDataKey({ college: "stjohns", purpose: "blind-index" })).wrapped.toString("base64");
  return { APP_ENV: "test", COLLEGE_SLUG: "stjohns", BLIND_INDEX_KEY_WRAPPED: wrapped };
}

/** Stands in for KMS in the staging and production tests: it wraps under a root of its own and records the key ids it was asked for. */
export function fakeKms(): { api: KmsApi; keyIds: string[]; wrappedFor: (college: string) => Promise<string> } {
  const inside = new LocalKeyProvider(Buffer.alloc(32, 7));
  const keyIds: string[] = [];
  return {
    keyIds,
    api: {
      async generateDataKey({ keyId, context }) {
        keyIds.push(keyId);
        const k = await inside.generateDataKey(context as KeyContext);
        return { plaintext: k.plaintext, ciphertext: k.wrapped };
      },
      async decrypt({ keyId, ciphertext, context }) {
        keyIds.push(keyId);
        return inside.decryptDataKey(Buffer.from(ciphertext), context as KeyContext);
      },
    },
    wrappedFor: async (college) => (await inside.generateDataKey({ college, purpose: "blind-index" })).wrapped.toString("base64"),
  };
}

/** A refusal as the AWS SDK throws it: the message names the caller and the key, which must reach no log and no error tracker. */
export const kmsRefusal = (): Error =>
  Object.assign(new Error("User: arn:aws:iam::123456789012:user/web is not authorized to perform: kms:Decrypt"), { name: "AccessDeniedException", code: "ECONNRESET" });

// The enquiry needs three more settings than sign-in: which environment this is, and the Data Protection Officer's contact.
export const ENQUIRY_ENV: Record<string, string> = { ...ENV, APP_ENV: "test", DPO_NAME: "Dr Rao", DPO_EMAIL: "dpo@college.test" };
