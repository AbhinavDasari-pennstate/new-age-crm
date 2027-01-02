-- R2-M9: admission money and seats, wired together (blueprint 7.17a). Each function is the latest definition (named above it) with only
-- the change said there. Lock order as in 20270102200100: app.seat_lock before the first write, and the application "for no key update".

create function app.live_offer(p_application_id uuid)
returns app.offers
language sql
stable
security definer
set search_path = ''
as $$
  select o.* from app.offers o where o.application_id = p_application_id and o.tenant_id = app.tenant_id() and o.deleted_at is null
    and o.status in ('issued', 'accepted') order by o.created_at desc, o.id limit 1
$$;
revoke all on function app.live_offer(uuid) from public;
grant execute on function app.live_offer(uuid) to app_owner;


-- From 20270101300200: an admission fee is the balance of the latest live offer, "expired" unless its hold is still Held and in time, and
-- settled by a payment of that offer only.
create or replace function app.fee_due(p_application_id uuid, p_purpose text)
returns table (amount_paise bigint, due_at timestamptz, code text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  a app.applications;
  o app.offers;
  v_settled boolean;
  v_held boolean;
begin
  amount_paise := 0;
  code := 'not_due';
  select * into a from app.applications x where x.id = p_application_id and x.tenant_id = app.tenant_id() and x.deleted_at is null;
  if not found then
    return next;
    return;
  end if;
  if p_purpose = 'application_fee' then
    v_settled := exists (select 1 from app.payments m where m.application_id = a.id and m.purpose = p_purpose and m.status in ('captured', 'captured_no_seat'));
    amount_paise := app.application_fee(a.intake_id);
    if a.status = 'submitted' and amount_paise > 0 and not v_settled then
      code := 'due';
    end if;
  elsif p_purpose = 'admission_fee' and a.status not in ('withdrawn', 'rejected') then
    o := app.live_offer(a.id);
    if o.id is not null and o.fee_due_paise > 0 then
      -- The balance: the fee less what has been paid towards this offer (a carried payment and a waiver count).
      amount_paise := greatest(o.fee_due_paise - (app.seat_credit(a.id, o.id)).covered, 0);
      due_at := o.expires_at;
      v_settled := exists (select 1 from app.payments m where m.application_id = a.id and m.purpose = p_purpose and m.offer_id = o.id
        and m.status in ('captured', 'captured_no_seat'));
      v_held := exists (select 1 from app.seat_allocations r where r.id = o.seat_allocation_id and r.status = 'held' and r.expires_at > now());
      if not v_settled and amount_paise > 0 then
        code := case when not v_held then 'expired' when o.status = 'issued' then 'answer_first' else 'due' end;
      end if;
    end if;
  end if;
  return next;
end
$$;

-- From 20270101300200: the seat lock, the hold's one grace when the payment starts, and the offer on the row; an open order is reused
-- only for the same offer and amount.
create or replace function app.start_payment_impl(p_application_id uuid, p_purpose text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a app.applications;
  v_payer text;
  v_code text;
  d record;
  p app.payments;
  o app.offers;
begin
  select * into a from app.applications x where x.id = p_application_id and x.tenant_id = app.tenant_id() and x.deleted_at is null for no key update;
  if found then
    v_payer := app.may_pay(a.lead_id);
  end if;
  if v_payer is null then
    v_code := 'no_access';
  elsif not app.payments_on() then
    v_code := 'off';
  else
    -- R2-M9: before the first write, and before anything is read that another payment or a seat can change.
    perform app.seat_lock(a.id);
    if p_purpose = 'admission_fee' then
      o := app.live_offer(a.id);
    end if;
    select * into d from app.fee_due(a.id, p_purpose);
    v_code := case
      when d.code <> 'due' then d.code
      when not app.consent_in_force(a.lead_id, 'application_processing') then 'consent_needed'
      when app.payment_waiting(a.id, p_purpose) is not null then 'waiting' end;
  end if;
  if v_code is not null then
    perform app.audit_denied('payment', v_code, 'applications', p_application_id::text);
    return jsonb_build_object('status', v_code, 'payment_id', null, 'amount_paise', null, 'order_id', null);
  end if;

  select * into p from app.payments m
  where m.application_id = a.id and m.purpose = p_purpose and m.channel = 'online' and m.status in ('created', 'authorized', 'failed') and m.amount_paise = d.amount_paise and m.offer_id is not distinct from o.id
  order by (m.razorpay_order_id is not null) desc, m.created_at desc, m.id limit 1
  for update;
  -- After the order row is locked: this is the first audited write, and nothing is waited for after it.
  -- The one grace of 15 minutes, so a payment started in the last minutes of a hold can finish.
  update app.seat_allocations set expires_at = expires_at + interval '15 minutes', grace_at = now(), updated_at = now()
  where id = o.seat_allocation_id and status = 'held' and grace_at is null;
  if p.id is not null then
    -- updated_at stays: app.payment_waiting reads it as the time of the authorisation.
    if p.payer <> v_payer then
      update app.payments set payer = v_payer where id = p.id;
    end if;
  else
    insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, offer_id, created_by)
    values (a.tenant_id, a.id, v_payer, p_purpose, d.amount_paise, o.id, app.uid())
    returning * into p;
  end if;
  return jsonb_build_object('status', 'ready', 'payment_id', p.id, 'amount_paise', p.amount_paise, 'order_id', p.razorpay_order_id);
end
$$;

-- From 20270101300200: the application "for no key update". Publishing a merit list holds the audit chain and needs a key share of it for the
-- person's waitlist row, while this waits for the chain.
create or replace function app.attach_order_impl(p_payment_id uuid, p_order_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_application uuid;
  v_order text;
begin
  if coalesce(length(p_order_id), 0) not between 1 and 100 then
    raise exception 'bad order id' using errcode = '22023';
  end if;
  perform set_config('app.job', 'payments', true);
  select m.application_id into v_application from app.payments m where m.id = p_payment_id and m.tenant_id = app.tenant_id();
  perform 1 from app.applications a where a.id = v_application for no key update;
  update app.payments set razorpay_order_id = p_order_id where id = p_payment_id and tenant_id = app.tenant_id() and channel = 'online' and razorpay_order_id is null;
  select m.razorpay_order_id into v_order from app.payments m where m.id = p_payment_id and m.tenant_id = app.tenant_id();
  return jsonb_build_object('order_id', v_order);
end
$$;

-- From 20270101300200: a duplicate is judged by application, fee and offer, or by the offer's seat being paid already (late money for an
-- older offer can have paid it); a payment that ended with no seat answers no_seat.
create or replace function app.capture_payment(p_payment_id uuid, p_method text, p_captured_at timestamptz, p_now timestamptz)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  p app.payments;
  v_at timestamptz := least(coalesce(p_captured_at, p_now), p_now);
  v_method text;
  v_seq text;
  s app.settings;
begin
  select * into p from app.payments x where x.id = p_payment_id and x.tenant_id = app.tenant_id() for update;
  if not found or p.status in ('captured', 'captured_no_seat', 'duplicate', 'refunded') then
    return 'unchanged';
  end if;
  v_method := coalesce(p_method, p.method);
  if exists (select 1 from app.payments m where m.application_id = p.application_id and m.purpose = p.purpose and m.id <> p.id and m.offer_id is not distinct from p.offer_id and m.status in ('captured', 'captured_no_seat'))
     or exists (select 1 from app.offers o join app.seat_allocations r on r.id = o.seat_allocation_id where o.id = p.offer_id and r.status = 'allocated') then
    update app.payments set status = 'duplicate', captured_at = v_at, method = v_method, updated_at = p_now where id = p.id;
    insert into app.refunds (tenant_id, application_id, payment_id, reason, amount_paise, status, next_attempt_at)
    values (p.tenant_id, p.application_id, p.id, 'duplicate_capture', p.amount_paise, 'queued', p_now)
    on conflict (payment_id) where reason in ('duplicate_capture', 'captured_no_seat') do nothing;
    return 'duplicate';
  end if;
  select * into s from app.settings;
  if v_method is distinct from 'waiver' then
    v_seq := nextval('app.receipt_number_seq')::text;
  end if;
  update app.payments set status = 'captured', captured_at = v_at, method = v_method, updated_at = p_now,
    receipt_number = 'NA-R' || to_char(v_at at time zone 'Asia/Kolkata', 'YY') || '-' || lpad(v_seq, greatest(6, length(v_seq)), '0'),
    gst_percent = case when v_seq is not null then s.fee_gst_percent end,
    gstin = case when v_seq is not null and s.fee_gst_percent is not null then s.fee_gstin end
  where id = p.id;
  perform app.payment_captured(p.id);
  -- An admission fee may have ended with no seat: the answer says so.
  return (select case when m.status = 'captured_no_seat' then 'no_seat' else 'captured' end from app.payments m where m.id = p.id);
end
$$;

-- From 20270101300200: an admission fee goes to app.confirm_seat.
create or replace function app.payment_captured(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p app.payments;
begin
  select * into p from app.payments x where x.id = p_payment_id and x.tenant_id = app.tenant_id();
  if p.purpose = 'application_fee' then
    with moved as (
      update app.applications a set status = 'fee_paid', updated_at = now() where a.id = p.application_id and a.status = 'submitted' returning a.id, a.tenant_id
    )
    insert into app.application_status_history (tenant_id, application_id, from_status, to_status, reason)
    select tenant_id, id, 'submitted', 'fee_paid', 'application_fee_paid' from moved;
  end if;
  if p.purpose = 'admission_fee' then
    -- It may raise lock_not_available: nothing catches it, so the whole payment is rolled back and tried again.
    perform app.confirm_seat(p.application_id, p.id);
  end if;
end
$$;

-- From 20270101300200: the seat lock instead of the application lock alone, the offer goes to the row of another attempt, and an admission
-- fee the gateway has given back in full already gets no seat.
create or replace function app.apply_payment_impl(p_payment jsonb, p_event_id text, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_now timestamptz := coalesce(p_now, now());
  v_id text;
  v_order text;
  v_amount bigint;
  v_status text;
  v_method text;
  v_created timestamptz;
  v_application uuid;
  p app.payments;
  v_new boolean := false;
  v_result text;
begin
  if p_payment is null or jsonb_typeof(p_payment) <> 'object'
     or exists (select 1 from jsonb_object_keys(p_payment) k
                where k not in ('id', 'order_id', 'amount', 'currency', 'status', 'method', 'captured', 'amount_refunded', 'created_at'))
     or coalesce(jsonb_typeof(p_payment -> 'id'), '') <> 'string' or coalesce(jsonb_typeof(p_payment -> 'order_id'), '') <> 'string'
     or coalesce(jsonb_typeof(p_payment -> 'currency'), '') <> 'string' or coalesce(p_payment ->> 'amount', '') !~ '^[0-9]{1,15}$'
     or coalesce(p_payment ->> 'status', '') not in ('created', 'authorized', 'captured', 'refunded', 'failed')
     or coalesce(p_payment ->> 'created_at', '0') !~ '^[0-9]{1,12}$'
     or length(p_payment ->> 'id') not between 1 and 100 then
    raise exception 'bad payment' using errcode = '22023';
  end if;
  perform set_config('app.job', 'payments', true);
  v_id := p_payment ->> 'id';
  v_order := p_payment ->> 'order_id';
  v_amount := (p_payment ->> 'amount')::bigint;
  v_status := p_payment ->> 'status';
  v_method := case when p_payment ->> 'method' in ('upi', 'card', 'netbanking', 'wallet', 'emi', 'paylater') then p_payment ->> 'method'
                   when coalesce(p_payment ->> 'method', '') <> '' then 'other' end;
  v_created := to_timestamp((p_payment ->> 'created_at')::bigint);

  select m.application_id into v_application from app.payments m where m.tenant_id = v_tenant and m.razorpay_order_id = v_order and m.channel = 'online' limit 1;
  if v_application is null then
    return jsonb_build_object('status', 'unknown_order', 'payment_id', null);
  end if;
  -- R2-M9: the application (for no key update), the person and the cells, before anything is written.
  perform app.seat_lock(v_application);

  -- The row that holds this payment id; else the order's row that has none yet; else a new row for another attempt on the order.
  select * into p from app.payments m where m.tenant_id = v_tenant and m.razorpay_payment_id = v_id for update;
  if found then
    if p.razorpay_order_id is distinct from v_order then
      return jsonb_build_object('status', 'unknown_order', 'payment_id', null);
    end if;
  else
    select * into p from app.payments m where m.tenant_id = v_tenant and m.razorpay_order_id = v_order and m.channel = 'online' and m.razorpay_payment_id is null
      order by m.created_at, m.id limit 1 for update;
    if not found then
      v_new := true;
      select * into p from app.payments m where m.tenant_id = v_tenant and m.razorpay_order_id = v_order and m.channel = 'online' order by m.created_at desc, m.id limit 1;
    end if;
  end if;

  if v_amount <> p.amount_paise or upper(p_payment ->> 'currency') <> 'INR' then
    perform app.open_payment_gap('wrong_amount', v_id, p.id, null, v_amount, p.amount_paise);
    return jsonb_build_object('status', 'wrong_amount', 'payment_id', p.id);
  end if;

  if v_new then
    insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, razorpay_order_id, razorpay_payment_id, offer_id)
    values (p.tenant_id, p.application_id, p.payer, p.purpose, p.amount_paise, v_order, v_id, p.offer_id)
    returning * into p;
  elsif p.razorpay_payment_id is null then
    update app.payments set razorpay_payment_id = v_id where id = p.id;
  end if;
  if coalesce(p_event_id, '') <> '' and not (p_event_id = any (p.gateway_event_ids)) then
    update app.payments set gateway_event_ids = array_append(gateway_event_ids, p_event_id) where id = p.id;
  end if;

  -- Money the gateway gave back was taken first. One it never captured goes back by itself and took nothing: a failed try.
  if v_status = 'refunded' then
    v_status := case when p_payment ->> 'captured' = 'true' then 'captured' else 'failed' end;
  end if;
  if p.status not in ('captured', 'captured_no_seat', 'duplicate', 'refunded') then
    if p.purpose = 'admission_fee' and v_status = 'captured' and p_payment ->> 'status' = 'refunded' then
      -- The college holds none of it. The hold stays as it was, and the nightly check asks why the money went back.
      update app.payments set status = 'refunded', captured_at = least(v_created, v_now), method = v_method, updated_at = v_now where id = p.id;
      v_result := 'refunded';
    elsif v_status = 'captured' then
      v_result := app.capture_payment(p.id, v_method, v_created, v_now);
    elsif array_position(array['created', 'authorized', 'failed'], v_status) > array_position(array['created', 'authorized', 'failed'], p.status) then
      update app.payments set status = v_status, method = v_method, updated_at = v_now where id = p.id;
      v_result := v_status;
    end if;
  end if;
  return jsonb_build_object('status', coalesce(v_result, 'unchanged'), 'payment_id', p.id);
end
$$;

-- From 20270101300200: an office payment's queued refund, which nobody sends by itself, is late after a day too.
create or replace function app.claim_refunds_impl(p_limit integer, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_now timestamptz := coalesce(p_now, now());
  r record;
  v_out jsonb;
begin
  perform set_config('app.job', 'payments', true);
  for r in
    select x.id, x.payment_id, x.amount_paise, x.application_id, m.razorpay_payment_id
    from app.refunds x join app.payments m on m.id = x.payment_id
    where x.tenant_id = v_tenant and x.status = 'queued' and x.created_at <= v_now - interval '1 day'
    order by x.created_at, x.id
  loop
    -- A gap after the first one is an audit write, and its references lock rows: a busy one waits for the next pass.
    continue when not app.seat_rows_free(r.application_id, null, r.payment_id);
    perform app.open_payment_gap('refund_late', r.razorpay_payment_id, r.payment_id, r.id, null, r.amount_paise);
  end loop;
  with picked as (
    select x.id, m.razorpay_payment_id
    from app.refunds x join app.payments m on m.id = x.payment_id
    where x.tenant_id = v_tenant and x.status in ('queued', 'sent') and m.razorpay_payment_id is not null and coalesce(x.next_attempt_at, x.created_at) <= v_now
    order by x.created_at, x.id
    limit greatest(coalesce(p_limit, 50), 0)
    for update of x skip locked
  ), bumped as (
    update app.refunds x set attempts = x.attempts + 1, next_attempt_at = v_now + interval '5 minutes', updated_at = v_now from picked where x.id = picked.id
    returning x.id, picked.razorpay_payment_id, x.amount_paise, x.gateway_refund_id, x.attempts, x.created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'payment_ref', b.razorpay_payment_id, 'amount_paise', b.amount_paise,
      'gateway_refund_id', b.gateway_refund_id, 'attempts', b.attempts) order by b.created_at, b.id), '[]'::jsonb)
  into v_out from bumped b;
  return v_out;
end
$$;
-- It holds people's rows now while it waits for the audit chain lock, so it gives way to a person (20261221200102) and comes again.
alter function api.svc_claim_refunds(integer, timestamptz) set lock_timeout = '200ms';

-- From 20270101300200: a returned difference leaves the payment captured; the application is locked for no key update.
create or replace function app.refund_result_impl(p_refund_id uuid, p_status text, p_gateway_refund_id text, p_code text, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_now timestamptz := coalesce(p_now, now());
  r app.refunds;
  p app.payments;
begin
  if p_status is not null and p_status not in ('sent', 'processed', 'failed') then
    raise exception 'bad refund status' using errcode = '22023';
  end if;
  perform set_config('app.job', 'payments', true);
  select * into r from app.refunds x where x.id = p_refund_id and x.tenant_id = v_tenant;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  perform 1 from app.applications a where a.id = r.application_id for no key update;
  select * into p from app.payments x where x.id = r.payment_id for update;
  select * into r from app.refunds x where x.id = p_refund_id for update;
  if r.status not in ('queued', 'sent') then
    return jsonb_build_object('status', r.status);
  end if;
  update app.refunds set
    status = coalesce(p_status, status),
    gateway_refund_id = coalesce(p_gateway_refund_id, gateway_refund_id),
    last_error = case when p_status in ('sent', 'processed') then null else app.error_code(p_code) end,
    next_attempt_at = case when p_status is null or p_status = 'sent' then v_now + app.retry_wait(attempts) end,
    processed_at = case when p_status = 'processed' then v_now end,
    updated_at = v_now
  where id = r.id;
  if p_status = 'processed' and r.reason <> 'upgrade_difference' then
    update app.payments set status = 'refunded', updated_at = v_now where id = p.id and status in ('captured', 'captured_no_seat', 'duplicate');
  elsif p_status = 'failed' then
    perform app.open_payment_gap('refund_failed', p.razorpay_payment_id, p.id, r.id, null, r.amount_paise);
  end if;
  return jsonb_build_object('status', coalesce(p_status, r.status));
end
$$;

-- From 20270101300200: a lost seat reads no_seat, and no_seat_returned once the money is back (each with whether they wait), and a
-- difference going back is said on its row.
create or replace function app.my_payments_impl(p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.may_pay(p_lead_id) is null then
    perform app.audit_denied('payment', 'no_access', 'leads', p_lead_id::text);
    return jsonb_build_object('granted', false, 'code', 'no_access');
  end if;
  return jsonb_build_object(
    'granted', true, 'code', 'ok', 'online', app.payments_on(),
    'due', coalesce((
      select jsonb_agg(jsonb_build_object('application_id', a.id, 'application_number', a.application_number, 'purpose', x.purpose, 'amount_paise', d.amount_paise,
          'due_at', d.due_at, 'code', d.code, 'waiting', app.payment_waiting(a.id, x.purpose)) order by d.due_at, x.purpose, a.submitted_at, a.id)
      from app.applications a
      cross join (values ('application_fee'), ('admission_fee')) x(purpose)
      cross join lateral app.fee_due(a.id, x.purpose) d
      where a.lead_id = p_lead_id and a.tenant_id = app.tenant_id() and a.deleted_at is null and d.code <> 'not_due'), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'application_number', a.application_number, 'purpose', m.purpose, 'amount_paise', m.amount_paise, 'method', m.method,
          'state', case when m.status = 'captured' and m.method = 'waiver' then 'waived' when m.status = 'captured' then 'paid'
                        when m.status = 'captured_no_seat' then 'no_seat' when m.status = 'duplicate' then 'refunding'
                        when m.status = 'refunded' then case when k.lost then 'no_seat_returned' else 'refunded' end else 'checking' end,
          'paid_at', m.captured_at, 'receipt', m.receipt_number)
          -- A lost last seat: the person waits first on that programme until they are offered a seat.
          || case when k.lost then jsonb_build_object('on_waitlist', exists (
               select 1 from app.offers o where o.id = m.offer_id and app.seat_lost_waits(m.application_id, o.programme_id))) else '{}'::jsonb end
          || coalesce((select jsonb_build_object('part_paise', sum(f.amount_paise), 'part_returned', bool_and(f.status = 'processed'))
               from app.refunds f where f.payment_id = m.id and f.reason = 'upgrade_difference' and f.status <> 'failed' having count(*) > 0), '{}'::jsonb)
          order by coalesce(m.captured_at, m.created_at) desc, m.id)
      from app.payments m join app.applications a on a.id = m.application_id
      cross join lateral (select exists (select 1 from app.refunds f where f.payment_id = m.id and f.reason = 'captured_no_seat') as lost) k
      where a.lead_id = p_lead_id and a.tenant_id = app.tenant_id()
        -- An attempt that was only made or that failed is not listed.
        and (m.status in ('authorized', 'captured', 'captured_no_seat', 'duplicate', 'refunded') or (m.channel = 'office' and m.status = 'created'))), '[]'::jsonb));
