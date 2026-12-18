# Progress

## R1-M3 RBAC, RLS and the pgTAP harness (branch `r1-m3-rbac`)

Built: `rbac.yaml` as the single source; generators for the SQL seed, the pgTAP matrix and the nav config; the `app` schema (all R1 tables, forced RLS, owned by `app_owner`); identity and permission functions; per-table policies; the `api` surface (`whoami`, `list_leads`) as the only exposed schema; pgTAP tests (`rls_matrix_r1`, `mfa_gate`, `is_adult`, `tenant_guard`, `role_change`, `app_foundation`); CI jobs `rbac-drift` and `postgrest-probe`, each with a selftest case.

Verified locally: unit suite, lint, typecheck, migration lint, selftest, `rbac:check`, and every pgTAP file on a throwaway PostgreSQL 18 that emulates the Supabase roles (1,443 matrix assertions green; mutating a policy turns the matrix red).

Not run locally (no Docker): the real pgTAP run on the Supabase image, and the PostgREST probe. The first CI run on the branch is their first execution.

Decisions for the reviewer: tables live in `app` and only `api` functions are exposed, because the migration lint forbids client grants on P2 and P3 tables; helper functions are `security definer` owned by `postgres` and rely on it bypassing RLS; qualified grants in blueprint 4.3 are stored `limited` and open no rows yet; `memberships` has no `scope_type` column (scope comes from the role's permission rows); writes to `account_holders` and `account_profile_links` have no policy until a later milestone needs them.

## R1-M4 Audit log, field encryption and reveal (branch `r1-m4-audit`)

Built:
- `app.audit_log`: insert-only for every role, SHA-256 chained, assigned under one lock; row triggers on all 17 R1 tables (enabled always, so replica mode does not skip them); `app.verify_audit_chain(anchor)`.
- `app.reveal` and `api.reveal`: ciphertext only, permission, second factor, scope, reason, 30 a day with an alert.
- `access_denied` and `privileged_read` events: refused reveals, single-record P3 read, export, 401 and 403 at the HTTP layer, service and break-glass reads.
- `@newage/core/crypto`: envelope encryption with a per-college KMS data key, blind index, masks, a local key provider for tests that production refuses.
- `@newage/core/audit`: the hash in TypeScript, the daily shipper against an Object Lock store (in-memory stand-in tested; S3 adapter written, not run), the PostgREST source, the 401/403 wrapper.
- CI job `dump-scan` (seed through the product's encryption, dump the whole database, `ci/scan-dump.sh`), with a bad fixture and a selftest case.

Verified locally: pgTAP on a throwaway PostgreSQL 18 with a Supabase-like role bootstrap and a small pgTAP shim, every file green (1,852 assertions: matrix 1,539, audit_chain 69, reveal 61, access_denied 72, audit_ship 34, the R1-M3 files); the unit suite; typecheck; lint; migration lint; selftest; `rbac:check`; a stress of 8 parallel writers (1,600 rows, contiguous ids, chain verifies); the shipper run against the real database functions; the seeded dump scanned clean, and three plaintext mutants (bytes in `lead_contact`, a number in `phone_masked`, an email in an audit reason) each caught. Security checks were each shown red by a mutant.

Not run locally: the real pgTAP on the Supabase image (the first CI run is its first execution), the PostgREST int test `apps/worker/test/api-403.int.test.ts` (needs the `postgrest-probe` stack), the `dump-scan` job on the Supabase stack, and everything that needs an AWS account: the KMS and S3 adapters, `infra/test/live/audit-ship.int.test.ts`, the daily schedule.

Decisions for the reviewer: the reveal returns ciphertext and the app decrypts, so the database never holds a key; the shipper's tip is read from the bucket, not the database, because an attacker with database rights can delete `audit_shipped` rows; a refusal returns a code after writing its audit row instead of raising, because an exception rolls the row back; the log holds column names, never values. The forbidden-transition `access_denied` case cannot be tested until a transition exists (R2): `access_denied.test.sql` has a guard that every `api` function returning `granted = false` calls `app.audit_denied`. The `rbac.yaml` and its three generated files, and `live-workflow.test.ts`, may conflict with R1-M5.

R1-M4 fix round (review FIX on 75b8e2b): the 403 int test now filters on the `/api/v1/rpc/...` route the layer stores (and checks a forged `X-Forwarded-For` does not reach the row); the audit `ip` is the forwarded chain as received, capped at 200 characters, and the denied-access sink passes on only the one entry its own proxy added (`trustedHops`); `s3ObjectLockStore.latest()` takes only keys shaped like `objectKey()`, so a live-check object cannot become the shipper's tip. pgTAP on the throwaway PostgreSQL 18: 1,855 assertions (audit_chain 72). Main (3a63e16) merged with no conflicts.

## R1-M5 Staff and account-holder sign-in (branch `r1-m5-signin`)

Built: soft-deleted staff and account holders keep no access (follow-up 3 of the R1-M3 review); no one grants themselves a role, and a Director role needs a second approver (follow-up 2, implemented as the default pending the owner's confirmation); the Users and Roles api, the staff SSO claim and the OTP gate (limits, cooldown, lockout, tickets) in Postgres; the sign-in logic in `packages/core/src/auth` behind interfaces with fakes (OTP service, DLT SMS sender, Send SMS hook, Turnstile verifier, sessions, Supabase Auth client); the web pages and routes on the shared UI components (applicant OTP in English and Hindi, staff SSO and TOTP, Users and Roles, "Log out on this device", the session guard).

Verified locally: whole unit suite, typecheck, lint, migration lint, `rbac:check`, selftest, every pgTAP file on a throwaway PostgreSQL 18 (1,968 assertions, with mutants shown red for each security check), and Playwright at 390 and 1440 against a local fake backend.

Not verified: the real pgTAP run on the Supabase image, the PostgREST probe and `otp-rate-limit.int.test.ts` (no Docker here; the first CI run is their first execution), real Supabase Auth, Google or Entra sign-in, a DLT-registered template and SMS gateway, live Turnstile, `auth.mfa_factors` read permission on the real image, the hosted settings in the README, the forwarded-address behaviour behind CloudFront and the load balancer, and concurrency of the gate's advisory locks (pgTAP is a single session).

Decisions for the reviewer: the staff session defaults (30 minutes idle, 12 hours absolute) and the OTP limits are my own defaults, flagged for tuning; Entra's `email_verified` claim handling is unverified; the staff shell's search box posts to `/staff` and "Ask New Age" does nothing yet (both come with the shell); the applicant sign-in pages are dynamic, so their JavaScript budget is measured in `apps/web/e2e/applicant-bundle.spec.ts` instead of `pnpm budget:bundle`.
