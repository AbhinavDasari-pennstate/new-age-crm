-- R2-M6 T6: the application fee that is not paid (blueprint 7.34). A sent application whose fee is unpaid for 24 hours gets one
-- counsellor task and one service reminder, once, ever, through the abandonment job of R2-M3: the same locks, consent, quiet hours,
-- minor and restriction rules. Only while it can be paid: online payment on, the fee due and no payment waiting. The reminder carries
-- the same link slot, which opens the person's account (the page behind it asks them to sign in).
--
-- app.abandoned_drafts now holds one row for each application and kind: 'draft' (left unfinished) or 'fee' (sent, not paid).

alter table app.abandoned_drafts add column kind text not null default 'draft' check (kind in ('draft', 'fee'));
alter table app.abandoned_drafts drop constraint abandoned_drafts_pkey;
alter table app.abandoned_drafts add primary key (application_id, kind);

alter table app.tasks drop constraint tasks_kind_check;
alter table app.tasks add constraint tasks_kind_check check (kind in ('follow_up', 'application_draft', 'application_fee'));

-- The college writes and registers its own message. It names no amount, so it has no variable. The latest constraints (20261224210100)
-- with fee_reminder added; it carries the link slot as the draft reminder does.
alter table app.templates drop constraint templates_system_use_check;
alter table app.templates add constraint templates_system_use_check
  check (system_use is null or system_use in ('unknown_sender_reply', 'otp_fallback', 'breach_notice', 'draft_reminder', 'document_deficiency', 'fee_reminder'));
alter table app.templates drop constraint templates_system_use;
alter table app.templates add constraint templates_system_use check (
  (position('{{resume}}' in body) > 0) = coalesce(system_use in ('draft_reminder', 'fee_reminder'), false)
  and case system_use
    when 'unknown_sender_reply' then category = 'utility' and channel in ('whatsapp', 'sms') and variable_count = 0
    when 'otp_fallback' then category = 'authentication' and channel = 'whatsapp' and variable_count = 1
    when 'breach_notice' then category = 'utility' and channel in ('sms', 'email') and variable_count = 5
    when 'draft_reminder' then category = 'utility' and consent_purpose = 'application_processing' and variable_count = 0
    when 'document_deficiency' then category = 'utility' and consent_purpose = 'application_processing' and variable_count = 0
    when 'fee_reminder' then category = 'utility' and consent_purpose = 'application_processing' and variable_count = 0
    else true
  end
);

