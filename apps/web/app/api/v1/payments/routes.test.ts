import { sealSession } from "@newage/core/auth";
import { localGatewaySecrets } from "@newage/core/payments";
import { fakeGateway, PRIVATE_MARKERS } from "@newage/core/payments-test-support";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch } from "../../../../lib/test-support";
import { POST as hook } from "../hooks/payments/route";
import { GET as returnGet, POST as returnPost } from "./return/route";
import { POST as start } from "./start/route";

// The three payment routes against the in-memory gateway and a fake database. The database's own rules are proved in SQL.
const APP_ID = "00000000-0000-4000-8000-000000000001";
const PAYMENT = "00000000-0000-4000-8000-0000000000aa";
const GATEWAY = "http://127.0.0.1:3190";
const GATE_ENV = { ...ENV, APP_ENV: "test", PAYMENT_GATEWAY: "local", PAYMENT_GATEWAY_URL: GATEWAY };
const secrets = localGatewaySecrets(ENV.SESSION_SECRET!);

const now = () => Math.floor(Date.now() / 1000);
const cookie = (kind = "applicant") => `na_session=${sealSession({ kind: kind as "applicant", sub: "u1", accessToken: "AT", refreshToken: "RT", accessExp: now() + 3000, issuedAt: now() - 60, lastActive: now() - 10 }, ENV.SESSION_SECRET!)}`;

/** The gateway calls go to the stand-in, everything else to the database fake. */
function world(routes: Parameters<typeof fakeFetch>[0]) {
  const gateway = fakeGateway(secrets);
  const db = fakeFetch(routes);
  vi.stubGlobal("fetch", ((url: string, init?: RequestInit) => (String(url).startsWith(GATEWAY) ? gateway.fetch(url, init) : db.fetch(url, init))) as typeof fetch);
  const called = (fn: string) => db.calls.filter((c) => c.url.endsWith(`/rpc/${fn}`));
  return { gateway, db, called };
}
const startRequest = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: cookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/api/v1/payments/start", { method: "POST", body: form, headers });
};
const location = (r: Response) => r.headers.get("location");

