-- R2-M3 T1: abandonment recovery (blueprint 7.34). A draft nobody has touched for 48 hours gets one counsellor task and one service
-- reminder, once, ever. app.abandoned_drafts holds one row per draft that was left: its primary key is the guarantee. A person who
-- has opted out, is in a turning-18 handover, or whose lead is closed gets a row (the Overview figure counts it) and nothing else; a
-- profile that is restricted, frozen, merged or deleted gets nothing at all.

create table app.abandoned_drafts (
  application_id uuid primary key references app.applications (id) on delete cascade,
  tenant_id uuid not null references app.tenants (id),
  lead_id uuid not null references app.leads (id) on delete cascade,
  -- When the draft counted as left: 48 hours after its last change. A later change moves past it.
  abandoned_at timestamptz not null,
  task_id uuid references app.tasks (id) on delete set null,
  send_id uuid references app.message_sends (id) on delete set null,
  -- Why there is no message: no_consent, contact_withdrawn, handover_open, closed (no task either), no_template or the guard's reason.
  skip_code text,
  created_at timestamptz not null default now(),
  created_by uuid
);
create index abandoned_drafts_lead_idx on app.abandoned_drafts (lead_id);
create index abandoned_drafts_send_idx on app.abandoned_drafts (send_id) where send_id is not null;
create index abandoned_drafts_task_idx on app.abandoned_drafts (task_id) where task_id is not null;
create index abandoned_drafts_when_idx on app.abandoned_drafts (tenant_id, abandoned_at);

alter table app.abandoned_drafts owner to app_owner;
alter table app.abandoned_drafts enable row level security;
alter table app.abandoned_drafts force row level security;
revoke all on table app.abandoned_drafts from public, anon, authenticated, service_role;
-- No role reads or writes it directly: only the functions below, owned by the migration role.
create policy abandoned_drafts_none on app.abandoned_drafts for all using (false) with check (false);
create trigger audit_write after insert or update or delete on app.abandoned_drafts for each row execute function app.audit_write('application_id');
create trigger audit_truncate after truncate on app.abandoned_drafts for each statement execute function app.audit_truncate();
alter table app.abandoned_drafts enable always trigger audit_write;
alter table app.abandoned_drafts enable always trigger audit_truncate;

alter table app.tasks drop constraint tasks_kind_check;
alter table app.tasks add constraint tasks_kind_check check (kind in ('follow_up', 'application_draft'));

