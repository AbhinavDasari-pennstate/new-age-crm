# Consent, rights and retention (R1-M12)

What the DPO and the people who run the system need to know about requests, erasure, retention and the nightly purge. Nothing here has run against a real Supabase project: the pgTAP files prove the rules on a throwaway PostgreSQL, the PostgREST integration tests run only in CI, and the pages run on a fake backend in the end-to-end suite. Two things only a lawyer can settle are marked **lawyer** and stay open.

## Who does what

| Step | Person | Where | The rule |
|---|---|---|---|
| Takes a request | DPO (permission `privacy.requests`, second factor) | `/staff/privacy/new` | The person gives their enquiry reference; a one-time code goes to the contact already on that profile (the DPO sees a mask, never the number); the person reads it out. A wrong pair is refused and logged as `access_denied`, without the reference. The database checks that the signed-in staff member holds `privacy.requests` before it hands the contact over (`api.svc_privacy_contact(p_actor, ...)`), so no other staff session can have a code sent to a person's phone; a refusal is an `access_denied` row. |
| Answers access, correction, grievance, nomination | DPO | `/staff/privacy/<request>` | Every reply ends with the DPO's contact (`DPO_NAME`, `DPO_EMAIL`, `DPO_PHONE`) in English and in Hindi. The person reads the reply on their own Privacy and consent page; it is **not sent as a message** until R1-M10, so the DPO tells them it is there. A correction is closed as corrected only by the correction form (`api.apply_correction`), never by a plain reply. The text is stored encrypted under the profile's id. Due in 90 days. |
| Sends an erasure for approval | DPO (permission `lead.erase`) | the request page | Nothing is erased yet. A legal hold stops it. |
| Approves an erasure | Director (permission `privacy.erase_approve`) | `/staff/privacy/approvals` | Never the person who sent it, never the one who raised it. On approval the person is **restricted at once**: every profile merged into theirs is in no list, search, export or API answer, their consents in force are withdrawn (ledger rows with channel `erasure`; a consent the handover at 18 already retired is not in force and is left alone), their contact ciphertext is deleted, **what messaging keeps by their number goes too** (the thread of a number no other live profile holds loses the number and the words that belong to no profile, its raw events are emptied, and everything queued for them is cancelled; a number a sibling also holds keeps its thread), and an open turning-18 case goes with the contact the student sealed on it. None of R1-M7's claim paths finds an erased or frozen profile afterwards (claiming a staff-made profile, starting the claim at 18, a parent adding the same child again): each answers as for a reference that does not exist. One floor date is set for the whole person: a year after the latest thing done on any of their profiles. A legal hold placed after the request was sent stops the approval as well (`legal_hold`): nothing is restricted and no contact is deleted until the hold is lifted. A refusal by the Director does not close the request: it goes back to the DPO as open, and the DPO answers the person through the normal reply form. |
| Deletes for good | the nightly purge | `api.svc_purge_run` | Only when the restricted person reaches the one-year floor (365 days), never under a legal hold. A person and the profiles merged into them go together, on the date the approval set. |
| Sets how long records are kept | DPO | `/staff/privacy/retention` | Every period ships **blank**, and a blank period deletes nothing. A period under 365 days is refused by the page, the function and the table. The real periods are the college's lawyer's to decide (**lawyer**, plan/followups.md R1-M12). |

## The nightly purge

