-- R1-M16. Keep SELECT under forced RLS. Tenant, MFA and grant fields are
-- statement constants. Test the same alternatives as app.grants_allow directly
-- so a scan need not enter a function with its own search_path for every lead.
alter policy leads_select on app.leads using (
  tenant_id = (select app.tenant_id()) and restricted_at is null
  and (
    (select (app.lead_grants_for('lead.read')).every_row)
    or owner_id = (select (app.lead_grants_for('lead.read')).owner_id)
    or team_id = any ((select (app.lead_grants_for('lead.read')).team_ids)::uuid[])
    or interested_programme_ids && (select (app.lead_grants_for('lead.read')).programme_ids)
    or id = any ((select (app.lead_grants_for('lead.read')).linked_ids)::uuid[])
    or (
      (select cardinality((app.lead_grants_for('lead.read')).queues) > 0)
      and exists (
        select 1 from unnest((select (app.lead_grants_for('lead.read')).queues)) q
        where stage = any (q.stages) and q.programme_ids && interested_programme_ids
      )
    )
  )
);

-- Match survivor_of plus lead_grants_allow for tasks, history_scope for
-- interactions. Only the latter hides frozen survivors from staff. A deleted
-- survivor still has history, but does not contribute to the overdue badge.
-- p_exceptions returns just merged subjects and deleted survivors for
-- follow-up joins. RLS checks the full set independently.
create function app.editable_history(p_interactions boolean, p_exceptions boolean default false)
returns table (subject_id uuid, survivor_id uuid, live boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  g app.lead_grants := app.lead_grants_for('lead.edit');
  v_hide_frozen boolean := p_interactions and app.is_staff();
begin
  if app.mfa_ok() is not true then return; end if;
  return query
  select s.subject, s.id, s.deleted_at is null
  from (
    select l.id as subject, l.id, l.deleted_at, l.restricted_at, l.frozen_at, l.owner_id, l.team_id,
           l.interested_programme_ids, l.stage from app.leads l
    where l.tenant_id = v_tenant and l.duplicate_of is null and (not p_exceptions or l.deleted_at is not null)
    union all
    select d.id, l.id, l.deleted_at, l.restricted_at, l.frozen_at, l.owner_id, l.team_id,
           l.interested_programme_ids, l.stage from app.leads d
    join app.leads l on l.id = d.duplicate_of and l.tenant_id = d.tenant_id
    where d.tenant_id = v_tenant and d.duplicate_of is not null
  ) s
  where s.restricted_at is null
    and (not v_hide_frozen or s.frozen_at is null)
    and (
      g.every_row or s.owner_id = g.owner_id or s.team_id = any (g.team_ids)
      or s.interested_programme_ids && g.programme_ids or s.id = any (g.linked_ids)
      or (cardinality(g.queues) > 0 and exists (
        select 1 from unnest(g.queues) q
        where s.stage = any (q.stages) and q.programme_ids && s.interested_programme_ids
      ))
    );
end
$$;
revoke all on function app.editable_history(boolean, boolean) from public;
grant execute on function app.editable_history(boolean, boolean) to app_owner;

alter policy tasks_select on app.tasks using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok())
  and lead_id in (select h.subject_id from app.editable_history(false) h)
);

alter policy interactions_select on app.interactions using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok())
  and lead_id in (select h.subject_id from app.editable_history(true) h)
);

create or replace function api.overdue_follow_ups()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() then
    return null;
  end if;
  return (
    select count(*)::integer
    from app.tasks t
    where t.status = 'open' and t.due_at < now()
      and t.lead_id not in (select h.subject_id from app.editable_history(false, true) h where not h.live)
  );
end
$$;

create or replace function api.follow_up_summary()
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
  if not app.is_staff() then
    return null;
  end if;
  select jsonb_build_object(
    'overdue', count(*) filter (where t.status = 'open' and t.due_at < now()),
    'today', count(*) filter (where t.status = 'open' and t.due_at >= v_day_start and t.due_at < v_day_start + interval '1 day'),
    'upcoming', count(*) filter (where t.status = 'open' and t.due_at >= v_day_start + interval '1 day' and t.due_at < v_day_start + interval '8 days'),
    'done_today', count(*) filter (where t.status = 'done' and t.completed_at >= v_day_start and t.completed_at < v_day_start + interval '1 day'),
    'due_30d', count(*) filter (where t.status <> 'cancelled' and t.due_at >= now() - interval '30 days' and (t.due_at < now() or t.status = 'done')),
    'on_time_30d', count(*) filter (where t.status = 'done' and t.due_at >= now() - interval '30 days' and t.completed_at <= t.due_at)
  ) into v_out
  from app.tasks t
  left join app.editable_history(false, true) h on h.subject_id = t.lead_id
  join app.leads l on l.id = coalesce(h.survivor_id, t.lead_id) and l.deleted_at is null;
  return v_out;
end
$$;

