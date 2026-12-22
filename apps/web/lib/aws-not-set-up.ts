import { createServerLogger } from "@newage/core/observability-node";
import { ConfigError } from "./config";

/** An AWS setting is missing or wrong. The pages answer with a short code, so the log line is where the setting is named (errorCode). */
export function awsNotSetUp(e: Error): ConfigError {
  createServerLogger(process.env, "web").error("aws.config_invalid", { err: e });
  return new ConfigError(e.message);
}
