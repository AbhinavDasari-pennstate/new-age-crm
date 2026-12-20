set client_min_messages = notice;
set time zone 'Asia/Kolkata';

-- Use the first member of each role (the 5000-lead CNS, team 1 and the new queue).
create temp table perf_actors as
select distinct on (r.code) r.code, m.staff_user_id as uid
from app.memberships m join app.roles r on r.id = m.role_id
where m.tenant_id = '11111111-1111-4111-8111-000000000001'
order by r.code, m.staff_user_id;

create temp table perf_cases (
  case_no int generated always as identity,
  roles text[],
  label text,
  stmt text
);

-- Grants cover more than the visible nav. History and tasks require lead.edit.
do $setup$
declare
  readers constant text[] := '{ADM,DIR,DPO,TL,CNS,TC}';
  editors constant text[] := '{ADM,DIR,TL,CNS,TC}';
  mergers constant text[] := '{ADM,DIR,TL}';
  senders constant text[] := '{DIR,DPO,TL,CNS,TC}';
  reports constant text[] := '{ADM,DIR,LDR,DPO,TL,CNS}';
  drill constant text[] := '{ADM,DIR,TL,CNS}';
  pilot constant text[] := '{ADM,DIR,LDR,DPO}';
  auditors constant text[] := '{ADM,DIR,DPO}';
  roles_seen int;
begin
  select count(*) into roles_seen from perf_actors;
  if roles_seen <> 7 then
    raise exception 'Expected seven pilot roles, found %. Run seed_50k.sql first.', roles_seen;
  end if;

  -- Count set results to consume the full page. The two unfiltered pages share lead_counts.
  insert into perf_cases (roles, label, stmt) values
    (readers, 'search_leads.first', $q$select count(*) from api.search_leads('{}',50,0,'recent',false)$q$),
    (readers, 'search_leads.later', $q$select count(*) from api.search_leads('{}',50,1000,'recent',false)$q$),
    (readers, 'lead_counts', $q$select api.lead_counts('{}')$q$),
    (readers, 'search_leads.name', $q$select count(*) from api.search_leads('{"q":"Ash"}',50,0,'recent',false)$q$),
    (readers, 'lead_counts.name', $q$select api.lead_counts('{"q":"Ash"}')$q$),
    (readers, 'search_leads.phone', $q$select count(*) from api.search_leads('{"phone_bidx":"ph-1"}',50,0,'recent',false)$q$),
    (readers, 'lead_counts.phone', $q$select api.lead_counts('{"phone_bidx":"ph-1"}')$q$),
    (readers, 'list_stages', $q$select count(*) from api.list_stages()$q$),
    (readers, 'list_assignees', $q$select count(*) from api.list_assignees()$q$),
    (readers, 'list_programmes', $q$select api.list_programmes()$q$),
    (readers, 'list_teams', $q$select count(*) from api.list_teams()$q$),
    (readers, 'list_saved_views', $q$select count(*) from api.list_saved_views()$q$),
    (readers, 'get_lead', $q$select api.get_lead('77777777-7777-4777-8777-000000000001')$q$),
    (editors, 'lead_timeline', $q$select count(*) from api.lead_timeline('77777777-7777-4777-8777-000000000001',100)$q$),
    (editors, 'lead_follow_ups', $q$select count(*) from api.lead_follow_ups('77777777-7777-4777-8777-000000000001')$q$),
    (editors, 'lead_sends', $q$select count(*) from api.lead_sends('77777777-7777-4777-8777-000000000001')$q$),
    (editors, 'my_day', $q$select api.my_day(60)$q$),
    (editors, 'my_day_summary', $q$select api.my_day_summary()$q$),
    (array['TL'], 'team_strip', $q$select api.team_strip()$q$),
    (editors, 'list_follow_ups', $q$select count(*) from api.list_follow_ups('overdue',null,null,500)$q$),
    (editors, 'follow_up_summary', $q$select api.follow_up_summary()$q$),
    (mergers, 'list_duplicate_pairs', $q$select count(*) from api.list_duplicate_pairs(100)$q$),
    (mergers, 'duplicate_summary', $q$select api.duplicate_summary()$q$),
    (senders, 'list_conversations', $q$select count(*) from api.list_conversations('all',100)$q$),
    (senders, 'inbox_summary', $q$select api.inbox_summary()$q$),
    -- StaffFrame awaits these in order. Keep each run's two measurements adjacent.
    (editors, 'overdue_follow_ups', $q$select api.overdue_follow_ups()$q$),
    (senders, 'inbox_unread_count', $q$select api.inbox_unread_count()$q$),
    (reports, 'overview', $q$select api.overview(current_date-29,current_date)$q$),
    (drill, 'overview_drill.waiting', $q$select api.overview_drill('waiting','new',current_date-29,current_date,50,0)$q$),
    (drill, 'overview_drill.stuck', $q$select api.overview_drill('stuck','new',current_date-29,current_date,50,0)$q$),
    (pilot, 'pilot_metrics', $q$select api.pilot_metrics(14)$q$),
    (auditors, 'audit_search.first', $q$select api.audit_search('{}',50,null)$q$),
    (auditors, 'audit_search.filtered', $q$select api.audit_search('{"action":"reveal"}',50,null)$q$),
    (auditors, 'audit_kpis', $q$select api.audit_kpis()$q$);
end
$setup$;

create function pg_temp.perf_one(label text, role_code text, stmt text)
returns void language plpgsql security invoker as $perf$
declare
  actor record;
  started timestamptz;
  ms numeric;
  result jsonb;
begin
  select uid into strict actor from pg_temp.perf_actors where code = role_code;
  perform set_config('request.jwt.claims', jsonb_build_object('role','authenticated','sub',actor.uid,'aal','aal2')::text, false);
  set role authenticated;
  raise notice 'START % %', label, role_code;
  started := clock_timestamp();
  execute stmt into result;
  ms := round(extract(epoch from clock_timestamp() - started) * 1000, 3);
  if result is null or result @> '{"granted":false}'::jsonb then
    raise exception 'No result or refused: % %', label, role_code;
  end if;
  raise notice 'PERF % % %', label, role_code, ms;
  reset role;
  perform set_config('request.jwt.claims', '', false);
end
$perf$;

-- Each generated SELECT autocommits separately, so cancellation rolls back only that call.
set statement_timeout = '10s';
\set ON_ERROR_STOP off
select format('select pg_temp.perf_one(%L, %L, %L)', c.label, a.code, c.stmt)
from generate_series(1, 3) as runs(run_no)
cross join perf_actors a
join perf_cases c on a.code = any(c.roles)
order by runs.run_no, a.code, c.case_no
\gexec
\set ON_ERROR_STOP on
