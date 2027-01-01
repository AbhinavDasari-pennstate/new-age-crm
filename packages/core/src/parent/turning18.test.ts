import { describe, expect, it } from "vitest";
import { FakeAuthBackend, FakeCaptcha, InMemoryOtpGate } from "../auth/fakes";
import { OtpService } from "../auth/otp-service";
import { FakeContactProtector } from "../enquiry/fakes";
import { FakeDigiLocker } from "./fakes";
import { ClaimService, PostgrestTurning18Writer, Turning18Job, type ClaimDigiLockerStatus, type ClaimStatus, type PendingNotice, type Turning18Writer } from "./turning18";

class MemoryWriter implements Turning18Writer {
  scans: string[] = [];
  erases: string[] = [];
  sent: string[] = [];
  queue: PendingNotice[] = [];
  claimStartAnswer: ClaimStatus = "started";
  digilockerAnswer: ClaimDigiLockerStatus = "claimed";
  calls: unknown[][] = [];
  async scan(on: string) { this.scans.push(on); return { casesOpened: 1, reminders: 2 }; }
  async pending() { return this.queue.filter((n) => !this.sent.includes(n.id)); }
  async markSent(id: string) { this.sent.push(id); return true; }
  async eraseFrozen(on: string) { this.erases.push(on); return 3; }
  sealAnswer: "sealed" | "not_started" = "sealed";
  async claimStart(...a: unknown[]) { this.calls.push(["claimStart", ...a]); return { status: this.claimStartAnswer, leadId: "lead-1" }; }
  async claimSeal(...a: unknown[]) { this.calls.push(["claimSeal", ...a]); return this.sealAnswer; }
  async claimDigiLocker(...a: unknown[]) { this.calls.push(["claimDigiLocker", ...a]); return this.digilockerAnswer; }
  async requestRecovery() { return "requested" as const; }
  async recordVerifiedDob() { return "frozen" as const; }
}
const notice = (id: string): PendingNotice => ({ id, caseId: "c", leadId: "l", audience: "parent", kind: "first", dueOn: "2030-05-05", cleared: true });

describe("the daily job with a fake clock", () => {
  it("runs the date it is given, not today's", async () => {
    const w = new MemoryWriter();
    const r = await new Turning18Job({ writer: w, today: () => "2026-12-19" }).run("2030-05-05");
    expect(w.scans).toEqual(["2030-05-05"]);
    expect(w.erases).toEqual(["2030-05-05"]);
    expect(r).toMatchObject({ casesOpened: 1, reminders: 2, erased: 3 });
  });
  it("uses the injected clock when no date is given", async () => {
    const w = new MemoryWriter();
    await new Turning18Job({ writer: w, today: () => "2031-01-02" }).run();
    expect(w.scans).toEqual(["2031-01-02"]);
  });
  it("refuses a date that is not a date", async () => {
    await expect(new Turning18Job({ writer: new MemoryWriter() }).run("tomorrow")).rejects.toThrow(/YYYY-MM-DD/);
  });
  it("leaves every notice queued when no notifier is set up", async () => {
    const w = new MemoryWriter();
    w.queue = [notice("a"), notice("b")];
    const r = await new Turning18Job({ writer: w }).run("2030-05-05");
    expect(r).toMatchObject({ delivered: 0, queued: 2 });
    expect(w.sent).toEqual([]);
  });
  it("gives a notifier nothing while the notices are not cleared, and counts them as queued", async () => {
    const w = new MemoryWriter();
    w.queue = [{ ...notice("a"), cleared: false }, { ...notice("b"), cleared: false }, notice("c")];
    const taken: string[] = [];
    const r = await new Turning18Job({ writer: w, notifier: { send: async (n) => void taken.push(n.id) } }).run("2030-05-05");
    expect(taken).toEqual(["c"]);
    expect(w.sent).toEqual(["c"]);
    expect(r).toMatchObject({ delivered: 1, failed: 0, queued: 2 });
  });
  it("marks a notice sent only after the notifier took it, and keeps the one that failed", async () => {
    const w = new MemoryWriter();
    w.queue = [notice("a"), notice("b"), notice("c")];
    const taken: string[] = [];
    const r = await new Turning18Job({ writer: w, notifier: { send: async (n) => { if (n.id === "b") throw new Error("gateway down"); taken.push(n.id); } } }).run("2030-05-05");
    expect(taken).toEqual(["a", "c"]);
    expect(w.sent).toEqual(["a", "c"]);
    expect(r).toMatchObject({ delivered: 2, failed: 1, queued: 1 });
  });
});

