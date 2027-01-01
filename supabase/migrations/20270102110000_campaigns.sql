-- R3-M4: campaigns (blueprint 7.23). A campaign is a saved view, an approved marketing text and a time. Nothing leaves
-- except through app.message_sends and app.queued_send_block_reason, the check every send already passes: a campaign only
-- adds reasons to refuse. The screens show counts, so no function here answers with a name, a number or a profile id.
--
-- Rows are written only by the app.*_impl functions below (owned by the migration role), each called after its api function
-- has checked the caller, so no row policy lets anyone move a campaign to sent.

create table app.campaigns (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  name text not null check (char_length(name) between 1 and 80 and name !~ '[[:cntrl:]]'),
  -- A copy of the saved view at the time it was picked, without its search text and contact indexes.
  view_name text not null,
  filters jsonb not null check (jsonb_typeof(filters) = 'object'),
  template_id uuid not null references app.templates (id),
  state text not null default 'draft' check (state in ('draft', 'sent', 'stopped')),
  -- The text as sent, and the WhatsApp template name it went by.
  text text,
  subject text,
  wa_template_name text,
  scheduled_at timestamptz,
  audience integer,
  left_out jsonb,
  sent_by uuid,
  sent_at timestamptz,
  stopped_by uuid,
  stopped_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create index campaigns_tenant_idx on app.campaigns (tenant_id, created_at desc);

alter table app.campaigns owner to app_owner;
alter table app.campaigns enable row level security;
alter table app.campaigns force row level security;
revoke all on table app.campaigns from public, anon, authenticated, service_role;

create policy campaigns_select on app.campaigns for select
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('campaign.manage'));

create trigger audit_write after insert or update or delete on app.campaigns for each row execute function app.audit_write('id');
create trigger audit_truncate after truncate on app.campaigns for each statement execute function app.audit_truncate();
alter table app.campaigns enable always trigger audit_write;
alter table app.campaigns enable always trigger audit_truncate;

alter table app.message_sends
  add column campaign_id uuid references app.campaigns (id),
  add column campaign_test boolean not null default false;
-- A campaign reaches a profile once.
create unique index message_sends_campaign_once_idx on app.message_sends (campaign_id, lead_id) where campaign_id is not null and not campaign_test;
create index message_sends_campaign_idx on app.message_sends (campaign_id) where campaign_id is not null;

-- The latest answer given on a number or an address.
create index consents_phone_purpose_idx on app.consents (tenant_id, phone_bidx, purpose, seq desc) where phone_bidx is not null;
create index consents_email_purpose_idx on app.consents (tenant_id, email_bidx, purpose, seq desc) where email_bidx is not null;

-- ---- the extra reasons -------------------------------------------------------------------------------------------------

