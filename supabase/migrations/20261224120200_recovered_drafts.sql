-- R2-M3 T4: recovered drafts beside the funnel. Of the applications left unfinished in the period (abandoned_at, IST days), how many were
-- sent later. The scope and the live-profile filter are the funnel's (app.overview_impl); only the two counts leave.
create function app.draft_recovery(p_from date, p_to date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with g as materialized (select app.lead_grants_for('report.aggregate') as v)
  select jsonb_build_object('abandoned', count(*), 'recovered', count(*) filter (where a.submitted_at is not null))
  from app.abandoned_drafts d
  cross join g
  join app.applications a on a.id = d.application_id and a.deleted_at is null
  join app.leads l on l.id = d.lead_id
  where d.tenant_id = app.tenant_id()
    and d.abandoned_at >= p_from::timestamp at time zone 'Asia/Kolkata' and d.abandoned_at < (p_to + 1)::timestamp at time zone 'Asia/Kolkata'
    and l.duplicate_of is null and l.deleted_at is null and l.restricted_at is null and l.frozen_at is null
    and ((g.v).every_row or l.owner_id = (g.v).owner_id or l.team_id = any ((g.v).team_ids)
      or l.interested_programme_ids && (g.v).programme_ids or l.id = any ((g.v).linked_ids)
      or (cardinality((g.v).queues) > 0 and app.grants_allow(g.v, l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids)))
$$;
revoke all on function app.draft_recovery(date, date) from public;
grant execute on function app.draft_recovery(date, date) to app_owner;

-- The latest api.overview (20261220200100) with the figure joined on. The owner and the grants stay as they are.
create or replace function api.overview(p_from date default null, p_to date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
  v_code text := case when app.is_staff() and app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end;
begin
  if not app.is_staff() or app.mfa_ok() is not true or not app.holds_perm('report.aggregate') then
    perform app.audit_denied('overview', v_code, 'overview_leads');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  v_out := app.overview_impl(p_from, p_to);
  if (v_out ->> 'granted')::boolean then
    v_out := v_out || jsonb_build_object('drafts', app.draft_recovery((v_out #>> '{range,from}')::date, (v_out #>> '{range,to}')::date));
  end if;
  return v_out;
end
$$;
