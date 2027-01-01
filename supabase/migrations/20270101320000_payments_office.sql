-- R2-M6 T2: the office and the staff's view (blueprint 7.19, 7.34). Money taken at the office is recorded by one accounts officer and checked by
-- another one or the director; only the check takes it in, through the same code as the gateway's news (app.capture_payment). The application
-- is locked first, as everywhere money moves.

-- A payment of a fee schedule is a fee of an intake. Setting it is setup.manage with the second factor.

create function app.fee_setup_refusal()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when not app.is_staff() or not app.staff_holds(app.uid(), 'setup.manage') then 'no_access' when not app.mfa_ok() then 'mfa_required' end
$$;

create function app.fee_settings_impl()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.fee_setup_refusal();
begin
  if v_code is not null then
    perform app.audit_denied('fee_setup', v_code, 'intakes');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  return jsonb_build_object('granted', true, 'code', 'ok', 'online', app.payments_on(), 'gst_percent', (select s.fee_gst_percent from app.settings s), 'intakes', coalesce((
    select jsonb_agg(jsonb_build_object('intake_id', i.id, 'academic_year', i.academic_year, 'opens_on', i.opens_on, 'closes_on', i.closes_on,
        'application_fee_paise', f.application_fee, 'admission_fee_paise', f.admission_fee,
        'waiting', (select count(*) from app.applications a where a.intake_id = i.id and a.tenant_id = i.tenant_id and a.status = 'submitted' and a.deleted_at is null)) order by i.academic_year desc, i.opens_on, i.id)
    from app.intakes i
    cross join lateral (
      select coalesce(sum(x.amount_paise) filter (where x.kind = 'application_fee'), 0) as application_fee,
             coalesce(sum(x.amount_paise) filter (where x.kind = 'admission_fee'), 0) as admission_fee
      from app.fee_schedules s join app.fee_items x on x.fee_schedule_id = s.id and x.deleted_at is null
      where s.id = i.fee_schedule_id and s.deleted_at is null
    ) f
    where i.tenant_id = app.tenant_id() and i.deleted_at is null), '[]'::jsonb));
end
$$;

