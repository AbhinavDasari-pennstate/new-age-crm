-- R1 gate, plan/followups.md "From R1-M12 build" item 11: the withdrawal of "Contact me about my enquiry" is enforced on the staff screens.
--
-- A person can withdraw counselling_contact on their Privacy and consent page (R1-M12) and the ledger records it, but the staff Call and
-- Reveal actions (R1-M8, R1-M9) never read the ledger. The decision (Abhinav, R1 gate) is to refuse, not to warn and record: while the
-- LATEST counselling_contact row of the person is a withdrawal, the two database functions behind Call and Reveal refuse with the code
-- contact_withdrawn and write an access_denied row, never a read. A fresh consent given later is a newer row, so Call and Reveal come back
-- by themselves. No other purpose is read: a withdrawn marketing purpose does not stop a call, and a profile with nothing on the ledger
-- (an import, a walk-in) is not refused, because no row is not a withdrawal. "The person" is the whole family of the profile, as every question
-- about what a person agreed to reads it (app.privacy_family, 20261219700300; plan/followups.md R1-M6 item 1): a duplicate merged into a
-- survivor keeps its ledger rows under its own id, and the withdrawal the person writes on the page that lists the enquiry profile must stop
-- the calls to the survivor, whether it came before or after the merge.
--
--   app.consent_withdrawn_at   When the latest row of a purpose over the profile's family is a withdrawal, the time of it; else null. The same "latest row
--                              by seq decides" read as app.consent_in_force (20261219400300) and app.send_block_reason (20261219600200),
--                              asking the other half of the question: in force is false for a withdrawal, but also for no row and for a
--                              retired one, and neither of those is a withdrawal.
--   app.read_contact           (20261219200400) the everyday read behind Call: that text, plus the refusal after the scope check.
--   app.reveal                 (20261218200300) the reveal with a reason: that text, plus the refusal after the scope check.
--   api.get_lead               (20261219200300) that text, plus contact_withdrawn_at, so the record page shows a line in place of the buttons.
--   api.my_day                 (20261219600700) that text, plus contact_withdrawn_at on each row, so Call now gives way to the same line.
--
-- The refusal comes after the scope check, so a colleague who may not read the lead gets no_access, as before, and learns nothing about the
-- consent. It comes before the reason check and the daily limit: a refusal is not a reveal and does not use one of the person's thirty.
-- Owners and grants of the four replaced functions are kept (create or replace).

create function app.consent_withdrawn_at(p_lead uuid, p_purpose text)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select c.withdrawn_at
  from app.consents c where c.lead_id = any (app.privacy_family(p_lead)) and c.purpose = p_purpose order by c.seq desc limit 1
$$;

revoke all on function app.consent_withdrawn_at(uuid, text) from public;
grant execute on function app.consent_withdrawn_at(uuid, text) to app_owner;

-- ---- the reveal with a reason ------------------------------------------------------------------------------------------------------------

create or replace function app.reveal(p_field text, p_subject uuid, p_reason text)
returns table (granted boolean, code text, ciphertext bytea)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_col text := case p_field when 'phone' then 'phone_enc' when 'email' then 'email_enc' when 'alt_phone' then 'alt_phone_enc' end;
  v_uid uuid := app.uid();
  v_reason text := btrim(p_reason);
  v_limit integer := app.reveal_daily_limit();
  v_value bytea;
  v_used integer;
  v_row text := p_subject::text;
