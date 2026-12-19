import { readFileSync } from "node:fs";
import { BlindIndexer, LocalKeyProvider } from "@newage/core/crypto";
import { describe, expect, it } from "vitest";
import { localContactRoot, vapidPublicKey } from "../../lib/config";
import { appEnv, SESSION_SECRET } from "./env";

// The e2e run needs the blind-index key wrapped under the local root the app derives from the session secret. It is made when the run starts, from that root,
// so no key-shaped value sits in the repository (a secret scanner would flag it, rightly).
describe("e2e contact-crypto settings", () => {
  it("wraps a blind-index key that the local root opens for the e2e college", async () => {
    const provider = new LocalKeyProvider(localContactRoot(SESSION_SECRET));
    const wrapped = Buffer.from(appEnv.BLIND_INDEX_KEY_WRAPPED ?? "", "base64");
    await expect(BlindIndexer.fromWrapped(provider, appEnv.COLLEGE_SLUG ?? "", wrapped)).resolves.toBeInstanceOf(BlindIndexer);
    await expect(BlindIndexer.fromWrapped(provider, "another-college", wrapped)).rejects.toThrow();
  });

  it("makes a Web Push public key the app accepts, at run time, and keeps no key in the source", () => {
    expect(vapidPublicKey({ VAPID_PUBLIC_KEY: appEnv.VAPID_PUBLIC_KEY })).toBe(appEnv.VAPID_PUBLIC_KEY);
    expect(appEnv.VAPID_PUBLIC_KEY).toHaveLength(87);
    expect(readFileSync(new URL("./env.ts", import.meta.url), "utf8")).not.toMatch(/VAPID_PUBLIC_KEY:\s*"/);
  });

  it("keeps no wrapped key in the source", () => {
    const text = readFileSync(new URL("./env.ts", import.meta.url), "utf8");
    expect(text).not.toMatch(/BLIND_INDEX_KEY_WRAPPED:\s*"/);
  });
});
