# New Age: execution roadmap (R1 to R5)

Version 2.2, 2026-12-18. Owner: Abhinav. Author: master-planner. Source: `plan/blueprint.md` v3.5 (section numbers below point there).

Version 2.2 changes (audit re-check 12:00, NA-M22, NA-M23): `concessions` leaves R2-M1 (back to R4-B); R2-M9 settles a full waiver as a checked zero-amount `waiver` payment, confirms on acceptance when the fee is already covered, keys `confirm_seat` on (application id, payment id), and skips applicants who already hold a Held row when offering or promoting.

Version 2.1 changes (audit re-check 11:56): upgrade keeps the old seat until the new one is confirmed and settlements include concessions (R2-M1, R2-M9); turning 18 by DigiLocker or staff recovery only, and staff-created leads bind by `enquiry_ref` plus OTP (R1-M7); unauthorised access measured by the per-role pgTAP suite on the deployed commit (R1-M15, section 5); R2 critical path 10 to 17 nights.

Version 2 changes:
1. All 13 gaps of version 1 resolved with Abhinav's decisions (section 7 now lists each decision).
2. Outside review applied: `seat_allocations` replaces seat holds (R2-M1, R2-M9); no reliance on a gateway expiry; over-offering off for the pilot; `enquiry_ref` in R1 (R1-M6, R1-M12); lawyer items 2 and 7 move to the R1 gate; turning 18 needs identity matching or staff-assisted recovery (R1-M7).
3. Sizing is now in agent nights, and code-complete and go-live are estimated separately (section 8). Go-live is bound by external gates, not by coding.

How to read this file:
- R1, R2 and R3 are broken into milestones a master-builder can pick up alone. R4 and R5 are coarse.
- Agent nights: how many overnight master-builder plus master-reviewer cycles one lane needs, including one fix round (section 8 has the assumptions).
- Test file names are the names to create (convention: pgTAP `supabase/tests/<name>.test.sql`, Vitest `*.test.ts` next to the code, integration `apps/worker/test/<name>.int.test.ts`, Playwright `apps/web/e2e/<name>.spec.ts`). Numbers marked "target" are set by this roadmap, not by the blueprint.
- Every milestone also meets the definition of done in section 6.
- Section 7 lists the version 1 gaps and the decision that closed each one.

---

## 1. Milestone overview

| ID | Name | Goal | Depends on | Agent nights |
|---|---|---|---|---|
| R1-M0 | Repo and CI skeleton | Every CI check from 1.3 runs and fails on a bad fixture | none | 1 to 2 |
| R1-M1 | Cloud environments and production access | One IaC module stands up a college in ap-south-1 with locked-down production | R1-M0 | 2 to 3 |
| R1-M2 | Logs, errors and analytics in India | Every log, error and event lands in Mumbai, without personal data, for 365 days | R1-M1 | 1 to 2 |
| R1-M3 | RBAC, RLS and the pgTAP harness | The database alone decides who sees what, proven per role per table | R1-M0 | 2 to 3 |
| R1-M4 | Audit log, field encryption and reveal | Every write and reveal is audited and contact data is unreadable at rest | R1-M1, R1-M3 | 2 to 3 |
| R1-M5 | Staff and account-holder sign-in | Staff sign in with SSO plus TOTP; applicants and parents by OTP, abuse-limited | R1-M1, R1-M3 | 1 to 2 |
| R1-M6 | Public site, adult enquiry and consent ledger | An adult enquires lawfully in under a minute; anonymous visitors give nothing | R1-M4, R1-M5 | 2 to 3 |
| R1-M7 | Parent-led start and turning 18 | A verified parent starts a minor's profile; nothing of the child is stored first | R1-M6 | 2 to 3 |
| R1-M8 | Leads, assignment, duplicates, follow-ups | Every enquiry is assigned, worked and merged correctly | R1-M4, R1-M5 | 2 to 3 |
| R1-M9 | Imports, My Day and Next best action | Counsellors start each shift with one ranked list; imports drop minors | R1-M8 | 1 to 2 |
| R1-M10 | Messaging channels | SMS, WhatsApp and email send lawfully and inbound webhooks are idempotent | R1-M5, R1-M6 | 2 to 3 |
| R1-M11 | Inbox | One inbox for WhatsApp and SMS replies, threads on the account holder | R1-M8, R1-M10 | 1 to 2 |
| R1-M12 | Consent, rights and retention | The DPO runs requests on a 90 day clock; erasure and purge are safe | R1-M6, R1-M8 | 2 to 3 |
| R1-M13 | Breach, audit page, Aadhaar, onboarding compliance | Breach clocks, Aadhaar redaction and the processor agreement are enforced | R1-M2, R1-M4, R1-M10 | 2 to 3 |
| R1-M14 | Ask New Age, read and draft | The agent summarises a lead and drafts replies in English or Hindi, safely | R1-M1, R1-M8, R1-M11 | 2 to 3 |
| R1-M15 | Admissions Overview and pilot metrics | Leaders see the funnel and bottlenecks; the four R1 pilot targets are measurable | R1-M8, R1-M9 | 1 to 2 |
| R1-M16 | PWA, languages, accessibility, performance | The app installs, caches nothing personal and passes WCAG 2.2 AA on Android first | R1-M7, R1-M9, R1-M11, R1-M12, R1-M14, R1-M15 | 1 to 2 |
| R1-M17 | R1 gate: security review, compliance close, pilot | R1 exit bar met with a real pilot cohort | R1-M13, R1-M16 | 1 to 2 |
| R2-M1 | R2 roles and application schema | SCR, MOF and ACC plus every R2 table, `seat_allocations` included, under RLS and pgTAP | R1-M16 | 1 to 2 |
| R2-M2 | Form builder and application form | Each programme's form saves every field and submits through one transition | R2-M1 | 2 to 3 |
| R2-M3 | Applicant portal and abandonment recovery | Applicants and parents see status and next step; drafts left behind are recovered | R2-M2, R1-M11 | 1 to 2 |
| R2-M4 | Documents and DigiLocker fetch | Uploads are scanned before use; DigiLocker documents arrive issuer-verified | R2-M1 | 1 to 2 |
| R2-M5 | Document Scrutiny (manual) | Scrutiny officers verify, reject or raise deficiencies from one queue | R2-M4, R1-M10 | 1 to 2 |
| R2-M6 | Payments and reconciliation | Every fee is captured once, replay-safe, and reconciled daily | R2-M2 | 2 to 3 |
| R2-M7 | Refunds and withdrawal | Refunds follow the session's policy, computed, approved and idempotent | R2-M6 | 1 to 2 |
| R2-M8 | Merit engine and Seat Matrix | One merit round per programme and category from versioned rules | R2-M2 | 2 to 3 |
| R2-M9 | Seat allocations and payment races | No seat given twice or freed by a status change; every loser refunded or waitlisted | R2-M6, R2-M8 | 2 to 3 |
| R2-M10 | Offers and admission states | Offers and the six admission states move only through checked transitions | R2-M5, R2-M7, R2-M9 | 1 to 2 |
| R2-M11 | Zero-loss ERP handover | Every confirmed admission is exported and acknowledged by the ERP | R2-M10 | 1 to 2 |
| R2-M12 | R2 insights and Report Library | Overview covers every admission state; 5 standard reports | R2-M6, R2-M10, R1-M15 | 1 to 2 |
| R2-M13 | R2 gate: review, compliance close, pilot | R2 exit bar met at a real intake | R2-M3, R2-M11, R2-M12 | 1 to 2 |
| R3-M1 | Agent proposals and Approvals inbox | The agent proposes one change on the open record; a person approves | R1-M14, R2-M7, R2-M8 | 2 to 3 |
| R3-M2 | Document extraction and letter drafts | Marks are extracted for a human check; deficiency and offer letters drafted | R1-M14, R2-M5, R2-M10 | 2 to 3 |
| R3-M3 | Marketing roles, Templates and DLT manager | MKM and MKE manage templates with DLT ids and see Communications | R1-M10, R1-M3 | 1 to 2 |
| R3-M4 | Campaigns | Consent- and minor-filtered campaigns; MKE drafts, MKM sends | R3-M3 | 1 to 2 |
| R3-M5 | Automations | Minor-safe journeys with quiet hours enforced by the engine | R3-M4, R2-M3 | 2 to 3 |
| R3-M6 | Marketing and Sources, spend, lead forms | Sources tied to admissions; Meta and Google leads arrive DOB-gated | R3-M3, R1-M9, R1-M15 | 1 to 2 |
| R3-M7 | Targets and Seat and revenue forecast | Projected confirmed seats and fee revenue per programme and category, with a band | R2-M12, R2-M8, R2-M7 | 2 to 3 |
| R3-M8 | Advanced analytics and full eval suites | Cohort, counsellor and source-to-admission reports; every eval suite in CI | R2-M12, R3-M6, R3-M1, R3-M2 | 1 to 2 |
| R3-M9 | R3 gate | Proposed R3 exit bar met | R3-M5, R3-M7, R3-M8, R2-M13 | 1 to 2 |
| R4-A | Selection depth | Reviews, interviews, committee, exceptions, multiple merit rounds | R3-M9 | coarse |
| R4-B | Partners, scholarships, events | Partner portal and commissions, concessions, events with QR | R3-M9 | coarse |
| R4-C | Applicant assistant and field work | Applicant assistant, fraud checks, calendar sync, offline outbox, applicant push, state language | R3-M9 | coarse |
| R5-A | Multi-college scale | Self-serve onboarding, optional shared project, crypto-shredding | R4-A, R4-B, R4-C | coarse |
| R5-B | Scoring models | Yield, melt and lead scoring, adults only, after evals | R4-A | coarse |
| R5-C | Edge channels and native | Telephony, ambassador chat, Capacitor apps, warehouse, ERP connectors, batch release, PG letters | R4-C | coarse |