begin
  -- Cheap checks first, none of them touch a lead.
  if v_col is null then
    perform app.audit_denied('reveal', 'unknown_field');
    return query select false, 'unknown_field'::text, null::bytea;
    return;
  end if;
  if v_uid is null or not app.can_wide('pii.reveal_with_reason') then
    perform app.audit_denied('reveal', 'not_permitted', 'lead_contact', v_row, array[v_col]);
    return query select false, 'not_permitted'::text, null::bytea;
    return;
  end if;
  -- mfa_ok() is null for a staff member whose token has no aal claim: that is not a pass.
  if app.mfa_ok() is not true then
    perform app.audit_denied('reveal', 'mfa_required', 'lead_contact', v_row, array[v_col]);
    return query select false, 'mfa_required'::text, null::bytea;
    return;
  end if;
  -- The right to reveal is not the right to read every lead: the lead must be inside the caller's lead.read scope.
  -- A lead that does not exist gets the same answer as one out of scope.
  if not app.can('lead.read', app.lead_scope(p_subject)) then
    perform app.audit_denied('reveal', 'no_access', 'lead_contact', v_row, array[v_col]);
    return query select false, 'no_access'::text, null::bytea;
    return;
  end if;
  -- The person took back "Contact me about my enquiry": the staff screens do not hand out their number or address (R1 gate). Checked after
  -- the scope, so only someone who may read the lead is told, and before the reason and the limit, so a refusal costs neither.
  if app.consent_withdrawn_at(p_subject, 'counselling_contact') is not null then
    perform app.audit_denied('reveal', 'contact_withdrawn', 'lead_contact', v_row, array[v_col]);
    return query select false, 'contact_withdrawn'::text, null::bytea;
    return;
  end if;
  if v_reason is null or char_length(v_reason) < 8 or char_length(p_reason) > 500 then
    perform app.audit_denied('reveal', 'reason_required', 'lead_contact', v_row, array[v_col]);
    return query select false, 'reason_required'::text, null::bytea;
    return;
  end if;

  -- Nothing stored is nothing to reveal: not a refusal, not recorded, not counted against the limit.
  execute format('select %I from app.lead_contact where lead_id = $1 and tenant_id = $2', v_col)
    into v_value using p_subject, app.tenant_id();
  if v_value is null then
    return query select false, 'no_value'::text, null::bytea;
    return;
  end if;

  -- One person's reveals are counted one at a time: the lock is held to the end of the transaction, which also
  -- holds the audit row of this reveal, so two parallel requests cannot both take the 30th place.
  perform pg_advisory_xact_lock(hashtextextended('newage.reveal:' || v_uid::text, 0));
  select count(*) into v_used
  from app.audit_log a
  where a.actor_id = v_uid and a.action = 'reveal' and a.at > clock_timestamp() - interval '24 hours';
  if v_used >= v_limit then
    perform app.audit_denied('reveal', 'rate_limited', 'lead_contact', v_row, array[v_col], jsonb_build_object('limit', v_limit));
    -- One alert per person per window, not one per refused try.
    if not exists (
      select 1 from app.audit_log a
      where a.actor_id = v_uid and a.action = 'alert' and a.detail ->> 'kind' = 'reveal_limit'
        and a.at > clock_timestamp() - interval '24 hours'
    ) then
      perform app.audit_event('alert', null, null, '{}', null, jsonb_build_object('kind', 'reveal_limit', 'limit', v_limit));
    end if;
    return query select false, 'rate_limited'::text, null::bytea;
    return;
  end if;

  perform app.audit_event('reveal', 'lead_contact', v_row, array[v_col], v_reason, jsonb_build_object('field', p_field));
  return query select true, 'ok'::text, v_value;
end
$$;

-- ---- the everyday read ---------------------------------------------------------------------------------------------------------------------

create or replace function app.read_contact(p_field text, p_lead uuid)
returns table (granted boolean, code text, ciphertext bytea)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_col text := case p_field when 'phone' then 'phone_enc' when 'email' then 'email_enc' when 'alt_phone' then 'alt_phone_enc' end;
  v_scope jsonb;
  v_value bytea;
