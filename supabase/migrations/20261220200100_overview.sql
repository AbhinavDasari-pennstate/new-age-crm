-- R1-M15: the Admissions Overview (blueprint 7.2, 1.1 "Admissions analytics"), for the R1 funnel: enquiry, verified, contacted and qualified,
-- and the Admission bottleneck view for the stages a lead sits in.
--
-- What is stored. One private materialised view in schema app, app.overview_leads: one row per live lead with the facts that are slow to find
-- (when it was first responded to, when it reached a qualified stage, when it was first given an owner, when it entered its current stage). It
-- holds ids and times, never a name, a number or an address, and no client role can read it (materialised views have no RLS, so it sits in the
-- private schema and is reached only through the api functions below; matview_location.test.sql keeps it there). The worker refreshes it every
-- 15 minutes (api.svc_refresh_overview).
--
-- What a number is made of. Everything about WHO a lead is and WHERE it stands now (owner, team, stage, programmes, restricted, frozen, deleted,
-- merged) is read live from app.leads, never from the snapshot, so:
--   * a profile restricted or frozen after the last refresh stops counting, and stops appearing in a list, at once;
--   * a lead moved to another team leaves the old team's numbers at once.
-- Only the slow facts come from the snapshot, so a first response made in the last 15 minutes shows at the next refresh ("Figures as of ...").
-- "Qualified" is whatever the college marks as a stage of kind qualified in Stages and Rules (app.stages.kind): no stage code is written here. With no
-- such stage the qualified figure is null (the page says so), never zero.
--
-- Who sees what. Every figure is scoped by the grants of report.aggregate (rbac.yaml: director, leadership viewer, administrator and DPO see the
-- college, a team leader the team, a counsellor their own leads). A list behind a figure is scoped by report.drill_to_rows, which the leadership
-- viewer and the DPO do not hold, so they see the figures and no row. A list shows a name, a reference, a stage and an owner, never a contact.
-- The one predicate that says whether a lead belongs to a figure (app.overview_in) is used by the count and by the list, so a number and the list it
-- opens cannot disagree (kpi_scope.test.sql proves it for every role).

-- ---- what the college says about its stages and about the pilot ---------------------------------------------------------------------------

-- How long a person may stay in the stage before they count as stuck, in days (blueprint 7.2: "set per college, for example scrutiny 2 days").
-- Null: no target, so the stage shows how many wait in it and no stuck count.
alter table app.stages
  add column target_days integer,
  add constraint stages_target_days check (target_days is null or target_days between 1 and 365);

-- The pilot's two-week baseline on the college's current process (roadmap R1-M15). The college measures it outside this product, so it starts empty
-- and the pilot report says "no baseline yet" until someone records it. Minutes from an enquiry to the first call or message.
alter table app.settings
  add column pilot_baseline_minutes numeric(9, 1),
  add column pilot_baseline_from date,
  add column pilot_baseline_to date,
  add column pilot_baseline_note text,
  add column pilot_baseline_set_by uuid,
  add column pilot_baseline_set_at timestamptz,
  add constraint settings_pilot_baseline check (
    (pilot_baseline_minutes is null and pilot_baseline_from is null and pilot_baseline_to is null)
    or (pilot_baseline_minutes > 0 and pilot_baseline_from is not null and pilot_baseline_to is not null and pilot_baseline_from <= pilot_baseline_to)
  ),
  add constraint settings_pilot_baseline_note check (pilot_baseline_note is null or char_length(pilot_baseline_note) <= 200);

-- api.list_stages gains the target. Same body as 20261219200300_lead_work_reads.sql, one column more.
drop function api.list_stages();
create function api.list_stages()
returns table (id uuid, code text, name_en text, name_hi text, "position" integer, kind text, sub_reasons jsonb, active boolean, target_days integer)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.code, s.name_en, s.name_hi, s.position, s.kind, s.sub_reasons, s.active, s.target_days
  from app.stages s
  order by s.position, s.code
$$;
alter function api.list_stages() owner to app_owner;
revoke all on function api.list_stages() from public;
grant execute on function api.list_stages() to authenticated;

