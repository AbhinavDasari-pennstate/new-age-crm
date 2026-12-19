import { messagingRuntime } from "@newage/core/messaging";
import { initServerObservability } from "@newage/core/observability-node";
import { runJob } from "./jobs";
import { startMessagingLoop } from "./messaging-loop";

// Logs, traces and error tracking start here (blueprint 1.1); every line goes through the logger: counts only, never a name or a contact.
const obs = initServerObservability(process.env, "worker");
const [name, on] = process.argv.slice(2);

if (name) {
  // `worker turning18 [YYYY-MM-DD]` runs the daily turning-18 job once and exits. The scheduler (a daily cron) calls it; the date
  // is for a catch-up run.
  await runJob(name, process.env, on)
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
} else {
  // With no job name, the worker is the service: the messaging loop (R1-M10). Off until a provider is configured, and none can be yet
  // (MESSAGING_PROVIDER is unset or "none" everywhere but dev and test). A value that is not a provider this build knows stops the
  // worker, so a typo cannot pass for "off".
  let jobs = 0;
  try {
    const runtime = await messagingRuntime(process.env);
    if (runtime) {
      startMessagingLoop({ runtime, log: obs.log });
      jobs += 1;
    } else {
      obs.log.info("messaging.off");
    }
  } catch (err) {
    obs.log.error("messaging.config_invalid", { err });
    await obs.flush();
    process.exit(1);
  }
  obs.log.info("worker.started", { count: jobs });
}