beforeEach(() => { for (const [k, v] of Object.entries(GATE_ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /api/v1/payments/start", () => {
  const ready = (order: string | null) => ({ start_payment: { json: { status: "ready", payment_id: PAYMENT, amount_paise: 100000, order_id: order } }, svc_attach_order: { json: { order_id: "order_x" } } });
  const fields = { app: APP_ID, purpose: "application_fee" };

  it("asks the database, makes one order with our receipt, attaches it with the service key and goes to the checkout page", async () => {
    const w = world(ready(null));
    const res = await start(startRequest(fields));
    expect(res.status).toBe(303);
    expect(location(res)).toBe(`https://app.test/account/payments/checkout?payment=${PAYMENT}`);
    expect(w.called("start_payment")[0]?.headers.authorization).toBe("Bearer AT");
    expect(JSON.parse(w.called("start_payment")[0]!.body)).toEqual({ p_application_id: APP_ID, p_purpose: "application_fee" });
    const order = JSON.parse(w.gateway.calls[0]!.body) as { receipt: string; amount: number };
    expect(order.amount).toBe(100000);
    // Ours, 40 characters at most, and another one on every try: the gateway takes a receipt once.
    expect(order.receipt).toMatch(new RegExp(`^${PAYMENT.replaceAll("-", "")}[0-9a-f]{8}$`));
    expect(w.called("svc_attach_order")[0]?.headers.authorization).toBe("Bearer service-key");
    expect(JSON.parse(w.called("svc_attach_order")[0]!.body)).toEqual({ p_payment_id: PAYMENT, p_order_id: [...w.gateway.orders.keys()][0] });
    expect(await res.text()).not.toContain("service-key");
  });

  it("does not ask the gateway again when the order is already there", async () => {
    const w = world(ready("order_old"));
    expect(location(await start(startRequest({ ...fields, lang: "hi" })))).toBe(`https://app.test/account/payments/checkout?payment=${PAYMENT}&lang=hi`);
    expect(w.gateway.calls).toEqual([]);
    expect(w.called("svc_attach_order")).toEqual([]);
  });

  it.each(["off", "not_due", "answer_first", "expired", "consent_needed", "waiting", "no_access"])("goes back with the refusal %s", async (status) => {
    const w = world({ start_payment: { json: { status, payment_id: null, amount_paise: null, order_id: null } } });
    expect(location(await start(startRequest(fields)))).toBe(`https://app.test/account/payments?error=${status}`);
    expect(w.gateway.calls).toEqual([]);
  });

  it("says the gateway could not be reached, and attaches nothing", async () => {
    const w = world(ready(null));
    w.gateway.down(true);
    expect(location(await start(startRequest(fields)))).toBe("https://app.test/account/payments?error=gateway");
    expect(w.called("svc_attach_order")).toEqual([]);
  });

  it("keeps the child a parent was looking at when it goes back, and nothing else that was typed there", async () => {
    world({ start_payment: { json: { status: "waiting", payment_id: null, amount_paise: null, order_id: null } } });
    expect(location(await start(startRequest({ ...fields, child: APP_ID, lang: "hi" })))).toBe(`https://app.test/account/payments?child=${APP_ID}&error=waiting&lang=hi`);
    expect(location(await start(startRequest({ ...fields, child: "https://evil.test" })))).toBe("https://app.test/account/payments?error=waiting");
  });

  it("is off when no gateway is set, and asks nobody", async () => {
    vi.stubEnv("PAYMENT_GATEWAY", "none");
    const w = world({});
    expect(location(await start(startRequest(fields)))).toBe("https://app.test/account/payments?error=off");
    expect(w.db.calls).toEqual([]);
  });

  it("refuses a wrong shape, a forged post and no session", async () => {
    const w = world({ log_access_denied: { json: null } });
    for (const bad of [{ app: "1; drop", purpose: "application_fee" }, { app: APP_ID, purpose: "a_bribe" }]) {
      expect(location(await start(startRequest(bad)))).toBe("https://app.test/account/payments?error=failed");
    }
    expect((await start(startRequest(fields, { origin: "https://evil.test", cookie: cookie() }))).status).toBe(403);
    expect(location(await start(startRequest(fields, { origin: "https://app.test" })))).toBe("https://app.test/sign-in");
    expect(w.called("start_payment")).toEqual([]);
  });

  it("reports a database failure without its words", async () => {
    world({ start_payment: { status: 500, json: { code: "XX000", message: "secret detail" } } });
    expect(location(await start(startRequest(fields)))).toBe("https://app.test/account/payments?error=failed");
  });
});

describe("POST /api/v1/payments/return", () => {
  const post = (body: Record<string, string>, query = `?payment=${PAYMENT}`, headers: Record<string, string> = { origin: "https://gateway.example" }) =>
    new Request(`https://app.test/api/v1/payments/return${query}`, { method: "POST", body: new URLSearchParams(body).toString(), headers: { "content-type": "application/x-www-form-urlencoded", ...headers } });
  const paidWorld = () => {
    const w = world({ svc_apply_payment: { json: { status: "captured", payment_id: PAYMENT } } });
    const orderId = "order_a1";
    w.gateway.orders.set(orderId, { id: orderId, amount: 100000 });
    return { ...w, payment: w.gateway.pay(orderId) };
  };

  it("with a right signature fetches the payment, applies it, and goes to its page, with no session and from another site", async () => {
    const w = paidWorld();
    const res = await returnPost(post(w.gateway.returnFields(w.payment.id)));
    expect(res.status).toBe(303);
    expect(location(res)).toBe(`https://app.test/account/payments/${PAYMENT}`);
    const sent = JSON.parse(w.called("svc_apply_payment")[0]!.body) as { p_payment: Record<string, unknown> };
    expect(sent.p_payment.id).toBe(w.payment.id);
    for (const m of PRIVATE_MARKERS) expect(w.called("svc_apply_payment")[0]!.body).not.toContain(m);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("keeps the language", async () => {
    const w = paidWorld();
    expect(location(await returnPost(post(w.gateway.returnFields(w.payment.id), `?payment=${PAYMENT}&lang=hi`)))).toBe(`https://app.test/account/payments/${PAYMENT}?lang=hi`);
  });

  it("goes to the same page when the gateway or the database cannot be reached: the webhook will bring it", async () => {
    const w = paidWorld();
    const fields = w.gateway.returnFields(w.payment.id);
    w.gateway.down(true);
    expect(location(await returnPost(post(fields)))).toBe(`https://app.test/account/payments/${PAYMENT}`);
    expect(w.called("svc_apply_payment")).toEqual([]);
  });

  it("does nothing for a wrong signature, the failure fields or no payment id", async () => {
    const w = paidWorld();
    const good = w.gateway.returnFields(w.payment.id);
    for (const body of [{ ...good, razorpay_signature: "0".repeat(64) }, { ...good, razorpay_payment_id: "pay_other" }, { "error[code]": "BAD_REQUEST_ERROR", "error[description]": "PRIVATE-error" }, {} as Record<string, string>]) {
      expect(location(await returnPost(post(body)))).toBe("https://app.test/account/payments?error=not_done");
    }
    expect(w.gateway.calls).toEqual([]);
    expect(w.db.calls).toEqual([]);
  });

  it("uses our payment id only to choose the page, and only when it is one", async () => {
    const w = paidWorld();
    for (const query of ["", "?payment=https://evil.test", "?payment=../staff"]) {
      expect(location(await returnPost(post(w.gateway.returnFields(w.payment.id), query)))).toBe("https://app.test/account/payments");
    }
  });

  it("refuses a body over 16 KB", async () => {
    world({});
    expect((await returnPost(post({ a: "x".repeat(17_000) }))).status).toBe(413);
  });

  it("does nothing while no gateway is set", async () => {
    const w = paidWorld();
    const fields = w.gateway.returnFields(w.payment.id);
    vi.stubEnv("PAYMENT_GATEWAY", "none");
    expect(location(await returnPost(post(fields)))).toBe("https://app.test/account/payments");
    expect(w.db.calls).toEqual([]);
  });

  it("answers the cancel address with the payments page", async () => {
    world({});
    const res = await returnGet();
    expect(res.status).toBe(303);
    expect(location(res)).toBe("https://app.test/account/payments");
  });
});

describe("POST /api/v1/hooks/payments", () => {
  const request = (rawBody: Uint8Array | string, headers: Record<string, string>) =>
    new Request("https://app.test/api/v1/hooks/payments", { method: "POST", body: rawBody as BodyInit, headers });
  const signedHook = (w: ReturnType<typeof world>) => {
    const p = w.gateway.pay(null);
    const h = w.gateway.webhook("payment.captured", p.id);
    return { p, h, headers: { "x-razorpay-signature": h.signature, "x-razorpay-event-id": h.eventId } };
  };

  it("stores a signed event and answers 200, with no cookie and no origin check", async () => {
    const w = world({ svc_store_payment_event: { json: { stored: true } } });
    const { p, h, headers } = signedHook(w);
    expect((await hook(request(h.rawBody, headers))).status).toBe(200);
    expect(JSON.parse(w.called("svc_store_payment_event")[0]!.body)).toEqual({ p_event_id: h.eventId, p_payment_ref: p.id });
  });

  it("is 401 for a forged one, 503 when it cannot be stored, and 413 when it is too big", async () => {
    const w = world({ svc_store_payment_event: { status: 500, json: { message: "no" } } });
    const { h, headers } = signedHook(w);
    expect((await hook(request(h.rawBody, { ...headers, "x-razorpay-signature": "0".repeat(64) }))).status).toBe(401);
    expect((await hook(request(h.rawBody, { "x-razorpay-event-id": h.eventId }))).status).toBe(401);
    expect(w.called("svc_store_payment_event")).toEqual([]);
    expect((await hook(request(h.rawBody, headers))).status).toBe(503);
    expect((await hook(request("x".repeat(256 * 1024 + 1), headers))).status).toBe(413);
  });

  it("is 503 while no gateway is set, or set wrongly", async () => {
    const w = world({});
    vi.stubEnv("PAYMENT_GATEWAY", "none");
    expect((await hook(request("{}", {}))).status).toBe(503);
    vi.stubEnv("PAYMENT_GATEWAY", "razorpay");
    expect((await hook(request("{}", {}))).status).toBe(503);
    expect(w.db.calls).toEqual([]);
  });
});
