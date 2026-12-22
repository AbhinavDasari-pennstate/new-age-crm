import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The document scan as the worker service runs it. The logger is the real one, which drops a field that is not on its list and
// marks the line with how many it dropped: a count logged under a wrong name fails here instead of vanishing.
let lines: { event: string; level: string; [field: string]: unknown }[] = [];
vi.mock("@newage/core/observability-node", async () => {
  const { createLogger } = await import("@newage/core/observability");
  return { initServerObservability: () => ({ log: createLogger({ sink: (l) => void lines.push(JSON.parse(l)) }) }) };
});
// Staging and production also ship the audit log, which has its own tests (audit-ship.test.ts) and would call AWS here.
vi.mock("./audit-ship", () => ({ auditShipper: async () => null, startAuditShipper: () => undefined }));

const argv = process.argv;
let dir = "";
let scans = 0;
let answer: () => Response;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  lines = [];
  scans = 0;
  answer = () => Response.json([]);
  dir = mkdtempSync(join(tmpdir(), "newage-worker-documents-"));
  process.argv = argv.slice(0, 2);
  vi.stubEnv("MESSAGING_PROVIDER", "none");
  vi.stubEnv("SUPABASE_URL", "https://db.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
  vi.stubEnv("DOCUMENT_STORE_DIR", dir);
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/svc_documents_to_scan")) {
      scans += 1;
      return answer();
    }
    if (url.endsWith("/svc_run_assignment")) return Response.json(0);
    return Response.json([]);
  });
});
afterEach(() => {
  process.argv = argv;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

const said = () => lines.filter((l) => l.event.startsWith("documents."));

it.each(["staging", "production", ""])("says once that documents are off when APP_ENV is '%s', and asks for nothing", async (appEnv) => {
  vi.stubEnv("APP_ENV", appEnv);
  await import("./index");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(said().map((l) => l.event)).toEqual(["documents.off"]);
  expect(scans).toBe(0);
});

it("scans at the start and every ten seconds, and is quiet while nothing happens", async () => {
  vi.stubEnv("APP_ENV", "test");
  await import("./index");
  await vi.advanceTimersByTimeAsync(9_999);
  expect(scans).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(scans).toBe(2);
  expect(said()).toEqual([]);
});

it("logs the counts of a pass that did something, and a pass that failed", async () => {
  vi.stubEnv("APP_ENV", "test");
  const id = "00000000-0000-4000-8000-000000000001";
  // A file the store does not hold: recorded as missing. It waited more than an hour and is done now, so it is not late.
  answer = () => Response.json([{ id, key: `quarantine/${id}`, sha256: "0".repeat(64), size_bytes: 1, content_type: "application/pdf", waiting_seconds: 9000 }]);
  await import("./index");
  await vi.advanceTimersByTimeAsync(0);
  await vi.waitFor(() => expect(said()).toHaveLength(1));
  expect(said()[0]).toMatchObject({ event: "documents.scan_done", clean: 0, infected: 0, refused: 0, errored: 1, waiting: 0, failed: 0, deleted: 0 });
  expect(said()[0]).not.toHaveProperty("dropped");
  expect(JSON.stringify(said())).not.toContain(id);
  lines = [];
  answer = () => Response.json({ message: "secret detail" }, { status: 500 });
  await vi.advanceTimersByTimeAsync(10_000);
  await vi.waitFor(() => expect(said()).toHaveLength(1));
  expect(said()[0]).toMatchObject({ event: "documents.scan_failed", level: "error" });
  expect(JSON.stringify(said())).not.toContain("secret detail");
});
