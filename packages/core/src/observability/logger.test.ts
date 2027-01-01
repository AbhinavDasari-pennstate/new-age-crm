import { describe, expect, it } from "vitest";
import { createLogger, LOG_FIELD_NAMES, type LogRecord } from "./logger";
import { allValues, leaksIn, piiCorpus } from "./pii-corpus";
import { roleNames } from "../rbac/nav.generated";

// Roadmap R1-M2: a payload with name, phone, email and WhatsApp text produces log output with ids only.
const LEAD = "6f1c2b4e-9d3a-4e57-8a0b-1c2d3e4f5a6b";
const REQ = "0f8fad5b-d9cb-469f-a165-70867728950e";
const corpus = piiCorpus();

function capture(base?: Parameters<typeof createLogger>[0]["base"]) {
  const lines: string[] = [];
  const log = createLogger({ sink: (l) => lines.push(l), now: () => new Date("2026-12-19T05:00:00.000Z"), ...(base ? { base } : {}) });
  const records = (): LogRecord[] => lines.map((l) => JSON.parse(l) as LogRecord);
  return { log, lines, records };
}

describe("logger: ids only", () => {
  it("logs the ids of a payload and none of the personal data in it", () => {
    const { log, lines, records } = capture({ service: "web", environment: "staging", collegeId: "demo" });
    log.info("enquiry.received", {
      leadId: LEAD,
      requestId: REQ,
      name: "Priya Sharma",
      phone: "+919876543210",
      email: "priya.sharma@example.com",
      whatsapp: "Hi, I am Priya Sharma, my number is 9876543210, please call me about BSc Physics",
      dob: "14/03/2006",
    });
    expect(lines).toHaveLength(1);
    expect(records()[0]).toEqual({
      ts: "2026-12-19T05:00:00.000Z",
      level: "info",
      event: "enquiry.received",
      service: "web",
      environment: "staging",
      collegeId: "demo",
      leadId: LEAD,
      requestId: REQ,
      dropped: 5,
    });
    expect(leaksIn(lines[0]!, corpus)).toEqual([]);
  });

  it("writes one JSON object per line, so CloudWatch can query each field", () => {
    const { log, lines } = capture();
    log.warn("rate.limited", { count: 3 });
    log.error("route.failed", { status: 500 });
    expect(lines).toHaveLength(2);
    for (const l of lines) {
      expect(l).not.toContain("\n");
      expect(() => JSON.parse(l)).not.toThrow();
    }
  });

  it("keeps a value only when its shape fits the field, so an id field cannot carry a person", () => {
    const { log, lines } = capture();
    for (const key of LOG_FIELD_NAMES) {
      for (const v of allValues(corpus)) {
        log.info("probe.field", { [key]: v });
        log.info("probe.field", { [key]: [v] });
        log.info("probe.field", { [key]: { nested: v } });
      }
    }
    expect(lines.length).toBeGreaterThan(300);
    const leaked = lines.flatMap((l) => leaksIn(l, corpus));
    expect(leaked).toEqual([]);
  });

  // A six digit number is a fine count, so the range cannot tell an OTP from one; what it does refuse is every ten digit phone
  // number and every twelve digit Aadhaar.
  it("refuses a number that is really a phone or an Aadhaar in a numeric field", () => {
    const { log, lines } = capture();
    for (const n of [9876543210, 6000000000, 9999999999, 234567890123]) {
      log.info("probe.number", { count: n, durationMs: n, bytes: n, status: n, attempt: n });
    }
    expect(lines.flatMap((l) => leaksIn(l, corpus))).toEqual([]);
    for (const l of lines) expect(JSON.parse(l)).toMatchObject({ dropped: 5 });
  });

  it("replaces an event name that is a sentence with a fixed marker, never the sentence", () => {
    const { log, lines, records } = capture();
    for (const v of allValues(corpus)) log.info(`could not send the code to ${v}`);
    expect(records().every((r) => r.event === "log.invalid_event")).toBe(true);
    expect(lines.flatMap((l) => leaksIn(l, corpus))).toEqual([]);
  });

  it("takes an error's class and code, never its message or stack text", () => {
    const { log, lines, records } = capture();
    const err = Object.assign(new TypeError("Cannot save Priya Sharma 9876543210 priya.sharma@example.com"), { code: "ECONNRESET" });
    log.error("route.failed", { err });
    expect(records()[0]).toMatchObject({ errorName: "TypeError", errorCode: "ECONNRESET" });
    expect(lines.flatMap((l) => leaksIn(l, corpus))).toEqual([]);
    log.error("route.failed", { err: new Error(corpus.whatsapp[0]) });
    log.error("route.failed", { err: "Priya Sharma" });
    log.error("route.failed", { err: Object.assign(new Error("x"), { name: "Priya Sharma", code: "9876543210" }) });
    expect(lines.flatMap((l) => leaksIn(l, corpus))).toEqual([]);
  });

  it("accepts a route template and drops a route that holds an id, a number or an address", () => {
    const { log, records } = capture();
    log.info("http.request", { route: "/staff/users/[id]", method: "POST", status: 303, durationMs: 41 });
    log.info("http.request", { route: "/staff/leads/priya.sharma@example.com" });
    log.info("http.request", { route: "/api/v1/enquiry/9876543210" });
    log.info("http.request", { route: `/staff/leads/${LEAD}` });
    log.info("http.request", { route: "/enquire?phone=9876543210" });
    const [ok, ...bad] = records();
    expect(ok).toMatchObject({ route: "/staff/users/[id]", method: "POST", status: 303, durationMs: 41 });
    for (const r of bad) expect(r).toMatchObject({ dropped: 1 });
    expect(bad.every((r) => !("route" in r))).toBe(true);
  });

  it("carries base fields on every line and lets a child add ids without losing them", () => {
    const { log, records } = capture({ service: "worker", environment: "production", collegeId: "demo" });
    const child = log.child({ requestId: REQ });
    child.info("job.done", { count: 2 });
    expect(records()[0]).toMatchObject({ service: "worker", environment: "production", collegeId: "demo", requestId: REQ, count: 2 });
    expect(() => log.child({ name: "Priya" } as never)).not.toThrow();
  });

  it("refuses a base field that is not on the list or does not fit, so a bad start-up value cannot ride on every line", () => {
    expect(() => createLogger({ sink: () => undefined, base: { service: "Priya Sharma" as never } })).toThrow(/service/);
    expect(() => createLogger({ sink: () => undefined, base: { collegeId: "9876543210 Priya" } })).toThrow(/collegeId/);
  });

  it("never lets a failing sink break the caller", () => {
    const log = createLogger({ sink: () => { throw new Error("disk full"); } });
    expect(() => log.info("still.running")).not.toThrow();
  });

  it("in strict mode names the keys it would drop, never their values", () => {
    const log = createLogger({ sink: () => undefined, strict: true });
    let message = "";
    try {
      log.info("enquiry.received", { leadId: LEAD, name: "Priya Sharma", phone: "9876543210" });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain("name");
    expect(message).toContain("phone");
    expect(leaksIn(message, corpus)).toEqual([]);
  });
});

describe("logger: the kind of an audit alert (R1-M13)", () => {
  it("keeps a kind from the closed list and drops anything else, so an alert line never carries what it was about", () => {
    const { log, records } = capture();
    log.error("audit.alert", { alertKind: "breach_opened" });
    log.error("audit.alert", { alertKind: "Priya Sharma 9876543210" });
    log.error("audit.alert", { alertKind: "payment_gap" });
    expect(records()[0]).toMatchObject({ event: "audit.alert", level: "error", alertKind: "breach_opened" });
    expect(records()[1]).not.toHaveProperty("alertKind");
    expect(records()[2]).toMatchObject({ alertKind: "payment_gap" });
    expect(JSON.stringify(records()[1])).not.toContain("Priya");
  });
});

describe("the role field", () => {
  it("keeps the code of every staff role of rbac.yaml, so a line about a marketing or scrutiny person says who", () => {
    const { log, records } = capture();
    for (const role of Object.keys(roleNames)) log.info("staff.role", { role });
    expect(records().map((r) => r.role)).toEqual(Object.keys(roleNames));
  });
});
