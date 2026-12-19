-- R1-M10 follow-up 13: My Day counts a contact only when staff reached, or tried to reach, the lead.
-- Since R1-M10 an interaction line can be a message, and so can one whose delivery failed or one the lead sent us. The three My Day
-- numbers that read lines (the last contact that decides "no contact for 3 days", the first outbound attempt that keeps a lead in "new
-- leads waiting", and the first response time on the page and on the team leader's strip) counted all of them: a lead whose only WhatsApp
-- bounced dropped out of "new, not yet called", and its first response time was the bounced send.
-- Now a call or a visit counts. A message counts when it was sent, delivered or read, or staff logged it by hand (no delivery status); a
-- failed one does not, and neither does anything the system recorded: a message the lead sent, or the system's own auto-reply (which a
-- later enquiry from the same number adopts onto the lead's timeline, before the lead existed). A message staff logged from the lead counts.
-- The three functions of 20261219500200_my_day_api.sql are replaced with the same signatures (owner and grants are kept); only the line
-- filter changes, through one helper.

create function app.counts_as_contact(p_kind text, p_direction text, p_delivery_status text, p_actor_kind text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_kind in ('call', 'visit') then true
    when p_kind in ('whatsapp', 'sms', 'email') then coalesce(p_delivery_status, 'sent') in ('sent', 'delivered', 'read')
                                                   and p_actor_kind is distinct from 'system'
    else false
  end
$$;

-- The migration role's helper, as app.nba_active: no client role can execute it; the three api functions below call it as app_owner.
revoke all on function app.counts_as_contact(text, text, text, text) from public;
grant execute on function app.counts_as_contact(text, text, text, text) to app_owner;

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
    where t.status = 'open' and t.assignee_id = app.uid()
    group by 1
  ),
  base as (
    select l.id, l.enquiry_ref, l.first_name, l.last_name, l.phone_masked, l.stage, l.created_at, l.verified_at, m.next_due, m.task_id,
           (select string_agg(p.name, ', ' order by p.name) from app.programmes p where p.id = any (l.interested_programme_ids)) as programmes,
           (select max(i.occurred_at) from app.interactions i
             where (i.lead_id = l.id or i.lead_id in (select d.id from app.leads d where d.duplicate_of = l.id))
               and i.kind in ('call', 'whatsapp', 'sms', 'email', 'visit') and app.counts_as_contact(i.kind, i.direction, i.delivery_status, i.actor_kind)) as last_contact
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

create or replace function api.my_day_summary()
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
           (select min(i.occurred_at) from app.interactions i where i.lead_id = ml.id and i.direction = 'outbound' and i.kind in ('call', 'whatsapp', 'sms', 'email')
             and app.counts_as_contact(i.kind, i.direction, i.delivery_status, i.actor_kind)) as at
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

create or replace function api.team_strip()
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
                             where i.lead_id = l.id and i.direction = 'outbound' and i.kind in ('call', 'whatsapp', 'sms', 'email')
                               and app.counts_as_contact(i.kind, i.direction, i.delivery_status, i.actor_kind)) f
        where l.owner_id = a.id and l.deleted_at is null and l.duplicate_of is null and l.created_at >= v_day_start and f.at is not null)
    ) order by a.name, a.id), '[]'::jsonb)
  into v_out
  from (select distinct la.id, la.name from app.list_assignees() la where la.team_id = any (app.my_teams())) a;
  return v_out;
end
$$;
