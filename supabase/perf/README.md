# R1-M16 pilot performance
Use a fresh PostgreSQL 18 test database with the pgTAP shim and all migrations loaded.
Run from the repository root as the fixture owner, with psql pointed at that database.
The seed commits one synthetic 50,000-lead tenant, refreshes Overview and runs ANALYZE.
`psql -X -q -v ON_ERROR_STOP=1 -f supabase/perf/seed_50k.sql`
The timer runs each allowed read three times at aal2 across seven staff roles, with a separate autocommit for each call.
`psql -X -q -v ON_ERROR_STOP=1 -f supabase/perf/time_50k.sql`
Look for 501 `PERF <function> <role> <ms>` notices on stderr. Suffixes distinguish query variants.
On a laptop every call must take under 200 ms and the staff frame counts together under 100 ms per page.
For DIR, TL and CNS add adjacent `overdue_follow_ups` and `inbox_unread_count` times. TC uses only Inbox.

## Results at 50,000 leads

PostgreSQL 18.6 on Windows, one seeded tenant, 2026-12-20. Each entry is the median of three calls in milliseconds, sorted by the supplied baseline. The baseline had 64 completed medians above 200 ms and five My Day timeouts. All 501 calls finished below 200 ms after migration 20261220300100. The slowest single call was 118.5 ms.

The timer and seed are unchanged. A timeout produces a START without a PERF. Check stderr for errors as the timer continues after a failed statement.

### Staff frame

These are sums within each run, in milliseconds. TC only shows Inbox. The other three roles show both counts.

| Role | Median | Maximum |
| --- | ---: | ---: |
| DIR | 40.3 | 41.7 |
| TL | 34.9 | 35.5 |
| CNS | 32.6 | 33.9 |
| TC | 34.4 | 34.8 |

### What changed

- Lead reads evaluate grant fields as statement constants. Task and interaction policies check a set of editable subjects against the survivor. The follow-up list, summary and badge use a smaller set of merged and deleted exceptions. The tradeoff is extra setup for point reads such as lead_timeline and lead_follow_ups.
- My Day uses the existing lead and interaction indexes for each candidate's own and merged IDs. It computes last contact once and formats programmes only for the page.
- The duplicate list joins phone and email keys separately and unions the pairs before checking merge grants. The summary still counts at most 500 pairs.
- Overview computes shared flags once. Drill filters rows before building the page. Pilot metrics share one live snapshot join and fold events before the window into an opening balance.
- Inbox batches the conversation scope check. Only threads with a response today need reply history for the median.

### All 167 role and call pairs

