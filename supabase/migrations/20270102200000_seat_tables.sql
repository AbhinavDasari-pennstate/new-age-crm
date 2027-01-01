-- R2-M9: the data of seats and payment races (blueprint 7.17a). The functions follow in 20270102200100.

-- ---- the college's rules --------------------------------------------------------------------------------------------------
-- over_offering is locked off for the pilot: a later migration has to drop the constraint. offer_days is how long a person
-- promoted from the waitlist has to accept and pay.
alter table app.settings
  add column one_seat_per_applicant boolean not null default true,
  add column over_offering boolean not null default false constraint settings_no_over_offering check (not over_offering),
  add column offer_days integer not null default 7 constraint settings_offer_days check (offer_days between 1 and 60);

create function app.one_seat_policy()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select coalesce((select s.one_seat_per_applicant from app.settings s), true) $$;
revoke all on function app.one_seat_policy() from public;
grant execute on function app.one_seat_policy() to app_owner;

-- ---- a seat claim ---------------------------------------------------------------------------------------------------------
-- one_seat keeps what the policy said when the row was made, so switching it off changes only seats given after that.
-- grace_at: the one grace of 15 minutes on a hold. passed_on_at: a released seat that was given on.
alter table app.seat_allocations
  add column one_seat boolean not null default app.one_seat_policy(),
  add column grace_at timestamptz,
  add column passed_on_at timestamptz;
drop index app.seat_allocations_one_held;
drop index app.seat_allocations_one_allocated;
create unique index seat_allocations_one_held on app.seat_allocations (lead_id, intake_id) where status = 'held' and one_seat;
create unique index seat_allocations_one_allocated on app.seat_allocations (lead_id, intake_id) where status = 'allocated' and one_seat;
create index seat_allocations_cell_idx on app.seat_allocations (seat_matrix_id);

-- The offer's seat. An offer with none cannot be paid.
alter table app.offers add column seat_allocation_id uuid references app.seat_allocations (id) on delete set null;
create index offers_seat_idx on app.offers (seat_allocation_id) where seat_allocation_id is not null;

-- ---- money ------------------------------------------------------------------------------------------------------------------
-- offer_id: the offer an admission fee is for. waived_paise: what a waiver settles.
alter table app.payments
  add column offer_id uuid references app.offers (id) on delete set null,
  add column waived_paise bigint not null default 0
    constraint payments_waived check (waived_paise >= 0 and (waived_paise = 0 or method is not distinct from 'waiver'));
create index payments_offer_idx on app.payments (offer_id) where offer_id is not null;
-- One captured payment for each fee, and for the admission fee one for each offer.
drop index app.payments_one_captured;
create unique index payments_one_captured on app.payments (application_id, purpose, coalesce(offer_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where status = 'captured';
drop index app.refunds_one_duplicate;
create unique index refunds_one_duplicate on app.refunds (payment_id) where reason in ('duplicate_capture', 'captured_no_seat');

-- ---- what does not agree --------------------------------------------------------------------------------------------------
alter table app.payment_gaps drop constraint payment_gaps_kind_check;
alter table app.payment_gaps add constraint payment_gaps_kind_check check (kind in ('unknown_payment', 'wrong_amount', 'not_recorded', 'not_at_gateway',
  'refund_unknown', 'refund_late', 'refund_failed', 'not_marked_paid', 'wrong_settlement', 'settlement_late', 'check_failed',
  'seat_over', 'seat_no_payment', 'payment_no_seat', 'seat_twice'));
alter table app.payment_gaps
  add column seat_matrix_id uuid references app.seat_matrix (id) on delete cascade,
  add column application_id uuid references app.applications (id) on delete cascade;
drop index app.payment_gaps_one_open;
create unique index payment_gaps_one_open on app.payment_gaps
  (tenant_id, kind, coalesce(payment_id::text, gateway_payment_id, ''), coalesce(seat_matrix_id::text, ''), coalesce(application_id::text, '')) where closed_at is null;

-- The latest definition (20270101300200) with the two new ids in the key.
drop function app.open_payment_gap(text, text, uuid, uuid, bigint, bigint, uuid);
create function app.open_payment_gap(
  p_kind text, p_gateway_payment_id text, p_payment_id uuid, p_refund_id uuid, p_gateway_paise bigint, p_our_paise bigint, p_check_id uuid default null,
  p_seat_matrix_id uuid default null, p_application_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_id uuid;
begin
  insert into app.payment_gaps (tenant_id, check_id, kind, gateway_payment_id, payment_id, refund_id, gateway_paise, our_paise, seat_matrix_id, application_id)
  select v_tenant, p_check_id, p_kind, p_gateway_payment_id, p_payment_id, p_refund_id, p_gateway_paise, p_our_paise, p_seat_matrix_id, p_application_id
  where not exists (
    select 1 from app.payment_gaps g where g.tenant_id = v_tenant and g.kind = p_kind
      and coalesce(g.payment_id::text, g.gateway_payment_id, '') = coalesce(p_payment_id::text, p_gateway_payment_id, '')
      and g.seat_matrix_id is not distinct from p_seat_matrix_id and g.application_id is not distinct from p_application_id
      and (g.closed_at is null or g.closed_how = 'note'))
  on conflict do nothing
  returning id into v_id;
  if v_id is not null then
    perform app.audit_event('alert', 'payment_gaps', v_id::text, '{}', null, jsonb_build_object('kind', 'payment_gap', 'gap', p_kind));
  end if;
  return v_id;
end
$$;
revoke all on function app.open_payment_gap(text, text, uuid, uuid, bigint, bigint, uuid, uuid, uuid) from public;
grant execute on function app.open_payment_gap(text, text, uuid, uuid, bigint, bigint, uuid, uuid, uuid) to app_owner;
