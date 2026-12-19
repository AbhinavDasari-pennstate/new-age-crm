import { context, SpanKind, SpanStatusCode, trace, type Span } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { BatchSpanProcessor, ParentBasedSampler, SimpleSpanProcessor, TraceIdRatioBasedSampler, TracerProvider, type ReadableSpan, type SpanExporter } from "@opentelemetry/sdk-trace";
import { isEventName, type Logger } from "./logger";

// Traces (blueprint 1.1): OpenTelemetry spans leave the process as log lines, through the same logger as everything else.
// On ECS that puts them in the CloudWatch log group of the service in Mumbai, kept 365 days and archived to S3, so a trace
// has the same location and the same retention as a log with nothing else to run. A span is written as ids, a duration, a
// status and, where the instrumentation gives one, a method, a route template and a status code. Its attributes, its
// events (an exception event carries the error message) and its name (an address in an HTTP client span) are read only
// for those few values and never copied: see exportSpan.

const KINDS: Record<number, "internal" | "server" | "client" | "producer" | "consumer"> = {
  [SpanKind.INTERNAL]: "internal",
  [SpanKind.SERVER]: "server",
  [SpanKind.CLIENT]: "client",
  [SpanKind.PRODUCER]: "producer",
  [SpanKind.CONSUMER]: "consumer",
};

const attr = (a: ReadableSpan["attributes"], ...keys: string[]): unknown => keys.map((k) => a[k]).find((v) => v !== undefined);

/** The log line for one span: the fields the logger will accept, nothing else. */
export function exportSpan(span: ReadableSpan): Record<string, unknown> {
  const ctx = span.spanContext();
  const [sec, nanos] = span.duration;
  const status = attr(span.attributes, "http.response.status_code", "http.status_code");
  return {
    traceId: ctx.traceId,
    spanId: ctx.spanId,
    ...(span.parentSpanContext ? { parentSpanId: span.parentSpanContext.spanId } : {}),
    spanKind: KINDS[span.kind] ?? "internal",
    spanStatus: span.status.code === SpanStatusCode.ERROR ? "error" : span.status.code === SpanStatusCode.OK ? "ok" : "unset",
    durationMs: Math.round(sec * 1000 + nanos / 1e6),
    ...(isEventName(span.name) ? { spanName: span.name } : {}),
    method: attr(span.attributes, "http.request.method", "http.method"),
    route: attr(span.attributes, "http.route", "next.route"),
    status,
  };
}

export class LogSpanExporter implements SpanExporter {
  constructor(private readonly log: Logger) {}
  export(spans: ReadableSpan[], resultCallback: (result: { code: number }) => void): void {
    for (const s of spans) {
      // The route and the method are optional: a field that does not fit is dropped by the logger, and an undefined one is
      // left out here so the line does not carry a dropped count for something that was never there.
      const f = Object.fromEntries(Object.entries(exportSpan(s)).filter(([, v]) => v !== undefined));
      this.log.info("trace.span", f);
    }
    resultCallback({ code: 0 });
  }
  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

export type TracingOptions = { log: Logger; sampleRatio?: number; /** Send spans one by one instead of in batches. For tests. */ immediate?: boolean };
export type Tracing = { provider: TracerProvider; flush(): Promise<void>; shutdown(): Promise<void> };

export function initTracing(options: TracingOptions): Tracing {
  const exporter = new LogSpanExporter(options.log);
  const processor = options.immediate ? new SimpleSpanProcessor({ exporter }) : new BatchSpanProcessor({ exporter, scheduledDelayMillis: 2000, maxExportBatchSize: 256 });
  const ratio = options.sampleRatio ?? 1;
  const provider = new TracerProvider({ spanProcessors: [processor], sampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(ratio) }) });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(provider);
  return { provider, flush: () => provider.forceFlush(), shutdown: () => provider.shutdown() };
}

/** The trace and span ids of the code that is running now, for the logger to put on its lines. */
export function activeTraceIds(): { traceId?: string; spanId?: string } {
  const ctx = trace.getActiveSpan()?.spanContext();
  return ctx && trace.isSpanContextValid(ctx) ? { traceId: ctx.traceId, spanId: ctx.spanId } : {};
}

/** Runs `fn` inside a span called `name` (an event-style name such as `logdrain.ingest`). A thrown error marks the span and goes on. */
export async function withSpan<T>(name: string, fn: (span: Span) => Promise<T> | T): Promise<T> {
  if (!isEventName(name)) throw new Error("span names are written like event names, for example logdrain.ingest");
  return trace.getTracer("newage").startActiveSpan(name, async (span) => {
    try {
      return await fn(span);
    } catch (e) {
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw e;
    } finally {
      span.end();
    }
  });
}

