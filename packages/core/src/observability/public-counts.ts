import { isRouteTemplate, type Logger } from "./logger";
import { redactUrl } from "./pii";
import { stdoutSink } from "./stdout";
import { createLogger } from "./logger";
import { whereFrom } from "./where";

// Cookieless aggregate counts for the public pages (roadmap R1-M2). A page view adds one to the count for its route. Nothing
// else is kept: no id, no address, no agent, no cookie, no script in the browser. Each process writes its counts as log lines,
// one per route, every few minutes; the total for a route is the sum over lines (CloudWatch Logs Insights: stats sum(count)
// by route). A task that stops loses at most the last interval of its counts, which is fine for a number that is a trend.

// Pages that belong to a parent or a person's own record are not counted at all, even as a number.
const NOT_COUNTED = ["/parent", "/account"];
const MAX_ROUTES = 200;

export type PublicCounts = { count(path: string): void; flush(): number; stop(): void };

export function createPublicCounts(opts: { log: Logger; flushMs: number }): PublicCounts {
  const counts = new Map<string, number>();
  const flush = (): number => {
    const rows = [...counts];
    counts.clear();
    for (const [route, count] of rows) opts.log.info("public.page_counts", { route, count });
    return rows.length;
  };
  const timer = opts.flushMs > 0 ? setInterval(flush, opts.flushMs) : undefined;
  timer?.unref();
  return {
    count(path) {
      const only = path.split(/[?#]/)[0] ?? "";
      // A route is counted only when it is already a template: if cleaning it changes it, it held something that varies by person.
      if (!only.startsWith("/") || redactUrl(only) !== only || !isRouteTemplate(only)) return;
      if (NOT_COUNTED.some((n) => only === n || only.startsWith(`${n}/`))) return;
      if (!counts.has(only) && counts.size >= MAX_ROUTES) return;
      counts.set(only, (counts.get(only) ?? 0) + 1);
    },
    flush,
    stop: () => {
      if (timer) clearInterval(timer);
      flush();
    },
  };
}

// One per process, on globalThis: Next builds the pages and the instrumentation file as separate bundles, each with its own
// copy of this module, and the count must not be split between them.
const KEY = Symbol.for("newage.publicCounts");
type Holder = { [KEY]?: PublicCounts };

/** Called by the public page frame on every view. */
export function countPublicPage(path: string, env: Record<string, string | undefined> = process.env): void {
  const g = globalThis as Holder;
  g[KEY] ??= createPublicCounts({ log: createLogger({ sink: stdoutSink, base: { service: "web", ...whereFrom(env) } }), flushMs: 5 * 60 * 1000 });
  g[KEY].count(path);
}
