import { describe, expect, it } from "vitest";
import { followUpsPayload, parseSubscription, pushMessages, type PushTarget } from "./index";

// R1-M9 acceptance: no name, phone or lead id in any payload (blueprint 5, Push). The payload is a count and a fixed path; the
// app fetches the detail after sign-in.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

describe("the follow-up push payload", () => {
  it("says how many are due and where to go, in English and Hindi, and nothing else", () => {
    expect(followUpsPayload(4, "en")).toEqual({ title: "New Age", body: "You have 4 follow-ups due", url: "/staff/my-day", tag: "follow-ups" });
    expect(followUpsPayload(1, "en")?.body).toBe("You have 1 follow-up due");
    expect(followUpsPayload(4, "hi")?.body).toMatch(/4/);
    expect(followUpsPayload(4, "hi")?.body).not.toBe(followUpsPayload(4, "en")?.body);
  });

  it("sends nothing when nothing is due", () => {
    expect(followUpsPayload(0, "en")).toBeNull();
    expect(followUpsPayload(-3, "en")).toBeNull();
    expect(followUpsPayload(Number.NaN, "en")).toBeNull();
  });

  it("carries no name, phone, email, lead id or other number than the count, for any count and language", () => {
    for (const lang of ["en", "hi"] as const) {
      for (const n of [1, 2, 5, 10, 99, 250, 1000]) {
        const p = followUpsPayload(n, lang) as NonNullable<ReturnType<typeof followUpsPayload>>;
        const text = JSON.stringify(p);
        expect(Object.keys(p).sort()).toEqual(["body", "tag", "title", "url"]);
        expect(text).not.toMatch(UUID);
        expect(text).not.toMatch(/\d{6,}/);
        expect(text).not.toMatch(/@/);
        expect(text.match(/\d+/g)?.filter((d) => d !== String(n))).toEqual([]);
        expect(p.url).toBe("/staff/my-day");
      }
    }
  });
});

describe("pushMessages", () => {
  const target = (over: Record<string, unknown> = {}): PushTarget =>
    ({ id: "11111111-1111-4111-8111-111111111111", endpoint: "https://push.example/send/abc", p256dh: "k", auth: "a", lang: "en", due: 3, ...over }) as PushTarget;

  it("builds one message per person with something due, from the count alone", () => {
    const out = pushMessages([target(), target({ id: "22222222-2222-4222-8222-222222222222", due: 0 }), target({ id: "33333333-3333-4333-8333-333333333333", lang: "hi", due: 5 })]);
    expect(out.map((m) => m.subscriptionId)).toEqual(["11111111-1111-4111-8111-111111111111", "33333333-3333-4333-8333-333333333333"]);
    expect(JSON.parse(out[0]!.body).body).toBe("You have 3 follow-ups due");
  });

  it("does not pass on anything else it was handed, even when the target row carries a name, a phone or a lead id", () => {
    const dirty = target({ name: "Priya Sharma", phone: "9876543210", email: "p@x.com", lead_id: "99999999-9999-4999-8999-999999999999", leads: [{ id: "88888888-8888-4888-8888-888888888888", name: "Asha" }] });
    const [m] = pushMessages([dirty]);
    const text = JSON.stringify(m!.body);
    for (const leak of ["Priya", "Sharma", "9876543210", "p@x.com", "99999999", "88888888", "Asha"]) expect(text).not.toContain(leak);
    expect(text).not.toMatch(UUID);
  });
});

describe("parseSubscription", () => {
  const good = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } };

  it("takes the three things a browser gives back", () => {
    expect(parseSubscription(good)).toEqual({ endpoint: good.endpoint, p256dh: good.keys.p256dh, auth: good.keys.auth });
  });

  it.each([
    ["no keys", { endpoint: good.endpoint }],
    ["an http endpoint", { ...good, endpoint: "http://push.example/x" }],
    ["a long endpoint", { ...good, endpoint: "https://push.example/" + "a".repeat(3000) }],
    ["keys that are not base64url", { ...good, keys: { p256dh: "not base64 !!", auth: good.keys.auth } }],
    ["not an object", "https://push.example"],
    ["null", null],
  ])("refuses %s", (_n, input) => {
    expect(parseSubscription(input)).toBeNull();
  });

  it("drops anything extra the browser sent along (expiration time, the user's own data)", () => {
    expect(Object.keys(parseSubscription({ ...good, expirationTime: null, userId: "u1" }) ?? {}).sort()).toEqual(["auth", "endpoint", "p256dh"]);
  });
});
