import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { BlindIndexer } from "../crypto/contact";
import { KmsKeyProvider, LocalKeyProvider, type AppEnv, type KmsApi } from "../crypto/keys";
import { contactKeys, messagingMode, messagingOn, messagingRuntime, MessagingConfigError } from "./runtime";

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

// Stands in for KMS: a data key of its own, handed back only for the context it was made under.
function fakeKms(): KmsApi {
  const keys = new Map<string, Buffer>();
  const at = (context: Record<string, string>, wrapped: Uint8Array) => `${context.college}|${context.purpose}|${Buffer.from(wrapped).toString("base64")}`;
  return {
    async generateDataKey({ context }) {
      const plaintext = randomBytes(32);
      const ciphertext = randomBytes(64);
      keys.set(at(context, ciphertext), plaintext);
      return { plaintext, ciphertext };
    },
    async decrypt({ context, ciphertext }) {
      const found = keys.get(at(context, ciphertext));
      if (!found) throw new Error("no such key");
      return found;
    },
  };
}

describe("where the contact keys come from", () => {
  it.each(["staging", "production"])("is KMS on %s: a blind indexer works, and the session secret plays no part", async (APP_ENV) => {
    const kms = fakeKms();
    const made = await kms.generateDataKey({ keyId: "k", context: { college: "demo", purpose: "blind-index" } });
    const provider = await contactKeys({ APP_ENV, AWS_REGION: "ap-south-1" }, session, async () => kms);
    const bidx = await BlindIndexer.fromWrapped(provider, "demo", Buffer.from(made.ciphertext));
    expect(provider).toBeInstanceOf(KmsKeyProvider);
    const direct = await BlindIndexer.fromWrapped(new KmsKeyProvider(kms, APP_ENV as AppEnv), "demo", Buffer.from(made.ciphertext));
    expect(bidx.phone("9876543210")).toBe(direct.phone("9876543210"));
    // A key wrapped under the local root means nothing to KMS.
    const local = new LocalKeyProvider(createHmac("sha256", session).update("local-contact-root").digest());
    const wrapped = (await local.generateDataKey({ college: "demo", purpose: "blind-index" })).wrapped;
    await expect(provider.decryptDataKey(wrapped, { college: "demo", purpose: "blind-index" })).rejects.toThrow(MessagingConfigError);
  });

  it.each(["staging", "production"])("refuses %s without AWS_REGION, or in another region, by name, even with a session secret to hand", async (APP_ENV) => {
    for (const AWS_REGION of [undefined, "", "us-east-1"]) {
      const err = await contactKeys({ APP_ENV, ...(AWS_REGION === undefined ? {} : { AWS_REGION }) }, session).catch((x: unknown) => x);
      expect(err, String(AWS_REGION)).toBeInstanceOf(MessagingConfigError);
      expect((err as Error).message).toContain("AWS_REGION");
    }
  });

  it("is the local root in dev and test, and no KMS client is ever built there", async () => {
    const kms = vi.fn(async () => fakeKms());
    for (const APP_ENV of ["dev", "test"]) {
      expect(await contactKeys({ APP_ENV, AWS_REGION: "ap-south-1" }, session, kms)).toBeInstanceOf(LocalKeyProvider);
    }
    expect(kms).not.toHaveBeenCalled();
  });

  it("says one sentence of ours when KMS refuses, and nothing AWS wrote", async () => {
    const refuse = async (): Promise<never> => {
      throw new Error("AccessDeniedException: arn:aws:iam::111111111111:role/x may not kms:Decrypt");
    };
    const provider = await contactKeys({ APP_ENV: "production", AWS_REGION: "ap-south-1" }, session, async () => ({ generateDataKey: refuse, decrypt: refuse }));
    for (const call of [provider.generateDataKey({ college: "demo", purpose: "field-encryption" }), provider.decryptDataKey(Buffer.alloc(8), { college: "demo", purpose: "blind-index" })]) {
      const err = await call.catch((x: unknown) => x);
      expect(err).toBeInstanceOf(MessagingConfigError);
      expect((err as Error).message).toBe("The key service (KMS) refused or could not be reached");
      expect((err as Error).cause).toBeUndefined();
    }
  });

  it("is not reused after the region changes", async () => {
    const e = await good();
    expect(messagingRuntime(e)).toBe(messagingRuntime(e));
    expect(messagingRuntime(e)).not.toBe(messagingRuntime({ ...e, AWS_REGION: "ap-south-1" }));
  });
});
