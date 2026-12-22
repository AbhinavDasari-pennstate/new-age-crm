import { execFile } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { startFakeGlitchtip } from "./fake-glitchtip";

// R1-M2 follow-up 15 (decided 2026-12-22): a worker that has an unhandled rejection logs it, class only, and ends non-zero so ECS
// starts a new one. A web request is caught by its route, so the web server only logs and carries on.
const ROOT = path.resolve(__dirname, "../../../..");
const FIXTURE = path.join(__dirname, "fixtures/reject.ts");
const PERSON = "Asha Rao 9876543210 asha@example.com service-key-abc123";

function run(service: "web" | "worker", env: Record<string, string> = {}): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, ["--import", "tsx", FIXTURE, service], { cwd: ROOT, env: { ...process.env, ...env, PII_PAYLOAD: PERSON }, timeout: 45_000 }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : -1) : 0, out: `${stdout}\n${stderr}` });
    });
  });
}

const clean = (text: string): void => {
  for (const part of ["Asha", "9876543210", "asha@example.com", "service-key-abc123"]) expect(text).not.toContain(part);
};

describe("an unhandled rejection", () => {
  it("ends the worker with a non-zero code, after one log line that names the class and nothing of the person", async () => {
    const r = await run("worker");
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('"process.unhandled_rejection"');
    expect(r.out).toContain("RangeError");
    clean(r.out);
  }, 60_000);

  it("tells the error tracker before the worker ends", async () => {
    const fake = await startFakeGlitchtip();
    try {
      const r = await run("worker", { GLITCHTIP_DSN: fake.dsn });
      expect(r.code, r.out).toBe(1);
      expect(fake.events()).toHaveLength(1);
      clean(fake.envelopes().map((e) => e.raw).join("\n"));
    } finally {
      await fake.stop();
    }
  }, 60_000);

  it("does not end the web server", async () => {
    const r = await run("web");
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('"process.unhandled_rejection"');
    clean(r.out);
  }, 60_000);
});
