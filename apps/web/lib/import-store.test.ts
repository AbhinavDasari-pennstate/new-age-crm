import { importS3 } from "@newage/core/aws";
import type { S3Like } from "@newage/core/imports";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfigError } from "./config";
import { importsOn, importStore } from "./import-store";

vi.mock("@newage/core/aws", async (original) => {
  const real = await original<typeof import("@newage/core/aws")>();
  return { ...real, importS3: vi.fn(real.importS3) };
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("importStore", () => {
  it.each(["dev", "test"])("is a folder in %s, and never asks for S3", (appEnv) => {
    vi.stubEnv("APP_ENV", appEnv);
    vi.stubEnv("IMPORT_STORE_DIR", "/tmp/newage-imports-on-test");
    expect(importsOn()).toBe(true);
    expect(importS3).not.toHaveBeenCalled();
  });

  it.each(["staging", "production"])("is the documents bucket in %s", async (appEnv) => {
    vi.stubEnv("APP_ENV", appEnv);
    vi.stubEnv("AWS_REGION", "ap-south-1");
    vi.stubEnv("DOCUMENTS_BUCKET", `docs-${appEnv}`);
    const put: [string, Uint8Array][] = [];
    const s3: S3Like = { putObject: async (k, b) => void put.push([k, b]), getObject: async () => null, deleteObject: async () => {}, listObjects: async () => [] };
    vi.mocked(importS3).mockReturnValueOnce(s3);
    expect(importsOn()).toBe(true);
    await importStore().put("imports/r/source", Uint8Array.from([1]));
    expect(put).toEqual([["imports/r/source", Uint8Array.from([1])]]);
    expect(importS3).toHaveBeenCalledTimes(1);
    expect(vi.mocked(importS3).mock.calls[0]?.[0]).toMatchObject({ DOCUMENTS_BUCKET: `docs-${appEnv}` });
  });

  it("is off on production without the bucket, and names the setting in the error and the log", () => {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("AWS_REGION", "ap-south-1");
    vi.stubEnv("DOCUMENTS_BUCKET", "");
    const lines: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((line) => (lines.push(String(line)), true));
    expect(importsOn()).toBe(false);
    expect(() => importStore()).toThrow(ConfigError);
    expect(() => importStore()).toThrow("Missing configuration: DOCUMENTS_BUCKET");
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({ event: "aws.config_invalid", errorCode: "DOCUMENTS_BUCKET" });
  });

  it("is off where the server does not say which environment it is (a preview)", () => {
    for (const appEnv of ["", "preview"]) {
      vi.stubEnv("APP_ENV", appEnv);
      expect(importsOn()).toBe(false);
    }
    expect(importS3).not.toHaveBeenCalled();
  });
});
