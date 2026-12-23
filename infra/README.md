# Infrastructure (R1-M1)

One AWS CDK module stands up a college in Mumbai (ap-south-1) and locks down production access. Runbooks: `infra/runbooks/` (break-glass and the drill, production deploys, Supabase). Plans: `plan/blueprint.md` 1.1, 1.3, 2.1, risk 10.6; `plan/roadmap.md` R1-M1.

Nothing here has touched AWS. There is no AWS account yet, so every check that needs one is listed under "Runs only after AWS access exists" below, and each of those is skipped, never passed, until then.

## Stacks

| Stack | Count | Holds |
|---|---|---|
| `newage-platform-<env>` | one per environment | VPC (two zones, NAT, S3 gateway endpoint) and the ECR image registry |
| `newage-baseline-<account>` | one per AWS account | CloudTrail kept 365 days, the break-glass role, alarms for break-glass use and for any IAM user or access key |
| `newage-<college>-<env>` | one per college per environment | Everything in the table below |

Environments: `preview` (one shared stack on synthetic data), `staging` (production's config, separate keys), `production`.

## Per-college resource set

A college stack has exactly this set of CloudFormation resources, in every environment. `infra/test/infra-plan.test.ts` plans a fake second college with no AWS credentials and fails if the plan differs from this table.

<!-- resource-set:start -->
| CloudFormation type | Count |
|---|---|
| AWS::CloudFront::Distribution | 1 |
| AWS::CloudWatch::Alarm | 2 |
| AWS::EC2::SecurityGroup | 3 |
| AWS::EC2::SecurityGroupEgress | 1 |
| AWS::EC2::SecurityGroupIngress | 1 |
| AWS::ECS::Cluster | 1 |
| AWS::ECS::Service | 2 |
| AWS::ECS::TaskDefinition | 2 |
| AWS::ElasticLoadBalancingV2::Listener | 1 |
| AWS::ElasticLoadBalancingV2::ListenerRule | 1 |
| AWS::ElasticLoadBalancingV2::LoadBalancer | 1 |
| AWS::ElasticLoadBalancingV2::TargetGroup | 1 |
| AWS::IAM::Policy | 6 |
| AWS::IAM::Role | 6 |
| AWS::KMS::Alias | 1 |
| AWS::KMS::Key | 1 |
| AWS::KinesisFirehose::DeliveryStream | 1 |
| AWS::Logs::LogGroup | 3 |
| AWS::Logs::LogStream | 1 |
| AWS::Logs::MetricFilter | 4 |
| AWS::Logs::SubscriptionFilter | 2 |
| AWS::S3::Bucket | 3 |
| AWS::S3::BucketPolicy | 3 |
| AWS::SES::ConfigurationSet | 1 |
| AWS::SES::EmailIdentity | 1 |
<!-- resource-set:end -->

In words: web and worker on ECS Fargate from one image; an internet-facing ALB that answers 403 to anything without CloudFront's secret header; CloudFront in front; a documents bucket (SSE-KMS with the college's own key, `quarantine/` and `documents/` prefixes, erasable) and a separate Object Lock bucket for audit logs; SES in ap-south-1 with DKIM; web and worker log groups kept 365 days, every line also archived to a log archive bucket (S3, the college key, expires after 365 days) through a Firehose stream, an alarm on error lines that notifies the account's `newage-alerts` topic, and a one-minute alarm on audit alerts (an `audit.alert` line from the worker's alert watcher) to the same topic; the roles are execution, web, worker and the two that move logs (the Firehose delivery role and the role CloudWatch Logs uses to put on the stream). A college that sets `errorsDomain` also gets its own error tracker (GlitchTip) with its own database: `infra/src/glitchtip.ts`, not part of this table because the fake colleges leave it off. Not verified: no part of this has been through CloudFormation. Only the worker may call Bedrock, only on `in.anthropic.claude-sonnet-5`, and every role has an explicit deny for Bedrock outside ap-south-1 and ap-south-2.

## Adding a college

1. Copy `infra/colleges/_example.json` to `infra/colleges/<id>.json` and fill it in. The file name is the college id. Besides the addresses and certificates it takes what the app shows and needs, none of it secret:
   - `seal` (1 to 4 characters, in the page header) and, if there is one, `nameHi`.
   - `dpo`: the Data Protection Officer's `name`, and an `email`, a `phone` or both. `admissions` (optional): the office's `phone` and `email`.
   - `turnstileSiteKey`: the public half of the college's Cloudflare Turnstile widget.
   - `sms`: `senderId`, `templateId`, `templateText` (exactly one `{#var#}`) and `gatewayUrl` (https), all four or none. Production is refused without it. Until the college has its DLT registration, leave `production` out of `deployTo`: one refused stack stops the whole plan, staging with it. Without `sms`, no sign-in code goes by SMS.
   - `vapidPublicKey` (optional): the public half of the Web Push key pair, for staff reminders.
