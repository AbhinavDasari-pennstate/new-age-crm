import { initServerObservability } from "@newage/core/observability-node";
import { runJob } from "./jobs";

// `worker turning18 [YYYY-MM-DD]` runs the daily turning-18 job once and exits. The scheduler (a daily cron) calls it; the date
// is for a catch-up run. Logs, traces and error tracking start here (blueprint 1.1), and every line goes through the logger:
// counts only, never a name or a contact.
const obs = initServerObservability(process.env, "worker");
const [name, on] = process.argv.slice(2);

runJob(name, process.env, on)
  .then(async (r) => {
    if ("usage" in r) {
      obs.log.warn("worker.usage", { outcome: "refused" });
      process.exitCode = 2;
    } else {
      obs.log.info("turning18.opened", { count: r.result.casesOpened });
      obs.log.info("turning18.reminders", { count: r.result.reminders });
      obs.log.info("turning18.erased", { count: r.result.erased });
      obs.log.info("turning18.queued", { count: r.result.queued });
    }
    await obs.flush();
  })
  .catch(async (e: unknown) => {
    obs.log.error("turning18.failed", { err: e });
    obs.reportError(e);
    process.exitCode = 1;
    await obs.flush();
  });
