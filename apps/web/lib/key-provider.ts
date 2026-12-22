import { AwsConfigError, kmsApi } from "@newage/core/aws";
import { createKeyProvider, type AppEnv, type KeyProvider } from "@newage/core/crypto";
import { awsNotSetUp } from "./aws-not-set-up";
import { ConfigError } from "./config";

/**
 * The key provider for this server: the local one in dev and test, KMS in staging and production. Staging and production are never
 * handed the local root, so a server that cannot reach for KMS refuses instead of keeping a key next to the data (blueprint 2.4).
 */
export async function keyProvider(env: AppEnv, localRoot: Buffer | undefined): Promise<KeyProvider> {
  try {
    if (env === "dev" || env === "test") return createKeyProvider({ env, ...(localRoot ? { localRoot } : {}) });
    return createKeyProvider({ env, kms: await kmsApi(process.env) });
  } catch (e) {
    if (e instanceof AwsConfigError) throw awsNotSetUp(e);
    throw new ConfigError(e instanceof Error ? e.message : "no key provider");
  }
}
