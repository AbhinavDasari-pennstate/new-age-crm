// The one way the product writes a log line (blueprint 1.1 Logs and traces, C-5). A line is one JSON object whose fields come
// from a closed list, and each field has a shape its value must fit: an id field takes an id, a number field takes a number
// in a range no phone number or Aadhaar fits, a route field takes a route template. A value that does not fit is dropped and
// only counted, so a name, a phone, an email, a date of birth or a token cannot reach a log through a field that exists for
// something else. There is no free-text field. The list grows when a feature needs a new field, in this file, in review.

export type LogLevel = "debug" | "info" | "warn" | "error";

type Kind =
  | { kind: "id" }
  | { kind: "slug" }
  | { kind: "bool" }
  | { kind: "int"; min: number; max: number }
  | { kind: "enum"; values: readonly string[] }
  | { kind: "route" }
  | { kind: "name" }
  | { kind: "sqlobject" }
  | { kind: "err" };

const id: Kind = { kind: "id" };
const int = (min: number, max: number): Kind => ({ kind: "int", min, max });
const oneOf = (...values: string[]): Kind => ({ kind: "enum", values });

const FIELDS: Record<string, Kind> = {
  // Who and what, by id only.
  requestId: id, traceId: id, spanId: id, parentSpanId: id, tenantId: id, leadId: id, profileId: id, staffUserId: id,
  accountHolderId: id, membershipId: id, consentId: id, noticeId: id, auditId: id, jobId: id, eventId: id, programmeId: id,
  intakeId: id, teamId: id, enquiryRef: id,
  // Where. The college and the service are set once at start-up and ride on every line.
  collegeId: { kind: "slug" },
  service: oneOf("web", "worker", "browser", "collector", "ci"),
  environment: oneOf("dev", "test", "preview", "staging", "production"),
  source: oneOf("app", "supabase.auth", "supabase.api", "supabase.postgres", "supabase.unknown"),
  // What happened.
  method: oneOf("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"),
  route: { kind: "route" },
  // The name of a span we started ourselves, written like an event name (trace.ts).
  spanName: { kind: "name" },
  status: int(100, 599),
  outcome: oneOf("ok", "accepted", "refused", "failed", "skipped", "retried", "dropped"),
  role: oneOf("DIR", "LDR", "ADM", "DPO", "MKM", "MKE", "TL", "CNS", "TC", "SCR", "MOF", "ACC", "APL", "GRD"),
  // The kind of an audit alert the worker raises (R1-M13): a closed list, so the line never carries what the alert was about.
  alertKind: oneOf("chain_broken", "reveal_limit", "access_denied_flood", "breach_opened", "break_glass", "ship_failed", "payment_gap", "other"),
  spanKind: oneOf("server", "client", "internal", "producer", "consumer"),
  spanStatus: oneOf("unset", "ok", "error"),
  pgClass: oneOf("READ", "WRITE", "FUNCTION", "ROLE", "DDL", "MISC", "MISC_SET"),
  pgCommand: oneOf("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "COPY", "CALL", "DO", "EXECUTE", "CREATE TABLE", "ALTER TABLE", "DROP TABLE", "CREATE FUNCTION", "ALTER FUNCTION", "DROP FUNCTION", "CREATE POLICY", "ALTER POLICY", "DROP POLICY", "CREATE ROLE", "ALTER ROLE", "DROP ROLE", "GRANT", "REVOKE", "CREATE INDEX", "CREATE TRIGGER", "CREATE SCHEMA", "SET", "SHOW"),
  // The name of a table or function in a pgaudit line, `schema.name`. Never the statement.
  pgObject: { kind: "sqlobject" },
  ok: { kind: "bool" },
  // How much. No range reaches a ten digit phone number or a twelve digit Aadhaar.
  durationMs: int(0, 3_600_000),
  count: int(0, 1_000_000),
  rows: int(0, 1_000_000),
  attempt: int(0, 1000),
  // The document scan (R2-M4): how many files of one pass ended which way.
  clean: int(0, 1_000_000), infected: int(0, 1_000_000), refused: int(0, 1_000_000), errored: int(0, 1_000_000), waiting: int(0, 1_000_000),
  failed: int(0, 1_000_000), deleted: int(0, 1_000_000),
  bytes: int(0, 2_147_483_647),
  // An error: only its class and its code are kept, never its message.
  err: { kind: "err" },
};

export const LOG_FIELD_NAMES: readonly string[] = Object.keys(FIELDS);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX_TRACE = /^(?:[0-9a-f]{32}|[0-9a-f]{16})$/;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const ENQUIRY_REF = /^NA-\d{2}-\d{6}$/;
const SLUG = /^[a-z][a-z0-9-]{1,18}[a-z0-9]$/;
// `schema.name`: each part is a lower-case identifier of at most 30 characters (a key like sk_ plus 32 hex does not fit) that
// is not a long run of hex, and no part has a run of six digits.
const SQL_PART = "(?![0-9a-f_]{12,}(?:\\.|$))[a-z_][a-z0-9_]{0,29}";
const SQL_OBJECT = new RegExp(`^(?!.*\\d{6})${SQL_PART}(?:\\.${SQL_PART})?$`);
const EVENT = /^[a-z][a-z0-9_]{0,31}(\.[a-z][a-z0-9_]{0,31}){0,3}$/;
const ERROR_NAME = /^(?:Error|[A-Z][A-Za-z0-9]{0,40}(?:Error|Exception))$/;
const ERROR_CODE = /^(?:[A-Z][A-Z0-9_]{2,40}|[0-9A-Z]{5})$/;
// A route template: lower-case words, dashes and dots, with [param] or :param for the part that varies. A digit-only part,
// an id, an address, a query string or a long run of hex (a key or a token) is not a template.
const ROUTE_PART = /^(?:(?![0-9a-f_-]{12,}$)[a-z_][a-z0-9_.-]{0,29}|\[[a-zA-Z]{1,20}\]|\[\.\.\.[a-zA-Z]{1,20}\]|:[a-zA-Z]{1,20}|\*|\([a-z]{1,20}\))$/;

export const isId = (v: unknown): v is string => typeof v === "string" && (UUID.test(v) || HEX_TRACE.test(v) || ULID.test(v) || ENQUIRY_REF.test(v));
export const isRouteTemplate = (v: unknown): v is string => {
  if (typeof v !== "string" || v.length > 120 || !v.startsWith("/")) return false;
  if (v === "/") return true;
  const parts = v.slice(1).split("/");
  return parts.every((p) => ROUTE_PART.test(p)) && !parts.some((p) => UUID.test(p));
};
export const isEventName = (v: unknown): v is string => typeof v === "string" && EVENT.test(v);

// The cleaned value of one field, or undefined when it does not fit.
function clean(spec: Kind, value: unknown): string | number | boolean | undefined {
  switch (spec.kind) {
    case "id":
      return isId(value) ? value : undefined;
    case "slug":
      return typeof value === "string" && SLUG.test(value) ? value : undefined;
    case "bool":
      return typeof value === "boolean" ? value : undefined;
    case "int":
      return typeof value === "number" && Number.isSafeInteger(value) && value >= spec.min && value <= spec.max ? value : undefined;
    case "enum":
      return typeof value === "string" && spec.values.includes(value) ? value : undefined;
    case "route":
      return isRouteTemplate(value) ? value : undefined;
    case "name":
      return isEventName(value) ? value : undefined;
    case "sqlobject":
      return typeof value === "string" && SQL_OBJECT.test(value) ? value : undefined;
    case "err":
      return undefined;
  }
}

// What an error value contributes: its class name and its code, when each is a plain token. Never its message, never a stack.
function fromError(value: unknown): { errorName?: string; errorCode?: string } {
  if (typeof value !== "object" || value === null) return {};
  const name = (value as { name?: unknown }).name;
  const code = (value as { code?: unknown }).code;
  return {
    ...(typeof name === "string" && ERROR_NAME.test(name) ? { errorName: name } : {}),
    ...(typeof code === "string" && ERROR_CODE.test(code) ? { errorCode: code } : {}),
  };
}

export type LogFields = Record<string, unknown>;
export type LogRecord = { ts: string; level: LogLevel; event: string; dropped?: number } & Record<string, unknown>;

// Returns the cleaned fields and how many were refused. Keys outside the list, and values outside their shape, count as refused;
// their keys are named only in strict mode, which tests use (a key can itself be data when an object is keyed by a phone).
function filter(fields: LogFields): { kept: Record<string, string | number | boolean>; dropped: number; droppedKeys: string[] } {
  const kept: Record<string, string | number | boolean> = {};
  const droppedKeys: string[] = [];
  let dropped = 0;
  for (const [key, value] of Object.entries(fields)) {
    const spec = Object.hasOwn(FIELDS, key) ? FIELDS[key] : undefined;
    if (!spec) {
      dropped++;
      droppedKeys.push(key);
      continue;
    }
    if (spec.kind === "err") {
      const e = fromError(value);
      const got = Object.keys(e).length;
      Object.assign(kept, e);
      if (got === 0) {
        dropped++;
        droppedKeys.push(key);
      }
      continue;
    }
    const v = clean(spec, value);
    if (v === undefined) {
      dropped++;
      droppedKeys.push(key);
    } else {
      kept[key] = v;
    }
  }
  return { kept, dropped, droppedKeys };
}

export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  /** A logger that adds these fields to every line. */
  child(fields: LogFields): Logger;
}

