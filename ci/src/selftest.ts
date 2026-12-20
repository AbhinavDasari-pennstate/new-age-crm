import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { planOutputs } from "../../packages/core/src/rbac/generate";

// ci-selftest: run every CI check against a deliberately bad input and pass only if the
// check fails, and fails for the expected reason. A check that cannot fail proves nothing.

const root = fileURLToPath(new URL("../../", import.meta.url));

export type RunResult = { status: number | null; output: string; error?: string };
export type Case = {
  job: string; // the CI job in .github/workflows/ci.yml this case proves
  name: string;
  fixture: string; // repo-relative path under ci/fixtures/bad
  expect: RegExp; // marker for the right failure reason in the output
  run: () => RunResult;
};

function sh(cmd: string, args: string[], opts: { cwd?: string; env?: Record<string, string> } = {}): RunResult {
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd ?? root,
    env: { ...process.env, ...opts.env },
    encoding: "utf8",
    shell: process.platform === "win32", // pnpm is a .cmd shim on Windows
    timeout: 240_000,
  });
  return { status: r.status, output: `${r.stdout ?? ""}${r.stderr ?? ""}`, error: r.error?.message };
}

const tsx = (script: string, ...args: string[]) => sh("pnpm", ["exec", "tsx", script, ...args]);
const migrationLint = (dir: string) => tsx("ci/src/lint-migrations.ts", `ci/fixtures/bad/${dir}`);
const infraLint = (dir: string) => tsx("ci/src/lint-infra.ts", `ci/fixtures/bad/${dir}`);
const workflowLint = (dir: string) => tsx("ci/src/lint-workflows.ts", `ci/fixtures/bad/${dir}`);

