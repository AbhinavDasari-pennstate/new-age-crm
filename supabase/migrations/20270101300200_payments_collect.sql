-- R2-M6 T1: collecting (blueprint 7.17a, 7.19, 7.34). The database says what is due and who may pay; the web server only carries.
--
-- Lock order, everywhere money moves: the application row first, then its payments, then refunds. So two people paying at once, a webhook and the
-- return page at once, and an office approval and a webhook at once are taken one after the other, and the second capture of a fee is found as a
-- duplicate. The partial unique index payments_one_captured is the backstop.
--
-- A webhook is only a nudge: the worker fetches the payment from the gateway and passes only id, order_id, amount, currency, status, method,
-- captured, amount_refunded and created_at. Any other key is refused, so nothing of a card or of the payer's contact can arrive here.

create function app.payments_on()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from app.settings s where s.payments_ready_ref is not null) $$;

-- A passing failure as a short code, never the words.
create function app.error_code(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$ select nullif(left(regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9_]', '_', 'g'), 40), '') $$;

-- One minute after the first try, doubling, six hours at most.
create function app.retry_wait(p_attempts integer)
returns interval
language sql
immutable
set search_path = ''
as $$ select least(interval '1 minute' * power(2, least(greatest(p_attempts, 1), 30) - 1), interval '6 hours') $$;

-- Who the caller pays as, or null: the caller's own link to the profile, as owner, or not the owner and not a self link and may pay on an
-- adult's profile (the rule of app.linked_profile_impl). A restricted, frozen, merged or deleted profile is nobody's.
create function app.may_pay(p_lead_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when k.relation = 'self' then 'applicant' else 'guardian' end
  from app.account_holders h
  join app.account_profile_links k on k.account_holder_id = h.id and k.tenant_id = h.tenant_id
  join app.leads l on l.id = k.lead_id and l.tenant_id = k.tenant_id
  where h.id = app.uid() and h.tenant_id = app.tenant_id() and h.deleted_at is null and k.lead_id = p_lead_id
    and (k.owner or (k.relation <> 'self' and k.can_pay and app.is_adult(l.dob_declared, l.dob_verified)))
    and l.deleted_at is null and l.duplicate_of is null and l.restricted_at is null and l.frozen_at is null and l.erasure_state = 'none'
$$;

-- What a fee of an application is and whether it is due: due, not_due, answer_first (admission fee before the offer is accepted) or expired.
-- The application fee is due only while the application is "submitted". The admission fee is that of the latest live offer. A captured
-- payment (or captured with no seat) settles either, for whoever pays.
create function app.fee_due(p_application_id uuid, p_purpose text)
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
begin
  amount_paise := 0;
  code := 'not_due';
  select * into a from app.applications x where x.id = p_application_id and x.tenant_id = app.tenant_id() and x.deleted_at is null;
  if not found then
    return next;
    return;
  end if;
  v_settled := exists (select 1 from app.payments m where m.application_id = a.id and m.purpose = p_purpose and m.status in ('captured', 'captured_no_seat'));
  if p_purpose = 'application_fee' then
    amount_paise := app.application_fee(a.intake_id);
    if a.status = 'submitted' and amount_paise > 0 and not v_settled then
      code := 'due';
    end if;
  elsif p_purpose = 'admission_fee' and a.status not in ('withdrawn', 'rejected') then
    select * into o from app.offers x where x.application_id = a.id and x.deleted_at is null and x.status in ('issued', 'accepted')
      order by x.created_at desc, x.id limit 1;
    if found and o.fee_due_paise > 0 then
      amount_paise := o.fee_due_paise;
      due_at := o.expires_at;
      if not v_settled then
        code := case when o.expires_at <= now() then 'expired' when o.status = 'issued' then 'answer_first' else 'due' end;
      end if;
    end if;
  end if;
  return next;
end
$$;

-- What a fee waits for: an office payment waiting for its check, or an online one the gateway authorised in the last three days (it refunds
-- an uncaptured one by itself after that). updated_at moves only when a payment's status moves, so it is when it was authorised.
create function app.payment_waiting(p_application_id uuid, p_purpose text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from app.payments m where m.application_id = p_application_id and m.purpose = p_purpose and m.channel = 'office' and m.status = 'created') then 'office'
    when exists (select 1 from app.payments m where m.application_id = p_application_id and m.purpose = p_purpose and m.channel = 'online' and m.status = 'authorized'
      and m.updated_at > now() - interval '3 days') then 'gateway'
  end
$$;

-- ---- what happens at a capture -----------------------------------------------------------------------------------------------

create function app.payment_captured(p_payment_id uuid)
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
  -- An admission fee changes nothing yet. R2-M9 hooks in here: it calls app.confirm_seat for the payment.
end
$$;

-- The one place money is taken in: the gateway's news and the office approval both end here. The caller holds the application's lock.
-- A second capture of the same fee is a duplicate, with one refund of the whole amount queued.
create function app.capture_payment(p_payment_id uuid, p_method text, p_captured_at timestamptz, p_now timestamptz)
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
  if exists (select 1 from app.payments m where m.application_id = p.application_id and m.purpose = p.purpose and m.id <> p.id and m.status in ('captured', 'captured_no_seat')) then
    update app.payments set status = 'duplicate', captured_at = v_at, method = v_method, updated_at = p_now where id = p.id;
    insert into app.refunds (tenant_id, application_id, payment_id, reason, amount_paise, status, next_attempt_at)
    values (p.tenant_id, p.application_id, p.id, 'duplicate_capture', p.amount_paise, 'queued', p_now)
    on conflict (payment_id) where reason = 'duplicate_capture' do nothing;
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
  return 'captured';
end
$$;

-- A gap is opened once for a kind and a payment, and one alert row is written so the worker's alarm path sees it. A gap a person closed with
-- a note is not opened again.
create function app.open_payment_gap(
  p_kind text, p_gateway_payment_id text, p_payment_id uuid, p_refund_id uuid, p_gateway_paise bigint, p_our_paise bigint, p_check_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_id uuid;
begin
  insert into app.payment_gaps (tenant_id, check_id, kind, gateway_payment_id, payment_id, refund_id, gateway_paise, our_paise)
  select v_tenant, p_check_id, p_kind, p_gateway_payment_id, p_payment_id, p_refund_id, p_gateway_paise, p_our_paise
  where not exists (
    select 1 from app.payment_gaps g where g.tenant_id = v_tenant and g.kind = p_kind
      and coalesce(g.payment_id::text, g.gateway_payment_id, '') = coalesce(p_payment_id::text, p_gateway_payment_id, '')
      and (g.closed_at is null or g.closed_how = 'note'))
  on conflict do nothing
  returning id into v_id;
  if v_id is not null then
    perform app.audit_event('alert', 'payment_gaps', v_id::text, '{}', null, jsonb_build_object('kind', 'payment_gap', 'gap', p_kind));
  end if;
  return v_id;
end
$$;

-- ---- the payer -----------------------------------------------------------------------------------------------------------------

create function app.my_payments_impl(p_lead_id uuid)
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
                        when m.status in ('duplicate', 'captured_no_seat') then 'refunding' when m.status = 'refunded' then 'refunded' else 'checking' end,
          'paid_at', m.captured_at, 'receipt', m.receipt_number) order by coalesce(m.captured_at, m.created_at) desc, m.id)
      from app.payments m join app.applications a on a.id = m.application_id
      where a.lead_id = p_lead_id and a.tenant_id = app.tenant_id()
        -- An attempt that was only made or that failed is not listed.
        and (m.status in ('authorized', 'captured', 'captured_no_seat', 'duplicate', 'refunded') or (m.channel = 'office' and m.status = 'created'))), '[]'::jsonb));
