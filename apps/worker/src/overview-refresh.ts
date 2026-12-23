import { rpc } from "@newage/core/auth";

// The Overview's snapshot (blueprint 1.1 "Admissions analytics", roadmap R1-M15): one private materialised view of the slow facts about each live profile
// (first response, qualified, first owner, entry into the current stage). The database rebuilds it in api.svc_refresh_overview, with the service key only;
// this job calls it every 15 minutes. Nothing personal passes through here: the answer is a row count and the milliseconds the refresh took.

export const OVERVIEW_REFRESH_EVERY_MS = 900_000;

export type OverviewRefresh = { rows: number; ms: number };

export type OverviewRefreshDeps = { baseUrl: string; serviceKey: string; fetch?: typeof fetch };

export async function runOverviewRefresh(d: OverviewRefreshDeps): Promise<OverviewRefresh> {
  const cfg = { baseUrl: d.baseUrl, apiKey: d.serviceKey, token: d.serviceKey, ...(d.fetch ? { fetch: d.fetch } : {}) };
  return rpc<OverviewRefresh>(cfg, "svc_refresh_overview", {});
}

/** A tick that never overlaps itself: a run still going when the next one is due is left to finish, and the next one is skipped. The document scan uses it too. */
export function overviewTick<T = OverviewRefresh>(run: () => Promise<T>, onDone: (r: T) => void, onError: (e: unknown) => void): () => void {
  let running = false;
  return () => {
    if (running) return;
    running = true;
    run().then(onDone, onError).finally(() => {
      running = false;
    });
  };
}
