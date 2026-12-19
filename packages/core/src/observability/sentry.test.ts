import { describe, expect, it } from "vitest";
import { allValues, leaksIn, piiCorpus } from "./pii-corpus";
import { browserSentryOptions, DATA_COLLECTION_OFF, nodeSentryOptions, scrubEvent, type ErrorEvent } from "./sentry";

const corpus = piiCorpus();
const REQ = "0f8fad5b-d9cb-469f-a165-70867728950e";
const TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";

// What the Sentry SDK builds with its defaults for a request that failed while saving an enquiry: the body, the cookies,
// the headers, the user, the local variables of every frame, breadcrumbs, extra data and a message that holds the person.
function defaultEvent(): ErrorEvent {
  const c = corpus;
  return {
    event_id: "9b2f3c1d0a4e4b6f8c7d5e1f2a3b4c5d",
    timestamp: 1_766_120_000.5,
    platform: "node",
    level: "error",
    environment: "staging",
    release: "sha-abc1234",
    server_name: "ip-10-0-1-5.ap-south-1.compute.internal",
    message: `Could not save ${c.names[0]} ${c.phones[0]}`,
    transaction: `POST /api/v1/enquiry/${c.phones[1]}`,
    request: {
      url: `https://college.example/api/v1/enquiry/start?phone=${c.phones[1]}&email=${c.emails[0]}#top`,
      method: "POST",
      query_string: `phone=${c.phones[1]}`,
      data: { name: c.names[0], phone: c.phones[0], email: c.emails[0], dob: c.dobs[1], whatsapp: c.whatsapp[0] },
      cookies: { na_typed: c.tokens[3] },
      headers: { cookie: `na_typed=${c.tokens[3]}`, authorization: c.tokens[1], "user-agent": "Mozilla/5.0", referer: `https://college.example/enquire?email=${c.emails[0]}` },
      env: { REMOTE_ADDR: "203.0.113.9" },
    },
    user: { id: c.phones[0], email: c.emails[0], username: c.names[0], ip_address: "203.0.113.9" },
    extra: { body: c.whatsapp[0], phone: c.phones[0] },
    tags: { route: "/api/v1/enquiry/start", requestId: REQ, traceId: TRACE, phone: c.phones[0], who: c.names[0], collegeId: "demo" },
    breadcrumbs: [{ category: "console", message: c.whatsapp[0], data: { phone: c.phones[0] } }, { category: "fetch", data: { url: `https://x.example/?e=${c.emails[0]}` } }],
    contexts: {
      runtime: { name: "node", version: "v22.12.0" },
      os: { name: "Linux", version: "6.1", kernel_version: c.tokens[3] },
      trace: { trace_id: TRACE, span_id: "00f067aa0ba902b7" },
      device: { name: c.names[0] },
      state: { state: { value: { phone: c.phones[0] } } },
      culture: { locale: "hi-IN", timezone: "Asia/Kolkata" },
      app: { app_name: c.names[1] },
    },
    exception: {
      values: [
        {
          type: "Error",
          value: `Failed for ${c.names[0]} (${c.phones[0]}, ${c.emails[0]}, born ${c.dobs[1]})`,
          mechanism: { type: "generic", handled: true, data: { phone: c.phones[0] } },
          stacktrace: {
            frames: [
              {
                filename: `/app/web/apps/web/.next/server/chunks/12.js?v=${c.tokens[3]}`,
                abs_path: "/app/web/apps/web/.next/server/chunks/12.js",
                function: "saveEnquiry",
                lineno: 10,
                colno: 5,
                in_app: true,
                module: "chunks.12",
                vars: { phone: c.phones[0], body: { name: c.names[0], email: c.emails[0] }, token: c.tokens[0] },
                context_line: `const phone = "${c.phones[0]}";`,
                pre_context: [`// ${c.names[0]}`],
                post_context: [c.emails[0]],
              },
            ],
          },
        },
        { type: "TypeError", value: "Cannot read properties of undefined (reading 'phone')" },
      ],
    },
    sdk: { name: "sentry.javascript.node", version: "11.28.0", packages: [{ name: "npm:@sentry/node", version: "11.28.0" }] },
    modules: { next: "16.5.3" },
    fingerprint: ["{{ default }}"],
    sdkProcessingMetadata: { normalizedRequest: { data: c.whatsapp[0] } },
    spans: [{ description: c.phones[0] }],
  } as unknown as ErrorEvent;
}

