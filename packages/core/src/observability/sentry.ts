import type { ExhaustiveDataCollection } from "@sentry/node";
import { isId, isRouteTemplate } from "./logger";
import { redactText, redactUrl } from "./pii";

// Error tracking (blueprint 1.1): the Sentry SDK sends to GlitchTip, a Sentry-compatible server we run on ECS in Mumbai.
// Two layers keep a person out of an event. The options below switch off what the SDK adds on its own (default personal
// data, local variables, breadcrumbs, tracing, the request). Then `scrubEvent` builds the event that is sent from scratch,
// copying only fields on a list, each checked for shape: a field the SDK adds in some later version is not on the list, so
// it is not sent. When the scrubber cannot read an event it returns null and nothing is sent.

type Json = Record<string, unknown>;
/** The parts of a Sentry event this file reads. Everything is optional because the scrubber trusts nothing. */
export type ErrorEvent = Json & { event_id?: string; level?: string; exception?: { values?: Json[] }; tags?: Record<string, unknown>; contexts?: Json; request?: Json };

const LEVELS = ["fatal", "error", "warning", "log", "info", "debug"];
const ENVIRONMENTS = ["dev", "test", "preview", "staging", "production"];
const PLATFORMS = ["node", "javascript"];
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const SERVICES = ["web", "worker", "browser"];
const ROUTE_TYPES = ["render", "route", "action", "middleware", "proxy", "page"];
// Names a context may carry. A closed list: a name from outside it is dropped, never cleaned.
const RUNTIMES = ["node"];
const OS_NAMES = ["Linux", "Windows", "macOS", "Mac OS X", "Android", "iOS"];
const BROWSER_NAMES = ["Chrome", "Chrome Mobile", "Chrome Mobile WebView", "Firefox", "Firefox Mobile", "Safari", "Mobile Safari", "Edge", "Samsung Internet", "Opera", "Opera Mobile", "UC Browser"];

const EVENT_ID = /^[0-9a-f]{32}$/;
const VERSION = /^v?\d{1,4}(?:\.\d{1,5}){0,3}$/;
const RELEASE = /^(?:sha-[0-9a-f]{7,40}|\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][0-9A-Za-z.-]{1,32})?)$/;
const SLUG = /^[a-z][a-z0-9-]{1,18}[a-z0-9]$/;
const ERROR_TYPE = /^(?:UnhandledRejection|Error|[A-Z][A-Za-z0-9]{0,40}(?:Error|Exception))$/;
const ERROR_CODE = /^(?:[A-Z][A-Z0-9_]{2,40}|[0-9A-Z]{5})$/;
const FUNCTION_NAME = /^(?:(?:async|new|get|set) )?[A-Za-z_$?<][\w$.<>[\]?-]{0,100}$/;
const MODULE_NAME = /^[A-Za-z_$@][\w.@/$-]{0,99}$/;
// A file name or address of ours: starts with a letter, a slash or an angle bracket, and holds a path separator or a dot.
const FILE_NAME = /^(?=.*[/.:<])[A-Za-z/<.][\w@./\\:()[\]~%$<>-]{0,299}$/;
const MECHANISM = /^[a-z][a-z.]{0,39}$/;
const SDK_NAME = /^sentry\.javascript\.[a-z]{2,20}$/;
// Error classes whose message we write ourselves or the engine words without values. Every other message is withheld: an
// engine copies data into some of them (a SyntaxError from JSON.parse quotes the start of the body).
const MESSAGE_TYPES = new Set(["TypeError", "ReferenceError", "ConfigError"]);
export const WITHHELD = "[message withheld]";

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, re: RegExp): string | undefined => (typeof v === "string" && re.test(v) && redactText(v) === v ? v : undefined);
const oneOf = (v: unknown, list: readonly string[]): string | undefined => (typeof v === "string" && list.includes(v) ? v : undefined);
const num = (v: unknown, max = 1e9): number | undefined => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= max ? v : undefined);
const put = <T extends Json>(into: T, key: string, value: unknown): void => {
  if (value !== undefined) (into as Json)[key] = value;
};
const nonEmpty = (o: Json): Json | undefined => (Object.keys(o).length > 0 ? o : undefined);