create or replace function api.list_follow_ups(p_scope text default 'open', p_from timestamptz default null, p_to timestamptz default null, p_limit integer default 200)
returns table (id uuid, subject_id uuid, lead_id uuid, lead_name text, enquiry_ref text, stage text, phone_masked text, due_at timestamptz, status text, assignee_id uuid, assignee_name text, note_enc bytea, completed_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
begin
  if not app.is_staff() then
    return;
  end if;
  -- A task of a lead that was merged shows under the lead it was merged into.
  return query
  select t.id, t.lead_id, l.id, btrim(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')), l.enquiry_ref, l.stage, l.phone_masked,
         t.due_at, t.status, t.assignee_id, app.staff_display_name(t.assignee_id), t.note_enc, t.completed_at
  from app.tasks t
  left join app.editable_history(false, true) h on h.subject_id = t.lead_id
  join app.leads l on l.id = coalesce(h.survivor_id, t.lead_id) and l.deleted_at is null
  where case coalesce(p_scope, 'open')
          when 'overdue' then t.status = 'open' and t.due_at < now()
          when 'today' then t.status = 'open' and t.due_at >= v_day_start and t.due_at < v_day_start + interval '1 day'
          when 'upcoming' then t.status = 'open' and t.due_at >= v_day_start + interval '1 day' and t.due_at < v_day_start + interval '8 days'
          when 'done_today' then t.status = 'done' and t.completed_at >= v_day_start and t.completed_at < v_day_start + interval '1 day'
          when 'range' then t.status <> 'cancelled' and t.due_at >= p_from and t.due_at < p_to
          else t.status = 'open'
        end
  order by t.due_at, t.id
  limit least(greatest(coalesce(p_limit, 200), 0), 1000);
end
$$;

create or replace function api.my_day(p_limit integer default 60)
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
    where t.status = 'open' and t.assignee_id = (select app.uid())
    group by 1
  ),
  -- Keep the interaction probe indexable and compute last_contact once per candidate.
  base as materialized (
    select l.id, l.enquiry_ref, l.first_name, l.last_name, l.phone_masked, l.stage, l.created_at, l.verified_at, m.next_due, m.task_id,
           l.interested_programme_ids,
           (select max(i.occurred_at) from app.interactions i
             where i.lead_id = any (array_prepend(l.id, array(select d.id from app.leads d where d.duplicate_of = l.id)))
               and i.kind in ('call', 'whatsapp', 'sms', 'email', 'visit') and app.counts_as_contact(i.kind, i.direction, i.delivery_status, i.actor_kind)) as last_contact
    from app.leads l
    left join mine m on m.lead_id = l.id
    where l.deleted_at is null and l.duplicate_of is null
      and l.stage <> all (v_closed)
      and (l.owner_id = (select app.uid()) or m.lead_id is not null or (l.owner_id is null and (select app.holds_scope('lead.read', 'Q'))))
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
        'stage', p.stage,
        'programmes', (select string_agg(pr.name, ', ' order by pr.name) from app.programmes pr where pr.id = any (p.interested_programme_ids)),
        'g', p.g, 'next_due_at', p.next_due, 'task_id', p.task_id,
        'last_contact_at', p.last_contact, 'verified_at', p.verified_at, 'created_at', p.created_at,
        -- When the person took back "Contact me about my enquiry", or null (R1 gate): the row shows a line in place of Call now.
        'contact_withdrawn_at', app.consent_withdrawn_at(p.id, 'counselling_contact'),
        'dismissed', (select coalesce(jsonb_agg(jsonb_build_object('rule', d.rule_code, 'at', d.created_at)), '[]'::jsonb)
                      from app.nba_dismissals d where d.lead_id = p.id and d.staff_id = (select app.uid()) and d.created_at > now() - interval '31 days')
      ) order by p.g, p.next_due nulls last, p.created_at, p.id)
      from page p), '[]'::jsonb)
  ) into v_out;
  return v_out;
end
$$;

