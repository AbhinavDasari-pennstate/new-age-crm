import { handleMessagingWebhook, messagingRuntime, MessagingConfigError, type Channel } from "@newage/core/messaging";
import { readCappedBody } from "../../../../../../lib/read-capped";
import { nowSeconds } from "../../../../../../lib/session-server";

// Inbound messaging webhooks: WhatsApp, SMS and email delivery and reply events. The signature is the credential (no cookie, no origin
// check). The handler verifies it, stores each event once, encrypted, and answers 200; everything else happens later in the worker, so
// the answer is fast and a provider that retries cannot make a second message. While no provider is configured the route answers 503
// and stores nothing.
const MAX_BODY = 256 * 1024;
const CHANNELS: Channel[] = ["whatsapp", "sms", "email"];

export async function POST(req: Request, ctx: { params: Promise<{ channel: string }> }): Promise<Response> {
  const { channel } = await ctx.params;
  if (!CHANNELS.includes(channel as Channel)) return new Response(null, { status: 404 });
  let rt;
  try {
    rt = await messagingRuntime(process.env as Record<string, string | undefined>);
  } catch (e) {
    return Response.json({ error: e instanceof MessagingConfigError ? "messaging is not set up" : "unavailable" }, { status: 503 });
  }
  const codec = rt?.providers.webhooks[channel as Channel];
  if (!rt || !codec) return Response.json({ error: "messaging is not set up" }, { status: 503 });
  const bytes = await readCappedBody(req.body, MAX_BODY);
  if (!bytes) return new Response(null, { status: 413 });
  const headers: Record<string, string | undefined> = {};
  req.headers.forEach((v, k) => {
    headers[k.toLowerCase()] = v;
  });
  const r = await handleMessagingWebhook({
    channel: channel as Channel, codec, rawBody: new TextDecoder().decode(bytes), headers, nowSeconds: nowSeconds(), env: rt.env, bidx: rt.bidx, api: rt.api,
  }).catch(() => ({ status: 503 }));
  return new Response(null, { status: r.status });
}
