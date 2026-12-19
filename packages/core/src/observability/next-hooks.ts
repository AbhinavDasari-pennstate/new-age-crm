import { getServerObservability } from "./node";

// The two hooks Next.js looks for in apps/web/instrumentation.ts. Kept here, not in the app, so the error test runs the
// same code the server runs.

export type NextErrorContext = { routerKind?: string; routePath?: string; routeType?: string; renderSource?: string };

/**
 * Next calls this for every error thrown while serving a request. It gets the request as well (path, method, headers, which
 * carry the query string and the cookies); this function never reads it. Only the route template and type from the context
 * leave: `/staff/users/[id]`, never `/staff/users/<an id>`.
 */
export function onServerRequestError(err: unknown, _request: unknown, context: NextErrorContext): void {
  getServerObservability()?.reportError(err, { ...(context.routePath ? { route: context.routePath } : {}), ...(context.routeType ? { routeType: context.routeType } : {}) });
}
