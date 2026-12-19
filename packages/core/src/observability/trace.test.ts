import { SpanKind, trace } from "@opentelemetry/api";
import { afterEach, describe, expect, it } from "vitest";
import { createLogger, type LogRecord } from "./logger";
import { allValues, leaksIn, piiCorpus } from "./pii-corpus";
import { activeTraceIds, initTracing, withSpan, type Tracing } from "./trace";

const corpus = piiCorpus();
let tracing: Tracing | undefined;
afterEach(async () => {
  await tracing?.shutdown();
  trace.disable();
  tracing = undefined;
});

function setup(sampleRatio = 1) {
  const lines: string[] = [];
  const log = createLogger({ sink: (l) => lines.push(l), correlate: activeTraceIds, base: { service: "web", environment: "test" } });
  tracing = initTracing({ log, immediate: true, sampleRatio });
  const spans = () => lines.map((l) => JSON.parse(l) as LogRecord).filter((r) => r.event === "trace.span");
  return { lines, log, spans, tracer: trace.getTracer("test") };
}

describe("spans leave as log lines", () => {
  it("writes a span as ids, a duration and a status, and a log line written inside it carries the same ids", async () => {
    const { lines, log, spans } = setup();
    await withSpan("logdrain.ingest", async () => {
      log.info("logdrain.batch", { count: 3 });
    });
    const inside = JSON.parse(lines[0]!) as LogRecord;
    const [span] = spans();
    expect(span).toMatchObject({ event: "trace.span", spanName: "logdrain.ingest", spanKind: "internal", spanStatus: "unset", service: "web" });
    expect(typeof span!.durationMs).toBe("number");
    expect(inside.traceId).toBe(span!.traceId);
    expect(inside.spanId).toBe(span!.spanId);
    expect(span!.traceId).toMatch(/^[0-9a-f]{32}$/);
  });

  it("links a child span to its parent and marks a failed one", async () => {
    const { spans } = setup();
    await expect(withSpan("outer.step", () => withSpan("inner.step", () => { throw new Error("nope"); }))).rejects.toThrow("nope");
    const [inner, outer] = spans();
    expect(inner).toMatchObject({ spanName: "inner.step", spanStatus: "error" });
    expect(outer).toMatchObject({ spanName: "outer.step", spanStatus: "error" });
    expect(inner!.parentSpanId).toBe(outer!.spanId);
    expect(inner!.traceId).toBe(outer!.traceId);
  });

  it("keeps the method, the route template and the status of an HTTP server span", () => {
    const { spans, tracer } = setup();
    const s = tracer.startSpan("GET /staff/users", { kind: SpanKind.SERVER, attributes: { "http.request.method": "GET", "http.route": "/staff/users/[id]", "http.response.status_code": 200 } });
    s.end();
    expect(spans()[0]).toMatchObject({ spanKind: "server", method: "GET", route: "/staff/users/[id]", status: 200 });
  });

  it("copies nothing else from a span: not its name, attributes, events or exception text", () => {
    const { lines, tracer } = setup();
    for (const v of allValues(corpus)) {
      const s = tracer.startSpan(`GET https://college.example/?q=${v}`, {
        kind: SpanKind.CLIENT,
        attributes: {
          "http.url": `https://college.example/enquire?phone=${v}`,
          "http.target": `/staff/leads/${v}`,
          "http.route": `/staff/leads/${v}`,
          "http.request.method": v,
          "http.response.status_code": v as never,
          "db.statement": `select * from leads where phone = '${v}'`,
          "enduser.id": v,
          "user.email": v,
          "net.peer.ip": "203.0.113.9",
          name: v,
        },
      });
      s.addEvent("exception", { "exception.message": v, "exception.stacktrace": v });
      s.recordException(new Error(v));
      s.setAttribute("note", v);
      s.end();
    }
    expect(lines.length).toBe(allValues(corpus).length);
    expect(lines.flatMap((l) => leaksIn(l, corpus))).toEqual([]);
    expect(lines.join("\n")).not.toContain("203.0.113.9");
  });

  it("refuses a span name that is not an event-style name", async () => {
    setup();
    for (const v of allValues(corpus)) await expect(withSpan(`send code to ${v}`, () => 1)).rejects.toThrow(/event names/);
  });

  it("records no span at a sample ratio of zero, though a line written meanwhile still carries the trace id", async () => {
    const { lines, log, spans } = setup(0);
    await withSpan("logdrain.ingest", async () => log.info("logdrain.batch", { count: 1 }));
    expect(spans()).toEqual([]);
    expect(JSON.parse(lines[0]!).traceId).toMatch(/^[0-9a-f]{32}$/);
  });
});
