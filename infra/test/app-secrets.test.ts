import { randomBytes } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { APP_SECRET_KEYS, appSecretKeys, checkAppSecret } from "../src/app-secrets";
import { exampleCollege } from "../src/example-config";

const college = exampleCollege("one");
const noSms = { ...college, sms: undefined };
const strong = () => randomBytes(24).toString("hex");
const full = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...Object.fromEntries([...appSecretKeys(college, "production").web, ...appSecretKeys(college, "production").worker].map((k) => [k, strong()])),
  ...over,
});
const json = (entry: unknown, id = college.id) => JSON.stringify({ [id]: entry });

describe("which secret keys each service gets", () => {
  it("gives the web app the sign-in and SMS secrets and the worker neither", () => {
    const { web, worker } = appSecretKeys(college, "production");
    expect(web).toEqual([...APP_SECRET_KEYS, "OTP_HASH_SECRET", "TURNSTILE_SECRET", "BLIND_INDEX_KEY_WRAPPED", "SEND_SMS_HOOK_SECRET", "SMS_GATEWAY_KEY"]);
    expect(worker).toEqual([...APP_SECRET_KEYS, "BLIND_INDEX_KEY_WRAPPED"]);
  });
  it("leaves the blind index key out of a preview, and the SMS secrets out where there is no sms", () => {
    expect(appSecretKeys(college, "preview").web).not.toContain("BLIND_INDEX_KEY_WRAPPED");
    expect(appSecretKeys(college, "preview").worker).toEqual([...APP_SECRET_KEYS]);
    expect(appSecretKeys(noSms, "staging").web).not.toContain("SEND_SMS_HOOK_SECRET");
    expect(appSecretKeys(noSms, "staging").web).not.toContain("SMS_GATEWAY_KEY");
  });
});

describe("the deploy's check of the app secret", () => {
  const check = (entry: unknown, over: Partial<Parameters<typeof checkAppSecret>[0]> = {}) =>
    checkAppSecret({ json: json(entry), college, environment: "production", firstDeploy: false, ...over });

  it("passes a complete entry through, every key of it", () => {
    const entry = full({ EXTRA: "kept" });
    expect(check(entry)).toEqual({ entry, problems: [], warnings: [] });
  });

  it("names a missing, empty or non-string key and never a value", () => {
    const entry = full({ OTP_HASH_SECRET: undefined, TURNSTILE_SECRET: " ", DATABASE_URL: 7 });
    const r = check(entry);
    expect(r.entry).toBeUndefined();
    const text = r.problems.join("\n");
    for (const name of ["OTP_HASH_SECRET", "TURNSTILE_SECRET", "DATABASE_URL"]) expect(text).toContain(name);
    for (const v of Object.values(entry)) if (typeof v === "string" && v.trim()) expect(text).not.toContain(v);
  });

  it("holds the three made-up secrets to 32 characters, as the app does", () => {
    for (const name of ["SESSION_SECRET", "OTP_HASH_SECRET", "LOG_DRAIN_TOKEN"]) {
      expect(check(full({ [name]: "x".repeat(31) })).problems.join()).toContain(name);
      expect(check(full({ [name]: "x".repeat(32) })).problems).toEqual([]);
    }
  });

  it("refuses text that is not a map with an entry for the college, without quoting it", () => {
    const secret = strong();
    for (const text of [`{"${college.id}": ${secret}`, "null", "{}", json("text"), json([secret])]) {
      const r = checkAppSecret({ json: text, college, environment: "production", firstDeploy: false });
      expect(r.entry, text).toBeUndefined();
      expect(r.problems).toHaveLength(1);
      expect(r.problems[0]).not.toContain(secret.slice(0, 8));
    }
  });

  it("writes an empty blind index key on a first deploy, with a warning, and stops once the stack exists", () => {
    const entry = full({ BLIND_INDEX_KEY_WRAPPED: undefined });
    const first = check(entry, { firstDeploy: true });
    expect(first.entry).toEqual({ ...entry, BLIND_INDEX_KEY_WRAPPED: "" });
    expect(first.warnings).toHaveLength(1);
    expect(first.warnings[0]).toMatch(/BLIND_INDEX_KEY_WRAPPED.*production-deploy\.md/);
    for (const later of [entry, full({ BLIND_INDEX_KEY_WRAPPED: "" })]) {
      const r = check(later);
      expect(r.entry).toBeUndefined();
      expect(r.problems.join()).toContain("BLIND_INDEX_KEY_WRAPPED");
    }
  });

  it("warns that a staging college with no sms cannot send sign-in codes by SMS, and asks for no SMS secret", () => {
    const entry = full({ SEND_SMS_HOOK_SECRET: undefined, SMS_GATEWAY_KEY: undefined });
    const r = check(entry, { college: noSms, environment: "staging" });
    expect(r.problems).toEqual([]);
    expect(r.warnings.join()).toMatch(/sign-in codes by SMS are refused/);
  });
});

