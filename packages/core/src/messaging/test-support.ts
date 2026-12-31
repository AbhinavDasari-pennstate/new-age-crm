import { randomBytes, randomUUID } from "node:crypto";
import { BlindIndexer } from "../crypto/contact";
import { Envelope } from "../crypto/envelope";
import { LocalKeyProvider } from "../crypto/keys";
import type { ApplyMessage, ApplyResult, MessagingApi, StoreInput } from "./api";
import type { Channel, ClaimedSend, RawEvent, TemplateView } from "./types";

// For the messaging tests only. Keys are generated per run, so no key and no webhook secret is written into the repository.

export async function testCrypto(college = "test-college"): Promise<{ env: Envelope; bidx: BlindIndexer }> {
  const provider = new LocalKeyProvider(randomBytes(32));
  const wrapped = (await provider.generateDataKey({ college, purpose: "blind-index" })).wrapped;
  return { env: new Envelope(provider, college), bidx: await BlindIndexer.fromWrapped(provider, college, wrapped) };
}

export const testSecret = (): string => randomBytes(24).toString("hex");

/** A MessagingApi that records what it was asked and answers from what a test queued. No database. */
export class StubApi implements MessagingApi {
  stored: StoreInput[] = [];
  storeFails = false;
  inbound: RawEvent[] = [];
  applied: ApplyMessage[] = [];
  statuses: { eventId: string; messageId: string; status: string }[] = [];
  finished: { id: string; code?: string | undefined }[] = [];
  failedEvents: { id: string; code: string }[] = [];
  applyAnswers: ApplyResult[] = [];
  sends: ClaimedSend[] = [];
  claimed = 0;
  markedSent: { sendId: string; providerMessageId: string; bodyEnc: Buffer }[] = [];
  markedFailed: { sendId: string; code: string; retryAfterSeconds?: number | undefined }[] = [];
  markSentFails = false;
  cancelled = 0;
  purged = { adopted: 0, purged: 0 };
  calls: string[] = [];
  template: TemplateView | null = null;
  failing = new Set<string>();

  private hit(name: string): void {
    this.calls.push(name);
    if (this.failing.has(name)) throw new Error(`${name} failed`);
  }
  async storeEvents(events: StoreInput[]) {
    this.hit("storeEvents");
    if (this.storeFails) throw new Error("down");
    const fresh = events.filter((e) => !this.stored.some((s) => s.provider === e.provider && s.event_id === e.event_id));
    this.stored.push(...fresh);
    return { stored: fresh.length, duplicates: events.length - fresh.length };
  }
  async claimInbound() {
    this.hit("claimInbound");
    const out = this.inbound;
    this.inbound = [];
    return out;
  }
  async applyMessage(m: ApplyMessage): Promise<ApplyResult> {
    this.hit("applyMessage");
    this.applied.push(m);
    return this.applyAnswers.shift() ?? { status: "applied", conversation_id: m.conversationId, interaction_id: randomUUID(), unknown: false, reply_queued: false };
  }
  async applyStatus(a: { eventId: string; channel: Channel; messageId: string; status: string }) {
    this.hit("applyStatus");
    this.statuses.push(a);
    return { status: "applied" as const };
  }
  async finishEvent(id: string, code?: string) {
    this.hit("finishEvent");
    this.finished.push({ id, code });
  }
  async failEvent(id: string, code: string) {
    this.hit("failEvent");
    this.failedEvents.push({ id, code });
  }
  async cancelBlockedSends() {
    this.hit("cancelBlockedSends");
    return { cancelled: this.cancelled };
  }
  async claimSends() {
    this.hit("claimSends");
    this.claimed += 1;
    const out = this.sends;
    this.sends = [];
    return out;
  }
  async markSent(a: { sendId: string; providerMessageId: string; bodyEnc: Buffer }) {
    this.hit("markSent");
    if (this.markSentFails) throw new Error("down");
    this.markedSent.push(a);
    return { status: "sent" };
  }
  async markFailed(a: { sendId: string; code: string; retryAfterSeconds?: number }) {
    this.hit("markFailed");
    this.markedFailed.push(a);
    return { status: a.retryAfterSeconds !== undefined ? "queued" : "failed" };
  }
  async purgeUnknownSenders() {
    this.hit("purgeUnknownSenders");
    return this.purged;
  }
  async systemTemplate() {
    this.hit("systemTemplate");
    return this.template;
  }
}

export function template(over: Partial<TemplateView> = {}): TemplateView {
  return {
    id: randomUUID(), code: "t", name: "T", channel: "whatsapp", language: "en", category: "utility", subject: null, body: "Hi {{1}}", variable_count: 1,
    dlt_template_id: null, dlt_header: null, dlt_category: null, wa_template_name: "t", wa_approval_status: "approved", system_use: null, ...over,
  };
}

/** A claimed send whose destination and values are encrypted the way the application does it. */
export async function claimed(env: Envelope, over: { template: TemplateView | null; to?: string; values?: string[]; text?: string; subject?: string; channel?: Channel; attempts?: number; ref?: string | null; purpose?: string; resume?: string | null }): Promise<ClaimedSend> {
  const subject = over.subject ?? randomUUID();
  const channel = over.channel ?? over.template?.channel ?? "whatsapp";
  const dest = await env.encrypt(over.to ?? "+919876543210", { field: channel === "email" ? "email" : "phone", subjectId: subject });
  return {
    id: randomUUID(), channel, purpose: over.purpose ?? "counselling_contact", lead_id: subject, conversation_id: null, subject_id: subject, enquiry_ref: over.ref === undefined ? null : over.ref, resume_application_id: over.resume ?? null, dest_enc: dest.toString("hex"),
    vars_enc: over.values ? (await env.encrypt(JSON.stringify(over.values), { field: "message_vars", subjectId: subject })).toString("hex") : null,
    free_text_enc: over.text ? (await env.encrypt(over.text, { field: "message_text", subjectId: subject })).toString("hex") : null,
    attempts: over.attempts ?? 1, template: over.template,
  };
}