-- A draft is left 48 hours after the last change to the application or to one of its documents.
create function app.draft_left_at(p_application_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(a.updated_at, (select max(d.updated_at) from app.documents d where d.application_id = a.id)) + interval '48 hours'
  from app.applications a where a.id = p_application_id
$$;

-- When the draft counted as left, if the job should take it at this time: every condition of a candidate, asked once when it is picked
-- and again under the locks. Null when not.
create function app.draft_to_remind(p_application_id uuid, p_now timestamptz)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select app.draft_left_at(a.id)
  from app.applications a
  join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
  join app.intakes i on i.id = a.intake_id
  where a.id = p_application_id and a.tenant_id = app.tenant_id() and a.status = 'draft' and a.deleted_at is null
    and not exists (select 1 from app.abandoned_drafts d where d.application_id = a.id)
    and l.deleted_at is null and l.duplicate_of is null and l.restricted_at is null and l.frozen_at is null and l.erasure_state = 'none'
    and i.deleted_at is null and i.opens_on <= (p_now at time zone 'Asia/Kolkata')::date
    and (i.closes_on is null or i.closes_on >= (p_now at time zone 'Asia/Kolkata')::date)
    and app.draft_left_at(a.id) <= p_now
$$;

-- Quiet hours (blueprint 7.24): nothing leaves between 21:00 and 09:00 IST; it waits for the next 09:00.
create function app.after_quiet_hours(p_at timestamptz)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select case
    when (p_at at time zone 'Asia/Kolkata')::time >= time '21:00' then (((p_at at time zone 'Asia/Kolkata')::date + 1) + time '09:00') at time zone 'Asia/Kolkata'
    when (p_at at time zone 'Asia/Kolkata')::time < time '09:00' then ((p_at at time zone 'Asia/Kolkata')::date + time '09:00') at time zone 'Asia/Kolkata'
    else p_at
  end
$$;

-- The job's work, one batch. The lead row is taken first and then the application (the order the save path uses), and neither is ever
-- waited for, so a run beside a save, a submit, an assignment, an erasure or another run skips that draft and leaves it for next time.
-- ponytail: the candidates are every draft with no row yet, checked one by one; an index-backed list is for when a college has tens of thousands.
create function app.abandonment_run_impl(p_now timestamptz, p_limit integer)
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
    select a.id, a.lead_id from app.applications a
    where a.tenant_id = v_tenant and a.status = 'draft' and a.deleted_at is null and a.updated_at <= v_now - interval '48 hours'
      and app.draft_to_remind(a.id, v_now) is not null
    order by a.id
    limit least(greatest(coalesce(p_limit, 50), 1), 500)
  loop
    select * into l from app.leads x where x.id = r.lead_id and x.tenant_id = v_tenant for update skip locked;
    continue when not found;
    perform 1 from app.applications a where a.id = r.id and a.lead_id = r.lead_id for update skip locked;
    continue when not found;
    -- Again, now that nobody can change them.
    v_left := app.draft_to_remind(r.id, v_now);
    continue when v_left is null;

    v_skip := case
      when app.consent_in_force(l.id, 'application_processing') is not true or app.consent_withdrawn_at(l.id, 'application_processing') is not null then 'no_consent'
      when app.consent_withdrawn_at(l.id, 'counselling_contact') is not null then 'contact_withdrawn'
      when exists (select 1 from app.handover_cases c where c.lead_id = l.id and c.status in ('open', 'recovery')) then 'handover_open'
      when exists (select 1 from app.stages s where s.tenant_id = v_tenant and s.code = l.stage and s.kind = 'closed') then 'closed'
    end;
    insert into app.abandoned_drafts (application_id, tenant_id, lead_id, abandoned_at, skip_code, created_at)
    values (r.id, v_tenant, l.id, v_left, v_skip, v_now)
    on conflict (application_id) do nothing;
    continue when not found;
    v_abandoned := v_abandoned + 1;
    continue when v_skip is not null;

    -- The task is made whether or not a message can go. Due a day after the message's time. Nobody's lead: nobody's task until it has an owner.
    insert into app.tasks (tenant_id, lead_id, kind, due_at, assignee_id, created_at, updated_at)
    values (v_tenant, l.id, 'application_draft', v_at + interval '24 hours', l.owner_id, v_now, v_now)
    returning id into v_task;
    insert into app.interactions (tenant_id, lead_id, kind, detail, actor_kind, occurred_at, created_at)
    values (v_tenant, l.id, 'follow_up', jsonb_build_object('task_id', v_task, 'due_at', v_at + interval '24 hours', 'state', 'scheduled', 'reason', 'draft_left'),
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
      where x.tenant_id = v_tenant and x.system_use = 'draft_reminder' and x.active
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
    where application_id = r.id;
  end loop;
  return jsonb_build_object('abandoned', v_abandoned, 'tasks', v_tasks, 'reminders', v_reminders);
end
$$;

-- Like assignment (20261221200102): a run that would wait for a lock gives up after a fifth of a second and the worker tries again, so a
-- person's transaction is never the one the database aborts.
create function api.svc_abandonment_run(p_now timestamptz default null, p_limit integer default 50)
returns jsonb
language sql
security definer
set search_path = ''
set lock_timeout = '200ms'
as $$ select app.abandonment_run_impl(p_now, p_limit) $$;

-- A lead with no owner: whoever gets it first gets its open reminder task too.
create function app.draft_task_gets_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update app.tasks set assignee_id = new.owner_id, updated_at = now()
  where lead_id = new.id and tenant_id = new.tenant_id and kind = 'application_draft' and status = 'open' and assignee_id is null;
  return null;
end
$$;
create trigger draft_task_gets_owner after update of owner_id on app.leads
  for each row when (old.owner_id is null and new.owner_id is not null) execute function app.draft_task_gets_owner();

-- A draft that is sent (or leaves draft for any reason) closes its task and stops a reminder still queued.
create function app.draft_left_draft()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update app.tasks set status = 'cancelled', updated_at = now()
  where id = (select d.task_id from app.abandoned_drafts d where d.application_id = new.id) and status = 'open';
  update app.message_sends set status = 'cancelled', cancel_code = 'draft_sent', updated_at = now()
  where id = (select d.send_id from app.abandoned_drafts d where d.application_id = new.id) and status = 'queued';
  return null;
end
$$;
create trigger draft_left_draft after update of status on app.applications
  for each row when (old.status = 'draft' and new.status <> 'draft') execute function app.draft_left_draft();

alter function api.svc_abandonment_run(timestamptz, integer) owner to app_owner;
revoke all on function api.svc_abandonment_run(timestamptz, integer) from public, anon, authenticated;
grant execute on function api.svc_abandonment_run(timestamptz, integer) to service_role;
revoke all on function app.draft_left_at(uuid), app.draft_to_remind(uuid, timestamptz), app.after_quiet_hours(timestamptz),
  app.abandonment_run_impl(timestamptz, integer), app.draft_task_gets_owner(), app.draft_left_draft() from public;
grant execute on function app.draft_left_at(uuid), app.draft_to_remind(uuid, timestamptz), app.after_quiet_hours(timestamptz),
  app.abandonment_run_impl(timestamptz, integer), app.draft_task_gets_owner(), app.draft_left_draft() to app_owner;
