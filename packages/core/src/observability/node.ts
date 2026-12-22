import * as Sentry from "@sentry/node";
import { createLogger, isId, isRouteTemplate, type Logger } from "./logger";
import { nodeSentryOptions } from "./sentry";
import { stdoutSink } from "./stdout";
import { environmentOf, whereFrom } from "./where";
import { activeTraceIds, initTracing, type Tracing } from "./trace";

// What a Node service (the web server and the worker) calls once at start-up. It builds the logger, starts the traces, and
// starts error tracking when the college has an error tracker (GLITCHTIP_DSN). Without a DSN errors are still logged, as
// class and code, to the log group; they are just not sent anywhere.

type Env = Record<string, string | undefined>;
export type ServerService = "web" | "worker";

export function createServerLogger(env: Env, service: ServerService, sink: (line: string) => void = stdoutSink): Logger {
  return createLogger({ sink, correlate: activeTraceIds, base: { service, ...whereFrom(env) } });
}

export type ServerObservability = {
  log: Logger;
  tracing: Tracing | undefined;
  errorTracking: boolean;
  /** Tells the error tracker about an error, with the route template and request id it happened under. */
  reportError(err: unknown, where?: { route?: string; routeType?: string; requestId?: string }): void;
  flush(): Promise<void>;
};

let started: ServerObservability | undefined;

/** Starts logs, traces and error tracking once per process; a second call returns the first. */
export function initServerObservability(env: Env, service: ServerService, options: { sink?: (line: string) => void } = {}): ServerObservability {
  if (started) return started;
  const log = createServerLogger(env, service, options.sink);
  const ratio = Number(env.TRACE_SAMPLE_RATIO ?? "1");
  const tracing = env.TRACES === "off" ? undefined : initTracing({ log, sampleRatio: Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 ? ratio : 1 });

  let errorTracking = false;
  const dsn = env.GLITCHTIP_DSN?.trim();
  if (dsn) {
    try {
      const college = env.COLLEGE_ID ?? env.COLLEGE_SLUG;
      const o = nodeSentryOptions({ dsn, environment: environmentOf(env) ?? "production", service, ...(env.RELEASE ? { release: env.RELEASE } : {}), ...(college ? { collegeId: college } : {}) });
      Sentry.init({
        ...o,
        integrations: [Sentry.linkedErrorsIntegration(), Sentry.dedupeIntegration(), Sentry.onUncaughtExceptionIntegration(), Sentry.onUnhandledRejectionIntegration({ mode: "none" })],
      } as unknown as Sentry.NodeOptions);
      errorTracking = true;
    } catch (e) {
      // A bad DSN must not stop the service; say so, by class, and run without error tracking.
      log.error("errors.init_failed", { err: e });
    }
  }

  // What the process itself reports when nothing else caught an error: class and code only, never the message.
  process.on("uncaughtExceptionMonitor", (err) => log.error("process.uncaught_exception", { err }));
  process.on("unhandledRejection", (reason) => {
    log.error("process.unhandled_rejection", { err: reason });
    // Listening turns off Node's own ending on an unhandled rejection. A worker whose job promise nobody handled may have left work half
    // done, so it ends and ECS starts a fresh one. A web request's error is caught by its route, so the web server carries on.
    if (service === "worker") endAfterSending();
  });

  // Ends non-zero once the error tracker has the error. The timer is for a tracker or collector that never answers.
  function endAfterSending(): void {
    setTimeout(() => process.exit(1), 5_000);
    void Promise.allSettled([tracing?.flush(), errorTracking ? Sentry.flush(2000) : undefined]).then(() => process.exit(1));
  }

  started = {
    log,
    tracing,
    errorTracking,
    reportError(err, where = {}) {
      const route = isRouteTemplate(where.route) ? where.route : undefined;
      const requestId = isId(where.requestId) ? where.requestId : undefined;
      let eventId: string | undefined;
      if (errorTracking) {
        Sentry.withScope((scope) => {
          if (route) scope.setTag("route", route);
          if (where.routeType) scope.setTag("routeType", where.routeType);
          if (requestId) scope.setTag("requestId", requestId);
          const ids = activeTraceIds();
          if (ids.traceId) scope.setTag("traceId", ids.traceId);
          eventId = Sentry.captureException(err);
        });
      }
      // The same event in the log group: the event id is what ties a GlitchTip event to its line in CloudWatch.
      log.error("error.reported", { err, ...(route ? { route } : {}), ...(requestId ? { requestId } : {}), ...(eventId ? { eventId } : {}) });
    },
    async flush() {
      await tracing?.flush();
      if (errorTracking) await Sentry.flush(2000);
    },
  };
  return started;
}

/** For tests: forget the started state. Not for the apps. */
export function resetServerObservabilityForTests(): void {
  started = undefined;
}

export const getServerObservability = (): ServerObservability | undefined => started;

export { activeTraceIds, initTracing, withSpan } from "./trace";
export { stdoutSink } from "./stdout";
export { whereFrom } from "./where";
