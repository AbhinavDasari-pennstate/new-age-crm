-- R1-M9: My Day, Next best action and staff push (blueprint 7.1, section 5 Push).
--   api.my_day             The caller's ranked queue: overdue follow-ups, then due today, then no contact for the set days; inside each
--                          group by follow-up due time, then enquiry age (oldest first). No score. Also the rules in force and the
--                          caller's recent dismissals, so the page can pick one suggestion per row (packages/core/src/nba).
--   api.my_day_summary     The four numbers over the page.
--   api.team_strip         The team leader's strip: per counsellor, overdue follow-ups and the median first response today.
--   api.dismiss_suggestion A counsellor turns a suggestion down, with a reason from a fixed list.
--   api.nba_rules, api.publish_nba_rules, api.nba_dismissal_counts   Setup: the versions, a new version, how often each was dismissed and why.
--   api.save_push_subscription, api.delete_push_subscription         A staff device asks for reminders, or stops them.
--   api.svc_push_targets, api.svc_push_forget                         The worker's side: who to push to and how many follow-ups are due.

-- ---- the rules in force ----------------------------------------------------------------------------------------------------

-- The newest published version, or version 0: the code default (the same as DEFAULT_RULESET in packages/core/src/nba).
create function app.nba_active()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object('version', s.version, 'rules', s.rules, 'params', s.params)
       from app.nba_rule_sets s where s.tenant_id = app.tenant_id() order by s.version desc limit 1),
    jsonb_build_object(
      'version', 0,
      'rules', '[{"code":"follow_up_overdue","enabled":true},{"code":"follow_up_today","enabled":true},{"code":"call_new","enabled":true},{"code":"quiet","enabled":true}]'::jsonb,
      'params', '{"call_after_hours":2,"quiet_days":3,"dismiss_days":3}'::jsonb)
  )
$$;

-- ---- the queue -------------------------------------------------------------------------------------------------------------

-- My queue is the leads I own, the leads that have a follow-up assigned to me, and for a tele-caller the unowned leads of the queue
-- they work (the row policy of leads keeps each caller to what they may read). Merged and deleted leads and closed stages are out.
-- The three groups and their order are the text of blueprint 7.1; the same tests are written in TypeScript (groupOf, compareQueue)
-- and supabase/tests/database/my_day.test.sql keeps the two the same.
create function api.my_day(p_limit integer default 60)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rules jsonb := app.nba_active();
  v_quiet integer := (v_rules -> 'params' ->> 'quiet_days')::integer;
  v_day_end timestamptz := (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata') + interval '1 day';
  v_closed text[] := array(select s.code from app.stages s where s.tenant_id = app.tenant_id() and s.kind = 'closed');
  v_out jsonb;
begin
  -- Follow-ups and the timeline are read with a second factor (their policies); without it the queue would look empty and wrong.
  if not app.is_staff() or app.mfa_ok() is not true then
    return null;
  end if;
  with mine as (
    select app.survivor_of(t.lead_id) as lead_id, min(t.due_at) as next_due, (array_agg(t.id order by t.due_at, t.id))[1] as task_id
    from app.tasks t
    where t.status = 'open' and t.assignee_id = app.uid()
    group by 1
  ),
  base as (
    select l.id, l.enquiry_ref, l.first_name, l.last_name, l.phone_masked, l.stage, l.created_at, l.verified_at, m.next_due, m.task_id,
           (select string_agg(p.name, ', ' order by p.name) from app.programmes p where p.id = any (l.interested_programme_ids)) as programmes,
           (select max(i.occurred_at) from app.interactions i
             where (i.lead_id = l.id or i.lead_id in (select d.id from app.leads d where d.duplicate_of = l.id))
               and i.kind in ('call', 'whatsapp', 'sms', 'email', 'visit')) as last_contact
    from app.leads l
    left join mine m on m.lead_id = l.id
    where l.deleted_at is null and l.duplicate_of is null
      and l.stage <> all (v_closed)
      and (l.owner_id = app.uid() or m.lead_id is not null or (l.owner_id is null and app.holds_scope('lead.read', 'Q')))
  ),
  ranked as (
    select b.*,
           case when b.next_due < now() then 1
                when b.next_due < v_day_end then 2
                when coalesce(b.last_contact, b.created_at) <= now() - make_interval(days => v_quiet) then 3 end as g
    from base b
  ),
  queue as (
    select * from ranked where g is not null
  ),
  page as (
    select * from queue order by g, next_due nulls last, created_at, id limit least(greatest(coalesce(p_limit, 60), 1), 200)
  )
  select jsonb_build_object(
    'rules', v_rules,
    'counts', jsonb_build_object(
      'overdue', (select count(*) from queue where g = 1),
      'today', (select count(*) from queue where g = 2),
      'quiet', (select count(*) from queue where g = 3)),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'lead_id', p.id, 'enquiry_ref', p.enquiry_ref, 'first_name', p.first_name, 'last_name', p.last_name, 'phone_masked', p.phone_masked,
        'stage', p.stage, 'programmes', p.programmes, 'g', p.g, 'next_due_at', p.next_due, 'task_id', p.task_id,
        'last_contact_at', p.last_contact, 'verified_at', p.verified_at, 'created_at', p.created_at,
        'dismissed', (select coalesce(jsonb_agg(jsonb_build_object('rule', d.rule_code, 'at', d.created_at)), '[]'::jsonb)
                      from app.nba_dismissals d where d.lead_id = p.id and d.staff_id = app.uid() and d.created_at > now() - interval '31 days')
      ) order by p.g, p.next_due nulls last, p.created_at, p.id)
      from page p), '[]'::jsonb)
  ) into v_out;
  return v_out;
