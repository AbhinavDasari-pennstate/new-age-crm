import { expect, it, vi } from "vitest";

const info = vi.fn();
vi.mock("@newage/core/observability-node", () => ({ initServerObservability: () => ({ log: { info, error: vi.fn() } }) }));

it("runs assignment at startup and every minute with messaging off, logging only the count", async () => {
  vi.useFakeTimers();
  const argv = process.argv;
  process.argv = argv.slice(0, 2);
  vi.stubEnv("MESSAGING_PROVIDER", "none");
  vi.stubEnv("SUPABASE_URL", "https://db.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "https://db.test/rest/v1/rpc/svc_run_assignment") {
      calls.push(new Headers(init.headers).get("authorization") ?? "");
      return Response.json(7);
    }
    return Response.json([]);
  });
  try {
    await import("./index");
    await vi.advanceTimersByTimeAsync(59_999);
    expect(calls).toEqual(["Bearer service-key"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual(["Bearer service-key", "Bearer service-key"]);
    expect(info).toHaveBeenCalledWith("assignment.done", { count: 7 });
  } finally {
    process.argv = argv;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  }
});
