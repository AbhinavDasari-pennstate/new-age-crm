# Production deploys

`.github/workflows/deploy-production.yml` deploys production. It is manual, and it fails (never skips) unless all three gates pass.

Not yet run: there is no AWS account. Steps 1 to 4 below are one-time setup.

## One-time setup

1. **AWS accounts.** One production account. One non-production account for staging and preview. Sign in only through IAM Identity Center. Create no IAM user.
2. **Bootstrap each account** from an SSO administrator session, once: `pnpm --filter @newage/infra exec cdk bootstrap aws://<account>/ap-south-1`, then deploy `infra/bootstrap/github-deploy-role.yaml` (the command is at the top of that file) once per environment. Then deploy `infra/bootstrap/github-audit-role.yaml` (command at the top of that file) once for `staging` and once for `production`, after the deploy role stack in the same account: it reuses the GitHub OIDC provider that stack creates, and it is read-only.
3. **GitHub environments.** `production`: required reviewer Abhinav, deployment branches limited to `main`, secrets `APP_SECRETS_JSON` and `ORIGIN_VERIFY_SECRETS`. `staging` and `preview`: their own secrets of the same names, and for `preview` also `PREVIEW_DATABASE_URL`. Never put production secrets in the repository or in a non-production environment. `staging` and `production` also each hold two environment variables for the live checks: `AWS_AUDIT_ROLE_ARN` (the `AuditRoleArn` output of that environment's audit role stack) and `EDGE_BASE_URL` (that environment's own CloudFront URL, never the other's).
4. **Repository variables** (Settings, Secrets and variables, Actions, Variables): `AWS_DEPLOY_ROLE_ARN` (production role), `AWS_STAGING_ROLE_ARN`, `AWS_PREVIEW_ROLE_ARN`. Until `AWS_DEPLOY_ROLE_ARN` is set, the production guard fails with "AWS is not configured". Set these only after step 3: GitHub creates a missing environment on first use with no protection rules, so a deploy dispatched before `production` exists would run without approval.
5. **Environment files.** Add `infra/environments.json` (account id, environment name and the two alert addresses, owner and college DPO, per environment) and one `infra/colleges/<id>.json` per college. A deploy with no `environments.json` stops with "stack is not in the plan" instead of deploying nothing.

Secret shapes:

- Set `APP_SECRETS_JSON` to `{"<college id>": {"SUPABASE_URL": "...", "SUPABASE_ANON_KEY": "...", "SUPABASE_SERVICE_ROLE_KEY": "...", "DATABASE_URL": "...", "LOG_DRAIN_TOKEN": "<32 or more random characters>", "SESSION_SECRET": "<32 or more random characters>"}}`. The Supabase log drain sends `LOG_DRAIN_TOKEN` (`infra/runbooks/observability.md`). Web and worker share the college's `SESSION_SECRET`. Keep it stable across deploys so existing withdrawal links still work.
- `ORIGIN_VERIFY_SECRETS`: `{"<college id>": "<32 or more random characters>"}`

## Each production deploy

1. The change is merged to `main` after a `master-reviewer` PASS and Abhinav's approval of the merge.
2. Record the reviewer's PASS on the exact head commit of `main`. The deploy checks the commit status, so record it on the full SHA:
   ```
   gh api -X POST repos/<owner>/<repo>/statuses/<full 40 character sha> -f state=success -f context=master-reviewer -f description="PASS"
   ```
   Do this only after the reviewer's PASS for that SHA. A later `failure` status on the same SHA cancels it.
3. Actions, Deploy production, Run workflow, branch `main`. Wait first for CI on that commit of `main` to finish: the guard refuses it until every run of `ci.yml` on that commit has completed with success. Re-run a failed job from the CI run; the guard refuses while the rerun is in progress, and its result replaces the old one.
4. `guard` runs. Fix whatever it names.
5. Abhinav approves the `production` environment deployment.
6. `deploy` runs `infra/scripts/deploy-env.sh production`: platform and baseline stacks, image build and push, app secrets, college stacks, migrations, pgaudit.

## Live checks

These need a real AWS account, so they run only after step 1 to 4 above, and each is reported skipped, never passed, until then. `infra/README.md` ("Runs only after AWS access exists") lists what each one proves.

**In the workflow.** Actions, Live AWS checks, Run workflow, pick `staging` or `production`. It runs `edge-cache` and `account-checks` only, in that GitHub environment, as the read-only audit role. A production run waits for Abhinav's approval of the `production` environment and must run from `main`, the same as a deploy. If `AWS_AUDIT_ROLE_ARN` or `EDGE_BASE_URL` is empty in that environment, the first step stops the run and names the missing variable.

**The signed-in half of the edge cache check is still open.** The workflow cannot test that signed-in pages are `no-store, private` and a CloudFront miss, because there is no sign-in until a later milestone and so no session cookie. The case runs only when `EDGE_SIGNED_IN_COOKIE` holds a staging session cookie; the workflow does not set it and the case shows as skipped. Add the cookie to the workflow, as an environment secret passed to the test step, in the milestone that adds sign-in, and then delete this paragraph.

**By hand.** The workflow cannot give these what they need, so a person runs each one, with `REQUIRE_LIVE_AWS=1` so that a missing input fails instead of skipping:

| Check | How |
|---|---|
| `supabase-org` | `infra/runbooks/supabase.md`: needs a Supabase access token for the break-glass owner. Never put that token in a workflow |
| `bedrock-smoke` | `LIVE_AWS=1 REQUIRE_LIVE_AWS=1 pnpm exec vitest run infra/test/live/bedrock-smoke.int.test.ts`, or `pnpm --filter @newage/infra check:bedrock`, signed in through SSO as the staging worker's role (the audit role holds no Bedrock permission) |
| `break-glass-drill` | `infra/runbooks/break-glass.md`: after the drill with the college's second person, with the ticket and the two log groups |

## What stops a bad deploy

| Attempt | Stopped by |
|---|---|
| Run from a branch or tag | `guard` (ref must be `refs/heads/main`) and the deploy job's own `if`; the environment's branch rule |
| Head commit not reviewed, or reviewed then failed | `guard` (needs the newest `master-reviewer` status to be `success`) |
| CI red, cancelled, still running or never run on the head commit | `guard` (needs at least one run of `ci.yml` on that SHA, and every one completed with `success`) |
| No AWS configured | `guard` (empty `AWS_DEPLOY_ROLE_ARN`); the deploy job could not assume a role either |
| Nobody approved | The `production` environment holds the deploy job until the required reviewer approves |
| Edit the workflow to drop a gate | `pnpm lint:workflows` in CI, proven to fail on eight bad copies |
