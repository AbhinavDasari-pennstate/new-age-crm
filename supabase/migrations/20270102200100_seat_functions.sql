-- R2-M9: seats (blueprint 7.17a). The only record of a seat is app.seat_allocations; a cell has left what it sanctioned minus its Held
-- and Allocated rows, whatever an application's status says. Nothing here is called from outside but api.svc_expire_holds and the
-- functions that read and save the Seat Matrix.
--
-- Lock order, every path that changes a seat (app.seat_lock does 1 to 3):
--   1. the caller's own application row, "for no key update": publishing a merit list holds the audit lock and takes a key share on
--      applications, so "for update" here would deadlock with it
--   2. the person (lead and intake), an advisory lock
--   3. the cells, in id order, "for no key update": saving a merit draft holds the audit lock and takes a key share on cells
--   4. the first audited write, which takes the one audit chain lock and holds it to commit
--   5. after 4 nothing waits for 1 to 3 of anybody else. What touches another row or person after 4 tries and gives way.
-- Every read after a lock is its own statement of a volatile function, so it sees what the other transaction committed.

-- ---- small reads ------------------------------------------------------------------------------------------------------------

create function app.seat_person_key(p_lead_id uuid, p_intake_id uuid)
returns bigint
language sql
immutable
set search_path = ''
as $$ select hashtextextended('seat:' || p_lead_id::text || ':' || p_intake_id::text, 0) $$;

create function app.admission_fee(p_intake_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(f.amount_paise), 0)::bigint
  from app.intakes i
  join app.fee_schedules s on s.id = i.fee_schedule_id and s.deleted_at is null
  join app.fee_items f on f.fee_schedule_id = s.id and f.deleted_at is null and f.kind = 'admission_fee'
  where i.id = p_intake_id and i.tenant_id = app.tenant_id()
$$;

create function app.seats_taken(p_cell uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from app.seat_allocations r
  where r.seat_matrix_id = p_cell and r.tenant_id = app.tenant_id() and r.status in ('held', 'allocated')
$$;

create function app.seats_left(p_cell uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select case when s.deleted_at is not null then 0 else s.sanctioned - app.seats_taken(s.id) end
    from app.seat_matrix s where s.id = p_cell and s.tenant_id = app.tenant_id()), 0)
$$;