| Call | Role | Before (ms) | After (ms) |
| --- | --- | ---: | ---: |
| my_day | TL | >10000 | 55.1 |
| my_day | TC | >10000 | 57.0 |
| my_day | DIR | >10000 | 63.9 |
| my_day | CNS | >10000 | 86.6 |
| my_day | ADM | >10000 | 62.8 |
| list_duplicate_pairs | DIR | 4552.6 | 46.5 |
| list_duplicate_pairs | ADM | 4481.0 | 47.1 |
| duplicate_summary | DIR | 4346.1 | 55.0 |
| duplicate_summary | ADM | 4270.4 | 55.0 |
| overview | ADM | 3547.0 | 85.7 |
| overview | DPO | 3475.9 | 85.1 |
| overview | DIR | 3448.7 | 87.7 |
| overview | LDR | 3383.1 | 81.5 |
| follow_up_summary | DIR | 1524.7 | 50.1 |
| follow_up_summary | ADM | 1416.6 | 49.5 |
| duplicate_summary | TL | 1336.2 | 25.3 |
| list_duplicate_pairs | TL | 1312.5 | 24.8 |
| follow_up_summary | TC | 1217.4 | 62.9 |
| overview | TL | 1203.9 | 37.6 |
| follow_up_summary | CNS | 1132.7 | 33.5 |
| follow_up_summary | TL | 972.5 | 39.7 |
| overview_drill.stuck | ADM | 869.1 | 109.8 |
| overview_drill.waiting | DIR | 858.6 | 110.0 |
| overview_drill.waiting | ADM | 849.8 | 112.4 |
| list_follow_ups | DIR | 840.7 | 57.9 |
| inbox_summary | DPO | 838.3 | 83.4 |
| inbox_summary | CNS | 806.0 | 35.2 |
| list_follow_ups | TC | 791.4 | 70.5 |
| list_follow_ups | CNS | 791.3 | 42.4 |
| inbox_summary | DIR | 778.1 | 83.7 |
| overview_drill.stuck | DIR | 777.4 | 114.2 |
| my_day_summary | CNS | 773.4 | 75.4 |
| list_follow_ups | ADM | 724.7 | 57.6 |
| lead_counts | TC | 718.1 | 56.3 |
| lead_counts.name | TC | 703.7 | 55.6 |
| lead_counts.name | DPO | 690.8 | 24.8 |
| lead_counts | CNS | 683.9 | 26.0 |
| lead_counts.name | CNS | 678.6 | 27.0 |
| lead_counts | DIR | 668.2 | 37.9 |
| lead_counts.name | TL | 655.0 | 32.6 |
| inbox_summary | TC | 624.4 | 54.1 |
| lead_counts.name | DIR | 621.3 | 37.7 |
| inbox_summary | TL | 612.4 | 47.5 |
| lead_counts | DPO | 606.3 | 24.3 |
| overdue_follow_ups | DIR | 596.3 | 26.6 |
| overview | CNS | 578.2 | 20.4 |
| list_follow_ups | TL | 575.4 | 47.0 |
| overdue_follow_ups | ADM | 540.2 | 26.0 |
| lead_counts | TL | 539.4 | 31.4 |
| lead_counts | ADM | 536.2 | 38.1 |
| overdue_follow_ups | TC | 522.4 | 33.4 |
| lead_counts.name | ADM | 514.8 | 36.2 |
| overdue_follow_ups | CNS | 498.0 | 18.9 |
| overview_drill.waiting | TL | 466.2 | 81.6 |
| lead_counts.phone | DIR | 457.6 | 22.5 |
| overview_drill.stuck | TL | 444.6 | 81.0 |
| lead_counts.phone | TC | 436.9 | 28.0 |
| lead_counts.phone | CNS | 436.1 | 13.0 |
| overdue_follow_ups | TL | 401.3 | 21.0 |
| lead_counts.phone | ADM | 399.4 | 22.4 |
| list_conversations | CNS | 381.5 | 87.2 |
| overview_drill.waiting | CNS | 364.6 | 70.2 |
| lead_counts.phone | DPO | 364.5 | 10.7 |
| lead_counts.phone | TL | 363.9 | 16.1 |
| overview_drill.stuck | CNS | 341.5 | 72.1 |
| pilot_metrics | DIR | 324.8 | 81.6 |
| pilot_metrics | ADM | 317.4 | 81.1 |
| pilot_metrics | LDR | 260.4 | 81.6 |
| pilot_metrics | DPO | 255.4 | 81.0 |
| list_conversations | TC | 164.0 | 92.5 |
| list_conversations | TL | 139.0 | 87.2 |
| list_conversations | DIR | 130.6 | 93.3 |
| team_strip | TL | 112.4 | 33.4 |
| list_conversations | DPO | 107.4 | 92.7 |
| search_leads.later | CNS | 59.8 | 17.6 |
| my_day_summary | DIR | 57.0 | 62.2 |
| my_day_summary | ADM | 52.2 | 64.9 |
| inbox_unread_count | TC | 41.9 | 34.4 |
| my_day_summary | TC | 41.7 | 41.0 |
| search_leads.name | CNS | 37.4 | 16.0 |
| search_leads.name | TC | 28.6 | 31.5 |
| search_leads.name | TL | 23.4 | 17.9 |
| search_leads.later | TC | 20.4 | 30.1 |
| audit_kpis | ADM | 17.8 | 11.0 |
| inbox_unread_count | CNS | 17.2 | 13.5 |
| search_leads.later | TL | 17.0 | 18.1 |
| inbox_unread_count | DPO | 17.0 | 12.9 |
| audit_kpis | DIR | 16.5 | 11.1 |
| inbox_unread_count | DIR | 14.9 | 13.6 |
| inbox_unread_count | TL | 14.8 | 13.5 |
| search_leads.name | DIR | 14.4 | 21.2 |
| my_day_summary | TL | 12.8 | 28.7 |
| search_leads.name | DPO | 12.7 | 12.4 |
| audit_kpis | DPO | 11.1 | 10.6 |
| search_leads.name | ADM | 10.8 | 20.8 |
| search_leads.later | DIR | 9.7 | 19.5 |
| search_leads.later | ADM | 9.4 | 19.9 |
| search_leads.later | DPO | 9.2 | 12.1 |
| search_leads.first | CNS | 8.4 | 13.8 |
| audit_search.filtered | ADM | 6.4 | 5.1 |
| search_leads.first | TC | 5.5 | 28.4 |
| search_leads.first | ADM | 5.5 | 19.3 |
| audit_search.filtered | DIR | 5.4 | 3.9 |
| search_leads.first | DPO | 5.1 | 11.9 |
| search_leads.first | DIR | 5.1 | 20.1 |
| audit_search.filtered | DPO | 4.6 | 3.7 |
| search_leads.first | TL | 4.4 | 15.9 |
| list_assignees | CNS | 3.1 | 2.4 |
| list_assignees | TC | 2.8 | 2.7 |
| list_assignees | TL | 2.6 | 2.4 |
| list_assignees | DPO | 2.6 | 2.2 |
| list_assignees | DIR | 2.4 | 1.9 |
| list_assignees | ADM | 2.3 | 1.9 |
| audit_search.first | ADM | 1.9 | 1.3 |
| search_leads.phone | CNS | 1.8 | 12.3 |
| search_leads.phone | TC | 1.7 | 28.0 |
| search_leads.phone | DPO | 1.7 | 10.4 |
| search_leads.phone | DIR | 1.6 | 19.2 |
| search_leads.phone | ADM | 1.6 | 19.5 |
| audit_search.first | DIR | 1.6 | 1.2 |
| search_leads.phone | TL | 1.5 | 15.4 |
| get_lead | CNS | 1.4 | 1.2 |
| lead_timeline | DIR | 1.3 | 18.5 |
| get_lead | DIR | 1.3 | 1.0 |
| lead_timeline | CNS | 1.2 | 11.0 |
| lead_timeline | ADM | 1.2 | 18.8 |
| lead_timeline | TL | 1.1 | 13.6 |
| lead_timeline | TC | 1.1 | 24.8 |
| get_lead | TC | 1.1 | 1.3 |
| get_lead | DPO | 1.1 | 0.9 |
| get_lead | ADM | 1.1 | 0.9 |
| audit_search.first | DPO | 1.1 | 1.3 |
| get_lead | TL | 1.0 | 1.1 |
| lead_sends | DIR | 0.6 | 0.5 |
| lead_sends | CNS | 0.6 | 0.6 |
| lead_sends | ADM | 0.6 | 0.6 |
| lead_follow_ups | DIR | 0.6 | 18.1 |
| lead_follow_ups | ADM | 0.6 | 18.0 |
| lead_sends | TL | 0.5 | 0.6 |
| lead_sends | TC | 0.5 | 0.5 |
| lead_follow_ups | CNS | 0.5 | 10.8 |
| lead_follow_ups | TL | 0.4 | 13.3 |
| lead_follow_ups | TC | 0.4 | 25.2 |
| list_teams | DPO | 0.2 | 0.1 |
| list_teams | DIR | 0.2 | 0.1 |
| list_teams | CNS | 0.2 | 0.1 |
| list_teams | ADM | 0.2 | 0.1 |
| list_stages | TL | 0.2 | 0.2 |
| list_stages | TC | 0.2 | 0.2 |
| list_stages | DPO | 0.2 | 0.2 |
| list_stages | DIR | 0.2 | 0.2 |
| list_stages | CNS | 0.2 | 0.2 |
| list_stages | ADM | 0.2 | 0.2 |
| list_teams | TL | 0.1 | 0.1 |
| list_teams | TC | 0.1 | 0.1 |
| list_saved_views | TL | 0.1 | 0.1 |
| list_saved_views | TC | 0.1 | 0.1 |
| list_saved_views | DPO | 0.1 | 0.1 |
| list_saved_views | DIR | 0.1 | 0.1 |
| list_saved_views | CNS | 0.1 | 0.1 |
| list_saved_views | ADM | 0.1 | 0.1 |
| list_programmes | TL | 0.1 | 0.1 |
| list_programmes | TC | 0.1 | 0.1 |
| list_programmes | DPO | 0.1 | 0.1 |
| list_programmes | DIR | 0.1 | 0.1 |
| list_programmes | CNS | 0.1 | 0.1 |
| list_programmes | ADM | 0.1 | 0.1 |

