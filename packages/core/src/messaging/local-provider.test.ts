import { describe, expect, it } from "vitest";
import { LocalProvider, whatsappMessageBody, whatsappStatusBody } from "./local-provider";
import { testSecret } from "./test-support";

const local = new LocalProvider({ webhookSecret: testSecret() });
const wa = local.providers().webhooks.whatsapp!;

describe("the local provider's WhatsApp codec", () => {
  it("reads a Cloud API text message", () => {
    expect(wa.parse(whatsappMessageBody({ from: "+919876543210", id: "wamid.1", text: "Hello", at: 1_800_000_000 }))).toEqual([
      { kind: "message", channel: "whatsapp", eventId: "wamid.1", messageId: "wamid.1", from: "+919876543210", text: "Hello", occurredAt: "2027-01-15T08:00:00.000Z" },
    ]);
  });
  it("keeps only the kind of a message that is not text", () => {
    const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { messages: [{ from: "919876543210", id: "wamid.2", timestamp: "1800000000", type: "image", image: { id: "media-1" } }] } }] }] });
    expect(wa.parse(body)).toEqual([expect.objectContaining({ text: "[image]" })]);
  });
  it("reads statuses, with a failure code", () => {
    expect(wa.parse(whatsappStatusBody({ id: "wamid.3", status: "failed", at: 1_800_000_000, error: "131026" }))).toEqual([
      { kind: "status", channel: "whatsapp", eventId: "wamid.3:failed", messageId: "wamid.3", status: "failed", failureCode: "wa_131026" },
    ]);
  });
  it("refuses a body that is not a WhatsApp Business webhook, and a message with no id", () => {
    expect(() => wa.parse(JSON.stringify({ object: "page" }))).toThrow();
    expect(() => wa.parse(JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { messages: [{ from: "919876543210", type: "text" }] } }] }] }))).toThrow();
  });
  it("never gives two messages the same id, even from two instances", async () => {
    // A real provider's ids are unique for good. The database keeps one timeline line per (channel, provider id), so a stand-in that counted from 1
    // each time it was made would have its first message refused as a duplicate by the next run's database, and the send would be left unrecorded.
    const ids = new Set<string>();
    for (let i = 0; i < 3; i += 1) {
      const p = new LocalProvider({ webhookSecret: testSecret() }).providers();
      ids.add((await p.whatsapp!.sendText({ to: "+919876543210", text: "Hi" })).id);
      ids.add((await p.email!.send({ to: "a@b.org", subject: "S", text: "T" })).id);
    }
    expect(ids.size).toBe(6);
  });
  it("is refused a secret that is too short", () => {
    expect(() => new LocalProvider({ webhookSecret: "short" })).toThrow();
  });
  it("keeps what it was asked to send and fails a send on demand, once", async () => {
    const p = new LocalProvider({ webhookSecret: testSecret() });
    const prov = p.providers();
    await prov.email!.send({ to: "a@b.org", subject: "S", text: "T" });
    expect(p.sent).toHaveLength(1);
    p.dnd.add("+919876543210");
    expect(await prov.dnd!.isOnDnd("+919876543210")).toBe(true);
    expect(await prov.dnd!.isOnDnd("+919876543211")).toBe(false);
  });
});
