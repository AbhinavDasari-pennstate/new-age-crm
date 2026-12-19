import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { signWebhook, verifyWebhook } from "../auth/send-sms-hook";
import { normalisePhone } from "../crypto/contact";
import type { GatewayMessage } from "../auth/ports";
import { ProviderError, type MessagingProviders, type WebhookCodec } from "./provider";
import type { Channel, ParsedEvent } from "./types";

// The messaging provider for development and test: every channel, a do-not-disturb register and webhook signatures that are
// checked the way a real provider's are, with a secret that is configured, never built in. It sends nothing anywhere; it keeps what
// it was asked to send so a test can read it. runtime.ts refuses it in staging and production.
//
//   WhatsApp   X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the raw body>, the Cloud API way; the body is the Cloud API's
//              (entry > changes > value > messages and statuses). A BSP that forwards the same shape needs no new codec.
//   SMS, email Standard Webhooks (webhook-id, webhook-timestamp, webhook-signature), the shape the Supabase hook already uses.

export type Sent = { channel: Channel; to: string; id: string; text?: string; subject?: string; templateName?: string; variables?: string[]; senderId?: string; templateId?: string };

const bytes = (s: string): Buffer => Buffer.from(s, "utf8");
const standardSecret = (secret: string): string => `whsec_${bytes(secret).toString("base64")}`;

export function whatsappSignature(secret: string, rawBody: string): string {
  return `sha256=${createHmac("sha256", bytes(secret)).update(bytes(rawBody)).digest("hex")}`;
}