begin
  if v_col is null then
    perform app.audit_denied('contact_read', 'unknown_field');
    return query select false, 'unknown_field'::text, null::bytea;
    return;
  end if;
  if app.uid() is null or not app.is_staff() then
    perform app.audit_denied('contact_read', 'not_permitted', 'lead_contact', p_lead::text, array[v_col]);
    return query select false, 'not_permitted'::text, null::bytea;
    return;
  end if;
  if app.mfa_ok() is not true then
    perform app.audit_denied('contact_read', 'mfa_required', 'lead_contact', p_lead::text, array[v_col]);
    return query select false, 'mfa_required'::text, null::bytea;
    return;
  end if;
  -- A lead that was merged into another is read as its survivor is: the person is the survivor's owner's now, and the former owner,
  -- who no longer has them, may not read the contact by the old lead's address. For any other lead this is the lead's own scope.
  v_scope := app.history_scope(p_lead);
  -- Out of scope and nonexistent get the same answer. The grant may be limited (a tele-caller's is, to the phone number).
  if not app.can('pii.contact.full', v_scope, true) then
    perform app.audit_denied('contact_read', 'no_access', 'lead_contact', p_lead::text, array[v_col]);
    return query select false, 'no_access'::text, null::bytea;
    return;
  end if;
  if p_field <> 'phone' and not app.can('pii.contact.full', v_scope) then
    perform app.audit_denied('contact_read', 'not_permitted', 'lead_contact', p_lead::text, array[v_col]);
    return query select false, 'not_permitted'::text, null::bytea;
    return;
  end if;
  -- The person took back "Contact me about my enquiry": the staff screens do not hand out their number or address (R1 gate). Checked after
  -- the scope, so only someone who may read the lead is told.
  if app.consent_withdrawn_at(p_lead, 'counselling_contact') is not null then
    perform app.audit_denied('contact_read', 'contact_withdrawn', 'lead_contact', p_lead::text, array[v_col]);
    return query select false, 'contact_withdrawn'::text, null::bytea;
    return;
  end if;
  execute format('select %I from app.lead_contact where lead_id = $1 and tenant_id = $2', v_col) into v_value using p_lead, app.tenant_id();
  if v_value is null then
    return query select false, 'no_value'::text, null::bytea;
    return;
  end if;
  perform app.audit_event('privileged_read', 'lead_contact', p_lead::text, array[v_col], null, jsonb_build_object('kind', 'contact_read', 'field', p_field));
  return query select true, 'ok'::text, v_value;
end
$$;

-- ---- the two screens' field --------------------------------------------------------------------------------------------------------------

-- One lead for the record page. Null when the caller may not read it (or it does not exist): the same answer for both.
create or replace function api.get_lead(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l app.leads;
  v_scope jsonb;
begin
  if not app.is_staff() then
    return null;
  end if;
  select * into l from app.leads x where x.id = p_id and x.deleted_at is null;
  if not found then
    return null;
  end if;
  v_scope := app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids);
  return jsonb_build_object(
    'id', l.id, 'enquiry_ref', l.enquiry_ref, 'first_name', l.first_name, 'last_name', l.last_name,
    'phone_masked', l.phone_masked, 'email_masked', l.email_masked, 'state', l.state, 'city', l.city,
    'source', l.source, 'campaign', l.campaign, 'stage', l.stage, 'sub_reason', l.sub_reason,
    'owner_id', l.owner_id, 'owner_name', app.staff_display_name(l.owner_id), 'team_id', l.team_id,
    'team_name', (select tm.name from app.teams tm where tm.id = l.team_id),
    'programmes', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name) from app.programmes p where p.id = any (l.interested_programme_ids)), '[]'::jsonb),
    'verified', l.verified_at is not null, 'adult', app.is_adult(l.dob_declared, l.dob_verified),
    'created_at', l.created_at, 'last_activity_at', l.last_activity_at,
    'duplicate_of', l.duplicate_of, 'merged_at', l.merged_at,
    -- What this caller may do with the lead. The database enforces each one again when it is attempted.
    'can_edit', app.can('lead.edit', v_scope) and app.mfa_ok() is true,
    'can_assign', app.can('lead.assign', v_scope) and app.mfa_ok() is true,
    'can_merge', app.can('lead.merge', v_scope) and app.mfa_ok() is true,
    'can_see_contact', app.can('pii.contact.full', app.history_scope(l.id), true) and app.mfa_ok() is true,
    'can_reveal', app.can_wide('pii.reveal_with_reason') and app.mfa_ok() is true,
    -- When the person took back "Contact me about my enquiry", or null (R1 gate): the page shows a line in place of Call and Reveal.
    'contact_withdrawn_at', app.consent_withdrawn_at(l.id, 'counselling_contact')
  );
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
        -- When the person took back "Contact me about my enquiry", or null (R1 gate): the row shows a line in place of Call now.
        'contact_withdrawn_at', app.consent_withdrawn_at(p.id, 'counselling_contact'),
        'dismissed', (select coalesce(jsonb_agg(jsonb_build_object('rule', d.rule_code, 'at', d.created_at)), '[]'::jsonb)
                      from app.nba_dismissals d where d.lead_id = p.id and d.staff_id = app.uid() and d.created_at > now() - interval '31 days')
      ) order by p.g, p.next_due nulls last, p.created_at, p.id)
      from page p), '[]'::jsonb)
  ) into v_out;
  return v_out;
end
$$;
