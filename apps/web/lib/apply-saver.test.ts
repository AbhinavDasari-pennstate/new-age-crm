import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSaver, type FieldResult, type SaveState, type SaveValue, type SendResult } from "./apply-saver";

// The autosave queue of the application form. The rule that matters most: nothing a person typed is dropped without the
// page being told, and the newest value of a field is the one that ends up saved.

type Sent = { values: Record<string, SaveValue>; leaving: boolean; answer: (r: SendResult) => Promise<void>; fail: () => Promise<void> };

function rig(initial: Record<string, SaveValue> = {}) {
  const sent: Sent[] = [];
  const states: SaveState[] = [];
  const results: [string, FieldResult, SaveValue][] = [];
  const saver = createSaver({
    initial,
    send: (values, leaving) =>
      new Promise<SendResult>((resolve, reject) => {
        sent.push({
          values,
          leaving,
          answer: async (r) => {
            resolve(r);
            await vi.advanceTimersByTimeAsync(0);
          },
          fail: async () => {
            reject(new TypeError("Failed to fetch"));
            await vi.advanceTimersByTimeAsync(0);
          },
        });
      }),
    onState: (s) => states.push(s),
    onResult: (k, r, v) => results.push([k, r, v]),
  });
  const ok = (i: number, fields?: Record<string, FieldResult>) => sent[i]!.answer({ kind: "saved", fields: fields ?? Object.fromEntries(Object.keys(sent[i]!.values).map((k) => [k, { ok: true }])) });
  return { saver, sent, states, results, ok, state: () => states.at(-1) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("when a change is sent", () => {
  it("waits 700 ms after the last key and sends the newest value once", async () => {
    const r = rig();
    r.saver.change("legal_name", "As", false);
    await vi.advanceTimersByTimeAsync(600);
    r.saver.change("legal_name", "Asha", false);
    await vi.advanceTimersByTimeAsync(699);
    expect(r.sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.sent.map((s) => s.values)).toEqual([{ legal_name: "Asha" }]);
  });

  it("sends at once when the box is left", () => {
    const r = rig();
    r.saver.change("quota", "nri", true);
    expect(r.sent.map((s) => s.values)).toEqual([{ quota: "nri" }]);
  });

  it("does not say saved while something typed is still waiting", async () => {
    const r = rig();
    r.saver.change("a", "1", true);
    await r.ok(0);
    expect(r.state()).toBe("saved");
    r.saver.change("a", "12", false);
    expect(r.state()).toBe("saving");
    expect(r.saver.unsaved()).toBe(true);
  });

  it("does not send what the server already holds", async () => {
    const r = rig({ a: "kept" });
    r.saver.change("a", "kept", true);
    expect(r.sent).toHaveLength(0);
    r.saver.change("a", "new", true);
    await r.ok(0);
    r.saver.change("a", "new", true);
    expect(r.sent).toHaveLength(1);
  });

  it("sends one request at a time: what changes meanwhile goes next, and the newest value wins", async () => {
    const r = rig();
    r.saver.change("a", "1", true);
    r.saver.change("b", "x", true);
    r.saver.change("b", "xy", true);
    r.saver.change("a", "2", true);
    expect(r.sent).toHaveLength(1);
    await r.ok(0);
    expect(r.sent).toHaveLength(2);
    expect(r.sent[1]!.values).toEqual({ b: "xy", a: "2" });
    await r.ok(1);
    expect(r.saver.unsaved()).toBe(false);
  });

  it("sends a value that went back to the old one while a newer one was in flight", async () => {
    const r = rig({ a: "old" });
    r.saver.change("a", "new", true);
    r.saver.change("a", "old", true);
    await r.ok(0);
    expect(r.sent[1]!.values).toEqual({ a: "old" });
  });
});

describe("when a save does not get through", () => {
  it("keeps the value, says it is not saved, and tries again", async () => {
    const r = rig();
    r.saver.change("a", "1", true);
    await r.sent[0]!.fail();
    expect(r.state()).toBe("offline");
    expect(r.saver.unsaved()).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(r.sent[1]!.values).toEqual({ a: "1" });
    await r.ok(1);
    expect(r.state()).toBe("saved");
  });

  it("waits longer between tries, and never stops trying", async () => {
    const r = rig();
    r.saver.change("a", "1", true);
    for (const wait of [2000, 5000, 10_000, 30_000, 30_000]) {
      const n = r.sent.length;
      await r.sent[n - 1]!.answer({ kind: "retry" });
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(r.sent).toHaveLength(n);
      await vi.advanceTimersByTimeAsync(1);
      expect(r.sent).toHaveLength(n + 1);
    }
  });

  it("does not let the value of the failed try replace a newer one", async () => {
    const r = rig();
    r.saver.change("a", "1", true);
    r.saver.change("a", "2", false);
    await r.sent[0]!.fail();
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.sent.at(-1)!.values).toEqual({ a: "2" });
  });

  it("tries at once when the connection is back", async () => {
    const r = rig();
    r.saver.change("a", "1", true);
    await r.sent[0]!.fail();
    r.saver.retry();
    expect(r.sent[1]!.values).toEqual({ a: "1" });
  });

  it("keeps everything when the session has ended, without hammering, and sends it after signing in again", async () => {
    const r = rig();
    r.saver.change("a", "1", true);
    await r.sent[0]!.answer({ kind: "session" });
    expect(r.state()).toBe("session");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(r.sent).toHaveLength(1);
    expect(r.saver.unsaved()).toBe(true);
    r.saver.retry();
    await r.ok(1);
    expect(r.state()).toBe("saved");
    expect(r.saver.unsaved()).toBe(false);
  });
});

describe("when the page is hidden or left", () => {
  it("sends what is waiting at once, even while a request is in flight", () => {
    const r = rig();
    r.saver.change("a", "1", true);
    r.saver.change("b", "typed", false);
    r.saver.leave();
    expect(r.sent.map((s) => [s.values, s.leaving])).toEqual([[{ a: "1" }, false], [{ b: "typed" }, true]]);
  });

  it("sends a field once more when two requests carried it, because they may arrive in either order", async () => {
    const r = rig();
    r.saver.change("a", "1", true);
    r.saver.change("a", "12", false);
    r.saver.leave();
    await r.ok(1);
    await r.ok(0);
    expect(r.sent[2]!.values).toEqual({ a: "12" });
    await r.ok(2);
    expect(r.sent).toHaveLength(3);
    expect(r.state()).toBe("saved");
  });

  it("has nothing to send when nothing changed", () => {
    const r = rig();
    r.saver.leave();
    expect(r.sent).toHaveLength(0);
  });
});

describe("when the server refuses", () => {
  it("a closed form: says so, keeps the answers counted as not saved, and does not retry", async () => {
    const r = rig();
    r.saver.change("a", "1", true);
    await r.sent[0]!.answer({ kind: "refused", code: "closed" });
    expect(r.state()).toBe("refused");
    expect(r.saver.unsaved()).toBe(true);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(r.sent).toHaveLength(1);
  });

  it("does not say saved afterwards while an earlier answer is still refused", async () => {
    const r = rig();
    r.saver.change("a", "1", true);
    await r.sent[0]!.answer({ kind: "refused", code: "closed" });
    r.saver.change("b", "2", true);
    await r.ok(1);
    expect(r.state()).toBe("refused");
  });

  it("an unknown field: sends the answers one by one, so the others are still saved", async () => {
    const r = rig();
    r.saver.change("a", "1", true);
    r.saver.change("gone", "x", false);
    r.saver.change("b", "2", false);
    await r.ok(0);
    await vi.advanceTimersByTimeAsync(700);
    expect(r.sent[1]!.values).toEqual({ gone: "x", b: "2" });
    await r.sent[1]!.answer({ kind: "refused", code: "unknown_field" });
    expect(r.sent[2]!.values).toEqual({ gone: "x" });
    await r.sent[2]!.answer({ kind: "refused", code: "unknown_field" });
    expect(r.results.at(-1)).toEqual(["gone", { ok: false, code: "unknown_field" }, "x"]);
    expect(r.sent[3]!.values).toEqual({ b: "2" });
    // The one the form no longer has was not saved, and nothing says it was.
    await r.ok(3);
    expect([r.state(), r.saver.unsaved(), r.saver.failing()]).toEqual(["idle", true, true]);
  });

  it("one field: tells the page which, and lets the same value be tried again", async () => {
    const r = rig();
    r.saver.change("class12_year", "20", true);
    await r.ok(0, { class12_year: { ok: false, code: "bad_value" } });
    expect(r.results).toEqual([["class12_year", { ok: false, code: "bad_value" }, "20"]]);
    r.saver.change("class12_year", "20", true);
    expect(r.sent).toHaveLength(2);
  });

  it("an answer the server did not mention is not counted as saved", async () => {
    const r = rig();
    r.saver.change("a", "1", true);
    await r.ok(0, {});
    expect(r.results).toEqual([["a", { ok: false, code: "failed" }, "1"]]);
  });

  it("one field: never says saved while it is refused, and closing the page warns", async () => {
    const r = rig();
    r.saver.change("father_phone", "98765", true);
    await r.ok(0, { father_phone: { ok: false, code: "bad_value" } });
    expect([r.state(), r.saver.unsaved(), r.saver.failing()]).toEqual(["idle", true, true]);
    r.saver.change("father_name", "Ravi", true);
    await r.ok(1);
    expect(r.state()).toBe("idle");
    r.saver.change("father_phone", "9876543210", true);
    await r.ok(2);
    expect([r.state(), r.saver.unsaved(), r.saver.failing()]).toEqual(["saved", false, false]);
  });

  it("a refused field that is no longer shown counts for nothing, whichever comes first", async () => {
    const r = rig();
    r.saver.change("pwd_percent", "lots", true);
    await r.ok(0, { pwd_percent: { ok: false, code: "bad_value" } });
    r.saver.drop("pwd_percent");
    expect([r.saver.unsaved(), r.saver.failing()]).toEqual([false, false]);
    r.saver.change("pwd_percent", "many", true);
    r.saver.drop("pwd_percent");
    await r.ok(1, { pwd_percent: { ok: false, code: "bad_value" } });
    expect([r.state(), r.saver.unsaved(), r.saver.failing()]).toEqual(["saved", false, false]);
  });
});

describe("before moving on", () => {
  it("drain sends what is waiting and answers true only once all of it is saved", async () => {
    const r = rig();
    r.saver.change("a", "1", true);
    r.saver.change("b", "2", false);
    let done: boolean | undefined;
    void r.saver.drain().then((v) => (done = v));
    await r.ok(0);
    expect(done).toBeUndefined();
    expect(r.sent[1]!.values).toEqual({ b: "2" });
    await r.ok(1);
    expect(done).toBe(true);
  });

  it("drain answers false when the save cannot get through", async () => {
    const r = rig();
    r.saver.change("a", "1", false);
    let done: boolean | undefined;
    void r.saver.drain().then((v) => (done = v));
    await r.sent[0]!.fail();
    expect(done).toBe(false);
  });

  it("drain answers true at once with nothing to send", async () => {
    await expect(rig().saver.drain()).resolves.toBe(true);
  });

  it("a field that is no longer shown is not sent, and goes again when it is shown", async () => {
    const r = rig({ passport_no: "" });
    r.saver.change("passport_no", "Z123", false);
    r.saver.drop("passport_no");
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.sent).toHaveLength(0);
    r.saver.change("passport_no", "Z123", true);
    expect(r.sent[0]!.values).toEqual({ passport_no: "Z123" });
  });

  it("a value the page put in a box itself (an Aadhaar number taken out) is not sent back", () => {
    const r = rig();
    r.saver.known("a", "x [Aadhaar removed]");
    r.saver.change("a", "x [Aadhaar removed]", true);
    expect(r.sent).toHaveLength(0);
  });
});
