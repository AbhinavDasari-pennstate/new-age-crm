import { createHmac, randomBytes } from "node:crypto";
import { OtpService, PostgrestOtpGate, hashIdentifier, hashIp } from "@newage/core/auth";
import { FakeAuthBackend, FakeCaptcha } from "@newage/core/auth-fakes";
import { describe, expect, it } from "vitest";

// The OTP abuse limits against the real database (blueprint 5, roadmap R1-M5): the counters live in Postgres and
// are reached only with the service key, through api.svc_otp_*. Needs the same local stack as the PostgREST probe;
// the postgrest-probe CI job starts one. The limits are counted per run by fresh random keys, so a rerun is clean.
const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Run \`supabase start\` and export its status (see the postgrest-probe job in .github/workflows/ci.yml).`);
  return v;
};
const apiUrl = need("PROBE_API_URL").replace(/\/$/, "");
const anonKey = need("PROBE_ANON_KEY");
const jwtSecret = need("PROBE_JWT_SECRET");

const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString("base64url");
function mint(claims: Record<string, unknown>): string {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64(claims);
  return `${head}.${body}.${createHmac("sha256", jwtSecret).update(`${head}.${body}`).digest("base64url")}`;
}
const now = Math.floor(Date.now() / 1000);
const serviceKey = mint({ aud: "authenticated", role: "service_role", iat: now, exp: now + 600 });
const userToken = mint({ aud: "authenticated", role: "authenticated", sub: "00000000-0000-4000-8000-0000000000e1", aal: "aal2", iat: now, exp: now + 600 });

const gate = new PostgrestOtpGate({ baseUrl: apiUrl, serviceKey });
const hex = (): string => randomBytes(32).toString("hex");
const SECRET = randomBytes(24).toString("hex");

async function rpcAs(token: string, name: string, args: Record<string, unknown>): Promise<number> {
  const res = await fetch(`${apiUrl}/rest/v1/rpc/${name}`, { method: "POST", headers: { apikey: anonKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  return res.status;
}

describe("OTP limits in Postgres, through PostgREST", () => {
  it("lets a first request through and refuses the same number straight after (cooldown)", async () => {
    const id = hex();
    const ip = hex();
    const first = await gate.gate("sms", id, ip);
    expect(first).toMatchObject({ allowed: true });
    const second = await gate.gate("sms", id, hex());
    expect(second).toMatchObject({ allowed: false, reason: "cooldown" });
    expect((second as { retryAfterSeconds: number }).retryAfterSeconds).toBeGreaterThan(0);
    expect((second as { retryAfterSeconds: number }).retryAfterSeconds).toBeLessThanOrEqual(30);
  });

  it("refuses the 31st request in an hour from one address, however many numbers it tries", async () => {
    const ip = hex();
    const results = [];
    for (let i = 0; i < 31; i++) results.push(await gate.gate("sms", hex(), ip));
    expect(results.slice(0, 30).every((r) => r.allowed)).toBe(true);
    expect(results[30]).toMatchObject({ allowed: false, reason: "ip_limit" });
  });

  it("spends a ticket once, and only for the number the request was for", async () => {
    const id = hex();
    expect(await gate.consume("sms", id)).toBe(false);
    expect(await gate.gate("sms", id, hex())).toMatchObject({ allowed: true });
    expect(await gate.consume("sms", hex())).toBe(false);
    expect(await gate.consume("sms", id)).toBe(true);
    expect(await gate.consume("sms", id)).toBe(false);
  });

  it("locks a number after five wrong codes and keeps it locked even for the right one", async () => {
    const id = hex();
    for (let i = 0; i < 4; i++) expect(await gate.recordVerify(id, false)).toEqual({ locked: false });
    expect(await gate.recordVerify(id, false)).toMatchObject({ locked: true });
    expect(await gate.verifyStatus(id)).toMatchObject({ locked: true });
    expect(await gate.recordVerify(id, true)).toMatchObject({ locked: true });
  });

  it("is out of reach of the browser: the public key and a signed-in user cannot call it", async () => {
    for (const token of [anonKey, userToken]) {
      for (const [name, args] of [
        ["svc_otp_gate", { p_channel: "sms", p_identifier_hash: hex(), p_ip_hash: hex() }],
        ["svc_otp_consume", { p_channel: "sms", p_identifier_hash: hex() }],
        ["svc_otp_verify_status", { p_identifier_hash: hex() }],
        ["svc_otp_record_verify", { p_identifier_hash: hex(), p_success: false }],
        ["svc_otp_mark_whatsapp", { p_identifier_hash: hex() }],
        ["svc_otp_via", { p_identifier_hash: hex() }],
        ["svc_otp_purge", {}],
      ] as const) {
        const status = await rpcAs(token, name, args);
        expect([401, 403, 404], `${name} answered ${status}`).toContain(status);
      }
    }
  });

  it("refuses an unknown channel or an empty key instead of counting it", async () => {
    expect(await rpcAs(serviceKey, "svc_otp_gate", { p_channel: "fax", p_identifier_hash: hex(), p_ip_hash: hex() })).toBeGreaterThanOrEqual(400);
    expect(await rpcAs(serviceKey, "svc_otp_gate", { p_channel: "sms", p_identifier_hash: "", p_ip_hash: hex() })).toBeGreaterThanOrEqual(400);
    expect(await rpcAs(serviceKey, "svc_otp_gate", { p_channel: "sms", p_identifier_hash: hex(), p_ip_hash: "" })).toBeGreaterThanOrEqual(400);
  });
});

describe("the sign-in service over the real counters", () => {
  const service = new OtpService({ captcha: new FakeCaptcha("valid-captcha"), gate, auth: new FakeAuthBackend(), hashSecret: SECRET });
  const phone = (): string => `+91${9000000000 + Math.floor(Math.random() * 99999999)}`;

  it("refuses a request with no Turnstile token, and counts nothing for it", async () => {
    const number = phone();
    expect(await service.requestOtp({ channel: "sms", identifier: number, ip: "203.0.113.50" })).toEqual({ ok: false, reason: "captcha_required" });
    expect(await service.requestOtp({ channel: "sms", identifier: number, ip: "203.0.113.50", captchaToken: "wrong" })).toEqual({ ok: false, reason: "captcha_failed" });
    // The refusals above left no row behind, so this is the number's first request and is allowed.
    expect(await gate.gate("sms", hashIdentifier(SECRET, number), hashIp(SECRET, "203.0.113.50"))).toMatchObject({ allowed: true });
  });

  it("allows one request per number and refuses the next with a wait time", async () => {
    const number = phone();
    const args = { channel: "sms" as const, identifier: number, ip: "203.0.113.51", captchaToken: "valid-captcha" };
    expect(await service.requestOtp(args)).toEqual({ ok: true });
    const again = await service.requestOtp(args);
    expect(again).toMatchObject({ ok: false, reason: "rate_limited" });
    expect((again as { retryAfterSeconds: number }).retryAfterSeconds).toBeGreaterThan(0);
  });
});