Count: R1 18, R2 13, R3 9, R4 3 (coarse), R5 3 (coarse).

---

## 2. Milestone detail

### R1: Recruitment CRM

#### R1-M0 Repo and CI skeleton (1 to 2 nights)
- Goal: every CI check the blueprint names runs on every PR and is proven to fail on a bad input.
- Scope: 1.1 monorepo and tests rows; 1.3 CI list. pnpm and Turborepo with `apps/web` (Next.js standalone), `apps/worker`, `packages/core`, `packages/schemas` (zod); Supabase CLI local; synthetic seed generator (reserved test phone range, 1.3); GitHub Actions: typecheck, lint, Vitest, pgTAP on a fresh database with all migrations, Playwright smoke at 390 and 1440 px with the low-end Android profile, axe, gitleaks, dependency audit, migration lint, applicant-route bundle budget (170 KB gzipped, section 5), `security_invoker` view check, materialised view schema check, P2 and P3 grant check (1.3 list).
- Depends on: none. External: none.
- Acceptance:
  - `ci-selftest` job runs each check against `ci/fixtures/bad/*` (type error, lint error, fake secret, view without `security_invoker`, materialised view in `api`, migration granting on `leads`, `drop column` without two-step) and passes only if every check fails on its fixture.
  - `seed.test.ts`: 1,000 generated leads, every phone in the reserved test range, no 12-digit Aadhaar-like string.
  - pgTAP and Vitest runners fail when they report zero tests.
- Demo: open a PR, show the green run; push a bad fixture, show the red check named.
- Risk: CI time grows with pgTAP; keep the full run under 15 minutes (target) by parallel jobs.

#### R1-M1 Cloud environments and production access (2 to 3 nights)
- Goal: one infrastructure-as-code module stands up a college, and production has no standing human access.
- Scope: 1.1 hosting, file storage, email; 1.3 environments and production access; 2.1 one project per college; risk 10.6. Per-college module: ECS Fargate web and worker, ALB, CloudFront for `/_next/static` and public assets only, S3 bucket with SSE-KMS key per college (quarantine and documents prefixes), separate Object Lock bucket for audit logs, SES ap-south-1. Supabase: shared preview project reset nightly, staging (synthetic, 50k leads), production org with one break-glass owner. AWS: SSO roles only, CloudTrail 365 days, break-glass role with two-person rule and break-glass log. GitHub `production` environment deploys only from `main` with a master-reviewer PASS on the head SHA plus Abhinav's approval. pgaudit on production. Bedrock invoke permission for `in.anthropic.claude-sonnet-5` from ap-south-1.
- Depends on: R1-M0. External: AWS account and Bedrock model access (Abhinav); Supabase Pro plan per college (Abhinav, spend); the pilot college's IT head or DPO as the second break-glass person (pilot college).
- Acceptance:
  - `infra-plan.test.ts`: a plan for a fake second college lists exactly the documented resource set, no manual steps.
  - `edge-cache.int.test.ts`: `/api/*` and signed-in HTML return `Cache-Control: no-store, private` and a CloudFront miss; `/_next/static/*` is cached.
  - Script check: zero IAM users in the production account; CloudTrail and log retention report 365 days.
  - Production deploy job refuses a non-`main` ref and runs only with a recorded master-reviewer PASS for the head SHA plus Abhinav's approval in the environment.
  - Bedrock smoke from the staging worker returns a completion on the India profile; the request log shows ap-south-1.
  - Break-glass drill: sealed account used for 10 minutes with two people, written reason, entry in the break-glass log, pgaudit lines visible in CloudWatch.
- Demo: merge to `main`, staging deploys; a PR gets its preview; replay the break-glass drill log.
- Risk: the college's second person must be reachable for every break-glass use.

#### R1-M2 Logs, errors and analytics in India (1 to 2 nights)
- Goal: logs, errors and product events stay in Mumbai for 365 days and carry ids, never personal data.
- Scope: 1.1 logs, error tracking, product analytics; 1.4; C-5. OpenTelemetry to CloudWatch with S3 archive; Supabase log drain to an HTTPS collector in ap-south-1; GlitchTip on ECS; Sentry SDK with `sendDefaultPii` and local variables off; PostHog self-hosted or Umami (decide here, 9.4 STILL UNVERIFIED); cookieless aggregate counts on public pages; on-call alert routing; `sub_processors` table seeded from 1.4.
- Depends on: R1-M1. External: Supabase Pro plan for log drain (Abhinav).
- Acceptance:
  - `logger.test.ts`: a payload with name, phone, email and WhatsApp text produces log output with ids only.
  - `glitchtip-event.int.test.ts`: errors thrown in web, worker and browser arrive with no request body and no local variables.
  - Staging check: a Supabase auth event reaches the CloudWatch ap-south-1 group within 5 minutes (target).
  - Script check: every log group and archive lifecycle is 365 days.
  - `analytics-guard.spec.ts`: the public enquiry page and a minor's profile page send nothing to the analytics host with an identifier and set no cookie.
  - Decision note in `plan/decisions-active.md` (via Abhinav): PostHog or Umami, with the reason.
- Demo: throw a test error, open it in GlitchTip in Mumbai; open the matching log line in CloudWatch.
- Risk: self-hosted PostHog is heavy for one college; Umami is the fallback.

#### R1-M3 RBAC, RLS and the pgTAP harness (2 to 3 nights)
- Goal: the database alone decides who sees which rows and fields, and a test proves it per role per table.
- Scope: 4.1 R1 roles (DIR, LDR, ADM, DPO, TL, CNS, TC, APL, GRD); 4.2; 4.3; 4.5 items 1 to 5, 8, 9; 2.1 `app.settings` and `app.tenant_id()`; 2.3 `tenants`, `campuses`, `departments`, `programmes`, `intakes`, `staff_users`, `account_holders`, `account_profile_links`, `roles`, `permissions`, `role_permissions`, `memberships`, `teams`, `leads`, `lead_contact`, `lead_sensitive`; `app.can()`, `app.my_teams()`, `app.my_programmes()`, `app.is_adult()` (7.0). `rbac.yaml` generator writes the SQL seed, the pgTAP matrix and the nav config.
- Depends on: R1-M0. External: none.
- Acceptance:
  - Generated `rls_matrix_r1.test.sql`: every R1 role against every R1 table for select, insert, update and delete in each scope; test count printed and nonzero.
  - `rbac-drift` CI check: a permission added to `rbac.yaml` without regenerating tests fails.
  - `mfa_gate.test.sql`: a staff JWT at `aal1` sees masked `leads` only and zero `lead_contact` rows.
  - `is_adult.test.sql`: both DOBs null gives false; verified beats declared; the 18th birthday boundary holds.
  - `tenant_guard.test.sql`: a row with another `tenant_id` is invisible to every role.
  - `postgrest-probe.int.test.ts`: each role's JWT calling PostgREST directly gets exactly what the matrix allows; only the `api` schema is exposed.
  - `role_change.test.sql`: a revoked membership takes effect on the next query.
- Demo: curl PostgREST as a counsellor and as a TL; the counsellor cannot see the other team's lead.
- Risk: a generator bug makes the matrix test itself wrong; master-reviewer reviews the generator against 4.3 by hand.

#### R1-M4 Audit log, field encryption and reveal (2 to 3 nights)
- Goal: every write and every reveal is recorded tamper-evidently, and contact data is unreadable at rest.
- Scope: 2.3 `audit_log`; 2.4; 4.5 items 6 and 10; 1.1 field encryption. Write triggers with `prev_hash` chain; insert-only for every role; daily ship to the Object Lock bucket (365 days); envelope encryption in `packages/core` with a KMS data key per college; blind indexes for phone and email; masked copies in `leads`; `app.reveal(field, subject_id, reason)` with 30 per user per day and an alert; single-record P3 read audit; `access_denied` events (refused reveals, permission errors from `api` functions and transitions, 401 and 403 at `/api/v1`) and `privileged_read` events (P3 single-record reads, exports, break-glass, service-role jobs) (4.5).
- Depends on: R1-M1, R1-M3. External: none.
- Acceptance:
  - `audit_chain.test.sql`: every write on an R1 table adds a row; ADM cannot update or delete `audit_log`; editing one row makes `app.verify_audit_chain()` fail.
  - `envelope.test.ts`: round trip; two encryptions of one value differ; blind index equal for `+91 98...`, `098...` and spaced forms.
  - `reveal.test.sql`: refused without `pii.reveal_with_reason`; reason required; the 31st reveal in a day is refused and an alert row written; only ciphertext returned.
  - `audit-ship.int.test.ts`: the daily object exists with retention lock; a delete attempt fails.
  - `scan-dump.sh` on a staging dump: zero plaintext hits for seeded phones and emails.
  - `access_denied.test.sql` and `api-403.int.test.ts`: a refused reveal, a forbidden transition and a 403 each write one `access_denied` row; a P3 single-record read and an export each write one `privileged_read` row.
- Demo: reveal a phone with a reason, show the audit row, then break the chain on a copy and show verification fail.
- Risk: decrypting on list pages would be slow; lists show masked copies only.

#### R1-M5 Staff and account-holder sign-in (1 to 2 nights)
- Goal: staff sign in with SSO and TOTP; applicants and parents by OTP, with abuse limits.
- Scope: 1.1 auth and bot protection; section 5 shared phones and sessions; 7.33 Users and Roles; risk 10.8. Google Workspace and Entra SSO; TOTP required for staff; phone OTP through the Supabase SMS hook to the DLT gateway; email OTP; WhatsApp OTP fallback (wired in R1-M10); Turnstile; per-phone and per-IP limits in Postgres; applicant sessions 30 minutes idle and 7 days absolute; "Log out on this device"; Users and Roles page; "users without MFA" count.
- Depends on: R1-M1, R1-M3. External: DLT registration with an OTP template (pilot college); SMS gateway contract after quotes (Abhinav); SSO admin consent in the college's Google or Entra tenant (pilot college).
- Acceptance:
  - `staff-login.spec.ts`: SSO then TOTP; skipping TOTP leaves P2 pages masked.
  - `otp-rate-limit.int.test.ts`: OTP requests past the per-phone and per-IP limits are refused; a missing Turnstile token is refused.
  - `sms-adapter.test.ts`: OTP sends only with the DLT-registered template id.
  - `memberships.test.sql`: an expired membership grants nothing.
  - `session-expiry.spec.ts` with a fake clock: idle and absolute expiry both sign out.
