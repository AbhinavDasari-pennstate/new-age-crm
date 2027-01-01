import { rpc } from "@newage/core/auth";
import type { Logger } from "@newage/core/observability";
import { overviewTick } from "./overview-refresh";

// The seat jobs (R2-M9, blueprint 7.17a): every minute the holds that ran out are released and freed seats go to the next person, and once
// a day, from 02:00 India time, the database checks that every seat and admission payment agree. They need only the database, so they run
// with no payment gateway. The database decides everything; only counts reach the log.

export const SEAT_EVERY_MS = 60_000;
const PASSES = 20;

export type SeatDeps = { baseUrl: string; serviceKey: string; fetch?: typeof fetch };
export type SeatExpiry = { released: number; promoted: number };

const cfg = (d: SeatDeps) => ({ baseUrl: d.baseUrl, apiKey: d.serviceKey, token: d.serviceKey, ...(d.fetch ? { fetch: d.fetch } : {}) });

export async function runSeatExpiry(d: SeatDeps): Promise<SeatExpiry> {
  const total: SeatExpiry = { released: 0, promoted: 0 };
  // Until a pass does nothing. The cap stops a run that would never end; the next minute comes again.
  for (let pass = 0; pass < PASSES; pass += 1) {
    const r = await rpc<SeatExpiry>(cfg(d), "svc_expire_holds", {});
    if (!r.released && !r.promoted) break;
    total.released += r.released;
    total.promoted += r.promoted;
  }
  return total;
}

/** The number of seat disagreements still open. */
export async function runSeatChecks(d: SeatDeps): Promise<number> {
  return rpc<number>(cfg(d), "svc_check_seats", {});
}

// The India date of the night that is due: it turns over at 02:00 India time, which is UTC plus three and a half hours.
const checkDay = (): string => new Date(Date.now() + (5.5 - 2) * 3_600_000).toISOString().slice(0, 10);

export function startSeatJobs(d: SeatDeps & { log: Logger }): { stop(): void } {
  const { log } = d;
  const said = (event: string, count: number): void => {
    if (count > 0) log.info(event, { count });
  };
  const failed = (event: string) => (err: unknown): void => log.error(event, { err });

  const expiry = overviewTick(
    () => runSeatExpiry(d),
    (r) => { said("seats.released", r.released); said("seats.promoted", r.promoted); },
    failed("seats.expiry_failed"),
  );
  // ponytail: the day already checked is kept in memory, so a restarted worker checks once more: the check changes nothing when nothing changed.
  let checked = "";
  const check = overviewTick(
    async () => {
      const day = checkDay();
      if (day === checked) return 0;
      const open = await runSeatChecks(d);
      checked = day;
      return open;
    },
    (open) => said("seats.breaks", open),
    failed("seats.check_failed"),
  );
  const tick = (): void => {
    expiry();
    check();
  };
  tick();
  const timer = setInterval(tick, SEAT_EVERY_MS);
  return { stop: () => clearInterval(timer) };
}
