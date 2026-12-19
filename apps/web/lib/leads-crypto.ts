import { BlindIndexer, createKeyProvider, Envelope } from "@newage/core/crypto";
import { ConfigError, cryptoConfig, type CryptoConfig } from "./config";

// The encryption and the blind index for one college, built once per server process from configuration. In dev and test the
// key provider is the local one; staging and production need a KMS client, which is not wired in this repository yet (the AWS
// SDK is not a dependency), so contact data stays unavailable there rather than falling back to a key next to the data.
export type ContactCrypto = { env: Envelope; bidx: BlindIndexer };

let cached: { key: string; value: Promise<ContactCrypto> } | null = null;

export function contactCrypto(cfg: CryptoConfig = cryptoConfig()): Promise<ContactCrypto> {
  const key = `${cfg.appEnv}|${cfg.college}|${cfg.blindIndexKeyWrapped.toString("base64")}`;
  if (cached?.key === key) return cached.value;
  let provider;
  try {
    provider = createKeyProvider({ env: cfg.appEnv, ...(cfg.localRoot ? { localRoot: cfg.localRoot } : {}) });
  } catch (e) {
    throw new ConfigError(e instanceof Error ? e.message : "no key provider");
  }
  const value = BlindIndexer.fromWrapped(provider, cfg.college, cfg.blindIndexKeyWrapped).then((bidx) => ({ env: new Envelope(provider, cfg.college), bidx }));
  value.catch(() => {
    if (cached?.value === value) cached = null;
  });
  cached = { key, value };
  return value;
}
