import { handleSendSmsHook, HttpSmsGateway, OtpSmsSender } from "@newage/core/auth";
import { messagingRuntime, WhatsAppOtpFallback } from "@newage/core/messaging";
import { smsHookConfig } from "../../../../../lib/config";
import { otpGate } from "../../../../../lib/services";
import { nowSeconds } from "../../../../../lib/session-server";

// Supabase Auth's Send SMS hook. Signed by Supabase Auth, so no cookie and no origin check; the signature is the credential.
export async function POST(req: Request): Promise<Response> {
  let handle;
  try {
    const cfg = smsHookConfig();
    const sender = new OtpSmsSender({ gateway: new HttpSmsGateway({ url: cfg.gatewayUrl, apiKey: cfg.gatewayKey }), senderId: cfg.senderId, templateId: cfg.templateId, templateText: cfg.templateText });
    handle = { cfg, sender };
  } catch {
    return Response.json({ error: { http_code: 503, message: "SMS sending is not set up" } }, { status: 503 });
  }
  // R1-M10: with a messaging provider configured, a code the SMS operator did not take goes out on WhatsApp instead. Without one, nothing changes.
  const fallback = await messagingRuntime(process.env as Record<string, string | undefined>)
    .then((rt) => (rt?.providers.whatsapp ? new WhatsAppOtpFallback({ api: rt.api, providers: rt.providers }) : undefined))
    .catch(() => undefined);
  const rawBody = await req.text();
  const result = await handleSendSmsHook({
    rawBody,
    headers: { "webhook-id": req.headers.get("webhook-id") ?? undefined, "webhook-timestamp": req.headers.get("webhook-timestamp") ?? undefined, "webhook-signature": req.headers.get("webhook-signature") ?? undefined },
    secret: handle.cfg.hookSecret,
    nowSeconds: nowSeconds(),
    gate: otpGate(handle.cfg),
    sender: handle.sender,
    hashSecret: handle.cfg.hashSecret,
    ...(fallback ? { fallback } : {}),
  }).catch(() => ({ status: 502, body: { error: { http_code: 502, message: "The OTP counters did not answer" } } }));
  return Response.json(result.body, { status: result.status });
}