function scrubFrame(f: unknown): Json | undefined {
  if (!isObj(f)) return undefined;
  const out: Json = {};
  const file = typeof f.filename === "string" ? f.filename.split(/[?#]/)[0]! : undefined;
  const abs = typeof f.abs_path === "string" ? f.abs_path.split(/[?#]/)[0]! : undefined;
  put(out, "filename", file === undefined ? undefined : str(file, FILE_NAME));
  put(out, "abs_path", abs === undefined ? undefined : str(abs, FILE_NAME));
  put(out, "function", str(f.function, FUNCTION_NAME));
  put(out, "module", str(f.module, MODULE_NAME));
  put(out, "lineno", num(f.lineno));
  put(out, "colno", num(f.colno));
  if (typeof f.in_app === "boolean") out.in_app = f.in_app;
  return out;
}

function scrubException(v: unknown): Json | undefined {
  if (!isObj(v)) return undefined;
  const type = str(v.type, ERROR_TYPE) ?? "Error";
  const out: Json = { type };
  out.value = MESSAGE_TYPES.has(type) && typeof v.value === "string" ? redactText(v.value) : WITHHELD;
  if (isObj(v.mechanism)) {
    const m: Json = {};
    put(m, "type", str(v.mechanism.type, MECHANISM));
    if (typeof v.mechanism.handled === "boolean") m.handled = v.mechanism.handled;
    put(out, "mechanism", nonEmpty(m));
  }
  const frames = isObj(v.stacktrace) && Array.isArray(v.stacktrace.frames) ? v.stacktrace.frames.slice(-100).map(scrubFrame).filter((f): f is Json => f !== undefined) : [];
  if (frames.length > 0) out.stacktrace = { frames };
  return out;
}

function scrubContexts(c: unknown): Json | undefined {
  if (!isObj(c)) return undefined;
  const out: Json = {};
  if (isObj(c.runtime)) put(out, "runtime", nonEmpty(pick({ name: oneOf(c.runtime.name, RUNTIMES), version: str(c.runtime.version, VERSION) })));
  if (isObj(c.os)) put(out, "os", nonEmpty(pick({ name: oneOf(c.os.name, OS_NAMES), version: str(c.os.version, VERSION) })));
  if (isObj(c.browser)) put(out, "browser", nonEmpty(pick({ name: oneOf(c.browser.name, BROWSER_NAMES), version: str(c.browser.version, VERSION) })));
  if (isObj(c.trace)) {
    const t = pick({ trace_id: isId(c.trace.trace_id) ? c.trace.trace_id : undefined, span_id: isId(c.trace.span_id) ? c.trace.span_id : undefined });
    put(out, "trace", nonEmpty(t));
  }
  return nonEmpty(out);
}

const pick = (o: Record<string, unknown>): Json => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

function scrubTags(tags: unknown, original: unknown): Json | undefined {
  const out: Json = {};
  if (isObj(tags)) {
    put(out, "route", isRouteTemplate(tags.route) ? tags.route : undefined);
    put(out, "routeType", oneOf(tags.routeType, ROUTE_TYPES));
    put(out, "service", oneOf(tags.service, SERVICES));
    put(out, "requestId", isId(tags.requestId) ? tags.requestId : undefined);
    put(out, "traceId", isId(tags.traceId) ? tags.traceId : undefined);
    put(out, "collegeId", typeof tags.collegeId === "string" && SLUG.test(tags.collegeId) ? tags.collegeId : undefined);
    put(out, "errorCode", str(tags.errorCode, ERROR_CODE));
  }
  // The code of the error that was thrown (ECONNRESET, a Postgres SQLSTATE), when it is a plain token.
  if (out.errorCode === undefined && isObj(original)) put(out, "errorCode", str(original.code, ERROR_CODE));
  return nonEmpty(out);
}

function scrubTransaction(t: unknown): string | undefined {
  if (typeof t !== "string") return undefined;
  const m = /^([A-Z]{3,7}) (\/\S*)$/.exec(t);
  if (!m || !METHODS.includes(m[1]!)) return undefined;
  const path = redactUrl(m[2]!);
  return path === "[address withheld]" ? undefined : `${m[1]} ${path}`;
}

/** The event that may be sent, or null when it cannot be read. `original` is the thrown value, used only for its code. */
export function scrubEvent(event: ErrorEvent, original?: unknown): ErrorEvent | null {
  try {
    if (!isObj(event)) return null;
    const out: Json = {};
    put(out, "event_id", typeof event.event_id === "string" && EVENT_ID.test(event.event_id) ? event.event_id : undefined);
    if (typeof event.timestamp === "number" && Number.isFinite(event.timestamp)) out.timestamp = event.timestamp;
    put(out, "platform", oneOf(event.platform, PLATFORMS));
    put(out, "level", oneOf(event.level, LEVELS));
    put(out, "environment", oneOf(event.environment, ENVIRONMENTS));
    put(out, "release", str(event.release, RELEASE));
    put(out, "transaction", scrubTransaction(event.transaction));
    put(out, "tags", scrubTags(event.tags, original));
    put(out, "contexts", scrubContexts(event.contexts));
    if (isObj(event.request)) {
      const method = oneOf(event.request.method, METHODS);
      const url = typeof event.request.url === "string" ? redactUrl(event.request.url) : undefined;
      put(out, "request", nonEmpty(pick({ method, url: url === "[address withheld]" ? undefined : url })));
    }
    if (isObj(event.exception) && Array.isArray(event.exception.values)) {
      const values = event.exception.values.slice(0, 10).map(scrubException).filter((v): v is Json => v !== undefined);
      if (values.length > 0) out.exception = { values };
    }
    if (isObj(event.sdk)) {
      const s = pick({ name: str(event.sdk.name, SDK_NAME), version: str(event.sdk.version, VERSION) });
      put(out, "sdk", nonEmpty(s));
    }
    return out as ErrorEvent;
  } catch {
    return null;
  }
}

// ---- options ------------------------------------------------------------------------------------------------------------

// Sentry SDK 11 has no `sendDefaultPii`: it was replaced by `dataCollection`, whose defaults COLLECT user info, cookies, headers,
// request bodies, query strings, local variables and database query data. This switches every key off. The type makes the
// build fail when an SDK update adds a key, so a new kind of collection is decided here before it can be on by default.
export const DATA_COLLECTION_OFF = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: false, response: false },
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
} satisfies ExhaustiveDataCollection;

export type SentryOptionsLike = {
  dsn: string;
  environment: string;
  release?: string;
  /** Older SDKs read this. SDK 11 ignores it and reads dataCollection; both are set so a rolled back SDK stays safe. */
  sendDefaultPii: false;
  dataCollection: typeof DATA_COLLECTION_OFF;
  maxBreadcrumbs: 0;
  sendClientReports: false;
  enableLogs: false;
  defaultIntegrations: false;
  tracesSampleRate?: undefined;
  initialScope: { tags: Record<string, string> };
  beforeSend: (event: ErrorEvent, hint?: { originalException?: unknown }) => ErrorEvent | null;
  beforeBreadcrumb: (breadcrumb: unknown, hint?: unknown) => null;
  beforeSendTransaction: (event: unknown, hint?: unknown) => null;
};
export type NodeSentryOptions = SentryOptionsLike & { includeLocalVariables: false; enableRuntimeChannelInjection: false; traceLifecycle: "static" };

type CommonInput = { dsn: string; environment: string; release?: string; collegeId?: string };

/** Throws for a DSN that is not an address of ours: a vendor cloud is outside India (blueprint 1.1, audit M15). */
export function checkDsn(dsn: string): void {
  let url: URL;
  try {
    url = new URL(dsn);
  } catch {
    throw new Error("The error tracking address (DSN) is not an address");
  }
  if (/(^|\.)sentry\.io$/i.test(url.hostname)) throw new Error("The DSN points at sentry.io, which is not in India; use the GlitchTip address of the college");
  const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Error("The DSN must be https (http is allowed only for a local test server)");
  if (!url.username) throw new Error("The DSN has no public key");
}

function common(input: CommonInput, service: string): SentryOptionsLike {
  checkDsn(input.dsn);
  const release = input.release ? str(input.release, RELEASE) : undefined;
  return {
    dsn: input.dsn,
    environment: oneOf(input.environment, ENVIRONMENTS) ?? "production",
    ...(release ? { release } : {}),
    sendDefaultPii: false,
    dataCollection: DATA_COLLECTION_OFF,
    maxBreadcrumbs: 0,
    sendClientReports: false,
    enableLogs: false,
    // Only the integrations each runtime adds by hand (node.ts, browser.ts): nothing that reads a request, a console call,
    // a network call, the local variables or the machine.
    defaultIntegrations: false,
    initialScope: { tags: { service, ...(input.collegeId && SLUG.test(input.collegeId) ? { collegeId: input.collegeId } : {}) } },
    beforeSend: (event, hint) => scrubEvent(event, hint?.originalException),
    beforeBreadcrumb: () => null,
    beforeSendTransaction: () => null,
  };
}

// On the server two more options matter. enableRuntimeChannelInjection off: the SDK would otherwise hook every module the
// process loads to add tracing to libraries, which this service does not use (traces are ours, trace.ts) and which needs
// files a standalone build leaves out. traceLifecycle static: keeps beforeSendTransaction effective, as a second layer.
export const nodeSentryOptions = (input: CommonInput & { service: "web" | "worker" }): NodeSentryOptions => ({
  ...common(input, input.service),
  includeLocalVariables: false,
  enableRuntimeChannelInjection: false,
  traceLifecycle: "static",
});
export const browserSentryOptions = (input: CommonInput): SentryOptionsLike => common(input, "browser");
