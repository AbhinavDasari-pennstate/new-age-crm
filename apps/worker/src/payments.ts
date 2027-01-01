import type { Logger } from "@newage/core/observability";
import { runPaymentEvents, runPaymentNightly, runPaymentRefunds, type PaymentsRuntime } from "@newage/core/payments";
import { overviewTick } from "./overview-refresh";

// The payment jobs (R2-M6): the webhook events and the refunds every 30 seconds, and the nightly check looked at every 15 minutes (the database
// says which days are due). Each is left to finish before it runs again. A line is written only for what happened, as counts; a failure as its
// error class.

export const PAYMENT_EVERY_MS = 30_000;
export const NIGHTLY_EVERY_MS = 900_000;

export type PaymentLoopRuntime = Pick<PaymentsRuntime, "gateway" | "api">;

export function startPaymentJobs(d: { runtime: PaymentLoopRuntime; log: Logger }): { stop(): void } {
  const { runtime, log } = d;
  const said = (event: string, count: number): void => {
    if (count > 0) log.info(event, { count });
  };
  const failed = (event: string) => (err: unknown): void => log.error(event, { err });

  const events = overviewTick(
    () => runPaymentEvents(runtime),
    (r) => { said("payments.events", r.done); said("payments.events_retried", r.retried); },
    failed("payments.events_failed"),
  );
  const refunds = overviewTick(
    () => runPaymentRefunds(runtime),
    (r) => { said("payments.refunds_sent", r.sent + r.processed); said("payments.refunds_refused", r.failed); said("payments.refunds_waiting", r.waiting); },
    failed("payments.refunds_failed"),
  );
  const night = overviewTick(
    () => runPaymentNightly(runtime),
    (r) => { said("payments.nights_checked", r.checked); said("payments.nights_failed", r.failed); },
    failed("payments.night_failed"),
  );
  const ticks = [events, refunds, night];
  ticks.forEach((t) => t());
  const timers = [setInterval(events, PAYMENT_EVERY_MS), setInterval(refunds, PAYMENT_EVERY_MS), setInterval(night, NIGHTLY_EVERY_MS)];
  return { stop: () => timers.forEach(clearInterval) };
}
