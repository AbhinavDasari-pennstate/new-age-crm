import { createHash, timingSafeEqual } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { createLogger, isId, isRouteTemplate, type LogFields, type LogLevel } from "./logger";
import { redactUrl } from "./pii";

// The collector for the Supabase log drain (roadmap R1-M2; blueprint 1.1 Logs). Supabase sends batches of its own log events
// (auth, API gateway, Postgres) to an HTTPS address. This reads each event, keeps the few fields that are ids, numbers or
// names from a closed list, and writes them as log lines to the same log group as the app (the web service's stdout), so
// they are kept 365 days and archived with the rest. What an event says in its message, its headers, its user data and its
// statement text is never read into a record: the parser asks for fields by name and checks the shape of each answer.
//
// The payload shapes here come from Supabase's documentation of its log sources, not from a live drain (a drain needs the
// Supabase Pro plan, which does not exist for this project yet). The parser looks fields up by name at any depth and falls
// back to an "unknown event" line with no content, so a shape that differs loses detail, not safety.

// The fields of a record are candidates: the logger's field shapes (logger.ts) are the gate, and handleDrain writes every
// record through it. So a wrong-shaped value found under a right name is dropped there, and counted.
export type DrainRecord = { level: LogLevel; event: string; fields: LogFields; at?: Date };
export type DrainParse = { records: DrainRecord[]; skipped: number; invalid?: true };

export const MAX_EVENTS = 1000;
export const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_INFLATED_BYTES = 8 * 1024 * 1024;
const MAX_DEPTH = 6;
const MAX_ARRAY = 8;

// Objects the parser does not look inside, whatever they are called: they hold what people sent or are.
const NEVER_ENTER = new Set(["headers", "header", "body", "request_body", "query", "query_string", "params", "payload", "user", "claims", "traits", "identities", "raw_user_meta_data", "raw_app_meta_data", "user_metadata", "app_metadata", "cookies", "user_agent"]);

type Scalar = string | number | boolean;
const isScalar = (v: unknown): v is Scalar => typeof v === "string" || typeof v === "number" || typeof v === "boolean";

// The first scalar stored under one of `names`, looking breadth first through nested objects and the first few array items.
function find(root: unknown, names: readonly string[]): Scalar | undefined {
  let level: unknown[] = [root];
  for (let depth = 0; depth <= MAX_DEPTH && level.length > 0; depth++) {
    const next: unknown[] = [];
    for (const node of level) {
      if (Array.isArray(node)) {
        next.push(...node.slice(0, MAX_ARRAY));
        continue;
      }
      if (node === null || typeof node !== "object") continue;
      for (const name of names) {
        const v = Object.hasOwn(node, name) ? (node as Record<string, unknown>)[name] : undefined;
        if (isScalar(v)) return v;
      }
      for (const [k, v] of Object.entries(node)) if (v !== null && typeof v === "object" && !NEVER_ENTER.has(k.toLowerCase())) next.push(v);
    }
    level = next;
  }
  return undefined;
}

const text = (v: Scalar | undefined): string | undefined => (typeof v === "string" ? v : undefined);
const asInt = (v: Scalar | undefined): number | undefined => {
  if (typeof v === "number") return v;
  return typeof v === "string" && /^\d{1,10}$/.test(v) ? Number(v) : undefined;
};

// A path or URL as a route template, or nothing: the query string goes, an id-like part becomes :id, and what is left must
// still look like a template.
function routeOf(v: Scalar | undefined): string | undefined {
  const s = text(v);
  if (!s || s.length > 400) return undefined;
  let pathOnly = s;
  try {
    if (/^https?:\/\//i.test(s)) pathOnly = new URL(s).pathname;
  } catch {
    return undefined;
  }
  const templ = redactUrl(pathOnly.startsWith("/") ? pathOnly : `/${pathOnly}`);
  return isRouteTemplate(templ) ? templ : undefined;
}

function timeOf(v: Scalar | undefined): Date | undefined {
  let ms: number | undefined;
  if (typeof v === "number") ms = v > 1e17 ? v / 1e6 : v > 1e14 ? v / 1e3 : v > 1e11 ? v : v * 1000;
  else if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})$/.test(v)) ms = Date.parse(v);
  if (ms === undefined || !Number.isFinite(ms)) return undefined;
  const d = new Date(ms);
  const now = Date.now();
  // A time far from now is a wrong clock or a hostile value: use the arrival time instead.
  return Math.abs(d.getTime() - now) < 366 * 24 * 3600 * 1000 ? d : undefined;
}