2. Add the college's origin secret (32 or more random characters) to `ORIGIN_VERIFY_SECRETS` and its secrets to `APP_SECRETS_JSON`, in each GitHub environment it deploys to (shapes in `infra/runbooks/production-deploy.md`).
3. Merge. CI plans it, the staging deploy applies it.

Inputs a person supplies once per college, because they depend on the college's own domain: an ACM certificate in ap-south-1 for the origin hostname, optionally one in us-east-1 for the public hostname (CloudFront only reads certificates there), and the DNS records the stack prints as outputs (CloudFront name, ALB name, three SES DKIM records).

## Offline checks (run on every pull request)

| Check | Where | What it proves |
|---|---|---|
| `infra/test/infra-plan.test.ts` | `unit` job | A fake second college plans to exactly the table above, in every environment, with no credentials, no context lookup and no parameter that needs a person |
| `infra/test/settings-drift.test.ts` | `unit` job | The settings the stack gives web and worker on staging and production satisfy the app's own readers, every setting name the source reads is given to the service that reads it (or is a listed exception with its reason), and no secret is a plain value. Plan only |
| `infra/test/observability.test.ts` | `unit` job | The log archive (private, college key, expires at 365 days), the Firehose stream and subscription filters that fill it, the error-line alarm into `newage-alerts`, the log drain token as an app secret key, and the optional GlitchTip service (private encrypted database, no registration, 365 day event life, only its own host name routed). Plan only: nothing has been through CloudFormation |
| `infra/test/college-stack.test.ts`, `baseline-stack.test.ts` | `unit` job | Encryption, private buckets, Object Lock 365 days, TLS-only, 365 day logs, Bedrock only for the worker and only on the India profile, caching rules, break-glass limits |
| `pnpm infra:synth` then `pnpm lint:infra` | `infra` job | The synthesized templates have no IAM user or key, no public bucket, no log group under 365 days, no log archive bucket that expires at any other number of days, no wildcard action, no administrator role outside break-glass. Proven to fail by five bad fixtures |
| `pnpm lint:workflows` | `workflow-lint` job | The production deploy: manual trigger only, a guard job, the `production` environment, main only, OIDC, no stored AWS keys. Every workflow: a job that assumes an AWS role names its `environment:`, because each role trusts one environment only. Proven to fail by eight bad fixtures |
| `ci/src/deploy-guard.test.ts` | `unit` job | The guard refuses non-main refs, a missing or failed `master-reviewer` status, a `ci-pass` that is not green, and a missing AWS role |
| `infra/test/live-logic.test.ts` | `unit` job | The logic of the live checks, against invented answers. It says nothing about a real account |
| `infra/test/bootstrap.test.ts` | `unit` job | Both bootstrap templates trust one repository and one environment, with no branch wildcard. The audit role can only Get, List or Describe, and grants exactly the actions `infra/src/live/account-checks.ts` calls |
| `infra/test/live-workflow.test.ts` | `unit` job | `live-checks.yml` runs in the environment it is asked to check, assumes the audit role and never a deploy role, runs only the two live files it can feed, and sets every variable those files read |

To plan by hand: `pnpm infra:synth` writes templates to `infra/cdk.out`. It needs no network.

## Runs only after AWS access exists

These are written and wired in, and they are SKIPPED, not passed, until the account exists. A skipped test is reported as skipped by Vitest and does not count toward the zero-test guard. `LIVE_AWS=1` is the opt-in; `REQUIRE_LIVE_AWS=1` turns a missing credential into a failure, so a live run cannot go green by skipping. `infra/test/live-gate.test.ts` fails if a live file registers a test outside the gate or is missing from this table.

`.github/workflows/live-checks.yml` runs two of the six files, the two it can give every input they read. It runs inside the GitHub environment you pick (`staging` or `production`) and assumes the read-only audit role `infra/bootstrap/github-audit-role.yaml` through the variable `AWS_AUDIT_ROLE_ARN`, never a deploy role. The role trusts that one environment, which is why the job must name it (the `oidc-needs-environment` lint rule). `AWS_AUDIT_ROLE_ARN` and `EDGE_BASE_URL` are variables of each GitHub environment, so staging and production each hold their own. The other four files are run by hand (`infra/runbooks/production-deploy.md`, "Live checks"), because the workflow cannot give them what they need. `infra/test/live-workflow.test.ts` pins all of this.

