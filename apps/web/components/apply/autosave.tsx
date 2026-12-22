"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { shownKeys, type Condition } from "../../lib/apply-fields";
import { createSaver, type FieldResult, type SaveState, type SaveValue, type SendResult, type SubjectRow } from "../../lib/apply-saver";

// Saves a section as it is typed. The fields are server-rendered and post without this; with it, a change is sent on its own
// and the page says where it stands. Nothing typed is written to any storage on the device or put in an address: the one
// thing kept, to catch a reload that beat the last save, is the application's id and a time.

export type AutosaveCopy = {
  saving: string;
  saved: string;
  offline: string;
  sessionEnded: string;
  signInAgain: string;
  took: string;
  /** Why the whole save was refused, by code; and why one field was, by "type.code". */
  whole: Record<string, string>;
  field: Record<string, string>;
};

const FLAG = "na-apply-left";
const URL_SAVE = "/api/v1/application/save";

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const wrappers = (form: HTMLElement): HTMLElement[] => [...form.querySelectorAll<HTMLElement>("[data-field]")];
const controls = (box: HTMLElement): Control[] => [...box.querySelectorAll<Control>("input, select, textarea")];

const now = (c: Control): string => c.value;
/** What the server wrote in the box, whatever has been typed since. */
const written = (c: Control): string => (c instanceof HTMLSelectElement ? ([...c.options].find((o) => o.defaultSelected)?.value ?? "") : c.defaultValue);

function read(box: HTMLElement, of: (c: Control) => string = now): SaveValue {
  const all = controls(box);
  if (box.dataset.type !== "subjects") return all[0] ? of(all[0]) : "";
  const rows: SubjectRow[] = [];
  for (let i = 0; i + 2 < all.length; i += 3) rows.push({ name: of(all[i]!), marks: of(all[i + 1]!), out_of: of(all[i + 2]!) });
  while (rows.length > 0 && !Object.values(rows.at(-1)!).some(Boolean)) rows.pop();
  return rows;
}

function write(box: HTMLElement, value: SaveValue): void {
  const all = controls(box);
  if (typeof value === "string") {
    if (all[0]) all[0].value = value;
    return;
  }
  all.forEach((c, i) => (c.value = value[Math.floor(i / 3)]?.[(["name", "marks", "out_of"] as const)[i % 3]!] ?? ""));
}

