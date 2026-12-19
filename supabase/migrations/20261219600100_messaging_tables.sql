-- R1-M10: the tables messaging needs (blueprint 1.1 SMS, WhatsApp, email and webhooks, 2.3 interactions, conversations,
-- inbound_events and templates, C-7, 7.22).
--
--   templates       The college's message templates: the DLT template id, header and class for SMS, the approval status for
--                   WhatsApp, the consent a send needs. Entered by the CRM administrator in plain fields (the Templates and DLT
--                   manager is R3-M3).
--   message_sends   The queue of outbound messages. A row is written by a definer function that has already run the send
--                   guard, claimed by the worker, and ends sent, failed or cancelled. Only a sent message reaches the timeline.
--   conversations   A number that wrote to us (WhatsApp or SMS). Threads belong to the account holder, never to a profile
--                   (7.22); a number with no account holder is an unknown sender and its text is held for seven days.
--   inbound_events  Every webhook event as it arrived, once (unique on provider and event id), encrypted. The handler stores
--                   it before it answers 200 and nothing else happens before that, so the table is the one named exemption
--                   from the audit trigger besides the OTP counters (see audit_chain.test.sql): an audit row takes the chain
--                   lock, and a provider that retries must not queue behind it.
--
-- interactions stays the one timeline (R1-M8). It gains the columns a message needs, and its lead may be null for a message
-- from a number that has no profile yet (the conversation then owns it).
-- Every table is owned by app_owner, RLS forced, closed to the client roles.

-- ---- templates ---------------------------------------------------------------------------------------------------------

