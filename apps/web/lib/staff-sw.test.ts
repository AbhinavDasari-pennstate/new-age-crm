import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

// The staff service worker is plain JavaScript in public/. These tests run it in a sandbox with a fake worker scope.
type Handler = (e: Record<string, unknown>) => void;
function load() {
  const handlers: Record<string, Handler> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const self = {
    addEventListener: (type: string, h: Handler) => void (handlers[type] = h),
    registration: { showNotification: (title: string, options: Record<string, unknown>) => (shown.push({ title, options }), Promise.resolve()) },
    clients: { matchAll: () => Promise.resolve([]), openWindow: (u: string) => (opened.push(u), Promise.resolve()) },
  };
  vm.runInNewContext(readFileSync(join(__dirname, "..", "public", "staff-sw.js"), "utf8"), { self, URL });
  return { handlers, shown, opened };
}
const push = (data: unknown) => {
  const w = load();
  let waited: Promise<unknown> = Promise.resolve();
  w.handlers.push?.({ data: { json: () => data }, waitUntil: (p: Promise<unknown>) => (waited = p) });
  return { ...w, waited };
};

describe("the staff service worker", () => {
  it("handles a push and a tap on it, and nothing else (no fetch handler, so nothing is cached or served from here)", () => {
    expect(Object.keys(load().handlers).sort()).toEqual(["notificationclick", "push"]);
  });

  it("shows the title and the body the server sent, and opens My Day", async () => {
    const w = push({ title: "New Age", body: "You have 4 follow-ups due", url: "/staff/my-day", tag: "follow-ups" });
    await w.waited;
    expect(w.shown).toEqual([{ title: "New Age", options: { body: "You have 4 follow-ups due", tag: "follow-ups", data: { url: "/staff/my-day" } } }]);
  });

  it("never opens an address outside the staff app, and has a plain default for a push with nothing in it", async () => {
    const w = push({ url: "https://evil.example/x" });
    await w.waited;
    expect(w.shown[0]?.title).toBe("New Age");
    expect(w.shown[0]?.options.data).toEqual({ url: "/staff/my-day" });
    const bad = load();
    bad.handlers.push?.({ data: { json: () => { throw new Error("not json"); } }, waitUntil: () => undefined });
    expect(bad.shown).toHaveLength(1);
  });

  it("opens the address it was given on a tap", async () => {
    const w = load();
    let waited: Promise<unknown> = Promise.resolve();
    w.handlers.notificationclick?.({ notification: { close: () => undefined, data: { url: "/staff/my-day" } }, waitUntil: (p: Promise<unknown>) => (waited = p) });
    await waited;
    expect(w.opened).toEqual(["/staff/my-day"]);
  });
});
