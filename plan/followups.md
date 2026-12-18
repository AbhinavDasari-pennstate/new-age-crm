# Follow-ups carried between milestones

Each item names the milestone whose builder must close it. Builders: read the items for your milestone before starting.

## From R1-M3 review (PASS 9a79f6f, 2026-12-18)

None of these can be reached today (no write function in `api` yet). Each must be closed by the milestone that first makes it reachable.

1. **Write policies coarser than blueprint 4.3** (first milestone adding a lead write function, likely R1-M8):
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
7. **Each leads write that changes contact data must go through `protectContact`.** No write function exists yet; the first (R1-M8) must call it, and must never write `phone_masked` or `email_masked` itself.
8. **A forbidden stage transition** (R2): its refusal must call `app.audit_denied`, and `access_denied.test.sql` has the convention guard that fails if it does not.
9. Minor: the blind index does not tell phone from email by prefix in any way R1 can observe (the normalised strings never overlap); the prefix is defence in depth.
10. **The everyday full-contact path is not built** (R1-M8, lead detail). `api.reveal` serves only holders of `pii.reveal_with_reason` (DIR, ADM, DPO, TL). Counsellors on their own leads, the team leader on the team's and the telecaller (phone only, 4.4) hold `pii.contact.full` and need the number without a reason. That path must return ciphertext, not plaintext, and write a `privileged_read` row, so the app decrypts it with `revealContact` and every full-contact read is still in the log.
11. **Restore runbook** (R1-M1 runbooks, before any restore drill): a data-only restore must disable user triggers, and the audit triggers are `ENABLE ALWAYS`, so `session_replication_role = replica` does not skip them. Restoring `audit_log` itself must keep its rows byte for byte (including `prev_hash` and `hash`) or the chain will not verify.
12. **The anonymous 401/403 allowance is shared** (20 a minute for all anonymous callers, `api.log_access_denied`): anyone can exhaust it, which hides other anonymous denials for that minute (the `access_denied_flood` alert row still says it happened). Per-address buckets need a trusted client address; revisit once the layer passes one (`trustedHops`).
13. **Wire `shipAudit` to loop until a short batch** when the daily job is scheduled: one run ships at most `limit` rows (5000), so a busy day needs repeated runs, and the next run always starts with the previous shipment's own `audit_shipped` row.

14. **CLOSED in R1-M6 (partly): `withAccessDeniedAudit` is wired into the first data route** (`/api/v1/account/consent/withdraw`, with `postgrestDeniedSink` and `trustedHops`). Decision: refusals on the anonymous enquiry routes (`/api/v1/enquiry/*`) and on sign-in are not `access_denied` events, with the same chain-lock argument as the OTP exemption (any visitor can trigger them, each would take the single chain lock). Still open: the sink does not forward the caller's `Authorization` header, so a refused signed-in caller is logged as anonymous; forward it when R1-M8 adds the staff data routes. Set `trustedHops` to the real proxy count (item 5).
15. **Staff can reach a session through the applicant email OTP form**; SSO is enforced only when a staff role is claimed. Any staff-only route must check the session kind and the SSO provider, not just a valid session (R1-M8 staff pages).
16. **`app_metadata.provider` is the first provider**, so a person whose account began as email OTP can never claim a staff role (pinned by a users_roles test). Expect support cases; document the fix path (new account) in the onboarding runbook.
17. **CLOSED in R1-M6: sealed values are now encrypted.** `apps/web/lib/signed.ts` seals with AES-256-GCM (key derived per purpose, purpose as additional data), so `na_typed`, `na_otp`, `na_enq` (the enquiry draft) and `na_setup` hold no readable phone, email or typed form.
18. **Builds need Node 22 or later** (`pnpm build` fails on Node 20). Add an `engines` field or `.node-version` with the next tooling change.
19. **pgTAP shim lesson**: a vanilla PostgreSQL cluster hides NOT NULL columns of Supabase's `auth` schema; only the CI run on the Supabase image counts. Every fixture that inserts into `auth.*` must supply every required column.

## From R1-M6 build

1. **A `consents` row has no foreign key to the profile it belongs to** (R1-M12, consent requests and the DPO view): consents key on `lead_id`, which can name a profile that is later merged or erased. Decide how a merge moves the ledger (a new `superseded_by` link, never an edit) and how erasure keeps the proof of consent.
2. **The ledger is immutable by trigger** (`app.ledger_guard`). Anything R1-M7 needs to change for the parent flow (`parent_starts`, a consent given by a parent for a minor, a row superseded when the person turns 18) must be a new row or a new table, not a relaxed guard. The mutant test `consents_append_only.test.sql` shows the guard red when removed.
3. **`/parent/start` is a closed placeholder** (R1-M7): it reads `r` and `p` from the share link, stores nothing and says the parent step is not open yet. R1-M7 adds `parent_starts` keyed by the random id, the parent's own OTP and the DigiLocker age proof.
4. **Staging and production enquiry answers 503 until a KMS client exists** (item 6 above). `createKeyProvider` refuses the local key outside dev and test, so `apps/web/lib/contact-crypto.ts` throws a `ConfigError` there. Wire `awsKmsApi` once `@aws-sdk/client-kms` is approved; then run `ci/src/seed-contact.ts` against a real database with the `svc_adult_enquiry` path.
5. **Duplicate people** (R1-M8 and the duplicates milestone): the adult enquiry refuses a contact that already has an account (`taken`) but does not look for a staff-created lead with the same blind index. Merge by `phone_bidx` and `email_bidx` when leads can be created by staff.
6. **Message footers carry no enquiry reference yet.** No outbound messaging exists; when R1-M10 adds it, put `enquiry_ref` in each footer (roadmap R1-M6 acceptance, last line).
7. **Notice wording is the builder's draft** (`packages/core/src/enquiry/notices.ts`): it needs the college's lawyer, the AI-use line from blueprint item 9, and a native Hindi reader. Publishing a new version is `pnpm notices:sql`; old versions stay.
8. **`widget.js` is served `no-store`** like every page not under `/_next/static`, `icons`, `images` or `fonts`. It is 1 KB; move it under a cached folder (or add it to the exclusion in `next.config.ts` and CloudFront) if a college page with heavy traffic embeds it.
9. **Programmes have no delete.** Setup can unlist a programme (it leaves the public pages and the enquiry form, `programme_unavailable` if a stale form posts it) but nothing deletes one: `leads.interested_programme_ids` is an array with no foreign key, so a delete would leave dangling ids. Add an archive flag, not a delete, if one is wanted.
10. **Eligibility is a rule on marks only** (overall percent and per subject minimums, from `eligibility_rule`). Entrance-exam cut-offs, reservations and age limits are not modelled; the checker says so ("ask the college").
11. **Supabase Auth keeps the sign-in phone and email in clear in `auth.users`** (decision for Abhinav, before the dump-scan claim "no plaintext contact data at rest" is repeated to a college). The code is sent by Supabase Auth, which has to store the number it sends to. Everything the product writes (`app.*`, the audit log) holds only ciphertext, a blind index and a mask, and the dump-scan seed covers those rows; it cannot cover `auth.users`. Options: accept and say so in the college's privacy notice (it is the same number the person typed), or move code sending to our own table and keep Supabase Auth to staff only (a larger change, R1-M5 territory).
