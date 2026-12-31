-- R2-M3 T1: the reminder for an unfinished application is checked again as it leaves, and the claim names the application for its link.

-- Why a queued reminder may no longer go, or null. Asked before the ordinary checks, which run too (restriction, contact, consent).
create function app.draft_send_block_reason(s app.message_sends, p_now timestamptz)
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
  -- The draft can no longer be finished (sent, removed, its intake closed since), was gone back to, or the college has closed the lead.
  if not exists (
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
revoke all on function app.draft_send_block_reason(app.message_sends, timestamptz) from public;
grant execute on function app.draft_send_block_reason(app.message_sends, timestamptz) to app_owner;

-- The latest definition (20261220100200) with that one branch added.
create or replace function app.queued_send_block_reason(s app.message_sends, p_now timestamptz)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_now_bidx text;
begin
  if s.purpose = 'breach_notice' then
    return app.breach_send_block_reason(s);
  end if;
  -- R2-M3: a reminder for an unfinished application has reasons of its own, before the ordinary ones.
  v_code := app.draft_send_block_reason(s, p_now);
  if v_code is not null then
    return v_code;
  end if;
  if s.conversation_id is not null then
    v_code := app.reply_block_reason(s.conversation_id, s.template_id, p_now);
    if v_code is not null or s.lead_id is null then
      return v_code;
    end if;
    if s.template_id is null then
      -- Free text has no consent to ask for, but the profile it is about must still be there: one restricted, frozen, deleted or merged since
      -- the reply was queued is not written to (R1-M12: a restricted profile is not there).
      if not exists (
        select 1 from app.leads l
        where l.id = s.lead_id and l.tenant_id = s.tenant_id and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none'
          and l.restricted_at is null and l.frozen_at is null
      ) then
        return 'lead_unavailable';
      end if;
      return null;
    end if;
  end if;
  v_code := app.send_block_reason(s.lead_id, s.template_id, p_now);
  if v_code is not null then
    return v_code;
  end if;
  select case when s.channel = 'email' then l.email_bidx else l.phone_bidx end into v_now_bidx from app.leads l where l.id = s.lead_id;
  -- The consent covers the number the profile holds now. A send queued for another number is not that number's.
  if v_now_bidx is distinct from s.dest_bidx then
    return 'contact_changed';
  end if;
  return null;
end
$$;

-- The latest definition (20261219600300) with resume_application_id added, and a reminder left in the queue while it is quiet (21:00 to
-- 09:00 IST), however it got there: queued late, tried again, or waiting for a stopped worker.
create or replace function app.claim_sends_impl(p_limit integer, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_out jsonb := '[]'::jsonb;
  s app.message_sends;
  t app.templates;
  v_code text;
  v_dest record;
begin
  perform set_config('app.job', 'messaging', true);
  -- A send whose worker never answered may have gone. A message goes at most once, so it is not tried again: staff see it failed.
  update app.message_sends set status = 'failed', cancel_code = 'lease_expired', updated_at = v_now
  where tenant_id = app.tenant_id() and status = 'sending' and claimed_at < v_now - interval '10 minutes';
  for s in
    select * from app.message_sends x
    where x.tenant_id = app.tenant_id() and x.status = 'queued' and x.scheduled_at <= v_now
      -- Held reminders are passed over here, so they never use up the batch.
      and (app.after_quiet_hours(v_now) <= v_now or not exists (select 1 from app.abandoned_drafts d where d.send_id = x.id and d.tenant_id = x.tenant_id))
    order by x.scheduled_at, x.id
    limit greatest(coalesce(p_limit, 20), 0)
    for update skip locked
  loop
    -- The check again, just before it leaves.
    v_code := app.queued_send_block_reason(s, v_now);
    if v_code is not null then
      update app.message_sends set status = 'cancelled', cancel_code = v_code, updated_at = v_now where id = s.id;
      continue;
    end if;
    select * into v_dest from app.send_destination(s.id);
    if not found then
      update app.message_sends set status = 'cancelled', cancel_code = 'no_contact', updated_at = v_now where id = s.id;
      continue;
    end if;
    update app.message_sends set status = 'sending', claimed_at = v_now, attempts = attempts + 1, updated_at = v_now where id = s.id;
    select * into t from app.templates x where x.id = s.template_id;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'id', s.id, 'channel', s.channel, 'purpose', s.purpose, 'lead_id', s.lead_id, 'conversation_id', s.conversation_id,
      'resume_application_id', (select d.application_id from app.abandoned_drafts d where d.send_id = s.id),
      'subject_id', v_dest.subject_id, 'dest_enc', encode(v_dest.ciphertext, 'hex'), 'enquiry_ref', (select l.enquiry_ref from app.leads l where l.id = s.lead_id),
      'vars_enc', encode(s.vars_enc, 'hex'), 'free_text_enc', encode(s.free_text_enc, 'hex'), 'attempts', s.attempts + 1,
      'template', case when t.id is null then null else jsonb_build_object(
        'id', t.id, 'code', t.code, 'name', t.name, 'channel', t.channel, 'language', t.language, 'category', t.category, 'subject', t.subject,
        'body', t.body, 'variable_count', t.variable_count, 'dlt_template_id', t.dlt_template_id, 'dlt_header', t.dlt_header,
        'dlt_category', t.dlt_category, 'wa_template_name', t.wa_template_name, 'wa_approval_status', t.wa_approval_status, 'system_use', t.system_use) end
    ));
  end loop;
  return v_out;
end
$$;
