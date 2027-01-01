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
  return jsonb_build_object('granted', true, 'code', 'ok', 'intakes', coalesce((
    select jsonb_agg(jsonb_build_object('intake_id', i.id, 'academic_year', i.academic_year, 'opens_on', i.opens_on, 'closes_on', i.closes_on,
        'application_fee_paise', f.application_fee, 'admission_fee_paise', f.admission_fee) order by i.academic_year desc, i.opens_on, i.id)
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
  perform app.audit_event('privileged_read', 'applications', a.id::text, array['first_name', 'last_name'], null, jsonb_build_object('kind', 'find_payer'));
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
    if v_lead is null or not app.payer_profile_live(v_lead) then
      v_code := 'no_access';
    end if;
  end if;
  if v_code is null then
    select * into p from app.payments m where m.id = p_payment_id for update;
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
  app.fee_setup_refusal(), app.fee_settings_impl(), app.save_intake_fees_impl(uuid, bigint, bigint), app.payer_profile_live(uuid), app.office_refusal(text),
  app.find_payer_impl(text), app.record_office_payment_impl(uuid, text, text, text, text, date, text), app.check_office_payment_impl(uuid, boolean, text)
from public;
grant execute on function
  app.fee_setup_refusal(), app.fee_settings_impl(), app.save_intake_fees_impl(uuid, bigint, bigint), app.payer_profile_live(uuid), app.office_refusal(text),
  app.find_payer_impl(text), app.record_office_payment_impl(uuid, text, text, text, text, date, text), app.check_office_payment_impl(uuid, boolean, text)
to app_owner;
