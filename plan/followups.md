# Follow-ups carried between milestones

Each item names the milestone whose builder must close it. Builders: read the items for your milestone before starting.

## From R1-M3 review (PASS 9a79f6f, 2026-12-18)

None of these can be reached today (no write function in `api` yet). Each must be closed by the milestone that first makes it reachable.

1. **CLOSED in R1-M8** (migrations `20261219200200_lead_work_policies.sql` and `...200400_lead_work_writes.sql`; `lead_actions.test.sql`, `leads_scope.test.sql`, regenerated matrix). Was: **Write policies coarser than blueprint 4.3**:
   - TC cannot move a queue lead to another stage (WITH CHECK denies it), though 4.3 gives TC `lead.edit` (fields, stage).
   - CNS can move its own lead to another team, though `lead.assign` is "." for CNS.
   - CNS can create a lead owned by another counsellor.
   - Add matrix rows whose update moves a row across owner, team or stage (today the update templates only touch `updated_at`).
2. **ADM self-grant** (before the Users and Roles setup page, R1-M5 or the milestone adding membership writes): ADM can insert a DIR membership for itself. Default rule, pending Abhinav: no one grants themselves any role; granting DIR needs a second approver.
3. **Soft-deleted staff keep access** (R1-M5): helpers check `status` only. Add `su.deleted_at is null`, and the same for account holders, with a pgTAP case.
4. **Parent link to an adult profile** (R1-M7): nothing stops a `can_view` link to an adult's profile, which would give that parent contact and sensitive data. Enforce with the turning-18 rules when link writes land.
5. **Limited grants need their own definer function** (milestone adding the first limited view): policies call `app.can` without `allow_limited`, so a limited view cannot opt in through RLS.
6. **Hosted Supabase exposure** (R1-M1 deploy): `api`-only exposure is set in `supabase/config.jsonc`, which governs the local stack only; set the same on each hosted project.
7. Minor: `staff_users` (P2) readable by ADM at aal1; `leads` lacks `sub_reason`, DOB source document and `lead_score` (R5); `list_leads` checks permissions per row with no cache (watch on large colleges, R1-M16 performance).

## From R1-M4 build

