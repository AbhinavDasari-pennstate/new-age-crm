import { messagingRuntime } from "@newage/core/messaging";
import { initServerObservability } from "@newage/core/observability-node";
import { startMessagingLoop } from "./messaging-loop";

// The worker service: logs, traces and error tracking start here (blueprint 1.1), then the jobs.
const obs = initServerObservability(process.env, "worker");

// Messaging (R1-M10). Off until a provider is configured, and none can be yet (MESSAGING_PROVIDER is unset or "none" everywhere
// but dev and test). A value that is not a provider this build knows stops the worker, so a typo cannot pass for "off".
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