## Database verification

A fresh database with the supplied shim and all 59 migrations passed all 7,582 assertions. The role and grant checks include both history policies.

<details>
<summary>All 67 pgTAP files and their passing assertion counts</summary>

| File | Passed |
| --- | ---: |
| access_denied.test.sql | 72 |
| adult_enquiry.test.sql | 75 |
| app_foundation.test.sql | 17 |
| assignment.test.sql | 84 |
| audit_chain.test.sql | 76 |
| audit_page.test.sql | 55 |
| audit_ship.test.sql | 34 |
| bottleneck.test.sql | 26 |
| breach_notice.test.sql | 63 |
| breach_register.test.sql | 106 |
| consents_append_only.test.sql | 35 |
| conversations_scope.test.sql | 65 |
| counselling_withdrawal.test.sql | 60 |
| dedupe.test.sql | 57 |
| enquiry_ref.test.sql | 13 |
| erasure_handover.test.sql | 36 |
| erasure_messaging.test.sql | 32 |
| erasure_restricted.test.sql | 72 |
| erasure_two_person.test.sql | 71 |
| first_response.test.sql | 31 |
| frozen_profile.test.sql | 68 |
| guards.test.sql | 3 |
| handover_messaging.test.sql | 15 |
| identity_recovery.test.sql | 67 |
| imports_push.test.sql | 93 |
| inbox.test.sql | 162 |
| inbox_restricted.test.sql | 49 |
| is_adult.test.sql | 18 |
| kpi_scope.test.sql | 45 |
| lead_actions.test.sql | 123 |
| lead_grants.test.sql | 44 |
| lead_list_sort.test.sql | 6 |
| leads_scope.test.sql | 78 |
| matview_location.test.sql | 13 |
| memberships.test.sql | 56 |
| messaging_inbound.test.sql | 69 |
| messaging_send.test.sql | 80 |
| messaging_tables.test.sql | 53 |
| mfa_gate.test.sql | 13 |
| my_day.test.sql | 43 |
| my_day_delivery.test.sql | 6 |
| onboarding_gate.test.sql | 46 |
| otp_limits.test.sql | 56 |
| otp_via.test.sql | 15 |
| parent_path_closed.test.sql | 55 |
| parent_start.test.sql | 87 |
| pilot_metrics.test.sql | 60 |
| privacy_parent_consents.test.sql | 37 |
| privacy_requests.test.sql | 91 |
| profile_ownership.test.sql | 46 |
| public_catalogue.test.sql | 59 |
| purge.test.sql | 67 |
| read_contact.test.sql | 38 |
| retention_floor.test.sql | 28 |
| reveal.test.sql | 61 |
| rls_matrix_r1.test.sql | 4179 |
| role_change.test.sql | 12 |
| send_family_withdrawal.test.sql | 21 |
| send_guards.test.sql | 58 |
| sibling_duplicates.test.sql | 9 |
| soft_delete.test.sql | 33 |
| sub_processors.test.sql | 26 |
| templates_api.test.sql | 49 |
| tenant_guard.test.sql | 16 |
| turning18.test.sql | 125 |
| users_roles.test.sql | 92 |
| withdraw_link.test.sql | 32 |

</details>
