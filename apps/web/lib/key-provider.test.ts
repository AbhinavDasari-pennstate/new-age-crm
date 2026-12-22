import { kmsApi } from "@newage/core/aws";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigError } from "./config";
import { keyProvider } from "./key-provider";
import { fakeKms, kmsRefusal } from "./test-support";

vi.mock("@newage/core/aws", async (original) => {
  const real = await original<typeof import("@newage/core/aws")>();
  return { ...real, kmsApi: vi.fn(real.kmsApi) };
});

let lines: string[] = [];
beforeEach(() => {
  lines = [];
  vi.spyOn(process.stdout, "write").mockImplementation((line) => (lines.push(String(line)), true));
});
afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const ctx = { college: "stjohns", purpose: "field-encryption" } as const;

// A KMS refusal or outage is not a fault of ours to answer with a 500: the pages have a notice for keys they cannot use. The error tracker
// keeps the message of a ConfigError, so it is a sentence of ours and nothing AWS wrote.
describe("a KMS call that fails in staging or production", () => {
  it.each(["generateDataKey", "decrypt"] as const)("%s throws a ConfigError with our sentence and logs the error's class and code only", async (call) => {
    const kms = fakeKms();
    vi.mocked(kmsApi).mockResolvedValueOnce({ ...kms.api, [call]: async () => Promise.reject(kmsRefusal()) });
    const provider = await keyProvider("production", undefined);
    const failed = call === "decrypt" ? provider.decryptDataKey(Buffer.alloc(60, 1), ctx) : provider.generateDataKey(ctx);
    const e = await failed.then(() => null, (x: unknown) => x as Error);
    expect(e).toBeInstanceOf(ConfigError);
    expect(e?.message).toBe("The key service (KMS) refused or could not be reached");
    expect(e?.cause).toBeUndefined();
    expect(lines.map((l) => JSON.parse(l))).toEqual([expect.objectContaining({ level: "error", event: "aws.kms_failed", errorName: "AccessDeniedException", errorCode: "ECONNRESET" })]);
    expect(lines.join("")).not.toMatch(/arn:|not authorized|123456789012/);
  });
});
