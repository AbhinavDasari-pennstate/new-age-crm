import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verhoeffCheckDigit } from "../aadhaar";
import { PostgrestMessagingApi } from "./api";
import { isStop, processInbound } from "./inbound";
import { LocalProvider, whatsappMessageBody } from "./local-provider";
import { StubApi, testCrypto, testSecret } from "./test-support";
import type { ParsedEvent, RawEvent } from "./types";
import { handleMessagingWebhook } from "./webhook";

const NOW = new Date("2027-01-10T10:00:10Z");

async function event(env: Awaited<ReturnType<typeof testCrypto>>["env"], ev: ParsedEvent, over: Partial<RawEvent> = {}): Promise<RawEvent> {
  const id = randomUUID();
  const payload = await env.encrypt(JSON.stringify(ev), { field: "inbound_event", subjectId: id });
  return { id, provider: ev.channel, event_id: ev.eventId, kind: ev.kind, phone_bidx: null, payload_enc: payload.toString("hex"), attempts: 1, ...over };
}
const msg = (over: Partial<Extract<ParsedEvent, { kind: "message" }>> = {}): ParsedEvent => ({ kind: "message", channel: "whatsapp", eventId: "wamid.1", messageId: "wamid.1", from: "+919876543210", text: "Hello", occurredAt: "2027-01-10T10:00:00Z", ...over });

describe("applying stored events", () => {
  it("opens an event and gives the database the number and the text encrypted for the conversation", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    api.inbound = [await event(c.env, msg())];
    expect(await processInbound({ api, ...c, now: NOW })).toMatchObject({ applied: 1, failed: 0 });
    const a = api.applied[0]!;
    expect(a).toMatchObject({ channel: "whatsapp", messageId: "wamid.1", phoneBidx: c.bidx.phone("+919876543210"), phoneMasked: "98xxxxxx10", occurredAt: "2027-01-10T10:00:00.000Z" });
    expect(await c.env.decrypt(a.bodyEnc, { field: "message_body", subjectId: a.conversationId })).toBe("Hello");
    expect(await c.env.decrypt(a.phoneEnc, { field: "phone", subjectId: a.conversationId })).toBe("+919876543210");
  });

  it("keeps no Aadhaar number a person writes, from the webhook to the text the database gets (the webhook replaces it before the raw event is stored)", async () => {
    const c = await testCrypto();
    const secret = testSecret();
    const local = new LocalProvider({ webhookSecret: secret });
    const api = new StubApi();
    const n = "23456789012" + verhoeffCheckDigit("23456789012");
    const raw = whatsappMessageBody({ from: "+919876543210", id: "wamid.AAD", text: `my aadhaar ${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)} for the form`, at: 1_800_000_000 });
    await handleMessagingWebhook({ channel: "whatsapp", codec: local.providers().webhooks.whatsapp!, rawBody: raw, headers: local.signWhatsApp(raw), nowSeconds: 1_800_000_000, env: c.env, bidx: c.bidx, api });
    api.inbound = api.stored.map((r) => ({ ...r, attempts: 1 }));
    expect(await processInbound({ api, ...c, now: NOW })).toMatchObject({ applied: 1 });
    const a = api.applied[0]!;
    expect(await c.env.decrypt(a.bodyEnc, { field: "message_body", subjectId: a.conversationId })).toBe("my aadhaar [Aadhaar removed] for the form");
  });

  it("encrypts again for the id the database names when the thread already exists", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    const existing = randomUUID();
    api.applyAnswers = [{ status: "wrong_conversation", conversation_id: existing }];
    api.inbound = [await event(c.env, msg())];
    expect(await processInbound({ api, ...c, now: NOW })).toMatchObject({ applied: 1 });
    expect(api.applied).toHaveLength(2);
    expect(api.applied[1]!.conversationId).toBe(existing);
    expect(await c.env.decrypt(api.applied[1]!.bodyEnc, { field: "message_body", subjectId: existing })).toBe("Hello");
  });

  it("counts a duplicate and writes nothing more", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    api.applyAnswers = [{ status: "duplicate" }];
    api.inbound = [await event(c.env, msg())];
    expect(await processInbound({ api, ...c, now: NOW })).toMatchObject({ applied: 0, duplicates: 1 });
  });

  it("closes an event whose number is not a phone number, without a conversation", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    const e = await event(c.env, msg({ from: "not-a-number" }));
    api.inbound = [e];
    expect(await processInbound({ api, ...c, now: NOW })).toMatchObject({ failed: 1 });
    expect(api.applied).toEqual([]);
    expect(api.finished).toEqual([{ id: e.id, code: "bad_number" }]);
  });

  it("uses the time it got when the provider's time is missing or in the future, never one from 1970 or tomorrow", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    api.inbound = [await event(c.env, msg({ occurredAt: "1970-01-01T00:00:00.000Z" })), await event(c.env, msg({ eventId: "w2", messageId: "w2", occurredAt: "2027-01-11T10:00:00Z" }))];
    await processInbound({ api, ...c, now: NOW });
    expect(api.applied.map((a) => a.occurredAt)).toEqual([NOW.toISOString(), NOW.toISOString()]);
  });

  it("hands a delivery report to the database and leaves one that has no message yet for the next cycle", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    const s: ParsedEvent = { kind: "status", channel: "whatsapp", eventId: "m:read", messageId: "m", status: "read" };
    api.inbound = [await event(c.env, s)];
    expect(await processInbound({ api, ...c, now: NOW })).toMatchObject({ statuses: 1 });
    expect(api.statuses).toEqual([expect.objectContaining({ messageId: "m", status: "read" })]);
  });

  it("marks an event it cannot open as failed and goes on with the rest", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    const bad = await event(c.env, msg(), { payload_enc: "00" });
    const good = await event(c.env, msg({ eventId: "w3", messageId: "w3" }));
    api.inbound = [bad, good];
    expect(await processInbound({ api, ...c, now: NOW })).toMatchObject({ applied: 1, failed: 1 });
    expect(api.failedEvents).toEqual([{ id: bad.id, code: "process_failed" }]);
  });

  it("keeps at most 4096 characters of a message", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    api.inbound = [await event(c.env, msg({ text: "x".repeat(10_000) }))];
    await processInbound({ api, ...c, now: NOW });
    const a = api.applied[0]!;
    expect((await c.env.decrypt(a.bodyEnc, { field: "message_body", subjectId: a.conversationId })).length).toBe(4096);
  });
});

