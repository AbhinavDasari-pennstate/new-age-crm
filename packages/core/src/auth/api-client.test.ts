import { describe, expect, it } from "vitest";
import { ApiError, PostgrestOtpGate, rpc } from "./api-client";

type Call = { url: string; headers: Record<string, string>; body: unknown };
function stub(answer: (c: Call) => { status?: number; json?: unknown }) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const c: Call = { url: String(url), headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const r = answer(c);
    return new Response(JSON.stringify(r.json ?? null), { status: r.status ?? 200 });
  }) as typeof fetch;
  return { calls, fetchFn };
}

describe("rpc", () => {
  it("calls the function with the caller's token and the project key", async () => {
    const { calls, fetchFn } = stub(() => ({ json: { kind: "staff" } }));
    expect(await rpc({ baseUrl: "https://x.test/", apiKey: "anon", token: "TOK", fetch: fetchFn }, "whoami", {})).toEqual({ kind: "staff" });
    expect(calls[0]?.url).toBe("https://x.test/rest/v1/rpc/whoami");
    expect(calls[0]?.headers).toMatchObject({ apikey: "anon", authorization: "Bearer TOK", "content-type": "application/json" });
  });
  it("throws an ApiError carrying the database's code and message", async () => {
    const { fetchFn } = stub(() => ({ status: 403, json: { code: "42501", message: "no_invitation" } }));
    const err = await rpc({ baseUrl: "https://x.test", apiKey: "k", token: "t", fetch: fetchFn }, "claim_staff_access", {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 403, code: "42501", message: "no_invitation" });
  });
});

describe("PostgrestOtpGate", () => {
  const cfg = (fetchFn: typeof fetch) => ({ baseUrl: "https://x.test", serviceKey: "SERVICE", fetch: fetchFn });

  it("asks the database to gate a request and maps an allowed answer", async () => {
    const { calls, fetchFn } = stub(() => ({ json: { allowed: true, ticket_id: "t1" } }));
    expect(await new PostgrestOtpGate(cfg(fetchFn)).gate("sms", "idh", "iph")).toEqual({ allowed: true, ticketId: "t1" });
    expect(calls[0]?.url).toBe("https://x.test/rest/v1/rpc/svc_otp_gate");
    expect(calls[0]?.body).toEqual({ p_channel: "sms", p_identifier_hash: "idh", p_ip_hash: "iph" });
    expect(calls[0]?.headers).toMatchObject({ apikey: "SERVICE", authorization: "Bearer SERVICE" });
  });
  it("maps a refusal", async () => {
    const { fetchFn } = stub(() => ({ json: { allowed: false, reason: "ip_limit", retry_after_seconds: 99 } }));
    expect(await new PostgrestOtpGate(cfg(fetchFn)).gate("sms", "a", "b")).toEqual({ allowed: false, reason: "ip_limit", retryAfterSeconds: 99 });
  });
  it("fails closed: an unreachable or erroring database allows nothing", async () => {
    await expect(new PostgrestOtpGate(cfg(stub(() => ({ status: 500, json: {} })).fetchFn)).gate("sms", "a", "b")).rejects.toBeInstanceOf(ApiError);
    await expect(new PostgrestOtpGate(cfg((async () => { throw new Error("down"); }) as typeof fetch)).gate("sms", "a", "b")).rejects.toThrow();
    await expect(new PostgrestOtpGate(cfg(stub(() => ({ json: { nonsense: true } })).fetchFn)).gate("sms", "a", "b")).rejects.toBeInstanceOf(ApiError);
  });
  it("consumes tickets and reads lockouts", async () => {
    const { calls, fetchFn } = stub((c) => ({ json: c.url.endsWith("svc_otp_consume") ? true : { locked: true, retry_after_seconds: 7 } }));
    const g = new PostgrestOtpGate(cfg(fetchFn));
    expect(await g.consume("sms", "h")).toBe(true);
    expect(await g.verifyStatus("h")).toEqual({ locked: true, retryAfterSeconds: 7 });
    expect(await g.recordVerify("h", false)).toEqual({ locked: true, retryAfterSeconds: 7 });
    expect(calls.map((c) => c.body)).toEqual([{ p_channel: "sms", p_identifier_hash: "h" }, { p_identifier_hash: "h" }, { p_identifier_hash: "h", p_success: false }]);
  });
  it("notes that a code went on WhatsApp and reads where the newest one went", async () => {
    const { calls, fetchFn } = stub((c) => ({ json: c.url.endsWith("svc_otp_mark_whatsapp") ? true : "whatsapp" }));
    const g = new PostgrestOtpGate(cfg(fetchFn));
    expect(await g.markWhatsApp("h")).toBe(true);
    expect(await g.via("h")).toBe("whatsapp");
    expect(calls.map((c) => [c.url.split("/").pop(), c.body])).toEqual([["svc_otp_mark_whatsapp", { p_identifier_hash: "h" }], ["svc_otp_via", { p_identifier_hash: "h" }]]);
    // Anything but "whatsapp" reads as SMS, never as an error on the sign-in screen.
    expect(await new PostgrestOtpGate(cfg(stub(() => ({ json: null })).fetchFn)).via("h")).toBeNull();
    expect(await new PostgrestOtpGate(cfg(stub(() => ({ json: "carrier-pigeon" })).fetchFn)).via("h")).toBeNull();
  });
});