end
$$;

-- One open order for an application, purpose and amount. Whoever starts last is the payer on the row, so a student and a parent share one order
-- and the gateway takes it once. A changed amount makes a new row.
create function app.start_payment_impl(p_application_id uuid, p_purpose text)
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
begin
  select * into a from app.applications x where x.id = p_application_id and x.tenant_id = app.tenant_id() and x.deleted_at is null for update;
  if found then
    v_payer := app.may_pay(a.lead_id);
  end if;
  if v_payer is null then
    v_code := 'no_access';
  elsif not app.payments_on() then
    v_code := 'off';
  else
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
  where m.application_id = a.id and m.purpose = p_purpose and m.channel = 'online' and m.status in ('created', 'authorized', 'failed') and m.amount_paise = d.amount_paise
  order by (m.razorpay_order_id is not null) desc, m.created_at desc, m.id limit 1
  for update;
  if found then
    -- updated_at stays: app.payment_waiting reads it as the time of the authorisation.
    if p.payer <> v_payer then
      update app.payments set payer = v_payer where id = p.id;
    end if;
  else
    insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, created_by)
    values (a.tenant_id, a.id, v_payer, p_purpose, d.amount_paise, app.uid())
    returning * into p;
  end if;
  return jsonb_build_object('status', 'ready', 'payment_id', p.id, 'amount_paise', p.amount_paise, 'order_id', p.razorpay_order_id);