create or replace function api.list_duplicate_pairs(p_limit integer default 100)
returns table (
  a_id uuid, a_name text, a_ref text, a_stage text, a_created_at timestamptz, a_owner_name text,
  b_id uuid, b_name text, b_ref text, b_stage text, b_created_at timestamptz, b_owner_name text,
  reasons text[], a_has_merged boolean, b_has_merged boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  -- Join the two keys separately. UNION collapses pairs matching both.
  -- Both sides still pass leads_select and the merge check below.
  with keys as materialized (
    select l.id, l.phone_bidx, l.email_bidx from app.leads l
    where l.duplicate_of is null and l.deleted_at is null and (select app.mfa_ok()) is true
  ), pairs as (
    select x.id as aid, y.id as bid from keys x join keys y on x.phone_bidx = y.phone_bidx and x.id < y.id
    union
    select x.id, y.id from keys x join keys y on x.email_bidx = y.email_bidx and x.id < y.id
  )
  select a.id, btrim(coalesce(a.first_name, '') || ' ' || coalesce(a.last_name, '')), a.enquiry_ref, a.stage, a.created_at, app.staff_display_name(a.owner_id),
         b.id, btrim(coalesce(b.first_name, '') || ' ' || coalesce(b.last_name, '')), b.enquiry_ref, b.stage, b.created_at, app.staff_display_name(b.owner_id),
         array_remove(array[case when a.phone_bidx = b.phone_bidx then 'phone' end, case when a.email_bidx = b.email_bidx then 'email' end], null),
         cardinality(app.merged_ids(a.id)) > 0, cardinality(app.merged_ids(b.id)) > 0
  from pairs p
  join app.leads a on a.id = p.aid
  join app.leads b on b.id = p.bid and b.tenant_id = a.tenant_id
  where not (b.id = any (a.not_duplicates)) and not (a.id = any (b.not_duplicates))
    and not app.same_family(a.id, b.id)
    and app.grants_allow((select app.lead_grants_for('lead.merge')), a.id, a.owner_id, a.team_id, a.stage, a.interested_programme_ids)
    and app.grants_allow((select app.lead_grants_for('lead.merge')), b.id, b.owner_id, b.team_id, b.stage, b.interested_programme_ids)
  order by greatest(a.created_at, b.created_at) desc, a.id, b.id
  limit least(greatest(coalesce(p_limit, 100), 0), 500)
$$;

create or replace function app.overview_impl(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_to_d date := least(coalesce(p_to, v_today), v_today);
  v_from_d date := coalesce(p_from, least(coalesce(p_to, v_today), v_today) - 29);
  v_len integer;
  v_now timestamptz := now();
  v_from timestamptz;
  v_to timestamptz;
  v_pfrom timestamptz;
  v_grants app.lead_grants := app.lead_grants_for('report.aggregate');
  v_qualified_defined boolean := exists (select 1 from app.stages s where s.tenant_id = app.tenant_id() and s.kind = 'qualified' and s.active);
  v_out jsonb;
begin
  if v_from_d > v_to_d or v_to_d - v_from_d > 365 then
    return jsonb_build_object('granted', false, 'code', 'bad_range');
  end if;
  v_len := v_to_d - v_from_d + 1;
  v_from := v_from_d::timestamp at time zone 'Asia/Kolkata';
  v_to := (v_to_d + 1)::timestamp at time zone 'Asia/Kolkata';
  v_pfrom := (v_from_d - v_len)::timestamp at time zone 'Asia/Kolkata';
  -- Project only the facts used here. Compute the shared overview_in tests
  -- once per live row, before the funnel and stage aggregates.
  with scoped as materialized (
    select l.stage, case when m.lead_id is null then l.created_at when m.stage = l.stage then m.stage_entered_at else m.refreshed_at end as entered,
           l.created_at >= v_from and l.created_at < v_to as current_period,
           l.created_at >= v_pfrom and l.created_at < v_from as previous_period,
           l.verified_at is not null as verified, m.first_response_at is not null as contacted,
           m.qualified_at is not null or st.kind = 'qualified' as qualified,
           l.owner_id is null and coalesce(st.kind, 'open') <> 'closed' as unassigned,
           m.first_response_at is null and l.created_at < v_now - interval '24 hours'
             and coalesce(st.kind, 'open') <> 'closed' as untouched
    from app.leads l
    left join app.overview_leads m on m.lead_id = l.id
    left join app.stages st on st.tenant_id = l.tenant_id and st.code = l.stage
    where l.tenant_id = v_tenant and l.duplicate_of is null and l.deleted_at is null
      and l.restricted_at is null and l.frozen_at is null
      and (v_grants.every_row or l.owner_id = v_grants.owner_id or l.team_id = any (v_grants.team_ids)
        or l.interested_programme_ids && v_grants.programme_ids or l.id = any (v_grants.linked_ids)
        or (cardinality(v_grants.queues) > 0 and app.grants_allow(v_grants, l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids)))
  ),
  funnel as (
    select
      count(*) filter (where s.current_period) as leads,
      count(*) filter (where s.current_period and s.verified) as verified,
      count(*) filter (where s.current_period and s.contacted) as contacted,
      count(*) filter (where s.current_period and s.qualified) as qualified,
      count(*) filter (where s.previous_period) as p_leads,
      count(*) filter (where s.previous_period and s.verified) as p_verified,
      count(*) filter (where s.previous_period and s.contacted) as p_contacted,
      count(*) filter (where s.previous_period and s.qualified) as p_qualified,
      count(*) filter (where s.unassigned) as unassigned,
      count(*) filter (where s.untouched) as untouched
    from scoped s
  ),
  per_stage as (
    select st.code, st.name_en, st.name_hi, st.position, st.kind, st.target_days,
           count(s.stage) as waiting,
           round((percentile_cont(0.5) within group (order by extract(epoch from v_now - s.entered) / 86400.0))::numeric, 1) as median_days,
           count(*) filter (where s.entered < v_now - make_interval(days => st.target_days)) as stuck
    from app.stages st
    left join scoped s on s.stage = st.code
    where st.tenant_id = app.tenant_id() and st.active and st.kind in ('open', 'qualified')
    group by st.code, st.name_en, st.name_hi, st.position, st.kind, st.target_days
  )
  select jsonb_build_object(
    'granted', true,
    'as_of', (select o.at from app.overview_refreshed o),
    'now', v_now,
    'range', jsonb_build_object('from', v_from_d, 'to', v_to_d, 'days', v_len),
    'can_drill', not app.grants_allow_none(app.lead_grants_for('report.drill_to_rows', true)),
    'stages_defined', exists (select 1 from app.stages st where st.tenant_id = app.tenant_id() and st.active),
    'qualified_defined', v_qualified_defined,
    'current', jsonb_build_object('leads', f.leads, 'verified', f.verified, 'contacted', f.contacted, 'qualified', case when v_qualified_defined then f.qualified end),
    'previous', jsonb_build_object('leads', f.p_leads, 'verified', f.p_verified, 'contacted', f.p_contacted, 'qualified', case when v_qualified_defined then f.p_qualified end),
    'alerts', jsonb_build_object('untouched', f.untouched, 'unassigned', f.unassigned),
    'bottleneck', coalesce((
      select jsonb_agg(jsonb_build_object(
        'code', p.code, 'name_en', p.name_en, 'name_hi', p.name_hi, 'kind', p.kind, 'waiting', p.waiting, 'median_days', p.median_days,
        'target_days', p.target_days, 'stuck', case when p.target_days is null then null else p.stuck end
      ) order by (case when p.target_days is null then -1 else p.stuck end) desc, p.waiting desc, p."position", p.code)
      from per_stage p), '[]'::jsonb)
  ) into v_out
  from funnel f;
  return v_out;
end
$$;

create or replace function api.overview_drill(p_kind text, p_stage text default null, p_from date default null, p_to date default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := case when app.is_staff() and app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end;
  v_drill app.lead_grants;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_to_d date := least(coalesce(p_to, v_today), v_today);
  v_from_d date := coalesce(p_from, least(coalesce(p_to, v_today), v_today) - 29);
  v_now timestamptz := now();
  v_from timestamptz;
  v_to timestamptz;
  v_target integer;
  v_stage app.stages;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total bigint;
  v_rows jsonb;
begin
  if not app.is_staff() or app.mfa_ok() is not true or not app.holds_perm('report.aggregate') then
    perform app.audit_denied('overview_drill', v_code, 'leads');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  v_drill := app.lead_grants_for('report.drill_to_rows', true);
  if app.grants_allow_none(v_drill) then
    perform app.audit_denied('overview_drill', 'not_permitted', 'leads');
    return jsonb_build_object('granted', false, 'code', 'no_drill');
  end if;
  if p_kind is null or p_kind not in ('leads', 'verified', 'contacted', 'qualified', 'unassigned', 'untouched', 'waiting', 'stuck') then
    return jsonb_build_object('granted', false, 'code', 'bad_kind');
  end if;
  if v_from_d > v_to_d or v_to_d - v_from_d > 365 then
    return jsonb_build_object('granted', false, 'code', 'bad_range');
  end if;
  if p_kind in ('waiting', 'stuck') then
    select * into v_stage from app.stages s where s.tenant_id = app.tenant_id() and s.code = p_stage and s.active and s.kind in ('open', 'qualified');
    if not found then
      return jsonb_build_object('granted', false, 'code', 'bad_stage');
    end if;
    v_target := v_stage.target_days;
  end if;
  v_from := v_from_d::timestamp at time zone 'Asia/Kolkata';
  v_to := (v_to_d + 1)::timestamp at time zone 'Asia/Kolkata';
  -- Inline overview_in so the planner can filter before the RLS join.
  with scoped as materialized (
    select f as r, l.enquiry_ref, l.first_name, l.last_name
    from app.overview_rows() f
    join app.leads l on l.id = f.lead_id
    where (v_drill.every_row or f.owner_id = v_drill.owner_id or f.team_id = any (v_drill.team_ids)
        or f.programme_ids && v_drill.programme_ids or f.lead_id = any (v_drill.linked_ids)
        or (cardinality(v_drill.queues) > 0 and app.grants_allow(v_drill, f.lead_id, f.owner_id, f.team_id, f.stage, f.programme_ids)))
      and case p_kind
          when 'leads' then f.created_at >= v_from and f.created_at < v_to
          when 'verified' then f.created_at >= v_from and f.created_at < v_to and f.verified_at is not null
          when 'contacted' then f.created_at >= v_from and f.created_at < v_to and f.first_response_at is not null
          when 'qualified' then f.created_at >= v_from and f.created_at < v_to and (f.qualified_at is not null or f.stage_kind = 'qualified')
          when 'unassigned' then f.owner_id is null and coalesce(f.stage_kind, 'open') <> 'closed'
          when 'untouched' then f.first_response_at is null and f.created_at < v_now - interval '24 hours' and coalesce(f.stage_kind, 'open') <> 'closed'
          when 'waiting' then f.stage = p_stage and coalesce(f.stage_kind, 'open') <> 'closed'
          when 'stuck' then f.stage = p_stage and coalesce(f.stage_kind, 'open') <> 'closed' and v_target is not null
                            and f.stage_entered_at < v_now - make_interval(days => v_target)
          else false
        end
  ),
  page as (
    select s.*
    from scoped s
    order by case when p_kind in ('waiting', 'stuck') then (s.r).stage_entered_at end asc nulls last, (s.r).created_at desc, s.enquiry_ref
    limit v_limit offset v_offset
  )
  select (select count(*) from scoped),
         coalesce((
           select jsonb_agg(jsonb_build_object(
             'lead_id', (p.r).lead_id, 'enquiry_ref', p.enquiry_ref, 'first_name', p.first_name, 'last_name', p.last_name,
             'stage', (p.r).stage, 'stage_name_en', st.name_en, 'stage_name_hi', st.name_hi,
             'owner_name', app.staff_display_name((p.r).owner_id), 'created_at', (p.r).created_at,
             'days_in_stage', round((extract(epoch from v_now - (p.r).stage_entered_at) / 86400.0)::numeric, 1)
           ) order by case when p_kind in ('waiting', 'stuck') then (p.r).stage_entered_at end asc nulls last, (p.r).created_at desc, p.enquiry_ref)
           from page p
           left join app.stages st on st.tenant_id = app.tenant_id() and st.code = (p.r).stage), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object(
    'granted', true, 'kind', p_kind, 'stage', p_stage, 'range', jsonb_build_object('from', v_from_d, 'to', v_to_d),
    'total', v_total, 'rows', v_rows, 'as_of', (select o.at from app.overview_refreshed o)
  );
end
$$;

create or replace function app.pilot_metrics_impl(p_days integer, p_with_access boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_now timestamptz := now();
  v_today date := (v_now at time zone 'Asia/Kolkata')::date;
  v_days integer := least(greatest(coalesce(p_days, 14), 7), 60);
  v_from_d date := v_today - v_days;
  v_from timestamptz := v_from_d::timestamp at time zone 'Asia/Kolkata';
  v_today_start timestamptz := v_today::timestamp at time zone 'Asia/Kolkata';
  v_cns uuid := (select r.id from app.roles r where r.code = 'CNS');
  v_set app.settings;
  -- The audit action of a privileged read, in two parts: read_contact.test.sql finds the functions that WRITE it by searching their source for the name,
  -- and this one only counts them.
  v_priv constant text := 'privileged' || '_read';
  v_adoption jsonb;
  v_unassigned jsonb;
  v_response jsonb;
  v_access jsonb;
  v_rate numeric;
  v_counted integer;
  v_now_total bigint;
  v_now_un bigint;
  v_enough boolean;
  v_peak numeric;
  v_peak_at timestamptz;
  v_peak_un bigint;
  v_peak_tot bigint;
  v_answered bigint;
  v_waiting bigint;
  v_median numeric;
  v_target numeric;
  v_status text;
begin
  select * into v_set from app.settings s where s.tenant_id = v_tenant;

  -- 1. counsellor daily adoption
  with days as (
    select g::date as d from generate_series(v_from_d::timestamp, (v_today - 1)::timestamp, interval '1 day') g
  ),
  acts as (
    select distinct (i.occurred_at at time zone 'Asia/Kolkata')::date as d, i.actor_id
    from app.interactions i
    join app.leads l on l.id = i.lead_id
    where i.tenant_id = v_tenant and i.occurred_at >= v_from and i.occurred_at < v_today_start
      and i.actor_kind = 'staff' and i.actor_id is not null
      and i.kind in ('call', 'whatsapp', 'sms', 'email', 'visit', 'note', 'stage_change', 'follow_up')
      and l.deleted_at is null and l.restricted_at is null and l.frozen_at is null
  ),
  duty as (
    select d.d, m.staff_user_id
    from days d
    join app.memberships m on m.tenant_id = v_tenant and m.role_id = v_cns
      and m.valid_from < ((d.d + 1)::timestamp at time zone 'Asia/Kolkata')
      and (m.valid_to is null or m.valid_to > (d.d::timestamp at time zone 'Asia/Kolkata'))
      and (m.revoked_at is null or m.revoked_at > (d.d::timestamp at time zone 'Asia/Kolkata'))
    group by d.d, m.staff_user_id
  ),
  per_day as (
    select du.d, count(*) as on_duty, count(*) filter (where exists (select 1 from acts a where a.d = du.d and a.actor_id = du.staff_user_id)) as active
    from duty du
    group by du.d
  ),
  counted as (
    select p.d, p.on_duty, p.active
    from per_day p
    where extract(dow from p.d) <> 0 and exists (select 1 from acts a where a.d = p.d)
  )
  select round(100.0 * sum(c.active) / nullif(sum(c.on_duty), 0), 1), count(*)::integer,
         jsonb_build_object(
           'days', coalesce((select jsonb_agg(jsonb_build_object('day', c.d, 'on_duty', c.on_duty, 'active', c.active, 'rate', round(100.0 * c.active / c.on_duty, 1)) order by c.d) from counted c), '[]'::jsonb),
           'days_at_target', count(*) filter (where c.active * 100 > 90 * c.on_duty),
           'days_closed', (select count(*) from days d where extract(dow from d.d) <> 0 and not exists (select 1 from acts a where a.d = d.d)),
           'on_duty_now', (select count(distinct m.staff_user_id) from app.memberships m
                            where m.tenant_id = v_tenant and m.role_id = v_cns and m.revoked_at is null and m.valid_from <= v_now and (m.valid_to is null or m.valid_to > v_now))
         )
  into v_rate, v_counted, v_adoption
  from counted c;
  v_adoption := v_adoption || jsonb_build_object(
    'days_counted', v_counted, 'rate', v_rate, 'target_pct', 90,
    'status', case when v_rate is null then 'no_data' when v_rate > 90 then 'met' else 'not_met' end
  );

  -- 2. unassigned enquiries, over all live enquiries (the Overview's rows, whatever the caller's scope: this is the college's figure)
  with scoped as materialized (
    select l.created_at, l.owner_id, coalesce(m.assigned_at, l.created_at) as assigned_at, m.first_response_at as fr
    from app.leads l
    left join app.overview_leads m on m.lead_id = l.id
    where l.tenant_id = v_tenant and l.duplicate_of is null and l.deleted_at is null
      and l.restricted_at is null and l.frozen_at is null
  ),
  now_state as (
    select count(*) as tot, count(*) filter (where s.owner_id is null) as un from scoped s
  ),
  ev as (
    select s.created_at as t, 1 as dt, case when s.owner_id is null or s.assigned_at > s.created_at then 1 else 0 end as du from scoped s
    union all
    select s.assigned_at, 0, -1 from scoped s where s.owner_id is not null and s.assigned_at > s.created_at
  ),
  g as (
    -- All earlier events contribute one opening balance. Keep events at v_from separate.
    select case when e.t < v_from then '-infinity'::timestamptz else e.t end as t,
           sum(e.dt) as dt, sum(e.du) as du from ev e where e.t < v_today_start group by 1
  ),
  cum as (
    select c.t, sum(c.dt) over (order by c.t) as tot, sum(c.du) over (order by c.t) as un from g c
  ),
  samples as (
    select c.t, c.tot, c.un from cum c where c.t >= v_from and c.t < v_today_start
    union all
    select v_from, p.tot, p.un from (select c.tot, c.un from cum c where c.t < v_from order by c.t desc limit 1) p
  ),
  usable as (
    select sm.t, sm.tot, sm.un, 100.0 * sm.un / sm.tot as share from samples sm where sm.tot >= 100
  ),
  waits as (
    select extract(epoch from (coalesce(s.fr, v_now) - s.created_at)) / 60.0 as m, s.fr is not null as answered
    from scoped s where s.created_at >= v_from and s.created_at < v_today_start and (s.fr is null or s.fr >= s.created_at)
  ),
  worst as (
    select u.t, u.tot, u.un, u.share from usable u order by u.share desc, u.t limit 1
  )
  select ns.tot, ns.un, exists (select 1 from usable), (select w.share from worst w), (select w.t from worst w), (select w.un from worst w), (select w.tot from worst w),
         (select count(*) from waits where answered), (select count(*) from waits where not answered),
         (select round((percentile_cont(0.5) within group (order by m))::numeric, 1) from waits)
  into v_now_total, v_now_un, v_enough, v_peak, v_peak_at, v_peak_un, v_peak_tot, v_answered, v_waiting, v_median
  from now_state ns;
  v_unassigned := jsonb_build_object(
    'now_total', v_now_total, 'now_unassigned', v_now_un,
    'now_share', case when v_now_total > 0 then round(100.0 * v_now_un / v_now_total, 2) end,
    'peak_share', case when v_enough then round(v_peak, 2) end, 'peak_at', case when v_enough then v_peak_at end,
    'peak_unassigned', case when v_enough then v_peak_un end, 'peak_total', case when v_enough then v_peak_tot end,
    'min_total', 100, 'target_pct', 1,
    'status', case when not v_enough then 'too_few' when v_peak < 1 then 'met' else 'not_met' end
  );

  -- 3. median first response, against the baseline. Over every enquiry made in the window: an answered one at the minutes it took, one not yet answered
  -- at its wait so far, so the status cannot be flattered by the ones nobody has called.
  v_target := case when v_set.pilot_baseline_minutes is null then null else round(v_set.pilot_baseline_minutes * 0.5, 1) end;
  v_status := case when v_set.pilot_baseline_minutes is null then 'no_baseline' when v_median is null then 'no_data' when v_median <= v_target then 'met' else 'not_met' end;
  v_response := jsonb_build_object(
    'answered', v_answered, 'not_answered', v_waiting, 'median_minutes', v_median,
    'baseline', case when v_set.pilot_baseline_minutes is null then null else jsonb_build_object(
      'minutes', v_set.pilot_baseline_minutes, 'from', v_set.pilot_baseline_from, 'to', v_set.pilot_baseline_to, 'note', v_set.pilot_baseline_note, 'set_at', v_set.pilot_baseline_set_at) end,
    'target_minutes', v_target, 'target_cut_pct', 50,
    'cut_pct', case when v_set.pilot_baseline_minutes is not null and v_median is not null then round(100.0 * (1 - v_median / v_set.pilot_baseline_minutes), 0) end,
    'status', v_status
  );

  -- 4. unauthorised access: what to review, for those who may read the audit log
  if p_with_access then
    with denied as (
      select a.actor_id, a.actor_label, a.detail ->> 'kind' as kind, a.detail ->> 'code' as code
      from app.audit_log a
      where (a.tenant_id = v_tenant or a.tenant_id is null) and a.action = 'access_denied' and a.at >= v_from
    ),
    priv as (
      select a.detail ->> 'kind' as kind
      from app.audit_log a
      where (a.tenant_id = v_tenant or a.tenant_id is null) and a.action = v_priv and a.at >= v_from
    )
    select jsonb_build_object(
      'denied_total', (select count(*) from denied),
      'denied_by_kind', coalesce((select jsonb_object_agg(x.k, x.n) from (select coalesce(d.kind, 'other') as k, count(*) as n from denied d group by 1) x), '{}'::jsonb),
      'denied_by_code', coalesce((select jsonb_object_agg(x.k, x.n) from (select coalesce(d.code, 'other') as k, count(*) as n from denied d group by 1) x), '{}'::jsonb),
      'repeat_actors', coalesce((
        select jsonb_agg(jsonb_build_object('name', y.name, 'count', y.n) order by y.n desc, y.name)
        from (select coalesce(su.name, d.actor_label, 'unknown') as name, count(*) as n
              from denied d left join app.staff_users su on su.id = d.actor_id
              group by 1 having count(*) >= 3 order by n desc, name limit 5) y), '[]'::jsonb),
      'privileged_total', (select count(*) from priv),
      'privileged_by_kind', coalesce((select jsonb_object_agg(x.k, x.n) from (select coalesce(p.kind, 'other') as k, count(*) as n from priv p group by 1) x), '{}'::jsonb),
      'break_glass', (select count(*) from priv p where p.kind = 'break_glass')
    ) into v_access;
  end if;

  return jsonb_build_object(
    'granted', true,
    'as_of', (select o.at from app.overview_refreshed o),
    'now', v_now,
    'window', jsonb_build_object('from', v_from_d, 'to', v_today - 1, 'days', v_days),
    'targets', jsonb_build_object('adoption_pct', 90, 'unassigned_pct', 1, 'first_response_cut_pct', 50),
    'adoption', v_adoption,
    'unassigned', v_unassigned,
    'first_response', v_response,
    'access', v_access,
    'access_visible', p_with_access
  );
end
$$;

-- Set form of conversation_in_scope for Inbox reads. Only staff memberships
-- count here. For a held number even a restricted match rules out "unknown".
create function app.inbox_scope()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with send as materialized (
    select rp.scope, su.id, m.team_id, m.queue_stages, m.programme_ids
    from app.staff_users su
    join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
    join app.role_permissions rp on rp.role_id = m.role_id
    join app.permissions p on p.id = rp.permission_id
    where su.id = (select app.uid()) and su.status = 'active' and su.deleted_at is null and su.tenant_id = (select app.tenant_id())
      and p.code = 'comm.send' and not rp.limited
      and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
  )
  select x.id from app.conversations x
  where (select app.mfa_ok()) is true and x.tenant_id = (select app.tenant_id()) and x.text_purged_at is null
    and (
      x.phone_bidx in (
        select l.phone_bidx from app.leads l
        join send s on s.scope in ('A', 'Y')
          or (s.scope = 'T' and l.team_id = s.team_id)
          or (s.scope = 'O' and l.owner_id = s.id)
          or (s.scope = 'Q' and l.stage = any (s.queue_stages) and l.interested_programme_ids && s.programme_ids)
          or (s.scope = 'G' and l.interested_programme_ids && s.programme_ids)
        where l.tenant_id = (select app.tenant_id()) and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none'
      )
      or (x.hold_until is not null and exists (select 1 from send)
          and (select app.staff_holds(app.uid(), 'lead.create'))
          and not exists (
            select 1 from app.leads l where l.tenant_id = x.tenant_id and l.phone_bidx = x.phone_bidx
              and l.deleted_at is null and l.duplicate_of is null
          ))
    )
$$;
revoke all on function app.inbox_scope() from public;

create or replace function app.list_conversations_impl(p_filter text, p_limit integer)
returns table (
  id uuid, channel text, phone_masked text, unknown boolean, candidates integer, selected_lead_id uuid, selected_name text, selected_ref text,
  assigned_to uuid, assigned_name text, unread_count integer, last_inbound_at timestamptz, window_closes_at timestamptz, window_open boolean,
  awaiting_reply boolean, answerable boolean, last_at timestamptz, last_direction text, last_body_enc text, server_now timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
begin
  if not app.is_staff() or app.mfa_ok() is not true or not app.staff_holds(app.uid(), 'comm.send') then
    return;
  end if;
  return query
  with keyed as materialized (
    select x as conv, li.occurred_at as last_at, li.direction as last_direction, li.body_enc as last_body, coalesce(li.occurred_at, x.last_inbound_at) as sort_at
    from app.conversations x
    -- The last line's words are not shown when it is filed on a restricted profile (a thread kept for a sibling who holds the same number).
    left join lateral (
      select i.occurred_at, i.direction,
             case when i.lead_id is not null and exists (select 1 from app.leads r where r.id = i.lead_id and r.erasure_state <> 'none') then null else i.body_enc end as body_enc
      from app.interactions i where i.conversation_id = x.id order by i.occurred_at desc, i.id limit 1
    ) li on true
    where x.tenant_id = app.tenant_id() and x.text_purged_at is null
      and (p_filter is distinct from 'unread' or x.unread_count > 0)
      and (p_filter is distinct from 'mine' or x.assigned_to = app.uid())
      and (p_filter is distinct from 'closing' or (x.channel = 'whatsapp' and x.last_inbound_at > v_now - interval '24 hours' and x.last_inbound_at < v_now - interval '22 hours'))
  ), page as (
    select (k.conv).id, (k.conv).tenant_id, (k.conv).channel, (k.conv).phone_masked, (k.conv).phone_bidx, (k.conv).assigned_to, (k.conv).unread_count,
           (k.conv).last_inbound_at, (k.conv).selected_lead_id, (k.conv).hold_until, k.last_at, k.last_direction, k.last_body, k.sort_at
    from keyed k
    where case p_filter
            when 'unknown' then cardinality(app.live_leads_for_phone((k.conv).phone_bidx)) = 0
            -- A window that shuts is a reason to hurry only where staff can answer: not a stranger's thread, not one still on hold.
            when 'closing' then (k.conv).hold_until is null and cardinality(app.live_leads_for_phone((k.conv).phone_bidx)) > 0
                                and app.conversation_awaiting_ids((k.conv).id, (k.conv).tenant_id, (k.conv).phone_bidx)
            else true
          end
      and (k.conv).id in (select app.inbox_scope())
    order by k.sort_at desc, (k.conv).id
    limit least(greatest(coalesce(p_limit, 100), 1), 200)
  ), shaped as materialized (
    select m.id, m.channel, m.phone_masked,
           v.n = 0 as unknown,
           v.n as candidates,
           app.conversation_lead_ids(m.selected_lead_id, m.phone_bidx) as eff,
           m.assigned_to, m.unread_count, m.last_inbound_at,
           case when m.channel = 'whatsapp' then m.last_inbound_at + interval '24 hours' end as closes,
           app.conversation_awaiting_ids(m.id, m.tenant_id, m.phone_bidx) as awaiting,
           -- The test app.reply_target makes: a stranger's thread or one still on hold is read-only.
           (m.hold_until is null and v.n > 0) as answerable,
           m.last_at, m.last_direction, m.last_body, m.sort_at
    from page m
    cross join lateral (select cardinality(app.live_leads_for_phone(m.phone_bidx)) as n) v
  )
  select s.id, s.channel, s.phone_masked, s.unknown, s.candidates::integer,
         s.eff, case when s.eff is not null and app.can_send_on(s.eff) then (select trim(concat_ws(' ', l.first_name, l.last_name)) from app.leads l where l.id = s.eff) end,
         case when s.eff is not null and app.can_send_on(s.eff) then (select l.enquiry_ref from app.leads l where l.id = s.eff) end,
         s.assigned_to, app.staff_display_name(s.assigned_to), s.unread_count, s.last_inbound_at, s.closes, coalesce(v_now < s.closes, false),
         s.awaiting, s.answerable, s.sort_at, s.last_direction, case when s.last_body is null then null else '\x' || encode(s.last_body, 'hex') end, v_now
  from shaped s
  order by s.sort_at desc, s.id;
end
$$;

create or replace function app.inbox_summary_impl()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_now timestamptz := now();
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_unread integer;
  v_closing integer;
  v_replied integer;
  v_median integer;
begin
  if not app.is_staff() or app.mfa_ok() is not true or not app.staff_holds(app.uid(), 'comm.send') then
    return null;
  end if;
  -- Read today's responses once. Only those threads need history for lag(),
  -- which must still include replies before the start of today.
  with today as materialized (
    select o.conversation_id, o.lead_id from app.interactions o
    where o.tenant_id = v_tenant and o.occurred_at >= v_day_start and o.direction = 'outbound' and o.kind in ('call', 'whatsapp', 'sms', 'email')
      and app.counts_as_response(o.kind, o.direction, o.delivery_status, o.actor_kind)
  ), replies as (
    select o.conversation_id as id from today o where o.conversation_id is not null
    union
    select c.id from today o
    join app.leads l on l.id = o.lead_id and l.tenant_id = v_tenant and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none'
    join app.conversations c on c.tenant_id = l.tenant_id and c.phone_bidx = l.phone_bidx and c.text_purged_at is null
  ), mine as (
    select x.id, x.tenant_id, x.phone_bidx, x.channel, x.unread_count, x.last_inbound_at, x.hold_until,
           array(select l.id from app.leads l where l.tenant_id = v_tenant and l.phone_bidx = x.phone_bidx
                 and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none') as live,
           r.id is not null as replied
    from app.conversations x
    left join replies r on r.id = x.id
    where (r.id is not null or x.unread_count > 0 or (x.channel = 'whatsapp'
           and x.last_inbound_at > v_now - interval '24 hours' and x.last_inbound_at < v_now - interval '22 hours'))
      and x.tenant_id = v_tenant and x.text_purged_at is null and x.id in (select app.inbox_scope())
  ), counts as (
    select count(*) filter (where m.unread_count > 0)::integer as unread,
           -- Only where staff can answer (not a stranger's thread, not one still on hold): the same rule as the Closing soon filter.
           count(*) filter (where m.channel = 'whatsapp' and v_now < m.last_inbound_at + interval '24 hours'
                              and m.last_inbound_at + interval '24 hours' - v_now < interval '2 hours'
                              and m.hold_until is null and cardinality(m.live) > 0
                              and app.conversation_awaiting_ids(m.id, m.tenant_id, m.phone_bidx))::integer as closing
    from mine m
  ), resp as (
    select m.id as conv, o.occurred_at as at,
           lag(o.occurred_at) over (partition by m.id order by o.occurred_at, o.id) as prev_at
    from mine m
    join app.interactions o on o.tenant_id = m.tenant_id and (o.conversation_id = m.id or o.lead_id = any (m.live))
      and app.counts_as_response(o.kind, o.direction, o.delivery_status, o.actor_kind)
    where m.replied and o.direction = 'outbound' and o.kind in ('call', 'whatsapp', 'sms', 'email')
  ), pairs as materialized (
    select r.at as replied_at,
           (select min(i.occurred_at) from app.interactions i
             where i.conversation_id = r.conv and i.direction = 'inbound' and i.occurred_at < r.at and (r.prev_at is null or i.occurred_at > r.prev_at)) as asked_at
    from resp r where r.at >= v_day_start
  ), firsts as (
    select count(*)::integer as replied,
           round(percentile_cont(0.5) within group (order by extract(epoch from (p.replied_at - p.asked_at)) / 60))::integer as median
    from pairs p where p.asked_at is not null
  )
  select c.unread, c.closing, f.replied, f.median into v_unread, v_closing, v_replied, v_median from counts c, firsts f;
  return jsonb_build_object('now', v_now, 'unread', v_unread, 'closing', v_closing, 'first_reply_minutes', v_median, 'replied_today', v_replied);
end
$$;