function bundleOverBudget(): RunResult {
  // The oversized chunk is generated, not committed: 200,000 random bytes do not compress.
  const tmp = mkdtempSync(join(tmpdir(), "selftest-bundle-"));
  try {
    cpSync(join(root, "ci/fixtures/bad/bundle-over-budget"), tmp, { recursive: true });
    mkdirSync(join(tmp, "static", "chunks"), { recursive: true });
    writeFileSync(join(tmp, "static", "chunks", "huge.js"), randomBytes(200_000));
    return tsx("ci/src/bundle-budget.ts", tmp, "/");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function rbacDriftAfterAddingAPermission(): RunResult {
  // A copy of the repo's rbac.yaml and its generated files, then a permission added to the YAML
  // alone: the check must notice that nothing was regenerated.
  const tmp = mkdtempSync(join(tmpdir(), "selftest-rbac-"));
  try {
    for (const f of ["rbac.yaml", ...planOutputs(root).map((o) => o.path)]) {
      mkdirSync(dirname(join(tmp, f)), { recursive: true });
      cpSync(join(root, f), join(tmp, f));
    }
    const added = readFileSync(join(root, "ci/fixtures/bad/rbac-drift/new-permission.yaml"), "utf8");
    const marker = "\n# What each table lets a caller do";
    const yaml = readFileSync(join(tmp, "rbac.yaml"), "utf8");
    if (!yaml.includes(marker)) return { status: null, output: "", error: "selftest: marker line missing from rbac.yaml" };
    writeFileSync(join(tmp, "rbac.yaml"), yaml.replace(marker, `\n${added}${marker}`));
    return tsx("ci/src/rbac-generate.ts", "check", "--root", tmp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export const cases: Case[] = [
  {
    job: "typecheck",
    name: "type error",
    fixture: "ci/fixtures/bad/type-error",
    expect: /TS2322/,
    run: () => sh("pnpm", ["exec", "tsc", "--noEmit", "-p", "ci/fixtures/bad/type-error/tsconfig.json"]),
  },
  {
    job: "lint",
    name: "Serwist defaultCache import",
    fixture: "ci/fixtures/bad/serwist",
    expect: /no-restricted-imports/,
    run: () => sh("pnpm", ["exec", "eslint", "--no-ignore", "ci/fixtures/bad/serwist/bad.ts"]),
  },
  {
    job: "lint",
    name: "lint error",
    fixture: "ci/fixtures/bad/lint-error",
    expect: /no-explicit-any|no-unused-vars/,
    run: () => sh("pnpm", ["exec", "eslint", "--no-ignore", "ci/fixtures/bad/lint-error/bad.ts"]),
  },
  {
    job: "unit",
    name: "vitest reports zero passed tests",
    fixture: "ci/fixtures/bad/zero-tests-vitest.json",
    expect: /zero tests passed/,
    run: () => tsx("ci/src/assert-nonzero-tests.ts", "vitest", "ci/fixtures/bad/zero-tests-vitest.json"),
  },
  {
    job: "postgrest-flows",
    name: "the flow tests report zero passed tests",
    fixture: "ci/fixtures/bad/zero-tests-vitest.json",
    expect: /zero tests passed/,
    run: () => tsx("ci/src/assert-nonzero-tests.ts", "vitest", "ci/fixtures/bad/zero-tests-vitest.json"),
  },
  {
    job: "pgtap",
    name: "pgTAP reports zero tests",
    fixture: "ci/fixtures/bad/zero-tests-tap.txt",
    expect: /pgTAP ran zero tests/,
    run: () => tsx("ci/src/assert-nonzero-tests.ts", "tap", "ci/fixtures/bad/zero-tests-tap.txt"),
  },
  {
    job: "secrets",
    name: "fake secret",
    fixture: "ci/fixtures/bad/fake-secret",
    expect: /RuleID:\s+(aws-access-token|generic-api-key)/,
    run: () => sh("gitleaks", ["dir", "ci/fixtures/bad/fake-secret", "--config", "ci/gitleaks-selftest.toml", "--redact", "--no-banner", "--verbose"]),
  },
  {
    job: "audit",
    name: "dependency with high severity advisories",
    fixture: "ci/fixtures/bad/vulnerable-dep",
    expect: /vulnerabilities found/,
    run: () => sh("pnpm", ["audit", "--audit-level=high", "--ignore-workspace"], { cwd: join(root, "ci/fixtures/bad/vulnerable-dep") }),
  },
  {
    job: "migration-lint",
    name: "view without security_invoker",
    fixture: "ci/fixtures/bad/view-without-security-invoker",
    expect: /\[view-security-invoker\]/,
    run: () => migrationLint("view-without-security-invoker"),
  },
  {
    job: "migration-lint",
    name: "materialized view in api",
    fixture: "ci/fixtures/bad/matview-in-api",
    expect: /\[matview-exposed-schema\]/,
    run: () => migrationLint("matview-in-api"),
  },
  {
    job: "migration-lint",
    name: "migration granting on leads",
    fixture: "ci/fixtures/bad/grant-on-leads",
    expect: /\[grant-protected-table\]/,
    run: () => migrationLint("grant-on-leads"),
  },
  {
    job: "migration-lint",
    name: "drop column without two-step",
    fixture: "ci/fixtures/bad/drop-column-without-two-step",
    expect: /\[drop-column-two-step\]/,
    run: () => migrationLint("drop-column-without-two-step"),
  },
  {
    job: "rbac-drift",
    name: "permission added to rbac.yaml without regenerating",
    fixture: "ci/fixtures/bad/rbac-drift",
    expect: /\[rbac-drift\] stale/,
    run: rbacDriftAfterAddingAPermission,
  },
  {
    job: "postgrest-probe",
    name: "counsellor sees the other team's lead",
    fixture: "ci/fixtures/bad/postgrest-probe",
    expect: /\[probe-mismatch\] CNS_A aal2/,
    run: () => tsx("ci/src/probe-compare.ts", "ci/fixtures/bad/postgrest-probe/observed.json"),
  },
  {
    job: "dump-scan",
    name: "database dump with a phone number stored in the clear",
    fixture: "ci/fixtures/bad/plaintext-dump",
    expect: /\[plaintext-in-dump\] needle \d+ \(text\)[\s\S]*\[plaintext-in-dump\] needle \d+ \(hex\)/,
    run: () => sh("bash", ["ci/scan-dump.sh", "ci/fixtures/bad/plaintext-dump/dump.sql", "ci/fixtures/bad/plaintext-dump/needles.txt"]),
  },
  {
    job: "bundle-budget",
    name: "applicant route over 170 KB gzipped",
    fixture: "ci/fixtures/bad/bundle-over-budget",
    expect: /FAIL: .*budget 170000/,
    run: bundleOverBudget,
  },
  {
    job: "e2e",
    name: "page with axe violations fails the smoke test",
    fixture: "ci/fixtures/bad/axe-violation",
    expect: /html-has-lang|image-alt/,
    run: () =>
      sh("pnpm", ["--filter", "@newage/web", "exec", "playwright", "test"], {
        env: { SMOKE_URL: pathToFileURL(join(root, "ci/fixtures/bad/axe-violation/index.html")).href },
      }),
  },
  {
    job: "infra",
    name: "IAM user in the infrastructure",
    fixture: "ci/fixtures/bad/infra-iam-user",
    expect: /\[iam-user\]/,
    run: () => infraLint("infra-iam-user"),
  },
  {
    job: "infra",
    name: "bucket that is not fully private",
    fixture: "ci/fixtures/bad/infra-public-bucket",
    expect: /\[public-bucket\]/,
    run: () => infraLint("infra-public-bucket"),
  },
  {
    job: "infra",
    name: "log group kept under 365 days",
    fixture: "ci/fixtures/bad/infra-short-retention",
    expect: /\[log-retention\]/,
    run: () => infraLint("infra-short-retention"),
  },
  {
    job: "infra",
    name: "log archive that expires before 365 days or never",
    fixture: "ci/fixtures/bad/infra-log-archive-expiry",
    expect: /\[log-archive-lifecycle\]/,
    run: () => infraLint("infra-log-archive-expiry"),
  },
  {
    job: "infra",
    name: "wildcard action and administrator role outside break-glass",
    fixture: "ci/fixtures/bad/infra-wildcard-admin",
    expect: /\[wildcard-action\]/,
    run: () => infraLint("infra-wildcard-admin"),
  },
  {
    job: "workflow-lint",
    name: "production deploy without the production environment",
    fixture: "ci/fixtures/bad/workflow-no-environment",
    expect: /\[production-environment\]/,
    run: () => workflowLint("workflow-no-environment"),
  },
  {
    job: "workflow-lint",
    name: "production deploy that a pull request can trigger",
    fixture: "ci/fixtures/bad/workflow-pr-trigger",
    expect: /\[production-trigger\]/,
    run: () => workflowLint("workflow-pr-trigger"),
  },
  {
    job: "workflow-lint",
    name: "production deploy with stored AWS keys",
    fixture: "ci/fixtures/bad/workflow-static-keys",
    expect: /\[static-aws-keys\]/,
    run: () => workflowLint("workflow-static-keys"),
  },
  {
    job: "workflow-lint",
    name: "production deploy without the guard job",
    fixture: "ci/fixtures/bad/workflow-no-guard",
    expect: /\[production-guard\]/,
    run: () => workflowLint("workflow-no-guard"),
  },
  {
    job: "workflow-lint",
    name: "production guard that cannot see whether AWS is configured",
    fixture: "ci/fixtures/bad/workflow-guard-blind-to-aws",
    expect: /\[production-guard\]/,
    run: () => workflowLint("workflow-guard-blind-to-aws"),
  },
  {
    job: "workflow-lint",
    name: "production deploy job that does not itself refuse non-main refs",
    fixture: "ci/fixtures/bad/workflow-no-main-check",
    expect: /\[production-main-only\]/,
    run: () => workflowLint("workflow-no-main-check"),
  },
  {
    job: "workflow-lint",
    name: "job that assumes an AWS role but names no environment",
    fixture: "ci/fixtures/bad/workflow-oidc-no-environment",
    expect: /\[oidc-needs-environment\]/,
    run: () => workflowLint("workflow-oidc-no-environment"),
  },
  {
    job: "workflow-lint",
    name: "unpinned action and continue-on-error",
    fixture: "ci/fixtures/bad/workflow-unpinned",
    expect: /\[unpinned-action\]/,
    run: () => workflowLint("workflow-unpinned"),
  },
];

export function judge(r: RunResult, expected: RegExp): { ok: boolean; message: string } {
  if (r.status === null) return { ok: false, message: `check could not run: ${r.error ?? "no exit status"}` };
  if (r.status === 0) return { ok: false, message: "check passed on its bad fixture" };
  if (!expected.test(r.output)) return { ok: false, message: `check failed for the wrong reason (expected ${expected})` };
  return { ok: true, message: `failed as intended (exit ${r.status})` };
}

function main(): number {
  // SELFTEST_SKIP=secrets,e2e skips those jobs on a machine without the tool. Never set in CI.
  const skip = (process.env.SELFTEST_SKIP ?? "").split(",").filter(Boolean);
  let bad = 0;
  let skipped = 0;
  for (const c of cases) {
    if (skip.includes(c.job)) {
      skipped++;
      console.log(`SKIPPED  ${c.job}: ${c.name}`);
      continue;
    }
    const r = c.run();
    const v = judge(r, c.expect);
    console.log(`${v.ok ? "PASS    " : "FAIL    "} ${c.job}: ${c.name}: ${v.message}`);
    if (!v.ok) {
      bad++;
      console.log(r.output.split("\n").slice(-15).map((l) => `    | ${l}`).join("\n"));
    }
  }
  const ran = cases.length - skipped;
  console.log(`ci-selftest: ${ran - bad} of ${ran} checks failed on their bad fixtures${skipped ? `, ${skipped} skipped` : ""}`);
  return bad === 0 && ran > 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
