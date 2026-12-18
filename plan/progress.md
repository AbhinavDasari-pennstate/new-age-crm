# Progress

## R1-M3 RBAC, RLS and the pgTAP harness (branch `r1-m3-rbac`)

Built: `rbac.yaml` as the single source; generators for the SQL seed, the pgTAP matrix and the nav config; the `app` schema (all R1 tables, forced RLS, owned by `app_owner`); identity and permission functions; per-table policies; the `api` surface (`whoami`, `list_leads`) as the only exposed schema; pgTAP tests (`rls_matrix_r1`, `mfa_gate`, `is_adult`, `tenant_guard`, `role_change`, `app_foundation`); CI jobs `rbac-drift` and `postgrest-probe`, each with a selftest case.

Verified locally: unit suite, lint, typecheck, migration lint, selftest, `rbac:check`, and every pgTAP file on a throwaway PostgreSQL 18 that emulates the Supabase roles (1,443 matrix assertions green; mutating a policy turns the matrix red).

Not run locally (no Docker): the real pgTAP run on the Supabase image, and the PostgREST probe. The first CI run on the branch is their first execution.

Decisions for the reviewer: tables live in `app` and only `api` functions are exposed, because the migration lint forbids client grants on P2 and P3 tables; helper functions are `security definer` owned by `postgres` and rely on it bypassing RLS; qualified grants in blueprint 4.3 are stored `limited` and open no rows yet; `memberships` has no `scope_type` column (scope comes from the role's permission rows); writes to `account_holders` and `account_profile_links` have no policy until a later milestone needs them.

## R1-M5 Staff and account-holder sign-in (branch `r1-m5-signin`)

Built: soft-deleted staff and account holders keep no access (follow-up 3 of the R1-M3 review); no one grants themselves a role, and a Director role needs a second approver (follow-up 2, implemented as the default pending the owner's confirmation); the Users and Roles api, the staff SSO claim and the OTP gate (limits, cooldown, lockout, tickets) in Postgres; the sign-in logic in `packages/core/src/auth` behind interfaces with fakes (OTP service, DLT SMS sender, Send SMS hook, Turnstile verifier, sessions, Supabase Auth client); the web pages and routes on the shared UI components (applicant OTP in English and Hindi, staff SSO and TOTP, Users and Roles, "Log out on this device", the session guard).

Verified locally: whole unit suite, typecheck, lint, migration lint, `rbac:check`, selftest, every pgTAP file on a throwaway PostgreSQL 18 (1,968 assertions, with mutants shown red for each security check), and Playwright at 390 and 1440 against a local fake backend.

Not verified: the real pgTAP run on the Supabase image, the PostgREST probe and `otp-rate-limit.int.test.ts` (no Docker here; the first CI run is their first execution), real Supabase Auth, Google or Entra sign-in, a DLT-registered template and SMS gateway, live Turnstile, `auth.mfa_factors` read permission on the real image, the hosted settings in the README, the forwarded-address behaviour behind CloudFront and the load balancer, and concurrency of the gate's advisory locks (pgTAP is a single session).

Decisions for the reviewer: the staff session defaults (30 minutes idle, 12 hours absolute) and the OTP limits are my own defaults, flagged for tuning; Entra's `email_verified` claim handling is unverified; the staff shell's search box posts to `/staff` and "Ask New Age" does nothing yet (both come with the shell); the applicant sign-in pages are dynamic, so their JavaScript budget is measured in `apps/web/e2e/applicant-bundle.spec.ts` instead of `pnpm budget:bundle`.
