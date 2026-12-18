import { describe, expect, it } from "vitest";
import { TurnstileVerifier } from "./captcha";

const reply = (body: unknown, status = 200) => async (_url: string | URL | Request, init?: RequestInit) => {
  calls.push({ body: String(init?.body) });
  return new Response(JSON.stringify(body), { status });
};
const calls: { body: string }[] = [];

describe("TurnstileVerifier", () => {
  it("posts the secret, token and address to siteverify and accepts success", async () => {
    calls.length = 0;
    const v = new TurnstileVerifier({ secret: "s3", fetch: reply({ success: true }) });
    expect(await v.verify("tok", "203.0.113.9")).toBe(true);
    const form = new URLSearchParams(calls[0]?.body);
    expect([form.get("secret"), form.get("response"), form.get("remoteip")]).toEqual(["s3", "tok", "203.0.113.9"]);
  });
  it("refuses an empty token without asking Cloudflare", async () => {
    calls.length = 0;
    const v = new TurnstileVerifier({ secret: "s", fetch: reply({ success: true }) });
    expect(await v.verify("", null)).toBe(false);
    expect(await v.verify("   ", null)).toBe(false);
    expect(calls).toHaveLength(0);
  });
  it("refuses a rejected token, a bad status and a malformed answer", async () => {
    expect(await new TurnstileVerifier({ secret: "s", fetch: reply({ success: false, "error-codes": ["invalid-input-response"] }) }).verify("t", null)).toBe(false);
    expect(await new TurnstileVerifier({ secret: "s", fetch: reply({ success: true }, 500) }).verify("t", null)).toBe(false);
    expect(await new TurnstileVerifier({ secret: "s", fetch: reply("nonsense") }).verify("t", null)).toBe(false);
  });
  it("fails closed when Cloudflare cannot be reached", async () => {
    const v = new TurnstileVerifier({ secret: "s", fetch: async () => { throw new Error("offline"); } });
    expect(await v.verify("t", null)).toBe(false);
  });
});