| File | Roadmap acceptance it carries | Run by | Needs |
|---|---|---|---|
| `infra/test/live/edge-cache.int.test.ts` | `/api/*` and signed-in HTML are `no-store, private` and a CloudFront miss; `/_next/static/*` is cached | `live-checks.yml` | The environment deployed; `EDGE_BASE_URL`. Calls no AWS API, only the CloudFront URL. The signed-in case is not run: see below |
| `infra/test/live/account-checks.int.test.ts` | Zero IAM users in the production account; CloudTrail and log retention report 365 days | `live-checks.yml` | The audit role in that account. Also `pnpm --filter @newage/infra check:account` |
| `infra/test/live/audit-ship.int.test.ts` | The daily audit object exists in the bucket under a retention lock; a delete attempt fails (R1-M4) | by hand | Write access to the audit bucket, `AUDIT_BUCKET`; the daily job (`shipAudit` in `packages/core/src/audit/ship.ts`) deployed and run once. Its last case puts a locked object, so it refuses a production (compliance) bucket. The shipper itself is tested against an in-memory bucket; this file is what holds that stand-in to the real S3 behaviour |
| `infra/test/live/bedrock-smoke.int.test.ts` | A completion on the India profile from the staging worker; the request log shows ap-south-1 | by hand | Bedrock model access in ap-south-1, and the staging worker's role (the audit role holds no Bedrock permission). Also `pnpm --filter @newage/infra check:bedrock` |
| `infra/test/live/break-glass-drill.int.test.ts` | Sealed account used 10 minutes by two people, a written reason, an entry in the break-glass log, pgaudit lines in CloudWatch | by hand | A person runs `infra/runbooks/break-glass.md` with the college's second person; `DRILL_TICKET`, `TRAIL_LOG_GROUP`, `PGAUDIT_LOG_GROUP`. pgaudit lines also need the Postgres log drain, which is R1-M2 |
| `infra/test/live/supabase-org.int.test.ts` | Production org has the one break-glass owner and no other member | by hand | Supabase org, `LIVE_SUPABASE=1`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROD_ORG_SLUG` |

**The signed-in half of the edge cache check stays open.** The roadmap asks that signed-in HTML is `no-store, private` and a CloudFront miss. There is no sign-in until a later milestone, so there is no session cookie to send. The case in `edge-cache.int.test.ts` only runs when `EDGE_SIGNED_IN_COOKIE` holds a staging session cookie; `live-checks.yml` does not set it, so the case is reported skipped on every run. Until sign-in exists and that cookie is wired in, only the anonymous half is proven: `/api/health` and the home page HTML are `no-store, private` and never a cache hit, and a `/_next/static` asset is cached. Do not read a green live run as covering signed-in pages.

Also not exercised by any test, because each needs AWS, Docker or GitHub settings that do not exist yet:

- `cdk deploy` itself. The templates are checked against our rules, not against CloudFormation's own validation, so a property CloudFormation rejects shows up only at the first deploy.
- The Dockerfile build and the container start commands.
- `infra/scripts/deploy-env.sh` end to end, including `supabase db push` and `infra/supabase/production-pgaudit.sql`.
- The GitHub `production` environment's required reviewer and main-only branch rule (repository settings; steps in `infra/runbooks/production-deploy.md`).
- Bedrock model access, and the exact model id (`anthropic.claude-sonnet-5*` in the IAM policy is a guess until the smoke runs).

## Production deploys

`.github/workflows/deploy-production.yml` is manual only. It runs three gates in order and fails, never skips, at any of them:

1. `guard` (`ci/src/deploy-guard.ts`): the ref is `refs/heads/main`; the head SHA has a `master-reviewer` commit status of `success`; `ci.yml` has run on it and every one of its runs completed with success (a run is green only when its `ci-pass` job is, and a rerun in progress is not completed); the repository variable `AWS_DEPLOY_ROLE_ARN` is set. With no AWS configured the run fails here, before anyone is asked to approve.
2. The `production` environment: Abhinav is the required reviewer, and the environment only deploys from `main`.
3. `deploy`: assumes the AWS role through OIDC (no stored keys) and runs `infra/scripts/deploy-env.sh production`.

Merges to `main` deploy staging (`deploy-staging.yml`); a same-repository pull request deploys the shared preview (`deploy-preview.yml`). Both do nothing, and print a warning, until their AWS role variable is set.

The live checks (`live-checks.yml`) are manual too, and read-only. A production run is held for the `production` environment's approval and runs from `main` only, like a deploy, because the audit role trusts the environment and not a branch.

## Supabase tiers

`infra/src/supabase-environments.ts` states what the three tiers must look like and `infra/test/supabase-environments.test.ts` pins it. Projects and orgs are created by hand once (`infra/runbooks/supabase.md`); no workflow or script creates one.

| Tier | Projects | Data | Notes |
|---|---|---|---|
| preview | one shared project | synthetic, 1,000 leads | wiped nightly 02:00 IST by `preview-reset.yml` |
| staging | one shared project | synthetic, 50,000 leads | the 50k load waits for the `leads` table (R1-M3) |
| production | one per college, in its own org | real | one owner (the break-glass account), no other member, pgaudit, migrations from CI only |
