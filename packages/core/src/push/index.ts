// Web Push for staff (blueprint 5, Push). The payload is a count and a fixed path: "You have 4 follow-ups due". It never carries a
// name, a phone number, a lead id or any text a person typed; the app opens at My Day and fetches the detail after sign-in.
// Nothing here knows a lead: the only inputs are a count and a language, so there is nothing personal to leak.

export type PushLang = "en" | "hi";

export type PushPayload = { title: string; body: string; url: string; tag: string };

export function followUpsPayload(due: number, lang: PushLang): PushPayload | null {
  if (!Number.isInteger(due) || due < 1) return null;
  const hi = lang === "hi";
  return {
    title: "New Age",
    body: hi ? `आपके ${due} फ़ॉलो-अप बाकी हैं` : `You have ${due} follow-up${due === 1 ? "" : "s"} due`,
    url: "/staff/my-day",
    tag: "follow-ups",
  };
}

/** What api.svc_push_targets returns for one subscription: where to send, which language, and how many follow-ups are due. */
export type PushTarget = { id: string; endpoint: string; p256dh: string; auth: string; lang: string; due: number };

export type PushMessage = { subscriptionId: string; endpoint: string; p256dh: string; auth: string; body: string };

/** One message per subscription that has something due. Only the count and the language of a target are read. */
export function pushMessages(targets: PushTarget[]): PushMessage[] {
  const out: PushMessage[] = [];
  for (const t of targets) {
    const p = followUpsPayload(t.due, t.lang === "hi" ? "hi" : "en");
    if (p) out.push({ subscriptionId: t.id, endpoint: t.endpoint, p256dh: t.p256dh, auth: t.auth, body: JSON.stringify(p) });
  }
  return out;
}

/** The result of one send: delivered, or the service says the subscription is gone (404 or 410), which the caller deletes. */
export type PushResult = { ok: boolean; gone: boolean };
export interface PushSender {
  send(m: PushMessage): Promise<PushResult>;
}

/** A sender that records what it was asked to send, for tests and for the end-to-end run. */
export function fakePushSender(gone: (m: PushMessage) => boolean = () => false): PushSender & { sent: PushMessage[] } {
  const sent: PushMessage[] = [];
  return {
    sent,
    async send(m) {
      sent.push(m);
      return gone(m) ? { ok: false, gone: true } : { ok: true, gone: false };
    },
  };
}

// ---- what the browser gives back --------------------------------------------------------------------------------------------

const B64URL = /^[A-Za-z0-9_-]{16,200}$/;

/** A PushSubscription as JSON from the browser: an https endpoint and two keys. Anything else it carries is dropped. */
export function parseSubscription(input: unknown): { endpoint: string; p256dh: string; auth: string } | null {
  if (typeof input !== "object" || input === null) return null;
  const { endpoint, keys } = input as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } | null };
  if (typeof endpoint !== "string" || endpoint.length > 2048 || !/^https:\/\/[^\s]+$/.test(endpoint)) return null;
  const p256dh = keys?.p256dh;
  const auth = keys?.auth;
  if (typeof p256dh !== "string" || typeof auth !== "string" || !B64URL.test(p256dh) || !B64URL.test(auth)) return null;
  return { endpoint, p256dh, auth };
}
