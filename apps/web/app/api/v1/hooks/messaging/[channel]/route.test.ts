import { LocalProvider, whatsappMessageBody } from "@newage/core/messaging";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cryptoEnv, ENV, fakeFetch } from "../../../../../../lib/test-support";
import { POST } from "./route";

const secret = randomBytes(24).toString("hex");
const local = new LocalProvider({ webhookSecret: secret });
const call = (channel: string, body: string, headers: Record<string, string>) =>
  POST(new Request(`https://app.test/api/v1/hooks/messaging/${channel}`, { method: "POST", body, headers }), { params: Promise.resolve({ channel }) });
const message = whatsappMessageBody({ from: "+919876543210", id: "wamid.R1", text: "Is the hostel open?", at: 1_800_000_000 });
const store = { svc_store_inbound_events: { json: { stored: 1, duplicates: 0 } } };

beforeEach(async () => {
  for (const [k, v] of Object.entries({ ...ENV, ...(await cryptoEnv()), MESSAGING_PROVIDER: "local", MESSAGING_WEBHOOK_SECRET: secret })) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/v1/hooks/messaging/[channel]", () => {
  it("stores a signed WhatsApp message as ciphertext with the service key, and answers 200", async () => {
    const f = fakeFetch(store);
    vi.stubGlobal("fetch", f.fetch);
    const res = await call("whatsapp", message, local.signWhatsApp(message));
    expect(res.status).toBe(200);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]?.url).toBe("https://sb.test/rest/v1/rpc/svc_store_inbound_events");
    expect(f.calls[0]?.headers.authorization).toBe("Bearer service-key");
    expect(f.calls[0]?.body).not.toMatch(/9876543210|hostel/);
    const events = JSON.parse(f.calls[0]?.body ?? "{}").p_events as { provider: string; event_id: string; phone_bidx: string }[];
    expect(events).toEqual([expect.objectContaining({ provider: "whatsapp", event_id: "wamid.R1", phone_bidx: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) })]);
  });

  it("refuses an unsigned or wrongly signed request with 401 and calls nothing", async () => {
    const f = fakeFetch(store);
    vi.stubGlobal("fetch", f.fetch);
    expect((await call("whatsapp", message, {})).status).toBe(401);
    expect((await call("whatsapp", message, new LocalProvider({ webhookSecret: randomBytes(24).toString("hex") }).signWhatsApp(message))).status).toBe(401);
    expect(f.calls).toEqual([]);
  });

  it("answers 404 for a channel it does not have", async () => {
    vi.stubGlobal("fetch", fakeFetch(store).fetch);
    expect((await call("telegram", message, local.signWhatsApp(message))).status).toBe(404);
  });

  it("answers 503 and stores nothing when messaging is not set up (no provider named, a provider that does not exist, a short secret)", async () => {
    const f = fakeFetch(store);
    vi.stubGlobal("fetch", f.fetch);
    for (const env of [{ MESSAGING_PROVIDER: "" }, { MESSAGING_PROVIDER: "twilio" }, { MESSAGING_WEBHOOK_SECRET: "short" }, { APP_ENV: "production" }]) {
      for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
      expect((await call("whatsapp", message, local.signWhatsApp(message))).status, JSON.stringify(env)).toBe(503);
    }
    expect(f.calls).toEqual([]);
  });

  it("answers 503 when the database is unreachable, so the provider sends the event again", async () => {
    vi.stubGlobal("fetch", fakeFetch({ svc_store_inbound_events: { status: 500, json: { message: "down" } } }).fetch);
    expect((await call("whatsapp", message, local.signWhatsApp(message))).status).toBe(503);
  });

  it("answers 413 to a body over the cap without reading it all", async () => {
    vi.stubGlobal("fetch", fakeFetch(store).fetch);
    const big = "x".repeat(300 * 1024);
    expect((await call("whatsapp", big, local.signWhatsApp(big))).status).toBe(413);
  });
});