function claims(digilocker = new FakeDigiLocker({ good: { tokenRef: "tok-1", name: "Dr Asha Kumari Rao", dob: "2012-05-05" }, other: { tokenRef: "tok-2", name: "Someone Else", dob: "2012-05-05" } })) {
  const auth = new FakeAuthBackend();
  const otp = new OtpService({ captcha: new FakeCaptcha(), gate: new InMemoryOtpGate(), auth, hashSecret: "test-secret" });
  const writer = new MemoryWriter();
  const ended: string[] = [];
  const service = new ClaimService({ otp, writer, digilocker, endSession: async (t) => void ended.push(t), mask: () => "s***@x.example", protector: new FakeContactProtector(), today: () => "2030-05-06" });
  return { service, auth, writer, ended };
}
const own = { channel: "email" as const, contact: "student@example.com" };
const ctx = { ip: "203.0.113.9", captchaToken: "valid-captcha" };

describe("the student's claim", () => {
  it("sends the code to the student's own contact", async () => {
    const c = claims();
    expect(await c.service.start({ ...own, ...ctx })).toEqual({ ok: true });
    expect(c.auth.sent).toEqual([{ channel: "email", identifier: "student@example.com" }]);
  });
  it("looks nothing up until the code is right, and then passes the masked contact, never the contact", async () => {
    const c = claims();
    await c.service.start({ ...own, ...ctx });
    expect(await c.service.complete({ ...own, code: "000000", enquiryRef: "NA-30-000001", dob: "2012-05-05" })).toMatchObject({ ok: false, reason: "invalid" });
    expect(c.writer.calls).toEqual([]);
    const ok = await c.service.complete({ ...own, code: "123456", enquiryRef: "NA-30-000001", dob: "2012-05-05" });
    expect(ok).toMatchObject({ ok: true });
    expect(c.writer.calls.map((x) => x[0])).toEqual(["claimStart", "claimSeal"]);
    expect(JSON.stringify(c.writer.calls[0]!.slice(2))).not.toContain("student@example.com");
    expect(c.writer.calls[0]![4]).toBe("s***@x.example");
  });
  it("seals the student's own contact against the profile, in the shape the profile's own columns accept", async () => {
    const c = claims();
    await c.service.start({ ...own, ...ctx });
    await c.service.complete({ ...own, code: "123456", enquiryRef: "NA-30-000001", dob: "2012-05-05" });
    const [, userId, sealed] = c.writer.calls[1]! as [string, string, { email_masked: string | null; email_enc: string | null; phone_enc: string | null }];
    expect(userId).toBeTruthy();
    expect(sealed.email_masked).toBe("s***@e***.com");
    expect(sealed.email_enc).toMatch(/^\\x[0-9a-f]+$/);
    expect(sealed.phone_enc).toBeNull();
  });
  it("ends the session when the contact cannot be sealed, so no half claim is left", async () => {
    const c = claims();
    c.writer.sealAnswer = "not_started";
    await c.service.start({ ...own, ...ctx });
    await expect(c.service.complete({ ...own, code: "123456", enquiryRef: "NA-30-000001", dob: "2012-05-05" })).rejects.toThrow(/seal/);
    expect(c.ended).toHaveLength(1);
  });
  it.each(["not_found", "taken", "has_profile", "rate_limited"] as const)("ends the session and hands over nothing on %s", async (answer) => {
    const c = claims();
    c.writer.claimStartAnswer = answer;
    await c.service.start({ ...own, ...ctx });
    expect(await c.service.complete({ ...own, code: "123456", enquiryRef: "NA-30-000001", dob: "2012-05-05" })).toEqual({ ok: false, reason: answer });
    expect(c.ended).toHaveLength(1);
  });
  it("refuses a reference or a date that cannot be one, before sending a code to the database", async () => {
    const c = claims();
    await c.service.start({ ...own, ...ctx });
    expect(await c.service.complete({ ...own, code: "123456", enquiryRef: "x", dob: "2012-05-05" })).toEqual({ ok: false, reason: "invalid" });
    expect(await c.service.complete({ ...own, code: "123456", enquiryRef: "NA-30-000001", dob: "2031-01-01" })).toEqual({ ok: false, reason: "invalid" });
    expect(c.writer.calls).toEqual([]);
  });
  it("DigiLocker passes the verified name and date to the database, which decides the match", async () => {
    const c = claims();
    expect(await c.service.verifyWithDigiLocker("u1", "good")).toEqual({ ok: true });
    expect(c.writer.calls).toEqual([["claimDigiLocker", "u1", "tok-1", "Dr Asha Kumari Rao", "2012-05-05"]]);
  });
  it.each([["no_match"], ["not_started"], ["rate_limited"]] as const)("a database answer of %s moves nothing and is reported", async (answer) => {
    const c = claims();
    c.writer.digilockerAnswer = answer;
    expect(await c.service.verifyWithDigiLocker("u1", "other")).toEqual({ ok: false, reason: answer });
  });
  it("an unknown person or an outage at DigiLocker never reaches the database", async () => {
    const c = claims(new FakeDigiLocker({ down: "down" }));
    expect(await c.service.verifyWithDigiLocker("u1", "x")).toEqual({ ok: false, reason: "declined" });
    expect(await c.service.verifyWithDigiLocker("u1", "down")).toEqual({ ok: false, reason: "unavailable" });
    expect(c.writer.calls).toEqual([]);
  });
  it("asks for staff help", async () => {
    expect(await claims().service.requestStaffCheck("u1")).toBe("requested");
  });
  it("knows a date that is not an adult's", () => {
    expect(ClaimService.dobProblem("2012-05-05", "2030-05-06")).toBeNull();
    expect(ClaimService.dobProblem("2012-05-05", "2030-05-04")).toBe("not_adult");
    expect(ClaimService.dobProblem("2031-01-01", "2030-05-04")).toBe("invalid");
    expect(ClaimService.dobProblem("", "2030-05-04")).toBe("invalid");
  });
});

