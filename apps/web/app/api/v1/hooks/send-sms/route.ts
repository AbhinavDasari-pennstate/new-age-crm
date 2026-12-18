import { handleSendSmsHook, HttpSmsGateway, OtpSmsSender } from "@newage/core/auth";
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
  const rawBody = await req.text();
  const result = await handleSendSmsHook({
    rawBody,
    headers: { "webhook-id": req.headers.get("webhook-id") ?? undefined, "webhook-timestamp": req.headers.get("webhook-timestamp") ?? undefined, "webhook-signature": req.headers.get("webhook-signature") ?? undefined },
    secret: handle.cfg.hookSecret,
    nowSeconds: nowSeconds(),
    gate: otpGate(handle.cfg),
    sender: handle.sender,
    hashSecret: handle.cfg.hashSecret,
  }).catch(() => ({ status: 502, body: { error: { http_code: 502, message: "The OTP counters did not answer" } } }));
  return Response.json(result.body, { status: result.status });
}