-- The number of variables a template body takes: {#var#} in a DLT SMS text, {{1}}, {{2}} in a WhatsApp or email text (numbered
-- without a gap, so a body that skips {{2}} is refused: the provider would refuse it too). Null for a body that breaks that.
create function app.template_var_count(p_channel text, p_body text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when p_channel = 'sms' then
      case when replace(p_body, '{{ref}}', '') ~ '\{\{' then null else (char_length(p_body) - char_length(replace(p_body, '{#var#}', ''))) / 7 end
    when p_body ~ '\{#var#\}' then null
    else (
      select case when coalesce(max(n), 0) = count(distinct n) then coalesce(max(n), 0)::integer else null end
      from (select (m[1])::integer as n from regexp_matches(p_body, '\{\{([0-9]{1,2})\}\}', 'g') m) v
    )
  end
$$;

create table app.templates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  code text not null check (code ~ '^[a-z][a-z0-9_]{0,40}$'),
  name text not null check (char_length(name) between 1 and 80),
  channel text not null check (channel in ('sms', 'whatsapp', 'email')),
  language text not null check (language in ('en', 'hi')),
  -- What the message is: marketing needs its own opt-in and is never sent to a minor's profile; utility is about the person's own
  -- enquiry or application; authentication is a one-time code.
  category text not null check (category in ('marketing', 'utility', 'authentication')),
  -- Email only.
  subject text check (subject is null or char_length(subject) between 1 and 200),
  body text not null check (char_length(body) between 1 and 1600),
  variable_count integer not null default 0 check (variable_count between 0 and 10),
  -- The consent a send of this template needs on the profile, in the consent ledger (R1-M6).
  consent_purpose text not null check (consent_purpose = any (app.consent_purposes())),
  -- SMS: what the college registered on the DLT portal. A template with any of the three missing is not registered and is never sent.
  dlt_template_id text check (dlt_template_id is null or dlt_template_id ~ '^[0-9]{10,25}$'),
  dlt_header text check (dlt_header is null or dlt_header ~ '^[A-Za-z0-9]{3,11}$'),
  dlt_category text check (dlt_category is null or dlt_category in ('promotional', 'service_implicit', 'service_explicit', 'transactional')),
  -- WhatsApp: the template name at the provider and Meta's decision. Only an approved template is sent.
  wa_template_name text check (wa_template_name is null or wa_template_name ~ '^[a-z][a-z0-9_]{0,100}$'),
  wa_approval_status text check (wa_approval_status is null or wa_approval_status in ('draft', 'submitted', 'approved', 'rejected', 'paused')),
  -- The templates the system itself sends: the one reply to a number that has no account, the WhatsApp code when SMS fails.
  system_use text check (system_use is null or system_use in ('unknown_sender_reply', 'otp_fallback')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (tenant_id, code, language),
  constraint templates_vars_match check (variable_count = coalesce(app.template_var_count(channel, body), -1)),
  -- Each channel carries its own fields and no other channel's.
  constraint templates_channel_fields check (
    case channel
      when 'sms' then subject is null and wa_template_name is null and wa_approval_status is null
      when 'whatsapp' then subject is null and dlt_template_id is null and dlt_header is null and dlt_category is null and wa_approval_status is not null
      else subject is not null and dlt_template_id is null and dlt_header is null and dlt_category is null and wa_template_name is null and wa_approval_status is null
    end
  ),
  -- A promotional SMS is marketing and marketing SMS is promotional: the class on the DLT portal and the class here never disagree.
  constraint templates_dlt_class check (channel <> 'sms' or dlt_category is null or ((category = 'marketing') = (dlt_category = 'promotional'))),
  -- Marketing needs the marketing consent of its own channel; anything else needs the contact or the application consent.
  constraint templates_purpose check (
    case when category = 'marketing' then consent_purpose = 'marketing_' || channel
         else consent_purpose in ('counselling_contact', 'application_processing') end
  ),
  -- The reply to an unknown sender is plain text with the enquiry link in it (no variable); the code fallback is a WhatsApp
  -- authentication template with one variable, the code.
  constraint templates_system_use check (
    case system_use
      when 'unknown_sender_reply' then category = 'utility' and channel in ('whatsapp', 'sms') and variable_count = 0
      when 'otp_fallback' then category = 'authentication' and channel = 'whatsapp' and variable_count = 1
      else true
    end
  )
);
create unique index templates_system_use_idx on app.templates (tenant_id, channel, language, system_use) where system_use is not null and active;
create index templates_tenant_idx on app.templates (tenant_id, channel, code);

-- Is a template registered, so that a provider would accept it? SMS: the DLT id, the header and the class are all filled in.
-- WhatsApp: Meta approved it. Email: there is nothing to register.
create function app.template_registered(t app.templates)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case t.channel
    when 'sms' then t.dlt_template_id is not null and t.dlt_header is not null and t.dlt_category is not null
    when 'whatsapp' then t.wa_template_name is not null and t.wa_approval_status = 'approved'
    else true
  end
$$;

-- ---- conversations -----------------------------------------------------------------------------------------------------

create table app.conversations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  channel text not null check (channel in ('whatsapp', 'sms')),
  -- The number that wrote: the index finds it again, the mask is what staff see, the ciphertext lets a reply go out (bound to this id).
  phone_bidx text not null,
  phone_masked text not null check (phone_masked ~ '^\+?[0-9]{2}x+[0-9]{2}$' or phone_masked ~ '^x+$'),
  phone_enc bytea not null,
  -- The thread belongs to the account holder (7.22). Null: an unknown sender.
  account_holder_id uuid references app.account_holders (id),
  -- The profile staff picked for this thread. Never guessed from the phone.
  selected_lead_id uuid references app.leads (id),
  assigned_to uuid references app.staff_users (id),
  first_inbound_at timestamptz not null,
  -- The WhatsApp service window runs 24 hours from this.
  last_inbound_at timestamptz not null,
  unread_count integer not null default 0 check (unread_count >= 0),
  -- Unknown senders only (a number no profile holds): the text is kept until this time (seven days after the message) unless the
  -- person completes an enquiry first. The one automatic reply goes out once, ever.
  hold_until timestamptz,
  auto_reply_at timestamptz,
  text_purged_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, channel, phone_bidx),
  -- A held conversation (an unknown sender) has no account holder yet: when the person completes an enquiry the hold ends.
  constraint conversations_hold check (hold_until is null or account_holder_id is null)
);
create index conversations_holder_idx on app.conversations (tenant_id, account_holder_id) where account_holder_id is not null;
create index conversations_hold_idx on app.conversations (hold_until) where hold_until is not null;