-- Amounts in paise, 0 to ten lakh rupees; null or 0 is no fee. A schedule two intakes share is copied before it is changed. With no
-- application fee left, applications waiting for it move on (as 20261224210200 did), locked in id order.
create function app.save_intake_fees_impl(p_intake_id uuid, p_application_paise bigint, p_admission_paise bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.fee_setup_refusal();
  v_tenant uuid := app.tenant_id();
  v_app bigint := coalesce(p_application_paise, 0);
  v_adm bigint := coalesce(p_admission_paise, 0);
  i app.intakes;
  v_schedule uuid;
  v_new uuid;
  v_moved integer := 0;
  r record;
begin
  if v_code is not null then
    perform app.audit_denied('fee_setup', v_code, 'intakes', p_intake_id::text);
    return jsonb_build_object('status', v_code);
  end if;
  if v_app not between 0 and 100000000 or v_adm not between 0 and 100000000 then
    return jsonb_build_object('status', 'bad_input');
  end if;
  select * into i from app.intakes x where x.id = p_intake_id and x.tenant_id = v_tenant and x.deleted_at is null for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  select s.id into v_schedule from app.fee_schedules s where s.id = i.fee_schedule_id and s.deleted_at is null for update;
  if v_schedule is null or exists (select 1 from app.intakes x where x.fee_schedule_id = v_schedule and x.id <> i.id and x.deleted_at is null) then
    insert into app.fee_schedules (tenant_id, name, created_by) values (v_tenant, 'Fees ' || i.academic_year, app.uid()) returning id into v_new;
    insert into app.fee_items (tenant_id, fee_schedule_id, kind, amount_paise, created_by)
    select v_tenant, v_new, f.kind, f.amount_paise, app.uid() from app.fee_items f where f.fee_schedule_id = v_schedule and f.deleted_at is null;
    update app.intakes set fee_schedule_id = v_new, updated_at = now() where id = i.id;
    v_schedule := v_new;
  end if;

  for r in select * from (values ('application_fee', v_app), ('admission_fee', v_adm)) v(kind, paise)
  loop
    if (select coalesce(sum(f.amount_paise), 0) from app.fee_items f where f.fee_schedule_id = v_schedule and f.kind = r.kind and f.deleted_at is null) <> r.paise then
      update app.fee_items set deleted_at = now(), updated_at = now() where fee_schedule_id = v_schedule and kind = r.kind and deleted_at is null;
      if r.paise > 0 then
        insert into app.fee_items (tenant_id, fee_schedule_id, kind, amount_paise, created_by) values (v_tenant, v_schedule, r.kind, r.paise, app.uid());
      end if;
    end if;
  end loop;

  if v_app = 0 then
    -- ponytail: a submit that reads the old fee while this runs can still end up waiting for nothing; saving the fee again moves it.
    with locked as (
      select a.id from app.applications a
      where a.intake_id = i.id and a.tenant_id = v_tenant and a.status = 'submitted' and a.deleted_at is null
      order by a.id for update
    ), moved as (
      update app.applications a set status = 'under_scrutiny', updated_at = now() from locked where a.id = locked.id returning a.id, a.tenant_id
    )
    insert into app.application_status_history (tenant_id, application_id, from_status, to_status, actor_id, reason, created_by)
    select tenant_id, id, 'submitted', 'under_scrutiny', app.uid(), 'no_application_fee', app.uid() from moved;
    get diagnostics v_moved = row_count;
  end if;
  return jsonb_build_object('status', 'saved', 'moved', v_moved);
end
$$;

-- The latest definition (20261224200000) with the accounts officer, who can be invited from now on: their pages need no queue, and a lead stage
-- in one would let them read enquiries. They get none, whatever the caller sends.
create or replace function app.staff_queue(p_role_code text, p_programme_ids uuid[], p_queue_stages text[])
returns text[]
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_role_code = 'ACC' then
    return '{}'::text[];
  end if;
  if p_role_code not in ('SCR', 'MOF') then
    return coalesce(p_queue_stages, '{}');
  end if;
  if coalesce(cardinality(p_programme_ids), 0) = 0
     or exists (
       select 1 from unnest(p_programme_ids) x(id)
       where not exists (select 1 from app.programmes p where p.id = x.id and p.tenant_id = app.tenant_id() and p.deleted_at is null)) then
    raise exception 'programmes required' using errcode = '22023';
  end if;
  return case when p_role_code = 'SCR' then array['fee_paid', 'under_scrutiny'] else '{}'::text[] end;
end
$$;

-- ---- money taken at the office -------------------------------------------------------------------------------------------------

-- A profile an office payment may be taken for: live, as everywhere (not deleted, merged, restricted, frozen or erased).
create function app.payer_profile_live(p_lead_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.leads l where l.id = p_lead_id and l.tenant_id = app.tenant_id()
    and l.deleted_at is null and l.duplicate_of is null and l.restricted_at is null and l.frozen_at is null and l.erasure_state = 'none')
$$;

-- Money the office took that still waits for its second check. The college holds it, so it is counted and decided whatever happened to the
-- profile since; to who reads every row it then names nobody. A waiver holds no money and goes with the person.
create function app.office_money_waits(m app.payments)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(m.channel = 'office' and m.status = 'created' and m.method <> 'waiver', false)
$$;

create function app.office_refusal(p_perm text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when not app.is_staff() or not app.staff_holds(app.uid(), p_perm) then 'no_access' when not app.mfa_ok() then 'mfa_required' end
$$;

create function app.find_payer_impl(p_application_number text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.office_refusal('payment.record');
  a app.applications;
  l app.leads;
begin
  if v_code is null then
    select x.* into a from app.applications x
    where x.tenant_id = app.tenant_id() and x.deleted_at is null and x.application_number = upper(btrim(p_application_number)) and app.payer_profile_live(x.lead_id);
    if not found then
      v_code := 'not_found';
    end if;
  end if;
  if v_code is not null then
    perform app.audit_denied('office_payment', v_code, 'applications');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  select * into l from app.leads x where x.id = a.lead_id;
  return jsonb_build_object('granted', true, 'code', 'ok', 'application_id', a.id, 'application_number', a.application_number,
    'name', concat_ws(' ', l.first_name, l.last_name),
    'due', coalesce((
      select jsonb_agg(jsonb_build_object('purpose', x.purpose, 'amount_paise', d.amount_paise, 'due_at', d.due_at, 'code', d.code,
          'waiting', app.payment_waiting(a.id, x.purpose)) order by x.purpose)
      from (values ('application_fee'), ('admission_fee')) x(purpose)
      cross join lateral app.fee_due(a.id, x.purpose) d
      where d.code <> 'not_due' or app.payment_waiting(a.id, x.purpose) is not null), '[]'::jsonb));
end
$$;

-- What the office wrote down. The amount is what is due (nothing for a waiver): part payments are not taken. An admission fee may be recorded
-- for an offer issued or accepted. The Aadhaar detector reads the note and the bank only: a bank's reference is often 12 digits.
create function app.record_office_payment_impl(
  p_application_id uuid, p_purpose text, p_method text, p_reference text, p_bank text, p_received_on date, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.office_refusal('payment.record');
  a app.applications;
  d record;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_waiver boolean := p_method = 'waiver';
  v_ref text := upper(regexp_replace(coalesce(p_reference, ''), '\s', '', 'g'));
  v_bank text := nullif(btrim(coalesce(p_bank, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_id uuid;
  v_constraint text;
begin
  if v_code is null then
    select * into a from app.applications x where x.id = p_application_id and x.tenant_id = app.tenant_id() and x.deleted_at is null for update;
    if not found or not app.payer_profile_live(a.lead_id) then
      v_code := 'no_access';
    end if;
  end if;
  if v_code is null and coalesce(p_method, '') not in ('dd', 'bank_transfer', 'waiver') then
    v_code := 'bad_input';
  end if;
  if v_code is null then
    select * into d from app.fee_due(a.id, p_purpose);
    v_code := case when d.code in ('due', 'answer_first') then null else d.code end;
  end if;
  if v_code is null then
    if p_received_on is null or p_received_on > v_today or p_received_on < v_today - interval '1 year' or length(coalesce(v_note, '')) > 300
       or (v_waiver and v_note is null) then
      v_code := 'bad_input';
    elsif not v_waiver and (v_ref !~ '^[A-Z0-9/-]+$' or length(v_ref) < 6 or length(v_ref) > (case when p_method = 'dd' then 20 else 40 end)
        or (p_method = 'dd' and v_bank is null) or length(coalesce(v_bank, '')) > 100) then
      v_code := 'bad_input';
    elsif coalesce(app.contains_aadhaar(v_note), false) or (not v_waiver and coalesce(app.contains_aadhaar(v_bank), false)) then
      v_code := 'aadhaar';
    elsif exists (select 1 from app.payments m where m.application_id = a.id and m.purpose = p_purpose and m.channel = 'office' and m.status = 'created') then
      v_code := 'already_waiting';
    end if;
  end if;
  if v_code is null then
    begin
      insert into app.payments (tenant_id, application_id, payer, purpose, channel, method, amount_paise, reference, bank, received_on, note,
        recorded_by, recorded_at, created_by)
      select a.tenant_id, a.id, case when app.is_adult(l.dob_declared, l.dob_verified) then 'applicant' else 'guardian' end, p_purpose, 'office', p_method,
        case when v_waiver then 0 else d.amount_paise end, case when not v_waiver then v_ref end, case when not v_waiver then v_bank end, p_received_on, v_note,
        app.uid(), now(), app.uid()
      from app.leads l where l.id = a.lead_id
      returning id into v_id;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      v_code := case when v_constraint in ('payments_transfer_reference', 'payments_dd_reference') then 'reference_used' else 'already_waiting' end;
    end;
  end if;
  if v_code is not null then
    perform app.audit_denied('office_payment', v_code, 'applications', p_application_id::text);
    return jsonb_build_object('status', v_code, 'payment_id', null);
  end if;
  return jsonb_build_object('status', 'recorded', 'payment_id', v_id);
end
$$;

-- The second person. Never the one who recorded it, also when they hold both permissions. Approved: taken, through app.capture_payment.
-- A fee paid meanwhile leaves the office payment waiting: a person decides, and refusing it is the way out.
create function app.check_office_payment_impl(p_payment_id uuid, p_ok boolean, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.office_refusal('payment.check');
  v_application uuid;
  v_lead uuid;
  p app.payments;
  d record;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_code is null then
    select m.application_id into v_application from app.payments m where m.id = p_payment_id and m.tenant_id = app.tenant_id();
    select a.lead_id into v_lead from app.applications a where a.id = v_application and a.deleted_at is null for update;
    if v_lead is not null then
      select * into p from app.payments m where m.id = p_payment_id for update;
    end if;
    -- A closed profile decides nothing, except over money already with the college.
    if v_lead is null or not (app.payer_profile_live(v_lead) or app.office_money_waits(p)) then
      v_code := 'no_access';
    end if;
  end if;
  if v_code is null then
    v_code := case
      when p.channel <> 'office' or p.status <> 'created' then 'not_waiting'
      when p.recorded_by = app.uid() then 'own'
      when p_ok is null or length(coalesce(v_note, '')) > 300 or (not p_ok and coalesce(length(v_note), 0) < 3) then 'bad_input'
      when coalesce(app.contains_aadhaar(v_note), false) then 'aadhaar' end;
  end if;
  if v_code is null and p_ok then
    select * into d from app.fee_due(p.application_id, p.purpose);
    v_code := case
      when exists (select 1 from app.payments m where m.application_id = p.application_id and m.purpose = p.purpose and m.status in ('captured', 'captured_no_seat')) then 'already_paid'
      when d.code not in ('due', 'answer_first') or (p.method <> 'waiver' and d.amount_paise <> p.amount_paise) then 'changed' end;
  end if;
  if v_code is not null then
    perform app.audit_denied('office_payment', v_code, 'payments', p_payment_id::text);
    return jsonb_build_object('status', v_code);
  end if;
  update app.payments set checked_by = app.uid(), checked_at = now(), check_note = v_note,
    status = case when p_ok then status else 'failed' end, updated_at = now()
  where id = p.id;
  if p_ok then
    perform app.capture_payment(p.id, p.method, now(), now());
    return jsonb_build_object('status', 'approved');
  end if;
  return jsonb_build_object('status', 'refused');
end
$$;

-- ---- the api ------------------------------------------------------------------------------------------------------------------

create function api.fee_settings()
returns jsonb language sql security definer set search_path = '' as $$ select app.fee_settings_impl() $$;
create function api.save_intake_fees(p_intake_id uuid, p_application_paise bigint, p_admission_paise bigint)
returns jsonb language sql security definer set search_path = '' as $$ select app.save_intake_fees_impl(p_intake_id, p_application_paise, p_admission_paise) $$;
create function api.find_payer(p_application_number text)
returns jsonb language sql security definer set search_path = '' as $$ select app.find_payer_impl(p_application_number) $$;
create function api.record_office_payment(p_application_id uuid, p_purpose text, p_method text, p_reference text default null, p_bank text default null,
  p_received_on date default null, p_note text default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.record_office_payment_impl(p_application_id, p_purpose, p_method, p_reference, p_bank, p_received_on, p_note) $$;
create function api.check_office_payment(p_payment_id uuid, p_ok boolean, p_note text default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.check_office_payment_impl(p_payment_id, p_ok, p_note) $$;

do
$$
declare
  f text;
begin
  foreach f in array array[
    'api.fee_settings()', 'api.save_intake_fees(uuid, bigint, bigint)', 'api.find_payer(text)',
    'api.record_office_payment(uuid, text, text, text, text, date, text)', 'api.check_office_payment(uuid, boolean, text)'
  ]
  loop
    execute format('alter function %s owner to app_owner', f);
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;

revoke all on function
  app.fee_setup_refusal(), app.fee_settings_impl(), app.save_intake_fees_impl(uuid, bigint, bigint), app.payer_profile_live(uuid), app.office_money_waits(app.payments), app.office_refusal(text),
  app.find_payer_impl(text), app.record_office_payment_impl(uuid, text, text, text, text, date, text), app.check_office_payment_impl(uuid, boolean, text)
from public;
grant execute on function
  app.fee_setup_refusal(), app.fee_settings_impl(), app.save_intake_fees_impl(uuid, bigint, bigint), app.payer_profile_live(uuid), app.office_money_waits(app.payments), app.office_refusal(text),
  app.find_payer_impl(text), app.record_office_payment_impl(uuid, text, text, text, text, date, text), app.check_office_payment_impl(uuid, boolean, text)
to app_owner;

-- ---- what staff read ------------------------------------------------------------------------------------------------------------
-- Rows follow payment.view, worked out once for the caller (app.applications_scope_impl), not row by row. A fee not charged, or a smaller
-- one, can give away a category, so a reader without every row or a programme grant (a team leader, a counsellor) reads of each payment only
-- its ids, application number, name, fee, state and dates. No answer holds a category, a quota or an offer's category seat.

-- The words staff read for a payment.
create function app.payment_state(p_status text, p_channel text, p_method text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_status = 'captured' and p_method = 'waiver' then 'waived'
    when p_status = 'captured' then 'paid'
    when p_status = 'created' and p_channel = 'office' then 'to_check'
    when p_status = 'created' then 'started'
    when p_status = 'authorized' then 'confirming'
    when p_status in ('duplicate', 'captured_no_seat') then 'returning'
    when p_status = 'refunded' then 'returned'
    when p_channel = 'office' then 'refused'
    else 'failed' end
$$;

-- What the caller may see of payments: every row, the programmes of a programme grant, and whether they get a list at all (leadership,
-- whose grant is of the figures only, does not).
create function app.payment_reader()
returns table (every_row boolean, programmes uuid[], has_rows boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select (g.x).every_row, g.p,
    (g.x).every_row or (g.x).owner_id is not null or cardinality((g.x).team_ids) > 0 or cardinality(g.p) > 0 or cardinality((g.x).queues) > 0
  from (select app.lead_grants_for('payment.view') as x, app.grant_programmes('payment.view') as p) g
$$;

-- One payment as staff read it; cut unless p_full. The list and the payment page build it here, so the cut is one thing.
create function app.payment_item(m app.payments, p_application_number text, p_name text, p_full boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', m.id, 'application_id', m.application_id, 'application_number', p_application_number, 'name', p_name, 'purpose', m.purpose,
      'state', case when not p_full and m.method = 'waiver' and m.status = 'captured' then 'paid' else app.payment_state(m.status, m.channel, m.method) end,
      'paid_at', m.captured_at, 'made_at', m.created_at)
    || case when p_full then jsonb_build_object('amount_paise', m.amount_paise, 'method', m.method, 'channel', m.channel,
      'receipt_number', m.receipt_number, 'settled_at', m.settled_at) else '{}'::jsonb end
$$;

create function app.list_payments_impl(p_filters jsonb, p_limit int, p_offset int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_filters jsonb := coalesce(p_filters, '{}'::jsonb);
  r record;
  v_code text;
  v_state text := nullif(v_filters ->> 'state', '');
  v_purpose text := nullif(v_filters ->> 'purpose', '');
  v_channel text := nullif(v_filters ->> 'channel', '');
  v_q text := upper(nullif(left(btrim(v_filters ->> 'q'), 80), ''));
  v_from date;
  v_to date;
  v_out jsonb;
begin
  select * into r from app.payment_reader();
  if not app.is_staff() or not r.has_rows then
    v_code := 'no_access';
  elsif not app.mfa_ok() then
    v_code := 'mfa_required';
  else
    -- A date is written as a date: 'yesterday' or 'infinity' is not a filter.
    begin
      if coalesce(nullif(v_filters ->> 'from', ''), '2000-01-01') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(nullif(v_filters ->> 'to', ''), '2000-01-01') !~ '^\d{4}-\d{2}-\d{2}$' then
        v_code := 'bad_filter';
      else
        v_from := nullif(v_filters ->> 'from', '')::date;
        v_to := nullif(v_filters ->> 'to', '')::date;
      end if;
    exception when others then
      v_code := 'bad_filter';
    end;
    if coalesce(v_state, 'paid') not in ('paid', 'waived', 'to_check', 'confirming', 'returning', 'returned', 'failed', 'refused', 'started')
       or coalesce(v_purpose, 'application_fee') not in ('application_fee', 'admission_fee') or coalesce(v_channel, 'online') not in ('online', 'office')
       -- A reader who sees no row in full may not narrow by what they do not read, so nothing is found out by filtering.
       or (not r.every_row and cardinality(r.programmes) = 0 and (v_channel is not null or v_state = 'waived' or v_q like 'NA-R%')) then
      v_code := 'bad_filter';
    end if;
  end if;
  if v_code is not null then
    perform app.audit_denied('payment_list', v_code, 'payments');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;

  with scope as materialized (
    select x as id from app.applications_scope_impl('payment.view') x
  ), found as materialized (
    select m.id, coalesce(m.captured_at, m.created_at) as at, x.full, sc.id is not null as named
    from app.payments m
    join app.applications a on a.id = m.application_id
    left join scope sc on sc.id = a.id
    cross join lateral (select r.every_row or a.programme_ids && r.programmes as full) x
    cross join lateral (select app.payment_state(m.status, m.channel, m.method) as state) s
    where m.tenant_id = app.tenant_id()
      and (sc.id is not null or (r.every_row and a.deleted_at is null and app.office_money_waits(m)))
      and case when v_state is null then s.state <> 'started'
               when x.full then s.state = v_state
               else (case when s.state = 'waived' then 'paid' else s.state end) = v_state end
      and (v_purpose is null or m.purpose = v_purpose)
      and (v_channel is null or (x.full and m.channel = v_channel))
      and (v_from is null or (coalesce(m.captured_at, m.created_at) at time zone 'Asia/Kolkata')::date >= v_from)
      and (v_to is null or (coalesce(m.captured_at, m.created_at) at time zone 'Asia/Kolkata')::date <= v_to)
      and (v_q is null or (sc.id is not null and a.application_number = v_q) or (x.full and m.receipt_number = v_q))
  ), page as (
    select * from found order by at desc, id
    limit least(greatest(coalesce(p_limit, 50), 0), 200) offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object('total', (select count(*) from found),
    'rows', coalesce(jsonb_agg(app.payment_item(m, case when q.named then a.application_number end, case when q.named then concat_ws(' ', l.first_name, l.last_name) else '' end, q.full)
      || case when q.named then '{}'::jsonb else '{"application_id": null}'::jsonb end order by q.at desc, q.id), '[]'::jsonb))
  into v_out
  from page q
  join app.payments m on m.id = q.id
  join app.applications a on a.id = m.application_id
  join app.leads l on l.id = a.lead_id;
  return jsonb_build_object('granted', true, 'code', 'ok') || v_out;
end
$$;

create function app.get_payment_impl(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_code text;
  p app.payments;
  a app.applications;
  v_name text;
  v_named boolean;
  v_full boolean;
  v_record boolean;
  v_check boolean;
  v_due text;
  v_out jsonb;
begin
  select * into r from app.payment_reader();
  if not app.is_staff() or not r.has_rows then
    v_code := 'no_access';
  elsif not app.mfa_ok() then
    v_code := 'mfa_required';
  else
    select * into p from app.payments x where x.id = p_id and x.tenant_id = app.tenant_id();
    v_named := coalesce(p.application_id in (select app.applications_scope_impl('payment.view')), false);
    if not (v_named or (r.every_row and app.office_money_waits(p)
        and exists (select 1 from app.applications x where x.id = p.application_id and x.deleted_at is null))) then
      v_code := 'no_access';
    end if;
  end if;
  if v_code is not null then
    perform app.audit_denied('payment', v_code, 'payments', p_id::text);
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  select * into a from app.applications x where x.id = p.application_id;
  select case when v_named then concat_ws(' ', l.first_name, l.last_name) else '' end into v_name from app.leads l where l.id = a.lead_id;
  v_full := r.every_row or a.programme_ids && r.programmes;
  v_record := app.staff_holds(app.uid(), 'payment.record');
  v_check := app.staff_holds(app.uid(), 'payment.check');
  select d.code into v_due from app.fee_due(a.id, p.purpose) d;
  v_out := jsonb_build_object('granted', true, 'code', 'ok',
    'payment', app.payment_item(p, case when v_named then a.application_number end, v_name, v_full)
      || case when v_named then '{}'::jsonb else '{"application_id": null}'::jsonb end,
    'others', coalesce((
      select jsonb_agg(app.payment_item(m, a.application_number, v_name, v_full) order by m.created_at desc, m.id)
      from app.payments m
      where v_named and m.application_id = a.id and m.purpose = p.purpose and m.id <> p.id and app.payment_state(m.status, m.channel, m.method) <> 'started'), '[]'::jsonb),
    'can_check', v_check and p.channel = 'office' and p.status = 'created' and p.recorded_by <> app.uid(),
    'can_record', v_named and v_record and v_due in ('due', 'answer_first')
      and not exists (select 1 from app.payments m where m.application_id = a.id and m.purpose = p.purpose and m.channel = 'office' and m.status = 'created'));
  if v_full then
    v_out := v_out || jsonb_build_object('refund', (
      select jsonb_build_object('status', f.status, 'amount_paise', f.amount_paise, 'requested_at', f.created_at, 'processed_at', f.processed_at)
      from app.refunds f where f.payment_id = p.id order by f.created_at desc, f.id limit 1));
    if v_record or v_check then
      v_out := v_out || jsonb_build_object(
        'office', case when p.channel = 'office' then jsonb_build_object('reference', p.reference, 'bank', p.bank, 'received_on', p.received_on, 'note', p.note,
          'recorded_by', app.staff_display_name(p.recorded_by), 'recorded_at', p.recorded_at,
          'checked_by', app.staff_display_name(p.checked_by), 'checked_at', p.checked_at, 'check_note', p.check_note) end,
        'gateway', jsonb_build_object('order_id', p.razorpay_order_id, 'payment_id', p.razorpay_payment_id));
    end if;
  end if;
  -- Free text can name the person.
  if not v_named then
    v_out := v_out #- '{office,note}';
  end if;
  return v_out;
end
$$;

-- The receipt, for whoever may pay and for staff who read the payment in full. A waiver, a duplicate and an unpaid one have none.
create function app.payment_receipt_impl(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_code text;
  p app.payments;
  a app.applications;
  v_name text;
  v_tax bigint;
begin
  select * into p from app.payments x where x.id = p_id and x.tenant_id = app.tenant_id();
  select * into a from app.applications x where x.id = p.application_id;
  if a.id is null or app.may_pay(a.lead_id) is null then
    select * into r from app.payment_reader();
    if a.id is null or not app.is_staff() or not (r.every_row or a.programme_ids && r.programmes)
       or a.id not in (select app.applications_scope_impl('payment.view')) then
      v_code := 'no_access';
    elsif not app.mfa_ok() then
      v_code := 'mfa_required';
    end if;
  end if;
  if v_code is null and p.receipt_number is null then
    v_code := 'no_receipt';
  end if;
  if v_code is not null then
    perform app.audit_denied('receipt', v_code, 'payments', p_id::text);
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  select concat_ws(' ', l.first_name, l.last_name) into v_name from app.leads l where l.id = a.lead_id;
  -- The amount includes the tax; round() takes a half up.
  v_tax := round(p.amount_paise * p.gst_percent / (100 + p.gst_percent));
  return jsonb_build_object('granted', true, 'code', 'ok', 'receipt_number', p.receipt_number, 'paid_on', (p.captured_at at time zone 'Asia/Kolkata')::date,
    'name', v_name, 'application_number', a.application_number, 'purpose', p.purpose, 'method', p.method, 'amount_paise', p.amount_paise,
    -- Who paid is known for an online payment only: the office writes down for whom.
    'payer', case when p.channel = 'online' then p.payer end,
    'returned_on', (select (max(f.processed_at) at time zone 'Asia/Kolkata')::date from app.refunds f where f.payment_id = p.id and f.status = 'processed'),
    'tax', case when p.gst_percent is not null then jsonb_build_object('percent', p.gst_percent, 'gstin', p.gstin, 'tax_paise', v_tax, 'rest_paise', p.amount_paise - v_tax) end);
end
$$;

-- Whoever reads the figures: payment.view over every row, or as aggregates (leadership).
create function app.payment_sees_figures()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from app.staff_users su
    join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
    join app.role_permissions rp on rp.role_id = m.role_id
    join app.permissions p on p.id = rp.permission_id
    where su.id = app.uid() and su.status = 'active' and su.deleted_at is null and su.tenant_id = app.tenant_id()
      and p.code = 'payment.view' and rp.scope in ('A', 'Y', 'Agg') and not rp.limited
      and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
  )
$$;

-- What was collected in a range of India days (the day paid), by fee and by channel, and what is going back. A waiver, a duplicate and a
-- returned payment are not collected. Money stays in the figures when a profile is restricted, frozen or removed: a sum names nobody. Null for
-- whoever may not read the figures.
create function app.payment_summary_impl(p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if not app.is_staff() or not app.payment_sees_figures() or not app.mfa_ok() then
    perform app.audit_denied('payment_summary', 'no_access', 'payments');
    return null;
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 365 then
    return jsonb_build_object('code', 'bad_input');
  end if;
  with m as (
    select x.purpose, x.channel, x.amount_paise, x.status, x.method from app.payments x
    where x.tenant_id = app.tenant_id() and x.captured_at >= (p_from::timestamp at time zone 'Asia/Kolkata') and x.captured_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
  ), c as (
    select * from m where status in ('captured', 'captured_no_seat') and method is distinct from 'waiver'
  )
  select jsonb_build_object(
    'collected_paise', (select coalesce(sum(amount_paise), 0) from c), 'count', (select count(*) from c),
    'by_purpose', (select jsonb_object_agg(k.k, jsonb_build_object('paise', coalesce(t.paise, 0), 'count', coalesce(t.n, 0)))
      from (values ('application_fee'), ('admission_fee')) k(k)
      left join (select purpose, sum(amount_paise) as paise, count(*) as n from c group by purpose) t on t.purpose = k.k),
    'by_channel', (select jsonb_object_agg(k.k, jsonb_build_object('paise', coalesce(t.paise, 0), 'count', coalesce(t.n, 0)))
      from (values ('online'), ('office')) k(k)
      left join (select channel, sum(amount_paise) as paise, count(*) as n from c group by channel) t on t.channel = k.k),
    'returning_paise', (select coalesce(sum(amount_paise), 0) from m where status in ('duplicate', 'captured_no_seat')),
    'returned_paise', (select coalesce(sum(amount_paise), 0) from m where status = 'refunded'))
  into v_out;
  return v_out || jsonb_build_object(
    'to_check', (select count(*) from app.payments m join app.applications a on a.id = m.application_id and a.deleted_at is null
      where m.tenant_id = app.tenant_id() and m.channel = 'office' and m.status = 'created' and (app.payer_profile_live(a.lead_id) or app.office_money_waits(m))),
    'open_gaps', case when app.can_wide('payment.view') then (select count(*) from app.payment_gaps g where g.tenant_id = app.tenant_id() and g.closed_at is null) end);
end
$$;

-- Rows for a file: no name, phone or email. A payment of a restricted, frozen or removed profile keeps its row, so the file adds up with the
-- gateway's, without the application and receipt numbers. One privileged_read row says the range and how many rows.
create function app.export_payments_impl(p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_rows jsonb;
  v_n integer;
  v_cap constant integer := 50000;
begin
  if not app.is_staff() or not app.can_wide('payment.view') then
    v_code := 'no_access';
  elsif not app.mfa_ok() then
    v_code := 'mfa_required';
  elsif p_from is null or p_to is null or p_to < p_from or p_to - p_from > 365 then
    v_code := 'bad_input';
  end if;
  if v_code is not null then
    perform app.audit_denied('export', v_code, 'payments');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  with found as (
    select x.*, coalesce(x.captured_at, x.created_at) as at from app.payments x
    where x.tenant_id = app.tenant_id() and (coalesce(x.captured_at, x.created_at) at time zone 'Asia/Kolkata')::date between p_from and p_to
      and app.payment_state(x.status, x.channel, x.method) <> 'started'
    order by coalesce(x.captured_at, x.created_at), x.id
    limit v_cap + 1
  ), page as (
    select * from found order by at, id limit v_cap
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'application_number', case when v.live then a.application_number end, 'receipt_number', case when v.live then m.receipt_number end,
      'purpose', m.purpose, 'channel', m.channel, 'method', m.method,
      'amount_paise', m.amount_paise, 'state', app.payment_state(m.status, m.channel, m.method), 'paid_at', m.captured_at, 'settled_at', m.settled_at,
      'settlement_id', m.settlement_id, 'gateway_payment_id', m.razorpay_payment_id, 'returned_paise', f.paise, 'returned_at', f.at) order by m.at, m.id), '[]'::jsonb),
    (select count(*) from found)
  into v_rows, v_n
  from page m
  join app.applications a on a.id = m.application_id
  cross join lateral (select app.payer_profile_live(a.lead_id) as live) v
  cross join lateral (select sum(r.amount_paise) as paise, max(r.processed_at) as at from app.refunds r where r.payment_id = m.id and r.status = 'processed') f;
  perform app.audit_event('privileged_read', 'payments', null,
    array['amount_paise', 'application_number', 'method', 'purpose', 'razorpay_payment_id', 'receipt_number', 'settlement_id'], null,
    jsonb_build_object('kind', 'export', 'from', p_from, 'to', p_to, 'rows', least(v_n, v_cap)));
  return jsonb_build_object('granted', true, 'code', 'ok', 'rows', v_rows, 'cut', v_n > v_cap);
end
$$;

-- The number beside Payments in the menu: open gaps for those who read them and office payments this person may check. It runs on every
-- staff page, so it reads only the two partial indexes of open things.
create function app.payment_attention_impl()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_n integer := 0;
begin
  if not app.is_staff() or not app.mfa_ok() then
    return 0;
  end if;
  if app.can_wide('payment.view') then
    select count(*) into v_n from app.payment_gaps g where g.tenant_id = app.tenant_id() and g.closed_at is null;
  end if;
  if app.staff_holds(app.uid(), 'payment.check') then
    v_n := v_n + (select count(*) from app.payments m
      join app.applications a on a.id = m.application_id and a.deleted_at is null
      where m.tenant_id = app.tenant_id() and m.channel = 'office' and m.status = 'created' and m.recorded_by <> app.uid()
        and (app.payer_profile_live(a.lead_id) or app.office_money_waits(m)));
  end if;
  return v_n;
end
$$;

create function api.list_payments(p_filters jsonb default '{}', p_limit int default 50, p_offset int default 0)
returns jsonb language sql security definer set search_path = '' as $$ select app.list_payments_impl(p_filters, p_limit, p_offset) $$;
create function api.get_payment(p_id uuid)
returns jsonb language sql security definer set search_path = '' as $$ select app.get_payment_impl(p_id) $$;
create function api.payment_receipt(p_id uuid)
returns jsonb language sql security definer set search_path = '' as $$ select app.payment_receipt_impl(p_id) $$;
create function api.payment_summary(p_from date, p_to date)
returns jsonb language sql security definer set search_path = '' as $$ select app.payment_summary_impl(p_from, p_to) $$;
create function api.export_payments(p_from date, p_to date)
returns jsonb language sql security definer set search_path = '' as $$ select app.export_payments_impl(p_from, p_to) $$;
create function api.payment_attention()
returns integer language sql stable security definer set search_path = '' as $$ select app.payment_attention_impl() $$;

do
$$
declare
  f text;
begin
  foreach f in array array[
    'api.list_payments(jsonb, int, int)', 'api.get_payment(uuid)', 'api.payment_receipt(uuid)', 'api.payment_summary(date, date)',
    'api.export_payments(date, date)', 'api.payment_attention()'
  ]
  loop
    execute format('alter function %s owner to app_owner', f);
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;

revoke all on function
  app.payment_state(text, text, text), app.payment_reader(), app.payment_item(app.payments, text, text, boolean), app.list_payments_impl(jsonb, int, int),
  app.get_payment_impl(uuid), app.payment_receipt_impl(uuid), app.payment_sees_figures(), app.payment_summary_impl(date, date),
  app.export_payments_impl(date, date), app.payment_attention_impl()
from public;
grant execute on function
  app.payment_state(text, text, text), app.payment_reader(), app.payment_item(app.payments, text, text, boolean), app.list_payments_impl(jsonb, int, int),
  app.get_payment_impl(uuid), app.payment_receipt_impl(uuid), app.payment_sees_figures(), app.payment_summary_impl(date, date),
  app.export_payments_impl(date, date), app.payment_attention_impl()
to app_owner;
