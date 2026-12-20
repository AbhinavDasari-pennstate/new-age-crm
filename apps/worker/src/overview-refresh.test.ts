import { describe, expect, it } from "vitest";
import { OVERVIEW_REFRESH_EVERY_MS, overviewTick, runOverviewRefresh, type OverviewRefresh } from "./overview-refresh";

const base = { baseUrl: "http://db.test", serviceKey: "service-key-for-the-test" };

function backend(answer: unknown, status = 200) {
  const calls: { url: string; auth: string | null; body: unknown }[] = [];
  const fetch_ = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), auth: new Headers(init?.headers).get("authorization"), body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify(answer), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { calls, fetch: fetch_ };
}

describe("runOverviewRefresh", () => {
  it("calls the refresh function with the service key and reports the database's own answer", async () => {
    const b = backend({ rows: 412, ms: 38 });
    const r = await runOverviewRefresh({ ...base, fetch: b.fetch });
    expect(r).toEqual({ rows: 412, ms: 38 });
    expect(b.calls).toHaveLength(1);
    expect(b.calls[0]?.url).toBe("http://db.test/rest/v1/rpc/svc_refresh_overview");
    expect(b.calls[0]?.auth).toBe("Bearer service-key-for-the-test");
    expect(b.calls[0]?.body).toEqual({});
  });

  it("fails loudly when the database refuses, so the log shows it", async () => {
    const b = backend({ message: "permission denied" }, 403);
    await expect(runOverviewRefresh({ ...base, fetch: b.fetch })).rejects.toThrow();
  });

  it("runs every fifteen minutes", () => {
    expect(OVERVIEW_REFRESH_EVERY_MS).toBe(15 * 60 * 1000);
  });
});

describe("overviewTick", () => {
  it("skips a tick while the last refresh is still running, then runs again once it is done", async () => {
    let release: (r: OverviewRefresh) => void = () => undefined;
    let started = 0;
    const done: OverviewRefresh[] = [];
    const tick = overviewTick(
      () => {
        started += 1;
        return new Promise<OverviewRefresh>((res) => {
          release = res;
        });
      },
      (r) => done.push(r),
      () => undefined,
    );
    tick();
    tick();
    expect(started).toBe(1);
    release({ rows: 1, ms: 1 });
    await new Promise((r) => setTimeout(r, 0));
    expect(done).toEqual([{ rows: 1, ms: 1 }]);
    tick();
    expect(started).toBe(2);
  });

  it("reports an error and keeps going on the next tick", async () => {
    const errors: unknown[] = [];
    let n = 0;
    const tick = overviewTick(
      async () => {
        n += 1;
        if (n === 1) throw new Error("db down");
        return { rows: 2, ms: 2 };
      },
      () => undefined,
      (e) => errors.push(e),
    );
    tick();
    await new Promise((r) => setTimeout(r, 0));
    tick();
    await new Promise((r) => setTimeout(r, 0));
    expect(errors).toHaveLength(1);
    expect(n).toBe(2);
  });
});