export type LoggerOptions = {
  /** Gets each finished line, with no trailing newline. */
  sink: (line: string) => void;
  now?: () => Date;
  /** Set once at start-up: service, environment, collegeId. A bad value throws here, not on some request later. */
  base?: LogFields;
  /** Adds the active trace and span ids to a line. Supplied by the tracing set-up. */
  correlate?: () => { traceId?: string; spanId?: string };
  /** Throws, naming the keys, when a field is refused. For tests; the apps run without it. */
  strict?: boolean;
};

export function createLogger(options: LoggerOptions): Logger {
  const now = options.now ?? (() => new Date());
  const strict = options.strict === true;
  const base = filter(options.base ?? {});
  if (base.droppedKeys.length > 0) throw new Error(`log base field not allowed or malformed: ${base.droppedKeys.join(", ")}`);
  return build(options, now, strict, base.kept, 0);
}

function build(options: LoggerOptions, now: () => Date, strict: boolean, bound: Record<string, string | number | boolean>, boundDropped: number): Logger {
  const write = (level: LogLevel, event: string, fields: LogFields = {}): void => {
    const { kept, dropped, droppedKeys } = filter(fields);
    if (strict && droppedKeys.length > 0) throw new Error(`log fields refused on ${event}: ${droppedKeys.join(", ")}`);
    const total = dropped + boundDropped;
    const record: Record<string, unknown> = {
      ts: now().toISOString(),
      level,
      event: isEventName(event) ? event : "log.invalid_event",
      ...bound,
      ...kept,
    };
    if (options.correlate) {
      const c = options.correlate();
      if (isId(c.traceId)) record.traceId ??= c.traceId;
      if (isId(c.spanId)) record.spanId ??= c.spanId;
    }
    if (total > 0) record.dropped = total;
    try {
      options.sink(JSON.stringify(record));
    } catch {
      // A log line must never take a request down.
    }
  };
  return {
    debug: (e, f) => write("debug", e, f),
    info: (e, f) => write("info", e, f),
    warn: (e, f) => write("warn", e, f),
    error: (e, f) => write("error", e, f),
    child(fields) {
      const { kept, dropped, droppedKeys } = filter(fields);
      if (strict && droppedKeys.length > 0) throw new Error(`log child fields refused: ${droppedKeys.join(", ")}`);
      return build(options, now, strict, { ...bound, ...kept }, boundDropped + dropped);
    },
  };
}
