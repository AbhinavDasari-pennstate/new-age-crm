// The autosave queue of the application form. It holds what a person typed only in memory, sends one request at a time, and
// never drops a value without telling the page: a failed send is kept and tried again, a refusal is counted as not saved.
// No browser API but the timers, so it is tested without a page (apply-saver.test.ts).

export type SubjectRow = { name: string; marks: string; out_of: string };
export type SaveValue = string | SubjectRow[];
export type FieldResult = { ok: boolean; code?: string; value?: SaveValue };
export type SendResult = { kind: "saved"; fields: Record<string, FieldResult> } | { kind: "refused"; code: string } | { kind: "session" } | { kind: "retry" };
export type SaveState = "idle" | "saving" | "saved" | "offline" | "session" | "refused";

type Options = {
  /** `leaving` is a send made as the page is hidden or left: it must outlive the page. */
  send: (values: Record<string, SaveValue>, leaving: boolean) => Promise<SendResult>;
  onState: (state: SaveState, code?: string) => void;
  /** The server's answer for one field, with the value that was sent. */
  onResult: (key: string, result: FieldResult, sent: SaveValue) => void;
  /** What the server holds as the page is drawn. */
  initial?: Record<string, SaveValue>;
};

const DELAY = 700;
const BACKOFF = [2000, 5000, 10_000, 30_000];

export function createSaver(o: Options) {
  const pending = new Map<string, SaveValue>();
  // What the server has, or is being sent: a value equal to it is not sent again.
  const held = new Map<string, string>(Object.entries(o.initial ?? {}).map(([k, v]) => [k, JSON.stringify(v)]));
  const latest = new Map<string, SaveValue>();
  const flying = new Set<Set<string>>();
  // Keys that two requests carried at the same time: they may arrive in either order, so the newest goes once more.
  const again = new Set<string>();
  // Refused for good: on the screen only.
  const lost = new Set<string>();
  // One answer refused: the page says so under its field, and nothing here may say saved until it is corrected.
  const refused = new Set<string>();
  const waiters: ((saved: boolean) => void)[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let oneByOne = false;
  let state: SaveState = "idle";
  let lostCode: string | undefined;

  const set = (next: SaveState, code?: string): void => {
    state = next;
    o.onState(next, code);
  };
  const stuck = (): boolean => state === "offline" || state === "session";
  const stopTimer = (): void => {
    clearTimeout(timer);
    timer = undefined;
  };

  const requeue = (keys: Set<string>, values: Record<string, SaveValue>): void => {
    for (const k of keys) {
      held.delete(k);
      if (!pending.has(k)) pending.set(k, values[k]!);
    }
  };

  function start(leaving: boolean): void {
    clearTimeout(retryTimer);
    const keys = new Set(oneByOne && !leaving ? [...pending.keys()].slice(0, 1) : pending.keys());
    const values: Record<string, SaveValue> = {};
    for (const k of keys) {
      values[k] = pending.get(k)!;
      pending.delete(k);
      held.set(k, JSON.stringify(values[k]));
      if ([...flying].some((f) => f.has(k))) again.add(k);
    }
    flying.add(keys);
    if (!stuck()) set("saving");
    void o
      .send(values, leaving)
      .catch((): SendResult => ({ kind: "retry" }))
      .then((r) => finish(keys, values, r));
  }

  function finish(keys: Set<string>, values: Record<string, SaveValue>, r: SendResult): void {
    flying.delete(keys);
    if (r.kind === "saved") {
      failures = 0;
      state = "saving";
      for (const k of keys) {
        // A field the answer does not name was not saved, whatever else was.
        const result = r.fields[k] ?? { ok: false, code: "failed" };
        lost.delete(k);
        if (!result.ok) {
          held.delete(k);
          // Not one that was dropped while it was on its way.
          if (latest.has(k)) refused.add(k);
        } else refused.delete(k);
        o.onResult(k, result, values[k]!);
      }
    } else if (r.kind === "refused" && r.code === "unknown_field" && keys.size > 1) {
      // One key the form no longer has refuses the whole request: send them one by one so the others are kept.
      oneByOne = true;
      requeue(keys, values);
      state = "saving";
    } else if (r.kind === "refused") {
      for (const k of keys) {
        held.delete(k);
        if (r.code === "unknown_field") {
          if (latest.has(k)) refused.add(k);
          o.onResult(k, { ok: false, code: r.code }, values[k]!);
        } else lost.add(k);
      }
      lostCode = r.code === "unknown_field" ? lostCode : r.code;
      state = "saving";
    } else {
      requeue(keys, values);
      set(r.kind === "session" ? "session" : "offline");
      if (r.kind === "retry") retryTimer = setTimeout(retry, BACKOFF[Math.min(failures++, BACKOFF.length - 1)]);
    }
    if (flying.size > 0) return;
    for (const k of again) {
      const newest = latest.get(k);
      if (newest !== undefined && !pending.has(k)) pending.set(k, newest);
    }
    again.clear();
    if (!stuck()) {
      if (pending.size > 0) {
        if (timer === undefined) start(false);
      } else {
        oneByOne = false;
        set(lost.size > 0 ? "refused" : refused.size > 0 ? "idle" : "saved", lost.size > 0 ? lostCode : undefined);
      }
    }
    if (flying.size === 0 && (pending.size === 0 || stuck())) {
      const saved = pending.size === 0 && lost.size === 0;
      for (const resolve of waiters.splice(0)) resolve(saved);
    }
  }

  function flush(): void {
    stopTimer();
    if (flying.size === 0 && pending.size > 0) start(false);
  }

  /** The connection is back, or the person is back after signing in again. */
  function retry(): void {
    if (stuck()) flush();
  }

  return {
    /** A field changed. `now` for a box that was left or a choice that was made; otherwise 700 ms after the last key. */
    change(key: string, value: SaveValue, now: boolean): void {
      latest.set(key, value);
      if (!pending.has(key) && held.get(key) === JSON.stringify(value)) return;
      pending.set(key, value);
      refused.delete(key);
      if (!stuck()) set("saving");
      stopTimer();
      if (now) flush();
      else
        timer = setTimeout(() => {
          timer = undefined;
          flush();
        }, DELAY);
    },
    /** A field that is no longer shown is not sent. */
    drop(key: string): void {
      pending.delete(key);
      latest.delete(key);
      refused.delete(key);
    },
    /** The page put this value in the box itself, from the server's answer. */
    known(key: string, value: SaveValue): void {
      held.set(key, JSON.stringify(value));
      latest.set(key, value);
    },
    /** The page is hidden or left: everything that waits goes at once, whatever is already in flight. */
    leave(): void {
      stopTimer();
      if (pending.size > 0) start(true);
    },
    retry,
    /** Sends what waits, and answers true once all of it is saved, false when it cannot be. */
    drain(): Promise<boolean> {
      flush();
      if (flying.size === 0) return Promise.resolve(pending.size === 0 && lost.size === 0);
      return new Promise((resolve) => waiters.push(resolve));
    },
    unsaved: (): boolean => pending.size > 0 || flying.size > 0 || lost.size > 0 || refused.size > 0,
    /** Something typed is known not to be getting through. */
    failing: (): boolean => stuck() || lost.size > 0 || refused.size > 0,
  };
}
