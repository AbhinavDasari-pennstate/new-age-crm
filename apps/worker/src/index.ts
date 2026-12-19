import { initServerObservability } from "@newage/core/observability-node";
import { runPrivacyPurge } from "./privacy-purge";

// The worker service: logs, traces and error tracking start here (blueprint 1.1), then the jobs.
const obs = initServerObservability(process.env, "worker");

// The privacy purge (R1-M12). The database decides what is due; running it every hour is safe and means a notice that is waiting for its
// sender goes out within the hour. It needs the database address and the service key; without them the job is not registered.
const jobs: string[] = [];
const baseUrl = process.env.SUPABASE_URL?.trim();
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (baseUrl && serviceKey) {
  jobs.push("privacy-purge");
  const tick = (): void => {
    runPrivacyPurge({ baseUrl, serviceKey }).then(
      // Counts only: no reference, no name, no contact reaches the log.
      (r) => obs.log.info("privacy-purge.done", { deleted: r.deleted_by_retention + r.deleted_by_erasure, queued: r.queued_notices, held: r.skipped_for_hold, left: r.notices_left }),
      (e: unknown) => obs.log.error("privacy-purge.failed", { error: e instanceof Error ? e.name : "error" }),
    );
  };
  tick();
  setInterval(tick, 3_600_000);
}
obs.log.info("worker.started", { count: jobs.length });
