import { rpc } from "@newage/core/auth";

// The on-call path for the audit log (blueprint 7.32, roadmap R1-M13). The database writes an alert row when a hash chain breaks, a person passes the
// reveal limit, refused access floods, an incident is opened, a break-glass session is recorded, and the payments records disagree with the gateway (api.svc_recent_alerts). Every minute the worker reads
// the new ones and writes one log line for each, `audit.alert` at error level; the cloud's metric filter counts those lines into an alarm that notifies
// the account's alert topic. A rehearsal (a drill incident) is logged as `audit.drill` at info, so the path is exercised without paging anyone.
// The line carries a kind from a closed list and nothing else: no id of a row, no name, no value.

type Alert = { id: number; at: string; kind: string; drill: boolean };
export const ALERT_KINDS = ["chain_broken", "reveal_limit", "access_denied_flood", "breach_opened", "break_glass", "payment_gap", "other"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export type AlertLog = {
  error(event: string, fields?: Record<string, unknown>): void;
  info(event: string, fields?: Record<string, unknown>): void;
};
const WINDOW_MS = 5 * 60_000;

const kindOf = (k: string): AlertKind => ((ALERT_KINDS as readonly string[]).includes(k) ? (k as AlertKind) : "other");

/** A function to call once a minute. It remembers the newest row it has logged, so a row is logged once; a failed read keeps the cursor and throws. */
export function createAlertWatcher(d: { baseUrl: string; serviceKey: string; log: AlertLog; fetch?: typeof fetch; now?: () => Date }): () => Promise<{ alerts: number; drills: number }> {
  const cfg = { baseUrl: d.baseUrl, apiKey: d.serviceKey, token: d.serviceKey, ...(d.fetch ? { fetch: d.fetch } : {}) };
  let after = 0;
  return async () => {
    const since = new Date((d.now?.() ?? new Date()).getTime() - WINDOW_MS).toISOString();
    const rows = await rpc<Alert[]>(cfg, "svc_recent_alerts", { p_after_id: after, p_since: since });
    let alerts = 0;
    let drills = 0;
    for (const r of rows) {
      if (r.id <= after) continue;
      after = r.id;
      if (r.drill) {
        drills += 1;
        d.log.info("audit.drill", { alertKind: kindOf(r.kind) });
      } else {
        alerts += 1;
        d.log.error("audit.alert", { alertKind: kindOf(r.kind) });
      }
    }
    return { alerts, drills };
  };
}