end
$$;

-- What the checkout and payment pages need. failed: this try was refused. open only while the fee is still due, payments are on and consent is in force.
create function app.my_checkout_impl(p_payment_id uuid)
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
  v_state := case
    when p.status in ('captured', 'captured_no_seat', 'duplicate')
      or exists (select 1 from app.payments m where m.application_id = a.id and m.purpose = p.purpose and m.status in ('captured', 'captured_no_seat')) then 'paid'
    when app.payment_waiting(a.id, p.purpose) is not null then 'waiting'
    when app.payments_on() and p.channel = 'online' and p.status in ('created', 'authorized', 'failed') and d.code = 'due' and d.amount_paise = p.amount_paise
      and app.consent_in_force(a.lead_id, 'application_processing') then 'open'
    else 'closed' end;
  return jsonb_build_object('granted', true, 'code', 'ok', 'state', v_state, 'failed', p.status = 'failed', 'order_id', p.razorpay_order_id, 'amount_paise', p.amount_paise, 'purpose', p.purpose,
    'application_number', a.application_number, 'lead_id', a.lead_id);
end
$$;

-- ---- the server ------------------------------------------------------------------------------------------------------------------

-- The order id is set once: a second caller gets the first one's.
create function app.attach_order_impl(p_payment_id uuid, p_order_id text)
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
  perform 1 from app.applications a where a.id = v_application for update;
  update app.payments set razorpay_order_id = p_order_id where id = p_payment_id and tenant_id = app.tenant_id() and channel = 'online' and razorpay_order_id is null;
  select m.razorpay_order_id into v_order from app.payments m where m.id = p_payment_id and m.tenant_id = app.tenant_id();
  return jsonb_build_object('order_id', v_order);
end
$$;

create function app.store_payment_event_impl(p_event_id text, p_payment_ref text, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
begin
  if coalesce(p_event_id, '') = '' or coalesce(p_payment_ref, '') = '' then
    raise exception 'an event needs its id and its payment' using errcode = '22023';
  end if;
  -- inbound_events has no audit trigger on purpose (20261219600100): a provider that retries must not queue behind the chain lock.
  insert into app.inbound_events (tenant_id, provider, event_id, kind, payload_enc, subject_ref, received_at, next_attempt_at)
  values (app.tenant_id(), 'razorpay', p_event_id, 'payment', ''::bytea, p_payment_ref, v_now, v_now)
  on conflict (tenant_id, provider, event_id) do nothing;
  return jsonb_build_object('stored', found);
end
$$;

-- Each claim is a try, at most twenty; a claim holds the event for five minutes, so a worker that dies does not lose it.
create function app.claim_payment_events_impl(p_limit integer, p_now timestamptz)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with picked as (
    select e.id from app.inbound_events e
    where e.tenant_id = app.tenant_id() and e.provider = 'razorpay' and e.processed_at is null and e.attempts < 20 and e.next_attempt_at <= coalesce(p_now, now())
    order by e.received_at, e.id
    limit greatest(coalesce(p_limit, 50), 0)
    for update skip locked
  ), bumped as (
    update app.inbound_events e set attempts = e.attempts + 1, next_attempt_at = coalesce(p_now, now()) + interval '5 minutes' from picked where e.id = picked.id
    returning e.id, e.event_id, e.subject_ref, e.attempts, e.received_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'event_id', b.event_id, 'payment_ref', b.subject_ref, 'attempts', b.attempts) order by b.received_at, b.id), '[]'::jsonb)
  from bumped b