// The closed list of Supabase Auth audit actions that become part of an event name. Anything else is "supabase.auth.event".
const AUTH_ACTIONS = new Set(["login", "logout", "invite_accepted", "user_signedup", "user_invited", "user_deleted", "user_modified", "user_recovery_requested", "user_confirmation_requested", "user_repeated_signup", "user_reauthenticate_requested", "user_updated_password", "token_refreshed", "token_revoked", "generate_recovery_token", "factor_in_progress", "factor_unenrolled", "challenge_created", "verification_attempted", "factor_deleted", "recovery_codes_generated", "user_signedup_otp"]);

const AUDIT = /^AUDIT: (?:SESSION|OBJECT),\d{1,9},\d{1,9},([A-Z_]{3,10}),([A-Z ]{2,30}),[A-Z ]{0,30},([a-z_][a-z0-9_.]{0,80})?,/;

function levelOf(...candidates: (Scalar | undefined)[]): LogLevel | undefined {
  for (const c of candidates) {
    const v = text(c)?.toLowerCase();
    if (v === "error" || v === "fatal" || v === "panic") return "error";
    if (v === "warning" || v === "warn") return "warn";
  }
  return undefined;
}

function statusLevel(status: number | undefined): LogLevel {
  return status !== undefined && status >= 500 ? "error" : status !== undefined && status >= 400 ? "warn" : "info";
}

const clip = (fields: LogFields): LogFields => Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));

function toRecord(event: unknown): DrainRecord | undefined {
  if (event === null || typeof event !== "object" || Array.isArray(event)) return undefined;
  const message = Object.hasOwn(event, "event_message") ? (event as Record<string, unknown>).event_message : undefined;
  const at = timeOf(find(event, ["timestamp", "time"]));
  const idv = find(event, ["id"]);
  const eventId = isId(idv) ? idv : undefined;
  const base = { ...(at ? { at } : {}) };

  // Postgres: a pgaudit line. Only the class, command and object name are read from it, by a pattern that stops before the
  // statement text.
  const audit = typeof message === "string" ? AUDIT.exec(message) : null;
  if (audit) return { level: "info", event: "supabase.postgres.audit", fields: clip({ source: "supabase.postgres", pgClass: audit[1], pgCommand: audit[2]?.trim(), pgObject: audit[3], eventId }), ...base };

  const severity = find(event, ["error_severity"]);
  const sqlstate = text(find(event, ["sql_state_code", "sqlstate"]));
  if (severity !== undefined) {
    const lvl = levelOf(severity) ?? "info";
    const kind = lvl === "info" ? "supabase.postgres.log" : "supabase.postgres.error";
    return { level: lvl, event: kind, fields: clip({ source: "supabase.postgres", eventId, err: sqlstate ? { code: sqlstate } : undefined }), ...base };
  }

  const method = text(find(event, ["method", "http_method", "request_method"]));
  const route = routeOf(find(event, ["path", "request_path", "url", "uri"]));
  const status = asInt(find(event, ["status_code", "status", "response_status"]));
  const requestId = text(find(event, ["request_id", "sb_request_id", "x_request_id"]));
  const actor = text(find(event, ["actor_id", "user_id"]));
  const action = text(find(event, ["action"]));
  const duration = asInt(find(event, ["duration_ms", "execution_time_ms", "response_time_ms"]));
  const common = { method, route, status, requestId, durationMs: duration, eventId };
  const level = levelOf(find(event, ["level", "severity"])) ?? statusLevel(status);

  const authPath = route?.startsWith("/auth/") === true || (action !== undefined && actor !== undefined);
  if (authPath) {
    const name = action && AUTH_ACTIONS.has(action) ? action : "event";
    return { level, event: `supabase.auth.${name}`, fields: clip({ source: "supabase.auth", ...common, profileId: actor }), ...base };
  }
  if (method !== undefined || route !== undefined || status !== undefined) {
    return { level, event: "supabase.api.request", fields: clip({ source: "supabase.api", ...common }), ...base };
  }
  // A shape this parser does not know: say that an event came, and nothing about what it held.
  return { level: "info", event: "supabase.event", fields: { source: "supabase.unknown" }, ...base };
}

