import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { allValues, leaksIn, piiCorpus } from "./pii-corpus";
import { handleDrain, parseDrain, type DrainRequest } from "./supabase-drain";

// Roadmap R1-M2: the Supabase log drain reaches the collector and lands in the same log group, with ids only.
// The payload shapes below are written from what Supabase documents for its log sources; no real drain has been connected
// (it needs the Pro plan), so the staging check "a Supabase auth event reaches CloudWatch in 5 minutes" is NOT verified here.
const corpus = piiCorpus();
const USER = "6f1c2b4e-9d3a-4e57-8a0b-1c2d3e4f5a6b";
const REQ = "0f8fad5b-d9cb-469f-a165-70867728950e";
const EVT = "9b2e1c3d-4f5a-4b6c-8d7e-0a1b2c3d4e5f";
const TOKEN = "drain-" + piiCorpus().tokens[2];

const authEvent = (over: Record<string, unknown> = {}) => ({
  id: EVT,
  timestamp: 1797656400000000,
  event_message: JSON.stringify({ action: "login", actor_username: corpus.emails[0], msg: `login by ${corpus.names[0]} ${corpus.phones[0]}` }),
  metadata: [{ level: "info", component: "api", action: "login", actor_id: USER, actor_username: corpus.emails[0], path: "/token", method: "POST", status: 200, request_id: REQ, msg: corpus.whatsapp[0], headers: { cookie: corpus.tokens[0], "x-forwarded-for": "203.0.113.9" }, raw_user_meta_data: { full_name: corpus.names[0], phone: corpus.phones[0] } }],
  ...over,
});

const parsed = (events: unknown) => parseDrain(JSON.stringify(events));

function req(body: string | Uint8Array, headers: Record<string, string> = {}): DrainRequest {
  return { body: typeof body === "string" ? new TextEncoder().encode(body) : body, headers: { authorization: `Bearer ${TOKEN}`, ...headers } };
}
const lines = () => {
  const out: string[] = [];
  return { out, sink: (l: string) => void out.push(l) };
};

const cfg = (extra: Record<string, unknown> = {}) => ({ token: TOKEN, ...extra });

describe("parseDrain", () => {
  it("turns a Supabase auth event into a log record of ids, with the event's own time", () => {
    const { records, skipped } = parsed([authEvent()]);
    expect(skipped).toBe(0);
    expect(records).toHaveLength(1);
    const r = records[0]!;
    expect(r.event).toBe("supabase.auth.login");
    expect(r.at?.toISOString()).toBe("2026-12-19T05:00:00.000Z");
    expect(r.fields).toEqual({ source: "supabase.auth", method: "POST", route: "/token", status: 200, requestId: REQ, profileId: USER, eventId: EVT });
    expect(leaksIn(JSON.stringify(records), corpus)).toEqual([]);
  });

  it("turns an API request into a route template with no query and no ids", () => {
    const e = (path: string) => ({ id: EVT, timestamp: 1797656400000000, event_message: "GET " + path, metadata: [{ request: [{ method: "GET", path, headers: [{ user_agent: "x" }] }], response: [{ status_code: 200 }] }] });
    const route = (path: string) => parsed([e(path)]).records[0]!.fields.route;
    expect(route(`/rest/v1/leads?phone=eq.${encodeURIComponent(corpus.phones[0]!)}&email=eq.${corpus.emails[0]}`)).toBe("/rest/v1/leads");
    expect(route(`/rest/v1/leads/${USER}`)).toBe("/rest/v1/leads/:id");
    expect(route(`/rest/v1/profiles/${corpus.emails[0]}`)).toBe("/rest/v1/profiles/:id");
    expect(route(`https://x.supabase.co/rest/v1/rpc/svc_adult_enquiry?apikey=${corpus.tokens[2]}`)).toBe("/rest/v1/rpc/svc_adult_enquiry");
    const r = parsed([e("/rest/v1/leads")]).records[0]!;
    expect(r.event).toBe("supabase.api.request");
    expect(r.fields).toMatchObject({ source: "supabase.api", method: "GET", status: 200 });
  });

  it("keeps the class, command and object of a pgaudit line and nothing of its statement", () => {
    const stmt = `insert into app.leads(first_name, phone, email) values ('${corpus.names[0]}','${corpus.phones[0]}','${corpus.emails[0]}')`;
    const line = `AUDIT: SESSION,12,1,WRITE,INSERT,TABLE,app.leads,"${stmt}",<not logged>`;
    const { records } = parsed([{ id: EVT, timestamp: "2026-12-19T05:00:00Z", event_message: line, metadata: [{ parsed: [{ error_severity: "LOG", user_name: "postgres", query: stmt }] }] }]);
    expect(records).toHaveLength(1);
    expect(records[0]!.event).toBe("supabase.postgres.audit");
    expect(records[0]!.fields).toEqual({ source: "supabase.postgres", pgClass: "WRITE", pgCommand: "INSERT", pgObject: "app.leads", eventId: EVT });
    expect(leaksIn(JSON.stringify(records), corpus)).toEqual([]);
  });

  it("keeps an error's severity and SQLSTATE and not its message", () => {
    const { records } = parsed([{ id: EVT, timestamp: 1797656400000000, event_message: `duplicate key value violates unique constraint, Key (phone)=(${corpus.phones[0]}) already exists.`, metadata: [{ parsed: [{ error_severity: "ERROR", sql_state_code: "23505" }] }] }]);
    expect(records[0]!.level).toBe("error");
    expect(records[0]!.event).toBe("supabase.postgres.error");
    expect(records[0]!.fields).toMatchObject({ source: "supabase.postgres", err: { code: "23505" } });
    expect(leaksIn(JSON.stringify(records), corpus)).toEqual([]);
  });

  it("logs a line it cannot place as an unknown event with no content", () => {
    const { records } = parsed([{ event_message: `${corpus.names[0]} ${corpus.phones[0]} ${corpus.emails[0]}`, metadata: { anything: corpus.whatsapp[0] } }]);
    expect(records).toHaveLength(1);
    expect(records[0]!.event).toBe("supabase.event");
    expect(records[0]!.fields).toEqual({ source: "supabase.unknown" });
  });

  it("refuses every corpus value in every field it reads, whichever name it reads them from", () => {
    // The control comes first: the values are in the input, so a pass below means the parser kept them out.
    const names = ["id", "request_id", "sb_request_id", "method", "http_method", "path", "request_path", "url", "status", "status_code", "duration_ms", "actor_id", "user_id", "action", "error_severity", "sql_state_code", "level", "component", "event_message"];
    const seen: string[] = [];
    for (const value of [...allValues(corpus), "../../etc/passwd", "/a/b?x=" + corpus.phones[0], "AUDIT: SESSION,1,1,READ,SELECT,TABLE," + corpus.emails[0] + ",x"]) {
      for (const name of names) {
        const event = { [name]: value, metadata: [{ [name]: value, nested: [{ [name]: value }] }], event_message: name === "event_message" ? value : "x" };
        const input = JSON.stringify([event]);
        // What reaches the log group is what the sink gets, so that is what is checked.
        const { out, sink } = lines();
        const res = handleDrain(req(input), { ...cfg(), sink });
        seen.push(...leaksIn(input, corpus));
        expect(res.status).toBe(200);
        expect(leaksIn(out.join("\n"), corpus), `${name}=${value}`).toEqual([]);
      }
    }
    expect(seen.length).toBeGreaterThan(100);
  });

  it("accepts the batch shapes a drain sends, and skips events past the cap", () => {
    const one = authEvent();
    expect(parsed([one]).records).toHaveLength(1);
    expect(parsed({ events: [one, one] }).records).toHaveLength(2);
    expect(parsed(one).records).toHaveLength(1);
    expect(parseDrain([one, one].map((e) => JSON.stringify(e)).join("\n")).records).toHaveLength(2);
    const many = Array.from({ length: 1200 }, () => one);
    const r = parsed(many);
    expect(r.records).toHaveLength(1000);
    expect(r.skipped).toBe(200);
  });

  it("does not follow nesting deeper than it needs to", () => {
    let deep: unknown = { path: "/auth/v1/deep", method: "GET", status: 200 };
    for (let i = 0; i < 50; i++) deep = { metadata: [deep] };
    const r = parsed([deep]);
    expect(r.records[0]!.event).toBe("supabase.event");
  });

  it("returns nothing for text that is not JSON", () => {
    expect(parseDrain("not json at all " + corpus.phones[0])).toEqual({ records: [], skipped: 0, invalid: true });
  });
});