export function Autosave({ application, copy, signInHref, children }: { application: string; copy: AutosaveCopy; signInHref: string; children: ReactNode }) {
  const form = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<{ state: SaveState; code?: string | undefined }>({ state: "idle" });

  useEffect(() => {
    const root = form.current!.closest("form")!;
    const initial: Record<string, SaveValue> = {};
    for (const box of wrappers(root)) initial[box.dataset.field!] = read(box, written);
    const touched = new Set<string>();
    // Refusals waiting for the person to leave the box: a half-typed number is not scolded while it is being typed.
    const held = new Map<string, string>();
    const refused = new Set<string>();

    const boxOf = (key: string): HTMLElement | null => root.querySelector(`[data-field="${key}"]`);
    const say = (box: HTMLElement, text: string, bad: boolean): void => {
      const line = box.querySelector("[data-msg]");
      if (line) line.textContent = text;
      for (const c of controls(box)) {
        if (bad) c.setAttribute("aria-invalid", "true");
        else c.removeAttribute("aria-invalid");
      }
    };

    const send = async (values: Record<string, SaveValue>, leaving: boolean): Promise<SendResult> => {
      const body = JSON.stringify({ application, values });
      const init: RequestInit = { method: "POST", headers: { "content-type": "application/json" }, body, credentials: "same-origin" };
      // A browser refuses a keepalive request over 64 KiB, and then it is sent as an ordinary one.
      const res = await fetch(URL_SAVE, { ...init, keepalive: true }).catch((e: unknown) => {
        if (leaving || body.length < 20_000) throw e;
        return fetch(URL_SAVE, init);
      });
      if (res.status === 401) return { kind: "session" };
      if (!res.ok) return { kind: "retry" };
      const answer = (await res.json()) as { saved: true; fields: Record<string, FieldResult> } | { saved: false; code: string };
      return answer.saved ? { kind: "saved", fields: answer.fields } : { kind: "refused", code: answer.code };
    };

    const saver = createSaver({
      initial,
      send,
      onState: (state, code) => setStatus({ state, code }),
      onResult: (key, result, sent) => {
        const box = boxOf(key);
        if (!box) return;
        const same = JSON.stringify(read(box)) === JSON.stringify(sent);
        if (!result.ok) {
          refused.add(key);
          const text = copy.field[`${box.dataset.type}.${result.code}`] ?? copy.field[`.${result.code}`] ?? copy.field[".failed"]!;
          if (box.contains(document.activeElement)) held.set(key, text);
          else if (same) say(box, text, true);
          return;
        }
        refused.delete(key);
        if (result.value !== undefined) {
          if (same) {
            write(box, result.value);
            saver.known(key, result.value);
          }
          say(box, copy.took, false);
        }
      },
    });

    /** Shows and hides the conditional fields of this page as its answers change. */
    const conditions = (): void => {
      const boxes = wrappers(root);
      const fields = boxes.map((b) => ({ key: b.dataset.field!, show_if: b.dataset.when ? (JSON.parse(b.dataset.when) as Condition[]) : [] }));
      const shown = shownKeys(fields, (k) => String(read(boxOf(k)!)));
      for (const box of boxes) {
        const show = shown.has(box.dataset.field!);
        if (show !== box.hidden) continue;
        box.hidden = !show;
        for (const c of box.querySelectorAll<HTMLInputElement | HTMLFieldSetElement>("input, select, textarea, fieldset")) c.disabled = !show;
        if (show) saver.change(box.dataset.field!, read(box), false);
        else saver.drop(box.dataset.field!);
      }
    };

    const changed = (e: Event, now: boolean): void => {
      const box = (e.target as HTMLElement).closest<HTMLElement>("[data-field]");
      if (!box) return;
      const key = box.dataset.field!;
      touched.add(key);
      held.delete(key);
      refused.delete(key);
      say(box, "", false);
      saver.change(key, read(box), now);
      conditions();
    };
    const onInput = (e: Event): void => changed(e, false);
    const onChange = (e: Event): void => changed(e, true);
    const onFocusOut = (e: FocusEvent): void => {
      const box = (e.target as HTMLElement).closest<HTMLElement>("[data-field]");
      if (!box || box.contains(e.relatedTarget as Node | null)) return;
      const text = held.get(box.dataset.field!);
      if (text === undefined) return;
      held.delete(box.dataset.field!);
      say(box, text, true);
    };

    // Typed before this script was ready (a slow phone): it is as unsaved as anything typed now.
    for (const box of wrappers(root)) {
      if (box.hidden || JSON.stringify(read(box)) === JSON.stringify(initial[box.dataset.field!])) continue;
      touched.add(box.dataset.field!);
      saver.change(box.dataset.field!, read(box), true);
    }
    conditions();

    let refreshing: Promise<unknown> = Promise.resolve();
    // The page may have been built before the last save of the page it replaces arrived: ask once more, and fill what the
    // person has not touched.
    try {
      const left = JSON.parse(sessionStorage.getItem(FLAG) ?? "null") as { id: string; at: number } | null;
      sessionStorage.removeItem(FLAG);
      if (left?.id === application && Date.now() - left.at < 60_000) {
        refreshing = new Promise((resolve) => setTimeout(resolve, 800))
          .then(() => fetch(window.location.pathname + window.location.search, { cache: "no-store" }))
          .then(async (res) => {
            const fresh = new DOMParser().parseFromString(await res.text(), "text/html");
            for (const box of wrappers(root)) {
              const key = box.dataset.field!;
              const next = fresh.querySelector<HTMLElement>(`[data-field="${key}"]`);
              if (!next || touched.has(key)) continue;
              // A parsed document's controls hold their default values, which is what the server wrote.
              const value = read(next);
              write(box, value);
              saver.known(key, value);
            }
            conditions();
          })
          .catch(() => undefined);
      }
    } catch {
      // Storage turned off: the reloaded page shows what the server had.
    }

    const leave = (): void => {
      if (saver.unsaved()) {
        try {
          sessionStorage.setItem(FLAG, JSON.stringify({ id: application, at: Date.now() }));
        } catch {
          // Storage turned off.
        }
      }
      saver.leave();
    };
    const onHidden = (): void => {
      if (document.visibilityState === "hidden") leave();
      else saver.retry();
    };
    // A browser asks for the next page before it lets go of this one: sending here gives the save a head start on that page.
    const onBeforeUnload = (e: BeforeUnloadEvent): void => {
      leave();
      if (saver.failing()) e.preventDefault();
    };

    // "Save and continue", "Back" and the section list post the whole section; before that, what waits is saved, and the
    // page stays when it cannot be.
    let passing = false;
    const onSubmit = (e: SubmitEvent): void => {
      if (passing) {
        passing = false;
        return;
      }
      e.preventDefault();
      const submitter = e.submitter;
      void refreshing
        .then(() => saver.drain())
        .then((ok) => {
          // A refused box that a later choice has hidden is no longer asked: it does not hold the page.
          const first = [...refused].find((k) => !boxOf(k)?.hidden);
          if (first !== undefined) {
            const box = boxOf(first);
            if (box) {
              const text = held.get(first);
              if (text !== undefined) say(box, text, true);
              controls(box)[0]?.focus();
            }
          } else if (ok && navigator.onLine) {
            // Not from inside the first submit: a browser ignores a second one while that is still being dispatched.
            setTimeout(() => {
              passing = true;
              root.requestSubmit(submitter);
            });
          } else if (ok) setStatus({ state: "offline" });
        });
    };

    root.addEventListener("input", onInput);
    root.addEventListener("change", onChange);
    root.addEventListener("focusout", onFocusOut);
    root.addEventListener("submit", onSubmit);
    window.addEventListener("online", saver.retry);
    window.addEventListener("focus", saver.retry);
    window.addEventListener("pagehide", leave);
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onHidden);

    // "Continue your application" comes with the field in the address.
    const target = window.location.hash.startsWith("#f-") ? document.getElementById(window.location.hash.slice(1)) : null;
    target?.querySelector<Control>("input, select, textarea")?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
    root.dataset.autosave = "on";

    return () => {
      root.removeEventListener("input", onInput);
      root.removeEventListener("change", onChange);
      root.removeEventListener("focusout", onFocusOut);
      root.removeEventListener("submit", onSubmit);
      window.removeEventListener("online", saver.retry);
      window.removeEventListener("focus", saver.retry);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [application, copy]);

  const text = status.state === "saving" ? copy.saving : status.state === "saved" ? copy.saved : status.state === "offline" ? copy.offline : status.state === "session" ? copy.sessionEnded : status.state === "refused" ? (copy.whole[status.code ?? ""] ?? copy.whole.failed) : "";
  return (
    <>
      <div ref={form}>{children}</div>
      <p role="status" data-testid="save-status" data-state={status.state} className={`min-h-6 py-1 text-body ${status.state === "saved" ? "text-ok" : status.state === "idle" || status.state === "saving" ? "text-mut" : "font-semibold text-hot"}`}>
        {text}
      </p>
      {status.state === "session" ? (
        <p className="mb-2">
          <a className="inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4" href={signInHref} target="_blank" rel="noopener">
            {copy.signInAgain}
          </a>
        </p>
      ) : null}
    </>
  );
}
