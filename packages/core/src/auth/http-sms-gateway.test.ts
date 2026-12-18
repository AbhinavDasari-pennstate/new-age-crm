import { describe, expect, it } from "vitest";
import { HttpSmsGateway } from "./http-sms-gateway";

const msg = { to: "+919876543210", senderId: "NWAGEC", templateId: "T1", text: "123456 is your code." };

describe("HttpSmsGateway", () => {
  it("posts the DLT fields as JSON with the key and returns the provider's message id", async () => {
    let seen: { url: string; headers: Record<string, string>; body: unknown } | undefined;
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      seen = { url: String(url), headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])), body: JSON.parse(String(init?.body)) };
      return new Response(JSON.stringify({ id: "m-77" }), { status: 202 });
    }) as typeof fetch;
    const gw = new HttpSmsGateway({ url: "https://sms.test/send", apiKey: "K", fetch: fetchFn });
    expect(await gw.send(msg)).toEqual({ id: "m-77" });
    expect(seen).toEqual({ url: "https://sms.test/send", headers: { "content-type": "application/json", authorization: "Bearer K" }, body: msg });
  });
  it("throws when the gateway refuses, without echoing the message", async () => {
    const gw = new HttpSmsGateway({ url: "https://sms.test/send", apiKey: "K", fetch: (async () => new Response("template mismatch", { status: 400 })) as typeof fetch });
    const err = (await gw.send(msg).then(() => null, (e: unknown) => e)) as Error;
    expect(err.message).toBe("The SMS gateway answered 400");
    expect(err.message).not.toContain("123456");
  });
});
