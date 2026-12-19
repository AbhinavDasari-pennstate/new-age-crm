import { armBrowserErrorTracking } from "@newage/core/observability-browser-loader";

// Runs in the browser before the page starts. It waits for the first error and only then asks the server for the college's
// error tracking address and fetches the SDK, so a page that does not fail loads a few lines of this and nothing more
// (packages/core/src/observability/browser-loader.ts).
armBrowserErrorTracking(window, () => import("@newage/core/observability-browser"));