function verifyWhatsApp(secret: string, rawBody: string, header: string | undefined): boolean {
  if (!secret || !header || !header.startsWith("sha256=")) return false;
  const want = bytes(whatsappSignature(secret, rawBody));
  const got = bytes(header);
  return got.length === want.length && timingSafeEqual(got, want);
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function parseWhatsApp(rawBody: string): ParsedEvent[] {
  const root = obj(JSON.parse(rawBody));
  if (root.object !== "whatsapp_business_account") throw new Error("not a WhatsApp Business webhook");
  const out: ParsedEvent[] = [];
  for (const entry of arr(root.entry)) {
    for (const change of arr(obj(entry).changes)) {
      const value = obj(obj(change).value);
      for (const m of arr(value.messages)) {
        const msg = obj(m);
        const from = normalisePhone(`+${str(msg.from)}`);
        if (!str(msg.id)) throw new Error("a message has no id");
        // Only text is kept. Any other kind (image, audio, a location) is recorded as a line that says what came, never fetched.
        const type = str(msg.type);
        const text = type === "text" ? str(obj(msg.text).body) : `[${type || "message"}]`;
        const at = Number(str(msg.timestamp));
        out.push({ kind: "message", channel: "whatsapp", eventId: str(msg.id), messageId: str(msg.id), from: from ?? `+${str(msg.from)}`, text, occurredAt: new Date((Number.isFinite(at) && at > 0 ? at : 0) * 1000).toISOString() });
      }
      for (const s of arr(value.statuses)) {
        const st = obj(s);
        const status = str(st.status);
        if (!str(st.id) || !["sent", "delivered", "read", "failed"].includes(status)) continue;
        const err = obj(arr(st.errors)[0]);
        const code = str(err.code) || (typeof err.code === "number" ? String(err.code) : "");
        out.push({ kind: "status", channel: "whatsapp", eventId: `${str(st.id)}:${status}`, messageId: str(st.id), status: status as "sent" | "delivered" | "read" | "failed", ...(status === "failed" ? { failureCode: code ? `wa_${code}` : "failed" } : {}) });
      }
    }
  }
  return out;
}

// SMS and email: one flat event per request, { type: "message" | "status", ... }.
function parseFlat(channel: "sms" | "email") {
  return (rawBody: string): ParsedEvent[] => {
    const e = obj(JSON.parse(rawBody));
    const id = str(e.id);
    if (!id) throw new Error("an event has no id");
    if (e.type === "message" && channel === "sms") {
      const from = normalisePhone(str(e.from));
      return [{ kind: "message", channel: "sms", eventId: id, messageId: id, from: from ?? str(e.from), text: str(e.text), occurredAt: str(e.at) || new Date(0).toISOString() }];
    }
    if (e.type === "status") {
      const status = str(e.status);
      if (!["sent", "delivered", "read", "failed"].includes(status)) throw new Error("unknown status");
      const messageId = str(e.message_id);
      if (!messageId) throw new Error("a status names no message");
      return [{ kind: "status", channel, eventId: id, messageId, status: status as "sent" | "delivered" | "read" | "failed", ...(status === "failed" ? { failureCode: str(e.error) || "failed" } : {}) }];
    }
    throw new Error("not an event this provider sends");
  };
}

export class LocalProvider {
  readonly sent: Sent[] = [];
  /** Numbers on the do-not-disturb register. */
  readonly dnd = new Set<string>();
  /** When true the register cannot be reached. */
  dndDown = false;
  private n = 0;
  // Ids are unique for good, as a real provider's are: the database keeps one timeline line per (channel, provider id), and a second instance that counted from 1
  // again would have its first message refused as a duplicate of the last run's.
  private readonly run = randomBytes(4).toString("hex");
  private fail: Partial<Record<Channel, ProviderError[]>> = {};

  constructor(private readonly cfg: { webhookSecret: string; registeredSms?: Record<string, string> }) {
    if (cfg.webhookSecret.length < 32) throw new Error("the webhook secret must be at least 32 characters");
  }

  /** The next send on this channel fails with this error. */
  failNext(channel: Channel, e: ProviderError): void {
    (this.fail[channel] ??= []).push(e);
  }

  private next(channel: Channel): string {
    const queued = this.fail[channel]?.shift();
    if (queued) throw queued;
    this.n += 1;
    return `local-${channel}-${this.run}-${this.n}`;
  }

  // ---- signing, for tests and the demo: what a provider would put on a request ----
  signWhatsApp(rawBody: string): Record<string, string> {
    return { "x-hub-signature-256": whatsappSignature(this.cfg.webhookSecret, rawBody) };
  }
  signStandard(rawBody: string, nowSeconds: number, id = `msg_${nowSeconds}_${rawBody.length}`): Record<string, string> {
    return { "webhook-id": id, "webhook-timestamp": String(nowSeconds), "webhook-signature": signWebhook(standardSecret(this.cfg.webhookSecret), id, nowSeconds, rawBody) };
  }

  private codec(channel: Channel): WebhookCodec {
    const secret = this.cfg.webhookSecret;
    if (channel === "whatsapp") return { verify: (r) => verifyWhatsApp(secret, r.rawBody, r.headers["x-hub-signature-256"]), parse: parseWhatsApp };
    return {
      verify: (r) => verifyWebhook({ secret: standardSecret(secret), rawBody: r.rawBody, headers: r.headers, nowSeconds: r.nowSeconds }),
      parse: parseFlat(channel),
    };
  }

  providers(): MessagingProviders {
    return {
      name: "local",
      sms: {
        send: async (m: GatewayMessage) => {
          if (!m.templateId || !/^[A-Za-z0-9]{3,11}$/.test(m.senderId) || !m.text) throw new ProviderError("the operator refused the message", "dlt_rejected", false);
          const registered = this.cfg.registeredSms?.[m.templateId];
          if (this.cfg.registeredSms && registered === undefined) throw new ProviderError("template not registered", "dlt_rejected", false);
          const id = this.next("sms");
          this.sent.push({ channel: "sms", to: m.to, id, text: m.text, senderId: m.senderId, templateId: m.templateId });
          return { id };
        },
      },
      whatsapp: {
        sendTemplate: async (m) => {
          const id = this.next("whatsapp");
          this.sent.push({ channel: "whatsapp", to: m.to, id, templateName: m.templateName, variables: m.variables });
          return { id };
        },
        sendText: async (m) => {
          const id = this.next("whatsapp");
          this.sent.push({ channel: "whatsapp", to: m.to, id, text: m.text });
          return { id };
        },
      },
      email: {
        send: async (m) => {
          const id = this.next("email");
          this.sent.push({ channel: "email", to: m.to, id, subject: m.subject, text: m.text });
          return { id };
        },
      },
      dnd: {
        isOnDnd: async (e164) => {
          if (this.dndDown) throw new ProviderError("the DND register did not answer", "dnd_unavailable", true);
          return this.dnd.has(e164);
        },
      },
      webhooks: { whatsapp: this.codec("whatsapp"), sms: this.codec("sms"), email: this.codec("email") },
    };
  }
}

/** A Cloud API style body for one inbound text, for tests and the demo. */
export function whatsappMessageBody(m: { from: string; id: string; text: string; at: number }): string {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "waba-local", changes: [{ field: "messages", value: { messaging_product: "whatsapp", messages: [{ from: m.from.replace(/^\+/, ""), id: m.id, timestamp: String(m.at), type: "text", text: { body: m.text } }] } }] }],
  });
}

/** A Cloud API style body for one delivery report. */
export function whatsappStatusBody(s: { id: string; status: "sent" | "delivered" | "read" | "failed"; at: number; error?: string }): string {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "waba-local", changes: [{ field: "messages", value: { messaging_product: "whatsapp", statuses: [{ id: s.id, status: s.status, timestamp: String(s.at), ...(s.error ? { errors: [{ code: s.error }] } : {}) }] } }] }],
  });
}
