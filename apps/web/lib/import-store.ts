import { dirImportStore, type ImportStore } from "@newage/core/imports";
import { ConfigError, importStoreConfig } from "./config";

// The import file store for this server: a folder in dev and test, a ConfigError in staging and production (see importStoreConfig).
let cached: { dir: string; store: ImportStore } | null = null;

export function importStore(): ImportStore {
  const { dir } = importStoreConfig();
  if (cached?.dir !== dir) cached = { dir, store: dirImportStore(dir) };
  return cached.store;
}

/** Whether imports can run on this server: false where the file store is not set up (staging and production until S3 is wired). */
export function importsOn(): boolean {
  try {
    importStore();
    return true;
  } catch (e) {
    if (e instanceof ConfigError) return false;
    throw e;
  }
}
