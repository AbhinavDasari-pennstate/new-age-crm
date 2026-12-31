-- R2-M3 T4: two more Next best action rules, chase_fee (an admission fee of an open offer, unpaid, due by the end of tomorrow) and
-- remind_draft (an application left unfinished for remind_days), and My Day's group for them: 1 overdue, 2 due today, 3 drafts and fees,
-- 4 no contact. A version published before has four rules and three settings; it is read with the two new rules after it, and nothing
-- published is changed.

alter table app.nba_dismissals drop constraint nba_dismissals_rule_code_check;
alter table app.nba_dismissals add constraint nba_dismissals_rule_code_check
  check (rule_code in ('follow_up_overdue', 'follow_up_today', 'chase_fee', 'remind_draft', 'call_new', 'quiet'));

-- The latest definition (20261219500100) with six rules and four settings.
create or replace function app.nba_rule_sets_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next integer;
  r jsonb;
  v_seen text[] := '{}';
  k text;
  v_lo integer;
  v_hi integer;
begin
  select coalesce(max(s.version), 0) + 1 into v_next from app.nba_rule_sets s where s.tenant_id = new.tenant_id;
  if new.version <> v_next then
    raise exception 'the next rule set is version %', v_next using errcode = '23514';
  end if;
  if jsonb_array_length(new.rules) <> 6 then
    raise exception 'a rule set lists each of the six rules once' using errcode = '23514';
  end if;
  for r in select x from jsonb_array_elements(new.rules) as x
  loop
    if jsonb_typeof(r) <> 'object' or (select count(*) from jsonb_object_keys(r)) <> 2
       or jsonb_typeof(r -> 'code') is distinct from 'string' or jsonb_typeof(r -> 'enabled') is distinct from 'boolean' then
      raise exception 'a rule is a code and an enabled flag' using errcode = '23514';
    end if;
    if (r ->> 'code') <> all (array['follow_up_overdue', 'follow_up_today', 'chase_fee', 'remind_draft', 'call_new', 'quiet']) or (r ->> 'code') = any (v_seen) then
      raise exception 'an unknown or repeated rule' using errcode = '23514';
    end if;
    v_seen := v_seen || (r ->> 'code');
  end loop;
  if (select count(*) from jsonb_object_keys(new.params)) <> 4 then
    raise exception 'a rule set has four settings' using errcode = '23514';
  end if;
  foreach k in array array['call_after_hours', 'quiet_days', 'dismiss_days', 'remind_days']
  loop
    v_lo := 1;
    v_hi := case k when 'call_after_hours' then 72 else 30 end;
    if jsonb_typeof(new.params -> k) is distinct from 'number' then
      raise exception 'setting % is a number', k using errcode = '23514';
    end if;
    if (new.params ->> k)::numeric <> trunc((new.params ->> k)::numeric) or (new.params ->> k)::numeric < v_lo or (new.params ->> k)::numeric > v_hi then
      raise exception 'setting % is a whole number from % to %', k, v_lo, v_hi using errcode = '23514';
    end if;
  end loop;
  return new;
end
$$;

-- The newest published version, or version 0: the code default (the same as DEFAULT_RULESET in packages/core/src/nba). A version that
-- lacks a rule or a setting gets it here, after its own, on, with the default.
create or replace function app.nba_active()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with d as (
    select '[{"code":"follow_up_overdue","enabled":true},{"code":"follow_up_today","enabled":true},{"code":"chase_fee","enabled":true},{"code":"remind_draft","enabled":true},{"code":"call_new","enabled":true},{"code":"quiet","enabled":true}]'::jsonb as rules,
           '{"call_after_hours":2,"quiet_days":3,"dismiss_days":3,"remind_days":3}'::jsonb as params
  )
  select coalesce(
    (select jsonb_build_object(
        'version', s.version,
        'rules', s.rules || coalesce((select jsonb_agg(x.r order by x.n) from jsonb_array_elements(d.rules) with ordinality x(r, n)
                                      where not exists (select 1 from jsonb_array_elements(s.rules) y where y ->> 'code' = x.r ->> 'code')), '[]'::jsonb),
        'params', d.params || s.params)
       from app.nba_rule_sets s, d where s.tenant_id = app.tenant_id() order by s.version desc limit 1),
    (select jsonb_build_object('version', 0, 'rules', d.rules, 'params', d.params) from d)
  )
$$;

