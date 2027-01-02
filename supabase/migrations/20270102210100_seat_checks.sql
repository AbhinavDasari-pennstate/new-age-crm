-- R2-M9: the nightly check that every seat and every admission payment agree (blueprint 7.17a). What does not is a payment gap with
-- its alert, on the checks page accounts and the director read; a gap that is no longer true closes by itself.

-- One row for each disagreement. A seat given while the one seat rule was off may stand beside another; one given under it may not.
create function app.seat_breaks()
returns table (kind text, seat_matrix_id uuid, application_id uuid, payment_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select 'seat_over', s.id, null::uuid, null::uuid
  from app.seat_matrix s
  where s.tenant_id = app.tenant_id() and app.seats_taken(s.id) > case when s.deleted_at is null then s.sanctioned else 0 end
  union all
  select 'seat_no_payment', r.seat_matrix_id, r.application_id, r.payment_id
  from app.seat_allocations r
  where r.tenant_id = app.tenant_id() and r.status = 'allocated' and not exists (
    select 1 from app.payments m join app.applications a on a.id = m.application_id
    where m.id = r.payment_id and m.purpose = 'admission_fee' and m.status = 'captured' and a.lead_id = r.lead_id and a.intake_id = r.intake_id)
  union all
  -- Money with no seat: captured and used for none the person holds (a payment of a seat given up for an upgrade is still used), or
  -- going back with no refund to show for it. Ten minutes are allowed for what is on its way.
  select 'payment_no_seat', null::uuid, m.application_id, m.id
  from app.payments m
  join app.applications a on a.id = m.application_id
  where m.tenant_id = app.tenant_id() and m.purpose = 'admission_fee' and m.amount_paise > 0 and m.updated_at <= now() - interval '10 minutes'
    and case
      when m.status = 'captured' then not exists (
        select 1 from app.seat_allocations r where r.lead_id = a.lead_id and r.intake_id = a.intake_id and r.payment_id = m.id
          and (r.status = 'allocated' or (r.released_reason = 'upgraded' and exists (
            select 1 from app.seat_allocations h where h.lead_id = a.lead_id and h.intake_id = a.intake_id and h.status = 'allocated'))))
      when m.status in ('captured_no_seat', 'duplicate') then not exists (select 1 from app.refunds f where f.payment_id = m.id)
      else false end
  union all
  select 'seat_twice', null::uuid, min(r.application_id::text)::uuid, null::uuid
  from app.seat_allocations r
  where r.tenant_id = app.tenant_id() and r.status in ('held', 'allocated') and app.one_seat_policy()
  group by r.lead_id, r.intake_id, r.status
  having count(*) > 1 and bool_or(r.one_seat)
$$;

-- Closes what is put right first, then opens what is not: nothing after the first audited write waits for a row. A break on a row that
-- somebody holds is left for the next run.
create function app.check_seats_impl()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform set_config('app.job', 'seats', true);
  update app.payment_gaps g set closed_at = now(), closed_how = 'matched', updated_at = now()
  where g.id in (
    select x.id from app.payment_gaps x
    where x.tenant_id = app.tenant_id() and x.closed_at is null and x.kind in ('seat_over', 'seat_no_payment', 'payment_no_seat', 'seat_twice')
      and not exists (select 1 from app.seat_breaks() b where b.kind = x.kind and b.seat_matrix_id is not distinct from x.seat_matrix_id
        and b.application_id is not distinct from x.application_id and b.payment_id is not distinct from x.payment_id)
    for update skip locked);
  for r in select b.kind, b.seat_matrix_id, b.application_id, b.payment_id, m.amount_paise
    from app.seat_breaks() b left join app.payments m on m.id = b.payment_id
  loop
    continue when r.application_id is not null and not app.seat_rows_free(r.application_id, null, r.payment_id);
    if r.seat_matrix_id is not null then
      perform 1 from app.seat_matrix s where s.id = r.seat_matrix_id for key share skip locked;
      continue when not found;
    end if;
    perform app.open_payment_gap(r.kind, null, r.payment_id, null, null, case when r.kind = 'payment_no_seat' then r.amount_paise end, null,
      r.seat_matrix_id, r.application_id);
  end loop;
  return (select count(*)::integer from app.payment_gaps g
    where g.tenant_id = app.tenant_id() and g.closed_at is null and g.kind in ('seat_over', 'seat_no_payment', 'payment_no_seat', 'seat_twice'));
end
$$;

-- One gap as the page reads it. The latest definition (20270101320100) with the seat kinds: the application's number by the same rule
-- (a live profile only), and for a cell over its seats the programme and year alone. Accounts reads this page and must not learn how
-- many of a category were taken, so no category, quota or count is here.
create or replace function app.gap_item(g app.payment_gaps)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', g.id, 'kind', g.kind, 'gateway_payment_id', g.gateway_payment_id, 'payment_id', x.payment_id,
    'application_number', case when g.application_id is null then x.application_number
      else (select a.application_number from app.applications a where a.id = g.application_id and app.payer_profile_live(a.lead_id)) end,
    'gateway_paise', g.gateway_paise, 'our_paise', g.our_paise, 'found_at', g.found_at)
    || case when g.kind = 'seat_over' then coalesce((
         select jsonb_build_object('programme', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name)), 'academic_year', i.academic_year)
         from app.seat_matrix s join app.programmes p on p.id = s.programme_id join app.intakes i on i.id = s.intake_id
         where s.id = g.seat_matrix_id), '{}'::jsonb) else '{}'::jsonb end
  from (select 1) one
  left join lateral (
    select m.id as payment_id, a.application_number from app.payments m
    join app.applications a on a.id = m.application_id
    where m.id = g.payment_id and app.payer_profile_live(a.lead_id)
  ) x on true
$$;

-- It gives way to a person, as the minute job does; the worker asks again a minute later.
create function api.svc_check_seats()
returns integer language sql security definer set search_path = '' set lock_timeout = '200ms' as $$ select app.check_seats_impl() $$;
alter function api.svc_check_seats() owner to app_owner;
revoke all on function api.svc_check_seats() from public, anon, authenticated;
grant execute on function api.svc_check_seats() to service_role;

revoke all on function app.seat_breaks(), app.check_seats_impl() from public;
grant execute on function app.seat_breaks(), app.check_seats_impl() to app_owner;