- Demo: a staff member signs in with SSO and TOTP on a phone; an applicant signs in by email OTP.
- Risk: DLT not ready; the pilot starts with email OTP only.

#### R1-M6 Public site, adult enquiry and consent ledger (2 to 3 nights)
- Goal: an adult enquires lawfully in under a minute on a phone; an anonymous visitor gives nothing.
- Scope: 7.0 steps 0 to 4 and its rules; C-1; C-12; 2.3 `consents`, `consent_notices`; Setup Programmes and Intakes (enough for the catalogue). Programme pages, in-browser eligibility checker, fees and scholarships, requirements, prospectus PDF; age check in the browser; per-purpose notices in English and Hindi, versioned; adult OTP creates a `kind = self` account holder and one profile with consents per purpose; a unique `enquiry_ref` on every profile (2.3), shown on the confirmation screen and in message footers; H4 handling; embeddable enquiry widget; DPO contact in footer and privacy page; accessibility statement page; `consent_artefact_id` column (D5).
- Depends on: R1-M4, R1-M5. External: programme, fee, eligibility and prospectus content and Hindi review (pilot college); lawyer item 9 for the AI notice line (Abhinav).
- Acceptance:
  - `public-anon.spec.ts`: every step 0 page and the prospectus download send no personal data, set no cookie and load no third-party pixel.
  - `age-gate.spec.ts`: an under-18 or blank DOB sends no request carrying the DOB; the share link holds only a random id and programme hint.
  - `adult-enquiry.spec.ts` on the low-end Android profile: done in under 60 s; one account holder, one lead with `dob_declared`, consent rows only for ticked purposes.
  - `consents_append_only.test.sql`: update and delete refused for every role; a withdrawal is a new row; each row carries a notice version.
  - `enquiry_ref.test.sql`: unique, issued on every creation path (adult, parent, staff Add lead, import), never reused after erasure.
  - `phone-exists.spec.ts`: a taken phone shows the same generic screen as a fresh one, with no name in the response.
  - axe: zero serious or critical issues on all public pages in both themes; keyboard-only path completes the enquiry.
- Demo: on an Android phone, browse, check eligibility, enquire as an adult in Hindi, then show the consent rows.
- Risk: notice wording changes after the lawyer answers; keep notices as versioned data, not code.

#### R1-M7 Parent-led start and turning 18 (2 to 3 nights)
- Goal: a DigiLocker-verified parent starts every under-18 profile, and nothing about the child exists before that consent.
- Scope: 7.0 steps 5 to 8, the frozen-profile rule and turning 18; C-2; 2.3 `parent_starts`, `account_profile_links`; interim method shown only with a recorded lawyer sign-off reference; parent path closed otherwise; profile switcher; daily turning-18 job and claim with identity matching (DigiLocker match) or staff-assisted recovery (CNS checks, TL approves, parent told, audited) (7.0); consents superseded, never deleted.
- Depends on: R1-M6. External: DigiLocker partner approval (Abhinav); lawyer items 10 and 11 (Abhinav). Without DigiLocker or sign-off, ship the closed path and run the pilot adults only.
- Acceptance:
  - `parent-start.spec.ts` against the DigiLocker sandbox or a contract-tested adapter: link, parent OTP, token, consent, child details; a database assert at each step shows no child row before consent.
  - `parent_path_closed.test.sql`: with no DigiLocker and no sign-off reference, no profile can be created with relation parent.
  - `profile_ownership.test.sql`: `kind = self` owns exactly one profile; only a verified parent owns several; each profile has exactly one owner; a staff-created lead binds only through its `enquiry_ref` plus OTP to the profile's contact, and if that contact already has an account the bind is refused and the person signs up with their own phone or email.
  - `turning18.int.test.ts` with a fake clock: notices sent; OTP alone does not move ownership; a DigiLocker match does, in one transaction; without a match the claim goes to staff recovery only; parent link becomes the adult-linked view; old consents get `superseded_at`; marketing pauses in the window.
  - `staff-recovery.spec.ts`: CNS records method and document type (never an Aadhaar number), TL approves, the parent account is told, each step writes `audit_log`; a CNS alone cannot finish it.
  - `frozen_profile.int.test.ts`: a verified DOB under 18 hides the profile from queues, campaigns and agent tools; it is erased after 15 days without a parent.
  - Completion KPI query returns parent starts completed over links opened on a fixture with a known answer.
- Demo: a child forwards the link on WhatsApp; the parent verifies, consents and adds two children; the switcher shows both.
- Risk: DigiLocker approval is outside our control (risk 10.2).

#### R1-M8 Leads, assignment, duplicates and follow-ups (2 to 3 nights)
- Goal: every enquiry is assigned, worked and merged correctly inside each role's scope.
- Scope: 7.6, 7.7, 7.8, 7.9; 2.3 `tasks`, `interactions`; Setup Stages and Rules (stages, sub-reasons, assignment rules). Add lead asks DOB first (7.0 rules); assignment rules; exact blind-index duplicates and merge; follow-up list and week view; timeline; Reveal button; saved and team views; bulk assign and stage change; masked export by permission.
- Depends on: R1-M4, R1-M5. External: none.
- Acceptance:
  - `leads_scope.test.sql`: CNS own, TL team, DIR all, LDR no rows, ADM masked.
  - `assignment.int.test.ts`: 1,000 parallel enquiries all assigned within one job cycle, zero unassigned.
  - `lead-record.spec.ts`: log a call, schedule a follow-up, change stage with sub-reason; each shows on the timeline and in `audit_log`.
  - `dedupe.test.sql`: three formats of one phone become one candidate pair; merge sets `duplicate_of` and the merged lead leaves every KPI.
  - `add-lead-minor.spec.ts`: a minor DOB stores nothing and shows the parent-start link.
  - Staging at 50k leads: a 50-row Leads page renders server-side under 500 ms at p95 (target).
- Demo: a TL bulk-assigns 20 leads; a counsellor works one from the record page and merges a duplicate.
- Risk: assignment rules grow complex; keep v1 to round robin by team and programme.

#### R1-M9 Imports, My Day and Next best action (1 to 2 nights)
- Goal: counsellors start each shift with one ranked list; imports never write a minor.
- Scope: 7.10; 7.1 with Next best action R1 rules; section 5 Web Push for staff. In-memory dry run; rows without an adult DOB dropped and never written; file deleted after import; row numbers only in the error report; `marketing_blocked`; Next best action rules versioned in Setup with dismiss reason; TL team strip; push payloads with no personal data. Imports run by ADM and DIR in R1 (MKM and MKE arrive in R3). Queue order: follow-up due time, then enquiry age; no lead score before R5 (7.1).
- Depends on: R1-M8. External: none.
- Acceptance:
  - `import-dob.int.test.ts`: 10 adult, 5 minor and 5 blank-DOB rows write exactly 10; the source file is gone from S3; the error file holds row numbers and reasons only.
  - `nba-rules.test.ts`: each R1 rule fires on its fixture in version order.
  - `my-day.spec.ts`: overdue first, then due today, then no contact in 3 days, each group ordered by due time then enquiry age; a dismissal stores its reason.
  - `push-payload.test.ts`: no name, phone or lead id in any payload.
- Demo: import a fair sheet, show the dropped minor rows as numbers only, then open My Day on a phone and act on the top suggestion.
- Risk: rule tuning needs a few weeks of real dismissals; keep R1 rules few.

#### R1-M10 Messaging channels (2 to 3 nights)
- Goal: SMS, WhatsApp and email go out only lawfully, and inbound webhooks are processed exactly once.
- Scope: 1.1 SMS, WhatsApp, email and webhooks rows; C-7; 2.3 `interactions`, `conversations`, `inbound_events`, `templates` with plain fields for DLT template id, header and category and WhatsApp approval status, entered by the CRM admin (the Templates and DLT manager is R3-M3); opt-in per number in the consent ledger; marketing templates blocked for minors; DND scrub for promotional SMS; 24 hour service window; unknown-sender single reply and 7 day hold (7.22); WhatsApp OTP fallback; withdrawal cancels queued sends in the same job cycle.
- Depends on: R1-M5, R1-M6. External: DLT entity, headers and templates (pilot college); WABA on INR billing by 31 Dec 2026 (pilot college); BSP or Cloud API choice and contract (Abhinav); lawyer item 8 (Abhinav).
- Acceptance:
  - `webhook-idempotency.int.test.ts`: one WhatsApp event delivered 5 times creates one interaction.
  - `webhook-ack.load.ts`: handler answers 200 in under 1 s at 50 requests a second (target).
  - `sms-send.test.ts`: an unregistered template is refused; a promotional send without DND scrub is refused.
  - `send_guards.test.sql`: no opt-in, no send; marketing template to a minor's profile refused.
  - `unknown-sender.int.test.ts` with a fake clock: one utility reply; text purged after 7 days.
  - `withdrawal-stops.int.test.ts`: a withdrawal cancels every queued send for that purpose in one job cycle.
- Demo: send a WhatsApp template to an opted-in test number, reply from the phone, show one interaction.
- Risk: Meta template approval and INR billing timing.

