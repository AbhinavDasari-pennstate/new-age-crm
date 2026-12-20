import { randomUUID } from "node:crypto";
import { redactAadhaar } from "../aadhaar";
import type { BlindIndexer } from "../crypto/contact";
import type { Envelope } from "../crypto/envelope";
import type { MessagingApi, StoreInput } from "./api";
import type { WebhookCodec } from "./provider";
import { fieldNames, type Channel } from "./types";

// The webhook handler (blueprint 1.1). It does three things before it answers, and nothing else:
//   1. checks the signature, so a request that is not the provider's is refused;
//   2. writes each event once, encrypted, to the table of raw events (a retry or a second delivery finds the same event id
//      and stops there). That write is not an audited write, so the answer never waits behind the audit chain;
//   3. answers 200.
// What an event means (a conversation, an interaction, a reply, a delivery state) is worked out afterwards, by the worker.
// A provider that gets no 200 sends the event again, which is why a storage failure is a 503 and not a 200.

export type WebhookResult = { status: 200 | 400 | 401 | 503; stored?: number; duplicates?: number };

export async function handleMessagingWebhook(input: {
  channel: Channel;
  codec: WebhookCodec;
  rawBody: string;
  headers: Record<string, string | undefined>;
  nowSeconds: number;
  env: Envelope;
  bidx: BlindIndexer;
  api: MessagingApi;
}): Promise<WebhookResult> {
  if (!input.codec.verify({ rawBody: input.rawBody, headers: input.headers, nowSeconds: input.nowSeconds })) return { status: 401 };
  let events;
  try {
    events = input.codec.parse(input.rawBody);
  } catch {
    return { status: 400 };
  }
  if (events.length === 0) return { status: 200, stored: 0, duplicates: 0 };
  let rows: StoreInput[];
  try {
    rows = await Promise.all(
      events.map(async (e) => {
        const id = randomUUID();
        // The whole event, with its row id bound in: the number and the text are in it, and the ciphertext opens only for this row.
        // An Aadhaar number a person writes is replaced here, before anything is encrypted or stored: this row lives as long as the profile does,
        // and nothing clears it after the worker has applied the event (blueprint C-4: never stored, not even encrypted).
        const kept = e.kind === "message" ? { ...e, text: redactAadhaar(e.text).text } : e;
        const payload = await input.env.encrypt(JSON.stringify(kept), { field: fieldNames.event, subjectId: id });
        return { id, provider: input.channel, event_id: e.eventId, kind: e.kind, phone_bidx: e.kind === "message" ? input.bidx.phone(e.from) : null, payload_enc: payload.toString("hex") };
      }),
    );
  } catch {
    return { status: 503 };
  }
  try {
    const r = await input.api.storeEvents(rows);
    return { status: 200, stored: r.stored, duplicates: r.duplicates };
  } catch {
    return { status: 503 };
  }
}
