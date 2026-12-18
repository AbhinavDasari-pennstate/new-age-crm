# New Age

Admissions CRM for Indian colleges. Plans live in `plan/` (blueprint and roadmap). This file covers the repo and its CI.

## Layout

| Path | What |
|---|---|
| `apps/web` | Next.js (App Router), `output: standalone` |
| `apps/worker` | Node worker |
| `packages/core` | Domain logic, plus the synthetic seed generator (`@newage/core/seed`) |
| `packages/schemas` | zod schemas shared by web, worker and core |
| `supabase` | Supabase CLI project: `config.jsonc`, `migrations/`, `tests/database/` (pgTAP) |
| `ci` | CI tooling and `ci/fixtures/bad/` (inputs that every check must reject) |
| `infra` | AWS CDK module that stands up a college in ap-south-1, break-glass and CloudTrail baseline, deploy scripts, runbooks. See `infra/README.md` |

## Run it

Node 22 and pnpm 10.6.4 (from `packageManager`). Install with `pnpm install --frozen-lockfile`.

| Command | What |
|---|---|
| `pnpm typecheck` | `tsc --noEmit` in every package, through Turborepo |
| `pnpm lint` | ESLint over the repo, fixtures excluded |
| `pnpm test` | Vitest, then fails if zero tests passed |
| `pnpm build` | Next.js standalone build |
| `pnpm e2e` | Playwright smoke and axe at 390 px (low-end Android: CPU 4x, slow 4G) and 1440 px; needs `pnpm build` first |
| `pnpm budget:bundle` | Gzipped JS of applicant routes, at most 170 KB (1 KB = 1,000 bytes); needs `pnpm build` first |
| `pnpm lint:migrations` | Migration lint over `supabase/migrations` |
| `pnpm infra:synth` | Plans two invented colleges into `infra/cdk.out` (offline, no AWS credentials) |
| `pnpm lint:infra` | Policy lint over `infra/cdk.out`; run `pnpm infra:synth` first |
| `pnpm lint:workflows` | Checks the GitHub workflows, including the production deploy's gates |
| `pnpm selftest` | Runs each check against `ci/fixtures/bad`; passes only if every check fails on its fixture |

pgTAP needs Docker: `pnpm exec supabase start`, then `pnpm exec supabase test db`. Save the output to a file and run `pnpm assert:tap <file>`, which fails on zero tests.

If the bundled Chromium is not installed, run Playwright with `PW_CHANNEL=chrome` to use installed Chrome. To skip a job in `pnpm selftest` on a machine without its tool, set `SELFTEST_SKIP=secrets` (names are CI job ids). CI never sets it.

## CI

`.github/workflows/ci.yml` runs one job per check on every pull request and on `main`. Deploys are separate workflows (`deploy-production.yml`, `deploy-staging.yml`, `deploy-preview.yml`, `preview-reset.yml`) and the AWS checks are `live-checks.yml`; see `infra/README.md`. Checks that need an AWS account are skipped, not passed, until one exists, and `infra/README.md` lists them. Require `ci-pass` in branch protection: it fails when any job fails, is cancelled or is skipped.

| Job | Check | Proven to fail on |
|---|---|---|
| `typecheck` | `tsc --noEmit` | `type-error` |
| `lint` | ESLint | `lint-error` |
| `unit` | Vitest, zero-test guard | `zero-tests-vitest.json` |
| `pgtap` | pgTAP on a fresh database with all migrations, zero-test guard, catalog guards in `supabase/tests/database/guards.test.sql` | `zero-tests-tap.txt` |
| `secrets` | gitleaks over full history, config `.gitleaks.toml` | `fake-secret` |
| `audit` | `pnpm audit --audit-level=high` | `vulnerable-dep` |
| `migration-lint` | `ci/src/lint-migrations.ts` | `view-without-security-invoker`, `matview-in-api`, `grant-on-leads`, `drop-column-without-two-step` |
| `bundle-budget` | `ci/src/bundle-budget.ts` | `bundle-over-budget` |
| `e2e` | Playwright smoke and axe | `axe-violation` |
| `infra` | `pnpm infra:synth` plans two invented colleges with no AWS credentials, then `ci/src/lint-infra.ts` checks the templates | `infra-iam-user`, `infra-public-bucket`, `infra-short-retention`, `infra-wildcard-admin` |
| `workflow-lint` | `ci/src/lint-workflows.ts`: the production deploy's gates, pinned actions, no stored AWS keys | `workflow-no-environment`, `workflow-pr-trigger`, `workflow-static-keys`, `workflow-no-guard`, `workflow-guard-blind-to-aws`, `workflow-no-main-check`, `workflow-unpinned` |
| `ci-selftest` | `ci/src/selftest.ts` | not applicable |

`ci-selftest` fails if a check passes on its fixture, or fails for a different reason than the one expected. A unit test fails if a job in `ci.yml` has no selftest case, or a fixture is unused.

To add a check: add the job, a bad fixture in `ci/fixtures/bad/`, and a case in `ci/src/selftest.ts`.

## Conventions the checks enforce

- **Views** are created `with (security_invoker = true)`.
- **Materialised views** never go in `public`, `api` or `graphql_public`; use a private schema.
- **P2 and P3 tables** (`leads`, `lead_contact`, `lead_sensitive`, `applicants`, `applicant_sensitive`, `guardians`, `academic_records`, `documents`, `interactions`, `payments`): migrations never grant on them or disable RLS for them.
- **Dropping a column** takes two migrations. First one runs `comment on column t.c is 'deprecated: ...'`. The dropping migration starts with `-- two-step: <that earlier file name>`.
- **Applicant routes**: `pnpm budget:bundle` checks `/` today. Add each new applicant route to that script in `package.json`. It reads the prerendered HTML, so an applicant route must be static or the check must be extended.

## Test data

`generateLeads(count, seed)` in `packages/core/src/seed.ts` makes synthetic leads. Phones are in the reserved test range: national number `0000` plus six digits. Indian mobile numbers start with 6 to 9, so none of these can reach a real person. This range is a project convention; India has no official fictional range. Phones are national form because with `+91` the digits form a 12-digit run that an Aadhaar detector would flag.
