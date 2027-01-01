import { rpc } from "../auth/api-client";
import type { Channel, ClaimedSend, RawEvent, TemplateView } from "./types";

// What the webhook handler and the worker ask of the database (the api.svc_* functions of 20261219600300_messaging_service.sql).
// Bytes go in as \x hex, and come back in jsonb as hex without a prefix.

export type StoreInput = { id: string; provider: Channel; event_id: string; kind: "message" | "status"; phone_bidx: string | null; payload_enc: string };
export type ApplyMessage = {
  eventId: string; conversationId: string; channel: "whatsapp" | "sms"; messageId: string; phoneBidx: string; phoneMasked: string;
  phoneEnc: Buffer; bodyEnc: Buffer; occurredAt: string;
  /** The message is the word STOP: the database withdraws the marketing of this number. */
  optOut: boolean;
};
export type ApplyResult =
  | { status: "applied"; conversation_id: string; interaction_id: string; unknown: boolean; reply_queued: boolean }
  | { status: "duplicate" | "unknown_event" | "bad_channel" }
  | { status: "wrong_conversation"; conversation_id: string };

export interface MessagingApi {
  storeEvents(events: StoreInput[], now?: Date): Promise<{ stored: number; duplicates: number }>;
  claimInbound(limit: number, now?: Date): Promise<RawEvent[]>;
  applyMessage(m: ApplyMessage, now?: Date): Promise<ApplyResult>;
  applyStatus(a: { eventId: string; channel: Channel; messageId: string; status: string; failureCode?: string }, now?: Date): Promise<{ status: "applied" | "pending" | "bad_status" }>;
  finishEvent(id: string, code?: string, now?: Date): Promise<void>;
  failEvent(id: string, code: string): Promise<void>;
  cancelBlockedSends(now?: Date): Promise<{ cancelled: number }>;
  claimSends(limit: number, now?: Date): Promise<ClaimedSend[]>;
  markSent(a: { sendId: string; provider: string; providerMessageId: string; bodyEnc: Buffer }, now?: Date): Promise<{ status: string }>;
  markFailed(a: { sendId: string; code: string; retryAfterSeconds?: number }, now?: Date): Promise<{ status: string }>;
  purgeUnknownSenders(now?: Date): Promise<{ adopted: number; purged: number }>;
  systemTemplate(use: "unknown_sender_reply" | "otp_fallback", channel: Channel): Promise<TemplateView | null>;
}

export const pgBytea = (b: Buffer): string => `\\x${b.toString("hex")}`;
const at = (now?: Date): { p_now?: string } => (now ? { p_now: now.toISOString() } : {});

export class PostgrestMessagingApi implements MessagingApi {
  constructor(private readonly cfg: { baseUrl: string; serviceKey: string; fetch?: typeof fetch }) {}

  private call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    return rpc<T>({ baseUrl: this.cfg.baseUrl, apiKey: this.cfg.serviceKey, token: this.cfg.serviceKey, ...(this.cfg.fetch ? { fetch: this.cfg.fetch } : {}) }, name, args);
  }

  storeEvents(events: StoreInput[], now?: Date) {
    return this.call<{ stored: number; duplicates: number }>("svc_store_inbound_events", { p_events: events, ...at(now) });
  }
  claimInbound(limit: number, now?: Date) {
    return this.call<RawEvent[]>("svc_claim_inbound", { p_limit: limit, ...at(now) });
  }
  applyMessage(m: ApplyMessage, now?: Date) {
    return this.call<ApplyResult>("svc_apply_inbound_message", {
      p_event_id: m.eventId, p_conversation_id: m.conversationId, p_channel: m.channel, p_provider_message_id: m.messageId, p_number_bidx: m.phoneBidx,
      p_number_masked: m.phoneMasked, p_number_enc: pgBytea(m.phoneEnc), p_body_enc: pgBytea(m.bodyEnc), p_occurred_at: m.occurredAt, p_opt_out: m.optOut, ...at(now),
    });
  }
  applyStatus(a: { eventId: string; channel: Channel; messageId: string; status: string; failureCode?: string }, now?: Date) {
    return this.call<{ status: "applied" | "pending" | "bad_status" }>("svc_apply_status", {
      p_event_id: a.eventId, p_channel: a.channel, p_provider_message_id: a.messageId, p_status: a.status, p_failure_code: a.failureCode ?? null, ...at(now),
    });
  }
  async finishEvent(id: string, code?: string, now?: Date) {
    await this.call("svc_finish_event", { p_event_id: id, p_code: code ?? null, ...at(now) });
  }
  async failEvent(id: string, code: string) {
    await this.call("svc_fail_event", { p_event_id: id, p_code: code });
  }
  cancelBlockedSends(now?: Date) {
    return this.call<{ cancelled: number }>("svc_cancel_blocked_sends", { ...at(now) });
  }
  claimSends(limit: number, now?: Date) {
    return this.call<ClaimedSend[]>("svc_claim_sends", { p_limit: limit, ...at(now) });
  }
  markSent(a: { sendId: string; provider: string; providerMessageId: string; bodyEnc: Buffer }, now?: Date) {
    return this.call<{ status: string }>("svc_mark_sent", { p_send_id: a.sendId, p_provider: a.provider, p_provider_message_id: a.providerMessageId, p_body_enc: pgBytea(a.bodyEnc), ...at(now) });
  }
  markFailed(a: { sendId: string; code: string; retryAfterSeconds?: number }, now?: Date) {
    return this.call<{ status: string }>("svc_mark_failed", { p_send_id: a.sendId, p_code: a.code, p_retry_after_seconds: a.retryAfterSeconds ?? null, ...at(now) });
  }
  purgeUnknownSenders(now?: Date) {
    return this.call<{ adopted: number; purged: number }>("svc_purge_unknown_senders", { ...at(now) });
  }
  systemTemplate(use: "unknown_sender_reply" | "otp_fallback", channel: Channel) {
    return this.call<TemplateView | null>("svc_system_template", { p_use: use, p_channel: channel });
  }
}