end
$$;

-- From 20270101300200: paid or no seat is judged for the offer of this order, and an order of an older offer is not open.
create or replace function app.my_checkout_impl(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  p app.payments;
  a app.applications;
  d record;
  v_state text;
  v_offer uuid;
begin
  select * into p from app.payments x where x.id = p_payment_id and x.tenant_id = app.tenant_id();
  if found then
    select * into a from app.applications x where x.id = p.application_id;
  end if;
  if app.may_pay(a.lead_id) is null then
    perform app.audit_denied('payment', 'no_access', 'payments', p_payment_id::text);
    return jsonb_build_object('granted', false, 'code', 'no_access');
  end if;
  select * into d from app.fee_due(a.id, p.purpose);
  if p.purpose = 'admission_fee' then
    v_offer := (app.live_offer(a.id)).id;
  end if;
  v_state := case
    when p.status = 'captured_no_seat' then 'no_seat'
    when p.status in ('captured', 'duplicate')
      or exists (select 1 from app.payments m where m.application_id = a.id and m.purpose = p.purpose and m.offer_id is not distinct from p.offer_id and m.status = 'captured') then 'paid'
    when exists (select 1 from app.payments m where m.application_id = a.id and m.purpose = p.purpose and m.offer_id is not distinct from p.offer_id and m.status = 'captured_no_seat') then 'no_seat'
    when app.payment_waiting(a.id, p.purpose) is not null then 'waiting'
    when app.payments_on() and p.channel = 'online' and p.status in ('created', 'authorized', 'failed') and d.code = 'due' and d.amount_paise = p.amount_paise and p.offer_id is not distinct from v_offer
      and app.consent_in_force(a.lead_id, 'application_processing') then 'open'
    else 'closed' end;
  return jsonb_build_object('granted', true, 'code', 'ok', 'state', v_state, 'failed', p.status = 'failed', 'order_id', p.razorpay_order_id, 'amount_paise', p.amount_paise, 'purpose', p.purpose,
    'application_number', a.application_number, 'lead_id', a.lead_id);
end
$$;

-- From 20270101320000: the offer on the row, and what a waiver settles.
create or replace function app.record_office_payment_impl(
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
  v_offer uuid;
begin
  if v_code is null then
    select * into a from app.applications x where x.id = p_application_id and x.tenant_id = app.tenant_id() and x.deleted_at is null for no key update;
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
      if p_purpose = 'admission_fee' then
        v_offer := (app.live_offer(a.id)).id;
      end if;
      insert into app.payments (tenant_id, application_id, payer, purpose, channel, method, amount_paise, reference, bank, received_on, note,
        recorded_by, recorded_at, created_by, offer_id, waived_paise)
      select a.tenant_id, a.id, case when app.is_adult(l.dob_declared, l.dob_verified) then 'applicant' else 'guardian' end, p_purpose, 'office', p_method,
        case when v_waiver then 0 else d.amount_paise end, case when not v_waiver then v_ref end, case when not v_waiver then v_bank end, p_received_on, v_note,
        app.uid(), now(), app.uid(), v_offer, case when v_waiver then d.amount_paise else 0 end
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

-- From 20270101320000: the seat lock; a fee is judged for the offer on the row, real money may be approved after its hold ran out, and
-- the answer says when the seat was gone.
create or replace function app.check_office_payment_impl(p_payment_id uuid, p_ok boolean, p_note text)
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
  o app.offers;
  v_late boolean := false;
  v_result text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_code is null then
    select m.application_id into v_application from app.payments m where m.id = p_payment_id and m.tenant_id = app.tenant_id();
    -- R2-M9: the application (for no key update), the person and the cells, before anything is written.
    perform app.seat_lock(v_application);
    select a.lead_id into v_lead from app.applications a where a.id = v_application and a.deleted_at is null;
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
    -- Real money for an offer whose hold ran out while it waited for this check may still be approved: the late path gives the seat
    -- or sends the money back. A waiver, and a person who declined or withdrew, may not.
    if p.purpose = 'admission_fee' and p.method <> 'waiver' then
      select * into o from app.offers x where x.id = p.offer_id and x.deleted_at is null;
      v_late := o.id is not null and o.status in ('issued', 'accepted', 'lapsed')
        and exists (select 1 from app.applications a where a.id = p.application_id and a.status not in ('withdrawn', 'rejected'))
        and not exists (select 1 from app.seat_allocations r where r.id = o.seat_allocation_id and r.status = 'held' and r.expires_at > now());
    end if;
    select * into d from app.fee_due(p.application_id, p.purpose);
    v_code := case
      when exists (select 1 from app.payments m where m.application_id = p.application_id and m.purpose = p.purpose and m.offer_id is not distinct from p.offer_id
        and m.status in ('captured', 'captured_no_seat')) then 'already_paid'
      when v_late then case when p.amount_paise <> greatest(o.fee_due_paise - (app.seat_credit(p.application_id, o.id)).covered, 0) then 'changed' end
      when d.code not in ('due', 'answer_first') or (p.method <> 'waiver' and d.amount_paise <> p.amount_paise)
        or (p.purpose = 'admission_fee' and p.offer_id is distinct from (app.live_offer(p.application_id)).id) then 'changed' end;
  end if;
  if v_code is not null then
    perform app.audit_denied('office_payment', v_code, 'payments', p_payment_id::text);
    return jsonb_build_object('status', v_code);
  end if;
  update app.payments set checked_by = app.uid(), checked_at = now(), check_note = v_note,
    status = case when p_ok then status else 'failed' end, updated_at = now()
  where id = p.id;
  if p_ok then
    v_result := app.capture_payment(p.id, p.method, now(), now());
    return jsonb_build_object('status', case when v_result = 'no_seat' then 'no_seat' else 'approved' end);
  end if;
  return jsonb_build_object('status', 'refused');
end
$$;

-- From 20270101320000: a refund says why, and whether somebody has to return it by hand.
create or replace function app.get_payment_impl(p_id uuid)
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
      select jsonb_build_object('status', f.status, 'amount_paise', f.amount_paise, 'requested_at', f.created_at, 'processed_at', f.processed_at,
        'reason', f.reason, 'by_hand', p.channel = 'office')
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

-- From 20270101320000: "returned" means the whole payment; a returned difference is a part, with its day.
create or replace function app.payment_receipt_impl(p_id uuid)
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
    -- Returned whole, or only a part: the difference of a cheaper seat.
    'returned_on', (select (max(f.processed_at) at time zone 'Asia/Kolkata')::date from app.refunds f where f.payment_id = p.id and f.status = 'processed' and p.status = 'refunded'),
    'tax', case when p.gst_percent is not null then jsonb_build_object('percent', p.gst_percent, 'gstin', p.gstin, 'tax_paise', v_tax, 'rest_paise', p.amount_paise - v_tax) end)
    || coalesce((select jsonb_build_object('part_returned_paise', sum(f.amount_paise), 'part_returned_on', (max(f.processed_at) at time zone 'Asia/Kolkata')::date)
         from app.refunds f where f.payment_id = p.id and f.status = 'processed' and f.reason = 'upgrade_difference' and p.status <> 'refunded' having count(*) > 0), '{}'::jsonb);
end
$$;

-- From 20270101320000: money going back is not collected, in every split, and the differences are in returning and returned.
create or replace function app.payment_summary_impl(p_from date, p_to date)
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
    select x.purpose, x.channel, x.amount_paise, x.status, x.method,
      coalesce((select sum(f.amount_paise) from app.refunds f where f.payment_id = x.id and f.reason = 'upgrade_difference' and f.status <> 'failed'), 0) as going_back,
      coalesce((select sum(f.amount_paise) from app.refunds f where f.payment_id = x.id and f.reason = 'upgrade_difference' and f.status = 'processed'), 0) as gone_back
    from app.payments x
    where x.tenant_id = app.tenant_id() and x.captured_at >= (p_from::timestamp at time zone 'Asia/Kolkata') and x.captured_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
  ), c as (
    -- Money going back is not collected: a lost seat leaves the total, and a difference is taken off its payment.
    select purpose, channel, amount_paise - going_back as amount_paise from m where status = 'captured' and method is distinct from 'waiver'
  )
  select jsonb_build_object(
    'collected_paise', (select coalesce(sum(amount_paise), 0) from c), 'count', (select count(*) from c),
    'by_purpose', (select jsonb_object_agg(k.k, jsonb_build_object('paise', coalesce(t.paise, 0), 'count', coalesce(t.n, 0)))
      from (values ('application_fee'), ('admission_fee')) k(k)
      left join (select purpose, sum(amount_paise) as paise, count(*) as n from c group by purpose) t on t.purpose = k.k),
    'by_channel', (select jsonb_object_agg(k.k, jsonb_build_object('paise', coalesce(t.paise, 0), 'count', coalesce(t.n, 0)))
      from (values ('online'), ('office')) k(k)
      left join (select channel, sum(amount_paise) as paise, count(*) as n from c group by channel) t on t.channel = k.k),
    'returning_paise', (select coalesce(sum(case when status in ('duplicate', 'captured_no_seat') then amount_paise when status = 'refunded' then 0 else going_back - gone_back end), 0) from m),
    'returned_paise', (select coalesce(sum(case when status = 'refunded' then amount_paise else gone_back end), 0) from m))
  into v_out;
  return v_out || jsonb_build_object(
    'to_check', (select count(*) from app.payments m join app.applications a on a.id = m.application_id and a.deleted_at is null
      where m.tenant_id = app.tenant_id() and m.channel = 'office' and m.status = 'created' and (app.payer_profile_live(a.lead_id) or app.office_money_waits(m))),
    'open_gaps', case when app.can_wide('payment.view') then (select count(*) from app.payment_gaps g where g.tenant_id = app.tenant_id() and g.closed_at is null) end);
end
$$;

-- From 20261224120000: "paid" is judged for that offer: what is covered for it, or money of it that went back for want of a seat.
create or replace function app.my_day_facts(p_leads uuid[], p_draft boolean, p_fee boolean)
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
      and o.fee_due_paise > (app.seat_credit(a.id, o.id)).covered
      and not exists (select 1 from app.payments m where m.application_id = a.id and m.purpose = 'admission_fee' and m.offer_id = o.id and m.status = 'captured_no_seat')
    group by 1
  )
  select f.lead_id, min(f.draft_since), min(f.fee_due_at) from f group by f.lead_id
$$;