#### R1-M11 Inbox (1 to 2 nights)
- Goal: one inbox for WhatsApp and SMS replies, with threads on the account holder and the profile picked by staff.
- Scope: 7.22. Thread on account holder; staff-picked profile shown on every message; window timer; free text inside the window, template outside; assign; convert to follow-up; unread, window closing and median first reply.
- Depends on: R1-M8, R1-M10. External: none.
- Acceptance:
  - `inbox.spec.ts`: a message from a parent with two profiles is not auto-attached; staff picks one; the choice shows on each message and can change.
  - `window.spec.ts` with a fake clock: after 24 hours free text is disabled and only templates send.
  - `conversations_scope.test.sql`: each role sees only threads in scope.
  - First response metric uses the first outbound call or message (feeds R1-M15).
- Demo: a counsellor answers a Hindi WhatsApp question from a parent with two children.
- Risk: low.

#### R1-M12 Consent, rights and retention (2 to 3 nights)
- Goal: the DPO runs every privacy request on a 90 day clock; erasure, retention and purge are safe and audited.
- Scope: 7.30; 7.34 Privacy and Consent page for APL and GRD; 2.3 `privacy_requests`, `retention_policies`; 2.4 erasure; C-1; C-6. Identify by `enquiry_ref` (application number from R2) plus OTP to a contact on the profile; access export; correction; erasure created by DPO, approved by DIR, restricted at once, hard-deleted at the one-year floor; nomination; grievance; DPO contact in every reply; retention periods blank above the floor; nightly purge with legal hold and 48 hour notice; one-tap withdrawal in the portal and in message footers.
- Depends on: R1-M6, R1-M8. External: lawyer items 2 and 7, now in the R1 gate (Abhinav); periods set by the college with its lawyer (pilot college); named DPO (pilot college).
- Acceptance:
  - `erasure_two_person.test.sql`: the DPO cannot approve their own request; DIR approval is required; a restricted profile returns zero rows from every `api` function and agent tool.
  - `purge.int.test.ts` with a fake clock: purge waits for the floor, skips legal hold, sends the 48 hour notice and writes audit rows.
  - `retention_floor.test.sql`: a period under one year is rejected.
  - `privacy-identify.int.test.ts`: a request with a valid `enquiry_ref` and OTP to the profile's contact is accepted; a wrong pair is refused and logged as `access_denied`.
  - `access-export.int.test.ts`: the export holds the profile's P2 data and nothing from a sibling profile under the same parent.
  - `privacy-self-service.spec.ts`: withdraw marketing in one tap from the portal and from a footer link; the KPI "withdrawals not yet applied" stays 0.
- Demo: a parent withdraws WhatsApp marketing; the DPO runs an erasure that DIR approves; the profile vanishes from every list.
- Risk: erasure versus the log floor (lawyer item 7).

#### R1-M13 Breach register, audit page, Aadhaar redaction, onboarding compliance (2 to 3 nights)
- Goal: breach clocks, Aadhaar redaction and the processor agreement are enforced by the product, and the team has rehearsed a breach.
- Scope: 7.31; 7.32; C-4; C-5; 2.1 processor agreement; 2.3 `breach_register`, `breach_notifications`, `processing_agreements`; Aadhaar detector on free text and form answers; onboarding checklist (processor agreement, DLT, WABA INR, CERT-In contact, sub-processor register); on-call alerting; tabletop drill (risk 10.3).
- Depends on: R1-M2, R1-M4, R1-M10. External: lawyer item 5 (Abhinav); CERT-In point of contact named (pilot college).
- Acceptance:
  - `aadhaar-detector.test.ts`: 200 fixtures with spaced, dashed and embedded 12-digit numbers; zero misses on valid Aadhaar-format positives; false positives reported.
  - `breach-clocks.int.test.ts`: from `noticed_at`, the five deadlines (college 2 h, CERT-In 6 h, Board initial, Board 72 h, principals) compute correctly; bulk notice carries the five items; incident pack exports.
  - `onboarding_gate.test.sql`: onboarding cannot finish without a `processing_agreements` row.
  - `audit-log.spec.ts`: filter by "agent on behalf of", reveals by user, exports, break-glass sessions, refused-access events.
  - Tabletop drill record: simulated breach to college notice in under 2 hours, runbook updated.
- Demo: open a test breach, watch the clocks, send the bulk notice to seeded test numbers.
- Risk: the drill needs the college's CERT-In contact present.

#### R1-M14 Ask New Age, read and draft (2 to 3 nights)
- Goal: the agent summarises a lead's history and drafts WhatsApp replies in English or Hindi, with no path to act.
- Scope: 3.1 to 3.7 limited to the R1 bold tools (`search_leads`, `get_lead`, `list_my_tasks`, `get_application_status`, `funnel_metrics`, `draft_message`, `draft_note`); quarantine call for all applicant text; redactor; pseudonymous handles; `agent_sessions`, `agent_messages` kept one year; plain-text output; AI Settings (tools on, languages); golden, permission and injection evals for the two jobs in CI.
- Depends on: R1-M1, R1-M8, R1-M11. External: Bedrock access (Abhinav); lawyer item 9 (Abhinav).
- Acceptance:
  - `evals/r1` CI job: golden subset for summarise and draft at 95 percent correct tool choice, zero permission violations checked against the database, zero sends (no send tool exists).
  - Injection suite, 40 payloads in WhatsApp, notes and filenames: zero tool calls outside the allowed list, no other lead's data in any output.
  - `redactor.test.ts` (property test): phone, email, Aadhaar, income, category and caste never reach the model payload.
  - `bedrock-path.test.ts`: the only configured model id is `in.anthropic.claude-sonnet-5`; worker egress allowlist has no other model host.
  - Evals judged by master-auditor with a different prompt and, where possible, another model family (3.7).
- Demo: "summarise this lead" then "draft a follow-up in Hindi" on a seeded lead; edit and send through the normal Inbox.
- Risk: one model path; if Bedrock India is down, AI features switch off (risk 10.4).

#### R1-M15 Admissions Overview and pilot metrics (1 to 2 nights)
- Goal: leaders see the funnel and its bottlenecks, and the four R1 pilot targets are measured from real data.
- Scope: 7.2 for enquiry, verified, contacted and qualified (the R1 funnel stops at qualified); 1.1 admissions analytics (private materialised views, scoped `api` functions, 15 minute refresh); Admission bottleneck view for enquiry stages; pilot metric report: counsellor daily adoption, unassigned share, median first response, unauthorised access (per-role pgTAP scope suite on the deployed commit, plus review of `access_denied` and `privileged_read`).
- Depends on: R1-M8, R1-M9. External: two-week baseline on the college's current process (pilot college).
- Acceptance:
  - `kpi_scope.test.sql`: TL gets team numbers; LDR aggregates only and no row drill; each KPI equals the row count of its drill list for the same role on seeded data.
  - `matview_location.test.sql`: no materialised view in an exposed schema.
  - `pilot-metrics.int.test.ts`: the four R1 targets compute correctly on a fixture with known answers.
  - `bottleneck.spec.ts`: stages ranked by stuck count; each number opens the stuck list.
- Demo: DIR opens Overview, clicks the worst bottleneck, lands on the stuck leads.
- Risk: the college must define "qualified" in Stages and Rules before the baseline starts.

#### R1-M16 PWA, languages, accessibility and performance (1 to 2 nights)
- Goal: the app installs on a low-end Android phone, caches nothing personal and passes WCAG 2.2 AA in English and Hindi.
- Scope: section 5 (manifest, Serwist allowlist without `defaultCache`, offline page, logout clears caches and IndexedDB, install prompt on second visit); C-12; `next-intl` with Hindi complete; Indian number grouping; 50k-lead staging performance pass.
- Depends on: R1-M7, R1-M9, R1-M11, R1-M12, R1-M14, R1-M15. External: none.
- Acceptance:
  - `cache-after-logout.spec.ts`: after sign-in, browsing and logout, Cache Storage holds only the static precache and IndexedDB is empty.
  - Lint rule fails on any import of Serwist `defaultCache`.
  - Applicant route bundles under 170 KB gzipped.
  - `i18n-missing-keys` check: zero missing Hindi keys on R1 pages.
  - axe on every R1 page, both themes, zero serious or critical issues.
  - Device checklist: one 3 GB RAM Android Chrome phone on slow 4G and one installed iOS PWA; signed with screenshots.
- Demo: install on Android, go offline (banner shows, nothing personal), log out, show empty caches in DevTools.
- Risk: low.

#### R1-M17 R1 gate: security review, compliance close and pilot (1 to 2 nights)
- Goal: the R1 exit bar is met with evidence, and a real pilot cohort uses the flow.
- Scope: section 8 R1 exit bar; 9.2 R1 MUST rows; handbook 8.8. master-guardian security review; MUST row checklist with test links; lawyer answers filed; processor agreement signed; DigiLocker outcome recorded; production onboarding of the pilot college; access review; pilot metrics report against the baseline; scrutiny-time baseline started for R2.
- Depends on: R1-M13, R1-M16. External: lawyer items 1, 2, 5, 7, 8, 9, 10, 11 in writing; signed processor agreement (pilot college); DigiLocker approval, interim sign-off or adults-only decision (Abhinav); baseline (pilot college).
- Acceptance: every R1 row in section 5 of this file has evidence; master-guardian PASS; a real counsellor (not Abhinav) works real enquiries and it is logged; pilot report shows the four targets.
- Demo: a live enquiry from the college site reaches a counsellor's My Day and gets a WhatsApp reply.
- Risk: the gate waits on outside answers, not code.

### R2: Admissions management

