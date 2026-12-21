import { expect, it, vi } from "vitest";

const info = vi.fn();
vi.mock("@newage/core/observability-node", () => ({ initServerObservability: () => ({ log: { info, error: vi.fn() } }) }));

it("runs assignment at startup and every minute, a hundred leads at a time, logging only the count", async () => {
  vi.useFakeTimers();
  const argv = process.argv;
  process.argv = argv.slice(0, 2);
  vi.stubEnv("MESSAGING_PROVIDER", "none");
  vi.stubEnv("SUPABASE_URL", "https://db.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
  const calls: string[] = [];
  // The first run finds 107 leads waiting: a full batch, then the rest. Later runs find none.
  const waiting = [100, 7];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "https://db.test/rest/v1/rpc/svc_run_assignment") {
      calls.push(`${new Headers(init.headers).get("authorization") ?? ""} ${String(init.body)}`);
      return Response.json(waiting.shift() ?? 0);
    }
    return Response.json([]);
  });
  const call = 'Bearer service-key {"p_limit":100}';
  try {
    await import("./index");
    await vi.advanceTimersByTimeAsync(59_999);
    expect(calls).toEqual([call, call]);
    expect(info).toHaveBeenCalledWith("assignment.done", { count: 107 });
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual([call, call, call]);
  } finally {
    process.argv = argv;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  }
});
