# R1 gate

Use the [exit bar](roadmap.md#r1-exit-bar) and [MUST requirements](blueprint.md#92-requirements-and-design-changes).
Links show what CI checks. Read the results for the deployed commit. Pilot outcomes need college records.

| Item | Evidence | Status | What is missing |
| --- | --- | --- | --- |
| Every R1 role and table | [pgtap](../.github/workflows/ci.yml#L43) [rls_matrix_r2.test.sql](../supabase/tests/database/rls_matrix_r2.test.sql) [tenant_guard.test.sql](../supabase/tests/database/tenant_guard.test.sql) [postgrest-probe](../.github/workflows/ci.yml#L136) [postgrest-probe.int.test.ts](../apps/worker/test/postgrest-probe.int.test.ts) | met in code | |
| Security review by master-guardian | [follow-ups](followups.md): first pass by Codex on `a1dfd0d`, all three findings fixed | open in code | Record the guardian PASS for the release commit. |
| C-1 Notices, consent, rights and grievances | [pgtap](../.github/workflows/ci.yml#L43) [consents_append_only.test.sql](../supabase/tests/database/consents_append_only.test.sql) [privacy_requests.test.sql](../supabase/tests/database/privacy_requests.test.sql) [withdraw_link.test.sql](../supabase/tests/database/withdraw_link.test.sql) [send_family_withdrawal.test.sql](../supabase/tests/database/send_family_withdrawal.test.sql) [e2e](../.github/workflows/ci.yml#L93) [privacy-self-service.spec.ts](../apps/web/e2e/privacy-self-service.spec.ts) [postgrest-probe](../.github/workflows/ci.yml#L136) [withdrawal-stops.int.test.ts](../apps/worker/test/withdrawal-stops.int.test.ts) | open in code | Notify people when the DPO replies and confirm the DPO contact appears in each reply. |
| C-2 Children and guardians | [e2e](../.github/workflows/ci.yml#L93) [age-gate.spec.ts](../apps/web/e2e/age-gate.spec.ts) [analytics-guard.spec.ts](../apps/web/e2e/analytics-guard.spec.ts) [pgtap](../.github/workflows/ci.yml#L43) [parent_start.test.sql](../supabase/tests/database/parent_start.test.sql) [is_adult.test.sql](../supabase/tests/database/is_adult.test.sql) [send_guards.test.sql](../supabase/tests/database/send_guards.test.sql) [postgrest-flows](../.github/workflows/ci.yml#L168) [turning18.int.test.ts](../apps/worker/test/turning18.int.test.ts) [postgrest-probe](../.github/workflows/ci.yml#L136) [import-dob.int.test.ts](../apps/worker/test/import-dob.int.test.ts) | open in code | Keep the parent path closed until verification is approved and wire delivery of handover notices. |
| C-4 Keep Aadhaar out of R1 forms, imports and messages | [unit](../.github/workflows/ci.yml#L34) [aadhaar-detector.test.ts](../packages/core/src/aadhaar/aadhaar-detector.test.ts) [service.test.ts](../packages/core/src/enquiry/service.test.ts) [check.test.ts](../packages/core/src/imports/check.test.ts) [inbound.test.ts](../packages/core/src/messaging/inbound.test.ts) [webhook.test.ts](../packages/core/src/messaging/webhook.test.ts) | met in code | |
| C-5 Breach clocks, notices and Indian logs | [pgtap](../.github/workflows/ci.yml#L43) [breach_register.test.sql](../supabase/tests/database/breach_register.test.sql) [breach_notice.test.sql](../supabase/tests/database/breach_notice.test.sql) [audit_chain.test.sql](../supabase/tests/database/audit_chain.test.sql) [postgrest-probe](../.github/workflows/ci.yml#L136) [breach-clocks.int.test.ts](../apps/worker/test/breach-clocks.int.test.ts) [unit](../.github/workflows/ci.yml#L34) [pack.test.ts](../packages/core/src/breach/pack.test.ts) [ship.test.ts](../packages/core/src/audit/ship.test.ts) [observability.test.ts](../infra/test/observability.test.ts) | open in code | Schedule daily audit archiving and verify alerts, log retention and breach reporting in a drill. |
| C-6 Retention, holds and erasure | [pgtap](../.github/workflows/ci.yml#L43) [retention_floor.test.sql](../supabase/tests/database/retention_floor.test.sql) [erasure_restricted.test.sql](../supabase/tests/database/erasure_restricted.test.sql) [erasure_two_person.test.sql](../supabase/tests/database/erasure_two_person.test.sql) [purge.test.sql](../supabase/tests/database/purge.test.sql) [postgrest-probe](../.github/workflows/ci.yml#L136) [purge.int.test.ts](../apps/worker/test/purge.int.test.ts) | open in code | Connect the 48 hour notice sender before retention can delete records. |
| C-7 SMS and WhatsApp | [pgtap](../.github/workflows/ci.yml#L43) [templates_api.test.sql](../supabase/tests/database/templates_api.test.sql) [send_guards.test.sql](../supabase/tests/database/send_guards.test.sql) [unit](../.github/workflows/ci.yml#L34) [sms-send.test.ts](../packages/core/src/messaging/sms-send.test.ts) [runtime.test.ts](../packages/core/src/messaging/runtime.test.ts) [e2e](../.github/workflows/ci.yml#L93) [messaging.spec.ts](../apps/web/e2e/messaging.spec.ts) | open in code | Connect real providers and the DND check using approved templates and number-specific opt-ins. |
| C-9 Vendor register and India-only AI path | [pgtap](../.github/workflows/ci.yml#L43) [sub_processors.test.sql](../supabase/tests/database/sub_processors.test.sql) [unit](../.github/workflows/ci.yml#L34) [college-stack.test.ts](../infra/test/college-stack.test.ts) [live-logic.test.ts](../infra/test/live-logic.test.ts) | open in code | IAM limits the worker to India but the agent call path is missing. |
| C-12 WCAG 2.2 AA and bilingual notices | [e2e](../.github/workflows/ci.yml#L93) [public-a11y.spec.ts](../apps/web/e2e/public-a11y.spec.ts) [a11y-every-page.spec.ts](../apps/web/e2e/a11y-every-page.spec.ts) [unit](../.github/workflows/ci.yml#L34) [Hindi coverage](../apps/web/lib/i18n-missing-keys.test.ts) | waits on outside | Complete keyboard and phone checks and get the notices reviewed in the pilot languages. |
| Written lawyer answers 1, 2, 5, 7, 8, 9, 10 and 11 | no test found | waits on outside | File the eight written answers below. |
| Signed processor agreement | [pgtap](../.github/workflows/ci.yml#L43) [onboarding_gate.test.sql](../supabase/tests/database/onboarding_gate.test.sql) [e2e](../.github/workflows/ci.yml#L93) [onboarding.spec.ts](../apps/web/e2e/onboarding.spec.ts) | waits on outside | Obtain both signatures and record the signed copy and two hour breach commitment. |
| DigiLocker, approved interim method or adults only | [pgtap](../.github/workflows/ci.yml#L43) [parent_path_closed.test.sql](../supabase/tests/database/parent_path_closed.test.sql) [e2e](../.github/workflows/ci.yml#L93) [digilocker.spec.ts](../apps/web/e2e/digilocker.spec.ts) [parent-path-setup.spec.ts](../apps/web/e2e/parent-path-setup.spec.ts) | waits on outside | Record the chosen route and any required sign-off since the tests use a stand-in. |
| Real pilot cohort | no test found | waits on outside | Log a college counsellor working real enquiries from the site through My Day to a WhatsApp reply. |
| Daily counsellor adoption above 90% | [pgtap](../.github/workflows/ci.yml#L43) [pilot_metrics.test.sql](../supabase/tests/database/pilot_metrics.test.sql) [e2e](../.github/workflows/ci.yml#L93) [overview.spec.ts](../apps/web/e2e/overview.spec.ts) | waits on outside | Show more than 90% on every counted working day. |
| Unassigned enquiries below 1% | [pgtap](../.github/workflows/ci.yml#L43) [assignment.test.sql](../supabase/tests/database/assignment.test.sql) [pilot_metrics.test.sql](../supabase/tests/database/pilot_metrics.test.sql) [postgrest-probe](../.github/workflows/ci.yml#L136) [assignment.int.test.ts](../apps/worker/test/assignment.int.test.ts) [pilot-metrics.int.test.ts](../apps/worker/test/pilot-metrics.int.test.ts) | waits on outside | Show a peak below 1% on at least 100 enquiries. |
| Median first response cut by 50% | [pgtap](../.github/workflows/ci.yml#L43) [first_response.test.sql](../supabase/tests/database/first_response.test.sql) [pilot_metrics.test.sql](../supabase/tests/database/pilot_metrics.test.sql) [postgrest-probe](../.github/workflows/ci.yml#L136) [pilot-metrics.int.test.ts](../apps/worker/test/pilot-metrics.int.test.ts) | waits on outside | Show a median at most half the college baseline, including waits so far. |
| Zero unauthorised access | [pgtap](../.github/workflows/ci.yml#L43) [rls_matrix_r2.test.sql](../supabase/tests/database/rls_matrix_r2.test.sql) [access_denied.test.sql](../supabase/tests/database/access_denied.test.sql) [read_contact.test.sql](../supabase/tests/database/read_contact.test.sql) [pilot_metrics.test.sql](../supabase/tests/database/pilot_metrics.test.sql) [postgrest-probe](../.github/workflows/ci.yml#L136) [postgrest-probe.int.test.ts](../apps/worker/test/postgrest-probe.int.test.ts) | waits on outside | Check scope tests on the deployed commit and sign the monthly review of denials, privileged reads and emergency access. |
| R2 scrutiny baseline started | no test found | waits on outside | Have the college start timing document checks and record the first sample. |

## Open in code

Numbers refer to [follow-ups](followups.md). Later fixes take precedence. Conditional work says when it applies.

- R1-M3 review 7. Check staff details exposed before the second factor. Track lead sub-reasons, DOB document source and later R5 scoring separately.
- R1-M4 build 2. Test first read, reveal and export after sign-in without a membership.
- R1-M4 build 3. The worker schedules daily audit shipping and alerts on a broken chain; none of it has run against AWS.
- R1-M4 build 5. Cover remaining data routes with denial logging and set the trusted proxy count.
- R1-M4 build 8. Log forbidden stage changes when R2 adds transition rules.
- R1-M4 build 9. Separate phone and email blind indexes by prefix when reindexing.
- R1-M4 build 11. Document trigger handling for data-only restores and verify the original audit chain byte for byte.
- R1-M4 build 12. Rate limit anonymous denial logs per trusted address.
- R1-M4 build 13. Keep shipping batches until one has fewer than 5,000 rows.
- R1-M4 build 14. Pass the signed-in identity from cookie sessions to the denial logger on forbidden requests.
- R1-M4 build 16. Document the new staff account needed after a first sign-in by email code.
- R1-M6 build 5. Check staff leads for matching phone or email indexes during adult enquiry and route duplicates to merge.
- R1-M6 build 8. Cache the widget in Next and CloudFront if embed traffic warrants it.
- R1-M6 build 9. Archive programmes instead of deleting them if the college needs removal.
- R1-M6 build 13. Add a forward migration for Hindi entrance criteria if an earlier catalogue schema was deployed.
- R1-M6 build 14. Store large Setup drafts on the server if the cookie limit causes lost input.
- R1-M8 build 10. Exercise the three-lead merge restriction against a real database end to end.
- R1-M8 build 11. Automate the two-session race between manual and automatic assignment.
- R1-M8 build 14. Show cancelled follow-ups separately if the college requests them.
- R1-M2 build 1. If analytics resumes, deploy Umami in Mumbai and wire its settings. Keep analytics off for the pilot.
- R1-M2 build 4. Split the collector into a separate log group if drain traffic hides app logs.
- R1-M2 build 5. Restrict GlitchTip administration to trusted addresses or staff SSO.
- R1-M2 build 8. Test a real minor profile for analytics calls and cookies.
- R1-M2 build 14. Configure GlitchTip mail so reset links stay out of logs.
- R1-M12 build 1b. Pass a sender for 48 hour notices into the purge job.
- R1-M12 build 1d. Send a link to the privacy page when the DPO replies.
- R1-M12 build 5. Include R1-M14 tools in tests that exclude restricted profiles when those tools land.
- R1-M12 build 7. Test sibling separation in an access export over HTTP.
- R1-M7 build 3. Reuse the verified parent contact for a returning parent adding another child after the pilot.
- R1-M7 build 4. Revisit contacts shared by adult applicants and parents when staff can merge accounts.
- R1-M7 build 5. Call the verified DOB function from the future document check.
- R1-M7 build 6. Let people claim a staff-created lead by reference and verified contact.
- R1-M7 fix round 4. Model siblings in the fake backend and test the merge refusal on screen.
- R1-M7 merge of R1-M10 4. Schedule the daily turning-18 job separately from the worker service.
- R1-M9 build 1. Record proven import consent with source and notice version. Keep marketing blocked without it.
- R1-M9 build 2. Implement Web Push and schedule reminders and expired import cleanup.
- R1-M9 build 3. Add WhatsApp to My Day suggestions. Application and fee rules wait for R2.
- R1-M9 build 8. Add audited calls from My Day if counsellors request them.
- R1-M11 build 3. Support correcting the profile on a single message.
- R1-M15 build 3. Make working days configurable if the pilot week differs from Monday to Saturday.
- R1-M16 build 7. Reject nested programme arrays in the adult enquiry function.

## Decided by Abhinav (2026-12-22)

Items that need code are built in R1 gate prep 3. The six marked Built below came with the branch `gate-db-fixes`.

- R1-M3 review 2. The [implemented rule](../supabase/tests/database/memberships.test.sql) stays: no one gives themselves a role, and the director role needs a second approver.
- R1-M6 build 11. Sign-in contacts stay in Supabase Auth for now. There are no real users yet, so nothing is disclosed yet. The plaintext exception goes into the privacy notice before the first real user.
- R1-M12 build 4. The sign-in record is deleted at purge, only after checking that no other active profile uses it. Built: [deletion_leaves_nothing.test.sql](../supabase/tests/database/deletion_leaves_nothing.test.sql), and [purge.int.test.ts](../apps/worker/test/purge.int.test.ts) asks the sign-in service.
- R1-M8 build 1. As in the original prototype: a lead no rule takes stays unassigned and shows in the Overview alert and under the Unassigned filter in Leads. This is built. At college setup, add a last rule with no programme to catch the rest.
- R1-M2 build 10. Abhinav and the college DPO are on the alert topic, with a named rotating responder.
- R1-M2 build 15. After an unhandled rejection the worker logs safely and exits so ECS restarts it.
- R1-M12 build 6. The two DPO counts: starts still incomplete after seven days, and profiles currently frozen by verified DOB. Built: [withdraw_link.test.sql](../supabase/tests/database/withdraw_link.test.sql).
- R1-M7 build 1. The pilot starts with adults only unless the college has approved verification in writing.
- R1-M7 build 2. Handover notices wait for written clearance and college-approved service templates. Built and off: the job gives a sender nothing until `app.settings.handover_notices_ref` is recorded by hand ([turning18.test.sql](../supabase/tests/database/turning18.test.sql)).
- R1-M10 build 3 and R1-M11 build 4. STOP opts that number out of marketing and keeps the link. Built: [stop_opt_out.test.sql](../supabase/tests/database/stop_opt_out.test.sql).
- R1-M10 build 12. A WhatsApp sign-in code after SMS fails needs channel consent unless the lawyer clears the fallback.
- R1-M11 build 2. One unread count per thread for the pilot, shared with the team lead.
- R1-M11 build 6. A team lead who is also an administrator sees Inbox on the phone bar. Identity checks stay on Home.
- R1-M12 merge of main 1 and R1-M11 build 7. Freeze and restriction stay separate. Unshared threads are cleared at frozen deletion and later contact starts a new hold. Built, at the nightly purge too: [deletion_leaves_nothing.test.sql](../supabase/tests/database/deletion_leaves_nothing.test.sql).
- R1-M15 build 8. Deployment requires a green ci-pass for that commit, enforced in the deploy guard, which reads the CI run that holds that job.
- R1-M16 build 9. Reminders are off on shared devices and need a fresh opt-in. Built: [push.spec.ts](../apps/web/e2e/push.spec.ts) and [imports_push.test.sql](../supabase/tests/database/imports_push.test.sql).
- R1 security review 2 and 3. The Leads search text moves out of the page address and out of saved views. A search can then no longer be bookmarked.
- R1-M4 build 6. The KMS and S3 clients are approved. A developer machine keeps its local key. Staging and production use them for contact encryption, imports and the audit archive (M6 4, M8 4, M9 5, M12 8, M2 6). Not yet run against AWS.

Decided by the conductor on 22 December, as Abhinav left the remaining gate choices to the conductor's recommendation: an expired Leads search says it has ended.

## Waits on an outside party

### Lawyer

Get written answers to [blueprint 9.3](blueprint.md#93-needs-a-lawyer-before-real-applicant-data-goes-in).

- 1. Does the education exemption cover prospects or the gap between offer and enrolment?
- 2. Set retention and legal holds by data class. Approve the pre-erasure notice and periods for known senders' raw events before adding their purge.
- 5. Approve processor duties, two hour escalation, breach wording and delivery after withdrawal. Confirm IP logging and archive requirements.
- 7. Does the one year floor apply? Resolve erasure timing, consent proof, profile IDs and shared sibling threads.
- 8. Confirm the one reply and seven day hold for unknown senders. Check consent for WhatsApp code fallback.
- 9. Does AI need separate consent or notice wording? Review the vendor list, countries and agreement dates.
- 10. May processing continue for 30 days after age 18? Confirm how to notify both accounts.
- 11. Confirm adult and guardian proof, any interim method and the evidence to retain.

### College, providers and devices

- Have the college sign the agreement, name DPO and CERT-In contacts and supply admissions contact details.
- Set the DPO name and contact on every rights reply. Record the college as fiduciary and the service as processor.
- Record the [breach drill](../infra/runbooks/breach-drill-record.md). Test the four clocks, bulk notices and on-call delivery.
- Obtain DigiLocker partner approval and verify the real adapter before enabling that route. File any interim approval.
- Register DLT headers, IDs and breach texts. Approve the reference and withdrawal slots with DLT and Meta. Update old marketing templates.
- Confirm WhatsApp business billing in INR. Test SMS, DND, email, WhatsApp replies and Web Push with real providers.
- Have a native reader review all Hindi. Publish versioned notices with the Hindi college name and current parent wording. Add the state language where needed.
- Define Qualified and confirm working days. Measure at least two weeks before the pilot. Have the administrator record the baseline.
- Onboard the pilot college in production. Save all four metrics, the access review and the first R2 scrutiny timings.
- Sign the [device checklist](../infra/runbooks/device-checklist.md) with screenshots on a 3 GB Android phone on slow 4G and an installed iPhone PWA.

### Staging and CI

- Expose only the API schema on hosted Supabase. Provision college keys, the wrapped blind index and the shared session secret.
- On a real AWS account, where the KMS and S3 clients have never run, test contact encryption for enquiries, lead edits, reveal and DPO identification. Test imports on S3.
- Check the Supabase log location, vendor register and payment provider authorisation. Verify the India model path before any agent use.
- Send an Auth event through the real drain to Mumbai within five minutes. Check pgaudit, clock sync, 365 day storage and audit Object Lock.
- Verify daily audit shipments use governance mode in staging and compliance mode in production. Check the alert watcher reaches the DPO and Abhinav.
- Test GlitchTip startup, health and email. Inspect framework errors for personal data and reset links. Tune alarms and confirm recipients.
- Check CI on the Supabase image, including role scopes, parent flows, imports, assignment load, privacy, messaging, breach clocks and pilot metrics.
- Run the Inbox against PostgREST. Time [50,000 leads](../supabase/perf/README.md) with concurrent users. Retest before 200,000.