$$;

create function app.finish_payment_event_impl(p_id uuid, p_code text, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update app.inbound_events set processed_at = coalesce(p_now, now()), last_error = app.error_code(p_code), subject_ref = null, next_attempt_at = null
  where id = p_id and tenant_id = app.tenant_id() and provider = 'razorpay' and processed_at is null;
  return jsonb_build_object('finished', found);
end
$$;

-- After the twentieth try it stays unfinished, and the nightly run is what catches the payment.
create function app.retry_payment_event_impl(p_id uuid, p_code text, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update app.inbound_events set last_error = app.error_code(p_code), next_attempt_at = coalesce(p_now, now()) + app.retry_wait(attempts)
  where id = p_id and tenant_id = app.tenant_id() and provider = 'razorpay' and processed_at is null;
  return jsonb_build_object('retried', found);
end
$$;

-- The messaging worker takes the three messaging providers only.
create or replace function app.claim_inbound_impl(p_limit integer, p_now timestamptz)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with picked as (
    select e.id from app.inbound_events e
    where e.tenant_id = app.tenant_id() and e.provider in ('whatsapp', 'sms', 'email') and e.processed_at is null and e.attempts < 5
    order by e.received_at, e.id
    limit greatest(coalesce(p_limit, 50), 0)
    for update skip locked
  ), bumped as (
    update app.inbound_events e set attempts = e.attempts + 1 from picked where e.id = picked.id
    returning e.id, e.provider, e.event_id, e.kind, e.phone_bidx, e.payload_enc, e.received_at, e.attempts
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'provider', b.provider, 'event_id', b.event_id, 'kind', b.kind, 'phone_bidx', b.phone_bidx,
                                              'payload_enc', encode(b.payload_enc, 'hex'), 'received_at', b.received_at, 'attempts', b.attempts) order by b.received_at, b.id), '[]'::jsonb)
  from bumped b
$$;

-- The news of one payment, as the gateway holds it. Forward only: created, authorized, failed, captured; a later capture beats a failure.
-- Applied whatever has happened to the profile since (the money is real). The same news again changes nothing.
create function app.apply_payment_impl(p_payment jsonb, p_event_id text, p_now timestamptz)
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
  perform 1 from app.applications a where a.id = v_application for update;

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
    insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, razorpay_order_id, razorpay_payment_id)
    values (p.tenant_id, p.application_id, p.payer, p.purpose, p.amount_paise, v_order, v_id)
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
    if v_status = 'captured' then
      v_result := app.capture_payment(p.id, v_method, v_created, v_now);
    elsif array_position(array['created', 'authorized', 'failed'], v_status) > array_position(array['created', 'authorized', 'failed'], p.status) then
      update app.payments set status = v_status, method = v_method, updated_at = v_now where id = p.id;
      v_result := v_status;
    end if;
  end if;
  return jsonb_build_object('status', coalesce(v_result, 'unchanged'), 'payment_id', p.id);
end
$$;

-- The refund pass: queued ones to send and sent ones to ask about. A queued one the gateway has not accepted after a day is a gap. A refund
-- "requested" is R2-M7's and is not looked at.
create function app.claim_refunds_impl(p_limit integer, p_now timestamptz)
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
    select x.id, x.payment_id, x.amount_paise, m.razorpay_payment_id
    from app.refunds x join app.payments m on m.id = x.payment_id
    where x.tenant_id = v_tenant and x.status = 'queued' and m.razorpay_payment_id is not null and x.created_at <= v_now - interval '1 day'
    order by x.created_at, x.id
  loop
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

