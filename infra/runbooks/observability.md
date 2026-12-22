# Logs, errors and analytics (R1-M2)

Everything here stays in ap-south-1 and carries ids, never a name, a phone, an email, a date of birth, a message or a token. Nothing in this runbook has been done yet: no AWS account, no Supabase Pro project, no GlitchTip and no analytics server exist. The code and the plan are tested offline against fakes; the first staging deploy is where each "Check" below is run for the first time.

## What goes where

| What | Written by | Lands in | Kept |
|---|---|---|---|
| App log lines and spans (one JSON object per line, ids only) | `packages/core/src/observability/logger.ts`, `trace.ts` | CloudWatch group `/newage/<college>-<env>/web` and `/worker`, then every line to the log archive bucket | 365 days in the group, 365 days in the bucket, then purged |
| Supabase Auth, API and Postgres (pgaudit) logs | the log drain, then `app/api/v1/hooks/supabase-logs` | the same web group, as `service: collector` lines | as above |
| Errors from web, worker and browser | the Sentry SDK, scrubbed by `sentry.ts` | the college's GlitchTip, and an `error.reported` line with its `eventId` in the group | 365 days (`GLITCHTIP_MAX_EVENT_LIFE_DAYS`) |
| Staff page analytics | the web server (`lib/analytics.ts`), never the browser | the college's own PostHog or Umami | the analytics server's own setting |
| Public page counts | `public-counts.ts`, as `public.page_counts` lines | the web group | as the group |

A log line can only carry fields from the closed list in `logger.ts`, each in its shape (an id field takes an id, a count takes a number no phone fits). There is no free-text field. A new field is a code change, reviewed.

## Supabase log drain (per college project)

Needs the Supabase Pro plan (`infra/runbooks/supabase.md`). In the project's dashboard add a drain of type HTTP (generic webhook) with the address `https://<college domain>/api/v1/hooks/supabase-logs`, the header `Authorization: Bearer <LOG_DRAIN_TOKEN>` (the same value as the college's app secret), gzip on, and sources Auth, API gateway and Postgres. pgaudit lines come from `infra/supabase/production-pgaudit.sql`.

Check, five minutes after a sign-in on staging: in CloudWatch Logs Insights on the web group, `fields @timestamp, event, status | filter event like /^supabase/ | sort @timestamp desc | limit 20` shows `supabase.auth.login`. Not verified: the roadmap target is five minutes, and the payload shapes the parser reads were written from Supabase's documentation, not from a live drain. A shape it does not know arrives as `supabase.event` with no detail, so look for those first.

Source IP addresses are dropped by the collector (they are personal data). CERT-In asks for them; whether Supabase's own retention covers that, or the collector should keep them, is a question for the lawyer (plan/followups.md, R1-M2).

## GlitchTip (per college, optional)

Set `errorsDomain` in `infra/colleges/<id>.json`, make the ALB certificate cover that name, and point the name at the `ErrorsTarget` output (CNAME). After the first deploy:

1. Open `https://<errorsDomain>`, create the one administrator, turn on MFA for it, create the organisation and a project `web`. Invite the owner and the DPO.
2. Copy the project's DSN into `errorsDsn` in the college file, and redeploy: the web and worker services get `GLITCHTIP_DSN`, and the browser asks `GET /api/v1/error-tracking` for the public address once, after its first error (the page carries no tag, so it stays static).
3. Things this plan guessed and the first deploy must confirm: the image tag (`GLITCHTIP_IMAGE` in `infra/src/glitchtip.ts` is a major-version guess), the settings names (`DATABASE_*`, `SERVER_ROLE`, `GLITCHTIP_MAX_EVENT_LIFE_DAYS`, `ENABLE_USER_REGISTRATION`), the health path `/_health/`, and that one container runs web and worker. Docker Hub pulls from the NAT address can be rate limited: mirror the image into the environment's ECR when that happens.
4. The administrator page is reachable from the internet behind a login, with registration off. Add an IP allow list or SSO when the college wants it.

Demo (roadmap R1-M2): on staging, throw an error from a test route; open it in GlitchTip and note its event id; in Logs Insights run `fields @timestamp, event, requestId | filter eventId = "<event id>"` to see the matching `error.reported` line. For an error with no tracker the line still exists, with the error class and code and no event id.

