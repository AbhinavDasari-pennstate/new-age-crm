-- R1-M15: the four pilot metrics of the R1 exit bar (blueprint section 8, R1 "Pilot targets"), measured from the product's own data.
--   counsellor daily adoption   counsellors who logged an action on a working day / counsellors on duty that day; target above 90 percent
--   unassigned enquiries        the share of all enquiries with no owner, at any time; target below 1 percent
--   median first response       minutes from an enquiry to the first call or message, an enquiry still waiting counted at its wait so far; target a cut of 50 percent against the baseline
--   unauthorised access         what the access_denied and privileged read rows say, for a person to review; target none
-- The first two and the third's median come from the product's data. The third's baseline is the college's own measurement of its current process
-- (two weeks, outside this product): until someone records it (api.set_pilot_baseline) the report says "no baseline yet", never zero and never a
-- made-up number. The fourth is a review, not a count: the report lists what to review (refusals by kind and code, who keeps being refused, the
-- break-glass reads), and says that the per-role pgTAP scope suite on the deployed commit is run by CI or the runbook, not here (README, "Pilot
-- metrics").
--
-- Definitions the report states on screen (pilot_metrics.test.sql pins each):
--   * A counsellor is a person holding the CNS role on that day (an active membership). An action is a call, message, visit, note, stage change or
--     follow-up they wrote on a profile that is still live (not deleted, restricted or frozen). A working day is a day from Monday to Saturday
--     (India time) on which somebody logged at least one such action; a weekday with none at all is counted as closed (no holiday list exists yet)
--     and reported as closed, so it is visible. Today is left out: it is not over.
--   * The unassigned share is over all enquiries ever received that are still live, sampled at each moment an enquiry arrived or was given an owner,
--     over the window (up to the end of yesterday), and only from 100 enquiries up (one waiting enquiry among a handful is not a share). The peak is the worst sample.
--   * The median first response is over every enquiry made in the window (up to the end of yesterday, India time): one that was answered at the time it
--     took, one not yet answered at its wait so far (now minus when it was made). An unanswered enquiry is never left out, so the median is never
--     flattered by the ones nobody has called; the answered and the still waiting are counted beside it. Met or not is judged on this median.
-- A profile that is restricted, frozen, deleted or merged does not count in any of them (the same rows as the Overview).

-- ---- the baseline ----------------------------------------------------------------------------------------------------------------------

-- Setup: record or clear the baseline. Administrator (setup.manage) at aal2 only; a null figure clears it. The window must be a real, past, two week
-- measurement. The audit trigger of app.settings writes the change (the columns and who), never the figure.
create function app.set_pilot_baseline_impl(p_minutes numeric, p_from date, p_to date, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app.uid() is null or not app.is_staff() or app.mfa_ok() is not true or not app.can_wide('setup.manage') then
    perform app.audit_denied('pilot_baseline', case when app.is_staff() and app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'settings');
    return jsonb_build_object('saved', false, 'code', 'not_permitted');
  end if;
  if p_minutes is null then
    update app.settings set pilot_baseline_minutes = null, pilot_baseline_from = null, pilot_baseline_to = null, pilot_baseline_note = null,
                            pilot_baseline_set_by = app.uid(), pilot_baseline_set_at = now(), updated_at = now()
    where singleton;
    return jsonb_build_object('saved', true, 'cleared', true);
  end if;
  if p_minutes <= 0 or p_minutes > 100000 then
    return jsonb_build_object('saved', false, 'code', 'bad_minutes');
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    return jsonb_build_object('saved', false, 'code', 'bad_dates');
  end if;
  if p_to > v_today then
    return jsonb_build_object('saved', false, 'code', 'future');
  end if;
  if p_to - p_from < 13 then
    return jsonb_build_object('saved', false, 'code', 'short_window');
  end if;
  if char_length(coalesce(v_note, '')) > 200 then
    return jsonb_build_object('saved', false, 'code', 'bad_note');
  end if;
  update app.settings set pilot_baseline_minutes = round(p_minutes, 1), pilot_baseline_from = p_from, pilot_baseline_to = p_to, pilot_baseline_note = v_note,
                          pilot_baseline_set_by = app.uid(), pilot_baseline_set_at = now(), updated_at = now()
  where singleton;
  return jsonb_build_object('saved', true, 'cleared', false);
end
$$;

create function api.set_pilot_baseline(p_minutes numeric, p_from date, p_to date, p_note text default null)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.set_pilot_baseline_impl(p_minutes, p_from, p_to, p_note) $$;

-- ---- the report ---------------------------------------------------------------------------------------------------------------------------

-- p_with_access: the caller may read the audit log (audit.view), so the fourth metric is filled in. The caller was checked by api.pilot_metrics.
create function app.pilot_metrics_impl(p_days integer, p_with_access boolean)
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
    select (f).created_at as created_at, (f).owner_id as owner_id, (f).assigned_at as assigned_at from app.overview_rows() f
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
    select e.t, sum(e.dt) as dt, sum(e.du) as du from ev e group by e.t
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
  worst as (
    select u.t, u.tot, u.un, u.share from usable u order by u.share desc, u.t limit 1
  )
  select ns.tot, ns.un, exists (select 1 from usable), (select w.share from worst w), (select w.t from worst w), (select w.un from worst w), (select w.tot from worst w)
  into v_now_total, v_now_un, v_enough, v_peak, v_peak_at, v_peak_un, v_peak_tot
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
  with scoped as materialized (
    select (f).created_at as created_at, (f).first_response_at as fr from app.overview_rows() f
  ),
  win as (
    select s.created_at, s.fr from scoped s where s.created_at >= v_from and s.created_at < v_today_start
  ),
  waits as (
    select extract(epoch from (coalesce(w.fr, v_now) - w.created_at)) / 60.0 as m, w.fr is not null as answered
    from win w where w.fr is null or w.fr >= w.created_at
  )
  select (select count(*) from waits where answered), (select count(*) from waits where not answered),
         (select round((percentile_cont(0.5) within group (order by m))::numeric, 1) from waits)
  into v_answered, v_waiting, v_median;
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

-- The wide holders of report.aggregate (director, leadership viewer, administrator, DPO): the pilot targets are the college's, not a team's. The
-- fourth metric also needs audit.view (director, administrator, DPO). can_set_baseline tells the page whether to offer the form.
create function api.pilot_metrics(p_days integer default 14)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := case when app.is_staff() and app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end;
begin
  if not app.is_staff() or app.mfa_ok() is not true or not app.can_wide('report.aggregate') then
    perform app.audit_denied('pilot_metrics', v_code, 'settings');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  return app.pilot_metrics_impl(p_days, app.can_wide('audit.view')) || jsonb_build_object('can_set_baseline', app.can_wide('setup.manage'));
end
$$;

-- ---- ownership and grants -----------------------------------------------------------------------------------------------------------------

alter function api.set_pilot_baseline(numeric, date, date, text) owner to app_owner;
alter function api.pilot_metrics(integer) owner to app_owner;
revoke all on function api.set_pilot_baseline(numeric, date, date, text), api.pilot_metrics(integer) from public, anon, authenticated;
grant execute on function api.set_pilot_baseline(numeric, date, date, text), api.pilot_metrics(integer) to authenticated;
revoke all on function app.set_pilot_baseline_impl(numeric, date, date, text), app.pilot_metrics_impl(integer, boolean) from public;
grant execute on function app.set_pilot_baseline_impl(numeric, date, date, text), app.pilot_metrics_impl(integer, boolean) to app_owner;