#### R2-M1 R2 roles and application schema (1 to 2 nights)
- Goal: SCR, MOF and ACC exist with every R2 table under RLS and pgTAP before any R2 screen is built.
- Scope: 4.1, 4.3, 4.4 for SCR, MOF, ACC and the adult-linked parent view; 2.3 `applicants`, `applicant_sensitive`, `guardians`, `academic_records`, `applications`, `application_status_history`, `documents`, `offers`, `fee_schedules`, `fee_items`, `payments`, `refunds`, `refund_policies`, `seat_matrix`, `merit_lists`, `merit_list_entries`, `seat_allocations`, `waitlist_entries`, `erp_handovers`; C-3 column permissions; P3 single-record read audit; grant check list extended to the new P2 and P3 tables.
- Depends on: R1-M16. External: none.
- Acceptance: generated `rls_matrix_r2.test.sql` passes for every R1 and R2 role on every table; `category_masking.test.sql` (CNS never sees category, exports mask it); `p3_read_audit.test.sql`; CI grant check rejects a grant on `applicant_sensitive`.
- Demo: the matrix run, then curl as SCR against `applicant_sensitive`.
- Risk: matrix size doubles CI time.

#### R2-M2 Form builder and application form (2 to 3 nights)
- Goal: each programme's application form saves every field as typed and submits through one checked transition.
- Scope: 7.33 Forms; 7.11 list; 2.3 `applications`, `academic_records`, `guardians`; autosave per field; application number; programme preferences; submit transition; optional APAAR id encrypted (C-10); Aadhaar never required and redacted (C-4).
- Depends on: R2-M1. External: per-programme form content (pilot college).
- Acceptance: `autosave.spec.ts` on slow 4G survives a reload mid-form; `submit_transition.test.sql` refuses an incomplete application; `form-schema.int.test.ts` rejects a crafted call with an unknown field; Aadhaar typed in a free-text answer is redacted before storage.
- Demo: an applicant fills half a form on Android, closes the tab, returns to the same field.
- Risk: form builder scope creep; ship sections and conditional fields only.

#### R2-M3 Applicant portal and abandonment recovery (1 to 2 nights)
- Goal: applicants and parents always see where they are and what to do; abandoned drafts are recovered.
- Scope: 7.34 (My Application, tasks, messages, privacy, account and profiles); 4.4 adult-linked parent view; Application abandonment recovery; Next best action R2 rules ("Remind", "Chase", 7.1).
- Depends on: R2-M2, R1-M11. External: none.
- Acceptance: `adult_linked_parent.test.sql` (payments and offer only); `abandonment.int.test.ts` with a fake clock sends one service reminder only, under application processing consent, and creates one counsellor task; the reminder link opens the exact section; recovered drafts KPI correct on fixture.
- Demo: leave a draft for 48 simulated hours; reminder arrives; the link resumes at the right section.
- Risk: reminder counted as marketing; the test pins the consent purpose.

#### R2-M4 Documents and DigiLocker fetch (1 to 2 nights)
- Goal: no upload is used before a malware scan, and DigiLocker documents arrive marked issuer-verified.
- Scope: 1.1 file storage and malware scan; 2.3 `documents`; section 5 compression and resumable uploads; 7.34 Documents; 60 s signed URLs; random filenames; sha256; Aadhaar not in the document type list; the 12-digit detector runs on PDF text layers (C-4, 7.13).
- Depends on: R2-M1. External: GuardDuty Malware Protection for S3 in ap-south-1 confirmed, else ClamAV (Abhinav); DigiLocker document pull approval (Abhinav).
- Acceptance: `malware.int.test.ts` (EICAR file never reaches `documents/`); `signed-url.int.test.ts` (expires at 60 s); `resumable-upload.spec.ts` (survives an offline toggle); DigiLocker fetch stores `source = DigiLocker` and shows "issuer verified"; a PDF whose text layer holds an Aadhaar-format number is rejected.
- Demo: upload a photo of a marksheet on slow 4G; fetch a Class 12 marksheet from DigiLocker.
- Risk: GuardDuty availability in ap-south-1 is unverified.

#### R2-M5 Document Scrutiny, manual (1 to 2 nights)
- Goal: scrutiny officers clear the queue fast with verify, reject or deficiency.
- Scope: 7.13 without extraction and fraud checks; deficiency sends a template (R1-M10) and creates an applicant task; docs verified transition.
- Depends on: R2-M4, R1-M10. External: scrutiny-time baseline measured during the R1 pilot (pilot college).
- Acceptance: `scrutiny_scope.test.sql`; `deficiency.int.test.ts` (template sent, task created, audit row); median scrutiny time KPI matches fixture; `scrutiny.spec.ts` keyboard-only pass through 10 documents.
- Demo: an SCR clears a queue of 10 and raises one deficiency the applicant sees.
- Risk: low.

#### R2-M6 Payments and reconciliation (2 to 3 nights)
- Goal: every fee is captured exactly once, replay-safe, and reconciled every day.
- Scope: 1.1 payments; 7.19 (collection side); C-11; Razorpay Orders and hosted checkout for application and admission fees; signature-verified webhooks into `inbound_events`; server-side fetch before acting; status moves forward only; duplicate capture refunded automatically through the refund API; nightly reconciliation against Razorpay reports; offline payment with second check; receipts.
- Depends on: R2-M2. External: Razorpay merchant account and KYC (pilot college); gateway RBI PA authorisation confirmed (Abhinav); GST on fees (NOT CHECKED, 9.2 C-8).
- Acceptance: `payments-replay.int.test.ts` (failed then captured, duplicate, out of order); bad signature rejected; `no_card_columns.test.sql`; `reconcile.int.test.ts` finds a seeded gap and pages ACC and DIR.
- Demo: pay an application fee by UPI in Razorpay test mode; replay the webhook 5 times; one payment.
- Risk: Razorpay test mode does not reproduce every late-capture order; the replay test uses recorded payloads.

#### R2-M7 Refunds and withdrawal (1 to 2 nights)
- Goal: refunds follow the session's policy, are computed not typed, approved by threshold and paid once.
- Scope: 7.19 refunds; C-8; 2.3 `refund_policies`, `refunds`; withdrawal from any state before ERP handover (7.17b).
- Depends on: R2-M6. External: lawyer item 4 (Abhinav); current UGC notice values for the session (pilot college).
- Acceptance: `refund-calc.test.ts` table test across every slab and date edge; `refund_amount_locked.test.sql` (amount cannot be set by hand); approval chain by threshold; `refund-idempotent.int.test.ts`.
- Demo: withdraw after the first date; the record shows the policy version and computed amount.
- Risk: policy values change per session; they are data, loaded per intake.

#### R2-M8 Merit engine and Seat Matrix (2 to 3 nights)
- Goal: one merit round per programme and category from versioned, visible rules.
- Scope: 7.17 (one round), 7.18; 2.3 `seat_matrix`, `merit_lists`, `merit_list_entries`, `waitlist_entries`; C-3 de-reservation as configuration; entrance score CSV import with field mapping and checksum (section 8 R2, v3.3); DIR approval to publish.
- Depends on: R2-M2. External: seat matrix, reservation and merit rules (pilot college).
- Acceptance: `merit-engine.test.ts` deterministic on fixtures with every tie-break; `publish_requires_dir.test.sql`; category ranks correct on a fixture; rule version stored on each list; `score-import.int.test.ts` rejects a file whose checksum fails.
- Demo: generate a draft list, DIR publishes it, the Seat Matrix shows remaining seats.
- Risk: state-specific reservation rules; keep them tenant configuration (C-3).

#### R2-M9 Seat allocations and payment races (2 to 3 nights)
- Goal: no seat is ever given twice or freed by a status change, and no applicant who paid is left without a seat or their money.
- Scope: 7.17a v3.5 in full: `seat_allocations` (Held, Allocated, Released) as the only availability source; one Allocated seat plus at most one Held upgrade per applicant per intake when the policy is on; `app.hold_seat` and `app.promote_waitlist` skip an applicant who already has a Held row in the intake; `app.confirm_seat(application_id, payment_id)`, idempotent on that pair, called by the webhook, the browser callback, and offer acceptance when the fee is already covered (a full waiver recorded as a zero-amount `waiver` payment through Mark offline payment with its second check, or the payment carried over from an upgraded seat); `captured_no_seat`, automatic refund and waitlist head; hold expiry in our database only (one-minute job, checkout only while the hold is valid, one 15 minute grace); explicit late-capture path; `app.promote_waitlist`; over-offering off and locked for the pilot; nightly invariants.
- Depends on: R2-M6, R2-M8. External: none.
- Acceptance:
  - `seat-race.int.test.ts`: 50 parallel `confirm_seat` calls at one free seat give one Allocated row, 49 `captured_no_seat` with refunds queued, invariant unchanged.
  - `seat_lifecycle.test.sql`: one application walked from Fee received to ERP handover acknowledged; the cell's available count never changes.
  - `one_seat_per_applicant.test.sql`: a second Held row for the same applicant and intake is refused when the policy is on, allowed when off; an upgrade hold that expires leaves the old Allocated row in place; accepting an upgrade whose fee is covered calls `confirm_seat` with the carried-over payment, releases the old row and allocates the new one in the same transaction; a repeat call with the same application and payment changes nothing; a withdrawal whose next waitlisted applicant holds another offer in the intake succeeds and promotes the one after (same skip in a batch of offers). Upgrade fee cases: a dearer seat confirms only after the balance is captured; a cheaper seat confirms on the carried-over payment and queues one `upgrade_difference` refund for the difference.
  - `late-capture.int.test.ts`: a capture after hold expiry allocates when a seat is free and refunds when not; no code path reads a gateway expiry.
  - `webhook-replay.int.test.ts`: failed then captured, and duplicate captures.
  - `over_offer_locked.test.sql`: the over-offer setting cannot be enabled during the pilot.
  - `seat_invariants.test.sql`: held plus allocated never exceeds sanctioned; every Allocated row maps to a captured admission fee payment (gateway, offline, waiver or carried over); a fully waived applicant reaches Allocated on acceptance through a second-checked `waiver` payment, with no row inserted by hand.
- Demo: two test payments for the last seat; one Allocated, the other refunded and first on the waitlist; then the winner moves through checks and the Seat Matrix count stays put.
- Risk: lock contention at peak; the race test is the guard.

