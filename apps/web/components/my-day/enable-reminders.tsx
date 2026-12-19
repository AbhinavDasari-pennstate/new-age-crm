"use client";

import { useEffect, useState } from "react";
import { Button } from "../ui/button";

export type ReminderLabels = { on: string; note: string; done: string; off: string; blocked: string; unsupported: string; failed: string };
type State = "checking" | "off" | "on" | "blocked" | "unsupported" | "failed";

const fromB64 = (s: string): Uint8Array => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const toB64 = (b: ArrayBuffer | null): string => (b ? btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : "");

// "Turn on reminders on this device". It asks the browser for permission and a push subscription, then gives the subscription to our
// server for this signed-in person. The server only ever pushes a count ("You have 4 follow-ups due"), never a name or a number.
// On an iPhone this works only for the installed app (the Home Screen), so a browser tab that cannot subscribe says so.
export function EnableReminders({ publicKey, lang, labels }: { publicKey: string; lang: string; labels: ReminderLabels }) {
  const [state, setState] = useState<State>("checking");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return live && setState("unsupported");
      if (Notification.permission === "denied") return live && setState("blocked");
      const reg = await navigator.serviceWorker.getRegistration("/staff/");
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (live) setState(sub ? "on" : "off");
    })().catch(() => live && setState("off"));
    return () => {
      live = false;
    };
  }, []);

  async function post(fields: Record<string, string>): Promise<boolean> {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    const res = await fetch("/staff/my-day/push", { method: "POST", body: form });
    return res.ok;
  }

  async function turnOn(): Promise<void> {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.register("/staff-sw.js", { scope: "/staff/" });
      await navigator.serviceWorker.ready;
      if ((await Notification.requestPermission()) !== "granted") return setState("blocked");
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64(publicKey) as BufferSource });
      const ok = await post({ intent: "save", endpoint: sub.endpoint, p256dh: toB64(sub.getKey("p256dh")), auth: toB64(sub.getKey("auth")), lang });
      if (!ok) await sub.unsubscribe();
      setState(ok ? "on" : "failed");
    } catch {
      setState("failed");
    } finally {
      setBusy(false);
    }
  }

  async function turnOff(): Promise<void> {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/staff/");
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        await post({ intent: "delete", endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
      setState("off");
    } catch {
      setState("failed");
    } finally {
      setBusy(false);
    }
  }

  if (state === "checking") return null;
  return (
    <div className="border-t border-line py-2" data-reminders={state}>
      {state === "off" || state === "failed" ? (
        <>
          <Button variant="quiet" disabled={busy} onClick={() => void turnOn()}>
            {labels.on}
          </Button>
          <p className="text-note text-mut">{state === "failed" ? labels.failed : labels.note}</p>
        </>
      ) : null}
      {state === "on" ? (
        <p className="flex flex-wrap items-center gap-x-3 text-body">
          <span role="status">{labels.done}</span>
          <Button variant="quiet" disabled={busy} onClick={() => void turnOff()}>
            {labels.off}
          </Button>
        </p>
      ) : null}
      {state === "blocked" ? <p role="status" className="text-body text-mut">{labels.blocked}</p> : null}
      {state === "unsupported" ? <p role="status" className="text-body text-mut">{labels.unsupported}</p> : null}
    </div>
  );
}
