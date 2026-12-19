import { initServerObservability } from "@newage/core/observability-node";

// The worker service: logs, traces and error tracking start here (blueprint 1.1), then the jobs. None are registered yet.
const obs = initServerObservability(process.env, "worker");
obs.log.info("worker.started", { count: 0 });
