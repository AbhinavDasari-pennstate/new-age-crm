-- R1-M13: the Audit Log page (blueprint 7.32) and the alert feed for on-call.
--
--   api.audit_search   the log, filtered by actor (including an agent acting on behalf of a person), action, table, subject, kind and date. For the Director,
--                      the administrator and the DPO (audit.view, with a second factor). A refusal is returned after its audit row is written.
--   api.audit_kpis     reveals today by person (top five), exports this week, refused access, privileged reads, break-glass sessions.
--   api.svc_recent_alerts  what the worker watches every minute so that someone is told within minutes: the alert rows the log writes (a broken chain, a reveal
--                      limit, a flood of refused access, an opened incident) and every break-glass session.
-- api.list_audit (R1-M4) is unchanged; the page reads these.

create function app.audit_guard(p_kind text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.uid() is null or not app.is_staff() then
    perform app.audit_denied(p_kind, 'not_permitted', 'audit_log');
    return 'not_permitted';
  end if;
  if app.mfa_ok() is not true then
    perform app.audit_denied(p_kind, 'mfa_required', 'audit_log');
    return 'mfa_required';
  end if;
  if not app.can_wide('audit.view') then
    perform app.audit_denied(p_kind, 'not_permitted', 'audit_log');
    return 'not_permitted';
  end if;
  return null;
end
$$;

-- The filters are an object; every key is optional.
--   actor_kind   user | agent | system. An agent row is a person's agent acting on their behalf: actor_id is the person, actor_label names the agent.
--   actor_id     one person (or the person an agent acted for)
--   action       insert, update, delete, truncate, reveal, access_denied, privileged_read, alert, audit_shipped
--   table_name   the table the row is about
--   subject      the row's id as text (a lead id, a request id)
--   detail_kind  the kind a privileged read or a refusal carries (contact_read, break_glass, send_destination ...); any_export means every kind of export
--   from, to     a time range
create function app.audit_search_impl(f jsonb, p_limit integer, p_before bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.audit_guard('audit_page');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_kind text;
  v_actor uuid;
  v_action text;
  v_table text;
  v_subject text;
  v_dk text;
  v_from timestamptz;
  v_to timestamptz;
  v_rows jsonb;
  v_more boolean;
  v_last bigint;
begin
  if v_code is not null then
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  f := coalesce(f, '{}'::jsonb);
  if jsonb_typeof(f) <> 'object' then
    return jsonb_build_object('granted', false, 'code', 'bad_filters');
  end if;
  begin
    v_kind := nullif(f ->> 'actor_kind', '');
    v_actor := nullif(f ->> 'actor_id', '')::uuid;
    v_action := nullif(f ->> 'action', '');
    v_table := nullif(f ->> 'table_name', '');
    v_subject := nullif(f ->> 'subject', '');
    v_dk := nullif(f ->> 'detail_kind', '');
    v_from := nullif(f ->> 'from', '')::timestamptz;
    v_to := nullif(f ->> 'to', '')::timestamptz;
  exception when others then
    return jsonb_build_object('granted', false, 'code', 'bad_filters');
  end;
  if v_kind is not null and v_kind not in ('user', 'agent', 'system') then
    return jsonb_build_object('granted', false, 'code', 'bad_filters');
  end if;
  if v_action is not null and v_action not in ('insert', 'update', 'delete', 'truncate', 'reveal', 'access_denied', 'privileged_read', 'alert', 'audit_shipped') then
    return jsonb_build_object('granted', false, 'code', 'bad_filters');
  end if;
  if char_length(coalesce(v_table, '')) > 80 or char_length(coalesce(v_subject, '')) > 80 or char_length(coalesce(v_dk, '')) > 40 then
    return jsonb_build_object('granted', false, 'code', 'bad_filters');
  end if;
  with q as (
    select a.*, su.name as actor_name, row_number() over (order by a.id desc) as rn
    from app.audit_log a
    left join app.staff_users su on su.id = a.actor_id and su.tenant_id = a.tenant_id
    where (a.tenant_id = app.tenant_id() or a.tenant_id is null)
      and (p_before is null or a.id < p_before)
      and (v_kind is null or a.actor_kind = v_kind)
      and (v_actor is null or a.actor_id = v_actor)
      and (v_action is null or a.action = v_action)
      and (v_table is null or a.table_name = v_table)
      and (v_subject is null or a.row_id = v_subject)
      and (v_dk is null or (v_dk = 'any_export' and a.detail ->> 'kind' in ('export', 'access_export', 'breach_pack')) or a.detail ->> 'kind' = v_dk)
      and (v_from is null or a.at >= v_from)
      and (v_to is null or a.at < v_to)
    order by a.id desc
    limit v_limit + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', q.id, 'at', q.at, 'actor_kind', q.actor_kind, 'actor_id', q.actor_id, 'actor_label', q.actor_label, 'actor_name', q.actor_name,
           'action', q.action, 'table_name', q.table_name, 'row_id', q.row_id, 'fields', to_jsonb(q.fields), 'reason', q.reason, 'detail', q.detail,
           'ip', q.ip, 'request_id', q.request_id) order by q.id desc) filter (where q.rn <= v_limit), '[]'::jsonb),
         count(*) > v_limit,
         min(q.id) filter (where q.rn <= v_limit)
    into v_rows, v_more, v_last
  from q;
  return jsonb_build_object('granted', true, 'rows', v_rows, 'next_before_id', case when v_more then v_last end);
