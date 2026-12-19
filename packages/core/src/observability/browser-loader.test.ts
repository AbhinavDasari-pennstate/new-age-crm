import { describe, expect, it, vi } from "vitest";
import { armBrowserErrorTracking, type BrowserSdk, type LoaderWindow } from "./browser-loader";
import { browserConfigContent, META_NAME, parseBrowserConfig } from "./browser-config";

const CONTENT = JSON.stringify({ dsn: "https://k@errors.college.example/1", environment: "staging" });

function page(content: string | null) {
  const listeners = new Map<string, Set<(e: { error?: unknown; reason?: unknown }) => void>>();
  const win: LoaderWindow = {
    document: { querySelector: (sel) => (sel === `meta[name="${META_NAME}"]` && content !== null ? { getAttribute: () => content } : null) },
    location: { href: "https://college.example/enquire" },
    addEventListener: (t, l) => void (listeners.get(t) ?? listeners.set(t, new Set()).get(t)!).add(l),
    removeEventListener: (t, l) => void listeners.get(t)?.delete(l),
  };
  const fire = (type: "error" | "unhandledrejection", e: { error?: unknown; reason?: unknown }) => [...(listeners.get(type) ?? [])].forEach((l) => l(e));
  return { win, fire, count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0) };
}

describe("the browser error loader", () => {
  it("adds no listener, and fetches nothing, on a page with no error tracker", () => {
    const load = vi.fn();
    const p = page(null);
    expect(armBrowserErrorTracking(p.win, load)).toBe(false);
    expect(p.count()).toBe(0);
    p.fire("error", { error: new Error("x") });
    expect(load).not.toHaveBeenCalled();
    expect(armBrowserErrorTracking(page("{ not json").win, load)).toBe(false);
  });

  it("fetches the SDK on the first error only, and sends that first error once it is up", async () => {
    const sdk: BrowserSdk = { initBrowserObservability: vi.fn(() => true), captureBrowserError: vi.fn() };
    const load = vi.fn(async () => sdk);
    const p = page(CONTENT);
    expect(armBrowserErrorTracking(p.win, load)).toBe(true);
    expect(load).not.toHaveBeenCalled();
    const first = new Error("first");
    p.fire("error", { error: first });
    p.fire("unhandledrejection", { reason: new Error("second") });
    await new Promise((r) => setTimeout(r, 0));
    expect(load).toHaveBeenCalledTimes(1);
    expect(sdk.initBrowserObservability).toHaveBeenCalledWith(p.win);
    expect(sdk.captureBrowserError).toHaveBeenCalledWith(first);
    expect(p.count()).toBe(0);
  });

  it("takes the reason of an unhandled rejection, and survives an SDK that cannot be fetched", async () => {
    const reason = new Error("rejected");
    const sdk: BrowserSdk = { initBrowserObservability: () => true, captureBrowserError: vi.fn() };
    const p = page(CONTENT);
    armBrowserErrorTracking(p.win, async () => sdk);
    p.fire("unhandledrejection", { reason });
    await new Promise((r) => setTimeout(r, 0));
    expect(sdk.captureBrowserError).toHaveBeenCalledWith(reason);

    const q = page(CONTENT);
    armBrowserErrorTracking(q.win, () => Promise.reject(new Error("offline")));
    expect(() => q.fire("error", { error: new Error("x") })).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });
});

describe("the tag", () => {
  it("is written from the server's environment and read back, and is absent without a DSN", () => {
    const content = browserConfigContent({ GLITCHTIP_DSN: "https://k@errors.college.example/1", NEWAGE_ENV: "staging", RELEASE: "sha-abc1234", COLLEGE_ID: "demo" });
    expect(parseBrowserConfig(content)).toEqual({ dsn: "https://k@errors.college.example/1", environment: "staging", release: "sha-abc1234", collegeId: "demo" });
    expect(browserConfigContent({})).toBeNull();
    expect(browserConfigContent({ GLITCHTIP_DSN: "  " })).toBeNull();
    expect(parseBrowserConfig(null)).toBeNull();
    expect(parseBrowserConfig('{"dsn":1}')).toBeNull();
  });

  it("prefers a public address when the server's own differs", () => {
    expect(parseBrowserConfig(browserConfigContent({ GLITCHTIP_DSN: "http://internal/1", GLITCHTIP_PUBLIC_DSN: "https://k@public.example/1" }))?.dsn).toBe("https://k@public.example/1");
  });
});
