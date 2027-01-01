import { createHmac } from "node:crypto";
import { PostgrestPaymentsApi, type PaymentsApi } from "./api";
import { RazorpayGateway } from "./gateway";
import type { PaymentGateway } from "./types";

// Which gateway this process talks to, from its environment. Online payment is off unless PAYMENT_GATEWAY says otherwise, and it can say only
// "local" (the in-memory stand-in on this machine, dev and test) or "razorpay" (staging and production). There is no merchant account yet.

export class PaymentsConfigError extends Error {}

type Env = Record<string, string | undefined>;
const RAZORPAY = "https://api.razorpay.com";

export type PaymentsRuntime = { mode: "local" | "razorpay"; gateway: PaymentGateway; api: PaymentsApi };

export function paymentsMode(e: Env): "none" | "local" | "razorpay" {
  const raw = (e.PAYMENT_GATEWAY ?? "").trim().toLowerCase();
  if (raw === "" || raw === "none") return "none";
  if (raw === "local") {
    if (e.APP_ENV !== "dev" && e.APP_ENV !== "test") throw new PaymentsConfigError("PAYMENT_GATEWAY=local is for dev and test only");
    return "local";
  }
  if (raw === "razorpay") {
    // Only a server that says it is staging or production: no test and no developer machine can reach the real gateway.
    if (e.APP_ENV !== "staging" && e.APP_ENV !== "production") throw new PaymentsConfigError("PAYMENT_GATEWAY=razorpay is for staging and production only");
    return "razorpay";
  }
  throw new PaymentsConfigError("PAYMENT_GATEWAY must be none, local or razorpay");
}

/** The secrets of the local stand-in, the same for the app and the stand-in because both work them out from one seed. None is written anywhere. */
export function localGatewaySecrets(seed: string): { keyId: string; keySecret: string; webhookSecret: string } {
  const made = (use: string): string => createHmac("sha256", seed).update(`local-payments|${use}`).digest("hex");
  return { keyId: `local_${made("id").slice(0, 14)}`, keySecret: made("return"), webhookSecret: made("hook") };
}

function need(e: Env, name: string, missing: string[]): string {
  const v = e[name]?.trim();
  if (!v) missing.push(name);
  return v ?? "";
}

function localAddress(raw: string): string {
  let url: URL | null = null;
  try {
    url = new URL(raw);
  } catch {
    // Not an address at all.
  }
  if (!url || url.protocol !== "http:" || (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") || url.username || url.password || url.pathname !== "/" || url.search) {
    throw new PaymentsConfigError("PAYMENT_GATEWAY_URL must be an http address on 127.0.0.1 or localhost");
  }
  return url.origin;
}

/** Null while online payment is off. A wrong or incomplete setting is an error naming the setting, never a value. */
export function paymentsRuntime(e: Env, deps: { fetch?: typeof fetch } = {}): PaymentsRuntime | null {
  const mode = paymentsMode(e);
  if (mode === "none") return null;
  const missing: string[] = [];
  const url = need(e, "SUPABASE_URL", missing);
  const serviceKey = need(e, "SUPABASE_SERVICE_ROLE_KEY", missing);
  const withFetch = deps.fetch ? { fetch: deps.fetch } : {};
  let gatewayConfig: { baseUrl: string; keyId: string; keySecret: string; webhookSecret: string };
  if (mode === "local") {
    const address = need(e, "PAYMENT_GATEWAY_URL", missing);
    const seed = need(e, "SESSION_SECRET", missing);
    if (missing.length > 0) throw new PaymentsConfigError(`Missing configuration: ${missing.join(", ")}`);
    gatewayConfig = { baseUrl: localAddress(address), ...localGatewaySecrets(seed) };
  } else {
    gatewayConfig = {
      baseUrl: RAZORPAY,
      keyId: need(e, "RAZORPAY_KEY_ID", missing),
      keySecret: need(e, "RAZORPAY_KEY_SECRET", missing),
      webhookSecret: need(e, "RAZORPAY_WEBHOOK_SECRET", missing),
    };
    if (missing.length > 0) throw new PaymentsConfigError(`Missing configuration: ${missing.join(", ")}`);
  }
  return { mode, gateway: new RazorpayGateway({ ...gatewayConfig, ...withFetch }), api: new PostgrestPaymentsApi({ baseUrl: url, serviceKey, ...withFetch }) };
}

/** Whether a screen may offer online payment. A misconfiguration is off here, never an error on a page. */
export function paymentsConfigured(e: Env): boolean {
  try {
    return paymentsRuntime(e) !== null;
  } catch {
    return false;
  }
}

/** The address the gateway posts the payer back to. Our payment id only chooses the page shown; the signature is what counts. */
export function returnUrl(appUrl: string, paymentId: string, lang?: string): string {
  return `${appUrl.replace(/\/+$/, "")}/api/v1/payments/return?payment=${encodeURIComponent(paymentId)}${lang === "hi" ? "&lang=hi" : ""}`;
}
