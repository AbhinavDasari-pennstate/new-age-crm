import { LocalProvider, runMessagingCycle, whatsappMessageBody, handleMessagingWebhook } from "@newage/core/messaging";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ensureSystemTemplate, freshNumber, onCycleError, runKeys, serviceApi, settleFixture, traced } from "./messaging-support";

// R1-M10 acceptance (blueprint 7.22): a message from a number that has no profile gets one utility reply, however many more it sends, and
// its text is purged after seven days. Every step runs at a time the test chooses (the fake clock: the p_now of the service functions), so
// no real week passes. The provider is the local one; its record of what it was asked to send is what the test reads.
const DAY = 24 * 3600_000;
// A month after the real clock, so that everything the database dated with its own clock (the probe's fixture holds a conversation of its own, seven days
// from when it was loaded) is already past its hold at the first step below. Whatever day this runs on, the purge counts are then this test's own.
const T0 = new Date(Date.now() + 30 * DAY);
const at = (ms: number): Date => new Date(T0.getTime() + ms);

describe("a message from a number nobody knows", () => {
  it("gets one reply, however many messages follow, and its text is purged after seven days", async () => {
    const keys = await runKeys();
    const local = new LocalProvider({ webhookSecret: randomBytes(24).toString("hex") });
    const providers = local.providers();
    const seen = traced(serviceApi());
    const api = seen.api;
    const templateId = await ensureSystemTemplate("unknown_sender_reply");
    expect(templateId).toMatch(/^[0-9a-f-]{36}$/);
    await settleFixture(api);
    await api.purgeUnknownSenders(T0);
    const phone = freshNumber();
    const cycle = (now: Date) => runMessagingCycle({ api, ...keys, providers, now, onError: onCycleError });
    const say = async (text: string, now: Date) => {
      const body = whatsappMessageBody({ from: phone, id: `wamid.int.${randomBytes(6).toString("hex")}`, text, at: Math.floor(now.getTime() / 1000) });
      const r = await handleMessagingWebhook({ channel: "whatsapp", codec: providers.webhooks.whatsapp!, rawBody: body, headers: local.signWhatsApp(body), nowSeconds: Math.floor(now.getTime() / 1000), env: keys.env, bidx: keys.bidx, api });
      expect(r.status).toBe(200);
    };

    // Day 0: the first message. One cycle applies it and sends the reply.
    await say("Hello, I want to ask about fees", T0);
    const first = await cycle(T0);
    // Each check says, when it fails, what the worker saw (whether a reply was queued, what was claimed, what the database said to the sender's record of it).
    expect(first.errors, seen.note()).toEqual([]);
    expect(first.inbound, seen.note()).toMatchObject({ applied: 1, failed: 0 });
    expect(first.sends, seen.note()).toMatchObject({ sent: 1, failed: 0, unrecorded: 0 });
    expect(local.sent.filter((m) => m.to === phone)).toEqual([expect.objectContaining({ channel: "whatsapp", to: phone })]);

    // Days 0 to 6: more messages from the same number. No second reply, ever.
    await say("Anyone there?", at(2 * 3600_000));
    await say("Please reply", at(2 * DAY));
    await cycle(at(2 * DAY));
    await say("Hello?", at(6 * DAY));
    await cycle(at(6 * DAY));
    expect(local.sent.filter((m) => m.to === phone)).toHaveLength(1);

    // Still held at six days and a bit: nothing purged.
    expect((await cycle(at(6 * DAY + 3600_000))).purged).toBe(0);

    // After seven days the held text is purged, once.
    const late = await cycle(at(7 * DAY + 60_000));
    expect(late.errors).toEqual([]);
    expect(late.purged).toBeGreaterThanOrEqual(1);
    expect((await cycle(at(8 * DAY))).purged).toBe(0);
    expect(local.sent.filter((m) => m.to === phone)).toHaveLength(1);
  });
});