end
$$;

-- The numbers over the page (blueprint 7.1). Follow-ups are the caller's own; "new leads waiting" and the first response are over the
-- leads in the same queue as api.my_day.
create function api.my_day_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_closed text[] := array(select s.code from app.stages s where s.tenant_id = app.tenant_id() and s.kind = 'closed');
  v_out jsonb;
begin
  if not app.is_staff() or app.mfa_ok() is not true then
    return null;
  end if;
  with my_leads as (
    select l.id, l.created_at from app.leads l
    where l.deleted_at is null and l.duplicate_of is null and l.stage <> all (v_closed)
      and (l.owner_id = app.uid() or (l.owner_id is null and app.holds_scope('lead.read', 'Q')))
  ),
  first_out as (
    select ml.id, ml.created_at,
           (select min(i.occurred_at) from app.interactions i where i.lead_id = ml.id and i.direction = 'outbound' and i.kind in ('call', 'whatsapp', 'sms', 'email')) as at
    from my_leads ml
  )
  select jsonb_build_object(
    'overdue', (select count(*) from app.tasks t where t.status = 'open' and t.assignee_id = app.uid() and t.due_at < now()),
    'due_today', (select count(*) from app.tasks t where t.status = 'open' and t.assignee_id = app.uid()
                   and t.due_at >= v_day_start and t.due_at < v_day_start + interval '1 day'),
    'new_waiting', (select count(*) from first_out f where f.at is null),
    'first_response_minutes', (select round(percentile_cont(0.5) within group (order by (extract(epoch from (f.at - f.created_at)) / 60)::double precision))::integer
                                from first_out f where f.at is not null and f.created_at >= v_day_start)
  ) into v_out;
  return v_out;
end
$$;

-- The team leader's strip: for each counsellor of the caller's team, the follow-ups overdue and the median minutes from enquiry to
-- first outbound contact over today's enquiries. Only a role that reads leads by team gets it; the counsellors come from the same
-- helper that lists whom a team leader may assign to.
create function api.team_strip()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_out jsonb;
begin
  if not app.is_staff() or app.mfa_ok() is not true or not app.holds_scope('lead.read', 'T') then
    return null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'staff_id', a.id, 'name', a.name,
      'overdue', (select count(*) from app.tasks t where t.status = 'open' and t.assignee_id = a.id and t.due_at < now()),
      'first_response_minutes', (
        select round(percentile_cont(0.5) within group (order by (extract(epoch from (f.at - l.created_at)) / 60)::double precision))::integer
        from app.leads l
        cross join lateral (select min(i.occurred_at) as at from app.interactions i
                             where i.lead_id = l.id and i.direction = 'outbound' and i.kind in ('call', 'whatsapp', 'sms', 'email')) f
        where l.owner_id = a.id and l.deleted_at is null and l.duplicate_of is null and l.created_at >= v_day_start and f.at is not null)
    ) order by a.name, a.id), '[]'::jsonb)
  into v_out
  from (select distinct la.id, la.name from app.list_assignees() la where la.team_id = any (app.my_teams())) a;
  return v_out;
end
$$;

-- ---- dismissals ------------------------------------------------------------------------------------------------------------

