# Production deploys

`.github/workflows/deploy-production.yml` deploys production. It is manual, and it fails (never skips) unless all three gates pass.

Not yet run: there is no AWS account. Steps 1 to 4 below are one-time setup.

## One-time setup

1. **AWS accounts.** One production account. One non-production account for staging and preview. Sign in only through IAM Identity Center. Create no IAM user.
2. **Bootstrap each account** from an SSO administrator session, once: `pnpm --filter @newage/infra exec cdk bootstrap aws://<account>/ap-south-1`, then deploy `infra/bootstrap/github-deploy-role.yaml` (the command is at the top of that file) once per environment.
3. **Repository variables** (Settings, Secrets and variables, Actions, Variables): `AWS_DEPLOY_ROLE_ARN` (production role), `AWS_STAGING_ROLE_ARN`, `AWS_PREVIEW_ROLE_ARN`, `EDGE_BASE_URL` (staging CloudFront URL, for the live checks). Until `AWS_DEPLOY_ROLE_ARN` is set, the production guard fails with "AWS is not configured".
4. **GitHub environments.** `production`: required reviewer Abhinav, deployment branches limited to `main`, secrets `APP_SECRETS_JSON` and `ORIGIN_VERIFY_SECRETS`. `staging` and `preview`: their own secrets of the same names, and for `preview` also `PREVIEW_DATABASE_URL`. Never put production secrets in the repository or in a non-production environment.
5. **Environment files.** Add `infra/environments.json` (account id, environment name and the two alert addresses, owner and college DPO, per environment) and one `infra/colleges/<id>.json` per college. A deploy with no `environments.json` stops with "stack is not in the plan" instead of deploying nothing.

Secret shapes:

- `APP_SECRETS_JSON`: `{"<college id>": {"SUPABASE_URL": "...", "SUPABASE_ANON_KEY": "...", "SUPABASE_SERVICE_ROLE_KEY": "...", "DATABASE_URL": "..."}}`
- `ORIGIN_VERIFY_SECRETS`: `{"<college id>": "<32 or more random characters>"}`

## Each production deploy

1. The change is merged to `main` after a `master-reviewer` PASS and Abhinav's approval of the merge.
2. Record the reviewer's PASS on the exact head commit of `main`. The deploy checks the commit status, so record it on the full SHA:
   ```
   gh api -X POST repos/<owner>/<repo>/statuses/<full 40 character sha> -f state=success -f context=master-reviewer -f description="PASS"
   ```
   Do this only after the reviewer's PASS for that SHA. A later `failure` status on the same SHA cancels it.
3. Actions, Deploy production, Run workflow, branch `main`.
4. `guard` runs. Fix whatever it names.
5. Abhinav approves the `production` environment deployment.
6. `deploy` runs `infra/scripts/deploy-env.sh production`: platform and baseline stacks, image build and push, app secrets, college stacks, migrations, pgaudit.

## What stops a bad deploy

| Attempt | Stopped by |
|---|---|
| Run from a branch or tag | `guard` (ref must be `refs/heads/main`) and the deploy job's own `if`; the environment's branch rule |
| Head commit not reviewed, or reviewed then failed | `guard` (needs the newest `master-reviewer` status to be `success`) |
| No AWS configured | `guard` (empty `AWS_DEPLOY_ROLE_ARN`); the deploy job could not assume a role either |
| Nobody approved | The `production` environment holds the deploy job until the required reviewer approves |
| Edit the workflow to drop a gate | `pnpm lint:workflows` in CI, proven to fail on seven bad copies |