-- Was the last answer for this purpose on this number or address a withdrawal? The ledger binds each answer to the contact it was
-- given on, so this sees every profile that holds or held it, merged or not.
create function app.campaign_number_withdrawn(p_channel text, p_bidx text, p_purpose text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_channel = 'email' then
    return coalesce((select c.withdrawn_at is not null from app.consents c
      where c.tenant_id = app.tenant_id() and c.email_bidx = p_bidx and c.purpose = p_purpose order by c.seq desc limit 1), false);
  end if;
  return coalesce((select c.withdrawn_at is not null from app.consents c
    where c.tenant_id = app.tenant_id() and c.phone_bidx = p_bidx and c.purpose = p_purpose order by c.seq desc limit 1), false);
end
$$;

-- What app.send_block_reason does not ask. Null when a campaign message may go.
create function app.campaign_extra_reason(p_lead uuid, p_channel text, p_purpose text, p_now timestamptz default now())
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l app.leads;
  v_bidx text;
begin
  select * into l from app.leads x where x.id = p_lead and x.tenant_id = app.tenant_id();
  if not found then
    return 'lead_unavailable';
  end if;
  if p_purpose <> 'counselling_contact' and exists (select 1 from app.handover_cases h where h.lead_id = l.id and h.status in ('open', 'recovery')) then
    return 'handover_open';
  end if;
  if l.deleted_at is not null or l.duplicate_of is not null or l.erasure_state <> 'none' or l.restricted_at is not null or l.frozen_at is not null then
    return 'lead_unavailable';
  end if;
  v_bidx := case when p_channel = 'email' then l.email_bidx else l.phone_bidx end;
  if v_bidx is not null and app.campaign_number_withdrawn(p_channel, v_bidx, p_purpose) then
    return 'withdrawn';
  end if;
  -- The question every campaign asks (C-2).
  if not app.outreach_allowed(l.id, p_purpose, (p_now at time zone 'Asia/Kolkata')::date) then
    return 'lead_unavailable';
  end if;
  return null;
end
$$;

-- The profiles that have any answer in the ledger for a purpose, for the cheap refusal below.
create function app.campaign_ledger(p_purpose text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct c.lead_id from app.consents c where c.tenant_id = app.tenant_id() and c.purpose = p_purpose
$$;

-- Every profile a view holds for a marketing text, with why it is left out (null: it is sent). Owned by app_owner, so the
-- caller's row policies apply and a restricted or frozen profile is not there at all. The cheap refusals come first; only
-- the shared check can let a profile in, and it is asked again when the message leaves. That check costs about 0.2 ms a profile, so a
-- view with more than twice the queue limit left after the cheap refusals is not judged at all: each of those answers too_many.
create function app.campaign_audience(p_filters jsonb, p_template uuid, p_now timestamptz default now())
returns table (lead_id uuid, code text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t app.templates;
begin
  select * into t from app.templates x where x.id = p_template;
  return query execute format($q$
    with in_view as materialized (
      select l.id, l.created_at, case when $1 = 'email' then l.email_bidx else l.phone_bidx end as bidx,
             l.marketing_blocked, app.is_adult(l.dob_declared, l.dob_verified, ($2 at time zone 'Asia/Kolkata')::date) as adult
      from app.leads l
      where l.tenant_id = app.tenant_id() and %s
    ),
    sifted as materialized (
      select v.id, v.created_at, v.bidx,
             case when v.bidx is null then 'no_contact'
                  when v.marketing_blocked then 'marketing_blocked'
                  when not v.adult then 'minor_marketing'
                  when g.id is null then 'no_opt_in' end as code
      from in_view v
      left join app.campaign_ledger($4) g(id) on g.id = v.id
    ),
    judged as materialized (
      select f.id, f.created_at, f.bidx, case
               when f.code is not null then f.code
               when (select count(*) from sifted c where c.code is null) > 2 * app.campaign_queue_limit() then 'too_many'
               else coalesce(app.send_block_reason(f.id, $3, $2), app.campaign_extra_reason(f.id, $1, $4, $2)) end as code
      from sifted f
    )
    -- One number gets one message, however many profiles hold it.
    select j.id,
           case when j.code is null and row_number() over (partition by j.code is null, j.bidx order by j.created_at, j.id) > 1 then 'same_contact' else j.code end
    from judged j
  $q$, app.lead_where(p_filters))
  using t.channel, p_now, p_template, t.consent_purpose;
end
$$;

-- ---- reasons that stop a queued campaign message -------------------------------------------------------------------------

-- The campaign's own reasons. A test is not the campaign: none of these three apply to it.
create function app.campaign_send_block_reason(s app.message_sends, p_now timestamptz)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c app.campaigns;
  t app.templates;
begin
  if s.campaign_test then
    return null;
  end if;
  select * into c from app.campaigns x where x.id = s.campaign_id and x.tenant_id = s.tenant_id;
  if not found or c.state <> 'sent' then
    return 'campaign_stopped';
  end if;
  select * into t from app.templates x where x.id = s.template_id and x.tenant_id = s.tenant_id;
  if t.body is distinct from c.text or t.subject is distinct from c.subject or t.wa_template_name is distinct from c.wa_template_name
     or t.category is distinct from 'marketing' or t.variable_count is distinct from 0 then
    return 'template_changed';
  end if;
  if p_now > c.scheduled_at + interval '3 days' then
    return 'too_late';
  end if;
  return null;
end
$$;

-- The one decision for a queued campaign message: the campaign's own reasons, the shared check, the contact it was queued for, and
-- what the shared check does not ask.
create function app.campaign_queued_reason(s app.message_sends, p_now timestamptz)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text := coalesce(app.campaign_send_block_reason(s, p_now), app.send_block_reason(s.lead_id, s.template_id, p_now));
begin
  if v_code is not null then
    return v_code;
  end if;
  if (select case when s.channel = 'email' then l.email_bidx else l.phone_bidx end from app.leads l where l.id = s.lead_id) is distinct from s.dest_bidx then
    return 'contact_changed';
  end if;
  return app.campaign_extra_reason(s.lead_id, s.channel, s.purpose, p_now);
end
$$;

-- The latest definition (20261224220000) with the campaign's branch added; every other message is judged as before.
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
  if s.campaign_id is not null then
    return app.campaign_queued_reason(s, p_now);
  end if;
  if s.purpose = 'breach_notice' then
    return app.breach_send_block_reason(s);
  end if;
  -- R2-M3: a reminder for an unfinished application has reasons of its own, before the ordinary ones.
  v_code := app.draft_send_block_reason(s, p_now);
  if v_code is not null then
    return v_code;
  end if;
  -- R2-M5: a message that asks for documents has reasons of its own too.
  v_code := app.deficiency_send_block_reason(s);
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

-- The latest definition (20261224100200); campaign messages wait for quiet hours to end, and go after every other message (a test
-- waits for quiet hours only).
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
      and (x.campaign_id is null or app.after_quiet_hours(v_now) <= v_now)
    order by (x.campaign_id is not null and not x.campaign_test), x.scheduled_at, x.id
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

-- The latest definition (20261219800100). A campaign message is not a person's contact: the line is the system's, and the
-- profile stays untouched, and waiting, until staff reach it.
create or replace function app.mark_sent_impl(p_send_id uuid, p_provider text, p_provider_message_id text, p_body_enc bytea, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  s app.message_sends;
  v_lead uuid;
  v_interaction uuid;
  v_stamp boolean;
  v_actor uuid;
begin
  perform set_config('app.job', 'messaging', true);
  select * into s from app.message_sends x where x.id = p_send_id and x.tenant_id = app.tenant_id() for update;
  if not found then
    return jsonb_build_object('status', 'unknown_send');
  end if;
  if s.status = 'sent' then
    return jsonb_build_object('status', 'already_sent', 'interaction_id', s.interaction_id);
  end if;
  v_lead := s.lead_id;
  if v_lead is null then
    v_lead := (select l[1] from (select app.live_leads_for_phone(c.phone_bidx) as l from app.conversations c where c.id = s.conversation_id) q where cardinality(l) = 1);
  end if;
  -- Stamped as chosen only where there was a choice: two or more live profiles held the number. A one-profile thread's line is that profile's by
  -- the number, and a pick made later must never take it away.
  v_stamp := s.conversation_id is not null and s.lead_id is not null
    and cardinality(app.live_leads_for_phone((select c.phone_bidx from app.conversations c where c.id = s.conversation_id))) > 1;
  v_actor := case when s.campaign_id is null then s.queued_by end;
  insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, body_enc, template_id, provider_message_id, delivery_status, delivery_updated_at,
                                actor_id, actor_kind, occurred_at, picked_at, picked_by)
  values (s.tenant_id, v_lead, s.conversation_id, s.channel, 'outbound', p_body_enc, s.template_id, p_provider_message_id, 'sent', v_now,
          v_actor, case when v_actor is null then 'system' else 'staff' end, v_now, case when v_stamp then v_now end, case when v_stamp then s.queued_by end)
  returning id into v_interaction;
  update app.message_sends set status = 'sent', sent_at = v_now, provider_message_id = p_provider_message_id, interaction_id = v_interaction, updated_at = v_now where id = s.id;
  if v_lead is not null then
    update app.leads set last_activity_at = case when s.campaign_id is null then v_now else last_activity_at end, updated_at = v_now where id = v_lead;
  end if;
  return jsonb_build_object('status', 'sent', 'interaction_id', v_interaction);
end
$$;

-- ---- what is written -----------------------------------------------------------------------------------------------------

-- The codes our own sender refuses with before any provider is given a message. The same list as app.communications_impl
-- holds, which campaign_send.test.sql checks.
create function app.campaign_own_refusals()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['no_provider', 'dnd', 'dnd_not_configured', 'dnd_unavailable', 'template_unregistered', 'text_not_allowed', 'channel_mismatch',
               'bad_variables', 'has_aadhaar', 'no_reference', 'no_withdraw_link', 'no_resume_link', 'bad_template']
$$;

-- At most this many campaign messages wait at once: about what leaves in a day at 20 a minute between 09:00 and 21:00.
create function app.campaign_queue_limit()
returns integer
language sql
immutable
set search_path = ''
as $$ select 10000 $$;

-- Why a text cannot carry a campaign; null when it can. Marketing only: it asks the marketing consent, refuses a minor,
-- carries the withdraw link and is checked against the DND register. No blanks: the sender fills only the reference and link.
create function app.campaign_template_code(t app.templates)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when t.id is null or not t.active then 'template_unavailable'
    when not app.template_registered(t) then 'template_unregistered'
    when t.category <> 'marketing' then 'not_marketing'
    when t.variable_count <> 0 then 'has_blanks'
  end
$$;

create function app.campaign_lock(p_id uuid)
returns app.campaigns
language sql
security definer
set search_path = ''
as $$
  select * from app.campaigns x where x.id = p_id and x.tenant_id = app.tenant_id() for update
$$;

create function app.campaign_save_impl(p_id uuid, p_name text, p_view_name text, p_filters jsonb, p_template_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := p_id;
begin
  if v_id is null then
    insert into app.campaigns (tenant_id, name, view_name, filters, template_id, created_by, created_at, updated_at)
    values (app.tenant_id(), p_name, p_view_name, p_filters, p_template_id, app.uid(), clock_timestamp(), clock_timestamp())
    returning id into v_id;
  else
    update app.campaigns set name = p_name, view_name = p_view_name, filters = p_filters, template_id = p_template_id, updated_at = clock_timestamp()
    where id = v_id and tenant_id = app.tenant_id() and state = 'draft';
  end if;
  return v_id;
end
$$;

-- How many campaign messages wait, across the college. The lock makes two sends at once count each other.
create function app.campaign_waiting_lock()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('campaign_send'), 0);
  return (select count(*) from app.message_sends s where s.tenant_id = app.tenant_id() and s.campaign_id is not null and s.status in ('queued', 'sending'));
end
$$;

-- A large send and somebody saving a profile in its audience must not wait on each other: a save takes the profile's row, then the
-- audit chain lock. So the send takes every row before its first audited write, and where a save of many profiles still crosses it,
-- the send gives way, as a run of assignment does (20261221200102): the manager presses again, nobody loses what they typed.
create function app.campaign_send_impl(p_id uuid, p_leads uuid[], p_left_out jsonb, p_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
set lock_timeout = '200ms'
as $$
declare
  c app.campaigns;
  t app.templates;
begin
  select * into c from app.campaigns x where x.id = p_id and x.tenant_id = app.tenant_id() and x.state = 'draft' for update;
  if not found then
    return;
  end if;
  select * into t from app.templates x where x.id = c.template_id and x.tenant_id = c.tenant_id;
  perform 1 from app.leads l where l.tenant_id = c.tenant_id and l.id = any (p_leads) order by l.id for key share;
  insert into app.message_sends (tenant_id, lead_id, channel, template_id, var_count, purpose, dest_bidx, scheduled_at, queued_by, created_by, campaign_id)
  select c.tenant_id, l.id, t.channel, t.id, 0, t.consent_purpose, case when t.channel = 'email' then l.email_bidx else l.phone_bidx end, p_at, app.uid(), app.uid(), c.id
  from app.leads l
  where l.tenant_id = c.tenant_id and l.id = any (p_leads);
  update app.campaigns set state = 'sent', text = t.body, subject = t.subject, wa_template_name = t.wa_template_name, scheduled_at = p_at,
    audience = cardinality(p_leads), left_out = p_left_out, sent_by = app.uid(), sent_at = now(), updated_at = clock_timestamp()
  where id = c.id;
end
$$;

create function app.campaign_stop_impl(p_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  update app.campaigns set state = 'stopped', stopped_by = app.uid(), stopped_at = now(), updated_at = clock_timestamp()
  where id = p_id and tenant_id = app.tenant_id() and state = 'sent';
  if not found then
    return null;
  end if;
  -- What a worker holds at this moment is passed over, never waited for: it waits for the audit chain lock this has. If it comes back
  -- to the queue, the check stops it.
  update app.message_sends set status = 'cancelled', cancel_code = 'campaign_stopped', updated_at = now()
  where id in (select x.id from app.message_sends x
               where x.campaign_id = p_id and x.tenant_id = app.tenant_id() and x.status = 'queued' and not x.campaign_test for update skip locked);
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

-- Null when a test of this campaign already waits for this profile.
create function app.campaign_test_impl(p_id uuid, p_lead_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  c app.campaigns;
  t app.templates;
  l app.leads;
  v_id uuid;
begin
  select * into c from app.campaigns x where x.id = p_id and x.tenant_id = app.tenant_id() and x.state = 'draft' for update;
  if not found or exists (select 1 from app.message_sends s where s.campaign_id = c.id and s.lead_id = p_lead_id and s.campaign_test and s.status in ('queued', 'sending')) then
    return null;
  end if;
  select * into t from app.templates x where x.id = c.template_id and x.tenant_id = c.tenant_id;
  select * into l from app.leads x where x.id = p_lead_id and x.tenant_id = c.tenant_id;
  insert into app.message_sends (tenant_id, lead_id, channel, template_id, var_count, purpose, dest_bidx, queued_by, created_by, campaign_id, campaign_test)
  values (c.tenant_id, l.id, t.channel, t.id, 0, t.consent_purpose, case when t.channel = 'email' then l.email_bidx else l.phone_bidx end, app.uid(), app.uid(), c.id, true)
  returning id into v_id;
  return v_id;
end
$$;

-- ---- what is read ------------------------------------------------------------------------------------------------------

-- The messages of some campaigns, one row each, by the rules of api.communications: our own refusals are not "sent", and
-- profiles that are deleted, restricted or frozen (or merged into one that is) are left out. Counted by the api functions
-- only; no id of a person is returned.
create function app.campaign_lines(p_ids uuid[])
returns table (campaign_id uuid, test boolean, waiting boolean, sent boolean, delivered boolean, failed_code text, not_sent_code text, replied_conv uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select s.campaign_id, s.campaign_test, s.status in ('queued', 'sending'),
         s.status = 'sent' or (s.status = 'failed' and not s.cancel_code = any (app.campaign_own_refusals())),
         s.status = 'sent' and i.delivery_status in ('delivered', 'read'),
         case when s.status = 'failed' and not s.cancel_code = any (app.campaign_own_refusals()) then s.cancel_code
              when i.delivery_status = 'failed' then coalesce(i.failure_code, 'unknown') end,
         case when s.status = 'cancelled' or (s.status = 'failed' and s.cancel_code = any (app.campaign_own_refusals())) then s.cancel_code end,
         case when s.channel <> 'email' and s.status in ('sent', 'failed') and not coalesce(s.status = 'failed' or i.delivery_status = 'failed', false)
               and exists (
                 select 1 from app.interactions r
                 where r.conversation_id = coalesce(s.conversation_id, c.id) and r.direction = 'inbound'
                   and r.occurred_at > coalesce(s.sent_at, s.claimed_at) and r.occurred_at <= coalesce(s.sent_at, s.claimed_at) + interval '72 hours'
                   and not exists (select 1 from app.leads g left join app.leads gs on gs.id = g.duplicate_of
                                   where g.id = r.lead_id and (g.deleted_at is not null or g.restricted_at is not null or g.frozen_at is not null
                                     or gs.deleted_at is not null or gs.restricted_at is not null or gs.frozen_at is not null)))
              then coalesce(s.conversation_id, c.id) end
  from app.message_sends s
  left join app.interactions i on i.id = s.interaction_id
  left join app.conversations c on s.conversation_id is null and c.tenant_id = s.tenant_id and c.channel = s.channel and c.phone_bidx = s.dest_bidx
  where s.tenant_id = app.tenant_id() and s.campaign_id = any (p_ids)
    and not exists (select 1 from app.leads g left join app.leads gs on gs.id = g.duplicate_of
                    where g.id = coalesce(s.lead_id, i.lead_id) and (g.deleted_at is not null or g.restricted_at is not null or g.frozen_at is not null
                      or gs.deleted_at is not null or gs.restricted_at is not null or gs.frozen_at is not null))
$$;

-- {code: n} as the page lists it.
create function app.campaign_left_out(p jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', e.key, 'n', e.value::integer) order by coalesce(array_position(
           array['minor_marketing', 'no_opt_in', 'no_opt_in_for_number', 'withdrawn', 'marketing_blocked', 'no_contact', 'handover_open', 'lead_unavailable', 'same_contact'], e.key), 99), e.key), '[]'::jsonb)
  from jsonb_each_text(coalesce(p, '{}'::jsonb)) e
  where e.value::integer > 0
$$;

-- The fields the list and the page share. Run as app_owner, inside the api functions.
create function app.campaign_fields(c app.campaigns)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'state', c.state, 'view_name', c.view_name, 'channel', t.channel, 'language', t.language, 'template_name', t.name,
    'created_by_name', app.staff_display_name(c.created_by), 'sent_by_name', app.staff_display_name(c.sent_by), 'created_at', c.created_at, 'updated_at', c.updated_at, 'scheduled_at', c.scheduled_at,
    'sent_at', c.sent_at, 'stopped_at', c.stopped_at, 'audience', c.audience)
  from (select 1) one
  left join app.templates t on t.id = c.template_id
$$;

-- ---- the api -----------------------------------------------------------------------------------------------------------

-- Why the caller may not, and the audit row of it: null when they may. Sending, testing and stopping ask comm.bulk too.
create function app.campaign_audit_denied(p_send boolean, p_id uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
begin
  if not app.is_staff() then
    v_code := 'no_access';
  elsif app.mfa_ok() is not true then
    v_code := 'mfa_required';
  elsif not app.can_wide('campaign.manage') then
    v_code := 'no_access';
  elsif p_send and not app.can_wide('comm.bulk') then
    v_code := 'cannot_send';
  end if;
  if v_code is not null then
    perform app.audit_denied('campaign', v_code, 'campaigns', p_id::text);
  end if;
  return v_code;
end
$$;

create function api.list_campaigns()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.campaign_audit_denied(false);
  v_out jsonb;
begin
  if v_code is not null then
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  -- ponytail: the newest 100; paging comes when a college has more campaigns than that.
  with shown as (
    select c.* from app.campaigns c order by coalesce(c.sent_at, c.created_at) desc, c.id limit 100
  ), counted as (
    select l.campaign_id, count(*) filter (where l.waiting) as waiting, count(*) filter (where l.sent) as sent, count(*) filter (where l.delivered) as delivered
    from app.campaign_lines(array(select s.id from shown s where s.state <> 'draft')) l
    where not l.test
    group by l.campaign_id
  )
  select coalesce(jsonb_agg(app.campaign_fields(c) || jsonb_build_object(
           'waiting', case when c.state <> 'draft' then coalesce(k.waiting, 0) end,
           'sent', case when c.state <> 'draft' then coalesce(k.sent, 0) end,
           'delivered', case when c.state <> 'draft' then coalesce(k.delivered, 0) end)
         order by coalesce(c.sent_at, c.created_at) desc, c.id), '[]'::jsonb) into v_out
  from app.campaigns c
  join shown s on s.id = c.id
  left join counted k on k.campaign_id = c.id;
  return jsonb_build_object('granted', true, 'may_send', app.can_wide('comm.bulk'), 'campaigns', v_out);
end
$$;

create function api.campaign(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.campaign_audit_denied(false, p_id);
  c app.campaigns;
  t app.templates;
  v_tcode text;
  v_draft jsonb;
  v_figures jsonb;
  v_tests jsonb;
begin
  if v_code is not null then
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  select * into c from app.campaigns x where x.id = p_id;
  if not found then
    return jsonb_build_object('granted', true, 'code', 'not_found');
  end if;
  select * into t from app.templates x where x.id = c.template_id;
  v_tcode := case when c.state = 'draft' then app.campaign_template_code(t) end;

  if c.state = 'draft' and v_tcode is null then
    select jsonb_build_object(
             'in_view', coalesce(sum(q.n), 0),
             -- Null: too many to count, so the view has to be narrowed.
             'audience', case when not coalesce(bool_or(q.code = 'too_many'), false) then coalesce(sum(q.n) filter (where q.code is null), 0) end,
             'left_out', app.campaign_left_out(jsonb_object_agg(q.code, q.n) filter (where q.code is not null) - 'too_many'))
      into v_draft
    from (select a.code, count(*) as n from app.campaign_audience(c.filters, c.template_id) a group by a.code) q;
  end if;

  if c.state <> 'draft' then
    with l as (select * from app.campaign_lines(array[c.id]) x where not x.test)
    select jsonb_build_object(
      'audience', c.audience,
      'left_out', app.campaign_left_out(c.left_out),
      'waiting', (select count(*) from l where l.waiting),
      'sent', (select count(*) from l where l.sent),
      'delivered', (select count(*) from l where l.delivered),
      'failed', (select count(*) from l where l.failed_code is not null),
      'replied', case when t.channel <> 'email' then (select count(distinct l.replied_conv) from l) end,
      'not_sent', coalesce((select jsonb_agg(jsonb_build_object('code', q.code, 'n', q.n) order by q.n desc, q.code)
                            from (select l.not_sent_code as code, count(*) as n from l where l.not_sent_code is not null group by 1) q), '[]'::jsonb),
      'failed_codes', coalesce((select jsonb_agg(jsonb_build_object('code', q.code, 'n', q.n) order by q.n desc, q.code)
                                from (select l.failed_code as code, count(*) as n from l where l.failed_code is not null group by 1) q), '[]'::jsonb),
      -- Nothing writes leads.campaign yet: not measured, so null and never 0.
      'leads_created', null,
      'applications', null) into v_figures;
  end if;

  with l as (select * from app.campaign_lines(array[c.id]) x where x.test)
  select jsonb_build_object(
    'waiting', (select count(*) from l where l.waiting),
    'sent', (select count(*) from l where l.sent),
    'not_sent', coalesce((select jsonb_agg(jsonb_build_object('code', q.code, 'n', q.n) order by q.n desc, q.code)
                          from (select l.not_sent_code as code, count(*) as n from l where l.not_sent_code is not null group by 1) q), '[]'::jsonb)) into v_tests;

  return jsonb_build_object(
    'granted', true,
    'may_send', app.can_wide('comm.bulk'),
    'seen', case when c.state = 'draft' then greatest(c.updated_at, t.updated_at) else c.updated_at end,
    'campaign', app.campaign_fields(c) || jsonb_build_object(
      'filters', c.filters,
      'subject', case when c.state = 'draft' then t.subject else c.subject end,
      'text', case when c.state = 'draft' then t.body else c.text end,
      'stopped_by_name', app.staff_display_name(c.stopped_by)),
    'template', jsonb_build_object('id', c.template_id, 'usable', case when c.state = 'draft' then v_tcode is null end, 'code', v_tcode),
    'draft', v_draft,
    'figures', v_figures,
    'tests', v_tests);
end
$$;

create function api.save_campaign(p_id uuid, p_seen timestamptz, p_fields jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f jsonb := coalesce(p_fields, '{}'::jsonb);
  v_code text := app.campaign_audit_denied(false, p_id);
  c app.campaigns;
  t app.templates;
  v_name text;
  v_view_name text;
  v_filters jsonb;
begin
  if v_code is not null then
    return jsonb_build_object('saved', false, 'code', v_code);
  end if;
  if p_id is not null then
    c := app.campaign_lock(p_id);
    if c.id is null then
      return jsonb_build_object('saved', false, 'code', 'not_found');
    end if;
    if c.state <> 'draft' then
      return jsonb_build_object('saved', false, 'code', 'not_draft');
    end if;
    select * into t from app.templates x where x.id = c.template_id;
    if p_seen is distinct from greatest(c.updated_at, t.updated_at) then
      return jsonb_build_object('saved', false, 'code', 'changed');
    end if;
    v_view_name := c.view_name;
    v_filters := c.filters;
  end if;
  v_name := btrim(f ->> 'name');
  if v_name is null or char_length(v_name) not between 1 and 80 or v_name ~ '[[:cntrl:]]' then
    return jsonb_build_object('saved', false, 'code', 'bad_name');
  end if;
  -- The view is read under the caller's own policies. No view id on an existing draft keeps the copy it has.
  if f ->> 'view_id' is not null or p_id is null then
    select v.name, v.filters - 'q' - 'phone_bidx' - 'email_bidx' into v_view_name, v_filters
      from app.saved_views v where v.id::text = f ->> 'view_id';
    if not found then
      return jsonb_build_object('saved', false, 'code', 'view_gone');
    end if;
  end if;
  select * into t from app.templates x where x.id::text = f ->> 'template_id';
  v_code := app.campaign_template_code(t);
  if v_code is not null then
    return jsonb_build_object('saved', false, 'code', v_code);
  end if;
  return jsonb_build_object('saved', true, 'id', app.campaign_save_impl(p_id, v_name, v_view_name, v_filters, t.id));
end
$$;

create function api.send_campaign(p_id uuid, p_seen timestamptz, p_at timestamptz default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.campaign_audit_denied(true, p_id);
  v_at timestamptz := coalesce(p_at, now());
  c app.campaigns;
  t app.templates;
  v_leads uuid[];
  v_left jsonb;
begin
  if v_code is not null then
    return jsonb_build_object('sent', false, 'code', v_code);
  end if;
  c := app.campaign_lock(p_id);
  if c.id is null then
    return jsonb_build_object('sent', false, 'code', 'not_found');
  end if;
  if c.state <> 'draft' then
    return jsonb_build_object('sent', false, 'code', 'not_draft');
  end if;
  select * into t from app.templates x where x.id = c.template_id for share;
  if p_seen is distinct from greatest(c.updated_at, t.updated_at) then
    return jsonb_build_object('sent', false, 'code', 'changed');
  end if;
  v_code := app.campaign_template_code(t);
  if v_code is not null then
    return jsonb_build_object('sent', false, 'code', v_code);
  end if;
  if v_at < now() - interval '5 minutes' or v_at > now() + interval '90 days' then
    return jsonb_build_object('sent', false, 'code', 'bad_time');
  end if;
  -- One statement, so the audience and the counts of the others are of the same moment.
  with a as materialized (select * from app.campaign_audience(c.filters, c.template_id))
  select coalesce((select array_agg(a.lead_id) from a where a.code is null), '{}'),
         (select jsonb_object_agg(q.code, q.n) from (select a.code, count(*) as n from a where a.code is not null group by a.code) q)
    into v_leads, v_left;
  if v_left ? 'too_many' then
    return jsonb_build_object('sent', false, 'code', 'too_many');
  end if;
  if cardinality(v_leads) = 0 then
    return jsonb_build_object('sent', false, 'code', 'nobody');
  end if;
  if app.campaign_waiting_lock() + cardinality(v_leads) > app.campaign_queue_limit() then
    return jsonb_build_object('sent', false, 'code', 'too_many');
  end if;
  perform app.campaign_send_impl(c.id, v_leads, v_left, v_at);
  return jsonb_build_object('sent', true, 'id', c.id, 'audience', cardinality(v_leads));
end
$$;

create function api.test_campaign(p_id uuid, p_seen timestamptz, p_enquiry_ref text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.campaign_audit_denied(true, p_id);
  c app.campaigns;
  t app.templates;
  v_lead uuid;
  v_id uuid;
begin
  if v_code is not null then
    return jsonb_build_object('tested', false, 'code', v_code);
  end if;
  c := app.campaign_lock(p_id);
  if c.id is null then
    return jsonb_build_object('tested', false, 'code', 'not_found');
  end if;
  if c.state <> 'draft' then
    return jsonb_build_object('tested', false, 'code', 'not_draft');
  end if;
  select * into t from app.templates x where x.id = c.template_id for share;
  if p_seen is distinct from greatest(c.updated_at, t.updated_at) then
    return jsonb_build_object('tested', false, 'code', 'changed');
  end if;
  v_code := app.campaign_template_code(t);
  if v_code is not null then
    return jsonb_build_object('tested', false, 'code', v_code);
  end if;
  -- Looked up under the caller's own policies.
  select l.id into v_lead from app.leads l
    where l.enquiry_ref = upper(btrim(p_enquiry_ref)) and l.deleted_at is null and l.duplicate_of is null;
  if not found then
    return jsonb_build_object('tested', false, 'code', 'no_profile');
  end if;
  v_code := coalesce(app.send_block_reason(v_lead, t.id, now()), app.campaign_extra_reason(v_lead, t.channel, t.consent_purpose, now()));
  if v_code is not null then
    return jsonb_build_object('tested', false, 'code', v_code);
  end if;
  v_id := app.campaign_test_impl(c.id, v_lead);
  if v_id is null then
    return jsonb_build_object('tested', false, 'code', 'test_waiting');
  end if;
  return jsonb_build_object('tested', true, 'id', v_id);
end
$$;

create function api.stop_campaign(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.campaign_audit_denied(true, p_id);
  c app.campaigns;
  v_n integer;
begin
  if v_code is not null then
    return jsonb_build_object('stopped', false, 'code', v_code);
  end if;
  c := app.campaign_lock(p_id);
  if c.id is null then
    return jsonb_build_object('stopped', false, 'code', 'not_found');
  end if;
  v_n := app.campaign_stop_impl(c.id);
  if v_n is null then
    return jsonb_build_object('stopped', false, 'code', 'bad_state');
  end if;
  return jsonb_build_object('stopped', true, 'id', c.id, 'n', v_n);
end
$$;

-- ---- owners and grants ---------------------------------------------------------------------------------------------------

do
$$
declare
  f text;
begin
  foreach f in array array['api.list_campaigns()', 'api.campaign(uuid)', 'api.save_campaign(uuid, timestamptz, jsonb)',
    'api.send_campaign(uuid, timestamptz, timestamptz)', 'api.test_campaign(uuid, timestamptz, text)', 'api.stop_campaign(uuid)']
  loop
    execute format('alter function %s owner to app_owner', f);
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;
alter function app.campaign_audience(jsonb, uuid, timestamptz) owner to app_owner;

revoke all on function
  app.campaign_number_withdrawn(text, text, text), app.campaign_extra_reason(uuid, text, text, timestamptz), app.campaign_ledger(text),
  app.campaign_audience(jsonb, uuid, timestamptz), app.campaign_send_block_reason(app.message_sends, timestamptz), app.campaign_queued_reason(app.message_sends, timestamptz), app.campaign_own_refusals(),
  app.campaign_queue_limit(), app.campaign_template_code(app.templates), app.campaign_lock(uuid), app.campaign_save_impl(uuid, text, text, jsonb, uuid),
  app.campaign_waiting_lock(), app.campaign_send_impl(uuid, uuid[], jsonb, timestamptz), app.campaign_stop_impl(uuid), app.campaign_test_impl(uuid, uuid),
  app.campaign_lines(uuid[]), app.campaign_left_out(jsonb), app.campaign_fields(app.campaigns), app.campaign_audit_denied(boolean, uuid)
  from public;
grant execute on function
  app.campaign_extra_reason(uuid, text, text, timestamptz), app.campaign_ledger(text), app.campaign_own_refusals(), app.campaign_queue_limit(),
  app.campaign_template_code(app.templates), app.campaign_lock(uuid), app.campaign_save_impl(uuid, text, text, jsonb, uuid), app.campaign_waiting_lock(),
  app.campaign_send_impl(uuid, uuid[], jsonb, timestamptz), app.campaign_stop_impl(uuid), app.campaign_test_impl(uuid, uuid), app.campaign_lines(uuid[]),
  app.campaign_left_out(jsonb), app.campaign_fields(app.campaigns), app.campaign_audit_denied(boolean, uuid)
  to app_owner;
