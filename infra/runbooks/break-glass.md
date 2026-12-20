# Break-glass access and the drill

Blueprint 1.3, audit M14. Production has no standing human access. The only way in is the sealed break-glass identity, used by two named people, with a written reason, for at most 4 hours, recorded and reported to the college's DPO.

Not yet performed: there is no AWS account or Supabase org. The drill below is the R1-M1 acceptance item and is the first real run.

## What exists

| Where | What |
|---|---|
| AWS | Role `newage-break-glass` (stack `newage-baseline-<account>`). Assumable only by the IAM Identity Center permission set `NewAgeBreakGlass`, only with a session name starting `BG-`, for at most 4 hours. It cannot stop CloudTrail, shorten log retention, bypass Object Lock, delete the break-glass log, or create an IAM user or access key |
| AWS | Log group `/newage/break-glass`, kept 365 days. Every use is recorded here by the people using it |
| AWS | An alarm on every `AssumeRole` of the break-glass role, and on any IAM user or access key being created. Both email the owner and the college DPO |
| AWS | CloudTrail, multi-region, kept 365 days in `/newage/cloudtrail` and in the trail bucket |
| Supabase | The production org has one owner, the break-glass account, with a hardware key. Nobody else is a member of the org or of any production project |
| Postgres | `pgaudit` logs read, write, ddl and role statements for the `postgres` role (direct sessions) |

## Sealed credentials

The break-glass SSO user and the Supabase break-glass owner each have a hardware key and a password. Split them: Abhinav holds the password, the college's second person (IT head or DPO) holds the hardware key. Neither can sign in alone. After every use, rotate the password and note it in the log.

## Using it (real incident or drill)

1. Open a ticket id `BG-<yyyymmdd>-<word>` (for example `BG-20261220-drill`). It is also the AWS session name.
2. Both people are present. Agree the reason in writing, at least one full sentence.
3. Record the opening in the log:
   ```
   aws logs create-log-stream --log-group-name /newage/break-glass --log-stream-name BG-20261220-drill
   ```
4. Sign in to IAM Identity Center as `NewAgeBreakGlass`, then assume the role with the ticket as the session name:
   ```
   aws sts assume-role --role-arn arn:aws:iam::<account>:role/newage-break-glass --role-session-name BG-20261220-drill --duration-seconds 3600
   ```
   The alarm emails both people at once. If it did not, stop and treat the alarm as broken.
5. Do only what the reason says. For Supabase, open a direct session as `postgres` (SQL editor or `psql`), so pgaudit records it.
6. Close the session, then write the entry. One JSON line, written by both people at the same screen:
   ```
   aws logs put-log-events --log-group-name /newage/break-glass --log-stream-name BG-20261220-drill --log-events timestamp=<epoch ms>,message='{"ticket":"BG-20261220-drill","opened":"<ISO time>","closed":"<ISO time>","reason":"<the written reason>","people":["<name one>","<name two>"]}'
   ```
7. Rotate the sealed password. Send the DPO the ticket, the reason, the times and what was touched.
8. Record the session in the product's audit log too, so the Audit Log page shows it and the on-call alarm fires (R1-M13). With the service key, from a trusted machine:
   ```
   select api.record_privileged_read('break_glass', 'bg-20261220-drill', '<table touched, or null>', <rows read>, '<the written reason, at least 8 characters>');
   ```
   The job name is the ticket in lowercase with `-` or `_` only. The row appears under kind "break_glass" on the Audit Log page and is counted in "break-glass sessions this week".

## The drill (R1-M1 acceptance)

Do steps 1 to 7 once, with a harmless purpose such as "quarterly drill: confirm sealed access works", and keep the session open at least 10 minutes. Inside the session run one read on the production database (`select count(*) from pg_stat_activity;` is enough) so there is a pgaudit line to find.

Then check the evidence. This reads CloudWatch and fails if anything is missing:

```
LIVE_AWS=1 REQUIRE_LIVE_AWS=1 DRILL_TICKET=BG-20261220-drill TRAIL_LOG_GROUP=/newage/cloudtrail PGAUDIT_LOG_GROUP=<the group the Supabase log drain writes to> pnpm exec vitest run infra/test/live/break-glass-drill.int.test.ts
```

It passes only when the log entry has two different people, a reason, 10 to 240 minutes between opened and closed, a CloudTrail `AssumeRole` with the same session name, and at least one pgaudit `AUDIT:` line from that window.

The pgaudit check needs the Postgres log drain to CloudWatch, which is R1-M2 scope. Until then, the first four checks can be shown by hand and the pgaudit line by the Supabase log explorer; the drill is not complete until the CloudWatch line exists.

## Supabase side

Sign in to the Supabase dashboard as the break-glass owner on the hardware key. A time box of 4 hours applies the same way. Record it in the same log entry.