## Analytics

**The pilot runs with no analytics** (decision L21, `plan/decisions.md`). Every task is deployed with `ANALYTICS_PROVIDER=none`, no `ANALYTICS_URL`, no `ANALYTICS_KEY`, and no analytics service exists in `infra`. Nothing is sent from the browser, and no staff page view leaves the server.

**When a college wants visitor numbers, the chosen tool is Umami**, self-hosted in ap-south-1 (one small service and one small Postgres, both inside the college's own account). PostHog was set aside: self-hosting it at our scale is unverified (blueprint 9.4). To turn Umami on:

1. Deploy Umami and its database in ap-south-1 (a new construct beside `glitchtip.ts`; none exists yet), and create a website in it.
2. Set `ANALYTICS_PROVIDER` to `umami` in `infra/src/service.ts`, and give both services `ANALYTICS_URL` (https, on the college's own host: the code refuses a vendor cloud address) and `ANALYTICS_KEY` (the Umami website id). `infra/test/observability.test.ts` ("analytics for the pilot") then needs its expectation changed in the same commit.
3. The code path and its tests already exist (`packages/core/src/observability/analytics.ts`, `analytics.test.ts`, `e2e/analytics-guard.spec.ts`). Only the staff pages in `ALLOWED_STAFF_ROUTES` are tracked, and never anything under `NEVER_TRACK` (the public enquiry, the parent's pages, the account page, lead and profile pages).

Public page totals: Logs Insights, `filter event = "public.page_counts" | stats sum(count) by route`. Each web task writes its own counts every five minutes, so a task that stops loses up to five minutes of its count.

## On-call

The alarm `<college>-<env>` error lines (5 or more `level: error` lines in five minutes in the web and worker groups) notifies the SNS topic `newage-alerts` of the account: the owner and the college DPO (`breakGlassNotifyEmails`), the same two people as the break-glass alerts. The threshold is a first guess: tune `ERROR_LINES_ALARM_THRESHOLD` in `infra/src/observability.ts` against real traffic. When it fires: open GlitchTip for the newest events, take an event's id to the matching line, then the `requestId` to everything that request logged.

### Audit alerts (R1-M13)

A second alarm, `AuditAlertsAlarm`, fires on one line in a minute and notifies the same topic. The database writes an alert row to the audit log when the hash chain breaks (`chain_broken`), a person passes the reveal limit (`reveal_limit`), refused access floods (`access_denied_flood`), a breach is opened in the Breach Register (`breach_opened`), or a break-glass session is recorded (`break_glass`). The worker reads `api.svc_recent_alerts` every minute (`apps/worker/src/audit-alerts.ts`) and writes one line `audit.alert` with a `alertKind` for each; the metric filter counts those lines. The line carries the kind and nothing else, so open the Audit Log page, filter by action "alert" (or "privileged read" and kind "break_glass"), and read the row. One kind has no row: `ship_failed`, written by the worker's daily audit shipment (`apps/worker/src/audit-ship.ts`) when it could not copy the log to the Object Lock bucket. The `audit_ship.failed` line beside it names the error class, and the worker tries again within the hour.

A rehearsal is logged as `audit.drill` and is not counted: opening a breach with the "this is a drill" box ticked exercises the path up to the worker, and the tabletop drill (`breach-drill.md`) asks for one real alarm as well, by opening a non-drill incident marked closed at once in a test project, so the notification itself is seen to arrive.

If the alarm does not fire after an alert row exists: the worker is not running or has no `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (`audit-alerts.failed` lines say so), or the topic has no subscribers.

## Checks

- Every `/newage/` log group and every log archive bucket keeps 365 days: `pnpm --filter @newage/infra check:account` (against a real account), and offline `pnpm infra:synth` then `pnpm lint:infra`, which fails on an archive bucket that expires at any other number.
- Error events carry no request body and no local variables: `packages/core/src/observability/glitchtip-event.int.test.ts` (web, worker, browser) and `apps/web/e2e/glitchtip-browser.spec.ts`.
- Analytics: `apps/web/e2e/analytics-guard.spec.ts`.