function eventsOf(raw: string): unknown[] | undefined {
  const t = raw.trim();
  if (t === "") return undefined;
  const json = (s: string): unknown => {
    try {
      return JSON.parse(s) as unknown;
    } catch {
      return undefined;
    }
  };
  const whole = json(t);
  if (Array.isArray(whole)) return whole;
  if (whole !== null && typeof whole === "object") {
    const o = whole as Record<string, unknown>;
    for (const key of ["events", "logs", "batch", "data"]) if (Array.isArray(o[key])) return o[key] as unknown[];
    return [whole];
  }
  // Newline delimited JSON.
  const parts = t.split("\n").map((l) => l.trim()).filter(Boolean).map(json);
  return parts.length > 0 && parts.every((p) => p !== null && typeof p === "object") ? parts : undefined;
}

export function parseDrain(raw: string): DrainParse {
  const events = eventsOf(raw);
  if (!events) return { records: [], skipped: 0, invalid: true };
  const records: DrainRecord[] = [];
  let skipped = Math.max(0, events.length - MAX_EVENTS);
  for (const e of events.slice(0, MAX_EVENTS)) {
    let rec: DrainRecord | undefined;
    try {
      rec = toRecord(e);
    } catch {
      rec = undefined;
    }
    if (rec) records.push(rec);
    else skipped++;
  }
  return { records, skipped };
}

export type DrainRequest = { body: Uint8Array; headers: { authorization?: string | undefined; "content-encoding"?: string | undefined } };
export type DrainConfig = { token: string | undefined; sink: (line: string) => void; environment?: string; collegeId?: string };
export type DrainResponse = { status: number; body: Record<string, unknown> };

const digest = (s: string): Buffer => createHash("sha256").update(s).digest();

/**
 * The answer to refuse a caller with, or null when the bearer token is right. The route calls this before it reads a single
 * byte of the body, so an unauthorised upload costs one comparison. No token configured means the collector is off: 503,
 * never open. The comparison is on fixed-length digests, in constant time.
 */
export function refuseDrainCaller(authorization: string | undefined, token: string | undefined): DrainResponse | null {
  if (!token || token.length < 32) return { status: 503, body: { error: "log drain is not set up" } };
  const auth = authorization ?? "";
  const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  return timingSafeEqual(digest(given), digest(token)) ? null : { status: 401, body: { error: "unauthorised" } };
}

/** The whole collector, apart from reading the request: check the token, unzip within a cap, parse, write one line per event. */
export function handleDrain(req: DrainRequest, cfg: DrainConfig): DrainResponse {
  const refused = refuseDrainCaller(req.headers.authorization, cfg.token);
  if (refused) return refused;
  if (req.body.byteLength > MAX_BODY_BYTES) return { status: 413, body: { error: "body too large" } };

  let raw: string;
  try {
    const gz = (req.headers["content-encoding"] ?? "").toLowerCase().includes("gzip");
    raw = new TextDecoder().decode(gz ? gunzipSync(req.body, { maxOutputLength: MAX_INFLATED_BYTES }) : req.body);
  } catch (e) {
    return (e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? { status: 413, body: { error: "body too large" } } : { status: 400, body: { error: "body could not be read" } };
  }

  const parsed = parseDrain(raw);
  if (parsed.invalid) return { status: 400, body: { error: "body is not a batch of events" } };

  let at = new Date();
  const log = createLogger({
    sink: cfg.sink,
    now: () => at,
    base: { service: "collector", ...(cfg.environment ? { environment: cfg.environment } : {}), ...(cfg.collegeId ? { collegeId: cfg.collegeId } : {}) },
  });
  for (const r of parsed.records) {
    at = r.at ?? new Date();
    log[r.level](r.event, r.fields);
  }
  return { status: 200, body: { accepted: parsed.records.length, skipped: parsed.skipped } };
}
