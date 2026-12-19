# Supabase organisations and projects

What the three tiers must look like is in `infra/src/supabase-environments.ts` and pinned by `infra/test/supabase-environments.test.ts`. Supabase organisations and projects are made by hand, once. No workflow creates a project.

Not yet done: no Supabase org exists and none has been created.

## Non-production org (`newage-nonprod`)

1. Create the org. Region for every project: South Asia (Mumbai), `ap-south-1`.
2. Project `newage-preview`: synthetic data only. Put its database URL in the GitHub `preview` environment as `PREVIEW_DATABASE_URL`. `preview-reset.yml` wipes and reseeds it at 02:00 IST every night.
3. Project `newage-staging`: synthetic data at production scale, 50,000 leads. The loader waits for the `leads` table (R1-M3). Same config as production, with its own keys.

## Production org (`newage-prod`)

1. Create the org with a dedicated break-glass account as its only owner. Enable a hardware key for that account. Seal its credentials as described in `infra/runbooks/break-glass.md`.
2. Add no one else. No developer, designer or support person is a member of the org or of any project in it. Check the member list after creating each project.
3. One project per college, named `newage-<college id>`, on the Pro plan (log drain needs it), region Mumbai.
4. Put each project's `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` and the `LOG_DRAIN_TOKEN` you make for its log drain into the GitHub `production` environment secret `APP_SECRETS_JSON` and nowhere else.
5. Log drain: after the first deploy, add the drain as `infra/runbooks/observability.md` says (Pro plan, one drain per project, pointing at the college's collector).
6. Migrations run only from `infra/scripts/deploy-env.sh`. `pgaudit` is enabled by `infra/supabase/production-pgaudit.sql` in the same run.

## Check

With a Supabase access token for the break-glass owner: `LIVE_SUPABASE=1 SUPABASE_ACCESS_TOKEN=... SUPABASE_PROD_ORG_SLUG=... pnpm exec vitest run infra/test/live/supabase-org.int.test.ts` confirms exactly one owner with MFA and no other member.