-- ---- the timeline gains what a message needs --------------------------------------------------------------------------

alter table app.interactions
  alter column lead_id drop not null,
  add column conversation_id uuid references app.conversations (id) on delete set null,
  add column template_id uuid references app.templates (id),
  -- The provider's own id for the message: a delivery report finds its message by it, and a message arrives once.
  add column provider_message_id text,
  add column delivery_status text check (delivery_status in ('queued', 'sent', 'delivered', 'read', 'failed')),
  add column delivery_updated_at timestamptz,
  add column failure_code text check (failure_code is null or failure_code ~ '^[a-z0-9_]{1,40}$'),
  -- A line with no profile is a message from a number that has none yet, and belongs to its conversation.
  add constraint interactions_has_owner check (lead_id is not null or (conversation_id is not null and kind in ('whatsapp', 'sms'))),
  add constraint interactions_delivery_kind check (delivery_status is null or kind in ('whatsapp', 'sms', 'email'));
create unique index interactions_provider_message_idx on app.interactions (tenant_id, kind, provider_message_id) where provider_message_id is not null;
create index interactions_conversation_idx on app.interactions (conversation_id, occurred_at desc) where conversation_id is not null;

-- ---- the queue --------------------------------------------------------------------------------------------------------

create table app.message_sends (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  -- A send to a profile (the opt-in path), a reply into a conversation (the service window path), or a reply that names both.
  lead_id uuid references app.leads (id) on delete cascade,
  conversation_id uuid references app.conversations (id) on delete cascade,
  channel text not null check (channel in ('sms', 'whatsapp', 'email')),
  -- A template, or free text inside a WhatsApp window (never both).
  template_id uuid references app.templates (id),
  free_text_enc bytea,
  -- The values for the template's variables, encrypted by the application (a name is personal data). var_count is only a
  -- check that the number matches the template: the database never sees a value.
  vars_enc bytea,
  var_count integer not null default 0 check (var_count between 0 and 10),
  -- The consent this send relied on (a ledger purpose), or service_reply for a reply to someone who wrote first.
  purpose text not null check (purpose = 'service_reply' or purpose = any (app.consent_purposes())),
  -- The blind index of the number or address it goes to, as it was when it was queued.
  dest_bidx text not null,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'cancelled')),
  -- Why a send did not go: a guard code (withdrawn, no_opt_in, ...), dnd, or the provider's refusal.
  cancel_code text check (cancel_code is null or cancel_code ~ '^[a-z0-9_]{1,40}$'),
  attempts integer not null default 0,
  scheduled_at timestamptz not null default now(),
  claimed_at timestamptz,
  dnd_checked_at timestamptz,
  provider_message_id text,
  sent_at timestamptz,
  interaction_id uuid references app.interactions (id),
  queued_by uuid references app.staff_users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  check (lead_id is not null or conversation_id is not null),
  check ((template_id is null) <> (free_text_enc is null)),
  check (free_text_enc is null or channel = 'whatsapp'),
  check ((status in ('cancelled', 'failed')) = (cancel_code is not null))
);
create index message_sends_due_idx on app.message_sends (tenant_id, scheduled_at) where status = 'queued';
create index message_sends_lead_idx on app.message_sends (lead_id, created_at desc) where lead_id is not null;
create index message_sends_conversation_idx on app.message_sends (conversation_id) where conversation_id is not null;

-- ---- raw events -------------------------------------------------------------------------------------------------------