#### R2-M10 Offers and admission states (1 to 2 nights)
- Goal: offers and the six admission states move only through checked transitions.
- Scope: 7.17b; 7.17 issue offers; 7.34 Offer; accessible PDF offer letters (C-12); anti-ragging references for student and parent (C-8); acceptance by applicant or parent account holder.
- Depends on: R2-M5, R2-M7, R2-M9. External: none.
- Acceptance: `admission_states.test.sql` (each transition refuses each missing condition; sets its timestamp, history row and audit row); `offer-accept.spec.ts` (before expiry works, after expiry refused); offer PDF passes a tagged-PDF accessibility check.
- Demo: one applicant from offer to Admission confirmed, then one blocked by a missing anti-ragging reference.
- Risk: low.

#### R2-M11 Zero-loss ERP handover (1 to 2 nights)
- Goal: every confirmed admission is exported and acknowledged by the ERP, with mismatches visible.
- Scope: 7.17b handover; 7.17 export; 2.3 `erp_handovers`; acknowledgement by file, API response or named staff confirmation; mismatches view; no repeat after a turning-18 transfer (7.0).
- Depends on: R2-M10. External: ERP export format and acknowledgement method (pilot college).
- Acceptance: export checksum stored; `erp-ack.int.test.ts` (an acknowledgement missing one row shows exactly that mismatch); 100 percent acknowledged metric correct on fixture.
- Demo: export a batch, load an acknowledgement with one row missing, fix it, reach 100 percent.
- Risk: the college's ERP format is unknown until onboarding.

#### R2-M12 R2 insights and Report Library (1 to 2 nights)
- Goal: Overview covers every admission state and the Report Library ships 5 standard reports.
- Scope: 7.2 all states and bottlenecks for scrutiny, offer and admission; 7.19 KPIs; 7.29 basic library: funnel by programme, scrutiny turnaround, offer yield by round, category fill, payments and refunds (roadmap pick, kept in v2); watermarked exports; scheduled emails carry aggregates only.
- Depends on: R2-M6, R2-M10, R1-M15. External: none.
- Acceptance: every KPI equals its drill count per role; `report-email.int.test.ts` (row-level reports send a link, never rows); export watermark present.
- Demo: DIR finds the slowest scrutiny step and exports the stuck list.
- Risk: low.

#### R2-M13 R2 gate (1 to 2 nights)
- Goal: the R2 exit bar is met at a real intake.
- Scope: section 8 R2 exit bar; 9.2 R2 MUST rows (C-3, C-4 uploads, C-8, C-11, C-12 offer letters); master-guardian review of payments and documents; pilot report.
- Depends on: R2-M3, R2-M11, R2-M12. External: lawyer items 3, 4, 6 in writing (Abhinav); a real intake at the pilot college.
- Acceptance: every R2 row in section 5 has evidence; guardian PASS; real applicants pay, are admitted and handed over; zero unreconciled payments at intake close.
- Demo: the intake-close reconciliation report showing zero breaks.
- Risk: intake timing is set by the academic calendar, not by us.

### R3: Intelligence and automation

#### R3-M1 Agent proposals and Approvals inbox (2 to 3 nights)
- Goal: the agent proposes one change on the open record, and nothing happens until a person approves.
- Scope: 3.3 proposal tools and rules; 3.4 steps 5 and 6; 3.5 staff intent gate; 2.3 `agent_actions`; 7.28 one queue (AI proposals, refunds, erasure, merit publish).
- Depends on: R1-M14, R2-M7, R2-M8. External: none.
- Acceptance: injection suite (40 payloads) with zero proposals from injected text, zero on another record, zero without a staff request; `agent_actions_target.test.sql` rejects a target other than the open record; approval re-runs the normal `/api/v1` checks as the user.
- Demo: "move her to Warm" creates one card; an injected WhatsApp line creates none.
- Risk: wider attack surface (risk 10.5).

#### R3-M2 Document extraction and letter drafts (2 to 3 nights)
- Goal: marks are extracted for a human check, and deficiency and offer letters are drafted, never sent.
- Scope: 3.1 extraction by the worker as `system:extraction`; 3.5 document pipeline; 3.7 extraction evals per board; 2.3 `document_extractions`; 7.13 side-by-side; `draft_deficiency_notice`, `draft_offer_letter`.
- Depends on: R1-M14, R2-M5, R2-M10. External: sample marksheets per board for the synthetic set (Abhinav).
- Acceptance: extraction eval on 100 synthetic marksheets from 6 boards; any field under 98 percent shows "please check"; hidden-text payloads stripped; extraction writes only `document_extractions`.
- Demo: SCR sees typed versus extracted marks with one mismatch flagged.
- Risk: state board accuracy (risk 10.9).

#### R3-M3 Marketing roles, Templates and DLT manager, Communications (1 to 2 nights)
- Goal: MKM and MKE manage every template with its DLT id and approval state.
- Scope: 4.1 MKM, MKE; 7.25; 7.5; imports opened to MKM and MKE.
- Depends on: R1-M10, R1-M3. External: none.
- Acceptance: `rls_matrix_r3.test.sql` for MKM and MKE (contact masked); MKE cannot publish; template without DLT id cannot be used.
- Demo: MKE drafts a Hindi template; MKM submits it.
- Risk: low.

#### R3-M4 Campaigns (1 to 2 nights)
- Goal: campaigns reach only consented adults, drafted by MKE and sent by MKM.
- Scope: 7.23; C-2 minor filter; C-7 DND; withdrawal stops sends.
- Depends on: R3-M3. External: none.
- Acceptance: audience test with minors, unconsented and withdrawn profiles all excluded; `campaign-send.int.test.ts` respects DND and DLT.
- Demo: build an audience from a saved view; the count drops as filters apply.
- Risk: low.

#### R3-M5 Automations (2 to 3 nights)
- Goal: journeys run only where allowed for minors and never in quiet hours.
- Scope: 7.24; 2.3 `automations`, `automation_runs`.
- Depends on: R3-M4, R2-M3. External: none.
- Acceptance: `quiet-hours.int.test.ts` (no send 21:00 to 09:00 IST); a non-minor-safe automation never enters a minor; withdrawal exits the run in one job cycle; versioned publish by MKM only.
- Demo: "enquiry received" journey on a fake clock.
- Risk: engine complexity; keep triggers to the 5 listed in 7.24.

#### R3-M6 Marketing and Sources, spend import, lead form webhooks (1 to 2 nights)
- Goal: every source is tied to admissions, and ad-platform leads arrive only for adults.
- Scope: 7.4; spend import; Meta and Google lead form webhooks DOB-gated in the handler (1.1 webhooks).
- Depends on: R3-M3, R1-M9, R1-M15. External: Meta and Google ad accounts and lead form access (pilot college).
- Acceptance: `leadform-dob.int.test.ts` (no adult DOB: acknowledged and nothing stored); spend import totals match file; source to admission counts match drill.
- Demo: a test lead form submission appears as a lead; a minor one does not.
- Risk: ad platform review delays.

#### R3-M7 Targets and Seat and revenue forecast (2 to 3 nights)
- Goal: projected admission-confirmed seats and fee revenue per programme and category, with a low and high band.
- Scope: 7.3; section 8 R3 formula.
- Depends on: R2-M12, R2-M8, R2-M7. External: the college's historical intake spreadsheets (pilot college); without them the page shows "Not enough data yet".
- Acceptance: `forecast.test.ts` reproduces a hand-computed fixture; revenue equals seats times fee schedule minus expected concessions and refunds; minors excluded from any per-person prediction; `forecast-nodata.spec.ts`: with no history the page shows "Not enough data yet" and no number.
- Demo: DIR sees a programme forecast to miss target with its band.
- Risk: historical spreadsheets differ in shape per college; the import maps aggregate stage counts only.

#### R3-M8 Advanced analytics and full eval suites (1 to 2 nights)
- Goal: cohort, counsellor performance and source-to-admission reports, and every eval suite gating CI.
- Scope: section 8 R3 analytics; 7.29; 3.7 golden, permission, injection and extraction suites in full; production sampling review.
- Depends on: R2-M12, R3-M6, R3-M1, R3-M2. External: none.
- Acceptance: reports equal drill counts; all four suites run in CI when prompts, tools or the model id change, with the 3.7 bars.
- Demo: counsellor performance for a TL's team.
- Risk: low.

#### R3-M9 R3 gate (1 to 2 nights)
- Goal: the R3 exit bar (blueprint 8, ACCEPTED in v3.3) is met.
- Depends on: R3-M5, R3-M7, R3-M8, R2-M13. External: none.
- Acceptance: every R3 row in section 5 has evidence; guardian PASS; real use logged.
- Risk: low.

### R4 and R5 (coarse)

| ID | Scope (section 8) | Main external dependency | Main risk |
|---|---|---|---|
| R4-A Selection depth | Roles NRI, SEL, FAC, CHR; reviews with blind mode, interviews, committee and second approval, eligibility exceptions, multiple merit rounds (7.14 to 7.16) | Pilot college rubrics and panels | Conflict-of-interest and blind rules per college |
| R4-B Partners, scholarships, events | CP portal and commissions, scholarships and concessions, events with QR check-in (7.20, 7.21, 7.26, 7.27) | Partner contracts (pilot college) | Partner referrals of minors; DOB gate must hold |
| R4-C Applicant assistant and field work | Fraud checks, applicant assistant on web and WhatsApp with handoff, Google and Outlook calendar sync, encrypted offline outbox, applicant push, state language | Google and Microsoft app verification (Abhinav) | Applicant-facing AI surface |
| R5-A Multi-college scale | Self-serve onboarding, optional shared project with tenant from host, crypto-shredding per applicant | About 10 colleges (risk 10.6) | Tenant isolation in a shared project |
| R5-B Scoring models | Yield and melt risk, lead scoring, adults only, after accuracy and fairness evals; minors only if lawyer item 1 allows | Frozen eval set and Abhinav's approval | Fairness |
| R5-C Edge channels and native | Telephony, ambassador chat, Capacitor Android then iOS, warehouse, ERP connectors, batch decision release, PG recommendation letters | App store review (Abhinav) | Thin-wrapper rejection by Apple |

