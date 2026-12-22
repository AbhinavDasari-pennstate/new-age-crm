import { kmsApi } from "@newage/core/aws";
import { BlindIndexer, LocalKeyProvider, protectContact } from "@newage/core/crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfigError, cryptoConfig, localContactRoot } from "./config";
import { contactCrypto } from "./leads-crypto";
import { fakeKms } from "./test-support";

vi.mock("@newage/core/aws", async (original) => {
  const real = await original<typeof import("@newage/core/aws")>();
  return { ...real, kmsApi: vi.fn(real.kmsApi) };
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const SECRET = "leads-test-session-secret-0123456789";
const root = localContactRoot(SECRET);
const wrappedFor = async (college: string) => (await new LocalKeyProvider(root).generateDataKey({ college, purpose: "blind-index" })).wrapped.toString("base64");
const cfg = async (over: Record<string, string> = {}) => cryptoConfig({ APP_ENV: "test", COLLEGE_SLUG: "stjohns", BLIND_INDEX_KEY_WRAPPED: await wrappedFor("stjohns"), SESSION_SECRET: SECRET, ...over });

describe("contactCrypto", () => {
  it("builds the indexer and envelope for the college and protects a number", async () => {
    const c = await contactCrypto(await cfg());
    const a = await protectContact(c.env, c.bidx, "77777777-7777-4777-8777-000000000001", { phone: "98765 43210" });
    const b = await protectContact(c.env, c.bidx, "77777777-7777-4777-8777-000000000002", { phone: "+91 9876543210" });
    expect(a.leads.phone_bidx).toBe(b.leads.phone_bidx);
    expect(a.leadContact.phone_enc).not.toEqual(b.leadContact.phone_enc);
    expect(c.bidx).toBeInstanceOf(BlindIndexer);
  });

  it("keeps one instance while the settings stay the same", async () => {
    const c = await cfg();
    expect(contactCrypto(c)).toBe(contactCrypto(c));
  });

  it.each(["staging", "production"])("takes its keys from KMS in %s, under the college's alias for that environment", async (appEnv) => {
    const kms = fakeKms();
    vi.mocked(kmsApi).mockResolvedValueOnce(kms.api);
    const c = await contactCrypto(await cfg({ APP_ENV: appEnv, BLIND_INDEX_KEY_WRAPPED: await kms.wrappedFor("stjohns") }));
    const a = await protectContact(c.env, c.bidx, "77777777-7777-4777-8777-000000000001", { phone: "98765 43210" });
    expect(a.leads.phone_bidx).toBeTruthy();
    expect(kms.keyIds.length).toBeGreaterThan(0);
    expect(new Set(kms.keyIds)).toEqual(new Set([`alias/newage-stjohns-${appEnv}`]));
  });

  it("refuses in production without its AWS setting and names it in the log, rather than use a key next to the data", async () => {
    vi.stubEnv("AWS_REGION", "");
    const lines: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((line) => (lines.push(String(line)), true));
    const refused = contactCrypto(await cfg({ APP_ENV: "production", BLIND_INDEX_KEY_WRAPPED: await wrappedFor("stjohns") }));
    await expect(refused).rejects.toThrow(ConfigError);
    await expect(refused).rejects.toThrow("Missing configuration: AWS_REGION");
    expect(lines.map((l) => JSON.parse(l))).toContainEqual(expect.objectContaining({ event: "aws.config_invalid", errorCode: "AWS_REGION", level: "error" }));
  });

  it("never asks for a KMS client in dev or test", async () => {
    await contactCrypto(await cfg({ APP_ENV: "dev" }));
    expect(kmsApi).not.toHaveBeenCalled();
  });

  it("fails on a wrapped key that is not this college's", async () => {
    await expect(contactCrypto(await cfg({ BLIND_INDEX_KEY_WRAPPED: await wrappedFor("another") }))).rejects.toThrow();
  });
});
