import { rpc } from "@newage/core/auth";

// Abandonment recovery (blueprint 7.34, R2-M3 and R2-M6): a draft left alone for 48 hours, or a sent application whose fee is unpaid for
// 24 hours, gets one counsellor task and one reminder (the counts hold both). The
// database decides which and writes both (api.svc_abandonment_run, service key only); the messaging loop sends the reminder. This job
// only calls it, batch by batch, and nothing personal passes through: the answer is three counts.

export const ABANDONMENT_EVERY_MS = 900_000;
const BATCH = 50;

export type Abandonment = { abandoned: number; tasks: number; reminders: number };

export type AbandonmentDeps = { baseUrl: string; serviceKey: string; fetch?: typeof fetch };

export async function runAbandonment(d: AbandonmentDeps): Promise<Abandonment> {
  const cfg = { baseUrl: d.baseUrl, apiKey: d.serviceKey, token: d.serviceKey, ...(d.fetch ? { fetch: d.fetch } : {}) };
  const total: Abandonment = { abandoned: 0, tasks: 0, reminders: 0 };
  // Until a batch comes back short. The cap stops a run that would never end.
  for (let batch = 0; batch < 50; batch += 1) {
    const r = await rpc<Abandonment>(cfg, "svc_abandonment_run", { p_limit: BATCH });
    total.abandoned += r.abandoned;
    total.tasks += r.tasks;
    total.reminders += r.reminders;
    if (r.abandoned < BATCH) break;
  }
  return total;
}
