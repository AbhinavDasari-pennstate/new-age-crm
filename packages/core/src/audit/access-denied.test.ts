import { describe, expect, it } from "vitest";
import { postgrestDeniedSink, routePattern, withAccessDeniedAudit, type DeniedEvent } from "./access-denied";

const req = (path: string, init: RequestInit = {}) => new Request(`https://api.example.test${path}`, init);

describe("routePattern", () => {
  it("drops the query string, which could carry a phone number or an email", () => {
    expect(routePattern(new URL("https://x.test/api/v1/leads?phone=9876543210&email=a@b.com"))).toBe("/api/v1/leads");
  });
  it("replaces ids, long numbers and long tokens with a placeholder", () => {
    expect(routePattern(new URL("https://x.test/api/v1/leads/77777777-7777-4777-8777-000000000001/contact"))).toBe("/api/v1/leads/:id/contact");
    expect(routePattern(new URL("https://x.test/api/v1/lookup/9876543210"))).toBe("/api/v1/lookup/:n");
    expect(routePattern(new URL("https://x.test/api/v1/files/" + "a".repeat(40)))).toBe("/api/v1/files/:x");
    expect(routePattern(new URL("https://x.test/api/v1/people/priya%40gmail.com"))).toBe("/api/v1/people/:x");
  });
  it("keeps a plain route as it is", () => {
    expect(routePattern(new URL("https://x.test/rpc/audit_ship_batch"))).toBe("/rpc/audit_ship_batch");
  });
  it("always fits what api.log_access_denied accepts", () => {
    const ok = /^\/[A-Za-z0-9_./{}:-]{0,119}$/;
    for (const p of ["/", "/a b", "/\u00e9\u00e8", "/" + "x/".repeat(100), "/a;b", "/a,b", "/%00"]) expect(routePattern(new URL("https://x.test" + p)), p).toMatch(ok);
  });
});

describe("withAccessDeniedAudit", () => {
  const run = async (status: number, o: { sinkFails?: boolean; init?: RequestInit; path?: string } = {}) => {
    const seen: DeniedEvent[] = [];
    const errors: unknown[] = [];
    const handler = withAccessDeniedAudit(
      async () => new Response([204, 304].includes(status) ? null : "body", { status }),
      async (e) => {
        if (o.sinkFails) throw new Error("log service down");
        seen.push(e);
      },
      { onError: (e) => errors.push(e) },
    );
    const res = await handler(req(o.path ?? "/api/v1/leads/77777777-7777-4777-8777-000000000001?phone=9876543210", o.init));
    return { res, seen, errors };
  };

  it("reports a 403 once, with the route pattern, the method and the caller's request context", async () => {
    const { res, seen } = await run(403, { init: { method: "POST", headers: { authorization: "Bearer tok", "x-forwarded-for": "203.0.113.9", "user-agent": "UA/1", "x-request-id": "req-1" } } });
    expect(res.status).toBe(403);
    expect(seen).toEqual([{ route: "/api/v1/leads/:id", status: 403, method: "POST", authorization: "Bearer tok", forwardedFor: "203.0.113.9", userAgent: "UA/1", requestId: "req-1" }]);
  });

  it("reports a 401 too", async () => {
    expect((await run(401)).seen).toHaveLength(1);
  });

  it("reports nothing for any other status", async () => {
    for (const s of [200, 204, 302, 400, 404, 409, 429, 500]) expect((await run(s)).seen, String(s)).toHaveLength(0);
  });

  it("returns the response untouched, and carries on when the log service is down", async () => {
    const { res, errors } = await run(403, { sinkFails: true });
    expect(res.status).toBe(403);
    expect(await res.text()).toBe("body");
    expect(errors).toHaveLength(1);
  });

  it("does not report a handler that throws", async () => {
    const seen: DeniedEvent[] = [];
    const h = withAccessDeniedAudit(async () => { throw new Error("boom"); }, async (e) => { seen.push(e); });
    await expect(h(req("/x"))).rejects.toThrow("boom");
    expect(seen).toEqual([]);
  });
});

describe("postgrestDeniedSink", () => {
  const event: DeniedEvent = { route: "/rpc/audit_ship_batch", status: 403, method: "POST", authorization: "Bearer user-token", forwardedFor: "203.0.113.9", userAgent: "UA/1", requestId: "req-1" };
  const capture = () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = (async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response("true", { status: 200 }))) as unknown as typeof globalThis.fetch;
    return { calls, fetch };
  };

  it("calls api.log_access_denied as the user for a 403, passing the request context on", async () => {
    const { calls, fetch } = capture();
    await postgrestDeniedSink({ baseUrl: "https://db.example.test/rest/v1", anonKey: "anon-key", fetch })(event);
    expect(calls[0]?.url).toBe("https://db.example.test/rest/v1/rpc/log_access_denied");
    const h = calls[0]?.init.headers as Record<string, string>;
    expect(h).toMatchObject({ apikey: "anon-key", authorization: "Bearer user-token", "x-forwarded-for": "203.0.113.9", "user-agent": "UA/1", "x-request-id": "req-1", "content-profile": "api" });
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({ p_route: "/rpc/audit_ship_batch", p_status: 403, p_method: "POST" });
  });

  it("calls it as the anonymous role for a 401, because the token that failed would fail here too", async () => {
    const { calls, fetch } = capture();
    await postgrestDeniedSink({ baseUrl: "https://db.example.test/rest/v1", anonKey: "anon-key", fetch })({ ...event, status: 401 });
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe("Bearer anon-key");
  });

  it("uses the anonymous role when a 403 came with no token", async () => {
    const { calls, fetch } = capture();
    await postgrestDeniedSink({ baseUrl: "https://db.example.test/rest/v1", anonKey: "anon-key", fetch })({ ...event, authorization: null });
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe("Bearer anon-key");
  });

  it("throws when the database does not answer 2xx, so the wrapper can report it", async () => {
    const fetch = (async () => new Response("no", { status: 500 })) as unknown as typeof globalThis.fetch;
    await expect(postgrestDeniedSink({ baseUrl: "https://db.example.test/rest/v1", anonKey: "k", fetch })(event)).rejects.toThrow(/500/);
  });
});