-- Setup: the target days of one stage. Administrator (setup.manage) at aal2 only; blank clears it.
create function app.set_stage_target_impl(p_stage_id uuid, p_days integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.uid() is null or not app.is_staff() or app.mfa_ok() is not true or not app.can_wide('setup.manage') then
    perform app.audit_denied('setup', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'stages');
    return jsonb_build_object('saved', false, 'code', 'not_permitted');
  end if;
  if p_days is not null and (p_days < 1 or p_days > 365) then
    return jsonb_build_object('saved', false, 'code', 'bad_target');
  end if;
  update app.stages set target_days = p_days, updated_at = now() where id = p_stage_id and tenant_id = app.tenant_id();
  if not found then
    return jsonb_build_object('saved', false, 'code', 'not_found');
  end if;
  return jsonb_build_object('saved', true);
end
$$;

create function api.set_stage_target(p_stage_id uuid, p_days integer)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.set_stage_target_impl(p_stage_id, p_days) $$;

-- ---- the snapshot ---------------------------------------------------------------------------------------------------------------------

-- What the view is built from, for every tenant, as the migration role (which bypasses RLS). A materialised view runs its query as its owner, and
-- the owner (app_owner) is bound by the row policies, so the query goes through this one function instead. Merged duplicates fold into the lead they
-- were merged into, as the timeline does.
create function app.overview_source()
returns table (lead_id uuid, tenant_id uuid, stage text, stage_entered_at timestamptz, first_response_at timestamptz, qualified_at timestamptz, assigned_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with live as (
    select l.id, l.tenant_id, l.stage, l.created_at, l.owner_id
    from app.leads l
    where l.duplicate_of is null and l.deleted_at is null and l.restricted_at is null and l.frozen_at is null
  ),
  qual as (
    select s.tenant_id, array_agg(s.code) as codes from app.stages s where s.kind = 'qualified' and s.active group by s.tenant_id
  ),
  lines as (
    select coalesce(d.duplicate_of, d.id) as sid, i.kind, i.direction, i.delivery_status, i.actor_kind, i.detail, i.occurred_at, (d.duplicate_of is null) as own
    from app.interactions i
    join app.leads d on d.id = i.lead_id
    where i.kind in ('call', 'whatsapp', 'sms', 'email', 'stage_change', 'assignment')
  ),
  facts as (
    select x.sid,
           min(x.occurred_at) filter (where app.counts_as_response(x.kind, x.direction, x.delivery_status, x.actor_kind)) as first_response_at,
           min(x.occurred_at) filter (where x.kind = 'assignment') as first_assignment_at
    from lines x
    group by x.sid
  )
  select l.id, l.tenant_id, l.stage,
         coalesce((select max(i.occurred_at) from app.interactions i where i.lead_id = l.id and i.kind = 'stage_change' and i.detail ->> 'to' = l.stage), l.created_at),
         f.first_response_at,
         coalesce(
           (select min(i.occurred_at) from app.interactions i
             where i.lead_id = l.id and i.kind = 'stage_change' and i.detail ->> 'to' = any (coalesce(q.codes, '{}'::text[]))),
           case when l.stage = any (coalesce(q.codes, '{}'::text[])) then l.created_at end),
         coalesce(f.first_assignment_at, case when l.owner_id is not null then l.created_at end)
  from live l
  left join facts f on f.sid = l.id
  left join qual q on q.tenant_id = l.tenant_id
$$;

create materialized view app.overview_leads as
  select s.lead_id, s.tenant_id, s.stage, s.stage_entered_at, s.first_response_at, s.qualified_at, s.assigned_at, now() as refreshed_at
  from app.overview_source() s;
-- A concurrent refresh needs a unique index over plain columns; it also is the lookup the join uses.
create unique index overview_leads_lead_idx on app.overview_leads (lead_id);

-- One row: when the snapshot was taken, even when no lead exists to carry the time.
create materialized view app.overview_refreshed as select now() as at;
create unique index overview_refreshed_one on app.overview_refreshed ((true));

alter materialized view app.overview_leads owner to app_owner;
alter materialized view app.overview_refreshed owner to app_owner;
revoke all on app.overview_leads, app.overview_refreshed from public, anon, authenticated, service_role;

-- The worker's 15 minute job (service role only). The refresh runs as the view's owner, which this function is.
create function api.svc_refresh_overview()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start timestamptz := clock_timestamp();
  v_rows bigint;
begin
  perform set_config('app.job', 'overview-refresh', true);
  refresh materialized view concurrently app.overview_leads;
  refresh materialized view app.overview_refreshed;
  select count(*) into v_rows from app.overview_leads;
  return jsonb_build_object('rows', v_rows, 'ms', round(extract(epoch from clock_timestamp() - v_start) * 1000)::integer);
end
$$;

-- ---- one row of the overview, and the one predicate -----------------------------------------------------------------------------------

create type app.overview_row as (
  lead_id uuid, owner_id uuid, team_id uuid, stage text, stage_kind text, programme_ids uuid[], created_at timestamptz, verified_at timestamptz,
  stage_entered_at timestamptz, first_response_at timestamptz, qualified_at timestamptz, assigned_at timestamptz
);

-- The live leads with the snapshot's slow facts. Who and where are live (see the header); a lead made since the refresh has no snapshot row and
-- is read as new in its stage with nobody having answered it; a lead whose stage changed since the refresh entered it after the refresh.
create function app.overview_rows()
returns setof app.overview_row
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.owner_id, l.team_id, l.stage, st.kind, l.interested_programme_ids, l.created_at, l.verified_at,
         case when m.lead_id is null then l.created_at when m.stage = l.stage then m.stage_entered_at else m.refreshed_at end,
         m.first_response_at, m.qualified_at,
         case when l.owner_id is null then null else coalesce(m.assigned_at, l.created_at) end
  from app.leads l
  left join app.overview_leads m on m.lead_id = l.id
  left join app.stages st on st.tenant_id = l.tenant_id and st.code = l.stage
  where l.tenant_id = app.tenant_id() and l.duplicate_of is null and l.deleted_at is null and l.restricted_at is null and l.frozen_at is null
$$;

-- Does this lead belong to this figure? p_from and p_to bound the day a lead was made (the funnel is a cohort by enquiry date); the alerts and the
-- stage figures look at the leads as they are now. A stage code that is not in Stages and Rules reads as an open stage. p_target is the stage's
-- target in days.
create function app.overview_in(p_kind text, r app.overview_row, p_stage text, p_from timestamptz, p_to timestamptz, p_now timestamptz, p_target integer)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(case p_kind
    when 'leads' then r.created_at >= p_from and r.created_at < p_to
    when 'verified' then r.created_at >= p_from and r.created_at < p_to and r.verified_at is not null
    when 'contacted' then r.created_at >= p_from and r.created_at < p_to and r.first_response_at is not null
    when 'qualified' then r.created_at >= p_from and r.created_at < p_to and (r.qualified_at is not null or r.stage_kind = 'qualified')
    when 'unassigned' then r.owner_id is null and coalesce(r.stage_kind, 'open') <> 'closed'
    when 'untouched' then r.first_response_at is null and r.created_at < p_now - interval '24 hours' and coalesce(r.stage_kind, 'open') <> 'closed'
    when 'waiting' then r.stage = p_stage and coalesce(r.stage_kind, 'open') <> 'closed'
    when 'stuck' then r.stage = p_stage and coalesce(r.stage_kind, 'open') <> 'closed' and p_target is not null
                      and r.stage_entered_at < p_now - make_interval(days => p_target)
    else false
  end, false)
$$;

-- ---- the Overview ----------------------------------------------------------------------------------------------------------------------

-- Is a set of grants empty (no row at all)? The leadership viewer's and the DPO's drill grants are.
create function app.grants_allow_none(g app.lead_grants)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select not coalesce(g.every_row or g.owner_id is not null or cardinality(g.team_ids) > 0 or cardinality(g.programme_ids) > 0 or cardinality(g.queues) > 0 or cardinality(g.linked_ids) > 0, false)
$$;

-- The four funnel figures for the range and for the range before it, the two alerts, and the bottleneck view. A figure the college has not defined
-- is null, never zero. The caller was checked by api.overview.
create function app.overview_impl(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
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
  with scoped as materialized (
    select f as r from app.overview_rows() f
    where app.grants_allow(v_grants, f.lead_id, f.owner_id, f.team_id, f.stage, f.programme_ids)
  ),
  funnel as (
    select
      count(*) filter (where app.overview_in('leads', s.r, null, v_from, v_to, v_now, null)) as leads,
      count(*) filter (where app.overview_in('verified', s.r, null, v_from, v_to, v_now, null)) as verified,
      count(*) filter (where app.overview_in('contacted', s.r, null, v_from, v_to, v_now, null)) as contacted,
      count(*) filter (where app.overview_in('qualified', s.r, null, v_from, v_to, v_now, null)) as qualified,
      count(*) filter (where app.overview_in('leads', s.r, null, v_pfrom, v_from, v_now, null)) as p_leads,
      count(*) filter (where app.overview_in('verified', s.r, null, v_pfrom, v_from, v_now, null)) as p_verified,
      count(*) filter (where app.overview_in('contacted', s.r, null, v_pfrom, v_from, v_now, null)) as p_contacted,
      count(*) filter (where app.overview_in('qualified', s.r, null, v_pfrom, v_from, v_now, null)) as p_qualified,
      count(*) filter (where app.overview_in('unassigned', s.r, null, null, null, v_now, null)) as unassigned,
      count(*) filter (where app.overview_in('untouched', s.r, null, null, null, v_now, null)) as untouched
    from scoped s
  ),
  per_stage as (
    select st.code, st.name_en, st.name_hi, st.position, st.kind, st.target_days,
           count(s.r) filter (where app.overview_in('waiting', s.r, st.code, null, null, v_now, null)) as waiting,
           round((percentile_cont(0.5) within group (order by extract(epoch from v_now - (s.r).stage_entered_at) / 86400.0)
                  filter (where app.overview_in('waiting', s.r, st.code, null, null, v_now, null)))::numeric, 1) as median_days,
           count(s.r) filter (where app.overview_in('stuck', s.r, st.code, null, null, v_now, st.target_days)) as stuck
    from app.stages st
    left join scoped s on (s.r).stage = st.code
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

create function api.overview(p_from date default null, p_to date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := case when app.is_staff() and app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end;
begin
  if not app.is_staff() or app.mfa_ok() is not true or not app.holds_perm('report.aggregate') then
    perform app.audit_denied('overview', v_code, 'overview_leads');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  return app.overview_impl(p_from, p_to);
end
$$;

-- ---- the list behind a figure ------------------------------------------------------------------------------------------------------------

-- The leads a figure counts, with a name, a reference, the stage and the owner, never a contact. p_kind is one of the figures of app.overview_in;
-- waiting and stuck name a stage. The same rows as the count (the same predicate), narrowed to what the caller may read: report.drill_to_rows, and
-- the row policy of app.leads (this function runs as app_owner, which that policy binds), which hides a restricted, frozen or deleted profile
-- again whatever the snapshot says. The leadership viewer and the DPO hold no drill grant: they are refused and the refusal is audited.
create function api.overview_drill(p_kind text, p_stage text default null, p_from date default null, p_to date default null, p_limit integer default 50, p_offset integer default 0)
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
  with scoped as materialized (
    select f as r, l.enquiry_ref, l.first_name, l.last_name
    from app.overview_rows() f
    join app.leads l on l.id = f.lead_id
    where app.grants_allow(v_drill, f.lead_id, f.owner_id, f.team_id, f.stage, f.programme_ids)
      and app.overview_in(p_kind, f, p_stage, v_from, v_to, v_now, v_target)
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

-- ---- ownership and grants -----------------------------------------------------------------------------------------------------------------

alter function api.set_stage_target(uuid, integer) owner to app_owner;
alter function api.svc_refresh_overview() owner to app_owner;
alter function api.overview(date, date) owner to app_owner;
alter function api.overview_drill(text, text, date, date, integer, integer) owner to app_owner;
revoke all on function api.set_stage_target(uuid, integer), api.svc_refresh_overview(), api.overview(date, date), api.overview_drill(text, text, date, date, integer, integer) from public, anon, authenticated;
grant execute on function api.set_stage_target(uuid, integer), api.overview(date, date), api.overview_drill(text, text, date, date, integer, integer) to authenticated;
grant execute on function api.svc_refresh_overview() to service_role;

revoke all on function app.set_stage_target_impl(uuid, integer), app.overview_source(), app.overview_rows(), app.grants_allow_none(app.lead_grants), app.overview_impl(date, date) from public;
grant execute on function app.set_stage_target_impl(uuid, integer), app.overview_source(), app.overview_rows(), app.grants_allow_none(app.lead_grants), app.overview_impl(date, date) to app_owner;
-- The predicate reads no table, so any caller of the two api functions may use it as the function owner.
revoke all on function app.overview_in(text, app.overview_row, text, timestamptz, timestamptz, timestamptz, integer) from public;
grant execute on function app.overview_in(text, app.overview_row, text, timestamptz, timestamptz, timestamptz, integer) to app_owner;
