import { runMessagingCycle, type CycleSummary, type MessagingRuntime } from "@newage/core/messaging";
import type { Logger } from "@newage/core/observability";

// The worker's messaging job: one cycle (cancel what is no longer lawful, apply inbound, send, purge the held) now, then a minute
// after each one ends. The next cycle is timed from the end of the last, so two never overlap. A line is written only for what
// happened, as counts; a failed step is written as its error class and code, never its message (the logger has no free text).

export type LoopRuntime = Pick<MessagingRuntime, "api" | "env" | "bidx" | "providers" | "withdraw">;

function report(log: Logger, r: CycleSummary): void {
  if (r.cancelled > 0) log.info("messaging.cancelled", { count: r.cancelled });
  if (r.inbound && r.inbound.applied + r.inbound.statuses > 0) log.info("messaging.inbound", { count: r.inbound.applied + r.inbound.statuses });
  if (r.inbound && r.inbound.failed > 0) log.error("messaging.inbound_unapplied", { count: r.inbound.failed });
  if (r.sends && r.sends.sent > 0) log.info("messaging.sent", { count: r.sends.sent });
  if (r.sends && r.sends.failed + r.sends.unrecorded > 0) log.error("messaging.send_trouble", { count: r.sends.failed + r.sends.unrecorded });
  if (r.purged > 0) log.info("messaging.purged", { count: r.purged });
}

export function startMessagingLoop(d: { runtime: LoopRuntime; log: Logger; intervalMs?: number }): { stop(): void } {
  const interval = d.intervalMs ?? 60_000;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = async (): Promise<void> => {
    try {
      report(d.log, await runMessagingCycle({ ...d.runtime, onError: (step, err) => d.log.error(`messaging.failed.${step}`, { err }) }));
    } catch (err) {
      d.log.error("messaging.failed.cycle", { err });
    }
    if (!stopped) timer = setTimeout(() => void run(), interval);
  };
  void run();
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
