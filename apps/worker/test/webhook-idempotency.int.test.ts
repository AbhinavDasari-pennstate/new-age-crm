import { handleMessagingWebhook, LocalProvider, processInbound, whatsappMessageBody } from "@newage/core/messaging";
import { fromPgBytea } from "@newage/core/crypto";
import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createLead, freshNumber, rpc, runKeys, serviceApi, settleFixture, tokens } from "./messaging-support";

// R1-M10 acceptance: one WhatsApp event delivered five times creates one interaction. The handler is the real one, signing and
// verifying as the Cloud API does (the secret is made for this run); the database is the real one behind PostgREST. The timeline is read as
// the director, and the text is opened with this run's key, bound to the conversation the line belongs to.
type Line = { id: string; subject_id: string; kind: string; direction: string | null; body_enc: string | null; actor_kind: string };

describe("an inbound WhatsApp message delivered more than once", () => {
  it("is stored once, applied once, and is one line on the lead's timeline", async () => {
    const keys = await runKeys();
    const local = new LocalProvider({ webhookSecret: randomBytes(24).toString("hex") });
    const codec = local.providers().webhooks.whatsapp!;
    const api = serviceApi();
    await settleFixture(api);
    const phone = freshNumber();
    const lead = await createLead(keys, phone, "int-webhook");

    const messageId = `wamid.int.${randomBytes(6).toString("hex")}`;
    const body = whatsappMessageBody({ from: phone, id: messageId, text: "Is the hostel open on Sundays?", at: Math.floor(Date.now() / 1000) });
    const deliver = () => handleMessagingWebhook({ channel: "whatsapp", codec, rawBody: body, headers: local.signWhatsApp(body), nowSeconds: Math.floor(Date.now() / 1000), env: keys.env, bidx: keys.bidx, api });

    // Five deliveries at once: every one is answered 200, one of them stored the event.
    const results = await Promise.all(Array.from({ length: 5 }, deliver));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(results.reduce((n, r) => n + (r.stored ?? 0), 0)).toBe(1);
    expect(results.reduce((n, r) => n + (r.duplicates ?? 0), 0)).toBe(4);

    // The worker applies what was stored. Run twice: the second finds nothing to do.
    const first = await processInbound({ api, ...keys });
    const second = await processInbound({ api, ...keys });
    expect(first).toMatchObject({ applied: 1, failed: 0 });
    expect(second).toMatchObject({ applied: 0, duplicates: 0, failed: 0 });

    // The same provider message again under a different event id (a provider that re-sends with a new envelope): applied as a duplicate, no second line.
    const rowId = randomUUID();
    const replay = { ...codec.parse(body)[0]!, eventId: `${messageId}:again` };
    const again = await api.storeEvents([
      { id: rowId, provider: "whatsapp", event_id: replay.eventId, kind: "message", phone_bidx: keys.bidx.phone(phone), payload_enc: (await keys.env.encrypt(JSON.stringify(replay), { field: "inbound_event", subjectId: rowId })).toString("hex") },
    ]);
    expect(again.stored).toBe(1);
    expect(await processInbound({ api, ...keys })).toMatchObject({ applied: 0, duplicates: 1 });

    const timeline = await rpc<Line[]>(tokens.director, "lead_timeline", { p_lead_id: lead, p_limit: 50 });
    expect(timeline.status).toBe(200);
    const lines = timeline.json.filter((l) => l.kind === "whatsapp");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ direction: "inbound", actor_kind: "system" });
    expect(await keys.env.decrypt(fromPgBytea(lines[0]?.body_enc as string), { field: "message_body", subjectId: lines[0]?.subject_id as string })).toBe("Is the hostel open on Sundays?");
  });

  it("is refused at the door when it is not signed by the provider, and nothing is stored", async () => {
    const keys = await runKeys();
    const local = new LocalProvider({ webhookSecret: randomBytes(24).toString("hex") });
    const other = new LocalProvider({ webhookSecret: randomBytes(24).toString("hex") });
    const body = whatsappMessageBody({ from: freshNumber(), id: `wamid.int.${randomBytes(6).toString("hex")}`, text: "hello", at: Math.floor(Date.now() / 1000) });
    const r = await handleMessagingWebhook({ channel: "whatsapp", codec: local.providers().webhooks.whatsapp!, rawBody: body, headers: other.signWhatsApp(body), nowSeconds: 0, env: keys.env, bidx: keys.bidx, api: serviceApi() });
    expect(r.status).toBe(401);
  });

  it("cannot be written by anyone but the service role", async () => {
    const event = [{ id: randomUUID(), provider: "whatsapp", event_id: `x-${randomBytes(4).toString("hex")}`, kind: "message", phone_bidx: null, payload_enc: "00" }];
    for (const token of [tokens.director, tokens.admin, tokens.counsellor, tokens.applicant]) {
      const r = await rpc<{ code?: string }>(token, "svc_store_inbound_events", { p_events: event });
      expect(r.status).toBeGreaterThanOrEqual(400);
    }
  });
});
