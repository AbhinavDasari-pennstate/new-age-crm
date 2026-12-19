import { createLogger } from "@newage/core/observability";
import { LocalProvider } from "@newage/core/messaging";
import { StubApi, testCrypto, testSecret } from "@newage/core/messaging-test-support";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startMessagingLoop, type LoopRuntime } from "./messaging-loop";

// The worker's messaging loop: one cycle a minute, never two at once, and a log line that carries counts and error classes only.
// The logger is strict, so a field that does not exist (a step name, a number, a text) fails the test instead of being dropped quietly.
afterEach(() => vi.useRealTimers());

async function runtime(api: StubApi): Promise<LoopRuntime> {
  const c = await testCrypto();
  return { api, env: c.env, bidx: c.bidx, providers: new LocalProvider({ webhookSecret: testSecret() }).providers() };
}
const logger = () => {
  const lines: Record<string, unknown>[] = [];
  return { lines, log: createLogger({ sink: (l) => lines.push(JSON.parse(l) as Record<string, unknown>), strict: true }) };
};

describe("the messaging loop", () => {
  it("runs a cycle at once, then one every interval", async () => {
    vi.useFakeTimers();
    const api = new StubApi();
    const { log } = logger();
    const loop = startMessagingLoop({ runtime: await runtime(api), log, intervalMs: 60_000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(api.calls.filter((c) => c === "cancelBlockedSends")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.calls.filter((c) => c === "cancelBlockedSends")).toHaveLength(2);
    loop.stop();
    await vi.advanceTimersByTimeAsync(180_000);
    expect(api.calls.filter((c) => c === "cancelBlockedSends")).toHaveLength(2);
  });

  it("never starts a cycle while the last one is still running", async () => {
    vi.useFakeTimers();
    const api = new StubApi();
    let release: () => void = () => undefined;
    const slow = new Promise<{ cancelled: number }>((r) => (release = () => r({ cancelled: 0 })));
    api.cancelBlockedSends = () => {
      api.calls.push("cancelBlockedSends");
      return slow;
    };
    const { log } = logger();
    const loop = startMessagingLoop({ runtime: await runtime(api), log, intervalMs: 1_000 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(api.calls.filter((c) => c === "cancelBlockedSends")).toHaveLength(1);
    release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(api.calls.filter((c) => c === "cancelBlockedSends")).toHaveLength(2);
    loop.stop();
  });

  it("logs what a cycle did as counts, and a failed step as its error class and nothing else", async () => {
    vi.useFakeTimers();
    const api = new StubApi();
    api.cancelled = 3;
    api.failing.add("claimInbound");
    const { log, lines } = logger();
    const loop = startMessagingLoop({ runtime: await runtime(api), log, intervalMs: 60_000 });
    await vi.advanceTimersByTimeAsync(0);
    loop.stop();
    expect(lines.map((l) => [l.event, l.count ?? null, l.level])).toEqual(expect.arrayContaining([["messaging.cancelled", 3, "info"], ["messaging.failed.inbound", null, "error"]]));
    expect(lines.find((l) => l.event === "messaging.failed.inbound")).toMatchObject({ errorName: "Error" });
    expect(JSON.stringify(lines)).not.toMatch(/stub|failing|claimInbound/i);
  });

  it("keeps going after a cycle that throws outright", async () => {
    vi.useFakeTimers();
    const api = new StubApi();
    const rt = await runtime(api);
    let n = 0;
    api.cancelBlockedSends = () => {
      n += 1;
      return n === 1 ? Promise.reject(new Error("boom")) : Promise.resolve({ cancelled: 0 });
    };
    const { log } = logger();
    const loop = startMessagingLoop({ runtime: rt, log, intervalMs: 1_000 });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(n).toBeGreaterThanOrEqual(2);
    loop.stop();
  });
});
