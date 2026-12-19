import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (n === "node_modules" || n === ".next" || n === "e2e") return [];
    if (statSync(p).isDirectory()) return sources(p);
    return /\.(ts|tsx)$/.test(n) && !/\.(test|spec)\.tsx?$/.test(n) && n !== "test-support.ts" ? [p] : [];
  });

// Sign-in must reach the real services or fail. A fake that slipped into the app would pass every test and let anyone in.
describe("the app never imports a fake", () => {
  it("has no import of the auth fakes, and finds the files it is meant to check", () => {
    const files = sources(web);
    expect(files.length).toBeGreaterThan(20);
    const offenders = files.filter((f) => /auth-fakes|InMemoryOtpGate|FakeAuthBackend|FakeSmsGateway|FakeCaptcha|parent-fakes|FakeDigiLocker|enquiry-fakes|FakeContactProtector/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