describe("PostgrestTurning18Writer", () => {
  const writer = (answer: unknown, seen: { url?: string; body?: unknown } = {}) =>
    new PostgrestTurning18Writer({ baseUrl: "https://db.example", serviceKey: "svc", fetch: (async (url: string, init: RequestInit) => { seen.url = url; seen.body = JSON.parse(String(init.body)); return Response.json(answer); }) as unknown as typeof fetch });
  it("sends the date as the clock, with the function's own argument name", async () => {
    const seen: { url?: string; body?: unknown } = {};
    expect(await writer({ cases_opened: 1, reminders: 0 }, seen).scan("2030-05-05")).toEqual({ casesOpened: 1, reminders: 0 });
    expect(seen.url).toBe("https://db.example/rest/v1/rpc/svc_turning18_scan");
    expect(seen.body).toEqual({ p_on: "2030-05-05" });
  });
  it("reads the outbox into notices with no name in them", async () => {
    const row = { id: "n", case_id: "c", lead_id: "l", audience: "student", kind: "reminder", due_on: "2030-06-05" };
    const r = await writer([{ ...row, cleared: true }, row]).pending(10);
    const read = { id: "n", caseId: "c", leadId: "l", audience: "student", kind: "reminder", dueOn: "2030-06-05" };
    // An answer that does not say is not cleared.
    expect(r).toEqual([{ ...read, cleared: true }, { ...read, cleared: false }]);
  });
  it("treats an answer it does not know as an error", async () => {
    await expect(writer({ status: "moved" }).claimDigiLocker("u", "t", "n", "2012-05-05")).rejects.toMatchObject({ code: "bad_response" });
    await expect(writer({ cases_opened: "1" }).scan("2030-05-05")).rejects.toMatchObject({ code: "bad_response" });
    await expect(writer([{ id: "n", audience: "robot" }]).pending(1)).rejects.toMatchObject({ code: "bad_response" });
    await expect(writer({ erased: null }).eraseFrozen("2030-05-05")).rejects.toMatchObject({ code: "bad_response" });
  });
});
