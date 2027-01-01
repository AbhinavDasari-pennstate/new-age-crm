-- Gate item 2: the officer's two counts that read "not available yet" are numbers now. Owner and grants stay as they are.
create or replace function app.privacy_kpis_impl(p_from timestamptz, p_to timestamptz)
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
    -- Opened more than seven days ago and never finished: all of them, whatever the period asked for.
    'parent_starts_not_completed', (select count(*) from app.parent_starts p where p.tenant_id = app.tenant_id() and p.completed_at is null and p.opened_at < now() - interval '7 days'),
    -- Frozen under 18 and still there. An erased profile is gone; one held for an approved erasure was never frozen.
    'profiles_frozen_by_verified_dob', (select count(*) from app.leads l where l.tenant_id = app.tenant_id() and l.frozen_at is not null and l.deleted_at is null)
  )
$$;