`apps/worker/src/privacy-purge.ts` runs every hour (safe to repeat; a notice waits its 48 hours either way) when the worker has `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. It calls `api.svc_purge_run()`, which does three things in one transaction:

1. A restricted profile past the floor is hard-deleted, with its notes and follow-ups (its contact went when the erasure was approved). The audit log is never rewritten or deleted: the erasure writes its own rows (ids and counts only).
2. A lead that has aged past its retention period (counted from the latest thing done on any profile merged into it) gets a notice queued, and is deleted 48 hours after the notice was queued. A lead with no deliverable contact is deleted at once (there is no one to tell).
3. A lead under a legal hold is skipped and counted.

The worker then asks `api.svc_pending_privacy_notices()` for the notices waiting and hands each to a sender. **No sender exists yet**: the messaging milestone (R1-M10) supplies it. Until then the notices stay queued, a lead past its period is not deleted (it is waiting for its notice), and the worker log says how many are left (`privacy-purge.done`, counts only, no personal data).

Check on staging once a retention period has been set: lower a period by hand to 365 on a test lead older than that, run the worker, read `privacy-purge.done` (`queued: 1`), wait 48 hours after the sender marks the notice sent, run it again (`deleted: 1`). The clock is the worker's: it passes its own time to `api.svc_purge_run(p_now)`, and the 48 hours run from the send (or from the moment the lead was found undeliverable), not from the queueing.

**Turning 18 notices** (the daily `turning18` job) are queued and not sent until `app.settings.handover_notices_ref` holds the reference of the written clearance, recorded only when the college's approved service templates exist too; it is set by hand in the database (`update app.settings set handover_notices_ref = '<reference>';`), by no screen and no api function.

## The one-tap withdrawal link

`packages/core/src/privacy/withdraw-link.ts`. The message sender (`MessageSender`, R1-M10) calls `withdrawLink({ baseUrl, secret, enquiryRef, purpose, lang })` for the footer of every WhatsApp, email and SMS marketing message and puts the result in the message. `baseUrl` is the web app's `APP_URL` and `secret` its `SESSION_SECRET` (the signing key is derived from it with a label, so the signature opens nothing else); the worker needs both, and a marketing send fails as `no_withdraw_link` (nothing leaves) if either is missing.

**How it gets into the text.** Like the enquiry reference, the link is a slot in the registered text: `{{withdraw}}`, put by the administrator where the link goes (usually the last line, after `{{ref}}`). `api.save_template` refuses a marketing text without it (`needs_withdraw_link`) and a text that is not marketing with it (`withdraw_link_not_allowed`), and it is not counted as a value. For an SMS the DLT portal must register the text with a variable where the link goes (the link is about 120 characters, so register it as a long variable); **for WhatsApp the Meta template must have two more variables than staff fill in: the reference, then the link, last**. The link is made for the person and the purpose the send relied on (`marketing_sms` for an SMS), in the language of the template. A text with the slot and no way to make the link is failed, never sent without it. The link is `/privacy/withdraw?ref=<enquiry ref>&purpose=<marketing purpose>&t=<43 character signature>` and carries the reference, which is in the person's own message already.

- Opening the link shows one question and changes nothing, so a mail scanner that fetches it does no harm. The button posts to `/privacy/withdraw/apply`, which checks the signature again and calls `api.svc_withdraw_by_link` with the service key.
- It can only stop marketing (`marketing_whatsapp`, `marketing_email`, `marketing_sms`), for the whole person (a duplicate merged into theirs included), and writes a ledger row with channel `link`. A replayed link changes nothing the second time.
- The signature has no expiry on purpose: a message may be read months later. A forged or changed link, or a post from another site, is a 403 and an `access_denied` event.
- Rotating `SESSION_SECRET` invalidates every link already sent. Do it only with the college's say-so.

The KPI "withdrawals not yet applied" on `/staff/privacy` counts withdrawals older than one job cycle (15 minutes) for a purpose that still has a message queued for that person (one per person and purpose, however many messages wait). It is read from R1-M10's queue: `app.pending_marketing_sends()` is the distinct lead and purpose of `app.message_sends` still `queued` (a reply to someone who wrote first rests on no consent and is left out). Target 0: the messaging job's first step cancels every queued send whose consent is withdrawn, so a figure above 0 for longer than a minute or two means that job is not running.

## Settings

`DPO_NAME` with `DPO_EMAIL` or `DPO_PHONE` (already required by the enquiry; the footer of every page a person can reach, and every reply, show them), `APP_ENV`, `COLLEGE_SLUG`, `BLIND_INDEX_KEY_WRAPPED` (the DPO's identification opens the contact to send a code, so it needs the contact keys like Reveal does: in staging and production that means KMS, which has not yet run against AWS). Worker: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and for the withdraw link in marketing messages `APP_URL` and `SESSION_SECRET` (the same values as the web app).

## What is not done

- **lawyer, item 2:** the retention periods and the notice wording. **lawyer, item 7:** what the audit log may keep after an erasure (today it keeps ids, counts and times, never the person's data, and is never rewritten).
- The DPO name and contact are test values until the college names one.
- Deleting the sign-in record in `auth.users` is a GoTrue admin call that is not made: the purge deletes the product's data, not the account at Supabase Auth (plan/followups.md R1-M6 item 11 is where the decision about that table sits).
- Agent tools (R1-M14) do not exist yet, so "a restricted profile is absent from agent tools" has no test; it is proved for every `api` function.