create table app.inbound_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  provider text not null check (provider in ('whatsapp', 'sms', 'email')),
  -- The provider's own id for the event. The same event delivered again finds this row and stops.
  event_id text not null check (char_length(event_id) between 1 and 200),
  kind text not null check (kind in ('message', 'status')),
  -- The sender's blind index (a message), so the worker can find the number without opening anything.
  phone_bidx text,
  -- The event itself, encrypted by the application with this row's id bound in: it carries a number and a text.
  payload_enc bytea not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  attempts integer not null default 0,
  last_error text check (last_error is null or last_error ~ '^[a-z0-9_]{1,40}$'),
  unique (tenant_id, provider, event_id)
);
create index inbound_events_pending_idx on app.inbound_events (received_at) where processed_at is null;

-- ---- ownership, policies, audit ----------------------------------------------------------------------------------------

do
$$
declare
  t text;
begin
  foreach t in array array['templates', 'conversations', 'message_sends', 'inbound_events']
  loop
    execute format('alter table app.%I owner to app_owner', t);
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('revoke all on table app.%I from public, anon, authenticated, service_role', t);
  end loop;
end
$$;

-- Templates: every staff member reads them, the administrator writes them. A template is switched off, never deleted.
create policy templates_select on app.templates for select
  using (tenant_id = app.tenant_id() and app.is_staff());
create policy templates_insert on app.templates for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('template.manage'));
create policy templates_update on app.templates for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('template.manage'))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('template.manage'));
-- conversations, message_sends and inbound_events: no role reads or writes them directly, so each carries a policy that says no
-- (as the OTP counters do). The definer functions of the next migrations, owned by the migration role, are the only way in, and
-- each checks its caller.
create policy conversations_none on app.conversations for all using (false) with check (false);
create policy message_sends_none on app.message_sends for all using (false) with check (false);
create policy inbound_events_none on app.inbound_events for all using (false) with check (false);

-- Every table but the raw events writes its rows to audit_log (the guard in audit_chain.test.sql keeps it so).
do
$$
declare
  t text;
begin
  foreach t in array array['templates', 'conversations', 'message_sends']
  loop
    execute format('create trigger audit_write after insert or update or delete on app.%I for each row execute function app.audit_write(%L)', t, 'id');
    execute format('create trigger audit_truncate after truncate on app.%I for each statement execute function app.audit_truncate()', t);
    execute format('alter table app.%I enable always trigger audit_write', t);
    execute format('alter table app.%I enable always trigger audit_truncate', t);
  end loop;
end
$$;

-- ---- the opt-in is per number ------------------------------------------------------------------------------------------
-- A consent row now remembers the number and the address it was given for: the blind indexes the profile held at that moment.
-- The send guard compares them with the contact it is about to message, so a number staff add or change later has no opt-in
-- until the person gives one. The database writes them, from the profile, so a caller cannot choose them. The marketing
-- purposes bind only the contact of their own channel.
alter table app.consents
  add column phone_bidx text,
  add column email_bidx text;

create function app.consents_bind_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  l app.leads;
begin
  select * into l from app.leads x where x.id = new.lead_id and x.tenant_id = new.tenant_id;
  if not found then
    return new;
  end if;
  new.phone_bidx := case when new.purpose = 'marketing_email' then null else l.phone_bidx end;
  new.email_bidx := case when new.purpose in ('marketing_whatsapp', 'marketing_sms') then null else l.email_bidx end;
  return new;
end
$$;
-- Named so it runs before consents_check: both are BEFORE INSERT and run in name order.
create trigger consents_a_bind_contact before insert on app.consents for each row execute function app.consents_bind_contact();

revoke all on function app.template_var_count(text, text), app.template_registered(app.templates), app.consents_bind_contact() from public;
grant execute on function app.template_var_count(text, text), app.template_registered(app.templates) to app_owner;
