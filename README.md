# New Age

Admissions CRM for Indian colleges. Plans live in `plan/` (blueprint and roadmap). This file covers the repo and its CI.

## Layout

| Path | What |
|---|---|
| `apps/web` | Next.js (App Router), `output: standalone` |
| `apps/worker` | Node worker |
| `packages/core` | Domain logic, the synthetic seed generator (`@newage/core/seed`), and the RBAC model, generators and oracle (`packages/core/src/rbac`) |
| `packages/schemas` | zod schemas shared by web, worker and core |
| `rbac.yaml` | The single source of roles, permissions, table access rules and nav (see RBAC below) |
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
| `pnpm e2e` | Playwright at 390 px (low-end Android: CPU 4x, slow 4G) and 1440 px: smoke and axe, the design gallery, and the sign-in flows against a local fake of Supabase Auth, PostgREST, Turnstile and the SMS gateway (`apps/web/e2e/support/fake-backend.ts`); needs `pnpm build` first. `E2E_APP_PORT` and `E2E_FAKE_PORT` move it off ports 3100 and 3199, but the gallery spec still expects 3100. `pnpm e2e --project=mobile-390` (or `desktop-1440`) runs one project; CI runs the two in parallel |
| `pnpm budget:bundle` | Gzipped JS of applicant routes, at most 170 KB (1 KB = 1,000 bytes); needs `pnpm build` first |
| `pnpm lint:migrations` | Migration lint over `supabase/migrations` |
| `pnpm infra:synth` | Plans two invented colleges into `infra/cdk.out` (offline, no AWS credentials) |
| `pnpm lint:infra` | Policy lint over `infra/cdk.out`; run `pnpm infra:synth` first |
| `pnpm lint:workflows` | Checks the GitHub workflows, including the production deploy's gates |
| `pnpm selftest` | Runs each check against `ci/fixtures/bad`; passes only if every check fails on its fixture |
| `pnpm rbac:generate` | Regenerates the SQL seed, the pgTAP matrix and the nav config from `rbac.yaml` |
| `pnpm rbac:check` | Fails if any of those is stale or missing (the `rbac-drift` job) |
| `pnpm test:int` | The PostgREST probe and the OTP limit tests (`apps/worker/test/otp-rate-limit.int.test.ts`); needs a running local stack and `PROBE_API_URL`, `PROBE_ANON_KEY`, `PROBE_JWT_SECRET` (the `postgrest-probe` job sets them) |
| `pnpm test:int:load` | The assignment job under load: 1,000 enquiries created in parallel, then one job cycle (`apps/worker/test/assignment.int.test.ts`); same stack and variables, run after `test:int` because it adds leads |
| `pnpm test:int:messaging` | The three messaging integration tests (`webhook-idempotency`, `unknown-sender`, `withdrawal-stops`), one file at a time; same stack and variables, run after `test:int:load` because they claim queued work for the whole database and withdraw a consent
| `pnpm test:int:ack` | The webhook acknowledgement at 50 requests a second for ten seconds (`apps/worker/test/webhook-ack.load.ts`); logs its timings; run last because it stores a few hundred raw events |

pgTAP needs Docker: `pnpm exec supabase start`, then `pnpm exec supabase test db`. Save the output to a file and run `pnpm assert:tap <file>`, which fails on zero tests.

If the bundled Chromium is not installed, run Playwright with `PW_CHANNEL=chrome` to use installed Chrome. To skip a job in `pnpm selftest` on a machine without its tool, set `SELFTEST_SKIP=secrets` (names are CI job ids). CI never sets it.

## Installable app

The root service worker (`apps/web/public/sw.js`) imports the reminder handlers and precaches only the bilingual `/offline` page. It keeps successful, unredirected same-origin GETs for query-free `/_next/static/*`, WOFF and WOFF2 files in `/fonts/`, and the three manifest PNGs. It also keeps public navigations to `/programmes` and `/programmes/[slug]` with no query or just `?lang=en` or `?lang=hi`. It tries the network first.

Everything else stays out of Cache Storage, including APIs, signed-in pages, forms, RSC requests and document downloads. Both roles post to `/sign-out`. The worker deletes every cache except `static-precache` and every IndexedDB database on that post and on sign-in requests. Without a successful worker cleanup, sign-out also asks the browser to clear all site storage. The install preference in local storage records only the first visit, a return visit or dismissal.

After `pnpm build`, run `pnpm e2e cache-after-logout.spec.ts pwa.spec.ts` and `pnpm budget:bundle`. Run the Hindi check with `pnpm exec vitest run apps/web/lib/i18n-missing-keys.test.ts`. Record the two phone checks in [the device checklist](infra/runbooks/device-checklist.md).

## CI

`.github/workflows/ci.yml` runs one job per check on every pull request and on `main`. Deploys are separate workflows (`deploy-production.yml`, `deploy-staging.yml`, `deploy-preview.yml`, `preview-reset.yml`) and the AWS checks are `live-checks.yml`; see `infra/README.md`. Checks that need an AWS account are skipped, not passed, until one exists, and `infra/README.md` lists them. Require `ci-pass` in branch protection: it fails when any job fails, is cancelled or is skipped.

