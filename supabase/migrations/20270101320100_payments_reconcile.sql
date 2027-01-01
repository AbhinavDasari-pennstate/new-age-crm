-- R2-M6 T2: the nightly check (blueprint 7.17a, 7.34, C-11). The worker asks which days are due, reads the gateway's list and settlements (the
-- kept keys only), applies what the webhook missed through api.svc_apply_payment, then hands everything to one comparing call. What still does
-- not agree is a gap the accounts officer and the director read. Running a day again changes nothing.

alter table app.payment_gaps drop constraint payment_gaps_kind_check;
alter table app.payment_gaps add constraint payment_gaps_kind_check check (kind in ('unknown_payment', 'wrong_amount', 'not_recorded', 'not_at_gateway',
  'refund_unknown', 'refund_late', 'refund_failed', 'not_marked_paid', 'wrong_settlement', 'settlement_late', 'check_failed'));
-- The failed tries of one night.
alter table app.payment_checks add column tries integer not null default 0;

-- The days still to check, from two o'clock in India for the day before: each finished day with no check done, from the first day a check was
-- ever recorded (with none yet, yesterday), oldest first, at most seven an answer, never before the first online order. A day that failed
-- stays due until it is checked, whatever passed after it.
create function app.reconcile_due_impl(p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_local timestamp := v_now at time zone 'Asia/Kolkata';
  v_last date;
  v_first date;
  v_from date;
  v_on boolean;
begin
  v_on := app.payments_on() or exists (select 1 from app.payments m where m.tenant_id = app.tenant_id() and m.channel = 'online'
    and m.razorpay_order_id is not null and m.created_at >= v_now - interval '30 days');
  select (min(m.created_at) at time zone 'Asia/Kolkata')::date into v_first from app.payments m
  where m.tenant_id = app.tenant_id() and m.channel = 'online' and m.razorpay_order_id is not null;
  v_last := v_local::date - case when v_local::time >= time '02:00' then 1 else 2 end;
  v_from := greatest(v_first, coalesce((select min(c.day) from app.payment_checks c where c.tenant_id = app.tenant_id()), v_last));
  return jsonb_build_object('on', v_on, 'days', case when v_on and v_first is not null then coalesce(
    (select jsonb_agg(x.day order by x.day) from (
      select d::date as day from generate_series(v_from, v_last, interval '1 day') d
      where not exists (select 1 from app.payment_checks c where c.tenant_id = app.tenant_id() and c.day = d::date and c.status = 'done')
      order by 1 limit 7) x), '[]'::jsonb) else '[]'::jsonb end);
end
$$;

-- What the gateway may send: the same keys app.apply_payment_impl takes (an order may be missing), and the settlement's five.
create function app.check_gateway_data(p_rows jsonb, p_settlements jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or p_settlements is null or jsonb_typeof(p_settlements) <> 'array'
     or exists (select 1 from jsonb_array_elements(p_rows) r where jsonb_typeof(r) <> 'object'
       or exists (select 1 from jsonb_object_keys(r) k where k not in ('id', 'order_id', 'amount', 'currency', 'status', 'method', 'captured', 'amount_refunded', 'created_at'))
       or coalesce(jsonb_typeof(r -> 'id'), '') <> 'string' or coalesce(r ->> 'amount', '') !~ '^[0-9]{1,15}$' or coalesce(r ->> 'created_at', '') !~ '^[0-9]{1,12}$'
       or coalesce(r ->> 'amount_refunded', '0') !~ '^[0-9]{1,15}$')
     or exists (select 1 from jsonb_array_elements(p_settlements) s where jsonb_typeof(s) <> 'object'
       or exists (select 1 from jsonb_object_keys(s) k where k not in ('type', 'payment_ref', 'amount_paise', 'settled_at', 'settlement_id'))
       or coalesce(s ->> 'type', '') not in ('payment', 'refund') or coalesce(jsonb_typeof(s -> 'payment_ref'), '') <> 'string'
       or coalesce(s ->> 'amount_paise', '') !~ '^[0-9]{1,15}$' or coalesce(s ->> 'settled_at', '') !~ '^[0-9]{1,12}$' or length(coalesce(s ->> 'settlement_id', '')) not between 1 and 100) then
    raise exception 'bad gateway data' using errcode = '22023';
  end if;
end
$$;

-- A payment the gateway gave back without ever capturing it took no money: it reads as failed, with nothing returned.
create function app.gateway_rows(p_rows jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(case when r ->> 'status' = 'refunded' and r ->> 'captured' is distinct from 'true'
      then r || '{"status": "failed", "amount_refunded": 0}' else r end order by n), '[]'::jsonb)
  from jsonb_array_elements(p_rows) with ordinality x(r, n)
$$;

-- Do we hold this gateway payment as captured or later?
create function app.holds_captured(p_ref text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.payments m where m.tenant_id = app.tenant_id() and m.razorpay_payment_id = p_ref and m.status in ('captured', 'captured_no_seat', 'duplicate', 'refunded'))
$$;

create function app.our_order(p_order text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.payments m where m.tenant_id = app.tenant_id() and m.channel = 'online' and m.razorpay_order_id = p_order)
$$;

-- Read only: the captures of the gateway whose news we have not taken in and whose order is ours.
create function app.reconcile_missing_impl(p_rows jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.check_gateway_data(p_rows, '[]'::jsonb);
  p_rows := app.gateway_rows(p_rows);
  return coalesce((select jsonb_agg(distinct r ->> 'id') from jsonb_array_elements(p_rows) r
    where r ->> 'status' in ('captured', 'refunded') and app.our_order(r ->> 'order_id') and not app.holds_captured(r ->> 'id')), '[]'::jsonb);
end
$$;

-- p_rows: the gateway's payments made from three days before the day to its end (a late one can come three days on). p_settlements: the
-- payment and refund items of the day and the day before. The counts are of p_day alone.
create function app.reconcile_impl(p_day date, p_rows jsonb, p_settlements jsonb, p_recovered integer, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_now timestamptz := coalesce(p_now, now());
  v_start timestamptz := p_day::timestamp at time zone 'Asia/Kolkata';
  v_end timestamptz := (p_day + 1)::timestamp at time zone 'Asia/Kolkata';
  v_window timestamptz := (p_day - 3)::timestamp at time zone 'Asia/Kolkata';
  v_check uuid;
  v_gateway_count integer;
  v_gateway_paise bigint;
  v_our_count integer;
  v_our_paise bigint;
  v_opened integer := 0;
  v_open integer;
  r record;
begin
  if p_day is null then
    raise exception 'a day is needed' using errcode = '22023';
  end if;
  perform app.check_gateway_data(p_rows, p_settlements);
  p_rows := app.gateway_rows(p_rows);
  perform set_config('app.job', 'reconcile', true);

  -- The settlement on our payments, once. updated_at stays: app.payment_waiting reads it as the time of an authorisation.
  update app.payments m set settled_at = s.at, settlement_id = s.id
  from (select distinct on (x.payment_ref) x.payment_ref, to_timestamp(x.settled_at) as at, x.settlement_id as id
        from jsonb_to_recordset(p_settlements) x(type text, payment_ref text, settled_at bigint, settlement_id text) where x.type = 'payment' order by x.payment_ref, x.settled_at) s
  where m.tenant_id = v_tenant and m.channel = 'online' and m.razorpay_payment_id = s.payment_ref and m.settled_at is null;

  -- The gateway gives back by itself what nobody captured within three days, and no event says so: from then on it is a failed try, as
  -- app.payment_waiting has it. A capture that still comes is taken as after any failed try.
  update app.payments m set status = 'failed', updated_at = v_now
  where m.tenant_id = v_tenant and m.channel = 'online' and m.status = 'authorized' and m.updated_at <= v_now - interval '3 days';

  select count(*), coalesce(sum(g.amount), 0) into v_gateway_count, v_gateway_paise
  -- distinct: a list read page by page can name a payment twice.
  from (select distinct on (x.id) x.* from jsonb_to_recordset(p_rows) x(id text, amount bigint, status text, created_at bigint) order by x.id) g
  where g.status in ('captured', 'refunded') and to_timestamp(g.created_at) >= v_start and to_timestamp(g.created_at) < v_end;
  select count(*), coalesce(sum(m.amount_paise), 0) into v_our_count, v_our_paise from app.payments m
  where m.tenant_id = v_tenant and m.channel = 'online' and m.status in ('captured', 'captured_no_seat', 'duplicate', 'refunded') and m.captured_at >= v_start and m.captured_at < v_end;

  insert into app.payment_checks (tenant_id, day, window_from, started_at, finished_at, status, gateway_count, gateway_paise, our_count, our_paise, recovered)
  values (v_tenant, p_day, v_window, v_now, v_now, 'done', v_gateway_count, v_gateway_paise, v_our_count, v_our_paise, coalesce(p_recovered, 0))
  on conflict (tenant_id, day) do update set
    window_from = excluded.window_from, finished_at = case when app.payment_checks.status = 'done' then app.payment_checks.finished_at else excluded.finished_at end,
    status = 'done', gateway_count = excluded.gateway_count, gateway_paise = excluded.gateway_paise, our_count = excluded.our_count, our_paise = excluded.our_paise,
    recovered = greatest(app.payment_checks.recovered, excluded.recovered), last_error = null
  returning id into v_check;

  -- What agrees now is closed as matched. A gap that needs the gateway's word (amount, missing there, settled amount) closes only on that word,
  -- and a night that could not be checked only when that day is.
  update app.payment_gaps g set closed_at = v_now, closed_how = 'matched', updated_at = v_now
  where g.tenant_id = v_tenant and g.closed_at is null and case g.kind
    when 'unknown_payment' then app.holds_captured(g.gateway_payment_id)
    when 'not_recorded' then app.holds_captured(g.gateway_payment_id)
    when 'not_marked_paid' then app.holds_captured(g.gateway_payment_id)
    when 'not_at_gateway' then exists (select 1 from jsonb_to_recordset(p_rows) x(id text, status text)
      where x.id = g.gateway_payment_id and x.status in ('captured', 'refunded'))
    when 'wrong_amount' then exists (select 1 from jsonb_to_recordset(p_rows) x(id text, amount bigint, currency text)
      join app.payments m on m.id = g.payment_id where x.id = g.gateway_payment_id and x.amount = m.amount_paise and upper(x.currency) = 'INR')
    when 'refund_unknown' then exists (select 1 from app.refunds f where f.payment_id = g.payment_id)
    when 'refund_late' then not exists (select 1 from app.refunds f where f.payment_id = g.payment_id and f.status in ('queued', 'sent'))
    when 'refund_failed' then exists (select 1 from app.payments m where m.id = g.payment_id and m.status = 'refunded')
    when 'wrong_settlement' then exists (select 1 from jsonb_to_recordset(p_settlements) x(type text, payment_ref text, amount_paise bigint)
      where x.payment_ref = g.gateway_payment_id and x.amount_paise = g.our_paise)
    when 'settlement_late' then exists (select 1 from app.payments m where m.id = g.payment_id and (m.settled_at is not null or m.status = 'refunded'))
    when 'check_failed' then g.gateway_payment_id = p_day::text end;

  -- Captured at the gateway: not ours, another amount, or not captured here. The row compared is the one app.apply_payment_impl would take.
  for r in
    select x.id, x.amount, app.our_order(x.order_id) as ours, t.id as payment_id, t.amount_paise, t.by_id
    from jsonb_to_recordset(p_rows) x(id text, order_id text, amount bigint, currency text, status text)
    left join lateral (
      select m.id, m.amount_paise, m.razorpay_payment_id is not distinct from x.id as by_id from app.payments m
      where m.tenant_id = v_tenant and (m.razorpay_payment_id = x.id or (m.channel = 'online' and m.razorpay_order_id = x.order_id))
      order by (m.razorpay_payment_id is not distinct from x.id) desc, (m.razorpay_payment_id is null) desc, m.created_at desc, m.id limit 1
    ) t on true
    where x.status in ('captured', 'refunded')
  loop
    if r.payment_id is null then
      v_opened := v_opened + (app.open_payment_gap('unknown_payment', r.id, null, null, r.amount, null, v_check) is not null)::integer;
    elsif r.amount <> r.amount_paise then
      v_opened := v_opened + (app.open_payment_gap('wrong_amount', r.id, r.payment_id, null, r.amount, r.amount_paise, v_check) is not null)::integer;
    elsif not app.holds_captured(r.id) then
      v_opened := v_opened + (app.open_payment_gap('not_recorded', r.id, case when r.by_id then r.payment_id end, null, r.amount, r.amount_paise, v_check) is not null)::integer;
    end if;
  end loop;

  -- The rest, each a row of (kind, gateway id, payment, refund, gateway's paise, ours).
  for r in
    with g as (
      select x.id, x.status, x.amount_refunded from jsonb_to_recordset(p_rows) x(id text, status text, amount_refunded bigint)
    ), s as (
      select x.type, x.payment_ref, x.amount_paise from jsonb_to_recordset(p_settlements) x(type text, payment_ref text, amount_paise bigint)
    ), ours as (
      select * from app.payments m where m.tenant_id = v_tenant and m.channel = 'online' and m.razorpay_payment_id is not null
    )
    select 'not_at_gateway' as kind, m.razorpay_payment_id as ref, m.id as payment_id, null::uuid as refund_id, null::bigint as gateway_paise, m.amount_paise as our_paise
    from ours m
    where m.status in ('captured', 'captured_no_seat', 'duplicate', 'refunded') and m.captured_at >= v_window and m.captured_at < v_end
      and not exists (select 1 from g where g.id = m.razorpay_payment_id and g.status in ('captured', 'refunded'))
    union all
    select 'refund_unknown', m.razorpay_payment_id, m.id, null, k.paise, m.amount_paise
    from ours m
    join (select g.id as ref, g.amount_refunded as paise from g where coalesce(g.amount_refunded, 0) > 0
          union select s.payment_ref, s.amount_paise from s where s.type = 'refund') k on k.ref = m.razorpay_payment_id
    where not exists (select 1 from app.refunds f where f.payment_id = m.id)
    union all
    select 'not_marked_paid', s.payment_ref, m.id, null, s.amount_paise, m.amount_paise
    from s left join ours m on m.razorpay_payment_id = s.payment_ref
    where s.type = 'payment' and not app.holds_captured(s.payment_ref)
    union all
    select 'wrong_settlement', m.razorpay_payment_id, m.id, null, s.amount_paise, m.amount_paise
    from s join ours m on m.razorpay_payment_id = s.payment_ref
    where app.holds_captured(s.payment_ref) and case when s.type = 'payment' then s.amount_paise <> m.amount_paise
      else exists (select 1 from app.refunds f where f.payment_id = m.id) and not exists (select 1 from app.refunds f where f.payment_id = m.id and f.amount_paise = s.amount_paise) end
    union all
    -- Measured from the end of the day checked, so a night caught up later reads the same.
    select 'settlement_late', m.razorpay_payment_id, m.id, null, null, m.amount_paise
    from ours m
    where m.status in ('captured', 'captured_no_seat', 'duplicate') and m.settled_at is null and m.captured_at < v_end - interval '10 days'
      and not exists (select 1 from app.refunds f where f.payment_id = m.id and f.status = 'processed')
    union all
    select 'refund_late', m.razorpay_payment_id, m.id, f.id, null, f.amount_paise
    from ours m join app.refunds f on f.payment_id = m.id
    where f.status in ('queued', 'sent') and f.created_at < v_now - interval '10 days'
  loop
    v_opened := v_opened + (app.open_payment_gap(r.kind, r.ref, r.payment_id, r.refund_id, r.gateway_paise, r.our_paise, v_check) is not null)::integer;
  end loop;

  update app.payment_checks set gaps = gaps + v_opened where id = v_check and v_opened > 0;
  select count(*) into v_open from app.payment_gaps g where g.tenant_id = v_tenant and g.closed_at is null;
  perform app.audit_event('privileged_read', 'payment_checks', v_check::text, '{}', null, jsonb_build_object('kind', 'reconcile', 'day', p_day,
    'gateway_count', v_gateway_count, 'our_count', v_our_count, 'recovered', coalesce(p_recovered, 0), 'opened', v_opened, 'open', v_open));
  return jsonb_build_object('status', 'done', 'day', p_day, 'gateway_count', v_gateway_count, 'our_count', v_our_count, 'opened', v_opened, 'open', v_open);
end
$$;

-- A night that could not be checked. The third failure for one day opens check_failed, which a good run of that day closes. The gap is keyed
-- by the day, so one a person closed does not silence the next night.
create function app.reconcile_failed_impl(p_day date, p_code text, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_now timestamptz := coalesce(p_now, now());
  c app.payment_checks;
  v_id uuid;
begin
  if p_day is null then
    raise exception 'a day is needed' using errcode = '22023';
  end if;
  perform set_config('app.job', 'reconcile', true);
  insert into app.payment_checks (tenant_id, day, started_at, status, last_error, tries)
  values (v_tenant, p_day, v_now, 'failed', app.error_code(p_code), 1)
  on conflict (tenant_id, day) do update set tries = app.payment_checks.tries + 1, last_error = excluded.last_error, status = 'failed'
    where app.payment_checks.status is distinct from 'done'
  returning * into c;
  if c.id is null then
    return jsonb_build_object('status', 'done');
  end if;
  if c.tries = 3 then
    insert into app.payment_gaps (tenant_id, check_id, kind, gateway_payment_id, found_at) values (v_tenant, c.id, 'check_failed', p_day::text, v_now)
    on conflict do nothing returning id into v_id;
    if v_id is not null then
      perform app.audit_event('alert', 'payment_gaps', v_id::text, '{}', null, jsonb_build_object('kind', 'payment_gap', 'gap', 'check_failed'));
    end if;
  end if;
  return jsonb_build_object('status', 'noted');
end
$$;

-- ---- who reads the night, and closing by hand ----------------------------------------------------------------------------------

-- One gap as the page reads it. A restricted, frozen or removed profile gives no number and no payment here; the money still shows.
create function app.gap_item(g app.payment_gaps)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', g.id, 'kind', g.kind, 'gateway_payment_id', g.gateway_payment_id, 'payment_id', x.payment_id,
    'application_number', x.application_number, 'gateway_paise', g.gateway_paise, 'our_paise', g.our_paise, 'found_at', g.found_at)
  from (select 1) one
  left join lateral (
    select m.id as payment_id, a.application_number from app.payments m
    join app.applications a on a.id = m.application_id
    where m.id = g.payment_id and app.payer_profile_live(a.lead_id)
  ) x on true
$$;

create function app.payment_checks_impl()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
begin
  if not app.is_staff() or not app.can_wide('payment.view') then
    v_code := 'no_access';
  elsif not app.mfa_ok() then
    v_code := 'mfa_required';
  end if;
  if v_code is not null then
    perform app.audit_denied('payment_checks', v_code, 'payment_checks');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  return jsonb_build_object('granted', true, 'code', 'ok',
    'checks', coalesce((
      select jsonb_agg(jsonb_build_object('day', c.day, 'status', c.status, 'started_at', c.started_at, 'finished_at', c.finished_at,
        'gateway_count', c.gateway_count, 'gateway_paise', c.gateway_paise, 'our_count', c.our_count, 'our_paise', c.our_paise,
        'recovered', c.recovered, 'gaps', c.gaps, 'last_error', c.last_error) order by c.day desc)
      from (select * from app.payment_checks x where x.tenant_id = app.tenant_id() order by x.day desc limit 14) c), '[]'::jsonb),
    'open', coalesce((
      select jsonb_agg(app.gap_item(g) order by g.found_at, g.id) from app.payment_gaps g where g.tenant_id = app.tenant_id() and g.closed_at is null), '[]'::jsonb),
    'closed', coalesce((
      select jsonb_agg(app.gap_item(g) || jsonb_build_object('closed_at', g.closed_at, 'closed_how', g.closed_how,
        'closed_by', app.staff_display_name(g.closed_by), 'close_note', g.close_note) order by g.closed_at desc, g.id)
      from app.payment_gaps g where g.tenant_id = app.tenant_id() and g.closed_at >= now() - interval '30 days'), '[]'::jsonb));
end
$$;

create function app.close_payment_gap_impl(p_id uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_note text := btrim(coalesce(p_note, ''));
  g app.payment_gaps;
begin
  if not app.is_staff() or not (app.staff_holds(app.uid(), 'payment.record') or app.staff_holds(app.uid(), 'payment.check')) then
    v_code := 'no_access';
  elsif not app.mfa_ok() then
    v_code := 'mfa_required';
  elsif length(v_note) not between 3 and 200 or app.contains_aadhaar(v_note) then
    v_code := 'bad_input';
  else
    select * into g from app.payment_gaps x where x.id = p_id and x.tenant_id = app.tenant_id() for update;
    v_code := case when not found then 'not_found' when g.closed_at is not null then 'already_closed' end;
  end if;
  if v_code is not null then
    perform app.audit_denied('payment_gap', v_code, 'payment_gaps', p_id::text);
    return jsonb_build_object('status', v_code);
  end if;
  update app.payment_gaps set closed_at = now(), closed_by = app.uid(), closed_how = 'note', close_note = v_note, updated_at = now() where id = g.id;
  return jsonb_build_object('status', 'closed');
end
$$;

-- ---- the api ------------------------------------------------------------------------------------------------------------------

create function api.svc_reconcile_due(p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.reconcile_due_impl(p_now) $$;
create function api.svc_reconcile_missing(p_rows jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$ select app.reconcile_missing_impl(p_rows) $$;
create function api.svc_reconcile(p_day date, p_rows jsonb, p_settlements jsonb, p_recovered integer default 0, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.reconcile_impl(p_day, p_rows, p_settlements, p_recovered, p_now) $$;
create function api.svc_reconcile_failed(p_day date, p_code text, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.reconcile_failed_impl(p_day, p_code, p_now) $$;
create function api.payment_checks()
returns jsonb language sql security definer set search_path = '' as $$ select app.payment_checks_impl() $$;
create function api.close_payment_gap(p_id uuid, p_note text)
returns jsonb language sql security definer set search_path = '' as $$ select app.close_payment_gap_impl(p_id, p_note) $$;

do
$$
declare
  f text;
begin
  foreach f in array array[
    'api.svc_reconcile_due(timestamptz)', 'api.svc_reconcile_missing(jsonb)', 'api.svc_reconcile(date, jsonb, jsonb, integer, timestamptz)',
    'api.svc_reconcile_failed(date, text, timestamptz)', 'api.payment_checks()', 'api.close_payment_gap(uuid, text)'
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
  app.reconcile_due_impl(timestamptz), app.check_gateway_data(jsonb, jsonb), app.gateway_rows(jsonb), app.holds_captured(text), app.our_order(text), app.reconcile_missing_impl(jsonb),
  app.reconcile_impl(date, jsonb, jsonb, integer, timestamptz), app.reconcile_failed_impl(date, text, timestamptz), app.gap_item(app.payment_gaps),
  app.payment_checks_impl(), app.close_payment_gap_impl(uuid, text)
from public;
grant execute on function
  app.reconcile_due_impl(timestamptz), app.check_gateway_data(jsonb, jsonb), app.gateway_rows(jsonb), app.holds_captured(text), app.our_order(text), app.reconcile_missing_impl(jsonb),
  app.reconcile_impl(date, jsonb, jsonb, integer, timestamptz), app.reconcile_failed_impl(date, text, timestamptz), app.gap_item(app.payment_gaps),
  app.payment_checks_impl(), app.close_payment_gap_impl(uuid, text)
to app_owner;
