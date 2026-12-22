import { BlindIndexer, Envelope } from "@newage/core/crypto";
import { EnvelopeContactProtector, type ContactProtector } from "@newage/core/enquiry";
import { localContactRoot, type EnquiryConfig } from "./config";
import { keyProvider } from "./key-provider";

// The keys a contact is protected under (blueprint 2.4). In dev and test a key derived from the session secret stands in
// for KMS, so a developer needs no AWS account; in staging and production they come from KMS, and without it the enquiry
// answers "not set up" instead of storing a contact under a key that sits next to the data.
let cached: { key: string; protector: Promise<ContactProtector> } | null = null;

export function contactProtector(cfg: EnquiryConfig): Promise<ContactProtector> {
  const key = [cfg.appEnv, cfg.collegeSlug, cfg.blindIndexWrapped ?? "", cfg.sessionSecret].join("|");
  if (cached?.key === key) return cached.protector;
  const protector = build(cfg);
  cached = { key, protector };
  protector.catch(() => {
    if (cached?.protector === protector) cached = null;
  });
  return protector;
}

async function build(cfg: EnquiryConfig): Promise<ContactProtector> {
  const provider = await keyProvider(cfg.appEnv, localContactRoot(cfg.sessionSecret));
  const wrapped = cfg.blindIndexWrapped
    ? Buffer.from(cfg.blindIndexWrapped, "base64")
    : (await provider.generateDataKey({ college: cfg.collegeSlug, purpose: "blind-index" })).wrapped;
  const bidx = await BlindIndexer.fromWrapped(provider, cfg.collegeSlug, wrapped);
  return new EnvelopeContactProtector(new Envelope(provider, cfg.collegeSlug), bidx);
}