describe("scrubEvent", () => {
  it("lets none of the corpus through from an event built the way the SDK builds it by default", () => {
    const before = JSON.stringify(defaultEvent());
    // The event really does hold everything (so a scrub that returned an empty object would not pass vacuously below).
    expect(leaksIn(before, corpus).length).toBeGreaterThanOrEqual(15);
    const after = scrubEvent(defaultEvent());
    expect(after).not.toBeNull();
    expect(leaksIn(JSON.stringify(after), corpus)).toEqual([]);
  });

  it("keeps what an engineer needs to find the fault: class, where it happened, which route, which request", () => {
    const e = scrubEvent(defaultEvent())!;
    expect(e.event_id).toBe("9b2f3c1d0a4e4b6f8c7d5e1f2a3b4c5d");
    expect(e.level).toBe("error");
    expect(e.environment).toBe("staging");
    expect(e.release).toBe("sha-abc1234");
    expect(e.tags).toEqual({ route: "/api/v1/enquiry/start", requestId: REQ, traceId: TRACE, collegeId: "demo" });
    const [first, second] = e.exception!.values!;
    expect(first!.type).toBe("Error");
    const frame = (first as any).stacktrace.frames[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(frame).toMatchObject({ function: "saveEnquiry", lineno: 10, colno: 5, in_app: true, module: "chunks.12", abs_path: "/app/web/apps/web/.next/server/chunks/12.js" });
    expect(frame.filename).toBe("/app/web/apps/web/.next/server/chunks/12.js");
    expect(e.contexts).toMatchObject({ runtime: { name: "node", version: "v22.12.0" }, trace: { trace_id: TRACE, span_id: "00f067aa0ba902b7" } });
    expect(second).toMatchObject({ type: "TypeError", value: "Cannot read properties of undefined (reading 'phone')" });
  });

  it("sends no request body, cookies, headers, query string, user or breadcrumbs, and no local variables or source lines", () => {
    const e = scrubEvent(defaultEvent())! as unknown as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(e.request).toEqual({ method: "POST", url: "https://college.example/api/v1/enquiry/start" });
    expect(e.user).toBeUndefined();
    expect(e.extra).toBeUndefined();
    expect(e.breadcrumbs).toBeUndefined();
    expect(e.server_name).toBeUndefined();
    expect(e.sdkProcessingMetadata).toBeUndefined();
    expect(e.spans).toBeUndefined();
    for (const v of e.exception.values) {
      expect(v.mechanism?.data).toBeUndefined();
      for (const f of v.stacktrace?.frames ?? []) {
        for (const k of ["vars", "context_line", "pre_context", "post_context"]) expect(f[k], k).toBeUndefined();
      }
    }
  });

  it("withholds the message of an error it cannot vouch for, and the event message too", () => {
    const e = scrubEvent(defaultEvent())!;
    expect(e.exception!.values![0]!.value).toBe("[message withheld]");
    expect(e.message).toBeUndefined();
    expect(e.transaction).toBe("POST /api/v1/enquiry/:id");
  });

  it("withholds a SyntaxError message: the engine copies the start of the body into it", () => {
    const ev = defaultEvent();
    ev.exception!.values = [{ type: "SyntaxError", value: `Unexpected token 'P', "Priya Shar"... is not valid JSON` }];
    const e = scrubEvent(ev)!;
    expect(e.exception!.values![0]!.value).toBe("[message withheld]");
    expect(leaksIn(JSON.stringify(e), corpus)).toEqual([]);
  });

  it("keeps the message of a TypeError, a ReferenceError and a ConfigError, cleaned and cut", () => {
    const ev = defaultEvent();
    ev.exception!.values = [
      { type: "TypeError", value: `x is not a function (called by ${corpus.emails[0]})` },
      { type: "ConfigError", value: "Missing configuration: SUPABASE_URL, SESSION_SECRET" },
    ];
    const e = scrubEvent(ev)!;
    expect(e.exception!.values![0]!.value).toBe("x is not a function (called by [email])");
    expect(e.exception!.values![1]!.value).toBe("Missing configuration: SUPABASE_URL, SESSION_SECRET");
  });

  it("keeps only the tags on its list, and only when the value fits", () => {
    const ev = defaultEvent();
    ev.tags = { route: `/staff/leads/${corpus.emails[0]}`, requestId: corpus.names[0]!, traceId: TRACE, service: "web", routeType: "route", errorCode: "ECONNRESET", unknown: "x" };
    const e = scrubEvent(ev)!;
    expect(e.tags).toEqual({ traceId: TRACE, service: "web", routeType: "route", errorCode: "ECONNRESET" });
  });

  it("cleans every value of the corpus out of every field it keeps", () => {
    for (const v of allValues(corpus)) {
      const ev = defaultEvent();
      ev.environment = v;
      ev.release = v;
      ev.level = v as never;
      ev.transaction = v;
      ev.request = { url: v, method: v };
      ev.contexts = { runtime: { name: v, version: v }, os: { name: v, version: v }, browser: { name: v, version: v }, trace: { trace_id: v, span_id: v } };
      ev.exception!.values = [{ type: v, value: v, stacktrace: { frames: [{ filename: v, abs_path: v, function: v, module: v, lineno: 1 }] } }];
      ev.sdk = { name: v, version: v };
      ev.fingerprint = [v];
      const out = scrubEvent(ev);
      expect(leaksIn(JSON.stringify(out), corpus), v).toEqual([]);
    }
  });

  it("gives back nothing at all when it cannot read the event, so a failure never sends the raw one", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(scrubEvent(null as never)).toBeNull();
    const bad = defaultEvent();
    Object.defineProperty(bad, "exception", { get() { throw new Error("boom"); } });
    expect(scrubEvent(bad)).toBeNull();
  });
});

