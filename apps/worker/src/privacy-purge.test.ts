import { describe, expect, it } from "vitest";
import { runPrivacyPurge, type NoticeSender, type PendingNotice } from "./privacy-purge";

const notice = (n: number): PendingNotice => ({ notice_id: `n${n}`, lead_id: `l${n}`, enquiry_ref: `NA-27-00000${n}`, erase_on: "2028-01-03", queued_at: "2028-01-01T00:00:00Z" });
const SUMMARY = { queued_notices: 2, deleted_by_retention: 0, deleted_by_erasure: 1, skipped_for_hold: 1, waiting_for_notice: 0 };

// A stand-in for PostgREST that records each call and answers from the table.
function backend(pending: PendingNotice[]) {
  const calls: { fn: string; body: Record<string, unknown> }[] = [];
  const fetch_ = (async (url: string | URL | Request, init?: RequestInit) => {
    const fn = String(url).split("/rpc/")[1] ?? "";
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    calls.push({ fn, body });
    const answer = fn === "svc_purge_run" ? SUMMARY : fn === "svc_pending_privacy_notices" ? pending : true;
    return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { calls, fetch: fetch_ };
}
const base = { baseUrl: "http://db.test", serviceKey: "service-key-for-the-test" };

describe("runPrivacyPurge", () => {
  it("runs the purge on the clock it is given and reports the database's own counts", async () => {
    const b = backend([]);
    const r = await runPrivacyPurge({ ...base, fetch: b.fetch, now: () => new Date("2028-01-01T02:00:00Z") });
    expect(b.calls[0]).toEqual({ fn: "svc_purge_run", body: { p_now: "2028-01-01T02:00:00.000Z" } });
    expect(r).toMatchObject(SUMMARY);
  });

  it("leaves the notices queued when no sender is wired", async () => {
    const b = backend([notice(1), notice(2)]);
    const r = await runPrivacyPurge({ ...base, fetch: b.fetch });
    expect(r).toMatchObject({ notices_sent: 0, notices_undeliverable: 0, notices_left: 2 });
    expect(b.calls.map((c) => c.fn)).toEqual(["svc_purge_run", "svc_pending_privacy_notices"]);
  });

  it("marks each notice by what the sender says, and leaves the ones it defers", async () => {
    const b = backend([notice(1), notice(2), notice(3)]);
    const answers = ["sent", "undeliverable", "later"] as const;
    let i = 0;
    const sender: NoticeSender = { send: async () => answers[i++] ?? "later" };
    const r = await runPrivacyPurge({ ...base, fetch: b.fetch, sender, now: () => new Date("2028-01-01T02:00:00Z") });
    expect(r).toMatchObject({ notices_sent: 1, notices_undeliverable: 1, notices_left: 1 });
    const done = b.calls.filter((c) => c.fn === "svc_privacy_notice_done").map((c) => [c.body.p_notice_id, c.body.p_delivered]);
    expect(done).toEqual([["n1", true], ["n2", false]]);
  });
});
