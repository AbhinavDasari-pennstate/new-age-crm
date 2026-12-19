import { rpc } from "@newage/core/auth";

// The nightly privacy purge (blueprint 2.4, C-6, roadmap R1-M12). The rules live in the database (api.svc_purge_run): a restricted profile is
// deleted at its one-year floor, a lead that has aged out of its retention period is deleted 48 hours after its notice went out, and nothing
// under a legal hold is deleted. This job calls it with the clock, then hands the notices that are waiting to the sender. Nothing personal
// passes through here: the notice list names a reference and a date, and the sender (R1-M10) looks up the contact itself.

export type PendingNotice = { notice_id: string; lead_id: string; enquiry_ref: string; erase_on: string; queued_at: string };
/** Sends one notice. "later" leaves it queued (the sender is busy or not wired yet); "undeliverable" is a notice no one can receive. */
export interface NoticeSender {
  send(notice: PendingNotice): Promise<"sent" | "undeliverable" | "later">;
}
export type PurgeSummary = { queued_notices: number; deleted_by_retention: number; deleted_by_erasure: number; skipped_for_hold: number; waiting_for_notice: number };
export type PurgeReport = PurgeSummary & { notices_sent: number; notices_undeliverable: number; notices_left: number };

export type PurgeDeps = {
  baseUrl: string;
  serviceKey: string;
  now?: () => Date;
  /** Without a sender the notices stay queued: the messaging milestone wires one in. */
  sender?: NoticeSender;
  fetch?: typeof fetch;
};

export async function runPrivacyPurge(d: PurgeDeps): Promise<PurgeReport> {
  const cfg = { baseUrl: d.baseUrl, apiKey: d.serviceKey, token: d.serviceKey, ...(d.fetch ? { fetch: d.fetch } : {}) };
  const now = d.now?.() ?? new Date();
  const summary = await rpc<PurgeSummary>(cfg, "svc_purge_run", { p_now: now.toISOString() });
  let sent = 0;
  let undeliverable = 0;
  const pending = await rpc<PendingNotice[]>(cfg, "svc_pending_privacy_notices", { p_limit: 500 });
  let left = pending.length;
  if (d.sender) {
    for (const n of pending) {
      const outcome = await d.sender.send(n);
      if (outcome === "later") continue;
      await rpc(cfg, "svc_privacy_notice_done", { p_notice_id: n.notice_id, p_delivered: outcome === "sent", p_at: (d.now?.() ?? new Date()).toISOString() });
      left -= 1;
      if (outcome === "sent") sent += 1;
      else undeliverable += 1;
    }
  }
  return { ...summary, notices_sent: sent, notices_undeliverable: undeliverable, notices_left: left };
}
