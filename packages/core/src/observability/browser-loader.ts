import { META_NAME, parseBrowserConfig } from "./browser-config";

// The part of error tracking every page loads: a few lines that wait for the first error. The Sentry SDK is about 25 kB
// compressed, and the public pages are built for low-end phones on slow links (roadmap, Definition of done), so the SDK is
// fetched only when something has already gone wrong. The first error is kept and sent once the SDK is up. A page with no
// error tracker (no tag) adds no listener at all.

type Listener = (event: { error?: unknown; reason?: unknown }) => void;
export type LoaderWindow = {
  document: { querySelector(selector: string): { getAttribute(name: string): string | null } | null };
  location: { href: string };
  addEventListener(type: "error" | "unhandledrejection", listener: Listener): void;
  removeEventListener(type: "error" | "unhandledrejection", listener: Listener): void;
};
export type BrowserSdk = { initBrowserObservability(win: LoaderWindow): boolean; captureBrowserError(err: unknown): void };

/** Returns whether it is waiting for an error. `load` fetches the SDK, for example `() => import("@newage/core/observability-browser")`. */
export function armBrowserErrorTracking(win: LoaderWindow, load: () => Promise<BrowserSdk>): boolean {
  if (!parseBrowserConfig(win.document.querySelector(`meta[name="${META_NAME}"]`)?.getAttribute("content"))) return false;
  let loading = false;
  const onError: Listener = (event) => {
    if (loading) return;
    loading = true;
    win.removeEventListener("error", onError);
    win.removeEventListener("unhandledrejection", onError);
    const err = event.error ?? event.reason ?? new Error("error without an error object");
    // An SDK that cannot be fetched (the phone is offline, the chunk is gone) costs the report, never the page.
    load().then((sdk) => {
      if (sdk.initBrowserObservability(win)) sdk.captureBrowserError(err);
    }, () => undefined);
  };
  win.addEventListener("error", onError);
  win.addEventListener("unhandledrejection", onError);
  return true;
}