// Step 3 of the deploy script itself, run in bash with `aws` standing in and the real check behind it. `_example` is the
// example college file in infra/colleges, which the deploy itself never picks up.
describe("deploy-env.sh step 3", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  // On Windows a bare "bash" can be WSL's; Git's own sits beside git.
  const bash = process.platform === "win32" ? join(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "../../../bin/bash.exe") : "bash";
  const script = readFileSync(join(root, "infra/scripts/deploy-env.sh"), "utf8").replace(/\r/g, "");
  const step = script.slice(script.indexOf("\n# 3."), script.indexOf("\n# 4."));

  function run(state: "absent" | "ROLLBACK_COMPLETE" | "UPDATE_ROLLBACK_COMPLETE" | "denied", entry: Record<string, unknown>) {
    const answers = {
      absent: `echo "An error occurred (ValidationError) when calling the DescribeStacks operation: Stack with id newage-_example-staging does not exist" >&2; return 254`,
      denied: `echo "An error occurred (AccessDenied) when calling the DescribeStacks operation" >&2; return 254`,
      ROLLBACK_COMPLETE: "echo ROLLBACK_COMPLETE",
      UPDATE_ROLLBACK_COMPLETE: "echo UPDATE_ROLLBACK_COMPLETE",
    };
    const prelude = [
      "set -euo pipefail",
      "ENVIRONMENT=staging COLLEGES=_example",
      `aws() { case "$1 $2" in "cloudformation describe-stacks") ${answers[state]} ;; "secretsmanager describe-secret") return 1 ;; "secretsmanager create-secret") cat "\${6#file://}" ;; *) return 99 ;; esac; }`,
      // The real `pnpm exec tsx`, without pnpm's start-up time.
      `pnpm() { shift 2; node --import tsx "$@"; }`,
    ].join("\n");
    // create-secret's output is thrown away by the script, so the stand-in's copy of the file is read back on descriptor 3.
    const code = `${prelude}\nexec 3>&1\n${step.replace(/(create-secret .*) >\/dev\/null/, "$1 >&3")}`;
    return spawnSync(bash, ["-s"], { cwd: root, input: code, encoding: "utf8", env: { ...process.env, APP_SECRETS_JSON: JSON.stringify({ _example: entry }) } });
  }
  const without = full({ BLIND_INDEX_KEY_WRAPPED: undefined });

  it("takes a first deploy without the blind index key, and writes it empty", () => {
    for (const state of ["absent", "ROLLBACK_COMPLETE"] as const) {
      const r = run(state, without);
      expect(r.status, r.stderr).toBe(0);
      expect(JSON.parse(r.stdout)).toMatchObject({ BLIND_INDEX_KEY_WRAPPED: "" });
      expect(r.stderr).toContain("::warning::");
    }
  });

  it("stops a later deploy without the key, writing nothing", () => {
    const r = run("UPDATE_ROLLBACK_COMPLETE", without);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("BLIND_INDEX_KEY_WRAPPED");
  });

  it("writes a complete entry as it is, with no warning", () => {
    const entry = full();
    const r = run("UPDATE_ROLLBACK_COMPLETE", entry);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual(entry);
    expect(r.stderr).not.toContain("::warning::");
  });

  it("stops when it may not ask whether the stack exists", () => {
    const r = run("denied", full());
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("AccessDenied");
  });
});
