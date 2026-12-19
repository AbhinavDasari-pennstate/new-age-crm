import { afterEach, describe, expect, it, vi } from "vitest";
import { importsOn } from "./import-store";

afterEach(() => vi.unstubAllEnvs());

describe("importsOn", () => {
  it("is on where the file store is a folder (dev, test) and off where S3 is not wired (staging, production)", () => {
    vi.stubEnv("APP_ENV", "test");
    vi.stubEnv("IMPORT_STORE_DIR", "/tmp/newage-imports-on-test");
    expect(importsOn()).toBe(true);
    vi.stubEnv("APP_ENV", "staging");
    expect(importsOn()).toBe(false);
    vi.stubEnv("APP_ENV", "production");
    expect(importsOn()).toBe(false);
  });
});
