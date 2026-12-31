import { createHmac } from "node:crypto";
import { AwsConfigError, kmsApi } from "../aws";
import { BlindIndexer } from "../crypto/contact";
import { Envelope } from "../crypto/envelope";
import { createKeyProvider, type AppEnv, type KeyProvider, type KmsApi } from "../crypto/keys";
import { PostgrestMessagingApi, type MessagingApi } from "./api";
import { LocalProvider } from "./local-provider";
import type { MessagingProviders } from "./provider";

// Which messaging provider this process uses, from its environment. Real sending is off everywhere until a provider is configured, and
// none can be yet: the college has no DLT entity, no WhatsApp Business account and no contract, so no provider is chosen. The only
// value that does anything is "local", for dev and test. Anything else, in any environment, is an error and not a silent off: a
// typo must not look like a working setup.

export class MessagingConfigError extends Error {}

type Env = Record<string, string | undefined>;

/** `local` is the one provider there is (dev and test): the messages it was asked to send are on it, for a test to read. */
export type MessagingRuntime = { name: string; api: MessagingApi; env: Envelope; bidx: BlindIndexer; providers: MessagingProviders; local: LocalProvider; withdraw?: { baseUrl: string; secret: string } };

/** "none" when messaging is off; "local" in dev and test; an error for anything else. */
export function messagingMode(e: Env): "none" | "local" {
  const raw = (e.MESSAGING_PROVIDER ?? "").trim().toLowerCase();
  if (raw === "" || raw === "none") return "none";
  if (raw === "local") {
    if (e.APP_ENV !== "dev" && e.APP_ENV !== "test") throw new MessagingConfigError("MESSAGING_PROVIDER=local is for dev and test only");
    return "local";
  }
  throw new MessagingConfigError(`MESSAGING_PROVIDER "${raw}" is not supported: no provider has been chosen yet`);
}

/** Whether this process can send at all: the question a screen asks before it offers sending. A misconfiguration is off here, never an error on a page. */
export function messagingOn(e: Env): boolean {
  try {
    return messagingMode(e) !== "none";
  } catch {
    return false;
  }
}

const need = (e: Env, name: string, missing: string[]): string => {
  const v = e[name]?.trim();
  if (!v) missing.push(name);
  return v ?? "";
};

// The same root the web app derives in dev and test (apps/web/lib/config.ts localContactRoot), so a number gets the same blind index on both sides.
const localRoot = (sessionSecret: string): Buffer => createHmac("sha256", sessionSecret).update("local-contact-root").digest();

// The error tracker keeps a config error's message, so it is one sentence of ours: nothing AWS wrote, no key and no id.
function refusing(kms: KmsApi): KmsApi {
  const refused = (): never => {
    throw new MessagingConfigError("The key service (KMS) refused or could not be reached");
  };
  return { generateDataKey: (a) => kms.generateDataKey(a).catch(refused), decrypt: (a) => kms.decrypt(a).catch(refused) };
}

/**
 * The key provider for the contact keys: the local root in dev and test, KMS everywhere else, chosen as the web app chooses
 * (apps/web/lib/key-provider.ts). Staging and production are never handed the local root (blueprint 2.4).
 */
export async function contactKeys(e: Env, sessionSecret: string, kms: (e: Env) => Promise<KmsApi> = kmsApi): Promise<KeyProvider> {
  const env = e.APP_ENV as AppEnv;
  if (env === "dev" || env === "test") return createKeyProvider({ env, localRoot: localRoot(sessionSecret) });
  try {
    return createKeyProvider({ env, kms: refusing(await kms(e)) });
  } catch (err) {
    if (err instanceof AwsConfigError) throw new MessagingConfigError(err.message);
    throw err;
  }
}

let cached: { key: string; value: Promise<MessagingRuntime | null> } | null = null;

/** The runtime for this process, or null when messaging is off. Cached for the life of the process. */
export function messagingRuntime(e: Env, deps: { fetch?: typeof fetch } = {}): Promise<MessagingRuntime | null> {
  const key = [e.MESSAGING_PROVIDER, e.APP_ENV, e.COLLEGE_SLUG, e.BLIND_INDEX_KEY_WRAPPED, e.SUPABASE_URL, e.MESSAGING_WEBHOOK_SECRET, e.APP_URL, e.AWS_REGION].join("|");
  if (cached?.key === key) return cached.value;
  const value = build(e, deps);
  cached = { key, value };
  value.catch(() => {
    if (cached?.value === value) cached = null;
  });
  return value;
}

async function build(e: Env, deps: { fetch?: typeof fetch }): Promise<MessagingRuntime | null> {
  if (messagingMode(e) === "none") return null;
  const missing: string[] = [];
  const cfg = {
    appEnv: need(e, "APP_ENV", missing), college: need(e, "COLLEGE_SLUG", missing), wrapped: need(e, "BLIND_INDEX_KEY_WRAPPED", missing), session: need(e, "SESSION_SECRET", missing),
    url: need(e, "SUPABASE_URL", missing), key: need(e, "SUPABASE_SERVICE_ROLE_KEY", missing), secret: need(e, "MESSAGING_WEBHOOK_SECRET", missing),
  };
  if (missing.length > 0) throw new MessagingConfigError(`Missing configuration: ${missing.join(", ")}`);
  if (cfg.secret.length < 32) throw new MessagingConfigError("MESSAGING_WEBHOOK_SECRET must be at least 32 characters");
  const provider = await contactKeys(e, cfg.session);
  const bidx = await BlindIndexer.fromWrapped(provider, cfg.college, Buffer.from(cfg.wrapped, "base64"));
  const local = new LocalProvider({ webhookSecret: cfg.secret });
  // The one-tap withdraw link in a marketing footer is signed with the session secret and opens on the public address of the web app. Without the
  // address no link can be made, so a text with the slot is failed (never sent without it); the worker's settings list APP_URL for that reason.
  const appUrl = e.APP_URL?.trim().replace(/\/+$/, "");
  return {
    ...(appUrl ? { withdraw: { baseUrl: appUrl, secret: cfg.session } } : {}),
    name: "local",
    api: new PostgrestMessagingApi({ baseUrl: cfg.url, serviceKey: cfg.key, ...(deps.fetch ? { fetch: deps.fetch } : {}) }),
    env: new Envelope(provider, cfg.college),
    bidx,
    providers: local.providers(),
    local,
  };
}
