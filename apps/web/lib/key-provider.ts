import { AwsConfigError, kmsApi } from "@newage/core/aws";
import { createKeyProvider, type AppEnv, type KeyProvider, type KmsApi } from "@newage/core/crypto";
import { createServerLogger } from "@newage/core/observability-node";
import { awsNotSetUp } from "./aws-not-set-up";
import { ConfigError } from "./config";

/**
 * The key provider for this server: the local one in dev and test, KMS in staging and production. Staging and production are never
 * handed the local root, so a server that cannot reach for KMS refuses instead of keeping a key next to the data (blueprint 2.4).
 */
export async function keyProvider(env: AppEnv, localRoot: Buffer | undefined): Promise<KeyProvider> {
  try {
    if (env === "dev" || env === "test") return createKeyProvider({ env, ...(localRoot ? { localRoot } : {}) });
    return createKeyProvider({ env, kms: refusing(await kmsApi(process.env)) });
  } catch (e) {
    if (e instanceof AwsConfigError) throw awsNotSetUp(e);
    throw new ConfigError(e instanceof Error ? e.message : "no key provider");
  }
}

// A KMS refusal or outage is a ConfigError, so the pages answer with their notice about the keys instead of a 500. It can come at any
// call: unwrapping the blind index key, or a data key later, when the first is already cached. The error tracker keeps a ConfigError's
// message, so it is a sentence of ours: nothing AWS wrote, no key and no id.
function refusing(kms: KmsApi): KmsApi {
  const refused = (e: unknown): never => {
    createServerLogger(process.env, "web").error("aws.kms_failed", { err: e });
    throw new ConfigError("The key service (KMS) refused or could not be reached");
  };
  return { generateDataKey: (a) => kms.generateDataKey(a).catch(refused), decrypt: (a) => kms.decrypt(a).catch(refused) };
}
