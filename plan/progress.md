# Progress

## R1-M3 RBAC, RLS and the pgTAP harness (branch `r1-m3-rbac`)

Built: `rbac.yaml` as the single source; generators for the SQL seed, the pgTAP matrix and the nav config; the `app` schema (all R1 tables, forced RLS, owned by `app_owner`); identity and permission functions; per-table policies; the `api` surface (`whoami`, `list_leads`) as the only exposed schema; pgTAP tests (`rls_matrix_r1`, `mfa_gate`, `is_adult`, `tenant_guard`, `role_change`, `app_foundation`); CI jobs `rbac-drift` and `postgrest-probe`, each with a selftest case.

Verified locally: unit suite, lint, typecheck, migration lint, selftest, `rbac:check`, and every pgTAP file on a throwaway PostgreSQL 18 that emulates the Supabase roles (1,443 matrix assertions green; mutating a policy turns the matrix red).

Not run locally (no Docker): the real pgTAP run on the Supabase image, and the PostgREST probe. The first CI run on the branch is their first execution.

Decisions for the reviewer: tables live in `app` and only `api` functions are exposed, because the migration lint forbids client grants on P2 and P3 tables; helper functions are `security definer` owned by `postgres` and rely on it bypassing RLS; qualified grants in blueprint 4.3 are stored `limited` and open no rows yet; `memberships` has no `scope_type` column (scope comes from the role's permission rows); writes to `account_holders` and `account_profile_links` have no policy until a later milestone needs them.
