import { BlindIndexer, Envelope } from "@newage/core/crypto";
import { cryptoConfig, type CryptoConfig } from "./config";
import { keyProvider } from "./key-provider";

// The encryption and the blind index for one college, built once per server process from configuration. The key provider is the
// local one in dev and test and KMS in staging and production (lib/key-provider.ts).
export type ContactCrypto = { env: Envelope; bidx: BlindIndexer };

let cached: { key: string; value: Promise<ContactCrypto> } | null = null;

export function contactCrypto(cfg: CryptoConfig = cryptoConfig()): Promise<ContactCrypto> {
  const key = `${cfg.appEnv}|${cfg.college}|${cfg.blindIndexKeyWrapped.toString("base64")}`;
  if (cached?.key === key) return cached.value;
  const value = keyProvider(cfg.appEnv, cfg.localRoot).then(async (provider) => ({
    env: new Envelope(provider, cfg.college),
    bidx: await BlindIndexer.fromWrapped(provider, cfg.college, cfg.blindIndexKeyWrapped),
  }));
  value.catch(() => {
    if (cached?.value === value) cached = null;
  });
  cached = { key, value };
  return value;
}
