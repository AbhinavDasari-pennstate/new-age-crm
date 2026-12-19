import { describe, expect, it, vi } from "vitest";
import { armBrowserErrorTracking, type BrowserSdk, type LoaderWindow } from "./browser-loader";
import { browserConfigFor, ERROR_TRACKING_PATH, parseBrowserConfig } from "./browser-config";

const CONFIG = { dsn: "https://k@errors.college.example/1", environment: "staging" };

type FetchAnswer = { ok: boolean; body?: unknown } | "offline";

function page(answer: FetchAnswer = { ok: true, body: CONFIG }) {
  const listeners = new Map<string, Set<(e: { error?: unknown; reason?: unknown }) => void>>();
  const fetch = vi.fn(async () => {
    if (answer === "offline") throw new Error("offline");
    return { ok: answer.ok, json: async () => answer.body };
  });
  const win: LoaderWindow = {
    location: { href: "https://college.example/enquire" },
    fetch,
    addEventListener: (t, l) => void (listeners.get(t) ?? listeners.set(t, new Set()).get(t)!).add(l),
    removeEventListener: (t, l) => void listeners.get(t)?.delete(l),
  };
  const fire = (type: "error" | "unhandledrejection", e: { error?: unknown; reason?: unknown }) => [...(listeners.get(type) ?? [])].forEach((l) => l(e));
  return { win, fire, fetch, count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0) };
}
const settle = () => new Promise((r) => setTimeout(r, 0));
const sdkOf = (): BrowserSdk => ({ initBrowserObservability: vi.fn(() => true), captureBrowserError: vi.fn() });

describe("the browser error loader", () => {
  it("fetches nothing, not the address and not the SDK, until the first error", () => {
    const load = vi.fn();
    const p = page();
    armBrowserErrorTracking(p.win, load);
    expect(p.count()).toBe(2);
    expect(p.fetch).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it("on the first error asks the server for the address, then fetches the SDK, then sends that first error once", async () => {
    const sdk = sdkOf();
    const load = vi.fn(async () => sdk);
    const p = page();
    armBrowserErrorTracking(p.win, load);
    const first = new Error("first");
    p.fire("error", { error: first });
    p.fire("unhandledrejection", { reason: new Error("second") });
    await settle();
    expect(p.fetch).toHaveBeenCalledTimes(1);
    expect(p.fetch).toHaveBeenCalledWith(ERROR_TRACKING_PATH, { credentials: "omit", cache: "no-store" });
    expect(load).toHaveBeenCalledTimes(1);
    expect(sdk.initBrowserObservability).toHaveBeenCalledWith(p.win, CONFIG);
    expect(sdk.captureBrowserError).toHaveBeenCalledWith(first);
    expect(p.count()).toBe(0);
  });

  it("does not fetch the SDK when the college has no error tracker (the server answers no)", async () => {
    const load = vi.fn();
    const p = page({ ok: false, body: CONFIG });
    armBrowserErrorTracking(p.win, load);
    p.fire("error", { error: new Error("x") });
    await settle();
    expect(p.fetch).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();
    expect(p.count()).toBe(0);
  });

  it("does not fetch the SDK for an answer that is not an address", async () => {
    for (const body of [null, "x", {}, { dsn: 1 }, { dsn: "https://k@e.example/1" }]) {
      const load = vi.fn();
      const p = page({ ok: true, body });
      armBrowserErrorTracking(p.win, load);
      p.fire("error", { error: new Error("x") });
      await settle();
      expect(load).not.toHaveBeenCalled();
    }
  });

  it("takes the reason of an unhandled rejection", async () => {
    const reason = new Error("rejected");
    const sdk = sdkOf();
    const p = page();
    armBrowserErrorTracking(p.win, async () => sdk);
    p.fire("unhandledrejection", { reason });
    await settle();
    expect(sdk.captureBrowserError).toHaveBeenCalledWith(reason);
  });

  it("survives a phone that is offline: no address and no SDK cost the report, never the page", async () => {
    const offline = page("offline");
    armBrowserErrorTracking(offline.win, async () => sdkOf());
    expect(() => offline.fire("error", { error: new Error("x") })).not.toThrow();
    const noSdk = page();
    armBrowserErrorTracking(noSdk.win, () => Promise.reject(new Error("chunk gone")));
    expect(() => noSdk.fire("error", { error: new Error("x") })).not.toThrow();
    await settle();
  });
});

describe("the address the server hands out", () => {
  it("is built from the server's environment and read back, and is absent without a DSN", () => {
    const config = browserConfigFor({ GLITCHTIP_DSN: "https://k@errors.college.example/1", NEWAGE_ENV: "staging", RELEASE: "sha-abc1234", COLLEGE_ID: "demo" });
    expect(parseBrowserConfig(JSON.parse(JSON.stringify(config)))).toEqual({ dsn: "https://k@errors.college.example/1", environment: "staging", release: "sha-abc1234", collegeId: "demo" });
    expect(browserConfigFor({})).toBeNull();
    expect(browserConfigFor({ GLITCHTIP_DSN: "  " })).toBeNull();
    expect(parseBrowserConfig(null)).toBeNull();
    expect(parseBrowserConfig({ dsn: 1 })).toBeNull();
  });

  it("prefers a public address when the server's own differs", () => {
    expect(browserConfigFor({ GLITCHTIP_DSN: "http://internal/1", GLITCHTIP_PUBLIC_DSN: "https://k@public.example/1" })?.dsn).toBe("https://k@public.example/1");
  });
});