describe("the SDK options", () => {
  const dsn = "http://pubkey@127.0.0.1:9/1";

  // Every leaf of dataCollection that says "collect" must be switched off: false, an empty list or zero lines.
  const leaves = (v: unknown): unknown[] => (v !== null && typeof v === "object" && !Array.isArray(v) ? Object.values(v).flatMap(leaves) : [v]);

  it("switch every kind of data collection off, because the SDK's own defaults collect it all", () => {
    for (const o of [nodeSentryOptions({ dsn, environment: "staging", service: "web" }), browserSentryOptions({ dsn, environment: "staging" })]) {
      expect(o.dataCollection).toBe(DATA_COLLECTION_OFF);
      const l = leaves(o.dataCollection);
      expect(l.length).toBeGreaterThanOrEqual(12);
      for (const v of l) expect(v === false || v === 0 || (Array.isArray(v) && v.length === 0), String(v)).toBe(true);
    }
  });

  it("switch off default personal data, local variables, breadcrumbs, tracing and the extra reports, on the server", () => {
    const o = nodeSentryOptions({ dsn, environment: "staging", service: "web" });
    expect(o).toMatchObject({ dsn, environment: "staging", sendDefaultPii: false, includeLocalVariables: false, enableRuntimeChannelInjection: false, traceLifecycle: "static", maxBreadcrumbs: 0, sendClientReports: false, enableLogs: false, defaultIntegrations: false });
    expect(o.tracesSampleRate).toBeUndefined();
    expect(o.beforeBreadcrumb!({ message: corpus.whatsapp[0]! }, undefined)).toBeNull();
    expect(o.beforeSendTransaction!({} as never, undefined)).toBeNull();
    expect(o.initialScope).toMatchObject({ tags: { service: "web" } });
  });

  it("do the same in the browser, which also never sends a user or the page address with its query", () => {
    const o = browserSentryOptions({ dsn, environment: "production" });
    expect(o).toMatchObject({ dsn, sendDefaultPii: false, maxBreadcrumbs: 0, sendClientReports: false, defaultIntegrations: false });
    expect(o.tracesSampleRate).toBeUndefined();
    expect(o.beforeBreadcrumb!({} as never, undefined)).toBeNull();
    expect(o.initialScope).toMatchObject({ tags: { service: "browser" } });
  });

  it("run every event through the scrubber before it is sent, and send nothing when the scrubber fails", () => {
    const o = nodeSentryOptions({ dsn, environment: "staging", service: "web" });
    const sent = o.beforeSend!(defaultEvent() as never, undefined) as unknown as ErrorEvent;
    expect(leaksIn(JSON.stringify(sent), corpus)).toEqual([]);
    expect(o.beforeSend!(null as never, undefined)).toBeNull();
  });

  it("refuse a DSN that is not a plain address of ours, so an error cannot be sent to a vendor cloud", () => {
    expect(() => nodeSentryOptions({ dsn: "https://abc@o123.ingest.sentry.io/456", environment: "production", service: "web" })).toThrow(/sentry\.io/);
    expect(() => browserSentryOptions({ dsn: "https://abc@o123.ingest.us.sentry.io/456", environment: "production" })).toThrow(/sentry\.io/);
    expect(() => nodeSentryOptions({ dsn: "not a dsn", environment: "production", service: "web" })).toThrow();
  });
});