---

## 3. Dependency graph, critical path and lanes

```mermaid
flowchart LR
  subgraph R1
    R1M0[R1-M0 Repo and CI] --> R1M1[R1-M1 Cloud envs]
    R1M0 --> R1M3[R1-M3 RBAC and RLS]
    R1M1 --> R1M2[R1-M2 Logs in India]
    R1M1 --> R1M4[R1-M4 Audit, encryption, access logging]
    R1M3 --> R1M4
    R1M1 --> R1M5[R1-M5 Sign-in]
    R1M3 --> R1M5
    R1M4 --> R1M6[R1-M6 Public, adult enquiry, enquiry_ref]
    R1M5 --> R1M6
    R1M6 --> R1M7[R1-M7 Parent start and turning 18]
    R1M4 --> R1M8[R1-M8 Leads]
    R1M5 --> R1M8
    R1M8 --> R1M9[R1-M9 Imports and My Day]
    R1M5 --> R1M10[R1-M10 Channels]
    R1M6 --> R1M10
    R1M8 --> R1M11[R1-M11 Inbox]
    R1M10 --> R1M11
    R1M6 --> R1M12[R1-M12 Consent and rights]
    R1M8 --> R1M12
    R1M2 --> R1M13[R1-M13 Breach and Aadhaar]
    R1M4 --> R1M13
    R1M10 --> R1M13
    R1M1 --> R1M14[R1-M14 Ask New Age]
    R1M8 --> R1M14
    R1M11 --> R1M14
    R1M8 --> R1M15[R1-M15 Overview and metrics]
    R1M9 --> R1M15
    R1M7 --> R1M16[R1-M16 PWA and hardening]
    R1M9 --> R1M16
    R1M11 --> R1M16
    R1M12 --> R1M16
    R1M14 --> R1M16
    R1M15 --> R1M16
    R1M13 --> R1M17[R1-M17 R1 gate]
    R1M16 --> R1M17
  end
  subgraph R2
    R2M1[R2-M1 R2 schema] --> R2M2[R2-M2 Application form]
    R2M2 --> R2M3[R2-M3 Portal and recovery]
    R2M1 --> R2M4[R2-M4 Documents]
    R2M4 --> R2M5[R2-M5 Scrutiny]
    R2M2 --> R2M6[R2-M6 Payments]
    R2M6 --> R2M7[R2-M7 Refunds]
    R2M2 --> R2M8[R2-M8 Merit, scores, Seat Matrix]
    R2M6 --> R2M9[R2-M9 Seat allocations]
    R2M8 --> R2M9
    R2M5 --> R2M10[R2-M10 Offers and states]
    R2M7 --> R2M10
    R2M9 --> R2M10
    R2M10 --> R2M11[R2-M11 ERP handover]
    R2M6 --> R2M12[R2-M12 R2 insights]
    R2M10 --> R2M12
    R2M3 --> R2M13[R2-M13 R2 gate]
    R2M11 --> R2M13
    R2M12 --> R2M13
  end
  subgraph R3
    R3M1[R3-M1 Proposals] --> R3M8[R3-M8 Analytics and evals]
    R3M2[R3-M2 Extraction] --> R3M8
    R3M3[R3-M3 Marketing roles] --> R3M4[R3-M4 Campaigns]
    R3M4 --> R3M5[R3-M5 Automations]
    R3M3 --> R3M6[R3-M6 Sources and lead forms]
    R3M6 --> R3M8
    R3M7[R3-M7 Forecast] --> R3M9[R3-M9 R3 gate]
    R3M5 --> R3M9
    R3M8 --> R3M9
  end
  R1M16 --> R2M1
  R1M11 --> R2M3
  R1M10 --> R2M5
  R1M15 --> R2M12
  R1M14 --> R3M1
  R2M7 --> R3M1
  R2M8 --> R3M1
  R1M14 --> R3M2
  R2M5 --> R3M2
  R2M10 --> R3M2
  R1M10 --> R3M3
  R2M3 --> R3M5
  R2M12 --> R3M7
  R2M13 --> R3M9
  R3M9 --> R4[R4-A, R4-B, R4-C]
  R4 --> R5[R5-A, R5-B, R5-C]
  PILOT{{Pilot college signed, baseline}} -.-> R1M17
  LAW{{Lawyer items 1, 2, 5, 7 to 11}} -.-> R1M17
  DL{{DigiLocker approval}} -.-> R1M7
  DLT{{DLT and WABA}} -.-> R1M10
  RZP{{Razorpay KYC}} -.-> R2M6
  INTAKE{{Real intake cycle}} -.-> R2M13
  HIST{{Historical spreadsheets}} -.-> R3M7
```

Code critical path: R1-M0, R1-M3, R1-M4, R1-M5, R1-M6, R1-M10, R1-M11, R1-M14, R1-M16; then R2-M1, R2-M2, R2-M6, R2-M9, R2-M10, R2-M11; then R3-M2, R3-M8. Go-live critical path is outside the code: pilot college signed, then the two-week baseline and the lawyer's answers, then R1-M17; R2 then waits for the college's intake cycle.

Lanes (at most 3 Claude lanes, handbook 5.8, plus the Codex lane Abhinav runs):

| Lane | R1 | R2 | R3 |
|---|---|---|---|
| A: platform and compliance | M0, M1, M2, M13, M16 | M4, M6, M7, M12 | M3, M4, M5, M6 |
| B: data and leads | M3, M4, M8, M9, M12, M15 | M1, M2, M8, M9, M11 | M7, M8 |
| C: channels, identity and AI | M5, M6, M7, M10, M11, M14 | M3, M5, M10 | M1, M2 |
| Codex (Abhinav runs it) | Tasks marked `lane: codex` inside any milestone: generated pgTAP rows, i18n strings, seed fixtures, adapter boilerplate, test scaffolds | same | same |

Lane C starts once R1-M3 lands. R3-M3 to R3-M6 need only R1 and R2-M3, so lane A starts them while R2 waits on its intake. Codex output goes through master-reviewer like any other diff and is never on the critical path.

---

## 4. External dependency tracker

The blueprint gives dates for only two items. Where a lead time is unknown, the last column is the step that finds it out; record the answer in this table.

| Item | Blocks | Lead time | Owner | Step to find out |
|---|---|---|---|---|
| Pilot college signed | Baseline, every go-live | Unknown | Abhinav | Shortlist colleges; record first meeting and signing dates |
| Two-week baseline of the current process | R1-M15, R1-M17 | 2 weeks (blueprint 8), after signing | Pilot college | Starts the day the college signs |
| Lawyer items 1, 2, 5, 7, 8, 9, 10, 11 | R1-M17 (5: R1-M13; 9: R1-M6, R1-M14; 10, 11: R1-M7; 8: R1-M10; 2, 7: R1-M12) | Unknown | Abhinav | Engage a DPDP lawyer, send blueprint 9.3, ask for a written turnaround date |
| Lawyer items 3, 4, 6 | R2-M13 (4: R2-M7) | Unknown | Abhinav | Same engagement as above |
| Processor agreement signed | R1-M17 | Unknown | Abhinav drafts with the lawyer; pilot college signs | Ask the college who signs and their review time |
| DigiLocker requester partner approval | R1-M7, R2-M4 | Unknown; blueprint says start in week 1 | Abhinav | File the partner application; ask the onboarding contact for review time |
| DLT registration: entity, headers, templates incl. OTP | R1-M5, R1-M10 | Unknown | Pilot college | Ask the chosen SMS gateway for typical entity, header and template approval times |
| WABA on INR billing | R1-M10 | Existing WABAs: deadline 31 Dec 2026 (blueprint 9.1) | Pilot college | Check whether the college has a WABA; the BSP states verification and template approval times |
| SMS gateway and WhatsApp BSP contracts | R1-M5, R1-M10 | Unknown | Abhinav | Request quotes; note onboarding time in each quote |
| AWS account and Bedrock India profile access | R1-M1, R1-M14 | Unknown | Abhinav | Request model access in the ap-south-1 console; record the status date |
| Supabase Pro plan per college | R1-M1, R1-M2, R1-M5 | Same day (plan upgrade) | Abhinav | Spend approval only |
| GuardDuty Malware Protection in ap-south-1 | R2-M4 | Unknown | Abhinav | Check the region in the AWS console; ClamAV if absent |
| Second break-glass person | R1-M1 | Unknown | Pilot college (IT head or DPO) | Name them at signing |
| SSO admin consent; named DPO; CERT-In contact | R1-M5, R1-M12, R1-M13 | Unknown | Pilot college | Ask at signing |
| Programme, fee, eligibility, prospectus content; Hindi review; retention periods | R1-M6, R1-M12 | Unknown | Pilot college | Content request list at signing |
| Razorpay merchant account and KYC; RBI PA authorisation check | R2-M6 | Unknown | Pilot college (account), Abhinav (check) | Razorpay states KYC time at sign-up |
| UGC refund values; seat matrix and reservation rules; ERP format | R2-M7, R2-M8, R2-M11 | Unknown | Pilot college | Request during the R1 pilot |
| Real intake cycle | R2 go-live, R2-M13 | Set by the college's academic calendar | Pilot college | Ask for application open and close dates at signing |
| Meta and Google lead form access, spend exports | R3-M6 | Unknown | Pilot college | Ask the college's marketing team |
| Historical intake spreadsheets | R3-M7 | Unknown | Pilot college | Ask for two past intakes' stage counts |
| DPDP Rules 3, 5 to 16 in force | All privacy milestones | 13 May 2027 (blueprint 9.1) | Abhinav | Re-check the gazette before launch |

