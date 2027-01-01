import { describe, expect, it } from "vitest";
import { createAlertWatcher, type AlertLog } from "./audit-alerts";

// R1-M13: the worker reads the alert rows the audit log writes (a broken chain, a reveal limit, a flood of refused access, an opened incident, a
// break-glass session) every minute and writes one log line for each, so the alarm in the cloud counts them and someone is told within minutes.
type Row = { id: number; at: string; kind: string; drill: boolean };
function setup(answers: Row[][]) {
  const calls: { fn: string; body: Record<string, unknown> }[] = [];
  const lines: { level: string; event: string; fields: Record<string, unknown> }[] = [];
  const fetch_ = (async (url: string | URL | Request, init?: RequestInit) => {
    const fn = String(url).split("/rpc/")[1] ?? "";
    calls.push({ fn, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    return new Response(JSON.stringify(answers.shift() ?? []), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const log: AlertLog = {
    error: (event, fields) => void lines.push({ level: "error", event, fields: fields ?? {} }),
    info: (event, fields) => void lines.push({ level: "info", event, fields: fields ?? {} }),
  };
  const watch = createAlertWatcher({ baseUrl: "http://db.test", serviceKey: "service-key-for-the-test", fetch: fetch_, log, now: () => new Date("2030-03-13T06:30:00Z") });
  return { calls, lines, watch };
}
const row = (id: number, kind: string, drill = false): Row => ({ id, at: "2030-03-13T06:29:00Z", kind, drill });

describe("the audit alert watcher", () => {
  it("writes one error line for each real alert, by its kind, and nothing else about it", async () => {
    const s = setup([[row(7, "chain_broken"), row(8, "breach_opened"), row(9, "break_glass")]]);
    expect(await s.watch()).toEqual({ alerts: 3, drills: 0 });
    expect(s.lines).toEqual([
      { level: "error", event: "audit.alert", fields: { alertKind: "chain_broken" } },
      { level: "error", event: "audit.alert", fields: { alertKind: "breach_opened" } },
      { level: "error", event: "audit.alert", fields: { alertKind: "break_glass" } },
    ]);
  });

  it("logs a rehearsal at info under another event, so the path runs without paging anyone", async () => {
    const s = setup([[row(7, "breach_opened", true)]]);
    expect(await s.watch()).toEqual({ alerts: 0, drills: 1 });
    expect(s.lines).toEqual([{ level: "info", event: "audit.drill", fields: { alertKind: "breach_opened" } }]);
  });

  it("asks only for what is newer than the last row it saw, within five minutes, and never repeats one", async () => {
    const s = setup([[row(7, "reveal_limit"), row(9, "access_denied_flood")], [row(9, "access_denied_flood"), row(12, "other")], []]);
    await s.watch();
    await s.watch();
    await s.watch();
    expect(s.calls.map((c) => c.body)).toEqual([
      { p_after_id: 0, p_since: "2030-03-13T06:25:00.000Z" },
      { p_after_id: 9, p_since: "2030-03-13T06:25:00.000Z" },
      { p_after_id: 12, p_since: "2030-03-13T06:25:00.000Z" },
    ]);
    // 9 came back a second time and was not logged twice.
    expect(s.lines.map((l) => l.fields.alertKind)).toEqual(["reveal_limit", "access_denied_flood", "other"]);
  });

  it("keeps the payment gap of R2-M6 under its own name, so the payments alarm is told apart from the rest", async () => {
    const s = setup([[row(7, "payment_gap")]]);
    await s.watch();
    expect(s.lines).toEqual([{ level: "error", event: "audit.alert", fields: { alertKind: "payment_gap" } }]);
  });

  it("turns a kind it does not know into other: the line takes a closed list, never a value", async () => {
    const s = setup([[row(1, "Asha 9876543210")]]);
    await s.watch();
    expect(s.lines).toEqual([{ level: "error", event: "audit.alert", fields: { alertKind: "other" } }]);
  });

  it("keeps the same cursor when the database does not answer, so nothing is lost", async () => {
    const calls: unknown[] = [];
    let n = 0;
    const fetch_ = (async (_u: string | URL | Request, init?: RequestInit) => {
      calls.push(JSON.parse(String(init?.body ?? "{}")));
      n += 1;
      return n === 1 ? new Response("down", { status: 503 }) : new Response(JSON.stringify([row(5, "chain_broken")]), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const lines: string[] = [];
    const watch = createAlertWatcher({ baseUrl: "http://db.test", serviceKey: "k".repeat(20), fetch: fetch_, log: { error: (e) => void lines.push(e), info: (e) => void lines.push(e) }, now: () => new Date("2030-03-13T06:30:00Z") });
    await expect(watch()).rejects.toBeTruthy();
    await watch();
    expect(calls).toEqual([{ p_after_id: 0, p_since: "2030-03-13T06:25:00.000Z" }, { p_after_id: 0, p_since: "2030-03-13T06:25:00.000Z" }]);
    expect(lines).toEqual(["audit.alert"]);
  });
});
