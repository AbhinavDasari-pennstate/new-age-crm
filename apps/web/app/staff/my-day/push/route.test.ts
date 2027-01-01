import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import { POST } from "./route";

const KEY = "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";
const post = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/staff/my-day/push", { method: "POST", body: form, headers: { origin: "https://app.test", cookie: staffCookie() } });
};
const sub = { intent: "save", endpoint: "https://push.example.test/send/abc", p256dh: KEY, auth: "tBHItJI5svbpez7KI4CCXg" };

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /staff/my-day/push", () => {
  it("stores the subscription the browser made, for this signed-in person, and answers JSON", async () => {
    const f = fakeFetch({ save_push_subscription: { json: { saved: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ ...sub, lang: "hi" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ saved: true });
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_endpoint: sub.endpoint, p_p256dh: sub.p256dh, p_auth: sub.auth, p_lang: "en" });
  });

  it("refuses a subscription that is not an https endpoint with two keys, without calling the database", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    for (const bad of [{ ...sub, endpoint: "http://push.example.test/x" }, { ...sub, auth: "not base64 url!" }, { ...sub, p256dh: "" }]) expect((await POST(post(bad))).status).toBe(400);
    expect(f.calls).toEqual([]);
  });

  it("takes a device off when it turns reminders off", async () => {
    const f = fakeFetch({ delete_push_subscription: { json: { deleted: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ intent: "delete", endpoint: sub.endpoint }));
    expect(await res.json()).toEqual({ deleted: true });
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_endpoint: sub.endpoint });
  });

  it("asks whose a device's subscription is", async () => {
    const f = fakeFetch({ check_push_subscription: { json: { mine: false } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ intent: "check", endpoint: sub.endpoint }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ mine: false });
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_endpoint: sub.endpoint });
  });

  it("answers a refusal from the database as a 400 with its code", async () => {
    const f = fakeFetch({ save_push_subscription: { json: { saved: false, code: "not_permitted" } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(sub));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ saved: false, code: "not_permitted" });
  });
});