describe("STOP (a person who answers it gets no more marketing on that number)", () => {
  it.each(["stop", "STOP", "Stop", " Stop. ", "STOP!!", "\nstop\n", "(stop)", "\"Stop\"", "STOP 🙏", "stop👍🏽"])("reads %j as the word alone", (text) => {
    expect(isStop(text)).toBe(true);
  });

  it.each(["", "Please stop calling", "stop it", "nonstop", "stop stop", "stopped", "s t o p", "stop2", "2 stop", "don't stop"])("does not read %j as STOP", (text) => {
    expect(isStop(text)).toBe(false);
  });

  it("tells the database when a message is STOP, and only then, and still gives it the text", async () => {
    const c = await testCrypto();
    const api = new StubApi();
    api.inbound = [await event(c.env, msg({ text: " Stop. " })), await event(c.env, msg({ channel: "sms", eventId: "s2", messageId: "s2", text: "Please stop calling" }))];
    await processInbound({ api, ...c, now: NOW });
    expect(api.applied.map((a) => a.optOut)).toEqual([true, false]);
    expect(await c.env.decrypt(api.applied[0]!.bodyEnc, { field: "message_body", subjectId: api.applied[0]!.conversationId })).toBe(" Stop. ");
  });

  it("sends the flag to the database function", async () => {
    const sent: Record<string, unknown>[] = [];
    const api = new PostgrestMessagingApi({
      baseUrl: "http://api.invalid", serviceKey: testSecret(),
      fetch: (async (_url: unknown, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ status: "duplicate" }), { headers: { "content-type": "application/json" } });
      }) as typeof fetch,
    });
    await api.applyMessage({ eventId: "e", conversationId: "c", channel: "sms", messageId: "m", phoneBidx: "b", phoneMasked: "x", phoneEnc: Buffer.from("01", "hex"), bodyEnc: Buffer.from("02", "hex"), occurredAt: NOW.toISOString(), optOut: true });
    expect(sent[0]).toMatchObject({ p_opt_out: true });
  });
});
