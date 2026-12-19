import { analyticsFromEnv, captureStaffView, type Analytics } from "@newage/core/analytics";

// Product analytics for staff pages, sent from the server (packages/core/src/observability/analytics.ts). The page itself
// loads no script and sets no cookie. The pseudonymous id is keyed with SESSION_SECRET. A bad address turns analytics off
// here, and instrumentation.ts says so at start-up.
let analytics: { value: Analytics | undefined } | undefined;
function configured(): Analytics | undefined {
  if (!analytics) {
    try {
      analytics = { value: analyticsFromEnv(process.env) };
    } catch {
      analytics = { value: undefined };
    }
  }
  return analytics.value;
}

/** One analytics event for a staff page view. Fire and forget: an analytics outage never reaches the page. */
export function trackStaffView(userId: string | undefined, path: string): void {
  void captureStaffView({ analytics: configured(), userId, secret: process.env.SESSION_SECRET ?? "", path });
}