-- The dates My Day needs that its caller may not read for themselves (a counsellor is outside the offer policy): when an unfinished
-- application the person could go on with was last touched, and when an unpaid admission fee of an open offer is due. The dates alone,
-- for the leads the caller was already given. Reads past the policies: only app_owner runs it.
create function app.my_day_facts(p_leads uuid[], p_draft boolean, p_fee boolean)
returns table (lead_id uuid, draft_since timestamptz, fee_due_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with f as (
    -- A draft of the profile itself, its intake open today and the application agreement in force (as the reminder job asks).
    select a.lead_id, min(app.draft_left_at(a.id) - interval '48 hours') as draft_since, null::timestamptz as fee_due_at
    from app.applications a
    join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
    join app.intakes i on i.id = a.intake_id
    where p_draft and a.lead_id in (select unnest(p_leads)) and a.tenant_id = app.tenant_id() and a.status = 'draft' and a.deleted_at is null
      and l.restricted_at is null and l.frozen_at is null and l.erasure_state = 'none'
      and i.deleted_at is null and i.opens_on <= (now() at time zone 'Asia/Kolkata')::date
      and (i.closes_on is null or i.closes_on >= (now() at time zone 'Asia/Kolkata')::date)
      and app.consent_in_force(a.lead_id, 'application_processing') and app.consent_withdrawn_at(a.lead_id, 'application_processing') is null
    group by a.lead_id
    union all
    -- An open offer's admission fee not yet paid, also of a record merged into the profile.
    select coalesce(l.duplicate_of, l.id), null, min(o.expires_at)
    from app.leads l
    join app.applications a on a.lead_id = l.id and a.tenant_id = l.tenant_id
    join app.offers o on o.application_id = a.id
    where p_fee and l.id in (select unnest(p_leads) union all select d.id from app.leads d where d.duplicate_of = any (p_leads))
      and l.tenant_id = app.tenant_id() and l.restricted_at is null and l.frozen_at is null
      and a.deleted_at is null and a.status <> 'withdrawn' and o.deleted_at is null and o.status in ('issued', 'accepted') and o.fee_due_paise > 0
      and not exists (select 1 from app.payments m where m.application_id = a.id and m.purpose = 'admission_fee' and m.status in ('captured', 'captured_no_seat'))
    group by 1
  )
  select f.lead_id, min(f.draft_since), min(f.fee_due_at) from f group by f.lead_id
$$;
revoke all on function app.my_day_facts(uuid[], boolean, boolean) from public;
grant execute on function app.my_day_facts(uuid[], boolean, boolean) to app_owner;

-- The latest definition (20261219500200) with the two rules added.
create or replace function api.dismiss_suggestion(p_lead_id uuid, p_rule text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version integer := (app.nba_active() ->> 'version')::integer;
begin
  if p_rule is null or p_rule not in ('follow_up_overdue', 'follow_up_today', 'chase_fee', 'remind_draft', 'call_new', 'quiet') then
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

-- The latest definition (20261220300100) with the two dates, the kind of the follow-up and the new group.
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
  v_remind boolean := exists (select 1 from jsonb_array_elements(v_rules -> 'rules') r where r ->> 'code' = 'remind_draft' and (r ->> 'enabled')::boolean);
  v_chase boolean := exists (select 1 from jsonb_array_elements(v_rules -> 'rules') r where r ->> 'code' = 'chase_fee' and (r ->> 'enabled')::boolean);
  v_remind_days integer := (v_rules -> 'params' ->> 'remind_days')::integer;
  v_out jsonb;
begin
  -- Follow-ups and the timeline are read with a second factor (their policies); without it the queue would look empty and wrong.
  if not app.is_staff() or app.mfa_ok() is not true then
    return null;
  end if;
  with mine as (
    select app.survivor_of(t.lead_id) as lead_id, min(t.due_at) as next_due, (array_agg(t.id order by t.due_at, t.id))[1] as task_id,
           (array_agg(t.kind order by t.due_at, t.id))[1] as task_kind
    from app.tasks t
    where t.status = 'open' and t.assignee_id = (select app.uid())
    group by 1
  ),
  -- Keep the interaction probe indexable and compute last_contact once per candidate.
  base as materialized (
    select l.id, l.enquiry_ref, l.first_name, l.last_name, l.phone_masked, l.stage, l.created_at, l.verified_at, m.next_due, m.task_id, m.task_kind,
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
  -- R2-M3: the two dates, asked once for the caller's candidates only.
  facts as materialized (
    select * from app.my_day_facts(array(select b.id from base b), v_remind, v_chase)
  ),
  -- 3 is the drafts and fees of the two R2-M3 rules, 4 is the quiet ones.
  ranked as (
    select b.*, f.draft_since, f.fee_due_at,
           case when b.next_due < now() then 1
                when b.next_due < v_day_end then 2
                when f.fee_due_at < v_day_end + interval '1 day' or f.draft_since <= now() - make_interval(days => v_remind_days) then 3
                when coalesce(b.last_contact, b.created_at) <= now() - make_interval(days => v_quiet) then 4 end as g
    from base b
    left join facts f on f.lead_id = b.id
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
      'drafts', (select count(*) from queue where g = 3),
      'quiet', (select count(*) from queue where g = 4)),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'lead_id', p.id, 'enquiry_ref', p.enquiry_ref, 'first_name', p.first_name, 'last_name', p.last_name, 'phone_masked', p.phone_masked,
        'stage', p.stage,
        'programmes', (select string_agg(pr.name, ', ' order by pr.name) from app.programmes pr where pr.id = any (p.interested_programme_ids)),
        'g', p.g, 'next_due_at', p.next_due, 'task_id', p.task_id, 'task_kind', p.task_kind, 'draft_since', p.draft_since, 'fee_due_at', p.fee_due_at,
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
