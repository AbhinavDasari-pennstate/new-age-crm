import { describe, expect, it } from "vitest";
import { FakeAuthBackend, FakeCaptcha, InMemoryOtpGate } from "./fakes";
import { OtpService } from "./otp-service";

function setup() {
  let t = Date.parse("2027-01-01T00:00:00Z");
  const clock = { now: () => t, advance: (ms: number) => { t += ms; } };
  const captcha = new FakeCaptcha();
  const gate = new InMemoryOtpGate(clock.now);
  const auth = new FakeAuthBackend();
  const service = new OtpService({ captcha, gate, auth, hashSecret: "test-secret" });
  return { clock, captcha, gate, auth, service };
}
const req = (over: Partial<Parameters<OtpService["requestOtp"]>[0]> = {}) => ({
  channel: "sms" as const, identifier: "98765 43210", ip: "203.0.113.9", captchaToken: "valid-captcha", ...over,
});

describe("requestOtp", () => {
  it("sends a code to the normalised number after the captcha and the gate agree", async () => {
    const s = setup();
    expect(await s.service.requestOtp(req())).toEqual({ ok: true });
    expect(s.auth.sent).toEqual([{ channel: "sms", identifier: "+919876543210" }]);
    expect(s.captcha.calls).toEqual([{ token: "valid-captcha", ip: "203.0.113.9" }]);
  });

  it("refuses a missing Turnstile token and sends nothing, asks nothing", async () => {
    const s = setup();
    for (const captchaToken of [undefined, "", "   "]) {
      expect(await s.service.requestOtp(req({ captchaToken }))).toEqual({ ok: false, reason: "captcha_required" });
    }
    expect(s.auth.sent).toEqual([]);
    expect(s.captcha.calls).toEqual([]);
  });

  it("refuses a Turnstile token that does not verify, before the limits count it", async () => {
    const s = setup();
    expect(await s.service.requestOtp(req({ captchaToken: "forged" }))).toEqual({ ok: false, reason: "captcha_failed" });
    expect(s.auth.sent).toEqual([]);
    expect(await s.service.requestOtp(req())).toEqual({ ok: true }); // the failed attempt used no allowance
  });

  it("refuses an identifier that is not an Indian mobile number or an address", async () => {
    const s = setup();
    expect(await s.service.requestOtp(req({ identifier: "12345" }))).toEqual({ ok: false, reason: "invalid_identifier" });
    expect(await s.service.requestOtp(req({ channel: "email", identifier: "nope" }))).toEqual({ ok: false, reason: "invalid_identifier" });
    expect(s.captcha.calls).toEqual([]);
  });

  it("refuses requests past the per-phone limit, whatever way the number is written", async () => {
    const s = setup();
    const spellings = ["98765 43210", "+91 98765 43210", "098765 43210", "919876543210", "+91-9876543210"];
    for (const identifier of spellings) {
      expect(await s.service.requestOtp(req({ identifier, ip: `203.0.113.${spellings.indexOf(identifier)}` }))).toEqual({ ok: true });
      s.clock.advance(40_000);
    }
    const sixth = await s.service.requestOtp(req({ identifier: "9876543210", ip: "203.0.113.50" }));
    expect(sixth).toMatchObject({ ok: false, reason: "rate_limited" });
    expect((sixth as { retryAfterSeconds: number }).retryAfterSeconds).toBeGreaterThan(0);
    expect(s.auth.sent).toHaveLength(5);
  });

  it("refuses requests past the per-address limit, for any number", async () => {
    const s = setup();
    for (let i = 0; i < 30; i++) {
      expect(await s.service.requestOtp(req({ identifier: `9${String(100000000 + i)}` }))).toEqual({ ok: true });
    }
    expect(await s.service.requestOtp(req({ identifier: "9300000000" }))).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(await s.service.requestOtp(req({ identifier: "9300000000", ip: "198.51.100.7" }))).toEqual({ ok: true });
    expect(s.auth.sent).toHaveLength(31);
  });

  it("refuses an immediate repeat as a cooldown", async () => {
    const s = setup();
    await s.service.requestOtp(req());
    expect(await s.service.requestOtp(req())).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("answers a locked identifier as locked", async () => {
    const s = setup();
    await s.service.requestOtp(req());
    for (let i = 0; i < 5; i++) await s.service.verifyOtp({ channel: "sms", identifier: "98765 43210", code: "000000" });
    s.clock.advance(60_000);
    expect(await s.service.requestOtp(req())).toMatchObject({ ok: false, reason: "locked" });
  });

  it("works the same way by email, lower-cased", async () => {
    const s = setup();
    expect(await s.service.requestOtp(req({ channel: "email", identifier: " Asha@Example.COM " }))).toEqual({ ok: true });
    expect(s.auth.sent).toEqual([{ channel: "email", identifier: "asha@example.com" }]);
  });

  it("stores and passes on hashes, never the number", async () => {
    const s = setup();
    await s.service.requestOtp(req());
    const hashed = JSON.stringify(s.gate);
    expect(hashed).not.toContain("9876543210");
    expect(hashed).not.toContain("203.0.113.9");
  });
});

describe("verifyOtp", () => {
  const ask = async (s: ReturnType<typeof setup>) => { await s.service.requestOtp(req()); s.clock.advance(1_000); };
  const verify = (s: ReturnType<typeof setup>, code: string) => s.service.verifyOtp({ channel: "sms", identifier: "98765 43210", code });

  it("signs in with the right code", async () => {
    const s = setup();
    await ask(s);
    const r = await verify(s, "123456");
    expect(r).toMatchObject({ ok: true, session: { userId: "user-+919876543210" } });
  });

  it("refuses a wrong code and locks after five, even for the right code afterwards", async () => {
    const s = setup();
    await ask(s);
    for (let i = 0; i < 4; i++) expect(await verify(s, "000000")).toEqual({ ok: false, reason: "invalid" });
    expect(await verify(s, "000000")).toMatchObject({ ok: false, reason: "locked" });
    expect(await verify(s, "123456")).toMatchObject({ ok: false, reason: "locked" });
  });

  it("frees the identifier after the lockout, and a right code clears the count", async () => {
    const s = setup();
    await ask(s);
    for (let i = 0; i < 5; i++) await verify(s, "000000");
    s.clock.advance(31 * 60_000);
    expect(await verify(s, "123456")).toMatchObject({ ok: true });
    for (let i = 0; i < 4; i++) expect(await verify(s, "000000")).toEqual({ ok: false, reason: "invalid" });
  });

  it("refuses an identifier that is not valid", async () => {
    const s = setup();
    expect(await s.service.verifyOtp({ channel: "sms", identifier: "12", code: "123456" })).toEqual({ ok: false, reason: "invalid" });
  });
});
