// Reminders belong to one person. A shared phone can still hold the subscription of somebody whose session ran out, so before a page
// treats reminders as on it asks the server whose the subscription is. Asked once for each page load.
let answer: Promise<PushSubscription | null> | undefined;

/**
 * This browser's subscription, when it is the signed-in person's. One that is not theirs is ended here (the server has already
 * deleted it). No subscription: nothing is asked. No answer from the server: null, and nothing changes.
 */
export const ownSubscription = (): Promise<PushSubscription | null> => (answer ??= ask().catch(() => null));

async function ask(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  if (!sub) return null;
  const form = new FormData();
  form.set("intent", "check");
  form.set("endpoint", sub.endpoint);
  const res = await fetch("/staff/my-day/push", { method: "POST", body: form });
  const mine: unknown = res.ok ? ((await res.json()) as { mine?: unknown }).mine : null;
  if (mine === false) await sub.unsubscribe();
  return mine === true ? sub : null;
}
