import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The payment jobs as the worker service starts them: off unless a gateway is configured, and a wrong setting stops the worker.
let events: string[] = [];
const push = (event: string) => void events.push(event);
vi.mock("@newage/core/observability-node", () => ({ initServerObservability: () => ({ log: { info: push, error: push }, flush: async () => undefined }) }));
vi.mock("./audit-ship", () => ({ auditShipper: async () => null, startAuditShipper: () => undefined }));

const argv = process.argv;
let claims = 0;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  events = [];
  claims = 0;
  process.argv = argv.slice(0, 2);
  vi.stubEnv("MESSAGING_PROVIDER", "none");
  vi.stubEnv("SUPABASE_URL", "https://db.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", randomBytes(16).toString("hex"));
  vi.stubEnv("SESSION_SECRET", randomBytes(16).toString("hex"));
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/svc_claim_payment_events")) claims += 1;
    if (url.endsWith("/svc_reconcile_due")) return Response.json({ on: false, days: [] });
    if (url.endsWith("/svc_run_assignment")) return Response.json(0);
    return Response.json([]);
  });
});
afterEach(() => {
  process.argv = argv;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("says payments are off and asks for nothing while no gateway is set", async () => {
  vi.stubEnv("PAYMENT_GATEWAY", "none");
  await import("./index");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(events).toContain("payments.off");
  expect(claims).toBe(0);
});

it("runs the event pass every 30 seconds with the local gateway", async () => {
  vi.stubEnv("PAYMENT_GATEWAY", "local");
  vi.stubEnv("APP_ENV", "test");
  vi.stubEnv("PAYMENT_GATEWAY_URL", "http://127.0.0.1:1");
  await import("./index");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(claims).toBe(3);
  expect(events).not.toContain("payments.off");
});

it("stops the worker on a wrong setting", async () => {
  vi.stubEnv("PAYMENT_GATEWAY", "razorpay");
  vi.stubEnv("APP_ENV", "test");
  const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
  await import("./index");
  await vi.advanceTimersByTimeAsync(0);
  expect(events).toContain("payments.config_invalid");
  expect(exit).toHaveBeenCalledWith(1);
  exit.mockRestore();
});

it("runs holds out and checks the seats with no gateway set", async () => {
  vi.stubEnv("PAYMENT_GATEWAY", "none");
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url.split("/rpc/")[1] ?? url);
    return Response.json(url.endsWith("/svc_expire_holds") ? { released: 0, promoted: 0 } : url.endsWith("/svc_reconcile_due") ? { on: false, days: [] } : []);
  });
  await import("./index");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked.filter((f) => f === "svc_expire_holds")).toHaveLength(2);
  expect(asked).toContain("svc_check_seats");
});