create function api.dismiss_suggestion(p_lead_id uuid, p_rule text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version integer := (app.nba_active() ->> 'version')::integer;
begin
  if p_rule is null or p_rule not in ('follow_up_overdue', 'follow_up_today', 'call_new', 'quiet') then
    return jsonb_build_object('dismissed', false, 'code', 'bad_rule');
  end if;
  if p_reason is null or p_reason not in ('already_done', 'wrong_time', 'not_relevant', 'asked_not_to_contact', 'other') then
    return jsonb_build_object('dismissed', false, 'code', 'bad_reason');
  end if;
  if not app.is_staff() or app.mfa_ok() is not true then
    perform app.audit_denied('nba_dismiss', 'mfa_required', 'nba_dismissals', p_lead_id::text);
    return jsonb_build_object('dismissed', false, 'code', 'mfa_required');
  end if;
  -- Only a lead the caller may work.
  if not exists (select 1 from app.leads l where l.id = p_lead_id and l.deleted_at is null and l.duplicate_of is null
                 and app.can('lead.edit', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids))) then
    perform app.audit_denied('nba_dismiss', 'no_access', 'nba_dismissals', p_lead_id::text);
    return jsonb_build_object('dismissed', false, 'code', 'no_access');
  end if;
  insert into app.nba_dismissals (tenant_id, lead_id, staff_id, rule_code, rule_version, reason, created_by)
  values (app.tenant_id(), p_lead_id, app.uid(), p_rule, v_version, p_reason, app.uid());
  return jsonb_build_object('dismissed', true, 'version', v_version);
end
$$;

-- ---- Setup: the rules ------------------------------------------------------------------------------------------------------

-- The rules in force and the versions before them (newest first, the last twenty).
create function api.nba_rules()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() then
    return null;
  end if;
  return jsonb_build_object(
    'active', app.nba_active(),
    'versions', coalesce((
      select jsonb_agg(jsonb_build_object('version', v.version, 'published_at', v.published_at, 'published_by', app.staff_display_name(v.published_by),
                                          'note', v.note, 'rules', v.rules, 'params', v.params) order by v.version desc)
      from (select * from app.nba_rule_sets s order by s.version desc limit 20) v), '[]'::jsonb)
  );
end
$$;

-- Publish the next version. The shape is checked by the table's guard; a refusal there comes back as code 'invalid'.
create function api.publish_nba_rules(p_rules jsonb, p_params jsonb, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next integer;
begin
  if app.mfa_ok() is not true or not app.can_wide('setup.manage') then
    perform app.audit_denied('setup', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'nba_rule_sets');
    return jsonb_build_object('published', false, 'code', 'not_permitted');
  end if;
  select coalesce(max(s.version), 0) + 1 into v_next from app.nba_rule_sets s where s.tenant_id = app.tenant_id();
  begin
    insert into app.nba_rule_sets (tenant_id, version, rules, params, note, published_by, created_by)
    values (app.tenant_id(), v_next, p_rules, p_params, nullif(left(btrim(coalesce(p_note, '')), 200), ''), app.uid(), app.uid());
  exception
    when check_violation or not_null_violation or invalid_parameter_value or invalid_text_representation or unique_violation then
      return jsonb_build_object('published', false, 'code', 'invalid');
  end;
  return jsonb_build_object('published', true, 'version', v_next);
end
$$;

-- How often each rule was turned down, and why, for the last p_days days: counts only, never who or which lead. The migration role
-- reads the rows on the caller's behalf (a counsellor's dismissals are their own under the row policy).
create function app.nba_dismissal_counts(p_days integer)
returns table (rule_code text, reason text, rule_version integer, n bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select d.rule_code, d.reason, d.rule_version, count(*)
  from app.nba_dismissals d
  where d.tenant_id = app.tenant_id() and d.created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365))
  group by d.rule_code, d.reason, d.rule_version
  order by d.rule_code, d.reason, d.rule_version
$$;

create function api.nba_dismissal_counts(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.mfa_ok() is not true or not app.can_wide('setup.manage') then
    return null;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('rule', c.rule_code, 'reason', c.reason, 'version', c.rule_version, 'n', c.n)) from app.nba_dismissal_counts(p_days) c), '[]'::jsonb);
end
$$;

-- ---- push ------------------------------------------------------------------------------------------------------------------

-- A device that signs in as someone else takes the subscription over: shared phones are common, and the earlier person must not keep
-- receiving reminders on it. The migration role does the move because the row policy shows a person only their own subscriptions.
create function app.upsert_push_subscription(p_staff uuid, p_endpoint text, p_p256dh text, p_auth text, p_lang text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from app.push_subscriptions s where s.endpoint = p_endpoint)
     and (select count(*) from app.push_subscriptions s where s.staff_id = p_staff) >= 10 then
    return false;
  end if;
  insert into app.push_subscriptions (tenant_id, staff_id, endpoint, p256dh, auth, lang, created_by)
  values (app.tenant_id(), p_staff, p_endpoint, p_p256dh, p_auth, p_lang, p_staff)
  on conflict (endpoint) do update
    set staff_id = excluded.staff_id, p256dh = excluded.p256dh, auth = excluded.auth, lang = excluded.lang, updated_at = now();
  return true;
