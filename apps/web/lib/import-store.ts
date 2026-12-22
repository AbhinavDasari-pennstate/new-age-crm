import { AwsConfigError, importS3 } from "@newage/core/aws";
import { dirImportStore, s3ImportStore, type ImportStore } from "@newage/core/imports";
import { awsNotSetUp } from "./aws-not-set-up";
import { ConfigError, importStoreConfig } from "./config";

// The import file store for this server: a folder in dev and test, the documents bucket in staging and production, and a ConfigError
// where a setting for that is missing (see importStoreConfig and importS3).
let cached: { key: string; store: ImportStore } | null = null;

export function importStore(): ImportStore {
  const cfg = importStoreConfig();
  const key = "dir" in cfg ? cfg.dir : `s3|${process.env.AWS_REGION}|${process.env.DOCUMENTS_BUCKET}`;
  if (cached?.key === key) return cached.store;
  let store: ImportStore;
  try {
    store = "dir" in cfg ? dirImportStore(cfg.dir) : s3ImportStore(importS3(process.env));
  } catch (e) {
    if (e instanceof AwsConfigError) throw awsNotSetUp(e);
    throw e;
  }
  cached = { key, store };
  return store;
}

/** Whether imports can run on this server: false where the file store is not set up. */
export function importsOn(): boolean {
  try {
    importStore();
    return true;
  } catch (e) {
    if (e instanceof ConfigError) return false;
    throw e;
  }
}