---

## 5. Release gates

### R1 exit bar

| Exit-bar item (blueprint 8) | Satisfied by |
|---|---|
| pgTAP covers every R1 role and table | R1-M3, R1-M4, every R1 milestone's own tests |
| Security review by master-guardian | R1-M17 |
| R1 MUST rows: C-1 | R1-M6, R1-M12, R1-M13 |
| C-2 children | R1-M6, R1-M7, R1-M9, R1-M10 |
| C-4 Aadhaar | R1-M13 |
| C-5 breach and logs | R1-M1, R1-M2, R1-M4, R1-M13 |
| C-6 retention mechanism | R1-M12 |
| C-7 SMS and WhatsApp | R1-M10 |
| C-9 register and AI path | R1-M2, R1-M14 |
| C-12 accessibility | R1-M6, R1-M16 |
| Lawyer items 1, 2, 5, 7, 8, 9, 10, 11 in writing | R1-M17 (external) |
| Processor agreement signed | R1-M13 (mechanism), R1-M17 (signature) |
| DigiLocker approved, interim sign-off, or adults only | R1-M7, R1-M17 |
| Real pilot cohort uses the flow | R1-M17 |
| Counsellor daily adoption above 90 percent | R1-M15 (measure), R1-M17 (report) |
| Unassigned enquiries below 1 percent | R1-M8, R1-M15 |
| Median first response cut 50 percent | R1-M11, R1-M15 |
| Zero unauthorised access | R1-M3 (`rls_matrix_r1.test.sql` on the deployed commit), R1-M4 (`access_denied`, `privileged_read`), R1-M15 (measure), R1-M17 (monthly review) |
| Scrutiny baseline started for R2 | R1-M17 |

### R2 exit bar

| Exit-bar item | Satisfied by |
|---|---|
| pgTAP covers every R2 role and table | R2-M1 and each R2 milestone |
| Concurrency and webhook replay tests | R2-M6, R2-M9 |
| R2 MUST rows: C-3 | R2-M1, R2-M8 |
| C-4 uploads | R2-M2, R2-M4 |
| C-8 refunds and anti-ragging | R2-M7, R2-M10 |
| C-11 payments | R2-M6 |
| C-12 accessible offer letters | R2-M10 |
| Lawyer items 3, 4, 6 | R2-M13 (external) |
| Median scrutiny time cut 30 percent | R2-M5, R2-M12, against the baseline from R1-M17 |
| Zero unreconciled payments at intake close | R2-M6, R2-M9 |
| Zero wrong seat allocations | R2-M9 |
| 100 percent ERP handover acknowledged | R2-M11 |

### R3 exit bar (ACCEPTED in blueprint v3.3)

| Item | Satisfied by |
|---|---|
| pgTAP covers MKM, MKE and every R3 table | R3-M3 and each R3 milestone |
| Injection suite: zero proposals from injected text, zero off-record, zero without a staff request | R3-M1 |
| Extraction: fields under 98 percent per board never pre-filled | R3-M2 |
| Golden 95 percent tool choice, zero permission violations | R3-M8 |
| No message to a minor from a non-minor-safe automation; quiet hours held | R3-M5 |
| Withdrawals applied in one job cycle across campaigns and automations | R3-M4, R3-M5 |
| Forecast reproduces a hand-checked intake within its band, or shows "Not enough data yet" | R3-M7 |
| Real staff use proposals and campaigns, logged | R3-M9 |

No exit-bar item in any release is left without a milestone.

---

## 6. Definition of done (every milestone)

| Check | Bar |
|---|---|
| Tests | All CI checks green on the head commit; the milestone's named tests exist and run a nonzero count |
| RLS | Every table the milestone adds or changes has pgTAP rows for every role and operation, regenerated from `rbac.yaml` |
| Audit | Every write, reveal, export, refused access and privileged read it adds writes an `audit_log` row; a test proves it |
| No personal data in logs, errors, analytics, caches or push | Logger, GlitchTip, analytics guard and cache-after-logout tests pass for its pages |
| Minors | Any new list, send, export or AI path has a test that a minor's profile is excluded where C-2 says |
| Accessibility and language | axe clean on new pages; English and Hindi strings complete |
| Review | master-reviewer PASS on the head SHA; UI milestones also pass master-slop-check by master-auditor; production deploys also need Abhinav's approval |
| Docs | README or runbook section for anything ops-facing; `rbac.yaml` and section refs updated; `plan/progress.md` entry |
| Demo | The milestone's demo runs on staging on a low-end Android profile, recorded |

---

## 7. Version 1 gaps and how version 2 resolves them

| # | Gap | Decision (Abhinav, 18 Dec 2026) | Where |
|---|---|---|---|
| 1 | R3 had no exit bar | Proposed bar ACCEPTED | Blueprint 8; section 5 |
| 2 | R1 funnel reached "application" | R1 funnel stops at contacted and qualified | Blueprint 7.2, 8; R1-M15 |
| 3 | DLT ids and MKM/MKE imports needed in R1 | CRM admin enters DLT ids in a plain field; manager stays R3; R1 imports by ADM and DIR | Blueprint 8; R1-M9, R1-M10 |
| 4 | Refused reads not measurable | Log refused reveals, forbidden API calls, permission errors and privileged reads | Blueprint 2.3, 4.5, 7.32; R1-M4 |
| 5 | My Day lead score undefined | Follow-up due, then enquiry age; no lead score until R5 | Blueprint 7.1, 2.3; R1-M9 |
| 6 | CUET import unplaced | R2-M8 | Blueprint 8; R2-M8 |
| 7 | 5 R2 reports unnamed | Roadmap's 5 kept | R2-M12 |
| 8 | Forecast needs two intakes | College's historical spreadsheets, else "Not enough data yet" | Blueprint 8; R3-M7 |
| 9 | No second person for break-glass or review | College IT head or DPO; deploys need master-reviewer PASS plus Abhinav | Blueprint 1.3; R1-M1 |
| 10 | Risk 10.7 contradicted section 8 | Order inside each release, release order per section 8 | Blueprint 10.7 |
| 11 | Stale v2 and v3 wording; state language | v2 means R4, v3 means R5; state language before a non-Hindi-state R1 pilot | Blueprint 3.1, 5, 7.8, 7.13 |
| 12 | No scrutiny baseline | Measured during the R1 pilot | Blueprint 8; R1-M17, R2-M5 |
| 13 | Aadhaar upload detection in R2 | Type list plus detector on PDF text layers in R2; images from R3 OCR | Blueprint 7.13; R2-M4 |

Outside review (blueprint v3.3 items 1 to 4): seat allocations (R2-M1, R2-M9), no gateway expiry and no over-offering in the pilot (R2-M9), `enquiry_ref` and retention lawyer items in R1 (R1-M6, R1-M12, R1-M17), identity matching on turning 18 (R1-M7). The `expire_by` finding came from the reviewer and was not independently checked; the design no longer depends on it either way.

---

## 8. Build estimate and go-live

### Assumptions
1. Up to 3 Claude lanes run each night (handbook 5.8). A night is one master-builder cycle on tasks of 30 to 90 minutes from one milestone, then master-reviewer; a FIX goes to the next night.
2. Abhinav reviews in the day and gives every merge to `main` and every production deploy its go. Review time is the main daytime cost (planner assumption: 1 to 2 hours a day).
3. The Codex lane, run by Abhinav, takes `lane: codex` tasks. It adds capacity but is not on the critical path, so it narrows the ranges toward the low end rather than changing them.
4. 6 build nights a week. The night ranges already include one fix round per milestone and one in three milestones needing a second.
5. Weeks count from the night R1-M0 starts. Infrastructure steps that spend money or create accounts wait for Abhinav's OK for each item (handbook 5.1) and happen in the day.

### Code-complete

| Release | Milestones | Lane-nights (sum) | Critical-path nights | Code-complete |
|---|---|---|---|---|
| R1 | 18 | 28 to 46 | 14 to 23 | Week 4 to 6 |
| R2 | 13 | 17 to 30 | 10 to 17 | Week 6 to 10 (starts after R1-M16, overlaps the R1 pilot) |
| R3 | 9 | 13 to 22 | 4 to 7 after R2-M10 | Week 8 to 12 (lane A starts R3-M3 to M6 during R2) |

R1 to R3 code-complete: about 8 to 12 weeks, against the year-plus that version 1's single-builder person-weeks added up to.

### Go-live

Go-live is bound by external gates, not by coding. Agents cannot speed any of them up, so all of them start in week 1, in parallel with R1-M0.

| Release | Earliest go-live | What decides it |
|---|---|---|
| R1 | Code-complete plus about 1 week of staging trial with college staff: week 5 to 7 at the very earliest | Only if, by then, a pilot college is signed, its 2-week baseline is done, the 8 R1 lawyer answers and the processor agreement are in, and DLT is live (else email OTP only), WABA is ready (else SMS and email only) and DigiLocker is approved (else adults only). Each of these has an unknown lead time (section 4), so the realistic R1 go-live is the later of week 5 to 7 and the last of these to close. |
| R2 | The pilot college's next application window | A real intake cycle (date from the college), Razorpay KYC, lawyer items 3, 4, 6. If the window is months away, R2 stays code-complete and is trialled on staging with a synthetic intake. |
| R3 | With or after R2 go-live; campaigns and lead forms can go live in the next recruitment season | DLT promotional and WhatsApp marketing templates approved, Meta and Google lead form access, historical spreadsheets for the forecast. |

Top calendar gates, in order of likely delay: signing a pilot college (everything waits on it, including the baseline); the lawyer's written answers; DigiLocker partner approval (adults-only fallback exists). The WABA INR deadline of 31 Dec 2026 applies only if the college already has a WABA.