describe("handleDrain", () => {
  it("writes one log line per event, in the collector's own service, with no personal data", () => {
    const { out, sink } = lines();
    const res = handleDrain(req(JSON.stringify([authEvent(), authEvent()])), { ...cfg(), sink });
    expect(res).toEqual({ status: 200, body: { accepted: 2, skipped: 0 } });
    const records = out.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ ts: "2026-12-19T05:00:00.000Z", level: "info", event: "supabase.auth.login", service: "collector", source: "supabase.auth", requestId: REQ, profileId: USER });
    expect(leaksIn(out.join("\n"), corpus)).toEqual([]);
  });

  it("takes a gzipped body, which is how the drain sends a large batch", () => {
    const { out, sink } = lines();
    const res = handleDrain(req(gzipSync(JSON.stringify([authEvent()])), { "content-encoding": "gzip" }), { ...cfg(), sink });
    expect(res.status).toBe(200);
    expect(out).toHaveLength(1);
  });

  it("refuses a request with no token, a wrong token or another scheme, and writes nothing", () => {
    for (const authorization of [undefined, "", "Bearer", "Bearer wrong", `Basic ${TOKEN}`, TOKEN, `Bearer ${TOKEN}x`]) {
      const { out, sink } = lines();
      const r = { body: new TextEncoder().encode(JSON.stringify([authEvent()])), headers: authorization === undefined ? {} : { authorization } };
      expect(handleDrain(r, { ...cfg(), sink }).status, String(authorization)).toBe(401);
      expect(out).toEqual([]);
    }
  });

  it("is off, not open, when no token is configured", () => {
    for (const token of [undefined, "", "short"]) {
      const { out, sink } = lines();
      expect(handleDrain(req(JSON.stringify([authEvent()])), { token, sink }).status).toBe(503);
      expect(out).toEqual([]);
    }
  });

  it("refuses a body that is too big raw or too big once unzipped, before reading it", () => {
    const { out, sink } = lines();
    expect(handleDrain(req(new Uint8Array(2 * 1024 * 1024 + 1)), { ...cfg(), sink }).status).toBe(413);
    const bomb = gzipSync(Buffer.alloc(40 * 1024 * 1024, 0x20));
    expect(bomb.length).toBeLessThan(200_000);
    expect(handleDrain(req(bomb, { "content-encoding": "gzip" }), { ...cfg(), sink }).status).toBe(413);
    expect(out).toEqual([]);
  });

  it("answers 400 for a body that is not JSON and does not echo it", () => {
    const { out, sink } = lines();
    const res = handleDrain(req("hello " + corpus.phones[0]), { ...cfg(), sink });
    expect(res.status).toBe(400);
    expect(leaksIn(JSON.stringify(res), corpus)).toEqual([]);
    expect(handleDrain(req("not gzip at all", { "content-encoding": "gzip" }), { ...cfg(), sink }).status).toBe(400);
    expect(out).toEqual([]);
  });
});
