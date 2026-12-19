import { ERROR_TRACKING_PATH, parseBrowserConfig, type BrowserConfig } from "./browser-config";

// The part of error tracking every page loads: a few lines that wait for the first error. The Sentry SDK is about 25 kB
// compressed, and the public pages are built for low-end phones on slow links (roadmap, Definition of done), so nothing is
// fetched until something has already gone wrong: first the college's address (one small request), and only if it has an
// error tracker, the SDK. The first error is kept and sent once the SDK is up.

type Listener = (event: { error?: unknown; reason?: unknown }) => void;
export type LoaderWindow = {
  location: { href: string };
  fetch(input: string, init: { credentials: "omit"; cache: "no-store" }): Promise<{ ok: boolean; json(): Promise<unknown> }>;
  addEventListener(type: "error" | "unhandledrejection", listener: Listener): void;
  removeEventListener(type: "error" | "unhandledrejection", listener: Listener): void;
};
export type BrowserSdk = { initBrowserObservability(win: LoaderWindow, config: BrowserConfig): boolean; captureBrowserError(err: unknown): void };

async function addressOf(win: LoaderWindow): Promise<BrowserConfig | null> {
  const res = await win.fetch(ERROR_TRACKING_PATH, { credentials: "omit", cache: "no-store" });
  return res.ok ? parseBrowserConfig(await res.json()) : null;
}

/** Waits for the first error. `load` fetches the SDK, for example `() => import("@newage/core/observability-browser")`. */
export function armBrowserErrorTracking(win: LoaderWindow, load: () => Promise<BrowserSdk>): void {
  let started = false;
  const onError: Listener = (event) => {
    if (started) return;
    started = true;
    win.removeEventListener("error", onError);
    win.removeEventListener("unhandledrejection", onError);
    const err = event.error ?? event.reason ?? new Error("error without an error object");
    // An address or an SDK that cannot be fetched (the phone is offline, the chunk is gone) costs the report, never the page.
    addressOf(win)
      .then((config) => (config ? load().then((sdk) => (sdk.initBrowserObservability(win, config) ? sdk.captureBrowserError(err) : undefined)) : undefined))
      .catch(() => undefined);
  };
  win.addEventListener("error", onError);
  win.addEventListener("unhandledrejection", onError);
}
