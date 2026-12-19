-- R1-M12: the nightly purge, the 48 hour notice and the DPO's figures (blueprint 2.4, 7.30, C-6).
--
-- The worker calls api.svc_purge_run(now) every night with the service role. It does two things and says what it did:
--   1. A lead in a closed stage whose retention period (set by the DPO, blank until then) has run out, or runs out within 48 hours,
--      gets a notice queued (privacy_notices), and is deleted no sooner than 48 hours after the notice went out.
--   2. A profile restricted by an approved erasure is deleted when its erase_after date has come.
-- Nothing is deleted before the one-year floor (the period and erase_after are both at least a year from the last processing), and
-- nothing under a legal hold is deleted at all, however long it waits. A deletion removes the profile, every profile merged into it and
-- everything that hangs off them; the consent ledger and the audit log stay, and a request keeps its reference, kind and dates but
-- loses its text. The clock is a parameter so a test can run the purge on any day.

-- One job cycle: how long a withdrawal may take to reach the senders before the figure on the DPO's page counts it as not applied.
create function app.job_cycle()
returns interval
language sql
immutable
set search_path = ''
as $$ select interval '15 minutes' $$;

-- The messages still queued and not yet sent, as a lead and the consent purpose each was queued under (R1-M10's queue, app.message_sends). One
-- row per lead and purpose however many messages wait. A reply to someone who wrote first (service_reply) rests on no consent, so it is never
-- the subject of a withdrawal.
create function app.pending_marketing_sends()
returns table (lead_id uuid, purpose text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct s.lead_id, s.purpose
  from app.message_sends s
  where s.tenant_id = app.tenant_id() and s.status = 'queued' and s.lead_id is not null and s.purpose <> 'service_reply'
$$;

-- Whether the queue above is the real one. It is, since R1-M10: the figure that counts withdrawals still queued is measured against
-- app.message_sends. The function stays so the figure can say "not measured" (null) again if a queue is ever taken away.
create function app.marketing_queue_wired()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select true $$;

create function app.purge_run_impl(p_now timestamptz, p_only uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_period integer;
  v_queued integer := 0;
  v_deleted_retention integer := 0;
  v_deleted_erasure integer := 0;
  v_skipped_hold integer := 0;
  v_waiting integer := 0;
  v_ids uuid[];
  v_roots uuid[];
  v_holders uuid[];
  v_n integer;
begin
  perform set_config('app.job', 'privacy_purge', true);
  select rp.period_days into v_period from app.retention_policies rp where rp.tenant_id = v_tenant and rp.rule_key = 'non_converted_lead';

  -- 1a. Queue the notice of a lead that comes due within 48 hours. A lead that has no contact left is undeliverable at once (a contact is on file when its masked copy is: the three parts of a field arrive together).
  if v_period is not null then
    with due as (
      select l.id, l.enquiry_ref, l.tenant_id,
             greatest((fl.at + make_interval(days => v_period))::date, p_now::date + 2) as erase_on
      from app.leads l
      join app.stages s on s.tenant_id = l.tenant_id and s.code = l.stage and s.kind = 'closed'
      cross join lateral (select app.family_last_processing(l.id) as at) fl
      where l.tenant_id = v_tenant and l.erasure_state = 'none' and l.duplicate_of is null and l.deleted_at is null and (p_only is null or l.id = any (p_only))
        and not exists (select 1 from app.leads f where f.id = any (app.privacy_family(l.id)) and f.legal_hold)
        and app.last_processing(l) + make_interval(days => v_period) <= p_now + interval '48 hours'
        and fl.at + make_interval(days => v_period) <= p_now + interval '48 hours'
        and not exists (select 1 from app.privacy_notices n where n.lead_id = l.id and n.queued_at > fl.at)
    ), ins as (
      insert into app.privacy_notices (tenant_id, lead_id, enquiry_ref, erase_on, queued_at, undeliverable_at)
      select d.tenant_id, d.id, d.enquiry_ref, d.erase_on, p_now,
             case when exists (select 1 from app.leads x where x.id = d.id and (x.phone_masked is not null or x.email_masked is not null)) then null else p_now end
      from due d
      on conflict (tenant_id, lead_id, erase_on) do nothing
      returning 1
    )
    select count(*)::integer into v_queued from ins;
  end if;

  -- 1b. Retention-driven deletions: still due now, notice out for 48 hours (or undeliverable for 48 hours), no hold.
  if v_period is not null then
    select coalesce(array_agg(l.id), '{}') into v_roots
    from app.leads l
    join app.stages s on s.tenant_id = l.tenant_id and s.code = l.stage and s.kind = 'closed'
    cross join lateral (select app.family_last_processing(l.id) as at) fl
    where l.tenant_id = v_tenant and l.erasure_state = 'none' and l.duplicate_of is null and l.deleted_at is null and (p_only is null or l.id = any (p_only))
      and not exists (select 1 from app.leads f where f.id = any (app.privacy_family(l.id)) and f.legal_hold)
      and app.last_processing(l) + make_interval(days => v_period) <= p_now
      and fl.at + make_interval(days => v_period) <= p_now
      and exists (
        select 1 from app.privacy_notices n
        where n.lead_id = l.id and n.queued_at > fl.at and n.erase_on <= p_now::date
          and coalesce(n.sent_at, n.undeliverable_at) is not null and coalesce(n.sent_at, n.undeliverable_at) <= p_now - interval '48 hours'
      );
    select count(*)::integer into v_waiting
    from app.leads l
    join app.stages s on s.tenant_id = l.tenant_id and s.code = l.stage and s.kind = 'closed'
    cross join lateral (select app.family_last_processing(l.id) as at) fl
    where l.tenant_id = v_tenant and l.erasure_state = 'none' and l.duplicate_of is null and l.deleted_at is null and (p_only is null or l.id = any (p_only))
      and app.last_processing(l) + make_interval(days => v_period) <= p_now and fl.at + make_interval(days => v_period) <= p_now and not (l.id = any (v_roots))
      and not exists (select 1 from app.leads f where f.id = any (app.privacy_family(l.id)) and f.legal_hold);
  else
    v_roots := '{}';
  end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from (select unnest(app.privacy_family(r)) as x from unnest(v_roots) r) q;
  v_deleted_retention := app.purge_delete(v_ids, p_now);

  -- 2. Erasure-driven deletions: restricted, the floor has passed, no hold anywhere in the family. A profile frozen under 18 (R1-M7) is
  -- restricted too, but its own job erases it (and only when no parent owns it), so it is left out here.
  select coalesce(array_agg(l.id), '{}') into v_roots
  from app.leads l
  where l.tenant_id = v_tenant and l.erasure_state = 'restricted' and l.frozen_at is null and l.duplicate_of is null and l.erase_after <= p_now::date and (p_only is null or l.id = any (p_only))
    and not exists (select 1 from app.leads f where f.id = any (app.privacy_family(l.id)) and f.legal_hold);
  select count(*)::integer into v_skipped_hold
  from app.leads l
  where l.tenant_id = v_tenant and l.erasure_state = 'restricted' and l.frozen_at is null and l.duplicate_of is null and l.erase_after <= p_now::date and (p_only is null or l.id = any (p_only))
    and exists (select 1 from app.leads f where f.id = any (app.privacy_family(l.id)) and f.legal_hold);
  select coalesce(array_agg(distinct x), '{}') into v_ids from (select unnest(app.privacy_family(r)) as x from unnest(v_roots) r) q;
  v_deleted_erasure := app.purge_delete(v_ids, p_now);

  perform app.audit_event('delete', 'leads', null, '{}', null,
    jsonb_build_object('kind', 'purge', 'queued_notices', v_queued, 'deleted_by_retention', v_deleted_retention, 'deleted_by_erasure', v_deleted_erasure,
                       'skipped_for_hold', v_skipped_hold, 'waiting_for_notice', v_waiting));
  return jsonb_build_object('queued_notices', v_queued, 'deleted_by_retention', v_deleted_retention, 'deleted_by_erasure', v_deleted_erasure,
                            'skipped_for_hold', v_skipped_hold, 'waiting_for_notice', v_waiting);
end
$$;

-- Deletes the profiles and what hangs off them, empties the text of their requests and closes them, removes an account that no longer
-- has a profile. Returns how many profiles went.
create function app.purge_delete(p_ids uuid[], p_now timestamptz)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_holders uuid[];
  v_n integer;
begin
  if cardinality(p_ids) = 0 then
    return 0;
  end if;
  select coalesce(array_agg(distinct k.account_holder_id), '{}') into v_holders from app.account_profile_links k where k.lead_id = any (p_ids);
  update app.privacy_requests
     set details_enc = null, response_enc = null,
         status = case when status in ('open', 'awaiting_second', 'approved') then 'completed' else status end,
         outcome = case when status in ('open', 'awaiting_second', 'approved') then 'erased' else outcome end,
         closed_at = coalesce(closed_at, p_now), closed_by = case when closed_at is null then null else closed_by end,
         actions_taken = actions_taken || '"hard_deleted"'::jsonb, updated_at = now()
   where lead_id = any (p_ids) and tenant_id = app.tenant_id();
  -- A thread that selected one of these profiles, or belongs to an account that goes with them, keeps its row and stops pointing there.
  update app.conversations set selected_lead_id = null where selected_lead_id = any (p_ids) and tenant_id = app.tenant_id();
  delete from app.leads where id = any (p_ids) and tenant_id = app.tenant_id();
  get diagnostics v_n = row_count;
  update app.conversations c set account_holder_id = null
   where c.tenant_id = app.tenant_id() and c.account_holder_id in (
     select h.id from app.account_holders h
      where h.id = any (v_holders) and h.tenant_id = app.tenant_id()
        and not exists (select 1 from app.account_profile_links k where k.account_holder_id = h.id)
   );
  delete from app.account_holders h
   where h.id = any (v_holders) and h.tenant_id = app.tenant_id()
     and not exists (select 1 from app.account_profile_links k where k.account_holder_id = h.id);
  return v_n;
end
$$;

-- p_only limits a run to the named profiles (and the duplicates merged into them): the DPO's re-run of one profile, and the way a test
-- on a shared database runs the purge on its own profiles and nobody else's.
create function api.svc_purge_run(p_now timestamptz default now(), p_only uuid[] default null)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.purge_run_impl(coalesce(p_now, now()), p_only) $$;

-- ---- the notice queue, for the sender -----------------------------------------------------------------------------------------

-- The migration role reads the queue: the caller is the service role, which has no token the policies could pass.
create function app.pending_notices_impl(p_limit integer)
returns table (notice_id uuid, lead_id uuid, enquiry_ref text, erase_on date, queued_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select n.id, n.lead_id, n.enquiry_ref, n.erase_on, n.queued_at
  from app.privacy_notices n
  where n.tenant_id = app.tenant_id() and n.sent_at is null and n.undeliverable_at is null
  order by n.queued_at, n.id
  limit least(greatest(coalesce(p_limit, 100), 0), 1000)
$$;

create function api.svc_pending_privacy_notices(p_limit integer default 100)
returns table (notice_id uuid, lead_id uuid, enquiry_ref text, erase_on date, queued_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$ select * from app.pending_notices_impl(p_limit) $$;

create function app.privacy_notice_mark_impl(p_id uuid, p_at timestamptz, p_delivered boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  perform set_config('app.job', 'privacy_notice', true);
  update app.privacy_notices
     set sent_at = case when p_delivered then p_at end, undeliverable_at = case when p_delivered then null else p_at end, updated_at = now()
   where id = p_id and tenant_id = app.tenant_id() and sent_at is null and undeliverable_at is null;
  get diagnostics v_n = row_count;
  return v_n = 1;
end
$$;

create function api.svc_privacy_notice_done(p_notice_id uuid, p_delivered boolean, p_at timestamptz default now())
returns boolean
language sql
security definer
set search_path = ''
as $$ select app.privacy_notice_mark_impl(p_notice_id, coalesce(p_at, now()), coalesce(p_delivered, false)) $$;

-- ---- the DPO's figures ------------------------------------------------------------------------------------------------------

create function app.privacy_kpis_impl(p_from timestamptz, p_to timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'open_requests', (select count(*) from app.privacy_requests r where r.tenant_id = app.tenant_id() and r.status in ('open', 'awaiting_second')),
    'due_in_14_days', (select count(*) from app.privacy_requests r where r.tenant_id = app.tenant_id() and r.status in ('open', 'awaiting_second') and r.due_at >= now() and r.due_at < now() + interval '14 days'),
    'overdue', (select count(*) from app.privacy_requests r where r.tenant_id = app.tenant_id() and r.status in ('open', 'awaiting_second') and r.due_at < now()),
    'median_days_to_close', (
      select round((percentile_cont(0.5) within group (order by extract(epoch from (r.closed_at - r.received_at)) / 86400.0))::numeric, 1)
      from app.privacy_requests r where r.tenant_id = app.tenant_id() and r.closed_at >= p_from and r.closed_at < p_to and r.status in ('completed', 'rejected')
    ),
    'withdrawals_by_purpose', coalesce((
      select jsonb_object_agg(w.purpose, w.n) from (
        select c.purpose, count(*) as n from app.consents c
        where c.tenant_id = app.tenant_id() and c.withdrawn_at >= p_from and c.withdrawn_at < p_to and c.channel <> 'erasure'
        group by c.purpose
      ) w
    ), '{}'::jsonb),
    'erasures_awaiting_second', (select count(*) from app.privacy_requests r where r.tenant_id = app.tenant_id() and r.kind = 'erasure' and r.status = 'awaiting_second'),
    -- Withdrawals older than one job cycle with a marketing message still scheduled for that person and purpose (target 0).
    'withdrawals_not_applied', case when app.marketing_queue_wired() then (
      select count(*) from (
        select distinct on (c.lead_id, c.purpose) c.lead_id, c.purpose, c.withdrawn_at from app.consents c
        where c.tenant_id = app.tenant_id() order by c.lead_id, c.purpose, c.seq desc
      ) last
      join app.pending_marketing_sends() s on s.lead_id = last.lead_id and s.purpose = last.purpose
      where last.withdrawn_at is not null and last.withdrawn_at < now() - app.job_cycle()
    ) end,
    -- These two need the parent start (R1-M7) and the verified date of birth (R2). Null says "not measured yet", never zero.
    'parent_starts_not_completed', null,
    'profiles_frozen_by_verified_dob', null
  )
$$;

create function api.privacy_kpis(p_from timestamptz default null, p_to timestamptz default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.mfa_ok() is not true or not app.can_wide('privacy.requests') then
    perform app.audit_denied('privacy_kpis', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'privacy_requests');
    return jsonb_build_object('granted', false, 'code', 'not_permitted');
  end if;
  return jsonb_build_object('granted', true, 'kpis', app.privacy_kpis_impl(coalesce(p_from, now() - interval '30 days'), coalesce(p_to, now() + interval '1 second')));
end
$$;

-- ---- ownership and grants --------------------------------------------------------------------------------------------------------

alter function api.svc_purge_run(timestamptz, uuid[]) owner to app_owner;
alter function api.svc_pending_privacy_notices(integer) owner to app_owner;
alter function api.svc_privacy_notice_done(uuid, boolean, timestamptz) owner to app_owner;
alter function api.privacy_kpis(timestamptz, timestamptz) owner to app_owner;
revoke all on function api.svc_purge_run(timestamptz, uuid[]), api.svc_pending_privacy_notices(integer), api.svc_privacy_notice_done(uuid, boolean, timestamptz),
  api.privacy_kpis(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function api.svc_purge_run(timestamptz, uuid[]), api.svc_pending_privacy_notices(integer), api.svc_privacy_notice_done(uuid, boolean, timestamptz) to service_role;
grant execute on function api.privacy_kpis(timestamptz, timestamptz) to authenticated;

revoke all on function app.pending_notices_impl(integer), app.job_cycle(), app.pending_marketing_sends(), app.marketing_queue_wired(), app.purge_run_impl(timestamptz, uuid[]), app.purge_delete(uuid[], timestamptz),
  app.privacy_notice_mark_impl(uuid, timestamptz, boolean), app.privacy_kpis_impl(timestamptz, timestamptz) from public;
grant execute on function app.pending_notices_impl(integer), app.job_cycle(), app.pending_marketing_sends(), app.marketing_queue_wired(), app.purge_run_impl(timestamptz, uuid[]), app.purge_delete(uuid[], timestamptz),
  app.privacy_notice_mark_impl(uuid, timestamptz, boolean), app.privacy_kpis_impl(timestamptz, timestamptz) to app_owner;