-- What the gateway said about one refund: sent, processed (the payment reads refunded), failed (final, a gap), or null with a code (try later).
create function app.refund_result_impl(p_refund_id uuid, p_status text, p_gateway_refund_id text, p_code text, p_now timestamptz)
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
  perform 1 from app.applications a where a.id = r.application_id for update;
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
  if p_status = 'processed' then
    update app.payments set status = 'refunded', updated_at = v_now where id = p.id and status in ('captured', 'captured_no_seat', 'duplicate');
  elsif p_status = 'failed' then
    perform app.open_payment_gap('refund_failed', p.razorpay_payment_id, p.id, r.id, null, r.amount_paise);
  end if;
  return jsonb_build_object('status', coalesce(p_status, r.status));
end
$$;

-- ---- the linked parent's due list, from the one rule --------------------------------------------------------------------------
-- From 20261224110000: only fees_due changes. It is what app.fee_due says is due or waits for the student's answer.
create or replace function app.linked_profile_impl(p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l app.leads;
begin
  select x.* into l
  from app.account_holders h
  join app.account_profile_links k on k.account_holder_id = h.id and k.tenant_id = h.tenant_id
  join app.leads x on x.id = k.lead_id and x.tenant_id = k.tenant_id
  where h.id = app.uid() and h.tenant_id = app.tenant_id() and h.deleted_at is null
    and k.lead_id = p_lead_id and not k.owner and k.relation <> 'self' and k.can_pay
    and x.deleted_at is null and x.duplicate_of is null and x.restricted_at is null and x.frozen_at is null and x.erasure_state = 'none'
    and app.is_adult(x.dob_declared, x.dob_verified);
  if not found then
    perform app.audit_denied('linked_profile', 'no_access', 'leads', p_lead_id::text);
    return jsonb_build_object('granted', false, 'code', 'no_access');
  end if;
  return jsonb_build_object(
    'granted', true, 'first_name', l.first_name, 'last_name', l.last_name, 'enquiry_ref', l.enquiry_ref,
    'fees_due', coalesce((
      select jsonb_agg(jsonb_build_object('purpose', x.purpose, 'amount_paise', d.amount_paise, 'due_at', d.due_at) order by d.due_at, x.purpose, a.submitted_at, a.id)
      from app.applications a
      cross join (values ('application_fee'), ('admission_fee')) x(purpose)
      cross join lateral app.fee_due(a.id, x.purpose) d
      where a.lead_id = l.id and a.tenant_id = l.tenant_id and a.deleted_at is null and d.code in ('due', 'answer_first')), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('purpose', m.purpose, 'amount_paise', m.amount_paise, 'status', m.status, 'paid_at', m.captured_at) order by m.captured_at, m.id)
      from app.payments m join app.applications a on a.id = m.application_id
      where a.lead_id = l.id and a.tenant_id = l.tenant_id and m.status in ('captured', 'refunded')), '[]'::jsonb),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'programme', (select jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name)) from app.programmes p where p.id = o.programme_id),
        'status', o.status, 'issued_at', o.created_at, 'expires_at', o.expires_at, 'has_letter', o.letter_key is not null) order by o.created_at, o.id)
      from app.offers o join app.applications a on a.id = o.application_id
      where a.lead_id = l.id and a.tenant_id = l.tenant_id and a.deleted_at is null and o.deleted_at is null), '[]'::jsonb));
end
$$;

-- ---- the api ------------------------------------------------------------------------------------------------------------------

