import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// R1-M10: no provider is chosen, so no provider's SDK is a dependency of anything, and nothing imports one.
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const SDKS = /^(twilio|@twilio\/.*|@aws-sdk\/client-(pinpoint|sns|ses|sesv2|end-user-messaging.*)|msg91.*|gupshup.*|kaleyra.*|infobip.*|@infobip\/.*|vonage.*|@vonage\/.*|messagebird.*|sendgrid.*|@sendgrid\/.*|nodemailer|postmark|resend|mailgun.*|netcore.*|plivo.*|textlocal.*|fast2sms.*|whatsapp.*|@whiskeysockets\/.*|baileys|venom-bot|wppconnect.*|@wppconnect.*)$/i;

function manifests(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (["node_modules", ".next", ".git", ".turbo", "dist"].includes(n)) return [];
    if (statSync(p).isDirectory()) return manifests(p);
    return n === "package.json" ? [p] : [];
  });
}

describe("no messaging provider SDK", () => {
  it("is a dependency of any package, and the check finds the manifests", () => {
    const files = manifests(root).filter((f) => !f.includes(join("ci", "fixtures")));
    expect(files.length).toBeGreaterThanOrEqual(5);
    const offenders = files.flatMap((f) => {
      const j = JSON.parse(readFileSync(f, "utf8")) as Record<string, Record<string, string> | undefined>;
      return ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].flatMap((k) => Object.keys(j[k] ?? {})).filter((d) => SDKS.test(d)).map((d) => `${f}: ${d}`);
    });
    expect(offenders).toEqual([]);
  });
  it("is imported by any source file of the messaging code or the apps", () => {
    const dirs = [join(root, "packages", "core", "src", "messaging"), join(root, "apps", "web", "app"), join(root, "apps", "web", "lib"), join(root, "apps", "worker", "src")];
    const sources = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? sources(join(dir, n)) : /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [join(dir, n)] : []));
    const files = dirs.flatMap(sources);
    expect(files.length).toBeGreaterThan(20);
    const offenders = files.filter((f) => [...readFileSync(f, "utf8").matchAll(/from\s+["']([^"'.][^"']*)["']/g)].some((m) => SDKS.test(m[1] ?? "")));
    expect(offenders).toEqual([]);
  });
});
