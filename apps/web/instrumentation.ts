import type { Instrumentation } from "next";

// Next runs register() once when the server starts and onRequestError() for every error thrown while serving a request.
// Logs, traces and error tracking all start here for the web service (blueprint 1.1). The code is in @newage/core so the
// error tests run the same lines. Node only: the runtime check also keeps the Node-only SDK out of any other bundle.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { initServerObservability } = await import("@newage/core/observability-node");
  const obs = initServerObservability(process.env, "web");
  // A wrong analytics address turns analytics off (lib/analytics.ts); this says so, by error class, in the log.
  try {
    (await import("@newage/core/analytics")).analyticsFromEnv(process.env);
  } catch (err) {
    obs.log.error("analytics.init_failed", { err });
  }
}

export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { onServerRequestError } = await import("@newage/core/next-hooks");
  onServerRequestError(err, request, context);
};
