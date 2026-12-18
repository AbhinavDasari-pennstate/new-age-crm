import { createHmac, timingSafeEqual } from "node:crypto";
import { hashIdentifier, normalisePhone } from "./otp-policy";
import type { OtpGate } from "./ports";
import type { OtpSmsSender } from "./sms-adapter";

// Supabase Auth's Send SMS hook is an HTTP POST signed with Standard Webhooks: HMAC-SHA256 over
// "<webhook-id>.<webhook-timestamp>.<raw body>", key = the base64 part of the "v1,whsec_<base64>" secret.
const keyOf = (secret: string): Buffer | null => {
  const b64 = secret.replace(/^v1,whsec_/, "").replace(/^whsec_/, "");
  return b64 ? Buffer.from(b64, "base64") : null;
};

export function signWebhook(secret: string, id: string, timestamp: number, rawBody: string): string {
  const key = keyOf(secret);
  if (!key) throw new Error("No webhook secret");
  return `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest("base64")}`;
}

const TOLERANCE_SECONDS = 300;

export function verifyWebhook(input: { secret: string; rawBody: string; headers: Record<string, string | undefined>; nowSeconds: number }): boolean {
  const id = input.headers["webhook-id"];
  const ts = input.headers["webhook-timestamp"];
  const sig = input.headers["webhook-signature"];
  if (!input.secret || !id || !ts || !sig || !/^\d+$/.test(ts)) return false;
  if (Math.abs(input.nowSeconds - Number(ts)) > TOLERANCE_SECONDS) return false;
  const expected = Buffer.from(signWebhook(input.secret, id, Number(ts), input.rawBody));
  return sig.split(" ").some((candidate) => {
    const got = Buffer.from(candidate);
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

export type HookResponse = { status: number; body: Record<string, unknown> };
const refuse = (status: number, message: string): HookResponse => ({ status, body: { error: { http_code: status, message } } });

// Sends the code Supabase Auth generated, and only for a request the OTP gate let through. A request that
// reached Supabase Auth without passing the app (a script posting to /auth/v1/otp) has no ticket and sends nothing.
export async function handleSendSmsHook(input: {
  rawBody: string;
  headers: Record<string, string | undefined>;
  secret: string;
  nowSeconds: number;
  gate: OtpGate;
  sender: OtpSmsSender;
  hashSecret: string;
}): Promise<HookResponse> {
  if (!verifyWebhook({ secret: input.secret, rawBody: input.rawBody, headers: input.headers, nowSeconds: input.nowSeconds })) return refuse(401, "Not signed by Supabase Auth");
  let parsed: { user?: { phone?: unknown }; sms?: { otp?: unknown } };
  try {
    parsed = JSON.parse(input.rawBody) as typeof parsed;
  } catch {
    return refuse(400, "Body is not JSON");
  }
  const rawPhone = parsed.user?.phone;
  const code = parsed.sms?.otp;
  const phone = typeof rawPhone === "string" ? normalisePhone(rawPhone) : null;
  if (!phone || typeof code !== "string" || !/^\d{4,8}$/.test(code)) return refuse(400, "Needs an Indian mobile number and a numeric code");

  if (!(await input.gate.consume("sms", hashIdentifier(input.hashSecret, phone)))) return refuse(429, "No OTP request is waiting for this number");
  try {
    await input.sender.sendOtp(phone, code);
  } catch {
    return refuse(502, "The SMS gateway did not accept the message");
  }
  return { status: 200, body: {} };
}
