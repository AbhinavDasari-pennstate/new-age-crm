// A 401 or 403 at the HTTP layer is an access_denied event (blueprint 4.5 item 10). The layer in front of PostgREST wraps its
// handler with withAccessDeniedAudit; every 401 and 403 it answers is reported to api.log_access_denied, which writes the row.
// The report carries a route pattern (no ids, no query string, nothing a person typed) and never the body or the token's contents.

export type DeniedEvent = {
  route: string;
  status: 401 | 403;
  method: string;
  /** The caller's own Authorization header, passed on so the database records who it was. */
  authorization: string | null;
  /** The address our own platform proxy recorded for the caller (see clientAddress). Null when there is none we can vouch for. */
  clientIp: string | null;
  userAgent: string | null;
  requestId: string | null;
};
export type DeniedSink = (e: DeniedEvent) => Promise<void>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** /api/v1/leads/<uuid>/contact -> /api/v1/leads/:id/contact. Fits api.log_access_denied's pattern: 120 characters at most, [A-Za-z0-9_./{}:-]. */
export function routePattern(url: URL): string {
  const parts = url.pathname.split("/").map((seg) => {
    if (seg === "") return "";
    let s: string;
    try {
      s = decodeURIComponent(seg);
    } catch {
      return ":x";
    }
    if (UUID.test(s)) return ":id";
    if (/^\d{6,}$/.test(s)) return ":n";
    return /^[A-Za-z0-9_.-]{1,32}$/.test(s) ? s : ":x";
  });
  const p = parts.join("/");
  return (p.startsWith("/") ? p : "/" + p).slice(0, 120);
}

export type WrapOptions = {
  onError?: (e: unknown) => void;
  /** How many proxies we run in front of this layer, each appending one entry to X-Forwarded-For. Default 1; 0 trusts no entry. */
  trustedHops?: number;
};

/**
 * Proxies append to the right of X-Forwarded-For, so everything to the left of the entries our own platform added is
 * whatever the caller wrote. Only the entry `trustedHops` from the right is taken, and only if it looks like an address.
 */
export function clientAddress(xff: string | null, trustedHops = 1): string | null {
  if (!xff || trustedHops < 1) return null;
  const parts = xff.split(",").map((p) => p.trim());
  const entry = parts[parts.length - trustedHops];
  return entry !== undefined && /^[0-9A-Fa-f:.]{2,45}$/.test(entry) ? entry : null;
}

export function withAccessDeniedAudit(handler: (req: Request) => Promise<Response>, sink: DeniedSink, o: WrapOptions = {}): (req: Request) => Promise<Response> {
  return async (req) => {
    const res = await handler(req);
    if (res.status === 401 || res.status === 403) {
      try {
        await sink({
          route: routePattern(new URL(req.url)),
          status: res.status,
          method: req.method.toUpperCase(),
          authorization: req.headers.get("authorization"),
          clientIp: clientAddress(req.headers.get("x-forwarded-for"), o.trustedHops),
          userAgent: req.headers.get("user-agent"),
          requestId: req.headers.get("x-request-id"),
        });
      } catch (e) {
        // The caller's answer does not depend on the log service; the failure is for the operator.
        o.onError?.(e);
      }
    }
    return res;
  };
}

/** Reports to PostgREST. A 401 goes as the anonymous role: the token that just failed would fail this call too. */
export function postgrestDeniedSink(o: { baseUrl: string; anonKey: string; fetch?: typeof fetch }): DeniedSink {
  const doFetch = o.fetch ?? fetch;
  return async (e) => {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "content-profile": "api",
      apikey: o.anonKey,
      authorization: e.status === 403 && e.authorization ? e.authorization : `Bearer ${o.anonKey}`,
    };
    if (e.clientIp) headers["x-forwarded-for"] = e.clientIp;
    if (e.userAgent) headers["user-agent"] = e.userAgent;
    if (e.requestId) headers["x-request-id"] = e.requestId;
    const r = await doFetch(`${o.baseUrl}/rpc/log_access_denied`, { method: "POST", headers, body: JSON.stringify({ p_route: e.route, p_status: e.status, p_method: e.method }) });
    if (!r.ok) throw new Error(`api.log_access_denied answered ${r.status}`);
  };
}
