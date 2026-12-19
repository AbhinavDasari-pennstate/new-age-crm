import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { BlindIndexer } from "../crypto/contact";
import { LocalKeyProvider } from "../crypto/keys";
import { messagingMode, messagingOn, messagingRuntime, MessagingConfigError } from "./runtime";

const session = randomBytes(24).toString("hex");
async function good(over: Record<string, string> = {}): Promise<Record<string, string>> {
  const provider = new LocalKeyProvider(createHmac("sha256", session).update("local-contact-root").digest());
  const wrapped = (await provider.generateDataKey({ college: "demo", purpose: "blind-index" })).wrapped.toString("base64");
  return {
    MESSAGING_PROVIDER: "local", APP_ENV: "test", COLLEGE_SLUG: "demo", BLIND_INDEX_KEY_WRAPPED: wrapped, SESSION_SECRET: session,
    SUPABASE_URL: "http://localhost:54321", SUPABASE_SERVICE_ROLE_KEY: randomBytes(16).toString("hex"), MESSAGING_WEBHOOK_SECRET: randomBytes(24).toString("hex"), ...over,
  };
}

describe("which provider a process uses", () => {
  it("is off unless a provider is named", () => {
    expect(messagingMode({})).toBe("none");
    expect(messagingMode({ MESSAGING_PROVIDER: "" })).toBe("none");
    expect(messagingMode({ MESSAGING_PROVIDER: "none" })).toBe("none");
  });
  it("accepts the local provider in dev and test only", () => {
    expect(messagingMode({ MESSAGING_PROVIDER: "local", APP_ENV: "dev" })).toBe("local");
    expect(messagingMode({ MESSAGING_PROVIDER: "local", APP_ENV: "test" })).toBe("local");
    for (const env of ["staging", "production", undefined]) expect(() => messagingMode({ MESSAGING_PROVIDER: "local", ...(env ? { APP_ENV: env } : {}) })).toThrow(MessagingConfigError);
  });
  it("refuses every other name, in every environment: no provider is chosen yet, and a typo must not look like a setup", () => {
    for (const name of ["twilio", "gupshup", "meta", "msg91", "Local2", "off"]) {
      for (const env of ["dev", "test", "staging", "production"]) expect(() => messagingMode({ MESSAGING_PROVIDER: name, APP_ENV: env })).toThrow(/not supported/);
    }
  });
});

describe("whether sending is on, for a screen that offers it", () => {
  it("is on only for a provider that works here, and never throws", () => {
    expect(messagingOn({ MESSAGING_PROVIDER: "local", APP_ENV: "test" })).toBe(true);
    expect(messagingOn({ MESSAGING_PROVIDER: "local", APP_ENV: "dev" })).toBe(true);
  });
  it("is off when nothing is named, when local is named outside dev and test, and for a name no provider answers to", () => {
    expect(messagingOn({})).toBe(false);
    expect(messagingOn({ MESSAGING_PROVIDER: "none", APP_ENV: "dev" })).toBe(false);
    expect(messagingOn({ MESSAGING_PROVIDER: "local", APP_ENV: "production" })).toBe(false);
    expect(messagingOn({ MESSAGING_PROVIDER: "local" })).toBe(false);
    expect(messagingOn({ MESSAGING_PROVIDER: "twilio", APP_ENV: "dev" })).toBe(false);
  });
});

describe("the runtime", () => {
  it("is null when messaging is off", async () => {
    expect(await messagingRuntime({ MESSAGING_PROVIDER: "none" })).toBeNull();
  });
  it("names what is missing, never a value", async () => {
    const e = await good({ MESSAGING_WEBHOOK_SECRET: "" });
    const err = await messagingRuntime(e).catch((x: unknown) => x);
    expect(err).toBeInstanceOf(MessagingConfigError);
    expect(String((err as Error).message)).toBe("Missing configuration: MESSAGING_WEBHOOK_SECRET");
  });
  it("refuses a short webhook secret", async () => {
    await expect(messagingRuntime(await good({ MESSAGING_WEBHOOK_SECRET: "short" }))).rejects.toThrow(/at least 32/);
  });
  it("can make the withdraw link of a marketing footer when the public address is set, and only then", async () => {
    expect((await messagingRuntime(await good({ APP_URL: "https://college.example/", COLLEGE_SLUG: "demo" })))?.withdraw).toEqual({ baseUrl: "https://college.example", secret: session });
    expect((await messagingRuntime(await good({ COLLEGE_SLUG: "demo", MESSAGING_PROVIDER: "local" })))?.withdraw).toBeUndefined();
  });
  it("builds a working local runtime in test, and its blind index is the one the web app derives", async () => {
    const e = await good();
    const rt = await messagingRuntime(e);
    expect(rt?.name).toBe("local");
    expect(rt?.providers.webhooks.whatsapp).toBeDefined();
    const provider = new LocalKeyProvider(createHmac("sha256", session).update("local-contact-root").digest());
    const web = await BlindIndexer.fromWrapped(provider, "demo", Buffer.from(e.BLIND_INDEX_KEY_WRAPPED!, "base64"));
    expect(rt?.bidx.phone("9876543210")).toBe(web.phone("9876543210"));
  });
});