| Job | Check | Proven to fail on |
|---|---|---|
| `typecheck` | `tsc --noEmit` | `type-error` |
| `lint` | ESLint | `lint-error` |
| `unit` | Vitest, zero-test guard | `zero-tests-vitest.json` |
| `pgtap` | pgTAP on a fresh database with all migrations, zero-test guard, catalog guards in `supabase/tests/database/` | `zero-tests-tap.txt` |
| `secrets` | gitleaks over full history, config `.gitleaks.toml` | `fake-secret` |
| `audit` | `pnpm audit --audit-level=high` | `vulnerable-dep` |
| `migration-lint` | `ci/src/lint-migrations.ts` | `view-without-security-invoker`, `matview-in-api`, `grant-on-leads`, `drop-column-without-two-step` |
| `rbac-drift` | `pnpm rbac:check`: generated seed, matrix and nav equal what `rbac.yaml` generates | `rbac-drift` (a permission added to a copy of `rbac.yaml`, nothing regenerated) |
| `postgrest-probe` | Every principal calls the local PostgREST with its own JWT; the run must match the matrix and run at least one test | `postgrest-probe` (a recorded run where a counsellor sees the other team's lead) |
| `dump-scan` | The product's own encryption loads invented leads into a real database, the whole database is dumped, and `ci/scan-dump.sh` fails if any seeded phone or email is in the dump as text or as hex (and if it looked for none, or the dump has no `lead_contact` rows) | `plaintext-dump` |
| `bundle-budget` | `ci/src/bundle-budget.ts` | `bundle-over-budget` |
| `e2e` | Playwright smoke and axe, two parallel halves per project (`mobile-390`, `desktop-1440`) | `axe-violation` |
| `infra` | `pnpm infra:synth` plans two invented colleges with no AWS credentials, then `ci/src/lint-infra.ts` checks the templates | `infra-iam-user`, `infra-public-bucket`, `infra-short-retention`, `infra-wildcard-admin` |
| `workflow-lint` | `ci/src/lint-workflows.ts`: the production deploy's gates, pinned actions, no stored AWS keys | `workflow-no-environment`, `workflow-pr-trigger`, `workflow-static-keys`, `workflow-no-guard`, `workflow-guard-blind-to-aws`, `workflow-no-main-check`, `workflow-unpinned` |
| `ci-selftest` | `ci/src/selftest.ts` | not applicable |

`ci-selftest` fails if a check passes on its fixture, or fails for a different reason than the one expected. A unit test fails if a job in `ci.yml` has no selftest case, or a fixture is unused.

To add a check: add the job, a bad fixture in `ci/fixtures/bad/`, and a case in `ci/src/selftest.ts`.

## Conventions the checks enforce

- **Views** are created `with (security_invoker = true)`.
- **Materialised views** never go in `public`, `api` or `graphql_public`; use a private schema.
- **P2 and P3 tables** (`leads`, `lead_contact`, `lead_sensitive`, `applicants`, `applicant_sensitive`, `guardians`, `academic_records`, `documents`, `interactions`, `payments`, `applications`, `application_status_history`, `offers`, `refunds`, `merit_list_entries`, `waitlist_entries`, `seat_allocations`): migrations never grant on them or disable RLS for them.
- **Dropping a column** takes two migrations. First one runs `comment on column t.c is 'deprecated: ...'`. The dropping migration starts with `-- two-step: <that earlier file name>`.
- **Applicant routes**: `pnpm budget:bundle` checks the static design routes. Every real applicant page reads the database or the query string, so it is dynamic and has no prerendered HTML; those (`/sign-in`, `/`, `/programmes`, `/programmes/<slug>`, `/enquire`, `/privacy`) are measured in a browser by `apps/web/e2e/applicant-bundle.spec.ts`. Add each new applicant page to that spec.

## RBAC and row-level security

`rbac.yaml` is the one place that says who may do what: the nine R1 roles and the R2 roles SCR, MOF and ACC, the permission codes with the scope each role holds (blueprint 4.3), what each table lets a caller do, and the nav each role sees. Nothing else is edited by hand to change access, except the RLS policies (`supabase/migrations/20261218100600_rls_policies.sql` and the later `_policies.sql` files), which the generated matrix checks. An applicant's sensitive record is read only through `api.get_applicant_sensitive`, which returns the category alone (religion and minority status get a reader with the reveal) and writes one audit row per record; no other function reads an R2 table that holds it, and `p3_read_audit.test.sql` fails when one is added.

**Change a permission:** edit `rbac.yaml`, run `pnpm rbac:generate`, commit the three generated files with it. `rbac-drift` fails the pull request if you forget.

| Generated | From | Used by |
|---|---|---|
| `supabase/migrations/..._rbac_seed.sql` | roles, permissions and their scopes | the database: `app.can()` reads these rows |
| `supabase/tests/database/rls_matrix_r3.test.sql` | every principal x every table x select, insert, update, delete, plus every principal through `api.whoami` and `api.list_leads` | `pgtap`; it prints the assertion count with `plan()` |
| `packages/core/src/rbac/nav.generated.ts` | the nav per role | the web app, later |

The seed migration is rewritten in place until a deploy has applied it. After that, run `pnpm rbac:generate --new-migration` (a second `_rbac_sync.sql` is written, and the check follows the newest one) so a migration that already ran is never edited.

**How the data is kept safe:**
- The R1 tables live in schema `app`, owned by the no-login role `app_owner`, with RLS enabled and forced. `anon`, `authenticated` and `service_role` hold no privilege on them and cannot use the schema.
- PostgREST exposes only schema `api` (`supabase/config.jsonc`). It holds functions, never tables or views. Each function is `security definer`, owned by `app_owner`, so its queries run under the policies with the caller's JWT claims.
- Who the caller is comes from the database, never from a claim: `app.uid()` reads the token subject, the tenant is the one row in `app.settings`, and roles come from `app.memberships`. A revoked or expired membership, a suspended person or a changed role takes effect on the next query (`role_change.test.sql`).
- Staff need `aal2` for every lead change and for `lead_contact` and `lead_sensitive`; the masked lead list is readable at `aal1` (`mfa_gate.test.sql`).
- A grant that carries a qualifier in blueprint 4.3 (a `*`, a section mark and so on) is stored as `limited` and does not open rows by itself. A later milestone adds the limited view that honours it.
- `app.is_adult(declared, verified, on)`: verified date of birth beats declared; with neither it is false; a person is an adult on their 18th birthday (`is_adult.test.sql`).

**Reading a failed matrix assertion:** the name is `<principal>: <operation> <table>`, for example `CNS_A aal2: select leads`. `have` is what the database did, `want` is what `rbac.yaml` says. Principals and the test world are in `packages/core/src/rbac/fixture.ts` and `oracle.ts`.

**Demo, once `supabase start` is running:** sign in as a counsellor (`rpc/list_leads` returns only their own leads) and as the team leader (returns the whole team); the counsellor never sees the other team's lead. `apps/worker/test/postgrest-probe.int.test.ts` does exactly this for every role.

## Audit log, field encryption and reveal

**What is recorded.** `app.audit_log` holds one row for every write to the 17 R1 tables (row triggers), and for every reveal, refused access, privileged read and shipment. A row names the actor, the table, the row id and the column names that changed, never the values. Its `ip` is the `X-Forwarded-For` chain as received, cut at 200 characters: proxies append to the right, so only the entries our own platform added (the right-most) can be believed, and anything to their left was written by the caller. The layer that reports a 401 or 403 passes on only the one entry its own proxy added (`trustedHops`, default 1). It is insert-only for every role, the migration role included (the triggers also fire under `session_replication_role = replica`), and each row carries the SHA-256 of its content and of the row before it, assigned under one lock so concurrent writers still form one chain.

| `action` | Written when |
|---|---|
| `insert`, `update`, `delete` | any write to an R1 table, by a person, the anonymous role or a job (`system:<job>`) |
| `reveal` | `api.reveal` returned ciphertext; the reason is on the row |
| `access_denied` | a refused reveal (`not_permitted`, `mfa_required`, `no_access`, `reason_required`, `rate_limited`), a refused single-record read or export, or a 401 or 403 the layer in front of PostgREST answered (`api.log_access_denied`) |
| `privileged_read` | a P3 single-record read (`api.get_lead_sensitive`), an export (`api.export_leads_masked`), or a service or break-glass read (`api.record_privileged_read`, service key only) |
| `alert` | `reveal_limit` (a user hit 30 reveals in 24 hours), `access_denied_flood` (more than 20 a minute anonymous, 60 a person), `chain_broken` (the shipper found the chain does not verify) |
| `audit_shipped` | one object reached the bucket (`api.audit_ship_commit`) |

Alerts are rows in the log; nothing notifies anyone yet. Read the log with `api.list_audit` (needs `audit.view` and `aal2`). Check the chain with `select * from app.verify_audit_chain();` (it takes an anchor, the id and hash of a row shipped earlier, and then also catches a deleted tail), or in TypeScript with `verifyChain` from `@newage/core/audit`, which reproduces the database's hashes exactly (`packages/core/src/audit/fixtures/sql-batch.json` is a real batch from the database).

**Contact data at rest.** Phone, email and alternate phone are encrypted in the app before they reach the database (`@newage/core/crypto`): AES-256-GCM with a fresh data key per batch, the data key wrapped by the college's KMS key (`alias/newage-<college>-<env>`, encryption context `college` and `purpose`), and the field name, lead id and college bound in as associated data, so a ciphertext copied to another lead or field does not open. The database stores `lead_contact.*_enc` (bytea) and, on `leads`, a blind index (`phone_bidx`, `email_bidx`: HMAC-SHA256 of the normalised value under a per-college key, so `+91 98100 12345`, `098100 12345` and `9810012345` index the same) and a masked copy (`98xxxxxx45`). `protectContact` produces all of it; `createKeyProvider` refuses the local test provider in staging and production.

**Reveal.** `api.reveal(field, lead_id, reason)` returns ciphertext only, never plaintext. It refuses without `pii.reveal_with_reason`, without a second factor, without access to that lead, or with a reason under 8 characters; the 31st reveal in 24 hours is refused with an alert. Every outcome writes a row. The app decrypts with `revealContact`, so the plaintext exists only in the web or worker process that asked.

**Daily shipping.** `shipAudit` (`@newage/core/audit`) takes the newest object in the Object Lock bucket as the tip, asks `api.audit_ship_batch` for rows after it (the database verifies the whole chain against that tip first, so deleting `audit_shipped` rows cannot hide a rewrite), verifies the batch again in TypeScript, uploads one JSONL object with a 365 day retention lock, and records it with `api.audit_ship_commit`. A broken chain ships nothing and writes a `chain_broken` alert. Each shipment writes its own `audit_shipped` row, so the next object starts with the previous shipment's row. `postgrestAuditSource` is the database side (service key), `s3ObjectLockStore` the bucket side. Nothing schedules the job yet.

**Provisioning (needs AWS).** Per college and environment, `infra` creates the KMS key and the audit bucket (governance mode in staging, compliance in production). Create the blind index key once and keep the wrapped value as the secret `BLIND_INDEX_KEY_WRAPPED`:

```
aws kms generate-data-key --key-id alias/newage-<college>-<env> --key-spec AES_256 --encryption-context college=<college>,purpose=blind-index
```

Keep `CiphertextBlob` (base64) as the secret and discard `Plaintext`. Rotating this key means reindexing every lead.

**Demo (local database):** sign in as the director at `aal2`, call `api.reveal('phone', <lead>, 'parent asked for a callback')`, decrypt the returned bytea with `revealContact`, read the `reveal` row through `api.list_audit`, then on a copy of the database disable the triggers, edit that row and run `select * from app.verify_audit_chain();`: it returns `ok = false` and the edited row's id.

| Check | Proves |
|---|---|
| `supabase/tests/database/audit_chain.test.sql` | every write adds a row; no role can edit or delete one; editing a row fails verification |
| `reveal.test.sql`, `access_denied.test.sql`, `audit_ship.test.sql` | the reveal rules and the 30 a day limit with its alert; each refusal, P3 read and export writes its one row; the shipper's batch and commit, and a tampered chain |
| `packages/core/src/crypto/*.test.ts` | round trip, two encryptions differ, blind index equal across phone forms, binding to field and lead |
| `packages/core/src/audit/*.test.ts` | the hash and chain in TypeScript equal the database's; shipping against an in-memory Object Lock store (no overwrite, no delete while retained) |
| `ci/scan-dump.sh` (job `dump-scan`) | no seeded phone or email in a dump of the whole database |
| `apps/worker/test/api-403.int.test.ts` | through PostgREST in the `postgrest-probe` job: a 403, a 401, a refused reveal each write one `access_denied` row; a P3 read and an export one `privileged_read` row |
| `infra/test/live/audit-ship.int.test.ts` | by hand, needs AWS: the real bucket holds a locked object that cannot be deleted or overwritten |

**Needs a live AWS account and is not exercised by any test here:** the KMS adapter (`awsKmsApi`) and the S3 adapter (`s3ObjectLockStore`), both built on the SDK clients (`@aws-sdk/client-kms` and `@aws-sdk/client-s3`) and tested only with a fake `send`, the document store and its 60 second links (tested with a fake `send`, a local server and made-up credentials), the live Object Lock test, and the worker's daily shipment against a real bucket.

## Sign-in (R1-M5)

Staff sign in with the college's Google or Microsoft account, then a TOTP code. Applicants and parents sign in with a one-time code by SMS or email. Everything the browser can reach goes through `apps/web`; every outside service sits behind an interface in `packages/core/src/auth` (`ports.ts`) with a real adapter for production and a fake for tests (`packages/core/src/auth/fakes.ts`, exported as `@newage/core/auth-fakes`, never imported by the app: `apps/web/lib/no-fakes.test.ts` checks that).

| Piece | Where |
|---|---|
| OTP limits and lockout (real, in Postgres) | `app.otp_limits()` in `supabase/migrations/20261218300400_otp_gate.sql`; the app calls `api.svc_otp_*` with the service key. A test pins the TypeScript copy of the numbers to the SQL |
| Staff SSO claim (`api.claim_staff_access`) | `20261218300300_users_roles_api.sql`: Google or Microsoft sign-in only, a provider-verified email read from `auth.identities` (what the provider told Supabase Auth), never from the token's editable `user_metadata`; college domain; an approved and unexpired invitation |
| Users and Roles api, no self-grant, DIR needs a second approver | `20261218300200_auth_foundation.sql`, `20261218300300_users_roles_api.sql` |
| Session guard (30 min idle; applicant 7 days, staff 12 hours absolute) | `apps/web/proxy.ts`, rules in `packages/core/src/auth/session.ts` |
| Send SMS hook (DLT template id required, signed by Supabase Auth, one ticket per request) | `apps/web/app/api/v1/hooks/send-sms/route.ts`, `packages/core/src/auth/send-sms-hook.ts`, `sms-adapter.ts` |

**Settings the app reads (all required unless marked).** A missing one is reported by name and sign-in answers 503; no value has a default. `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET` (32 characters or more), `OTP_HASH_SECRET` (32 or more), `APP_URL` (the public address, `https://` in production), `TURNSTILE_SECRET`, `TURNSTILE_SITE_KEY`, `SEND_SMS_HOOK_SECRET` (the `v1,whsec_...` value Supabase shows), `DLT_SENDER_ID`, `DLT_TEMPLATE_ID`, `DLT_TEMPLATE_TEXT` (the registered text with exactly one `{#var#}`), `SMS_GATEWAY_URL`, `SMS_GATEWAY_KEY`. Optional: `LOG_DRAIN_TOKEN` (32 characters or more; the Supabase log drain collector answers 503 without it), `GLITCHTIP_DSN` and `GLITCHTIP_PUBLIC_DSN` (the college's error tracker; none means errors are logged as class and code and sent nowhere), `ANALYTICS_PROVIDER` (`none`, which is what the pilot deploys, or `umami`; `posthog` is still accepted by the code), `ANALYTICS_URL` and `ANALYTICS_KEY` (the college's own analytics server, https, never a vendor cloud), `RELEASE` (`sha-<hex>` or a version, tagged on every log line and error), `NEWAGE_ENV`, `COLLEGE_ID`, `TRACE_SAMPLE_RATIO` (0 to 1, default 1) and `TRACES=off`, `TRUSTED_PROXY_HOPS` (default 1, see below), `COLLEGE_NAME` and `COLLEGE_SEAL` (the header of the sign-in pages), `TURNSTILE_VERIFY_URL` and `TURNSTILE_SCRIPT_URL` (only for tests); `VAPID_PUBLIC_KEY` and `IMPORT_STORE_DIR` (staff reminders and imports, see "Imports, My Day and Next best action (R1-M9)").

**Hosted Supabase settings to make (Dashboard, Authentication).**
- Providers: turn on Google and Azure (Microsoft Entra), and add `APP_URL` + `/auth/callback` to the allowed redirect URLs. For Microsoft, register the Entra app as **single tenant** (the college's own directory, never "any organisational directory" or personal accounts), grant admin consent in that tenant, and give Supabase the tenant-specific Azure URL `https://login.microsoftonline.com/<tenant-id>/v2.0`, never `common` or `organizations`. The email domain check alone does not stop another directory from issuing a token with a college address. Supabase Auth counts an Entra email as verified whenever the optional `xms_edov` claim is absent, so the single-tenant registration and tenant URL above are the real control, not that flag. On the first live sign-in, still check that the account's row in `auth.identities` has `identity_data.email_verified` set to true; if it is false, the sign-in is refused with "has not confirmed this email address". Not tested against a real Entra tenant yet.
- Phone: turn on the phone provider, choose "Send SMS" hook as the sender, set the hook URL to `APP_URL` + `/api/v1/hooks/send-sms` and copy its secret into `SEND_SMS_HOOK_SECRET`. A request that reaches Supabase Auth without passing the app has no ticket in the gate, and the hook sends nothing for it. Keep "Confirm phone", "Confirm email" and "Secure email change" on: the hook sends to the number being confirmed (`sms.phone`), spends the ticket for that number, and refuses a request whose account number differs, so a phone change needs the new number's own ticket.
- Captcha: leave Supabase's own captcha off. The app verifies Turnstile itself, before it asks the limits or Supabase Auth for anything.
- Sessions: set the time-box to 168 hours and leave Supabase's inactivity timeout **off**, and keep the JWT expiry at 3600 seconds. The app's own cookie enforces 30 minutes idle (and the staff 12 hour limit), and it renews the Supabase tokens only in the last 120 seconds of their life; an inactivity timeout of 30 minutes at Supabase would end every session about an hour in, because no renewal happens in between. If you must set one, set it above the JWT expiry with margin (for example 2 hours).
- Sign-ups: keep "Allow new users to sign up" on only for the phone and email OTP; staff accounts are claimed through an invitation and are refused otherwise.
- Rate limits: leave Supabase's own email and SMS rate limits at their defaults or lower. They are the only limit on a script that talks to Supabase Auth directly (see residuals).
- MFA: TOTP on, enrolment and verification on.

**Per college.** Set the college's email domains in `app.settings.staff_email_domains` (empty means nobody can be invited: it fails closed). The OTP limits are the one function `app.otp_limits()`; change them in a new migration, and update `otpLimits` in `packages/core/src/auth/otp-policy.ts` so the pinning test passes.

**Daily job.** Call `api.svc_otp_purge()` once a day with the service key. It deletes request rows older than two days and expired lockouts; without it the tables only grow.

**Behind CloudFront and the load balancer.** The per-address limit counts the visitor's address from `X-Forwarded-For`. Each trusted proxy appends the address it saw, so anything the visitor wrote sits on the left and is ignored. `TRUSTED_PROXY_HOPS` is how many entries were added after the visitor's own (default 1: CloudFront records the visitor, the load balancer then records CloudFront). Use 0 if the load balancer is the only proxy. Check it with one real request before launch: a wrong value makes every visitor share one address, or lets a visitor choose theirs. Not verified against a real CloudFront and load balancer.

**Known limits.** (1) The limits guard the app's own form. Someone who calls Supabase Auth's `/otp` or `/verify` endpoints directly with the public key is limited only by Supabase Auth's own rate limits for email codes; for phone codes the hook sends nothing without a ticket. (2) An email address with plus-addressing (`a+1@x.in`) counts as a new identifier, so only the per-address limit stops it. (3) Applicant accounts get their `account_holders` row from the adult enquiry (R1-M6); a person who signs in without having enquired has no data and `whoami` says `none`. (4) The 12 hour staff session and the 30 minute idle limits are this milestone's defaults, not blueprint numbers.

## Enquiry and consent (R1-M6)

The public site (`/`, `/programmes`, `/programmes/<slug>`, `/privacy`, `/accessibility`) and the adult enquiry (`/enquire`). Step 0 pages send no personal data, set no cookie and load nothing from another site; the age gate and the eligibility checker run in the browser, so a date of birth or a mark never leaves the phone unless an adult submits the enquiry form.

| Piece | Where |
|---|---|
| Consent ledger and notices (append-only), `enquiry_ref` on every profile | `supabase/migrations/20261219100100_consents.sql`; tests `consents_append_only.test.sql`, `enquiry_ref.test.sql` |
| Public catalogue (anon reads) and the Setup writes | `20261219100200_public_catalogue.sql`; page `apps/web/app/staff/setup` |
| One account holder, one profile with `dob_declared`, consent rows for ticked purposes only | `api.svc_adult_enquiry` in `20261219100300_adult_enquiry.sql` (service key only); `my_enquiry`, `withdraw_consent` for the signed-in applicant |
| Age rule, eligibility, notices, enquiry service, adapters | `packages/core/src/enquiry` (the browser imports only `@newage/core/enquiry-client`) |
| Pages, routes, sealed draft cookie | `apps/web/app/enquire`, `apps/web/app/api/v1/enquiry/*`, `apps/web/lib/enquiry-draft.ts` |
| Embeddable widget | `apps/web/public/widget.js` |

**Settings added.** `APP_ENV` (`dev`, `test`, `staging` or `production`; no default, so a server that forgot to say which it is never falls back to the one that allows a local key), `DPO_NAME` with `DPO_EMAIL` or `DPO_PHONE` (the footer and the privacy page name this person; the enquiry answers 503 without them), `COLLEGE_SLUG` and `BLIND_INDEX_KEY_WRAPPED` (both required in staging and production; see "Provisioning"). Optional: `COLLEGE_NAME_HI` (the college's name on Hindi pages and in the Hindi notice), `ADMISSIONS_PHONE` and `ADMISSIONS_EMAIL` (the admissions office a parent is sent to from the under-18 share link, either one is enough; with neither the page says to ask the office and shows no number), `PROSPECTUS_DIR` (folder of PDFs; a file is served only when a listed programme names it).

**Install the privacy notice once per college, and again for each new version.** The enquiry refuses to run until a current notice exists in both languages. Run `COLLEGE_NAME="<college>" COLLEGE_NAME_HI="<college in Hindi>" pnpm notices:sql` (the Hindi name falls back to the English one), review the printed SQL (the wording needs the college's lawyer, and the AI-use line in blueprint item 9 is still open), and run it as the college's operator through `api.svc_publish_consent_notice`. It publishes English and Hindi together under one new version. Notices are never edited; a consent row points at the exact version the person saw, and a form built from an older version is refused with "the notice changed" so nobody consents to words they did not see.

**Seed the sub-processor register once per college.** Run `select api.svc_seed_sub_processors();` as the college's operator (service role) after the college row exists. It adds the nine providers of blueprint 1.4 to `app.sub_processors` (five residency exceptions, four in India) and returns how many it added; running it again adds nothing and never overwrites a row the college edited. The agreement date of each provider stays empty until the college records one. Staff with `setup.manage` change the register after that.

**What the person can and cannot do.** The counselling box is not ticked for them and is needed to send the form; the three marketing boxes are optional and also start unticked. A consent is withdrawn from the account page, and withdrawal is a new row, never an edit. A contact that already has an account reaches the same generic screen as a new one up to the code, and after the code a screen that names nobody (audit H4).

**The widget.** A college adds `<script src="https://<this app>/widget.js" data-programme="<slug>" data-lang="hi" async></script>` (all attributes optional, plus `data-label`) and a link appears. It opens the enquiry in a new tab. It makes no request of its own and sets no cookie.

**Under 18.** The page builds a share link in the browser (`/parent/start?r=<random id>&p=<programme>`), holds no date and keeps nothing. The parent page is a closed page until a lawyer sign-off is recorded (R1-M7, below).

**What needs live services and is not verified here.** AWS KMS and S3 (staging and production use them, but nothing has run against AWS; dev and test use a local key), live Turnstile, a DLT SMS gateway, WhatsApp, DigiLocker (not verified, see the R1-M7 section), and the real Supabase image for pgTAP.

## Parent-led start and turning 18 (R1-M7)

A child under 18 cannot make an enquiry alone. The link the child forwards (`/parent/start?r=<random id>&p=<programme>`) leads a parent through six steps, and **nothing about the child exists before the last one**: the code proves the parent's contact, a declaration (or DigiLocker) shows they are an adult, the notice is read and the boxes chosen (kept in a sealed cookie, nothing written), and only the final POST writes the profile, the owner link and the consent rows together, in one function. Looking at a step by address skips nothing: each page sends a person back to the first step that is not done.

| Piece | Where |
|---|---|
| The path gate (closed unless a lawyer sign-off reference is recorded), the parent start functions, ownership rules, the completion KPI | `supabase/migrations/20261219400100_parent_path.sql`, `20261219400200_parent_start.sql`; tests `parent_path_closed`, `parent_start`, `profile_ownership` |
| Turning 18: the daily scan, notices, the claim, DigiLocker or staff recovery, superseded consents, the frozen profile | `20261219400300_turning18.sql`; tests `turning18`, `identity_recovery`, `frozen_profile` |
| The service, the DigiLocker port and its local fake | `packages/core/src/parent` (`digilocker.ts`, `parent.ts`, `turning18.ts`, `fakes.ts`) |
| Pages and routes | `apps/web/app/parent/*`, `apps/web/app/claim/*`, `apps/web/app/account` (the parent view), `apps/web/app/staff/claims`, `apps/web/app/staff/setup/parent-path` |
| The daily job | `pnpm --filter @newage/worker turning18 [YYYY-MM-DD]`; reads `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` and names whichever is missing; it reports counts only, as the log events `turning18.opened`, `.reminders`, `.erased` and `.queued` through the worker logger (R1-M2), and exits 1 with `turning18.failed` on an error |
| Flow tests through PostgREST | `pnpm test:flows` (`apps/worker/test/turning18.int.test.ts`, `frozen_profile.int.test.ts`); CI job `postgrest-flows` |

**The parent path ships closed in every environment.** An administrator opens it in Setup, under *Parent-led enquiries* (`/staff/setup/parent-path`), by recording the reference of the college's lawyer sign-off for taking a parent's consent for a child. With no reference the link is a page that gives the admissions office (`ADMISSIONS_PHONE`, `ADMISSIONS_EMAIL`) and every function refuses: no one can create a profile with a parent relation. Clearing the reference closes it again. The change is audited (the columns that changed and who, never the reference). The sign-off itself does not exist yet: the lawyer items in the roadmap are open, so **no environment should have a reference recorded until the college has one.**

**Proving a parent is an adult.** Until a DigiLocker partner approval exists, the parent writes their name and date of birth; the app checks they are 18 or over and stores neither (only that the check was made, and by which method). DigiLocker is off unless the sign-off is recorded together with a DigiLocker approval reference in Setup AND `DIGILOCKER_BASE_URL` and `DIGILOCKER_CLIENT_ID` are set. **DigiLocker is NOT VERIFIED:** no partner approval exists, no real call has ever been made, and the adapter speaks this app's own small contract (`/authorize` and `/exchange`, see `packages/core/src/parent/digilocker.ts`). When the college gets the real API, replace `HttpDigiLocker` and keep the port.

**Turning 18.** The daily job opens a case for each profile whose date of birth, declared by a parent, has reached 18, queues notices for the parent and the student, and erases frozen profiles after 15 days. Delivery of the notices is the messaging milestone's (R1-M10): until then they stay queued, and the job marks one sent only after a notifier took it. The student claims the profile at `/claim` with the reference, the date of birth on it and their own contact; a code alone **moves nothing**. Ownership moves only with a DigiLocker match (one transaction: the link moves, the parent's link becomes a name-and-reference view, the old consents are marked superseded) or when a counsellor records how and which document was checked (never a number) and a different team lead approves. The parent is told. The student then chooses their own consents; nothing is ticked for them. Marketing to a profile in the window is paused.

**A verified date of birth that shows under 18 with no parent** freezes the profile: it leaves queues, campaigns and agent tools, and is erased after 15 days unless a parent starts it. The recording function is `api.svc_record_verified_dob` (service key); no screen or import calls it yet, so a later milestone must (the document check at the front desk, an admission form).

**What needs outside things and is not verified here.** The lawyer sign-off (open roadmap items 10 and 11), DigiLocker (no partner approval), notice delivery by SMS, email and WhatsApp (R1-M10), the real Supabase image for pgTAP, and real PostgREST for the flow tests (`pnpm test:flows` was not run here; the first CI run of `postgrest-flows` is its first execution, so read that job before trusting those two files).

## Leads, assignment, duplicates and follow-ups (R1-M8)

Staff pages under `/staff`: Leads (`/staff/leads`), Add lead (`/new`, date of birth first), the lead record (`/staff/leads/<id>`), Follow-ups, Duplicates and Stages and rules (`/staff/setup/stages`). They read through `api.*` functions and write through form routes (`/staff/*/action`), each of which checks the session kind and the college SSO provider, the same origin and the settings it needs before it calls the database.

| Piece | Where |
|---|---|
| Tables (stages, assignment rules, interactions, tasks, saved views, duplicate pairs) and their policies | `20261219200100_lead_work_tables.sql`, `20261219200200_lead_work_policies.sql` |
| Reads: list, counts, record, timeline, follow-ups | `20261219200300_lead_work_reads.sql` |
| Writes, assignment job, duplicates and merge, everyday contact read | `20261219200400_lead_work_writes.sql` |
| Per-statement grants for the read policies on leads and follow-ups, the overdue badge | `20261219200500_lead_read_speed.sql` |
| Contact data in and out (always through `protectContact`, `revealContact`) | `packages/core/src/leads`, `apps/web/lib/leads-crypto.ts`; Reveal is `apps/web/app/staff/leads/[id]/reveal.ts` |
| Assignment | round robin by team and programme: `api.svc_run_assignment(limit, lead_ids)`, service key only, run every minute by the worker, a hundred leads at a time |

**Settings (contact encryption).** Add lead, the contact edit and Reveal need `APP_ENV` (`dev`, `test`, `staging` or `production`), `COLLEGE_SLUG`, `BLIND_INDEX_KEY_WRAPPED`. In dev and test the local key root is derived from `SESSION_SECRET` (the same root the public adult enquiry uses), so there is no separate key to set. A missing one is reported by name and the action answers 503. Staging and production take their keys from KMS (`AWS_REGION` must be `ap-south-1`), which has not yet run against AWS.

**Tests.** pgTAP: `leads_scope`, `lead_actions`, `read_contact`, `dedupe`, `assignment`, `lead_grants`. Playwright: `lead-record`, `add-lead-minor`, `leads-admin` (on a fake leads backend, `apps/web/e2e/support/fake-leads.ts`, which mirrors the api functions; the real audit rows are proved in pgTAP). `pnpm test:int:load` creates 1,000 enquiries in parallel and runs one assignment cycle (needs the local stack, like `pnpm test:int`).

**Speed at 50,000 leads.** A policy that calls `app.can()` per row costs about 100 microseconds a row, so a count over 50,000 leads took five seconds. The read policies on leads and tasks now read the caller's grants once per statement and test each row with a pure function; `lead_grants.test.sql` proves the answers equal `app.can()`'s. The Leads page takes its paging total from the counts instead of counting twice, and the nav badge calls `api.overdue_follow_ups()`, not the whole follow-up summary.

## Imports, My Day and Next best action (R1-M9)

Staff pages: My Day (`/staff/my-day`, for the director, team leader, counsellor and tele-caller), Imports (`/staff/imports`, director and administrator) and the rules (`/staff/setup/next-best-action`, administrator). Reads go through `api.*`; writes through form routes under each page (`.../action`), which check the session, the same origin and the settings before they call the database.

| Piece | Where |
|---|---|
| Tables: `import_runs`, `nba_rule_sets`, `nba_dismissals`, `push_subscriptions` (forced RLS, audit trigger, no delete on runs, rule versions append only) | `20261219500100_my_day_tables.sql` |
| My Day queue, the four numbers, the team strip, dismissals, rule versions, push subscriptions and the worker's side (`svc_push_targets`, `svc_push_forget`) | `20261219500200_my_day_api.sql` |
| Import run state machine, existing-contact lookup, expiry job (`svc_expire_imports`) | `20261219500300_imports_api.sql` |
| The sheet reader (CSV, and Excel on `node:zlib`), the date of birth gate, the dry run, the file store, the error report | `packages/core/src/imports` |
| The rules (`suggest`, `groupOf`, `compareQueue`, `parseRuleSet`) and the push payload | `packages/core/src/nba`, `packages/core/src/push` |
| Staff reminder handlers imported by the root worker and the reminders control | `apps/web/public/staff-sw.js`, `apps/web/components/my-day/enable-reminders.tsx` |

**What an import does.** The sheet is read in memory. A row passes the date of birth gate first: a row with no adult date of birth is counted by its row number and dropped on the spot, so a minor's name, number and date never reach encryption, the kept file, the report or a log. The dry run (nothing saved) shows the counts; on the person's go, each kept row is made through `api.create_lead`, the way any lead is (duplicate pairs, the enquiry reference, the assignment rules). Every imported lead is `marketing_blocked` until consent is recorded. The uploaded file is deleted as soon as the check has kept the adult rows, and the kept file when the import ends; a run left open is closed by `api.svc_expire_imports(hours)` (default 24), which returns the run ids so the worker can delete their files; that job is not on a timer yet. The error file holds a row number and a reason, nothing else. The upload is read with a size cap (`IMPORT_LIMITS.maxBytes`, 5 MB, plus the form's own bytes) through `lib/read-capped.ts`, so an oversize body is refused with 413 before it is held whole.

**My Day.** One ranked list: follow-ups overdue, then due today, then drafts and fees (R2-M3: an application left unfinished, an admission fee due by the end of tomorrow), then leads with no contact for the set number of days; inside each group by follow-up due time, then enquiry age. There is no lead score before R5. Each row shows one suggestion from the Next best action rules (the first enabled rule, in the college's order, that fits and has not been set aside). "Not now" stores one reason from a fixed list; "Snooze" moves the follow-up a day on. The administrator publishes a new order and the four settings as the next version (old versions stay); Setup shows how often each rule was set aside and why, as counts only.

**Settings added.** Both are optional. `VAPID_PUBLIC_KEY`: the public half of the college's Web Push key pair, 87 characters of base64url (an uncompressed P-256 point). Without it the reminders control is not shown. The private half belongs to the worker that sends and is never an app setting. Leave `VAPID_PUBLIC_KEY` unset until the push sender ships; a device that turns reminders on before then never gets one. `IMPORT_STORE_DIR`: the folder where an uploaded sheet waits; default a folder in the system temp directory. Only `APP_ENV` `dev` and `test` use a folder. In staging and production the Imports page says imports are not switched on for the college (and the staff home hides its button) until the S3 store is wired (the store sits behind an interface, `ImportStore`, with a folder and an in-memory implementation today).

**Reminders.** A device turns them on from My Day: the browser makes a push subscription for the staff area, the app stores it for the signed-in person (at most 10 devices each; when a staff page opens on a device whose reminder is another person's, that reminder is deleted and the browser's subscription ended, so reminders are off until this person turns them on). The payload is a count and a link ("You have 4 follow-ups due"), never a name, a number or a lead id (`push-payload.test.ts`). On an iPhone it works only for the installed app (added to the Home Screen).

**Tests.** Unit: `packages/core/src/imports`, `nba` (`nba-rules.test.ts`), `push` (`push-payload.test.ts`), the route tests under each page, `staff-sw.test.ts`. pgTAP: `my_day`, `imports_push`, and the generated matrix (`rls_matrix_r3`). Playwright: `my-day`, `imports`, `nba-rules`, `push`, on the fake backend (`apps/web/e2e/support/fake-myday.ts`). Integration: `apps/worker/test/import-dob.int.test.ts` (10 adults, 5 minors and 5 blank rows write exactly 10; the store is empty; the error file has row numbers only); it needs the local stack and runs in `pnpm test:int:load`, after the probe.

**Not verified yet.** Real S3 for the file store; real Web Push delivery (the payload and the stored subscription are proved, the send to a push service is not: the sender is an interface with a fake); the worker jobs (push send, import expiry, assignment) exist as functions and are not on a timer; the Hindi copy needs a native reader.

## Messaging channels (R1-M10)

**What is built.** SMS, WhatsApp and email go out only lawfully, and what comes in is processed exactly once. Tables in schema `app` (forced row security): `templates`, `conversations`, `message_sends`, `inbound_events`, and the message columns of `interactions`. All are audited except `inbound_events`: it takes one row per webhook delivery, and an audit row would make every delivery wait on the audit chain's lock behind a staff write, so the route can answer 200 at once (the tests that list the audit exemptions name it). Staff queue a message from the lead record (`api.queue_message`); the worker sends it. Every channel sits behind a provider interface (`packages/core/src/messaging/provider.ts`) with a local fake (`local-provider.ts`); **no real provider is chosen and no provider SDK is a dependency**, so nothing leaves the building until one is configured (the college has no DLT entity, WhatsApp Business account or contract yet).

**The rules, in the database (`app.send_block_reason`, `app.queued_send_block_reason`).** No consent, no send; the consent is for the number it was given for (the ledger remembers the number, a changed number is a new opt-in); a marketing template never goes to a minor's profile (age read in India on the day of the send); a withdrawn consent stops the send; a promotional SMS needs a registered DLT template and a do-not-disturb check made just now; a WhatsApp template must be approved; free text goes only on WhatsApp and only inside the 24 hour window. Every refusal is returned (never raised) after an `access_denied` audit row with the code. The check runs at queue time, again in the cycle's cancel step, and again as the send is claimed, so **a withdrawal cancels every queued send for that purpose in the same job cycle** (`runMessagingCycle`: cancel, inbound, send, purge).

**Inbound.** `POST /api/v1/hooks/messaging/{whatsapp|sms|email}`: the signature is the credential (WhatsApp `x-hub-signature-256`; SMS and email Standard Webhooks), the raw event is stored once (unique on provider and event id) and the route answers 200 with no audited write before it. The worker applies it later; the provider's message id is a second lock, so a re-send under a new event id lands on the same message. A message from a number that matches no live profile (an unknown sender) gets one utility reply, ever, and its text is held for 7 days then purged, unless a profile for that number appears first (then it is adopted).

**Settings.** `MESSAGING_PROVIDER` (unset or `none` is off; `local` is for dev and test only; any other value stops the worker and the route answers 503), `MESSAGING_WEBHOOK_SECRET` (32 characters or more). The worker also needs `APP_ENV`, `COLLEGE_SLUG`, `BLIND_INDEX_KEY_WRAPPED`, `SESSION_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `APP_URL` (the web app's public address, for the withdraw link a marketing message carries; a marketing send fails without it, nothing leaves). The CRM administrator enters templates (DLT template id, header and category, WhatsApp approval status, system use) under Setup, Templates; the full manager is R3-M3. **Every text carries the person's enquiry reference**: put `{{ref}}` where it goes (usually the last line) in the registered text; the Templates page refuses a text without it, the sender fills it, and for WhatsApp it is the variable after the ones staff type. A sign-in code that the SMS gateway cannot send falls back to WhatsApp (`WhatsAppOtpFallback`, template of system use `otp_fallback`).

**Run it.** `pnpm test:int:messaging` (webhook sent five times, unknown sender on a fake clock, a withdrawal in one cycle) and `pnpm test:int:ack` (the handler's answer time at 50 requests a second; it logs p50, p95, p99 and the maximum) need the local stack and the `PROBE_*` variables like `pnpm test:int`, and run after `pnpm test:int` and `pnpm test:int:load`.

**Not verified.** A real DLT entity, header and template; a WABA and its template approval; a BSP or Cloud API contract; real SMS, WhatsApp and email delivery and their real webhook signatures; the real do-not-disturb register; the sender id and footer wording the college's lawyer must approve (lawyer item 8); KMS in staging and production for the contact keys the worker needs; the three integration tests and the ack test against PostgREST on the Supabase image (CI runs them; no Docker here); a native Hindi reader on the new Hindi copy. The one-tap withdraw link in each footer belongs to R1-M12 and is wired when the two branches meet.

## Consent, rights and retention (R1-M12)

The person's side is `/account/privacy` (Privacy and Consent: what is held, what was agreed to with a one-tap Withdraw for each, a download of their own data, and a form to ask for a correction, erasure, a nominee or to complain) and the public one-tap link `/privacy/withdraw`, which the footer of every marketing message carries (the slot `{{withdraw}}` in the registered text). The college's side is under `/staff/privacy`: the DPO's desk with its figures (`/staff/privacy`), Take a request (`/new`, identify by enquiry reference and a code sent to the contact on the profile), the request page (`/<id>`: export, correct, reply, send an erasure for approval, legal hold), Retention periods and, for the Director, Erasure approvals. Every reply shows the DPO's contact (`DPO_NAME`, `DPO_EMAIL`, `DPO_PHONE`).

| Piece | Where |
|---|---|
| Tables (`privacy_requests`, `retention_policies`, `privacy_notices`), the two-person erasure, the restricted state | `20261219700100` to `20261219700400`; `rbac.yaml` has the tables and permissions |
| Purge, 48 hour notice, the DPO's figures | `20261219700500_purge.sql` (`api.svc_purge_run`, service key only) |
| One-tap withdrawal by signed link | `20261219700600_withdraw_by_link.sql`, `packages/core/src/privacy/withdraw-link.ts`, `apps/web/app/privacy/withdraw` |
| Identification, access export | `packages/core/src/privacy` (`PrivacyIdentifier`, `openExport`), `apps/web/lib/privacy-server.ts` |
| The purge job | `apps/worker/src/privacy-purge.ts`, started by `apps/worker/src/index.ts` when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set |

An erasure is created by the DPO and approved by the Director (never the same person); on approval the person (every profile merged into theirs) is restricted at once (no list, search, export or API answer returns it), the contact ciphertext is deleted, the messaging data held by the person's number (thread, raw events, queued sends) is cleared, an open turning-18 case goes with the contact the student sealed on it (and no claim by reference finds an erased or frozen profile), and the profiles are hard-deleted together only at one floor date, a year after the latest thing done on any of them, never under a legal hold. A Director's refusal sends the request back to the DPO to answer. Only the DPO can have a code sent to a person's contact (the database checks). Retention periods ship blank, a blank period deletes nothing, and under 365 days is refused. A consent a parent gave (R1-M7) shows on the person's page in the parent's wording; once the handover at 18 retires it the person sees it as ended with nothing to withdraw, and it is never shown as the parent's. The DPO's figure "withdrawals not yet applied" counts what is queued in R1-M10's send queue for a purpose already withdrawn. The runbook, with the purge, the withdrawal link, the settings and what is not done, is `infra/runbooks/privacy.md`.

**Tests.** pgTAP: `erasure_two_person`, `erasure_restricted`, `erasure_messaging`, `erasure_handover`, `privacy_parent_consents`, `retention_floor`, `privacy_requests`, `purge`, `withdraw_link`. PostgREST integration (CI `postgrest-probe`): `purge.int.test.ts`, `privacy-identify.int.test.ts`, `access-export.int.test.ts`. Playwright: `privacy-self-service.spec.ts` (on the fake backend, `apps/web/e2e/support/fake-privacy.ts`, which mirrors the api functions; the real rules are proved in pgTAP).

## Overview, bottlenecks and pilot metrics (R1-M15)

Leaders see the funnel and where enquiries wait at `/staff/overview` (Enquiries, Verified, Contacted, Qualified; two alerts, "waiting over a day for a first call or message" and "without a counsellor"; every stage ranked by how many people are past its target days). Each figure opens the list it counts (`/staff/overview/list`: names, stage, owner, never a number or address). `/staff/overview/pilot` reports the four R1 pilot targets from the product's own records.

| Piece | Where |
|---|---|
| The snapshot: private materialised views `app.overview_leads` and `app.overview_refreshed` (never in `api`, `public` or any exposed schema), the one predicate `app.overview_in` that both a figure and its list use, the scoped functions `api.overview` and `api.overview_drill`, the stage target (`app.stages.target_days`, `api.set_stage_target`) | `20261220200100_overview.sql` |
| Pilot metrics `api.pilot_metrics`, the baseline `api.set_pilot_baseline` (kept on `app.settings`) | `20261220200200_pilot_metrics.sql` |
| The 15 minute refresh (`api.svc_refresh_overview`, service key only) | `apps/worker/src/overview-refresh.ts`, started by `apps/worker/src/index.ts` beside the privacy purge |
| The pages | `apps/web/app/staff/overview` (`page.tsx`, `list/page.tsx`, `pilot/page.tsx`, `pilot/action/route.ts`); the target-days box is in Stages and Rules |

**Who sees what.** The figures are counted from the caller's own scope in the database: the director, leadership viewer, administrator and DPO count the college, a team lead the team, a counsellor their own leads. The leadership viewer and the DPO get figures and no list (`api.overview_drill` answers `no_drill` and writes an `access_denied` row). A figure always equals the length of its list for the same person (`kpi_scope.test.sql` proves it for every role). A restricted or frozen profile is counted nowhere. "Qualified" is whatever the college marks as the Qualified kind in Stages and Rules; until a stage is marked the page says so and shows no number. A stage with no target days has no stuck count (it shows "No target set"). The figures come from a snapshot refreshed every 15 minutes (the page says "as of"); who owns a lead and where it is now are read live at the moment of the call.

**The four pilot targets**. The first three use the 14 days ending at the start of today, India time. The counts in item 4 start on the same day as that window and run up to now.

1. Counsellors using it every day: of the counsellors on duty each working day (Monday to Saturday with at least one action by anyone; today is left out; there is no holiday list), the share who logged an action (a call, message, visit, note, follow-up or stage change by a person on a profile still live). Target: above 90%.
2. Enquiries without a counsellor: the share of live enquiries with no owner, now and at the worst moment in the window, shown from 100 enquiries (below that it shows counts and says "too few"). Target: below 1%.
3. First response time: the median minutes from an enquiry to the first outbound call or message by staff (a failed message and the automatic reply do not count), over every enquiry made in the window: one that was answered counts at the minutes it took, one not yet answered at its wait so far, so a median is never flattered by the enquiries nobody has called. The answered and the still waiting are shown beside it. Target: half the college's baseline, met only when the median is at or under it.
4. Unauthorised access: refused requests (`access_denied` in the audit log, and the people who were refused three times or more, by name and count) and privileged reads (`privileged_read`, with break-glass), shown only to people who may read the audit log. Target: nothing found on review. A count is not a finding; someone reads the log.

**The baseline is external.** The college's current first-response time has to be measured over at least two weeks of its present process (a register, a spreadsheet, the phone log) before the pilot starts. The administrator records it on the pilot page (minutes, the two dates, where it came from). Until then the first-response target reads "No baseline yet", never zero and never met. Only the administrator can set it (`setup.manage` at the second factor).

**The per-role scope suite on the deployed commit.** The unauthorised-access target says each role sees only its scope. That is proved by the pgTAP files that call each function as each role (`kpi_scope`, `bottleneck`, `pilot_metrics`, `leads_scope`, and the generated `rls_matrix_r3`). The CI `pgtap` job runs every one of them on a fresh database with all migrations on every pull request and every push to `main`. A production deploy runs only from `main`, for a commit with a recorded review PASS and a green CI run on that exact commit (`ci/src/deploy-guard.ts`), and that run is green only when `pgtap` and `postgrest-probe` are, with every other job. To run the same suite by hand against a database: `pnpm exec supabase start`, then `pnpm exec supabase test db`, and `pnpm assert:tap <file>` on the saved output. The pilot report's access section is the second half: the director reads the refused and privileged counts every week and signs off in the audit log's review (nothing automatic does that).

**Tests.** pgTAP: `kpi_scope`, `matview_location`, `bottleneck`, `pilot_metrics` (and `erasure_restricted` classifies each new function). Vitest: `apps/web/lib/overview-api.test.ts`, `overview-copy.test.ts`, `apps/worker/src/overview-refresh.test.ts`. Playwright: `bottleneck.spec.ts`, `overview.spec.ts` on the fake backend (`apps/web/e2e/support/fake-overview.ts`, which mirrors the function contracts; the real rules are proved in pgTAP). PostgREST integration: `apps/worker/test/pilot-metrics.int.test.ts`, run alone by `pnpm test:int:pilot` after everything else in the `postgrest-probe` job.

## Application forms and applications (R2-M2)

A college builds one application form for each programme, an applicant fills and sends it, and staff see the applications their role reaches at `/staff/applications`.

| Piece | Where |
|---|---|
| The application sections of the notice (`application`, and `application_parent` for a child), consent to application processing | `packages/core/src/enquiry/notices.ts`, `20261223110000_application_notice.sql` |
| Forms: one draft and frozen published versions per programme | `20261223110100_application_forms.sql`; Setup > Application forms (`apps/web/app/staff/setup/forms`) |
| Starting, saving each field, sending, the number; the fixed field list | `20261223110200_application_writes.sql`, `packages/core/src/forms`; pages under `apps/web/app/account` |
| The staff list, its counts and the accessibility line on a lead record | `20261223120000_applications_list.sql`, `apps/web/app/staff/applications` |

**Before anyone can apply.** Publish a notice version that has the application sections: run `pnpm notices:sql` as for the enquiry notice (above), have the wording reviewed, and run it through `api.svc_publish_consent_notice`. Without them in the current notice nobody can apply and the page says so. Then the administrator builds each programme's form in Setup > Application forms and publishes it, and an intake must be open today (Programmes and Intakes).

**Building a form.** Sections of fields. A field is either from the fixed list (its type and where it is stored come from the list) or the college's own question (text, long text, number, date, choice, yes or no). One condition per field, on an earlier choice. Publishing freezes a version; a draft application follows the newest one, and the versions are kept on the application when it is sent. A form that asks for Aadhaar is refused.

**What is encrypted.** The web tier encrypts these before they reach the database, bound to the person they belong to: category certificate number, disability type and percentage, family income, parents' and guardian's phone, email and income, the entrance test roll number, passport number and APAAR ID. Category, whether accessibility support is needed, religion and minority status are stored in clear in `app.applicant_sensitive`, which only the roles blueprint 4.3 names can read. Aadhaar is never asked for and is taken out of free text in the database and the web tier.

**What an applicant account can do.** Start an application (up to three programmes in order of preference), agree to application processing, fill it one section per page with every change saved on its own, check and send it, and read it after. The server decides every rule: unknown fields, bad values, missing answers, a closed intake, no consent. A person-level answer (name, category and the like) that already has a value cannot be changed from a later draft once one application has been sent. A parent linked by an adult cannot write. Nothing personal is kept on the device.

**The application number** is given when the application is sent: `NA-A<yy>-<six digits>`, the two digits of the year it was sent (India time) and a running number. A draft has none.

**The staff list.** For the director, team lead, counsellor, scrutiny officer and merit and offers officer, each inside their own scope (the database works it out; `applications_list.test.sql` holds it equal to the table policies for every role). Counts by status, filters for status, programme, year of admission, quota and under 18, and a search on the application number or enquiry reference that stays out of the address. No contact and no category in any row. The category filter is for the full sensitive grant only (director, scrutiny, merit and offers); anyone else is refused and the refusal is logged, and each use writes a `privileged_read` row. A lead record shows "Needs accessibility support" to those roles and to the counsellor who owns the lead, yes or no and nothing else; each such read is logged. Users and Roles does not yet offer the scrutiny or merit and offers officer: it cannot set their programmes or queue.

**Tests.** pgTAP: `application_forms`, `application_save`, `submit_transition`, `applications_list`, and the accessibility cases in `p3_read_audit`. Playwright: `form-builder.spec.ts`, `application-form.spec.ts`, `autosave.spec.ts`, `applications-list.spec.ts` on the fake backend (`apps/web/e2e/support/fake-applications.ts`). Integration: `form-schema.int.test.ts`.

## Documents and DigiLocker fetch (R2-M4)

**What is built.** An applicant, or the verified parent of one under 18, sends the files each application asks for at `/account/documents`, or fetches four of them from DigiLocker. No file can be used before a malware scan and our own check both say it is clean. Staff open a file with `api.open_document`, from the screens of the next section.

```
browser                      web server            file store         database             worker (every 10 s)
choose, shrink a photo
POST documents/start   -->   start a row and an upload  ---------->  pending, quarantine/<uuid>
PUT parts (60 s links) ------------------------->  parts
POST documents/finish  -->   put the parts together ------------->   uploaded
                                                   read  <--------------------------------  scan, then our checks
                                                   documents/<uuid>  <--------------------  only when clean
                                                                     clean, sha256  <-----
POST documents/open    -->   the row rule and an audit row, then a 60 s link
```

**Rules that hold everywhere**
- `app.documents` ties the key to the scan: the key starts with `documents/` exactly when `scan_status` is `clean`, and `open_document` gives nothing else.
- Keys are random. A file's own name is never sent to the server. The `sha256` on a clean row is worked out by the worker from the bytes it checked.
- A PDF is turned away when its text holds a valid Aadhaar number, when it is locked with a password (nobody can check it, and a downloaded e-Aadhaar is one) or when it cannot be read. Aadhaar is not in the list of document types.
- A DigiLocker file takes the same way: quarantine, scan, check. The name on it, and the date of birth where DigiLocker gives one, must be the applicant's, or nothing is stored. The page then says "Issuer verified"; a scrutiny officer still decides.
- A file goes when its row goes (a purge, an erasure, a replacement, a refusal): a trigger on `app.documents` fills `app.file_deletions`, and the worker empties it.
- 10 MB a file, PDF or JPEG (a photo is made a JPEG in the browser), 40 uploads an application a day.

| What | Where |
|---|---|
| Tables, rules and functions | `supabase/migrations/20261223200000` to `20261223200400` |
| File check, PDF text, store, scanner, DigiLocker calls | `packages/core/src/documents` (browsers import `@newage/core/documents-client`) |
| Scan and deletion pass | `apps/worker/src/index.ts`, `packages/core/src/documents/scan-run.ts` |
| Applicant page and its routes | `apps/web/app/account/documents`, `apps/web/app/api/v1/documents`, `apps/web/lib/digilocker-documents.ts` |
| What each programme asks for, and the DigiLocker approval | `/staff/setup/documents` (setup permission and second factor) |

**Settings.** `DOCUMENT_STORE_DIR` (optional, dev and test only): the folder that stands in for S3; the web server and the worker must share it. `DIGILOCKER_BASE_URL` and `DIGILOCKER_CLIENT_ID` are the ones the parent path uses; the fetch button also needs the approval reference recorded in Setup.

**Off on staging and production.** `documentsRuntime` answers null there, so the page lists the documents and says files cannot be sent yet. One thing is missing: a malware scanner. The store and the signer of its 60 second S3 links are written (`packages/core/src/documents/s3-store.ts`, `documentS3` and `documentLinks` in `packages/core/src/aws`), and the task roles have the rights they use. Neither has run against AWS.

**If documents stay on "we are checking the file".** The worker does the check, so first see that it runs. In its log, `documents.scan_failed` means a whole pass could not run (the database could not be reached) and `documents.scan_late` that a file has waited over an hour, because the scanner or the file store does not answer. Nothing is let through meanwhile: the file waits and is tried again every ten seconds.

**Try it.** With the local stack, the web app and the worker running and `APP_ENV=dev`: ask for a Class 12 marksheet at `/staff/setup/documents`, sign in as the applicant, send a PDF, and see "Received" within ten seconds or so. A PDF whose text holds an Aadhaar number is turned away with the reason.

**Tests.** pgTAP: `documents_write`, `documents_scan`, `purge` and the generated matrix. Vitest: `packages/core/src/documents`, `apps/web/lib/documents.test.ts` and the route tests. Playwright: `documents`, `resumable-upload` (goes offline in the middle and carries on), `digilocker-documents`, `documents-setup`. Through PostgREST (`pnpm test:flows`): `malware.int.test.ts` (the EICAR test file never reaches `documents/`), `signed-url.int.test.ts` (a link ends at 60 seconds).

**Not verified yet.** Real S3, a real scanner and the real DigiLocker (its two calls are our own contract; no partner approval exists); a real phone on a slow network, Safari and HEIC photos; the Hindi copy by a native reader.

## Applicant portal and abandonment recovery (R2-M3)

**What is built.** An applicant, or the verified parent of one under 18, sees where each application stands and what to do next at `/account`, and reads the college's messages at `/account/messages`. A parent linked by an adult sees fees due, payments and the offer, and nothing else. A draft left for 48 hours gets one reminder and one counsellor task.

| Piece | Where |
|---|---|
| The steps, the messages, the linked parent's view and ending it (`api.my_applications`, `api.my_messages`, `api.linked_profile`, `api.remove_parent_link`), the R2 rows of the access file | `20261224110000_portal.sql`; `apps/web/lib/application-steps.ts`, `apps/web/components/apply/steps.tsx`, `apps/web/components/portal`, `apps/web/lib/portal-copy.ts` |
| The abandonment job, its table `app.abandoned_drafts`, the check as a reminder leaves | `20261224100000` to `20261224100300`; `apps/worker/src/abandonment.ts`, started by `apps/worker/src/index.ts` every 15 minutes |
| Where a reminder link lands | `apps/web/app/account/resume/[id]/route.ts`, through `apps/web/proxy.ts` when signed out |
| "Remind" and "Chase" on My Day, "Recovered drafts" on the Overview, the reminder text in Templates | `20261224120000` and up; `packages/core/src/nba` |

**What an applicant is told.** Shortlisted, waitlisted and rejected all read as Review: a decision is not published by a status leaking out before the college says it (`app.applicant_status`). A fee that is due is paid on the Payments page where online payment is on (see Payments below), else at the admissions office.

**The reminder**
- It is a service message under the consent to application processing, never marketing. The database refuses a `draft_reminder` template with another category or consent, or without the `{{resume}}` link, and refuses that link in any other text.
- One row in `app.abandoned_drafts` per draft is the guarantee: one task and one reminder, ever, also when the person comes back and leaves again.
- Neither is made when the application consent is not in force, the person took back "Contact me", a turning 18 handover is open, or the lead is closed. A restricted, frozen, merged or deleted profile is not counted at all.
- The language comes first (the one the person read the consent notice in), then WhatsApp, SMS, email. The other language only when none of those may go.
- Nothing leaves between 21:00 and 09:00 India time: it is scheduled outside those hours, and the queue keeps it until 09:00 if it is asked for later than planned.
- It is checked again as it leaves: a draft touched, sent or removed since then, an intake or a lead closed since then, a withdrawal, a handover, or three days past its time, and it is cancelled.
- The link is `/account/resume/<application id>`: no name, no number, no answer. Signed out, it goes through sign-in and then to the section and field the draft was left at.

**The unpaid fee (R2-M6).** A sent application whose application fee is unpaid for 24 hours gets the same treatment, once: one counsellor task and one reminder with the use "Unpaid fee reminder" (`fee_reminder`), under the same consent, quiet hours, minor and restriction rules. Only while online payment is on and the fee can be paid: not while a payment waits. The link opens the person's account. The task closes, and a queued reminder is cancelled, when the application leaves `submitted` (paid, waived, withdrawn). The recovered drafts figure counts drafts only. A linked parent gets nothing. `20270101340000_fee_reminder.sql`; pgTAP `abandonment`.

**Before a reminder can go out.** The administrator or the marketing manager adds the college's own registered text under Templates, with the use "Unfinished application reminder", and records its approval (see Marketing roles, Templates and Communications), once per channel and language. None is seeded. Without one the counsellor still gets the task.

**The recovered drafts figure** is the drafts that were left and later sent, over the drafts that were left, for those left inside the chosen dates and inside the caller's own scope.

**Tests.** pgTAP: `abandonment`, `adult_linked_parent`, `portal_reads`, `my_day_drafts`, `recovered_drafts`, and additions to `privacy_requests` and `erasure_restricted`. Vitest: `application-steps.test.ts`, `nba-rules.test.ts`, the reminder slot in `packages/core/src/messaging`, `abandonment.test.ts` in the worker. Playwright: `portal-steps`, `portal-messages`, `linked-parent`, `reminder-link`, `my-day`, `nba-rules`, `overview`, `messaging`. Through PostgREST: `abandonment.int.test.ts` (`pnpm test:int:messaging`), with a fake clock.

**Not verified yet.** A real provider and a registered reminder text; the Hindi copy by a native reader.

## Logs, errors and analytics (R1-M2)

Everything a service writes about itself carries ids, never personal data, and stays in ap-south-1 for 365 days. The setup steps, the checks and what is not verified yet are in `infra/runbooks/observability.md`.

- **Logs.** `packages/core/src/observability/logger.ts` is the only way to write a line. It takes fields from a closed list, each in a shape that fits (an id, a number no phone fits, a route template) and drops the rest; there is no free-text field. Services write them to stdout (`stdout.ts`), which the awslogs driver sends to CloudWatch; `no-raw-output.test.ts` fails when any other code in a service writes to the process. Spans (OpenTelemetry) are written as log lines too, so one retention and one archive cover everything.
- **Errors.** `GLITCHTIP_DSN` turns on the Sentry SDK for web, worker and browser with every data collection switched off, and `sentry.ts` rebuilds each event from allowed parts (class, stack frame file and function, route template, release) before it leaves. A message is withheld. The browser loads the SDK only when the first error happens, and asks the server for the public address then (`/api/v1/error-tracking`), so the root layout stays static.
- **Supabase logs.** The log drain posts to `/api/v1/hooks/supabase-logs` with `Authorization: Bearer $LOG_DRAIN_TOKEN`; `supabase-drain.ts` keeps ids, routes, status and pgaudit class, command and object, and writes them to the same log group.
- **Analytics.** Off for the pilot: every service is deployed with `ANALYTICS_PROVIDER=none` and no analytics service is deployed (decision L21). Umami, self-hosted in ap-south-1, is the chosen tool for when a college wants visitor numbers; the code path is built and tested behind one setting. When on, the server sends one event per staff page view with an id that is a keyed hash; the browser sends nothing and no cookie is set. Public pages only add to a per-route count that is logged, with analytics on or off.
- **Adding a field to the logs.** Add it to `FIELDS` in `logger.ts` with the narrowest shape that fits; `logger.test.ts` and `supabase-drain.test.ts` throw the whole personal-data corpus (`pii-corpus.ts`) at it.

## Test data

`generateLeads(count, seed)` in `packages/core/src/seed.ts` makes synthetic leads. Phones are in the reserved test range: national number `0000` plus six digits. Indian mobile numbers start with 6 to 9, so none of these can reach a real person. This range is a project convention; India has no official fictional range. Phones are national form because with `+91` the digits form a 12-digit run that an Aadhaar detector would flag.

## Document scrutiny (R2-M5)

**What is built.** A scrutiny officer works through the applications of their programmes at `/staff/scrutiny`: the file on one side, what the applicant wrote on the other, then verify, reject with a reason, ask the applicant, or mark the documents complete. Everything works from the keyboard. The applicant sees at `/account/documents` which documents are asked for and why, sends them again, and can take back a file before the college has decided on any; a request that the file had answered is then open again. The account page says how many are asked for on each application's own Documents step, and on a line of its own, naming the child, for one the page is not showing.

**Who.** Users and Roles gives the Scrutiny Officer and the Merit and Offers Officer, with their programmes; the database sets the statuses they work (`fee_paid`, `under_scrutiny`). A finished application (`docs_verified`) leaves the officer's sight; only the merit and offers officer can reopen a document on it.

**The message.** Asking sends the college's own template, once for everything asked. The college writes and registers it under Templates with the use "Asking for documents": a service text with no values, for application processing, that names no document and says to sign in at the Documents page. None is seeded. With no usable template, or without the applicant's consent, the task still stands on their page and the officer's screen says why nothing went.

At most one such message waits for an application: asking again while it waits sends nothing more. A request whose message failed, was cancelled or never went is offered again, and asking sends one for everything open that has none. It is checked again as it leaves, including one that failed and came back to be retried, and cancelled when nothing is asked any more (the file came, the college dropped the request, or the application left scrutiny), when the profile is restricted or frozen, or when consent was withdrawn. The lead's page says why.

The access export (Download my data) lists what the college asked for: the document, the reason, the officer's words, when it was asked and when it was closed. It also lists each file held with its source, upload date, what was decided, why and when, never the file or who decided. A sensitive type is named, because it is the person's own file.

**Rules that hold everywhere**
- The message names no document, on any screen a counsellor can read, and a counsellor never learns a category.
- Uploads are taken until the application is `docs_verified`.
- A file can be taken back only while no document of the application has a decision.
- The public programme page lists what Setup, Documents lists. There is no second list.

| What | Where |
|---|---|
| Tables, rules and functions | `supabase/migrations/20261224200000` to `20261224220000` |
| Officer's screens | `apps/web/app/staff/scrutiny`, `apps/web/lib/scrutiny.ts` |
| Applicant's side | `apps/web/app/account/documents`, `apps/web/app/api/v1/documents/remove` |

**Tests.** pgTAP: `scrutiny_scope`, `scrutiny_flow`, `scrutiny_kpi`. Playwright: `scrutiny.spec.ts`, `documents.spec.ts`, `users-roles.spec.ts`, `templates-documents.spec.ts` on the fake backend (`apps/web/e2e/support/fake-scrutiny.ts`). Integration: `deficiency.int.test.ts`, in `pnpm test:int:messaging`.

## Merit lists and the Seat Matrix (R2-M8)

**What is built.** One merit round for each programme and quota, from rules the college writes. The Seat Matrix (`/staff/seat-matrix`) keeps the seats and the rules. Merit Lists (`/staff/merit`) shows where every list stands; `/staff/merit/scores` brings in entrance scores; a programme's page makes the draft and publishes it. A published list is fixed.

**What a college enters first**, in this order:
1. The seats of each programme, by category, for each quota (Seat Matrix). Seats for women, for disability and for defence are their own numbers, not a part of the ordinary row.
2. The rules of each programme and intake: how much Class 10, Class 12, the degree and the entrance score count (they add up to 100), the highest possible entrance score, how equal scores are separated, and whether seats nobody takes move elsewhere. By default they stay empty. A category stands on one row only; to pass its seats on to a third category, add a row for the second (ST to SC, then SC to General, which also sends SC's own untaken seats on). Every save is a new version.
3. Entrance scores, if the rules use them.

Only applications whose documents are complete are ranked. A category counts when its certificate is verified; otherwise the person counts under general and the list says so.

**The score file.** A CSV file of up to 5 MB and 20,000 rows, with one column for the person's application number or entrance roll number and one for the score. The usual headings are found by themselves; others can be typed. The officer also gives the file's SHA-256 checksum, and a file that does not match it is not read. To work out the checksum:

- Windows (PowerShell): `Get-FileHash scores.csv`
- Mac: `shasum -a 256 scores.csv`

The file is read in memory and never stored. Rows that could not be matched are named by their row number.

**How ranks and seats are worked out.** Each part of the score is taken over its highest possible value, weighted, and rounded to 8 decimals; the rounded figure, the full score, is what is compared. The list shows two decimals beside each person, and the full score with their marks where two decimals would hide digits. A person missing a part the rules use is not ranked, and the list says why. Equal scores go by the college's tie-breaks, then the lower application number. General seats are open to everyone in rank order; then each reserved category's seats go to its own people. Seats nobody takes move only where the rules say so.

**Who sees what.**

| | Seats and rules | Merit lists and categories |
|---|---|---|
| Director | all | all; publishes, but never a draft they made |
| Merit and Offers Officer | their programmes | their programmes; imports scores and makes drafts |
| Administrator | all seats, and one taken figure per programme | none |
| Leadership viewer | one figure per programme, no category | none |
| Counsellor, team leader, tele-caller, scrutiny officer | none | none |

The second factor is always needed. Publishing tells no applicant and changes no application status.

| What | Where |
|---|---|
| Rules and ranking | `packages/core/src/merit` |
| Database | `supabase/migrations/20261231230000` to `20261231231000` |
| Pages | `apps/web/app/staff/seat-matrix`, `apps/web/app/staff/merit` |

**Tests.** pgTAP: the merit, seat and score files in `supabase/tests/database`. Vitest: the engine, the score file and the two pages' handlers. Playwright: `seat-matrix.spec.ts`, `merit-list.spec.ts` on the fake backend (`apps/web/e2e/support/fake-merit.ts`). Integration: `apps/worker/test/score-import.int.test.ts`.

## Payments (R2-M6)

**What is built.** The database says what is due and who may pay. A person, or a parent who may pay, sees it at `/account/payments`, pays on the gateway's own page and gets a receipt. The office records a demand draft, a bank transfer or a waiver and a second person checks it. A signed webhook, the return page and a nightly check all fetch the payment from the gateway before anything changes. A second capture of the same fee is refunded. Staff have Payments at `/staff/payments` (the list, the figures of the days chosen, the file for accounts), one payment with its second check and receipt, Record an office payment at `/staff/payments/new`, the nightly checks at `/staff/payments/checks`, and the fees of each intake at `/staff/setup/fees`. The accounts officer lands on Payments. The director and the accounts officer see a count beside it while a nightly gap is open or an office payment waits for them.

**Online payment is off** until both of these are set, and neither is today: a gateway for the web server and the worker (`PAYMENT_GATEWAY`, with `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`), and `payments_ready_ref` set by hand in the database. There is no merchant account. Nothing has ever talked to the real gateway. The steps to switch on are in `plan/followups.md`.

**Rules that hold everywhere.** Money is whole paise; the browser never sends an amount. No card data and none of the payer's contact is kept, and no applicant name, phone or email is sent to the gateway. A counsellor or team leader reads only whether a fee is settled. Every payment row is audited.

| What | Where |
|---|---|
| Tables and rules | `supabase/migrations/20270101300000` to `20270101340100` |
| Gateway client, webhook, event, refund and nightly passes | `packages/core/src/payments`; `apps/worker/src/payments.ts` |
| Routes | `apps/web/app/api/v1/hooks/payments`, `apps/web/app/api/v1/payments` |
| Payer's pages | `apps/web/app/account/payments` |
| Staff's pages | `apps/web/app/staff/payments`, `apps/web/app/staff/setup/fees` |

**Tests.** pgTAP: `payments_*`, `intake_fees`, `no_card_columns`, and additions to `abandonment` and `privacy_requests`. Vitest: `packages/core/src/payments`, the routes and the worker loop, against an in-memory stand-in. Playwright: `payments.spec.ts`, with a stand-in payment page, and `payments-staff.spec.ts` for the staff's pages. Through PostgREST: `payments-replay.int.test.ts` and `reconcile.int.test.ts` (`vitest.flows.config.ts`); both need Docker, so they run in CI only.

## Seats and payment races (R2-M9)

**What is built.** Every seat is a row in `app.seat_allocations`: held by an offer, allocated by a payment, or released with a reason. That table alone says how many seats of a cell are taken; an application's status frees nothing. A payment of the admission fee confirms the seat it was paid for. If the hold ran out and a seat is still free, the late payment takes it. If the seat is still free but the person has said yes to another one since, the late payment pays that other one. If none is free, the whole amount goes back and the person goes to the front of that waitlist. The worker releases holds that ran out and offers freed seats to the next person every minute, and checks seats against payments once a day, from 02:00 India time.

**Nothing makes an offer yet.** Offers, their letters and their screens come with R2-M10, which calls the functions below. Until then the Seat Matrix shows every seat as left.

**Rules that hold everywhere.**
- A hold lasts as long as its offer. The checkout opens only while the hold is valid, and a payment begun just before the end has one grace of 15 minutes. The gateway is never told a time.
- One person has one seat in an intake, across all their applications, and at most one better one on hold (setting `one_seat_per_applicant`). Taking the better one gives the old one back in the same moment; letting it run out keeps the old one.
- An upgrade that costs more asks for the difference; one that costs less returns it.
- Over-offering is off and the database refuses to switch it on.
- A freed seat goes first to somebody who paid and lost the last seat, then by rank, and never while somebody on the published list still has it coming.
- Every function takes its locks in the order written at the top of `20270102200100_seat_functions.sql`. Keep to it: another order deadlocks with a payment or with publishing a list.

| What | Where |
|---|---|
| Tables | `supabase/migrations/20270102200000_seat_tables.sql` |
| Offers, holds, confirming, releasing, the waitlist, expiry | `supabase/migrations/20270102200100_seat_functions.sql` |
| Payments wired to seats; the nightly seat check; the message | `supabase/migrations/20270102210000` to `20270102210200` |
| The minute job and the nightly check | `apps/worker/src/seats.ts` |

**Tests.** pgTAP: `seat_lifecycle`, `one_seat_per_applicant`, `over_offer_locked`, `seat_payments`, `seat_invariants`. Vitest: `apps/worker/src/seats.test.ts`. With real parallel sessions: `seat-race.int.test.ts`, `late-capture.int.test.ts` and `webhook-replay.int.test.ts` in `apps/worker/test` (`vitest.flows.config.ts`); they need Docker, so CI runs them.

## Marketing roles, Templates and Communications (R3-M3)

**Roles.** The marketing manager (MKM) and the marketing executive (MKE) hold the grants of blueprint 4.3: they read every lead with the contact masked, add, import and export them (masked), write templates and read the college's totals. They read no full contact, category, disability, date of birth, note, follow-up, document, application or payment, and send nothing to a person. `marketing_roles.test.sql` asks for each of these as both roles.

**Templates.** One page per text under Templates, one line per language. A text moves like this:

| State | What it means | Who moves it on |
|---|---|---|
| Draft | being written, off | the executive, the manager and the administrator write it |
| Submitted | handed in on the DLT portal or to Meta, words fixed | the manager or the administrator |
| Approved | can be chosen when sending | the manager or the administrator; an SMS needs its DLT template id, header and class, a WhatsApp text its name in Meta |
| Refused | with the reason, back to whoever corrects it | the manager or the administrator |
| Paused | Meta paused a WhatsApp text | the manager or the administrator |

- An email text has no portal: it goes from draft to approved.
- New Age sends nothing to a portal. The page records what a person did there, and a DLT id is checked for its shape only.
- The words of a submitted or approved text never change in place. Put it back to draft, which switches it off and clears its DLT id, or write a new one.
- Only an approved text leaves. Every path that sends asks `app.template_registered`, when a message is queued and again as it goes. Consent, STOP, age, restriction and freeze are asked as before.
- The sign-in code and the breach notice texts are changed by the administrator only.

**Asking for documents (R2-M5) needs a text.** None is seeded. Under Templates choose New template, Service, and the use "Asking for documents"; write a text without values that says to sign in at the address the form shows; submit it on the portal; then record the approval. The unfinished application reminder is added the same way.

**Communications** (`/staff/communications`), the first page of both marketing roles. Per channel for a period and the one before it: sent, delivered, no delivery report yet, read, people who replied within 72 hours, failed with the three most common reasons, stopped marketing messages, and SMS refused for the template; and the median time to the first answer on WhatsApp.

- `api.communications` returns counts only. Profiles that are deleted, restricted or frozen are left out, as on the Overview.
- Sent and Failed count messages a provider was given. One that our own checks stopped (no consent, do-not-disturb, an unregistered text) is in neither, and the page says so. The codes of those checks are listed by name in the function: a new one in `packages/core/src/messaging/send.ts` or `render.ts` goes on that list too.
- Not measured, and said so instead of showing 0: email opens, replies by email, SMS reads.
- The answer time ends at our first answer by the inbox's rules: a message or a logged call, in the thread or on the lead's page. A thread staff cannot answer (a number without a profile) is not waiting. It counts round the clock, because the product has no working hours.
- People who replied: a person whose message failed is not counted.

**Code.** `20270101200000` to `20270101220000`; `apps/web/app/staff/setup/templates`, `apps/web/app/staff/communications`. **Tests.** pgTAP: `rls_matrix_r3`, `marketing_roles`, `template_approval`, `communications`. Playwright: `templates-manager.spec.ts`, `messaging.spec.ts`, `communications.spec.ts`, `imports.spec.ts` on the fake backend.

## Campaigns (R3-M4)

A campaign is a saved view, one approved marketing text and a time. The marketing executive or the manager drafts it under Campaigns (`/staff/campaigns`); only the manager can test, send or stop it. The screens show counts and never a name, a number or a reference.

**Who it reaches.** The draft page starts from everybody in the saved view and takes people off line by line: under 18 or no date of birth, no consent for marketing on this channel, a consent given for another number, withdrew or wrote STOP, marketing blocked, no number or address, an open handover at 18, a profile that is closed, a second profile on the same number. What is left is the audience. Restricted, frozen and deleted profiles are not in the view at all.

**How it leaves.** Sending writes one row per person in the same queue every message uses, and nothing else. `app.queued_send_block_reason` decides, once in each messaging cycle while a message waits and again as it goes: the same check as for every other message, and for a campaign also these reasons to refuse:

| Code | When |
|---|---|
| `campaign_stopped` | the manager stopped the campaign |
| `template_changed` | the text is not the one the campaign was sent with |
| `too_late` | it still waits three days after its time |
| `handover_open`, `lead_unavailable`, `withdrawn` | `app.outreach_allowed` says no, or the last answer on that number was a withdrawal |

- So somebody who withdraws, writes STOP, or is restricted or frozen after the campaign was sent gets nothing more of it.
- An SMS text needs its DLT id, header and class. The do-not-disturb register is asked as each SMS leaves, so the audience cannot show it beforehand; the campaign page counts those people afterwards.
- Campaign messages leave after every other message, 20 a minute, between 9:00 and 21:00 India time. At most 10,000 wait at once. A view with more than 20,000 people who might be written to is not counted: the page asks for a narrower one.
- While `MESSAGING_PROVIDER` is off a campaign can be drafted, and neither tested nor sent: it is sent only once, and its messages would wait for ever.
- A large send takes the row of every profile in its audience before it writes, and gives up after a fifth of a second of waiting for a lock: somebody saving one of those profiles never loses what they typed, and the manager presses again. Stop passes over the messages a worker holds.
- A campaign message is the system's, not a counsellor's contact: the enquiry still counts as not contacted.
- A campaign keeps a copy of the view's filters and of the text, so a view or text changed later does not change what was sent.
- Not measured, and said so instead of showing 0: enquiries and applications that came from a campaign, clicks, replies by email.

**Code.** `20270102100000` and `20270102110000`; `apps/web/app/staff/campaigns`. **Tests.** pgTAP: `campaign_audience`, `campaign_send`. Through PostgREST: `campaign-send.int.test.ts` (`vitest.flows.config.ts`, needs Docker, so CI only). Playwright: `campaigns.spec.ts` on the fake backend.
