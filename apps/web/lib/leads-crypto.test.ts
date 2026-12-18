import { BlindIndexer, LocalKeyProvider, protectContact } from "@newage/core/crypto";
import { describe, expect, it } from "vitest";
import { cryptoConfig } from "./config";
import { contactCrypto } from "./leads-crypto";

const root = Buffer.alloc(32, 5);
const wrappedFor = async (college: string) => (await new LocalKeyProvider(root).generateDataKey({ college, purpose: "blind-index" })).wrapped.toString("base64");
const cfg = async (over: Record<string, string> = {}) => cryptoConfig({ APP_ENV: "test", COLLEGE_SLUG: "stjohns", BLIND_INDEX_KEY_WRAPPED: await wrappedFor("stjohns"), LOCAL_KEY_ROOT: root.toString("base64"), ...over });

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

  it("refuses to start in staging or production without a KMS client, rather than use a key next to the data", async () => {
    const c = await cfg({ APP_ENV: "production", LOCAL_KEY_ROOT: "" });
    expect(() => contactCrypto(c)).toThrow(/KMS client/);
  });

  it("fails on a wrapped key that is not this college's", async () => {
    await expect(contactCrypto(await cfg({ BLIND_INDEX_KEY_WRAPPED: await wrappedFor("another") }))).rejects.toThrow();
  });
});
