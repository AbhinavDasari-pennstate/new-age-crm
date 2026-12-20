import { verhoeffCheckDigit } from "@newage/core/aadhaar";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cryptoEnv, ENV } from "./test-support";
import { openRequestText, sealRequestText } from "./privacy-crypto";

const LEAD = "33333333-3333-4333-8333-333333333333";

beforeEach(async () => {
  for (const [k, v] of Object.entries({ ...ENV, ...(await cryptoEnv()) })) vi.stubEnv(k, v);
});
afterEach(() => vi.unstubAllEnvs());

describe("the words of a privacy request", () => {
  it("are kept encrypted for the profile, and an Aadhaar number in them is replaced first (blueprint C-4)", async () => {
    const n = "23456789012" + verhoeffCheckDigit("23456789012");
    const sealed = await sealRequestText(LEAD, `Please correct my record. My Aadhaar is ${n.slice(0, 4)}-${n.slice(4, 8)}-${n.slice(8)}.`);
    expect(sealed).toMatch(/^\\x[0-9a-f]+$/);
    expect(await openRequestText(LEAD, sealed)).toBe("Please correct my record. My Aadhaar is [Aadhaar removed].");
  });
  it("send nothing for empty text", async () => {
    expect(await sealRequestText(LEAD, "   ")).toBeNull();
  });
});
