import { randomUUID } from "node:crypto";
import { normalisePhone, protectContact, type BlindIndexer } from "../crypto/contact";
import type { Envelope } from "../crypto/envelope";
import type { MessagingApi } from "./api";
import { fieldNames, type ParsedEvent } from "./types";

// The second half of a webhook: what the worker does with the events the handler stored. Each is applied once (the database
// refuses a second application twice over: by the event, and by the provider's message id), so a cycle that runs again, or two
// that overlap, change nothing the first did not.

const MAX_TEXT = 4096;
const sane = (iso: string, now: Date): string => {
  const t = Date.parse(iso);
  return Number.isFinite(t) && t > Date.parse("2020-01-01") ? new Date(Math.min(t, now.getTime())).toISOString() : now.toISOString();
};

/** The word STOP and nothing else, in any case, with spaces, punctuation or emoji around it. "Please stop calling" is a sentence for staff to read. */
export const isStop = (text: string): boolean => /^[^\p{L}\p{N}]*stop[^\p{L}\p{N}]*$/iu.test(text);

export type InboundSummary = { applied: number; duplicates: number; statuses: number; waiting: number; failed: number };

export async function processInbound(d: { api: MessagingApi; env: Envelope; bidx: BlindIndexer; now?: Date; limit?: number }): Promise<InboundSummary> {
  const now = d.now ?? new Date();
  const out: InboundSummary = { applied: 0, duplicates: 0, statuses: 0, waiting: 0, failed: 0 };
  for (const e of await d.api.claimInbound(d.limit ?? 50, d.now)) {
    try {
      const ev = JSON.parse(await d.env.decrypt(Buffer.from(e.payload_enc, "hex"), { field: fieldNames.event, subjectId: e.id })) as ParsedEvent;
      if (ev.kind === "status") {
        const r = await d.api.applyStatus({ eventId: e.id, channel: ev.channel, messageId: ev.messageId, status: ev.status, ...(ev.failureCode ? { failureCode: ev.failureCode } : {}) }, d.now);
        if (r.status === "pending") out.waiting += 1;
        else out.statuses += 1;
        continue;
      }
      const phone = normalisePhone(ev.from);
      if (!phone || !d.bidx.phone(phone)) {
        await d.api.finishEvent(e.id, "bad_number", d.now);
        out.failed += 1;
        continue;
      }
      // The webhook has already replaced any Aadhaar number in the text, before the raw event was stored (blueprint C-4).
      const text = ev.text.slice(0, MAX_TEXT);
      // The conversation id is bound into both ciphertexts. A thread that exists already is under an id this code cannot know
      // in advance, so the database answers with it and the text is encrypted again for that id.
      let conversationId: string = randomUUID();
      for (let tries = 0; tries < 2; tries += 1) {
        // The number is protected the way a lead's is (protectContact: ciphertext, blind index, mask), with the conversation id bound in.
        const [number, bodyEnc] = await Promise.all([protectContact(d.env, d.bidx, conversationId, { phone }), d.env.encrypt(text, { field: fieldNames.body, subjectId: conversationId })]);
        const r = await d.api.applyMessage(
          {
            eventId: e.id, conversationId, channel: ev.channel, messageId: ev.messageId, phoneBidx: number.leads.phone_bidx as string, phoneMasked: number.leads.phone_masked as string,
            phoneEnc: number.leadContact.phone_enc as Buffer, bodyEnc, occurredAt: sane(ev.occurredAt, now), optOut: isStop(text),
          },
          d.now,
        );
        if (r.status === "wrong_conversation") {
          conversationId = r.conversation_id;
          continue;
        }
        if (r.status === "applied") out.applied += 1;
        else if (r.status === "duplicate") out.duplicates += 1;
        else out.failed += 1;
        break;
      }
    } catch {
      out.failed += 1;
      await d.api.failEvent(e.id, "process_failed").catch(() => undefined);
    }
  }
  return out;
}