create function api.my_payments(p_lead_id uuid)
returns jsonb language sql security definer set search_path = '' as $$ select app.my_payments_impl(p_lead_id) $$;
create function api.start_payment(p_application_id uuid, p_purpose text)
returns jsonb language sql security definer set search_path = '' as $$ select app.start_payment_impl(p_application_id, p_purpose) $$;
create function api.my_checkout(p_payment_id uuid)
returns jsonb language sql security definer set search_path = '' as $$ select app.my_checkout_impl(p_payment_id) $$;
create function api.svc_attach_order(p_payment_id uuid, p_order_id text)
returns jsonb language sql security definer set search_path = '' as $$ select app.attach_order_impl(p_payment_id, p_order_id) $$;
create function api.svc_store_payment_event(p_event_id text, p_payment_ref text, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.store_payment_event_impl(p_event_id, p_payment_ref, p_now) $$;
create function api.svc_claim_payment_events(p_limit integer default 50, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.claim_payment_events_impl(p_limit, p_now) $$;
create function api.svc_finish_payment_event(p_id uuid, p_code text default null, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.finish_payment_event_impl(p_id, p_code, p_now) $$;
create function api.svc_retry_payment_event(p_id uuid, p_code text default null, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.retry_payment_event_impl(p_id, p_code, p_now) $$;
create function api.svc_apply_payment(p_payment jsonb, p_event_id text default null, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.apply_payment_impl(p_payment, p_event_id, p_now) $$;
create function api.svc_claim_refunds(p_limit integer default 50, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.claim_refunds_impl(p_limit, p_now) $$;
create function api.svc_refund_result(p_refund_id uuid, p_status text, p_gateway_refund_id text default null, p_code text default null, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.refund_result_impl(p_refund_id, p_status, p_gateway_refund_id, p_code, p_now) $$;

do
$$
declare
  f text;
begin
  foreach f in array array[
    'api.my_payments(uuid)', 'api.start_payment(uuid, text)', 'api.my_checkout(uuid)', 'api.svc_attach_order(uuid, text)',
    'api.svc_store_payment_event(text, text, timestamptz)', 'api.svc_claim_payment_events(integer, timestamptz)',
    'api.svc_finish_payment_event(uuid, text, timestamptz)', 'api.svc_retry_payment_event(uuid, text, timestamptz)',
    'api.svc_apply_payment(jsonb, text, timestamptz)', 'api.svc_claim_refunds(integer, timestamptz)',
    'api.svc_refund_result(uuid, text, text, text, timestamptz)'
  ]
  loop
    execute format('alter function %s owner to app_owner', f);
    execute format('revoke all on function %s from public, anon', f);
    if f like 'api.svc\_%' then
      execute format('revoke all on function %s from authenticated', f);
      execute format('grant execute on function %s to service_role', f);
    else
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
end
$$;

revoke all on function
  app.payments_on(), app.error_code(text), app.retry_wait(integer), app.may_pay(uuid), app.fee_due(uuid, text), app.payment_waiting(uuid, text),
  app.payment_captured(uuid), app.capture_payment(uuid, text, timestamptz, timestamptz), app.open_payment_gap(text, text, uuid, uuid, bigint, bigint, uuid),
  app.my_payments_impl(uuid), app.start_payment_impl(uuid, text), app.my_checkout_impl(uuid), app.attach_order_impl(uuid, text),
  app.store_payment_event_impl(text, text, timestamptz), app.claim_payment_events_impl(integer, timestamptz),
  app.finish_payment_event_impl(uuid, text, timestamptz), app.retry_payment_event_impl(uuid, text, timestamptz),
  app.apply_payment_impl(jsonb, text, timestamptz), app.claim_refunds_impl(integer, timestamptz), app.refund_result_impl(uuid, text, text, text, timestamptz)
from public;
grant execute on function
  app.payments_on(), app.error_code(text), app.retry_wait(integer), app.may_pay(uuid), app.fee_due(uuid, text), app.payment_waiting(uuid, text),
  app.payment_captured(uuid), app.capture_payment(uuid, text, timestamptz, timestamptz), app.open_payment_gap(text, text, uuid, uuid, bigint, bigint, uuid),
  app.my_payments_impl(uuid), app.start_payment_impl(uuid, text), app.my_checkout_impl(uuid), app.attach_order_impl(uuid, text),
  app.store_payment_event_impl(text, text, timestamptz), app.claim_payment_events_impl(integer, timestamptz),
  app.finish_payment_event_impl(uuid, text, timestamptz), app.retry_payment_event_impl(uuid, text, timestamptz),
  app.apply_payment_impl(jsonb, text, timestamptz), app.claim_refunds_impl(integer, timestamptz), app.refund_result_impl(uuid, text, text, text, timestamptz)
to app_owner;