-- Published winners of a cell who have had no row in it yet. Only promotion and "fewer seats" look at this. A profile that is being erased or
-- is frozen is owed nothing: neither is ever lifted, and it can be offered no seat (app.seat_open).
create function app.seats_owed(p_cell uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from app.merit_list_entries e
  join app.merit_lists l on l.id = e.merit_list_id and l.tenant_id = e.tenant_id
  join app.applications a on a.id = e.application_id and a.tenant_id = e.tenant_id
  join app.leads p on p.id = a.lead_id and p.tenant_id = a.tenant_id
  where e.seat_matrix_id = p_cell and e.tenant_id = app.tenant_id() and l.published_at is not null and l.deleted_at is null
    and a.deleted_at is null and a.status not in ('withdrawn', 'rejected') and p.deleted_at is null and p.erasure_state = 'none'
    and not exists (select 1 from app.seat_allocations r where r.application_id = e.application_id and r.seat_matrix_id = p_cell)
$$;

-- A draft, withdrawn, rejected or deleted application, or a profile that is not live, is offered nothing.
create function app.seat_open(p_application_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.applications a
    join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
    where a.id = p_application_id and a.tenant_id = app.tenant_id() and a.deleted_at is null and a.status not in ('draft', 'withdrawn', 'rejected')
      and l.deleted_at is null and l.restricted_at is null and l.frozen_at is null and l.duplicate_of is null and l.erasure_state = 'none')
$$;

create function app.seat_round(p_programme_id uuid, p_intake_id uuid, p_quota text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(max(l.round), 1) from app.merit_lists l
  where l.tenant_id = app.tenant_id() and l.programme_id = p_programme_id and l.intake_id = p_intake_id and l.quota = p_quota
    and l.published_at is not null and l.deleted_at is null
$$;

-- ---- locks ------------------------------------------------------------------------------------------------------------------

-- Steps 1 to 3: the application, its person, and every cell the person has or had a row in.
create function app.seat_lock(p_application_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a app.applications;
begin
  select * into a from app.applications x where x.id = p_application_id and x.tenant_id = app.tenant_id() for no key update;
  if not found then
    return;
  end if;
  perform pg_advisory_xact_lock(app.seat_person_key(a.lead_id, a.intake_id));
  perform 1 from app.seat_matrix s
  where s.tenant_id = a.tenant_id and s.id in (select r.seat_matrix_id from app.seat_allocations r where r.lead_id = a.lead_id and r.intake_id = a.intake_id)
  order by s.id for no key update;
end
$$;

-- What a write that names another row will key share lock: the application, its profile, its intake, the programme and the payment.
-- False means somebody holds one of them and the caller gives way.
create function app.seat_rows_free(p_application_id uuid, p_programme_id uuid default null, p_payment_id uuid default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform 1 from app.applications a where a.id = p_application_id for key share nowait;
    perform 1 from app.leads l where l.id = (select a.lead_id from app.applications a where a.id = p_application_id) for key share nowait;
    perform 1 from app.intakes i where i.id = (select a.intake_id from app.applications a where a.id = p_application_id) for key share nowait;
    perform 1 from app.programmes p where p.id = p_programme_id for key share nowait;
    perform 1 from app.payments m where m.id = p_payment_id for key share nowait;
  exception when lock_not_available then
    return false;
  end;
  return true;
end
$$;

-- ---- releasing --------------------------------------------------------------------------------------------------------------

-- One Held or Allocated row given up; the caller holds its cell. The offer on it closes, and the person leaves the queue the seat came
-- from (all their queues when they withdraw), or the same seat would come straight back to them. An upgrade keeps the queues.
create function app.release_row(p_allocation_id uuid, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  r app.seat_allocations;
begin
  update app.seat_allocations x set status = 'released', released_at = now(), released_reason = p_reason, updated_at = now()
  where x.id = p_allocation_id and x.tenant_id = app.tenant_id() and x.status in ('held', 'allocated')
  returning x.* into r;
  if not found then
    return false;
  end if;
  update app.offers o set updated_at = now(),
    status = case when p_reason in ('expired', 'lapsed') then 'lapsed' when p_reason = 'declined' then 'declined' else 'withdrawn' end
  where o.seat_allocation_id = r.id and o.tenant_id = r.tenant_id and o.status in ('issued', 'accepted');
  if p_reason <> 'upgraded' then
    update app.waitlist_entries w set promoted_at = now(), updated_at = now()
    from app.seat_matrix c
    where c.id = r.seat_matrix_id and w.application_id = r.application_id and w.tenant_id = r.tenant_id and w.promoted_at is null
      and (p_reason in ('withdrawn', 'cancelled') or (w.programme_id = c.programme_id and w.quota = c.quota and w.category = c.category));
  end if;
  return true;
end
$$;

-- ---- the waitlist -----------------------------------------------------------------------------------------------------------

-- On the queue of a cell's category. Somebody already waiting stays where they are; losing the last seat puts them first.
create function app.seat_enqueue(p_application_id uuid, p_cell uuid, p_reason text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into app.waitlist_entries as w (tenant_id, programme_id, intake_id, quota, round, category, application_id, position, reason)
  select c.tenant_id, c.programme_id, c.intake_id, c.quota, r.round, c.category, p_application_id,
    coalesce((select max(x.position) from app.waitlist_entries x where x.tenant_id = c.tenant_id and x.programme_id = c.programme_id
      and x.intake_id = c.intake_id and x.quota = c.quota and x.round = r.round and x.category = c.category), 0) + 1,
    p_reason
  from app.seat_matrix c
  cross join lateral (select app.seat_round(c.programme_id, c.intake_id, c.quota) as round) r
  where c.id = p_cell and c.tenant_id = app.tenant_id()
  on conflict (application_id, intake_id, programme_id, quota, round, category) do update
    set promoted_at = null, updated_at = now(), reason = case when excluded.reason = 'lost_last_seat' then excluded.reason else w.reason end,
      position = case when excluded.reason = 'lost_last_seat' then excluded.position else w.position end
    where w.promoted_at is not null or (excluded.reason = 'lost_last_seat' and w.reason <> 'lost_last_seat')
$$;

-- Has this application a confirmed seat in this programme, or in one it puts higher?
create function app.seat_settled(p_application_id uuid, p_programme_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.seat_allocations r
    join app.seat_matrix s on s.id = r.seat_matrix_id
    join app.applications a on a.id = r.application_id
    where r.application_id = p_application_id and r.tenant_id = app.tenant_id() and r.status = 'allocated'
      and array_position(a.programme_ids, s.programme_id) <= array_position(a.programme_ids, p_programme_id))
$$;

-- Who waits in one category's queue, in order: those who lost the last seat, then by rank on the published list. With p_horizontal,
-- only the people that seat is for (defence: nobody, no form field says it). Somebody with a confirmed seat as good does not wait any more,
-- or the seat would never pass to the next category; somebody who only holds one does, because that hold may still run out.
create function app.seat_waiting(p_programme_id uuid, p_intake_id uuid, p_quota text, p_round integer, p_category text, p_horizontal text)
returns table (entry_id uuid, application_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select w.id, w.application_id
  from app.waitlist_entries w
  join app.applications a on a.id = w.application_id and a.tenant_id = w.tenant_id
  left join lateral (
    select e.rank_overall from app.merit_lists l
    join app.merit_list_entries e on e.merit_list_id = l.id and e.application_id = w.application_id
    where l.tenant_id = w.tenant_id and l.programme_id = w.programme_id and l.intake_id = w.intake_id and l.quota = w.quota and l.round = w.round
      and l.published_at is not null and l.deleted_at is null and e.rank_overall is not null
    order by e.rank_overall limit 1
  ) k on true
  where w.tenant_id = app.tenant_id() and w.programme_id = p_programme_id and w.intake_id = p_intake_id and w.quota = p_quota
    and w.round = p_round and w.category = p_category and w.promoted_at is null and app.seat_open(w.application_id) and not app.seat_settled(w.application_id, p_programme_id)
    and case p_horizontal
      when 'women' then exists (select 1 from app.applicants g where g.lead_id = a.lead_id and g.tenant_id = w.tenant_id and g.gender = 'female')
      when 'pwd' then exists (select 1 from app.documents d where d.tenant_id = w.tenant_id and d.application_id = a.id and d.doc_type = 'pwd_certificate'
        and d.deleted_at is null and d.scan_status = 'clean' and d.verification_status = 'verified')
      when 'defence' then false
      else true end
  order by (w.reason <> 'lost_last_seat'), case when w.reason = 'lost_last_seat' then w.position end, k.rank_overall nulls last, w.position, w.id
$$;

-- The queue a free seat of a cell is offered to. A women or disability seat goes to somebody it is for; with nobody, and the rule, to
-- its category. A category nobody waits for passes, by rule, to the next.
create function app.seat_queue(p_cell uuid, p_round integer, p_conversions jsonb)
returns table (entry_id uuid, application_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c app.seat_matrix;
  v_category text;
  v_horizontal text;
  v_seen text[] := '{}';
begin
  select * into c from app.seat_matrix x where x.id = p_cell and x.tenant_id = app.tenant_id();
  v_category := c.category;
  v_horizontal := nullif(c.horizontal, 'none');
  loop
    return query select * from app.seat_waiting(c.programme_id, c.intake_id, c.quota, p_round, v_category, v_horizontal);
    if found then
      return;
    end if;
    if v_horizontal is not null then
      exit when not coalesce(p_conversions @> jsonb_build_array(jsonb_build_object('from', v_horizontal, 'to', 'same')), false);
      v_horizontal := null;
    else
      v_seen := v_seen || v_category;
      select e ->> 'to' into v_category from jsonb_array_elements(coalesce(p_conversions, '[]'::jsonb)) e where e ->> 'from' = v_category;
      exit when v_category is null or v_category = any (v_seen);
    end if;
  end loop;
end
$$;

-- May this person be offered this cell now: open, their own choice, no hold while the policy is on, and an upgrade on their own
-- confirmed seat.
create function app.seat_eligible(p_application_id uuid, p_cell uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.applications a
    join app.seat_matrix c on c.id = p_cell and c.tenant_id = a.tenant_id
    where a.id = p_application_id and a.tenant_id = app.tenant_id() and app.seat_open(a.id)
      and a.intake_id = c.intake_id and a.quota = c.quota and c.programme_id = any (a.programme_ids)
      and not (app.one_seat_policy() and exists (select 1 from app.seat_allocations r where r.lead_id = a.lead_id and r.intake_id = a.intake_id and r.status = 'held'))
      and not app.seat_settled(a.id, c.programme_id))
$$;

-- Does this application still wait for the last seat it lost (of one programme, or any)? Not while the person holds another seat, and not
-- once they have one they put as high: the place on the waitlist stays, but no seat would be offered, so nobody is told that they wait.
create function app.seat_lost_waits(p_application_id uuid, p_programme_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.waitlist_entries w
    join app.seat_matrix c on c.tenant_id = w.tenant_id and c.programme_id = w.programme_id and c.intake_id = w.intake_id and c.quota = w.quota and c.category = w.category and c.deleted_at is null
    where w.application_id = p_application_id and w.programme_id = coalesce(p_programme_id, w.programme_id) and w.tenant_id = app.tenant_id()
      and w.reason = 'lost_last_seat' and w.promoted_at is null and app.seat_eligible(w.application_id, c.id))
$$;

-- The latest definition (20261231231000) with the last clause: somebody offered a seat before the list was out may stand on this waitlist
-- already, or have stood there. They wait again with their rank on it; a person who lost the last seat keeps the place at the front.
create or replace function app.publish_merit_impl(p_programme_id uuid, p_intake_id uuid, p_quota text, p_run_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_list app.merit_lists;
begin
  if not app.is_staff() or not coalesce(app.can_wide('merit.publish'), false) then
    v_code := 'no_access';
  elsif not app.mfa_ok() then
    v_code := 'mfa_required';
  end if;
  if v_code is not null then
    perform app.audit_denied('merit_publish', v_code, 'merit_lists', p_programme_id::text);
    return 'no_access';
  end if;

  perform app.merit_lock(p_programme_id, p_intake_id);
  select * into v_list from app.merit_lists l
  where l.tenant_id = app.tenant_id() and l.programme_id = p_programme_id and l.intake_id = p_intake_id and l.quota = p_quota and l.round = 1 and l.deleted_at is null
  order by l.published_at nulls last limit 1;
  v_code := case
    when v_list.id is null then 'no_draft'
    when v_list.published_at is not null then 'already'
    when v_list.run_id is distinct from p_run_id then 'changed'
    when v_list.generated_by = app.uid() then 'own_draft'
    when app.merit_stale(p_programme_id, p_intake_id, p_quota) is not null then 'stale'
  end;
  if v_code is not null then
    perform app.audit_denied('merit_publish', v_code, 'merit_lists', p_programme_id::text);
    return v_code;
  end if;

  update app.merit_lists l set published_at = now(), published_by = app.uid(), updated_at = now()
  where l.tenant_id = app.tenant_id() and l.programme_id = p_programme_id and l.intake_id = p_intake_id and l.quota = p_quota and l.round = 1 and l.deleted_at is null;

  -- General: everybody ranked without a seat, by overall rank. Each reserved category with seats: its own without one, by
  -- category rank. A person can stand on both.
  with left_over as (
    select l.category, e.application_id, e.rank_overall, e.rank_category
    from app.merit_lists l
    join app.merit_list_entries e on e.merit_list_id = l.id and e.tenant_id = l.tenant_id
    where l.tenant_id = app.tenant_id() and l.programme_id = p_programme_id and l.intake_id = p_intake_id and l.quota = p_quota and l.round = 1
      and e.left_out is null and e.seat_matrix_id is null
  ),
  waiting as (
    select 'gen' as category, w.application_id, row_number() over (order by w.rank_overall) as position from left_over w
    union all
    select w.category, w.application_id, row_number() over (partition by w.category order by w.rank_category)
    from left_over w
    where w.category <> 'gen' and exists (
      select 1 from app.merit_cells(p_programme_id, p_intake_id, p_quota) s where s.category = w.category and s.sanctioned > 0)
  )
  insert into app.waitlist_entries (tenant_id, programme_id, intake_id, quota, round, category, application_id, position, created_by)
  select app.tenant_id(), p_programme_id, p_intake_id, p_quota, 1, w.category, w.application_id, w.position, app.uid() from waiting w
  on conflict (application_id, intake_id, programme_id, quota, round, category) do update set promoted_at = null, updated_at = now(),
    position = case when waitlist_entries.reason = 'merit' then excluded.position else waitlist_entries.position end;
  return 'published';
end
$$;

-- ---- holding and offering -------------------------------------------------------------------------------------------------

-- A batch of offers is one offer a transaction: the second person's lock after the first one's writes would be a wait after step 4.
create function app.hold_seat(p_application_id uuid, p_cell uuid, p_expires_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a app.applications;
  c app.seat_matrix;
  v_id uuid;
begin
  -- Key share only: a promotion already holds it and must not wait here. The person's lock below is what keeps app.seat_lock out.
  select * into a from app.applications x where x.id = p_application_id and x.tenant_id = app.tenant_id() for key share;
  if not found then
    return jsonb_build_object('status', 'not_possible', 'allocation_id', null);
  end if;
  perform pg_advisory_xact_lock(app.seat_person_key(a.lead_id, a.intake_id));
  select * into c from app.seat_matrix x where x.id = p_cell and x.tenant_id = a.tenant_id for no key update;
  -- The rows the inserts below reference, before the first audited write.
  perform 1 from app.leads l where l.id = a.lead_id for key share;
  perform 1 from app.intakes i where i.id = a.intake_id for key share;
  perform 1 from app.programmes p where p.id = c.programme_id for key share;
  select * into a from app.applications x where x.id = p_application_id and x.tenant_id = app.tenant_id();
  if c.id is null or c.deleted_at is not null or not app.seat_open(a.id) or c.intake_id <> a.intake_id or c.quota <> a.quota
     or not (c.programme_id = any (a.programme_ids)) or not coalesce(p_expires_at > now(), false) then
    return jsonb_build_object('status', 'not_possible', 'allocation_id', null);
  end if;
  if exists (select 1 from app.seat_allocations r where r.lead_id = a.lead_id and r.intake_id = a.intake_id
       and ((app.one_seat_policy() and r.status = 'held') or (r.seat_matrix_id = c.id and r.status in ('held', 'allocated')))) then
    return jsonb_build_object('status', 'already_held', 'allocation_id', null);
  end if;
  if app.seats_left(c.id) <= 0 then
    perform app.seat_enqueue(a.id, c.id, 'merit');
    return jsonb_build_object('status', 'full', 'allocation_id', null);
  end if;
  insert into app.seat_allocations (tenant_id, seat_matrix_id, application_id, lead_id, intake_id, status, held_at, expires_at, created_by)
  values (a.tenant_id, c.id, a.id, a.lead_id, a.intake_id, 'held', now(), p_expires_at, app.uid())
  returning id into v_id;
  return jsonb_build_object('status', 'held', 'allocation_id', v_id);
end
$$;

-- The smallest offer: no letter, no application status and no message (R2-M10).
create function app.offer_seat(p_application_id uuid, p_cell uuid, p_expires_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c app.seat_matrix;
  v_fee bigint;
  v_held jsonb;
  v_id uuid;
begin
  v_fee := app.admission_fee((select a.intake_id from app.applications a where a.id = p_application_id and a.tenant_id = app.tenant_id()));
  if v_fee = 0 then
    return jsonb_build_object('status', 'no_fee', 'offer_id', null);
  end if;
  v_held := app.hold_seat(p_application_id, p_cell, p_expires_at);
  if v_held ->> 'status' <> 'held' then
    return jsonb_build_object('status', v_held ->> 'status', 'offer_id', null);
  end if;
  select * into c from app.seat_matrix x where x.id = p_cell;
  insert into app.offers (tenant_id, application_id, programme_id, quota, category_seat, fee_due_paise, expires_at, seat_allocation_id, created_by)
  values (c.tenant_id, p_application_id, c.programme_id, c.quota, c.category, v_fee, p_expires_at, (v_held ->> 'allocation_id')::uuid, app.uid())
  returning id into v_id;
  return jsonb_build_object('status', 'held', 'offer_id', v_id);
end
$$;

-- ---- promotion ------------------------------------------------------------------------------------------------------------

-- The released seat of a cell to give on next, or null: nothing is left beyond what is owed to published winners, or somebody is busy
-- with the rows it names.
create function app.seat_to_give(p_cell uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  if app.seats_left(p_cell) <= app.seats_owed(p_cell) then
    return null;
  end if;
  for r in select x.id, x.application_id, x.payment_id, c.programme_id from app.seat_allocations x join app.seat_matrix c on c.id = x.seat_matrix_id
    where x.seat_matrix_id = p_cell and x.tenant_id = app.tenant_id() and x.status = 'released' and x.passed_on_at is null
    order by x.released_at, x.id
  loop
    if app.seat_rows_free(r.application_id, r.programme_id, r.payment_id) then
      return r.id;
    end if;
  end loop;
  return null;
end
$$;

-- The caller holds the cell. Each seat that was released and not yet given on goes to the next person, while more is left than is
-- owed to published winners. Everything of another person is tried: a busy one stops the run and the minute job comes again.
-- The queue is read once and walked for every seat: the caller may hold the audit chain, and reading it takes long when many wait.
create function app.promote_waitlist(p_cell uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  c app.seat_matrix;
  v_round integer;
  v_conversions jsonb;
  v_days integer;
  v_seat uuid;
  v_next record;
  v_offered boolean;
  v_status text;
  v_count integer := 0;
begin
  -- Held already by every caller, so this never waits.
  select * into c from app.seat_matrix x where x.id = p_cell and x.tenant_id = app.tenant_id() and x.deleted_at is null for no key update skip locked;
  if not found then
    return 0;
  end if;
  v_round := app.seat_round(c.programme_id, c.intake_id, c.quota);
  select r.rules -> 'conversions' into v_conversions
  from app.merit_lists l
  join app.merit_rules r on r.tenant_id = l.tenant_id and r.programme_id = l.programme_id and r.intake_id = l.intake_id and r.version = l.rule_version
  where l.tenant_id = c.tenant_id and l.programme_id = c.programme_id and l.intake_id = c.intake_id and l.quota = c.quota and l.round = v_round
    and l.published_at is not null and l.deleted_at is null
  limit 1;
  select s.offer_days into v_days from app.settings s;
  v_seat := app.seat_to_give(c.id);
  while v_seat is not null loop
    v_offered := false;
    for v_next in select * from app.seat_queue(c.id, v_round, v_conversions) loop
      if not app.seat_rows_free(v_next.application_id, c.programme_id)
         or not pg_try_advisory_xact_lock((select app.seat_person_key(a.lead_id, a.intake_id) from app.applications a where a.id = v_next.application_id)) then
        return v_count;
      end if;
      continue when not app.seat_eligible(v_next.application_id, c.id);
      v_status := app.offer_seat(v_next.application_id, c.id, now() + make_interval(days => v_days)) ->> 'status';
      if v_status = 'no_fee' then
        return v_count;
      end if;
      continue when v_status <> 'held';
      update app.waitlist_entries w set promoted_at = now(), updated_at = now() where w.id = v_next.entry_id;
      update app.seat_allocations r set passed_on_at = now(), updated_at = now() where r.id = v_seat;
      v_count := v_count + 1;
      v_offered := true;
      v_seat := app.seat_to_give(c.id);
      exit when v_seat is null;
    end loop;
    -- The queue ran out. It is read again only when somebody was taken from it: the next category may have its turn now.
    exit when not v_offered;
  end loop;
  return v_count;
end
$$;

-- ---- accept, decline, release --------------------------------------------------------------------------------------------

create function app.release_seat(p_allocation_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r app.seat_allocations;
begin
  select * into r from app.seat_allocations x where x.id = p_allocation_id and x.tenant_id = app.tenant_id();
  if not found then
    return;
  end if;
  perform app.seat_lock(r.application_id);
  if app.release_row(r.id, p_reason) then
    perform app.promote_waitlist(r.seat_matrix_id);
  end if;
end
$$;

-- Withdrawal and cancellation call this before they write the application's status.
create function app.release_seats(p_application_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.seat_lock(p_application_id);
  for r in select x.id, x.seat_matrix_id from app.seat_allocations x
    where x.application_id = p_application_id and x.tenant_id = app.tenant_id() and x.status in ('held', 'allocated') order by x.id
  loop
    if app.release_row(r.id, p_reason) then
      perform app.promote_waitlist(r.seat_matrix_id);
    end if;
  end loop;
end
$$;

-- What has been paid towards an offer: its own captured payments, and, while one seat is the rule, those that paid the seats the
-- person holds or gave up for an upgrade. So a waiver of an offer that ran out counts for nothing, and a cancelled admission ends the
-- chain: what was paid up to then is settled by the cancellation, not carried to a later seat.
create function app.seat_payments(p_application_id uuid, p_offer_id uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id from app.payments m
  where m.tenant_id = app.tenant_id() and m.purpose = 'admission_fee' and m.status = 'captured'
    and (m.offer_id = p_offer_id or (app.one_seat_policy() and m.id in (
      select r.payment_id from app.seat_allocations r
      join app.applications a on a.lead_id = r.lead_id and a.intake_id = r.intake_id
      where a.id = p_application_id and r.one_seat
        and exists (select 1 from app.seat_allocations h where h.lead_id = a.lead_id and h.intake_id = a.intake_id and h.status = 'allocated' and h.one_seat)
        and (r.status = 'allocated' or (r.released_reason = 'upgraded' and not exists (
          select 1 from app.seat_allocations e where e.lead_id = r.lead_id and e.intake_id = r.intake_id and e.status = 'released'
            and e.allocated_at is not null and e.released_reason <> 'upgraded' and e.released_at >= r.released_at))))))
$$;

-- covered: what counts against the fee, waivers included. cash: the money in it, which is all that can ever go back.
create function app.seat_credit(p_application_id uuid, p_offer_id uuid, out covered bigint, out cash bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with paid as (select m.* from app.payments m where m.id in (select app.seat_payments(p_application_id, p_offer_id))),
  back as (
    select coalesce(sum(f.amount_paise), 0) as paise from app.refunds f
    where f.payment_id in (select id from paid) and f.reason = 'upgrade_difference' and f.status <> 'failed'
  )
  select (coalesce(sum(amount_paise + waived_paise), 0) - (select paise from back))::bigint,
    (coalesce(sum(amount_paise), 0) - (select paise from back))::bigint
  from paid
$$;

create function app.accept_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  o app.offers;
  r app.seat_allocations;
  v_payment uuid;
begin
  select * into o from app.offers x where x.id = p_offer_id and x.tenant_id = app.tenant_id() and x.deleted_at is null;
  if not found then
    return 'not_open';
  end if;
  perform app.seat_lock(o.application_id);
  select * into o from app.offers x where x.id = p_offer_id;
  if o.status = 'lapsed' then
    return 'expired';
  elsif o.status <> 'issued' or not app.seat_open(o.application_id) then
    return 'not_open';
  end if;
  select * into r from app.seat_allocations x where x.id = o.seat_allocation_id;
  if r.id is null or r.status <> 'held' or r.expires_at <= now() then
    return 'expired';
  end if;
  update app.offers set status = 'accepted', updated_at = now() where id = o.id;
  if (app.seat_credit(o.application_id, o.id)).covered < o.fee_due_paise then
    return 'accepted';
  end if;
  -- The payment that covers it: this offer's own first, else the one on the seat the person holds.
  select m.id into v_payment from app.payments m where m.id in (select app.seat_payments(o.application_id, o.id))
    and (m.offer_id = o.id or m.id in (select s.payment_id from app.seat_allocations s where s.status = 'allocated'))
  order by (m.offer_id is not distinct from o.id) desc, m.captured_at desc, m.id limit 1;
  if v_payment is not null and app.confirm_seat(o.application_id, v_payment) = 'allocated' then
    return 'allocated';
  end if;
  return 'accepted';
end
$$;

create function app.decline_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  o app.offers;
  r app.seat_allocations;
begin
  select * into o from app.offers x where x.id = p_offer_id and x.tenant_id = app.tenant_id() and x.deleted_at is null;
  if not found then
    return 'not_open';
  end if;
  perform app.seat_lock(o.application_id);
  select * into o from app.offers x where x.id = p_offer_id;
  select * into r from app.seat_allocations x where x.id = o.seat_allocation_id;
  -- A seat that is paid for is given up by cancelling the admission, not by declining.
  if o.status not in ('issued', 'accepted') or r.status = 'allocated' then
    return 'not_open';
  end if;
  if r.status = 'held' then
    perform app.release_seat(r.id, 'declined');
  else
    update app.offers set status = 'declined', updated_at = now() where id = o.id;
  end if;
  return 'declined';
end
$$;

-- ---- money meets a seat ---------------------------------------------------------------------------------------------------

-- One captured admission fee, for one application. allocated, no_seat (money goes back), waiting (a waiver or a carried payment that
-- needs an answer or a balance) or unchanged. The same application and payment again change nothing.
create function app.confirm_seat(p_application_id uuid, p_payment_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  a app.applications;
  p app.payments;
  o app.offers;
  r app.seat_allocations;
  c app.seat_matrix;
  v_carried boolean;
  v_credit record;
  v_new uuid;
  v_old record;
  v_freed uuid[] := '{}';
  v_cell uuid;
  v_back bigint;
  v_paid record;
  v_other uuid;
begin
  perform app.seat_lock(p_application_id);
  select * into a from app.applications x where x.id = p_application_id and x.tenant_id = app.tenant_id();
  select * into p from app.payments x where x.id = p_payment_id and x.tenant_id = app.tenant_id();
  if a.id is null or p.id is null or p.status <> 'captured' or p.purpose <> 'admission_fee' then
    return 'unchanged';
  end if;
  -- The writes below can name the person's other applications and payments. Somebody else may hold those rows "for update", so this
  -- never waits: it fails, and the webhook or the caller comes again.
  perform 1 from app.leads l where l.id = a.lead_id for key share nowait;
  perform 1 from app.intakes i where i.id = a.intake_id for key share nowait;
  perform 1 from app.applications x where x.lead_id = a.lead_id and x.intake_id = a.intake_id and x.id <> a.id order by x.id for key share nowait;
  perform 1 from app.payments m where m.application_id in (select x.id from app.applications x where x.lead_id = a.lead_id and x.intake_id = a.intake_id and x.id <> a.id)
    order by m.id for key share nowait;

  -- Only a seat that will be given up carries its payment: one given while the policy was off keeps it, or one payment would hold two.
  v_carried := app.one_seat_policy() and exists (select 1 from app.seat_allocations s
    where s.lead_id = a.lead_id and s.intake_id = a.intake_id and s.status = 'allocated' and s.one_seat and s.payment_id = p.id);
  if v_carried then
    select x.* into o from app.offers x join app.seat_allocations s on s.id = x.seat_allocation_id
    where x.application_id = a.id and x.deleted_at is null and x.status = 'accepted' and s.status = 'held'
    order by x.created_at desc, x.id limit 1;
    if not found or not app.seat_open(a.id) then
      return 'unchanged';
    end if;
  else
    if exists (select 1 from app.seat_allocations s where s.payment_id = p.id) or p.application_id <> a.id then
      return 'unchanged';
    end if;
    select * into o from app.offers x where x.id = p.offer_id and x.application_id = a.id and x.deleted_at is null;
  end if;
  select * into r from app.seat_allocations s where s.id = o.seat_allocation_id and s.application_id = a.id;
  select * into c from app.seat_matrix s where s.id = r.seat_matrix_id;
  perform 1 from app.programmes x where x.id = c.programme_id for key share nowait;

  -- Another payment for a seat that is already paid: the payment functions call it a duplicate, not this one.
  if r.status = 'allocated' then
    return 'unchanged';
  end if;
  -- Real money for an offer not yet answered is the person's yes; a waiver is not.
  if p.method = 'waiver' and o.id is not null and o.status <> 'accepted' then
    return 'waiting';
  end if;

  -- On every path, also with no seat row: PL/pgSQL cannot read an expression that names a record nothing was ever put in.
  select * into v_credit from app.seat_credit(a.id, o.id);
  if r.id is not null and v_credit.covered < o.fee_due_paise and (v_carried or p.method = 'waiver') then
    return 'waiting';
  end if;
  if r.id is not null and v_credit.covered >= o.fee_due_paise and app.seat_open(a.id)
     and (r.status = 'held' or (
       app.seats_left(c.id) > 0 and o.status not in ('declined', 'withdrawn')
       -- A late payment never swaps a newer confirmed seat for an older offer.
       and not (app.one_seat_policy() and exists (select 1 from app.seat_allocations s join app.offers n on n.seat_allocation_id = s.id
         where s.lead_id = a.lead_id and s.intake_id = a.intake_id and s.status = 'allocated' and s.one_seat and n.created_at > o.created_at)))) then
    if app.one_seat_policy() then
      for v_old in select s.id, s.seat_matrix_id from app.seat_allocations s
        where s.lead_id = a.lead_id and s.intake_id = a.intake_id and s.status = 'allocated' and s.one_seat order by s.id
      loop
        if app.release_row(v_old.id, 'upgraded') then
          v_freed := v_freed || v_old.seat_matrix_id;
        end if;
      end loop;
    end if;
    if r.status = 'held' then
      update app.seat_allocations set status = 'allocated', allocated_at = now(), payment_id = p.id, updated_at = now() where id = r.id;
      if o.status = 'issued' then
        update app.offers set status = 'accepted', updated_at = now() where id = o.id;
      end if;
    else
      insert into app.seat_allocations (tenant_id, seat_matrix_id, application_id, lead_id, intake_id, status, allocated_at, payment_id)
      values (a.tenant_id, c.id, a.id, a.lead_id, a.intake_id, 'allocated', now(), p.id)
      returning id into v_new;
      update app.offers set seat_allocation_id = v_new, status = 'accepted', updated_at = now() where id = o.id;
      -- The late seat took the oldest freed one.
      select s.id, s.application_id, s.payment_id into v_old from app.seat_allocations s
      where s.seat_matrix_id = c.id and s.tenant_id = a.tenant_id and s.status = 'released' and s.passed_on_at is null
      order by s.released_at, s.id limit 1;
      if found and app.seat_rows_free(v_old.application_id, c.programme_id, v_old.payment_id) then
        update app.seat_allocations set passed_on_at = now(), updated_at = now() where id = v_old.id;
      end if;
    end if;
    -- A cheaper seat: the difference goes back, out of the payments that have money in them, largest first.
    v_back := least(v_credit.covered - o.fee_due_paise, v_credit.cash);
    for v_paid in select m.id, m.application_id,
        m.amount_paise - coalesce((select sum(f.amount_paise) from app.refunds f where f.payment_id = m.id and f.reason = 'upgrade_difference' and f.status <> 'failed'), 0) as free
      from app.payments m where m.id in (select app.seat_payments(a.id, o.id))
      order by free desc, m.id
    loop
      exit when v_back <= 0;
      continue when v_paid.free <= 0;
      insert into app.refunds (tenant_id, application_id, payment_id, reason, amount_paise, status, next_attempt_at)
      values (a.tenant_id, v_paid.application_id, v_paid.id, 'upgrade_difference', least(v_back, v_paid.free), 'queued', now());
      v_back := v_back - v_paid.free;
    end loop;
    foreach v_cell in array v_freed loop
      perform app.promote_waitlist(v_cell);
    end loop;
    -- Late money for an older offer, when the person has said yes to another seat since: nothing more would be due on that one, so the
    -- same money goes on to it now. Its application may be another one of theirs: tried, not waited for, as above.
    select x.application_id into v_other from app.offers x join app.seat_allocations s on s.id = x.seat_allocation_id
    where s.lead_id = a.lead_id and s.intake_id = a.intake_id and s.status = 'held' and x.status = 'accepted' and x.deleted_at is null
      and app.one_seat_policy()
    order by x.created_at desc, x.id limit 1;
    if found then
      perform 1 from app.applications x where x.id = v_other for no key update nowait;
      perform app.confirm_seat(v_other, p.id);
    end if;
    return 'allocated';
  end if;

  -- No seat. A waiver holds no money and a carried payment already has a seat: neither goes back.
  if p.method = 'waiver' or v_carried then
    return 'waiting';
  end if;
  update app.payments set status = 'captured_no_seat', updated_at = now() where id = p.id;
  insert into app.refunds (tenant_id, application_id, payment_id, reason, amount_paise, status, next_attempt_at)
  values (p.tenant_id, p.application_id, p.id, 'captured_no_seat', p.amount_paise, 'queued', now())
  on conflict (payment_id) where reason in ('duplicate_capture', 'captured_no_seat') do nothing;
  -- A place at the head of the queue only when the seat was lost to a full cell.
  if r.id is not null and o.status not in ('declined', 'withdrawn') and app.seat_open(a.id) and r.status <> 'held' and app.seats_left(c.id) <= 0 then
    perform app.seat_enqueue(a.id, c.id, 'lost_last_seat');
  end if;
  -- R2-M9 T2 sends the message here (template use seat_lost).
  return 'no_seat';
end
$$;

-- ---- the minute job -------------------------------------------------------------------------------------------------------

-- Cells are taken with skip locked, so the job waits for nothing but the audit chain lock. A hold whose person is busy is left for the next minute.
create function app.expire_holds_impl(p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cells uuid[];
  v_cell uuid;
  r record;
  v_released integer := 0;
  v_promoted integer := 0;
begin
  perform set_config('app.job', 'seats', true);
  v_cells := array(
    select s.id from app.seat_matrix s
    where s.tenant_id = app.tenant_id() and exists (select 1 from app.seat_allocations x where x.seat_matrix_id = s.id
      and ((x.status = 'held' and x.expires_at <= now()) or (x.status = 'released' and x.passed_on_at is null)))
    order by s.id for no key update skip locked);
  for r in select x.id, x.application_id, x.payment_id from app.seat_allocations x
    where x.seat_matrix_id = any (v_cells) and x.status = 'held' and x.expires_at <= now()
    order by x.expires_at, x.id limit greatest(coalesce(p_limit, 50), 0)
  loop
    if app.seat_rows_free(r.application_id, null, r.payment_id) then
      v_released := v_released + app.release_row(r.id, 'expired')::integer;
    end if;
  end loop;
  foreach v_cell in array v_cells loop
    v_promoted := v_promoted + app.promote_waitlist(v_cell);
  end loop;
  return jsonb_build_object('released', v_released, 'promoted', v_promoted);
end
$$;

-- The system gives way to a person, as in 20261221200102: the job holds the rows of the people it serves while it waits for the audit
-- chain lock, and a manager who assigns many leads holds that lock while taking the next lead. It gives up after a fifth of a second
-- and comes again in a minute. Fifty holds at a time, so that nobody's save waits long for it either.
create function api.svc_expire_holds(p_limit integer default 50)
returns jsonb language sql security definer set search_path = '' set lock_timeout = '200ms' as $$ select app.expire_holds_impl(p_limit) $$;
alter function api.svc_expire_holds(integer) owner to app_owner;
revoke all on function api.svc_expire_holds(integer) from public, anon, authenticated;
grant execute on function api.svc_expire_holds(integer) to service_role;

-- ---- the Seat Matrix --------------------------------------------------------------------------------------------------------

-- The latest definition (20261231230200): taken is now the Held and Allocated rows, and a detail cell says how many are held and how
-- many are confirmed admissions.
create or replace function app.seat_matrix_impl(p_intake uuid, p_manage uuid[], p_generate uuid[], p_publish boolean, p_aggregate boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with cells as materialized (
    select s.*, t.held, t.held + t.allocated as filled, t.confirmed
    from app.seat_matrix s
    cross join lateral (
      select count(*) filter (where r.status = 'held')::integer as held, count(*) filter (where r.status = 'allocated')::integer as allocated,
        count(*) filter (where r.status = 'allocated' and a.status in ('admission_confirmed', 'erp_handover_acknowledged'))::integer as confirmed
      from app.seat_allocations r join app.applications a on a.id = r.application_id
      where r.seat_matrix_id = s.id and r.tenant_id = app.tenant_id() and r.status in ('held', 'allocated')
    ) t
    where s.tenant_id = app.tenant_id() and s.intake_id = p_intake and s.deleted_at is null
  ),
  progs as (
    select p.id, p.name, p.name_hi, p.id = any (p_manage) as can_manage, p_publish or p.id = any (p_generate) as detail
    from app.programmes p
    where p.tenant_id = app.tenant_id() and p.deleted_at is null and (p_aggregate or p.id = any (p_manage) or p.id = any (p_generate) or p_publish)
  )
  select jsonb_build_object('programmes', coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name)), 'can_manage', p.can_manage, 'detail', p.detail,
      'total', t.total, 'filled', t.filled, 'remaining', t.total - t.filled)
    || case when p.can_manage or p.detail then jsonb_build_object('quotas', coalesce((
         select jsonb_agg(jsonb_build_object(
           'quota', q.quota,
           'published_at', (select max(l.published_at) from app.merit_lists l
                            where l.tenant_id = app.tenant_id() and l.programme_id = p.id and l.intake_id = p_intake and l.quota = q.quota and l.deleted_at is null),
           'cells', (select jsonb_agg(
                       jsonb_build_object('id', c.id, 'category', c.category, 'horizontal', c.horizontal, 'sanctioned', c.sanctioned)
                       || case when p.detail then jsonb_build_object('filled', c.filled, 'held', c.held, 'confirmed', c.confirmed, 'remaining', c.sanctioned - c.filled)
                          else '{}'::jsonb end
                       order by array_position(array['gen', 'ews', 'obc_ncl', 'sc', 'st'], c.category), array_position(array['none', 'pwd', 'women', 'defence'], c.horizontal))
                     from cells c where c.programme_id = p.id and c.quota = q.quota))
           order by array_position(array['general', 'management', 'nri', 'foreign', 'supernumerary'], q.quota))
         from (select distinct c.quota from cells c where c.programme_id = p.id) q), '[]'::jsonb))
       else '{}'::jsonb end
    order by p.name, p.id), '[]'::jsonb))
  from progs p
  cross join lateral (
    select coalesce(sum(c.sanctioned), 0)::integer as total, coalesce(sum(c.filled), 0)::integer as filled from cells c where c.programme_id = p.id
  ) t
$$;

-- The latest definition (20261231230200): the cells are locked before the check, and seats taken or owed to a published winner cannot
-- go. Somebody who may not read what is taken may only add once a list of the quota is published or a seat of it was ever given.
create or replace function app.save_seats_impl(p_programme_id uuid, p_intake_id uuid, p_quota text, p_cells jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_detail boolean;
begin
  if not app.is_staff() or p_programme_id is null or not (p_programme_id = any (app.merit_programmes(app.uid(), 'seat_matrix.manage'))) then
    v_code := 'no_access';
  elsif not app.mfa_ok() then
    v_code := 'mfa_required';
  end if;
  if v_code is not null then
    perform app.audit_denied('seats', v_code, 'seat_matrix', p_programme_id::text);
    return 'no_access';
  end if;

  if p_quota is null or p_quota not in ('general', 'management', 'nri', 'foreign', 'supernumerary')
     or app.merit_intake(p_intake_id) is distinct from p_intake_id or p_intake_id is null
     or jsonb_typeof(p_cells) is distinct from 'array' then
    v_code := 'bad_input';
  elsif jsonb_array_length(p_cells) not between 1 and 20
     or exists (
       select 1 from jsonb_array_elements(p_cells) e
       where not coalesce(
         jsonb_typeof(e) = 'object'
         and e ->> 'category' in ('gen', 'ews', 'obc_ncl', 'sc', 'st')
         and e ->> 'horizontal' in ('none', 'pwd', 'women', 'defence')
         and case when jsonb_typeof(e -> 'sanctioned') = 'number'
               then (e ->> 'sanctioned')::numeric between 0 and 10000 and (e ->> 'sanctioned')::numeric = trunc((e ->> 'sanctioned')::numeric) end,
         false))
     or (select count(*) <> count(distinct (e ->> 'category', e ->> 'horizontal')) from jsonb_array_elements(p_cells) e) then
    v_code := 'bad_input';
  end if;

  if v_code is null then
    perform app.merit_lock(p_programme_id, p_intake_id);
    perform 1 from app.seat_matrix s
    where s.tenant_id = app.tenant_id() and s.programme_id = p_programme_id and s.intake_id = p_intake_id and s.quota = p_quota
    order by s.id for no key update;
    v_detail := app.can_wide('merit.publish') or p_programme_id = any (app.merit_programmes(app.uid(), 'merit.generate'));
    -- Somebody who may not read what is taken could find it by trying smaller and smaller numbers, so they may only add.
    if exists (
      select 1
      from jsonb_array_elements(p_cells) e
      join app.seat_matrix s on s.tenant_id = app.tenant_id() and s.programme_id = p_programme_id and s.intake_id = p_intake_id and s.quota = p_quota
        and s.category = e ->> 'category' and s.horizontal = e ->> 'horizontal' and s.deleted_at is null
      where (e ->> 'sanctioned')::numeric < app.seats_taken(s.id) + app.seats_owed(s.id)
        or (not v_detail and (e ->> 'sanctioned')::numeric < s.sanctioned and (
          exists (select 1 from app.merit_lists l where l.tenant_id = app.tenant_id() and l.programme_id = p_programme_id and l.intake_id = p_intake_id
            and l.quota = p_quota and l.published_at is not null and l.deleted_at is null)
          or exists (select 1 from app.seat_allocations r join app.seat_matrix x on x.id = r.seat_matrix_id
            where x.tenant_id = app.tenant_id() and x.programme_id = p_programme_id and x.intake_id = p_intake_id and x.quota = p_quota)))
    ) then
      v_code := 'below_filled';
    end if;
  end if;

  if v_code is not null then
    perform app.audit_denied('seats', v_code, 'seat_matrix', p_programme_id::text);
    return v_code;
  end if;

  insert into app.seat_matrix as s (tenant_id, programme_id, intake_id, category, horizontal, quota, sanctioned, created_by)
  select app.tenant_id(), p_programme_id, p_intake_id, e ->> 'category', e ->> 'horizontal', p_quota, (e ->> 'sanctioned')::integer, app.uid()
  from jsonb_array_elements(p_cells) e
  on conflict (intake_id, programme_id, category, horizontal, quota) do update
    set sanctioned = excluded.sanctioned, deleted_at = null, updated_at = now()
    where s.sanctioned is distinct from excluded.sanctioned or s.deleted_at is not null;
  return 'saved';
end
$$;

drop function app.merit_filled(uuid);

do
$$
declare
  f text;
begin
  foreach f in array array[
    'app.seat_person_key(uuid, uuid)', 'app.admission_fee(uuid)', 'app.seats_taken(uuid)', 'app.seats_left(uuid)', 'app.seats_owed(uuid)', 'app.seat_open(uuid)',
    'app.seat_round(uuid, uuid, text)', 'app.seat_lock(uuid)', 'app.seat_rows_free(uuid, uuid, uuid)', 'app.release_row(uuid, text)',
    'app.seat_enqueue(uuid, uuid, text)', 'app.seat_waiting(uuid, uuid, text, integer, text, text)', 'app.seat_queue(uuid, integer, jsonb)',
    'app.seat_settled(uuid, uuid)', 'app.seat_eligible(uuid, uuid)', 'app.seat_lost_waits(uuid, uuid)', 'app.hold_seat(uuid, uuid, timestamptz)', 'app.offer_seat(uuid, uuid, timestamptz)', 'app.seat_to_give(uuid)', 'app.promote_waitlist(uuid)',
    'app.release_seat(uuid, text)', 'app.release_seats(uuid, text)', 'app.seat_payments(uuid, uuid)', 'app.seat_credit(uuid, uuid)',
    'app.accept_offer(uuid)', 'app.decline_offer(uuid)', 'app.confirm_seat(uuid, uuid)', 'app.expire_holds_impl(integer)'
  ]
  loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to app_owner', f);
  end loop;
end
$$;
