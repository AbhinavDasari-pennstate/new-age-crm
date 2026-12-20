# Decisions ledger: New Age (read first)
<!--
One decision per line, appended the moment Abhinav speaks, never edited afterwards (old text stays as history).
Line format:  [CLASS] decision | why or who | "Abhinav's exact words" | <date '+%a %b %d %Y %H:%M %Z'>
Classes (exactly these four):
  [LOCKED]      a decision that holds for the whole project until Abhinav changes it. Before writing one, run
                python3 ~/.claude/skills/master-playbook/decisions_check.py append plan/decisions.md "<line>"
                It prints earlier lines on the same surface that clash (CONFLICT) and refuses until you ask Abhinav which
                stands, then rerun with --supersedes <line numbers> (Abhinav's new call replaces them) or
                --force-reason "<why both stand>".
  [REJECTED]    something Abhinav turned down. Never propose it again, in any agent prompt (success criterion S3).
  [PREFERENCE]  a suggestion or passing idea. Weigh it and recommend; it is not a rule unless Abhinav says "must" or "locked".
  [LOVED]       a look, scene or feature Abhinav loved. Keep it through every pass; remove or replace it only with Abhinav's OK.
                Also add it to plan/keep.md with a screenshot path.
Older ledgers may hold PENDING, PARKED or RULING lines; they are read as history and never used for new lines.
Agents read plan/decisions-active.md (40 lines, rebuilt by decisions_check.py after every append) and open this file
for full text when a decision touches their surface. Rebuild by hand: decisions_check.py active plan/decisions.md
No em or en dashes in our text; Abhinav's quoted words stay exactly as Abhinav said them.
-->
Surfaces: Observability, Analytics, Logs, Errors, PWA, Languages
[LOCKED] Analytics for the pilot: ANALYTICS_PROVIDER=none, no analytics service is deployed. Umami self-hosted in ap-south-1 is the chosen tool for when the college wants visitor numbers. PostHog is set aside because self-hosting it at our scale is unverified (Analytics, Observability) | the R1-M2 spec decision note: no pilot need for visitor numbers yet; the Umami adapter and its tests stay so turning it on later is one setting | "None for the pilot" | Sat Dec 19 2026 12:16 AST
[LOCKED] R1-M16 on 2026-12-20 keeps the existing worker with an explicit allowlist and the English and Hindi copy pairs (PWA, Languages) | Reusing both reduces code and risk and keeps every roadmap acceptance test. Revisit next-intl if more languages and outside translators arrive. | "we do NOT add Serwist and do NOT add next-intl" | Sun Dec 20 2026
