import { dirImportStore, type ImportStore } from "@newage/core/imports";
import { importStoreConfig } from "./config";

// The import file store for this server: a folder in dev and test, a ConfigError in staging and production (see importStoreConfig).
let cached: { dir: string; store: ImportStore } | null = null;

export function importStore(): ImportStore {
  const { dir } = importStoreConfig();
  if (cached?.dir !== dir) cached = { dir, store: dirImportStore(dir) };
  return cached.store;
}