-- Can the application fee be paid now: online payment is on, the fee is due and no payment of it waits.
create function app.fee_payable(p_application_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.payments_on()
    and (select d.code from app.fee_due(p_application_id, 'application_fee') d) = 'due'
    and app.payment_waiting(p_application_id, 'application_fee') is null
$$;

-- When the fee counted as unpaid (24 hours after the application was sent), if the job should take it at this time. Null when not.
create function app.fee_to_remind(p_application_id uuid, p_now timestamptz)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select a.submitted_at + interval '24 hours'
  from app.applications a
  join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
  where a.id = p_application_id and a.tenant_id = app.tenant_id() and a.status = 'submitted' and a.deleted_at is null
    and not exists (select 1 from app.abandoned_drafts d where d.application_id = a.id and d.kind = 'fee')
    and l.deleted_at is null and l.duplicate_of is null and l.restricted_at is null and l.frozen_at is null and l.erasure_state = 'none'
    and a.submitted_at + interval '24 hours' <= p_now
    and app.fee_payable(a.id)
$$;

-- The latest definition (20261224100100) with the fees beside the drafts. A batch holds both, in application id order.
-- ponytail: the sent applications are checked one by one, like the drafts; an index-backed list is for tens of thousands.
create or replace function app.abandonment_run_impl(p_now timestamptz, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_tenant uuid := app.tenant_id();
  v_at timestamptz := app.after_quiet_hours(coalesce(p_now, now()));
  v_abandoned integer := 0;
  v_tasks integer := 0;
  v_reminders integer := 0;
  r record;
  l app.leads;
  t record;
  v_left timestamptz;
  v_skip text;
  v_task uuid;
  v_send uuid;
  v_reason text;
  v_lang text;
begin
  perform set_config('app.job', 'abandonment', true);
  for r in
    select c.id, c.lead_id, c.kind from (
      select a.id, a.lead_id, 'draft'::text as kind from app.applications a
      where a.tenant_id = v_tenant and a.status = 'draft' and a.deleted_at is null and a.updated_at <= v_now - interval '48 hours'
        and app.draft_to_remind(a.id, v_now) is not null
      union all
      select a.id, a.lead_id, 'fee' from app.applications a
      where a.tenant_id = v_tenant and a.status = 'submitted' and a.deleted_at is null and a.submitted_at <= v_now - interval '24 hours'
        and app.payments_on() and app.fee_to_remind(a.id, v_now) is not null
    ) c
    order by c.id
    limit least(greatest(coalesce(p_limit, 50), 1), 500)
  loop
    select * into l from app.leads x where x.id = r.lead_id and x.tenant_id = v_tenant for update skip locked;
    continue when not found;
    perform 1 from app.applications a where a.id = r.id and a.lead_id = r.lead_id for update skip locked;
    continue when not found;
    -- Again, now that nobody can change them.
    v_left := case r.kind when 'draft' then app.draft_to_remind(r.id, v_now) else app.fee_to_remind(r.id, v_now) end;
    continue when v_left is null;

    v_skip := case
      when app.consent_in_force(l.id, 'application_processing') is not true or app.consent_withdrawn_at(l.id, 'application_processing') is not null then 'no_consent'
      when app.consent_withdrawn_at(l.id, 'counselling_contact') is not null then 'contact_withdrawn'
      when exists (select 1 from app.handover_cases c where c.lead_id = l.id and c.status in ('open', 'recovery')) then 'handover_open'
      when exists (select 1 from app.stages s where s.tenant_id = v_tenant and s.code = l.stage and s.kind = 'closed') then 'closed'
    end;
    insert into app.abandoned_drafts (application_id, kind, tenant_id, lead_id, abandoned_at, skip_code, created_at)
    values (r.id, r.kind, v_tenant, l.id, v_left, v_skip, v_now)
    on conflict (application_id, kind) do nothing;
    continue when not found;
    v_abandoned := v_abandoned + 1;
    continue when v_skip is not null;

    -- The task is made whether or not a message can go. Due a day after the message's time. Nobody's lead: nobody's task until it has an owner.
    insert into app.tasks (tenant_id, lead_id, kind, due_at, assignee_id, created_at, updated_at)
    values (v_tenant, l.id, case r.kind when 'draft' then 'application_draft' else 'application_fee' end, v_at + interval '24 hours', l.owner_id, v_now, v_now)
    returning id into v_task;
    insert into app.interactions (tenant_id, lead_id, kind, detail, actor_kind, occurred_at, created_at)
    values (v_tenant, l.id, 'follow_up', jsonb_build_object('task_id', v_task, 'due_at', v_at + interval '24 hours', 'state', 'scheduled', 'reason', case r.kind when 'draft' then 'draft_left' else 'fee_unpaid' end),
            'system', v_now, v_now);
    v_tasks := v_tasks + 1;

    -- The first template that may go. A message the person can read matters more than the channel: WhatsApp, SMS, email in the language
    -- of their application notice, and only when none of those may go, the same order in the other language.
    select n.language into v_lang from app.consents c join app.consent_notices n on n.id = c.notice_id
      where c.lead_id = l.id and c.purpose = 'application_processing' order by c.seq desc limit 1;
    v_send := null;
    v_reason := 'no_template';
    for t in
      select x.id from app.templates x
      where x.tenant_id = v_tenant and x.system_use = case r.kind when 'draft' then 'draft_reminder' else 'fee_reminder' end and x.active
      order by x.language is distinct from v_lang, array_position(array['whatsapp', 'sms', 'email'], x.channel), x.id
    loop
      v_reason := app.send_block_reason(l.id, t.id, v_now);
      if v_reason is null then
        v_send := app.queue_send_impl(l.id, t.id, null, 0, v_at);
        v_reminders := v_reminders + 1;
        exit;
      end if;
    end loop;
    update app.abandoned_drafts set task_id = v_task, send_id = v_send, skip_code = case when v_send is null then v_reason end
    where application_id = r.id and kind = r.kind;
  end loop;
  return jsonb_build_object('abandoned', v_abandoned, 'tasks', v_tasks, 'reminders', v_reminders);
end
$$;

-- The latest definition (20261224100200) with the fee reminder's own reason: a fee that can no longer be paid, or a lead closed since.
create or replace function app.draft_send_block_reason(s app.message_sends, p_now timestamptz)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  d app.abandoned_drafts;
begin
  select * into d from app.abandoned_drafts x where x.send_id = s.id and x.tenant_id = s.tenant_id;
  if not found then
    return null;
  end if;
  if d.kind = 'fee' then
    if not app.fee_payable(d.application_id)
       or exists (select 1 from app.leads l join app.stages g on g.tenant_id = l.tenant_id and g.code = l.stage where l.id = s.lead_id and g.kind = 'closed') then
      return 'fee_not_due';
    end if;
  -- The draft can no longer be finished (sent, removed, its intake closed since), was gone back to, or the college has closed the lead.
  elsif not exists (
       select 1 from app.applications a join app.intakes i on i.id = a.intake_id
       where a.id = d.application_id and a.status = 'draft' and a.deleted_at is null and i.deleted_at is null
         and (i.closes_on is null or i.closes_on >= (p_now at time zone 'Asia/Kolkata')::date))
     or app.draft_left_at(d.application_id) > d.abandoned_at
     or exists (select 1 from app.leads l join app.stages g on g.tenant_id = l.tenant_id and g.code = l.stage where l.id = s.lead_id and g.kind = 'closed') then
    return 'draft_moved';
  end if;
  if exists (select 1 from app.leads l where l.id = s.lead_id and (l.restricted_at is not null or l.frozen_at is not null)) then
    return 'lead_unavailable';
  end if;
  if app.consent_withdrawn_at(s.lead_id, 'counselling_contact') is not null then
    return 'contact_withdrawn';
  end if;
  if exists (select 1 from app.handover_cases c where c.lead_id = s.lead_id and c.status in ('open', 'recovery')) then
    return 'handover_open';
  end if;
  -- A queue nobody sent for days must not wake up.
  if p_now > s.scheduled_at + interval '3 days' then
    return 'too_late';
  end if;
  return null;
end
$$;

-- The latest definition (20261224100100): a lead's first owner gets its open fee task too.
create or replace function app.draft_task_gets_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update app.tasks set assignee_id = new.owner_id, updated_at = now()
  where lead_id = new.id and tenant_id = new.tenant_id and kind in ('application_draft', 'application_fee') and status = 'open' and assignee_id is null;
  return null;
end
$$;

-- The latest definition (20261224100100), told which row it means now that there can be two.
create or replace function app.draft_left_draft()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update app.tasks set status = 'cancelled', updated_at = now()
  where id = (select d.task_id from app.abandoned_drafts d where d.application_id = new.id and d.kind = 'draft') and status = 'open';
  update app.message_sends set status = 'cancelled', cancel_code = 'draft_sent', updated_at = now()
  where id = (select d.send_id from app.abandoned_drafts d where d.application_id = new.id and d.kind = 'draft') and status = 'queued';
  return null;
end
$$;

-- A sent application that moves on (the fee is paid or waived, withdrawn, rejected, free) closes its fee task and stops a reminder
-- still queued.
create function app.fee_settled()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update app.tasks set status = 'cancelled', updated_at = now()
  where id = (select d.task_id from app.abandoned_drafts d where d.application_id = new.id and d.kind = 'fee') and status = 'open';
  update app.message_sends set status = 'cancelled', cancel_code = 'fee_not_due', updated_at = now()
  where id = (select d.send_id from app.abandoned_drafts d where d.application_id = new.id and d.kind = 'fee') and status = 'queued';
  return null;
end
$$;
create trigger fee_settled after update of status on app.applications
  for each row when (old.status = 'submitted' and new.status <> 'submitted') execute function app.fee_settled();

-- The latest definition (20261224120200): the Overview's recovered drafts are drafts only.
create or replace function app.draft_recovery(p_from date, p_to date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with g as materialized (select app.lead_grants_for('report.aggregate') as v)
  select jsonb_build_object('abandoned', count(*), 'recovered', count(*) filter (where a.submitted_at is not null))
  from app.abandoned_drafts d
  cross join g
  join app.applications a on a.id = d.application_id and a.deleted_at is null
  join app.leads l on l.id = d.lead_id
  where d.tenant_id = app.tenant_id() and d.kind = 'draft'
    and d.abandoned_at >= p_from::timestamp at time zone 'Asia/Kolkata' and d.abandoned_at < (p_to + 1)::timestamp at time zone 'Asia/Kolkata'
    and l.duplicate_of is null and l.deleted_at is null and l.restricted_at is null and l.frozen_at is null
    and ((g.v).every_row or l.owner_id = (g.v).owner_id or l.team_id = any ((g.v).team_ids)
      or l.interested_programme_ids && (g.v).programme_ids or l.id = any ((g.v).linked_ids)
      or (cardinality((g.v).queues) > 0 and app.grants_allow(g.v, l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids)))
$$;

revoke all on function app.fee_payable(uuid), app.fee_to_remind(uuid, timestamptz), app.fee_settled() from public;
grant execute on function app.fee_payable(uuid), app.fee_to_remind(uuid, timestamptz), app.fee_settled() to app_owner;
