import { kmsApi } from "@newage/core/aws";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfigError, type EnquiryConfig } from "./config";
import { contactProtector } from "./contact-crypto";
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

const cfg = (over: Partial<EnquiryConfig>) => ({ appEnv: "production", collegeSlug: "stjohns", sessionSecret: "enquiry-test-session-secret-012345", ...over }) as EnquiryConfig;

describe("contactProtector (the public enquiry)", () => {
  it.each(["staging", "production"] as const)("takes its keys from KMS in %s", async (appEnv) => {
    const kms = fakeKms();
    vi.mocked(kmsApi).mockResolvedValueOnce(kms.api);
    const protector = await contactProtector(cfg({ appEnv, blindIndexWrapped: await kms.wrappedFor("stjohns") }));
    expect(protector).toBeDefined();
    expect(new Set(kms.keyIds)).toEqual(new Set([`alias/newage-stjohns-${appEnv}`]));
  });

  it("refuses without its AWS setting, naming it", async () => {
    vi.stubEnv("AWS_REGION", "");
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const refused = contactProtector(cfg({ collegeSlug: "other", blindIndexWrapped: Buffer.alloc(60, 1).toString("base64") }));
    await expect(refused).rejects.toThrow(ConfigError);
    await expect(refused).rejects.toThrow("Missing configuration: AWS_REGION");
  });
});