1. **`app.mfa_ok()` returns NULL, not false, for staff whose token has no `aal` claim** (R1-M5, which owns the token and sign-in). A plpgsql caller that writes `if not app.mfa_ok()` lets that caller through. R1-M4's own code uses `app.mfa_ok() is not true` (found by `reveal.test.sql`). Make `mfa_ok` return false and add a pgTAP case.
2. **A first-time reveal, export or read needs a caller who has a membership; a token with no membership is `not_permitted`.** Check this still holds when R1-M5 adds sign-in and invitations.
3. **Wire the daily shipper** (R1-M1 deploy or the milestone adding scheduled jobs): a worker entry that builds `postgrestAuditSource` (service key) and `s3ObjectLockStore` (needs `@aws-sdk/client-s3`), runs `shipAudit` once a day in GOVERNANCE mode on staging and COMPLIANCE on production, and fails loudly on `AuditChainBroken`. Then run `infra/test/live/audit-ship.int.test.ts` on staging.
4. **Alerts have no recipient.** `reveal_limit`, `access_denied_flood` and `chain_broken` are rows in `audit_log`. Route them to the DPO and the owner when notifications exist.
5. **Put the layer that answers 401 and 403 in front of PostgREST** (R1-M5 or the web app milestone): wrap its handler with `withAccessDeniedAudit` and `postgrestDeniedSink`, and set `trustedHops` to the number of proxies we run in front of it (CloudFront and the load balancer each append one entry). Until then nothing calls `api.log_access_denied`.
6. **Add `@aws-sdk/client-kms` and `@aws-sdk/client-s3`** (needs Abhinav's approval). `awsKmsApi` and `s3ObjectLockStore` take the SDK as an argument and have never run against AWS. Provision the per-college KMS key and `BLIND_INDEX_KEY_WRAPPED` first (README, "Provisioning").
7. **CLOSED in R1-M8.** Every leads write that changes contact data goes through `protectContact` (`createLeadArgs`, `updateLeadContactArgs` in `packages/core/src/leads`, route tests, and a source scan in `leads.test.ts`); the database writes the masks only from the values the app passes, and its CHECKs pin their shape. Was: **Each leads write that changes contact data must go through `protectContact`.**
8. **A forbidden stage transition** (R2): its refusal must call `app.audit_denied`, and `access_denied.test.sql` has the convention guard that fails if it does not.
9. Minor: the blind index does not tell phone from email by prefix in any way R1 can observe (the normalised strings never overlap); the prefix is defence in depth.
10. **CLOSED in R1-M8.** `api.read_contact` returns ciphertext and writes a `privileged_read` row (`read_contact.test.sql`); the web `revealAction` decrypts server side, with a reason (8 characters or more) it uses `api.reveal`. Was: **The everyday full-contact path is not built**. `api.reveal` serves only holders of `pii.reveal_with_reason` (DIR, ADM, DPO, TL). Counsellors on their own leads, the team leader on the team's and the telecaller (phone only, 4.4) hold `pii.contact.full` and need the number without a reason. That path must return ciphertext, not plaintext, and write a `privileged_read` row, so the app decrypts it with `revealContact` and every full-contact read is still in the log.
11. **Restore runbook** (R1-M1 runbooks, before any restore drill): a data-only restore must disable user triggers, and the audit triggers are `ENABLE ALWAYS`, so `session_replication_role = replica` does not skip them. Restoring `audit_log` itself must keep its rows byte for byte (including `prev_hash` and `hash`) or the chain will not verify.
12. **The anonymous 401/403 allowance is shared** (20 a minute for all anonymous callers, `api.log_access_denied`): anyone can exhaust it, which hides other anonymous denials for that minute (the `access_denied_flood` alert row still says it happened). Per-address buckets need a trusted client address; revisit once the layer passes one (`trustedHops`).
13. **Wire `shipAudit` to loop until a short batch** when the daily job is scheduled: one run ships at most `limit` rows (5000), so a busy day needs repeated runs, and the next run always starts with the previous shipment's own `audit_shipped` row.

14. **STILL OPEN, now R1-M6's** (R1-M8 added no `/api/v1` data route: every M8 route lives under `/staff` and refuses by redirect or by an `app.audit_denied` row from the database): **Wire `withAccessDeniedAudit` into `apps/web`**: R1-M5's 401 and 403 answers write no `access_denied` row yet. Decide whether anonymous sign-in refusals count, with the same chain-lock argument as the OTP exemption. Set `trustedHops` to the real proxy count (item 5).
15. **CLOSED in R1-M8.** `requireStaff`, `proxy.ts` and `staffPost` check the session kind and the SSO provider (`isStaffSso`); `session.test.ts` (`isStaffSso`) and every route test. Was: **Staff can reach a session through the applicant email OTP form**; SSO is enforced only when a staff role is claimed.
16. **`app_metadata.provider` is the first provider**, so a person whose account began as email OTP can never claim a staff role (pinned by a users_roles test). Expect support cases; document the fix path (new account) in the onboarding runbook.
17. **`na_typed` and `na_otp` cookies hold a phone or email signed, not encrypted** (httpOnly, 2 and 10 minutes). Low; encrypt if a later review asks.
18. **Builds need Node 22 or later** (`pnpm build` fails on Node 20). Add an `engines` field or `.node-version` with the next tooling change.
19. **pgTAP shim lesson**: a vanilla PostgreSQL cluster hides NOT NULL columns of Supabase's `auth` schema; only the CI run on the Supabase image counts. Every fixture that inserts into `auth.*` must supply every required column.

## From R1-M8 build

1. **A lead no rule matches has no team** and is visible only to the Director (the Administrator sees it masked). The Stages and rules page warns when no active catch-all rule exists. Decide with Abhinav whether a missing catch-all should fall back to the director's team (R1-M16).
2. **`enquiry_ref` is `NA-<yy>-<6 digits>` and the parent link is `/start/parent`** (the minor page of Add lead). R1-M6 and R1-M7 own the public enquiry form and the parent flow; reconcile the ref format and the link at merge.
3. **`20261218300500_rbac_sync.sql` has a changed hash comment** (regenerated by `pnpm rbac:generate`). It will conflict trivially with R1-M6's regeneration; run `pnpm rbac:generate` at merge instead of resolving by hand.
4. **Staging and production contact crypto needs a KMS client** (item 6 of the R1-M4 list): `createKeyProvider` refuses `APP_ENV` staging or production until `@aws-sdk/client-kms` is added, so Add lead, the contact edit and Reveal answer "crypto unavailable" there. Local and test use the local key provider.
5. **The `postgrest-probe` job now runs `pnpm test:int:load`** (1,000 parallel enquiries, one assignment cycle) after the probe. It was never run on the Supabase image; the first CI run is its first execution.
6. **Mutant F is equivalent** (merge requiring `lead.merge` on the duplicate as well as the kept lead): defence in depth, with no separately observable difference, so no pgTAP can turn red on it.
7. **The assignment job is a function, not yet a schedule.** `api.svc_run_assignment` is called by the service role; nothing calls it on a timer. Wire it to the worker with the daily shipper (R1-M4 items 3 and 13), every minute for new enquiries.
8. **Reveal in the web app and the 30-a-day cap**: a reveal with a reason counts toward the cap from R1-M4; `read_contact` (everyday path) has no cap but writes a row each time. Revisit if a counsellor's own-lead reads become noisy in the audit log.
9. **Hindi strings for the leads screens are written by the builder, not reviewed by a native reader** (`apps/web/lib/leads-copy.ts`).