end
$$;

create function api.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_lang text default 'en')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() or app.mfa_ok() is not true then
    perform app.audit_denied('push', 'not_permitted', 'push_subscriptions');
    return jsonb_build_object('saved', false, 'code', 'not_permitted');
  end if;
  if p_endpoint is null or char_length(p_endpoint) > 2048 or p_endpoint !~ '^https://[^[:space:]]+$'
     or p_p256dh is null or p_p256dh !~ '^[A-Za-z0-9_-]{16,200}$' or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{16,200}$' then
    return jsonb_build_object('saved', false, 'code', 'invalid');
  end if;
  if not app.upsert_push_subscription(app.uid(), p_endpoint, p_p256dh, p_auth, case when p_lang = 'hi' then 'hi' else 'en' end) then
    return jsonb_build_object('saved', false, 'code', 'too_many');
  end if;
  return jsonb_build_object('saved', true);
end
$$;

create function api.delete_push_subscription(p_endpoint text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if not app.is_staff() or app.mfa_ok() is not true then
    return jsonb_build_object('deleted', false, 'code', 'not_permitted');
  end if;
  delete from app.push_subscriptions s where s.endpoint = p_endpoint and s.staff_id = app.uid();
  get diagnostics v_n = row_count;
  return jsonb_build_object('deleted', v_n > 0);
end
$$;

-- Who to push to and how many follow-ups each has due (open, assigned to them, due by the end of today in India). Only a count and the
-- subscription go out; the worker builds the payload from the count alone (packages/core/src/push). The migration role reads: no
-- signed-in caller holds every person's follow-ups.
create function app.push_targets(p_limit integer)
returns table (id uuid, endpoint text, p256dh text, auth text, lang text, due integer)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.endpoint, s.p256dh, s.auth, s.lang, d.n::integer
  from app.push_subscriptions s
  join app.staff_users su on su.id = s.staff_id and su.tenant_id = s.tenant_id and su.status = 'active' and su.deleted_at is null
  cross join lateral (
    select count(*) as n from app.tasks t
    where t.assignee_id = s.staff_id and t.status = 'open'
      and t.due_at < (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata') + interval '1 day'
  ) d
  where s.tenant_id = app.tenant_id() and d.n > 0
  order by s.id
  limit least(greatest(coalesce(p_limit, 1000), 1), 5000)
$$;

create function api.svc_push_targets(p_limit integer default 1000)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'endpoint', t.endpoint, 'p256dh', t.p256dh, 'auth', t.auth, 'lang', t.lang, 'due', t.due)), '[]'::jsonb)
  from app.push_targets(p_limit) t
$$;

-- The push service said the subscription is gone (404 or 410): forget it.
create function app.forget_push_subscriptions(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  delete from app.push_subscriptions s where s.id = any (coalesce(p_ids, '{}')) and s.tenant_id = app.tenant_id();
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

create function api.svc_push_forget(p_ids uuid[])
returns integer
language sql
security definer
set search_path = ''
as $$ select app.forget_push_subscriptions(p_ids) $$;

-- ---- ownership and grants --------------------------------------------------------------------------------------------------

do
$$
declare
  f text;
begin
  foreach f in array array[
    'api.my_day(integer)', 'api.my_day_summary()', 'api.team_strip()', 'api.dismiss_suggestion(uuid, text, text)', 'api.nba_rules()',
    'api.publish_nba_rules(jsonb, jsonb, text)', 'api.nba_dismissal_counts(integer)', 'api.save_push_subscription(text, text, text, text)',
    'api.delete_push_subscription(text)', 'api.svc_push_targets(integer)', 'api.svc_push_forget(uuid[])'
  ]
  loop
    execute format('alter function %s owner to app_owner', f);
    execute format('revoke all on function %s from public', f);
    if f like 'api.svc\_%' then
      execute format('grant execute on function %s to service_role', f);
    else
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
end
$$;

-- The migration role's helpers: no client role can execute them. The api function that calls one has checked the caller first.
revoke all on function app.nba_active(), app.nba_dismissal_counts(integer), app.upsert_push_subscription(uuid, text, text, text, text),
  app.push_targets(integer), app.forget_push_subscriptions(uuid[]) from public;
grant execute on function app.nba_active(), app.nba_dismissal_counts(integer), app.upsert_push_subscription(uuid, text, text, text, text),
  app.push_targets(integer), app.forget_push_subscriptions(uuid[]) to app_owner;
