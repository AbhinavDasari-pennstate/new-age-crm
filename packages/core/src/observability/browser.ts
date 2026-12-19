import * as Sentry from "@sentry/browser";
import { META_NAME, parseBrowserConfig } from "./browser-config";
import { browserSentryOptions } from "./sentry";

// Error tracking in the browser (blueprint 1.1). This file holds the Sentry SDK, so a page does not load it until an error
// happens (browser-loader.ts); the SDK then starts from the page's <meta> tag.

// The page objects are described by what is read from them, so this file needs no DOM types in the shared package.
export type PageLike = { document: { querySelector(selector: string): { getAttribute(name: string): string | null } | null }; location: { href: string } };

/** Starts error tracking from the page's tag. Returns whether it started. A bad address leaves the page working without it. */
export function initBrowserObservability(win: PageLike): boolean {
  const config = parseBrowserConfig(win.document.querySelector(`meta[name="${META_NAME}"]`)?.getAttribute("content"));
  if (!config) return false;
  try {
    Sentry.init({
      ...browserSentryOptions(config),
      integrations: [Sentry.globalHandlersIntegration({ onerror: true, onunhandledrejection: true }), Sentry.linkedErrorsIntegration(), Sentry.dedupeIntegration()],
    } as unknown as Sentry.BrowserOptions);
    // The page the error happened on; the scrubber cuts it down to a path with no query string and no ids.
    Sentry.getGlobalScope().addEventProcessor((event) => ({ ...event, request: { method: "GET", url: win.location.href } }));
    return true;
  } catch {
    return false;
  }
}

export const captureBrowserError = (err: unknown): void => void Sentry.captureException(err);
export const flushBrowserErrors = (ms = 2000): Promise<boolean> => Sentry.flush(ms);