end
$$;

-- The figures above the log. Today runs from midnight in India, the week from Monday midnight in India. p_now is a parameter so a test can run a fake clock.
create function app.audit_kpis_impl(p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.audit_guard('audit_page');
  v_now timestamptz := coalesce(p_now, now());
  v_day timestamptz := date_trunc('day', v_now at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_week timestamptz := date_trunc('week', v_now at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
begin
  if v_code is not null then
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  return jsonb_build_object(
    'granted', true, 'day_start', v_day, 'week_start', v_week,
    'reveals_today_total', (select count(*) from app.audit_log a where a.action = 'reveal' and a.at >= v_day and a.at <= v_now and (a.tenant_id = app.tenant_id() or a.tenant_id is null)),
    'reveals_today_top', coalesce((
      select jsonb_agg(jsonb_build_object('actor_id', t.actor_id, 'name', t.name, 'label', t.actor_label, 'count', t.n) order by t.n desc, t.actor_id)
      from (
        select a.actor_id, max(su.name) as name, max(a.actor_label) as actor_label, count(*) as n
        from app.audit_log a left join app.staff_users su on su.id = a.actor_id and su.tenant_id = a.tenant_id
        where a.action = 'reveal' and a.at >= v_day and a.at <= v_now and (a.tenant_id = app.tenant_id() or a.tenant_id is null)
        group by a.actor_id
        order by count(*) desc, a.actor_id
        limit 5
      ) t
    ), '[]'::jsonb),
    'exports_week', (select count(*) from app.audit_log a where a.action = 'privileged_read' and a.detail ->> 'kind' in ('export', 'access_export', 'breach_pack')
                       and a.at >= v_week and a.at <= v_now and (a.tenant_id = app.tenant_id() or a.tenant_id is null)),
    'refused_today', (select count(*) from app.audit_log a where a.action = 'access_denied' and a.at >= v_day and a.at <= v_now and (a.tenant_id = app.tenant_id() or a.tenant_id is null)),
    'refused_week', (select count(*) from app.audit_log a where a.action = 'access_denied' and a.at >= v_week and a.at <= v_now and (a.tenant_id = app.tenant_id() or a.tenant_id is null)),
    'privileged_reads_week', (select count(*) from app.audit_log a where a.action = 'privileged_read' and a.at >= v_week and a.at <= v_now and (a.tenant_id = app.tenant_id() or a.tenant_id is null)),
    'break_glass_week', (select count(*) from app.audit_log a where a.action = 'privileged_read' and a.detail ->> 'kind' = 'break_glass'
                           and a.at >= v_week and a.at <= v_now and (a.tenant_id = app.tenant_id() or a.tenant_id is null))
  );
end
$$;

-- The rows the worker raises an alert for. After a given id and not older than a window, so a restart does not replay the day. The kind is a short code,
-- never a value: the worker logs it and the alarm counts it.
create function app.svc_recent_alerts_impl(p_after_id bigint, p_since timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'at', x.at, 'kind', x.kind, 'drill', x.drill) order by x.id), '[]'::jsonb)
  from (
    select a.id, a.at,
           case when a.action = 'privileged_read' then 'break_glass'
                when a.detail ->> 'kind' ~ '^[a-z_]{1,40}$' then a.detail ->> 'kind'
                else 'other' end as kind,
           coalesce((a.detail ->> 'drill')::boolean, false) as drill
    from app.audit_log a
    where a.id > coalesce(p_after_id, 0) and a.at >= coalesce(p_since, now() - interval '10 minutes')
      and (a.action = 'alert' or (a.action = 'privileged_read' and a.detail ->> 'kind' = 'break_glass'))
    order by a.id
    limit 100
  ) x
$$;

create function api.audit_search(p_filters jsonb default '{}'::jsonb, p_limit integer default 50, p_before_id bigint default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.audit_search_impl(p_filters, p_limit, p_before_id) $$;
create function api.audit_kpis(p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.audit_kpis_impl(p_now) $$;
create function api.svc_recent_alerts(p_after_id bigint default 0, p_since timestamptz default null)
returns jsonb language sql stable security definer set search_path = '' as $$ select app.svc_recent_alerts_impl(p_after_id, p_since) $$;

alter function api.audit_search(jsonb, integer, bigint) owner to app_owner;
alter function api.audit_kpis(timestamptz) owner to app_owner;
alter function api.svc_recent_alerts(bigint, timestamptz) owner to app_owner;
revoke all on function api.audit_search(jsonb, integer, bigint), api.audit_kpis(timestamptz), api.svc_recent_alerts(bigint, timestamptz) from public, anon, authenticated;
grant execute on function api.audit_search(jsonb, integer, bigint), api.audit_kpis(timestamptz) to authenticated;
grant execute on function api.svc_recent_alerts(bigint, timestamptz) to service_role;
revoke all on function app.audit_guard(text), app.audit_search_impl(jsonb, integer, bigint), app.audit_kpis_impl(timestamptz), app.svc_recent_alerts_impl(bigint, timestamptz) from public;
grant execute on function app.audit_guard(text), app.audit_search_impl(jsonb, integer, bigint), app.audit_kpis_impl(timestamptz), app.svc_recent_alerts_impl(bigint, timestamptz) to app_owner;
