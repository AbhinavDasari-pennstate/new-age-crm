-- R1-M10: what the messaging worker and the webhook handler call (service role only), and the staff reply.
--
-- The raw event store, the send queue and the conversations say no to every role, so each api.svc_* function is a thin wrapper
-- over an app.*_impl function owned by the migration role (the pattern of api.svc_adult_enquiry). Every function takes the time as
-- an argument, so a test runs a fake clock; the real caller passes nothing and gets now().
--
-- Order of a job cycle (the worker, packages/core/src/messaging/cycle.ts):
--   1. svc_cancel_blocked_sends   a withdrawal, a pulled template or a closed window stops what is queued
--   2. svc_claim_inbound + apply  the events the handler stored, once each
--   3. svc_claim_sends + provider + mark_sent / mark_failed
--   4. svc_purge_unknown_senders  adopt or purge
-- The webhook handler calls only svc_store_inbound_events, and that writes no audited row: an audit row takes the chain lock.

-- ---- helpers ------------------------------------------------------------------------------------------------------------

-- The live profiles a number belongs to (not deleted, not merged away, not held for erasure).
create function app.live_leads_for_phone(p_bidx text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(l.id order by l.id), '{}'::uuid[])
  from app.leads l
  where l.tenant_id = app.tenant_id() and l.phone_bidx = p_bidx and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none'
$$;

-- Can a reply go into this conversation? Null when it can. A template reply (utility or authentication) may go at any time, as a
-- template may on WhatsApp; free text only inside the 24 hour window that the person's last message opened, and only on WhatsApp.
-- Marketing is never a reply. p_template null means free text.
create function app.reply_block_reason(p_conversation_id uuid, p_template_id uuid, p_now timestamptz default now())
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c app.conversations;
  t app.templates;
begin
  select * into c from app.conversations x where x.id = p_conversation_id and x.tenant_id = app.tenant_id();
  if not found then
    return 'conversation_unavailable';
  end if;
  if c.text_purged_at is not null and c.hold_until is not null then
    return 'conversation_closed';
  end if;
  if p_template_id is not null then
    select * into t from app.templates x where x.id = p_template_id and x.tenant_id = app.tenant_id();
    if not found or not t.active then
      return 'template_unavailable';
    end if;
    if t.category = 'marketing' then
      return 'marketing_to_conversation';
    end if;
    if t.channel <> c.channel then
      return 'channel_mismatch';
    end if;
    if not app.template_registered(t) then
      return 'template_unregistered';
    end if;
    return null;
  end if;
  if c.channel <> 'whatsapp' then
    return 'text_not_allowed';
  end if;
  -- Strictly inside: at exactly 24 hours the window is closed.
  if not (p_now < c.last_inbound_at + interval '24 hours') then
    return 'window_closed';
  end if;
  return null;
end
$$;

-- The one decision for a queued send, whichever kind it is. Null when it may go.
create function app.queued_send_block_reason(s app.message_sends, p_now timestamptz)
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
  if s.conversation_id is not null then
    return app.reply_block_reason(s.conversation_id, s.template_id, p_now);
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

-- The number or address a send goes to, as ciphertext, with the id it was bound to when it was encrypted. The one place contact
-- ciphertext is read for a send; it writes a privileged_read row, like app.read_contact does for staff.
create function app.send_destination(p_send_id uuid)
returns table (subject_id uuid, ciphertext bytea)
language plpgsql
security definer
set search_path = ''
as $$
declare
  s app.message_sends;
  v_col text;
  v_value bytea;
begin
  select * into s from app.message_sends x where x.id = p_send_id and x.tenant_id = app.tenant_id();
  if not found then
    return;
  end if;
  if s.conversation_id is not null then
    select c.phone_enc into v_value from app.conversations c where c.id = s.conversation_id and c.tenant_id = app.tenant_id();
    return query select s.conversation_id, v_value;
    return;
  end if;
  v_col := case when s.channel = 'email' then 'email_enc' else 'phone_enc' end;
  execute format('select %I from app.lead_contact where lead_id = $1 and tenant_id = $2', v_col) into v_value using s.lead_id, app.tenant_id();
  if v_value is null then
    return;
  end if;
  perform app.audit_event('privileged_read', 'lead_contact', s.lead_id::text, array[v_col], null, jsonb_build_object('kind', 'send_destination', 'channel', s.channel));
  return query select s.lead_id, v_value;
end
$$;

-- ---- the raw events ---------------------------------------------------------------------------------------------------------

create function app.store_inbound_events_impl(p_events jsonb, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total integer := jsonb_array_length(p_events);
  v_stored integer;
begin
  -- No set_config('app.job'), no audited table: the only write is to inbound_events, which has no audit trigger on purpose.
  with ins as (
    insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc, received_at)
    select (e ->> 'id')::uuid, app.tenant_id(), e ->> 'provider', e ->> 'event_id', e ->> 'kind', nullif(e ->> 'phone_bidx', ''), decode(e ->> 'payload_enc', 'hex'), coalesce(p_now, now())
    from jsonb_array_elements(p_events) e
    on conflict (tenant_id, provider, event_id) do nothing
    returning 1
  )
  select count(*) into v_stored from ins;
  return jsonb_build_object('stored', v_stored, 'duplicates', v_total - v_stored);
end
$$;

create function app.claim_inbound_impl(p_limit integer, p_now timestamptz)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with picked as (
    select e.id from app.inbound_events e
    where e.tenant_id = app.tenant_id() and e.processed_at is null and e.attempts < 5
    order by e.received_at, e.id
    limit greatest(coalesce(p_limit, 50), 0)
    for update skip locked
  ), bumped as (
    update app.inbound_events e set attempts = e.attempts + 1 from picked where e.id = picked.id
    returning e.id, e.provider, e.event_id, e.kind, e.phone_bidx, e.payload_enc, e.received_at, e.attempts
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'provider', b.provider, 'event_id', b.event_id, 'kind', b.kind, 'phone_bidx', b.phone_bidx,
                                              'payload_enc', encode(b.payload_enc, 'hex'), 'received_at', b.received_at, 'attempts', b.attempts) order by b.received_at, b.id), '[]'::jsonb)
  from bumped b
$$;

-- An event closed with a code is one the worker could not apply (a number that is not an Indian mobile, say). Nothing else points at it
-- to purge it with, and its payload holds a number and a text, so it keeps none. An event applied without trouble keeps its payload as before.
create function app.finish_event_impl(p_event_id uuid, p_code text, p_now timestamptz)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with u as (
    update app.inbound_events e set processed_at = coalesce(p_now, now()), last_error = nullif(left(regexp_replace(lower(coalesce(p_code, '')), '[^a-z0-9_]', '_', 'g'), 40), ''),
      payload_enc = case when nullif(p_code, '') is not null then ''::bytea else e.payload_enc end
    where e.id = p_event_id and e.tenant_id = app.tenant_id() returning 1
  )
  select jsonb_build_object('finished', exists (select 1 from u))
$$;

create function app.fail_event_impl(p_event_id uuid, p_code text)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with u as (
    update app.inbound_events e set last_error = nullif(left(regexp_replace(lower(coalesce(p_code, '')), '[^a-z0-9_]', '_', 'g'), 40), '')
    where e.id = p_event_id and e.tenant_id = app.tenant_id() returning 1
  )
  select jsonb_build_object('failed', exists (select 1 from u))
$$;

-- One inbound message, applied once. The two locks: the event's own processed mark, and the provider's message id on the
-- interaction (a provider that redelivers under a new event id still lands on the same message).
create function app.apply_inbound_message_impl(
  p_event_id uuid, p_conversation_id uuid, p_channel text, p_provider_message_id text, p_number_bidx text, p_number_masked text,
  p_number_enc bytea, p_body_enc bytea, p_occurred_at timestamptz, p_now timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_now timestamptz := coalesce(p_now, now());
  v_at timestamptz := least(coalesce(p_occurred_at, v_now), v_now);
  ev app.inbound_events;
  c app.conversations;
  v_leads uuid[];
  v_holders uuid[];
  v_lead uuid;
  v_interaction uuid;
  v_unknown boolean;
  v_template uuid;
  v_reply boolean := false;
begin
  perform set_config('app.job', 'messaging', true);
  select * into ev from app.inbound_events e where e.id = p_event_id and e.tenant_id = v_tenant for update;
  if not found then
    return jsonb_build_object('status', 'unknown_event');
  end if;
  if ev.processed_at is not null then
    return jsonb_build_object('status', 'duplicate');
  end if;
  if p_channel not in ('whatsapp', 'sms') then
    return jsonb_build_object('status', 'bad_channel');
  end if;
  if exists (select 1 from app.interactions i where i.tenant_id = v_tenant and i.kind = p_channel and i.provider_message_id = p_provider_message_id) then
    update app.inbound_events set processed_at = v_now where id = ev.id;
    return jsonb_build_object('status', 'duplicate');
  end if;

  v_leads := app.live_leads_for_phone(p_number_bidx);
  v_unknown := cardinality(v_leads) = 0;
  select * into c from app.conversations x where x.tenant_id = v_tenant and x.channel = p_channel and x.phone_bidx = p_number_bidx for update;
  -- The text arrives encrypted with a conversation id bound in. If the thread already exists under another id (the caller could not
  -- know), nothing is written and the caller encrypts again for the right id.
  if found and c.id <> p_conversation_id then
    return jsonb_build_object('status', 'wrong_conversation', 'conversation_id', c.id);
  end if;
  if not found then
    v_holders := coalesce((select array_agg(distinct a.account_holder_id) from app.account_profile_links a where a.tenant_id = v_tenant and a.lead_id = any (v_leads)), '{}'::uuid[]);
    insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, account_holder_id, first_inbound_at, last_inbound_at, hold_until, unread_count)
    values (p_conversation_id, v_tenant, p_channel, p_number_bidx, p_number_masked, p_number_enc,
            case when cardinality(v_holders) = 1 then v_holders[1] end, v_at, v_at, case when v_unknown then v_at + interval '7 days' end, 1)
    returning * into c;
  else
    -- A number that wrote, was purged, and writes again starts a new hold; the one reply is not owed twice.
    update app.conversations set
      last_inbound_at = greatest(last_inbound_at, v_at), unread_count = unread_count + 1, updated_at = v_now,
      text_purged_at = case when text_purged_at is not null then null else text_purged_at end,
      phone_enc = case when text_purged_at is not null then p_number_enc else phone_enc end,
      hold_until = case when text_purged_at is not null and v_unknown then v_at + interval '7 days' else hold_until end
    where id = c.id returning * into c;
  end if;

  -- One profile holds the number: the line goes on its timeline. Two or more, or none: it stays with the conversation, for staff to pick.
  v_lead := case when cardinality(v_leads) = 1 then v_leads[1] end;
  insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, body_enc, provider_message_id, actor_kind, occurred_at, created_by)
  values (v_tenant, v_lead, c.id, p_channel, 'inbound', p_body_enc, p_provider_message_id, 'system', v_at, null)
  returning id into v_interaction;
  if v_lead is not null then
    update app.leads set last_activity_at = v_at, updated_at = v_now where id = v_lead;
  end if;

  -- An unknown sender gets one reply, ever: the update that claims it is the lock.
  if v_unknown and c.auto_reply_at is null then
    select t.id into v_template from app.templates t
      where t.tenant_id = v_tenant and t.system_use = 'unknown_sender_reply' and t.active and t.channel = p_channel
      order by (t.language = 'en') desc limit 1;
    if v_template is not null and app.reply_block_reason(c.id, v_template, v_now) is null then
      update app.conversations set auto_reply_at = v_now where id = c.id and auto_reply_at is null;
      if found then
        insert into app.message_sends (tenant_id, conversation_id, channel, template_id, var_count, purpose, dest_bidx, scheduled_at)
        values (v_tenant, c.id, p_channel, v_template, 0, 'service_reply', c.phone_bidx, v_now);
        v_reply := true;
      end if;
    end if;
  end if;

  update app.inbound_events set processed_at = v_now where id = ev.id;
  return jsonb_build_object('status', 'applied', 'conversation_id', c.id, 'interaction_id', v_interaction, 'unknown', v_unknown, 'reply_queued', v_reply);
end
$$;

-- A delivery report. It moves a message forward and never back: sent, delivered, read; failed only before delivery.
create function app.apply_status_impl(p_event_id uuid, p_channel text, p_provider_message_id text, p_status text, p_failure_code text, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_now timestamptz := coalesce(p_now, now());
  i app.interactions;
  v_rank constant jsonb := '{"queued": 0, "sent": 1, "delivered": 2, "read": 3}';
begin
  perform set_config('app.job', 'messaging', true);
  if p_status not in ('sent', 'delivered', 'read', 'failed') then
    return jsonb_build_object('status', 'bad_status');
  end if;
  select * into i from app.interactions x where x.tenant_id = v_tenant and x.kind = p_channel and x.provider_message_id = p_provider_message_id for update;
  if not found then
    return jsonb_build_object('status', 'pending');
  end if;
  if p_status = 'failed' then
    if coalesce(i.delivery_status, 'queued') in ('queued', 'sent') then
      update app.interactions set delivery_status = 'failed', delivery_updated_at = v_now,
        failure_code = nullif(left(regexp_replace(lower(coalesce(p_failure_code, '')), '[^a-z0-9_]', '_', 'g'), 40), '')
      where id = i.id;
    end if;
  elsif coalesce((v_rank ->> p_status)::integer, 0) > coalesce((v_rank ->> i.delivery_status)::integer, -1) and coalesce(i.delivery_status, 'queued') <> 'failed' then
    update app.interactions set delivery_status = p_status, delivery_updated_at = v_now where id = i.id;
  end if;
  update app.inbound_events set processed_at = v_now where id = p_event_id and tenant_id = v_tenant;
  return jsonb_build_object('status', 'applied');
end
$$;

-- ---- sends ----------------------------------------------------------------------------------------------------------------

create function app.cancel_blocked_sends_impl(p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_n integer;
begin
  perform set_config('app.job', 'messaging', true);
  with due as (
    select s.id, app.queued_send_block_reason(s, v_now) as code from app.message_sends s where s.tenant_id = app.tenant_id() and s.status = 'queued'
  ), done as (
    update app.message_sends s set status = 'cancelled', cancel_code = due.code, updated_at = v_now from due where s.id = due.id and due.code is not null returning 1
  )
  select count(*) into v_n from done;
  return jsonb_build_object('cancelled', v_n);
end
$$;

create function app.claim_sends_impl(p_limit integer, p_now timestamptz)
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

-- The provider took the message. This is the one write that puts it on the timeline.
create function app.mark_sent_impl(p_send_id uuid, p_provider text, p_provider_message_id text, p_body_enc bytea, p_now timestamptz)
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
  insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, body_enc, template_id, provider_message_id, delivery_status, delivery_updated_at,
                                actor_id, actor_kind, occurred_at)
  values (s.tenant_id, v_lead, s.conversation_id, s.channel, 'outbound', p_body_enc, s.template_id, p_provider_message_id, 'sent', v_now,
          s.queued_by, case when s.queued_by is null then 'system' else 'staff' end, v_now)
  returning id into v_interaction;
  update app.message_sends set status = 'sent', sent_at = v_now, provider_message_id = p_provider_message_id, interaction_id = v_interaction, updated_at = v_now where id = s.id;
  if v_lead is not null then
    update app.leads set last_activity_at = v_now, updated_at = v_now where id = v_lead;
  end if;
  return jsonb_build_object('status', 'sent', 'interaction_id', v_interaction);
end
$$;

-- The provider refused, or could not be reached. A temporary failure goes back in the queue, up to three attempts; the rest fail.
create function app.mark_failed_impl(p_send_id uuid, p_code text, p_retry_after_seconds integer, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  s app.message_sends;
  v_code text := coalesce(nullif(left(regexp_replace(lower(coalesce(p_code, '')), '[^a-z0-9_]', '_', 'g'), 40), ''), 'failed');
begin
  perform set_config('app.job', 'messaging', true);
  select * into s from app.message_sends x where x.id = p_send_id and x.tenant_id = app.tenant_id() and x.status = 'sending' for update;
  if not found then
    return jsonb_build_object('status', 'not_sending');
  end if;
  if p_retry_after_seconds is not null and s.attempts < 3 then
    update app.message_sends set status = 'queued', claimed_at = null, scheduled_at = v_now + make_interval(secs => p_retry_after_seconds), updated_at = v_now where id = s.id;
    return jsonb_build_object('status', 'queued');
  end if;
  update app.message_sends set status = 'failed', cancel_code = v_code, updated_at = v_now where id = s.id;
  return jsonb_build_object('status', 'failed');
end
$$;

-- ---- the seven day hold -----------------------------------------------------------------------------------------------------

-- Adopt first: a conversation whose number a profile now holds is that person's (they completed an enquiry), whatever day it is.
-- Then purge: seven days after the message, an unknown sender's text, raw event and number are dropped. The lines stay as a
-- record that a message came, with no text; the blind index stays so the one reply is never owed twice.
create function app.purge_unknown_senders_impl(p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_tenant uuid := app.tenant_id();
  c app.conversations;
  v_leads uuid[];
  v_holders uuid[];
  v_adopted integer := 0;
  v_purged integer := 0;
begin
  perform set_config('app.job', 'messaging', true);
  for c in select * from app.conversations x where x.tenant_id = v_tenant and x.hold_until is not null and x.text_purged_at is null order by x.id for update loop
    v_leads := app.live_leads_for_phone(c.phone_bidx);
    if cardinality(v_leads) > 0 then
      v_holders := coalesce((select array_agg(distinct a.account_holder_id) from app.account_profile_links a where a.tenant_id = v_tenant and a.lead_id = any (v_leads)), '{}'::uuid[]);
      update app.conversations set hold_until = null, account_holder_id = case when cardinality(v_holders) = 1 then v_holders[1] end, updated_at = v_now where id = c.id;
      if cardinality(v_leads) = 1 then
        update app.interactions set lead_id = v_leads[1] where conversation_id = c.id and lead_id is null;
      end if;
      v_adopted := v_adopted + 1;
    elsif c.hold_until <= v_now then
      update app.interactions set body_enc = null where conversation_id = c.id and body_enc is not null;
      update app.inbound_events set payload_enc = ''::bytea where tenant_id = v_tenant and provider = c.channel and phone_bidx = c.phone_bidx and octet_length(payload_enc) > 0;
      update app.conversations set text_purged_at = v_now, phone_enc = ''::bytea, unread_count = 0, updated_at = v_now where id = c.id;
      v_purged := v_purged + 1;
    end if;
  end loop;
  -- An event nobody applied in seven days (five failed tries, say) is not kept either: it holds a number and a text.
  update app.inbound_events set payload_enc = ''::bytea
  where tenant_id = v_tenant and processed_at is null and received_at < v_now - interval '7 days' and octet_length(payload_enc) > 0;
  return jsonb_build_object('adopted', v_adopted, 'purged', v_purged);
end
$$;

-- ---- the api wrappers ---------------------------------------------------------------------------------------------------------

create function api.svc_store_inbound_events(p_events jsonb, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.store_inbound_events_impl(p_events, p_now) $$;
create function api.svc_claim_inbound(p_limit integer default 50, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.claim_inbound_impl(p_limit, p_now) $$;
create function api.svc_finish_event(p_event_id uuid, p_code text default null, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.finish_event_impl(p_event_id, p_code, p_now) $$;
create function api.svc_fail_event(p_event_id uuid, p_code text default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.fail_event_impl(p_event_id, p_code) $$;
create function api.svc_apply_inbound_message(
  p_event_id uuid, p_conversation_id uuid, p_channel text, p_provider_message_id text, p_number_bidx text, p_number_masked text,
  p_number_enc bytea, p_body_enc bytea, p_occurred_at timestamptz, p_now timestamptz default null
)
returns jsonb language sql security definer set search_path = '' as $$
  select app.apply_inbound_message_impl(p_event_id, p_conversation_id, p_channel, p_provider_message_id, p_number_bidx, p_number_masked, p_number_enc, p_body_enc, p_occurred_at, p_now)
$$;
create function api.svc_apply_status(p_event_id uuid, p_channel text, p_provider_message_id text, p_status text, p_failure_code text default null, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.apply_status_impl(p_event_id, p_channel, p_provider_message_id, p_status, p_failure_code, p_now) $$;
create function api.svc_cancel_blocked_sends(p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.cancel_blocked_sends_impl(p_now) $$;
create function api.svc_claim_sends(p_limit integer default 20, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.claim_sends_impl(p_limit, p_now) $$;
create function api.svc_mark_sent(p_send_id uuid, p_provider text, p_provider_message_id text, p_body_enc bytea, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.mark_sent_impl(p_send_id, p_provider, p_provider_message_id, p_body_enc, p_now) $$;
create function api.svc_mark_failed(p_send_id uuid, p_code text, p_retry_after_seconds integer default null, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.mark_failed_impl(p_send_id, p_code, p_retry_after_seconds, p_now) $$;
create function api.svc_purge_unknown_senders(p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.purge_unknown_senders_impl(p_now) $$;

-- ---- staff -------------------------------------------------------------------------------------------------------------------

-- Free text into a WhatsApp conversation, inside the 24 hour window. Who may: whoever holds comm.send on a live profile that
-- holds this number. The text arrives as ciphertext bound to the conversation id.
create function api.queue_reply(p_conversation_id uuid, p_text_enc bytea)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_code text;
  v_id uuid;
begin
  if app.mfa_ok() is not true then
    perform app.audit_denied('send', 'mfa_required', 'message_sends', p_conversation_id::text);
    return jsonb_build_object('queued', false, 'code', 'mfa_required');
  end if;
  -- The conversation is read through app.* (it says no to every role); the right to reply is a right on a profile that holds the number.
  v_phone := app.conversation_phone(p_conversation_id);
  if v_phone is null or not exists (
       select 1 from app.leads l
       where l.phone_bidx = v_phone and l.deleted_at is null and l.duplicate_of is null
         and app.can('comm.send', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids))) then
    perform app.audit_denied('send', 'no_access', 'message_sends', p_conversation_id::text);
    return jsonb_build_object('queued', false, 'code', 'no_access');
  end if;
  if p_text_enc is null or octet_length(p_text_enc) = 0 then
    return jsonb_build_object('queued', false, 'code', 'empty');
  end if;
  v_code := app.reply_block_reason(p_conversation_id, null, now());
  if v_code is not null then
    perform app.audit_denied('send_refused', v_code, 'message_sends', p_conversation_id::text);
    return jsonb_build_object('queued', false, 'code', v_code);
  end if;
  v_id := app.queue_reply_impl(p_conversation_id, p_text_enc);
  return jsonb_build_object('queued', true, 'id', v_id);
end
$$;

create function app.conversation_phone(p_conversation_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select c.phone_bidx from app.conversations c where c.id = p_conversation_id and c.tenant_id = app.tenant_id() and c.hold_until is null
$$;

create function app.queue_reply_impl(p_conversation_id uuid, p_text_enc bytea)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  c app.conversations;
  v_id uuid;
begin
  select * into c from app.conversations x where x.id = p_conversation_id and x.tenant_id = app.tenant_id();
  insert into app.message_sends (tenant_id, conversation_id, channel, free_text_enc, var_count, purpose, dest_bidx, queued_by, created_by)
  values (c.tenant_id, c.id, c.channel, p_text_enc, 0, 'service_reply', c.phone_bidx, app.uid(), app.uid())
  returning id into v_id;
  return v_id;
end
$$;

-- The sends of a profile and how each ended, for the lead record.
create function app.lead_sends_impl(p_lead_id uuid)
returns table (id uuid, channel text, template_id uuid, template_name text, status text, cancel_code text, scheduled_at timestamptz, sent_at timestamptz, created_at timestamptz, queued_by_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.uid() is null or not app.is_staff() or app.mfa_ok() is not true
     or not app.can('lead.edit', app.history_scope(p_lead_id)) then
    return;
  end if;
  return query
    select s.id, s.channel, s.template_id, t.name, s.status, s.cancel_code, s.scheduled_at, s.sent_at, s.created_at, app.staff_display_name(s.queued_by)
    from app.message_sends s left join app.templates t on t.id = s.template_id
    where s.tenant_id = app.tenant_id() and (s.lead_id = p_lead_id or s.lead_id = any (app.merged_ids(p_lead_id)))
    order by s.created_at desc, s.id
    limit 100;
end
$$;

create function api.lead_sends(p_lead_id uuid)
returns table (id uuid, channel text, template_id uuid, template_name text, status text, cancel_code text, scheduled_at timestamptz, sent_at timestamptz, created_at timestamptz, queued_by_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select * from app.lead_sends_impl(p_lead_id)
$$;

-- ---- ownership and grants --------------------------------------------------------------------------------------------------

do
$$
declare
  f text;
begin
  foreach f in array array[
    'api.svc_store_inbound_events(jsonb, timestamptz)', 'api.svc_claim_inbound(integer, timestamptz)', 'api.svc_finish_event(uuid, text, timestamptz)',
    'api.svc_fail_event(uuid, text)',
    'api.svc_apply_inbound_message(uuid, uuid, text, text, text, text, bytea, bytea, timestamptz, timestamptz)',
    'api.svc_apply_status(uuid, text, text, text, text, timestamptz)', 'api.svc_cancel_blocked_sends(timestamptz)', 'api.svc_claim_sends(integer, timestamptz)',
    'api.svc_mark_sent(uuid, text, text, bytea, timestamptz)', 'api.svc_mark_failed(uuid, text, integer, timestamptz)', 'api.svc_purge_unknown_senders(timestamptz)',
    'api.queue_reply(uuid, bytea)', 'api.lead_sends(uuid)'
  ]
  loop
    execute format('alter function %s owner to app_owner', f);
    execute format('revoke all on function %s from public', f);
    if f like 'api.svc\_%' then
      execute format('grant execute on function %s to service_role', f);
    else
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
end
$$;

revoke all on function
  app.live_leads_for_phone(text), app.reply_block_reason(uuid, uuid, timestamptz), app.queued_send_block_reason(app.message_sends, timestamptz), app.send_destination(uuid),
  app.store_inbound_events_impl(jsonb, timestamptz), app.claim_inbound_impl(integer, timestamptz), app.finish_event_impl(uuid, text, timestamptz), app.fail_event_impl(uuid, text),
  app.apply_inbound_message_impl(uuid, uuid, text, text, text, text, bytea, bytea, timestamptz, timestamptz), app.apply_status_impl(uuid, text, text, text, text, timestamptz),
  app.cancel_blocked_sends_impl(timestamptz), app.claim_sends_impl(integer, timestamptz), app.mark_sent_impl(uuid, text, text, bytea, timestamptz),
  app.mark_failed_impl(uuid, text, integer, timestamptz), app.purge_unknown_senders_impl(timestamptz), app.conversation_phone(uuid), app.queue_reply_impl(uuid, bytea),
  app.lead_sends_impl(uuid)
from public;
grant execute on function
  app.live_leads_for_phone(text), app.reply_block_reason(uuid, uuid, timestamptz), app.queued_send_block_reason(app.message_sends, timestamptz), app.send_destination(uuid),
  app.store_inbound_events_impl(jsonb, timestamptz), app.claim_inbound_impl(integer, timestamptz), app.finish_event_impl(uuid, text, timestamptz), app.fail_event_impl(uuid, text),
  app.apply_inbound_message_impl(uuid, uuid, text, text, text, text, bytea, bytea, timestamptz, timestamptz), app.apply_status_impl(uuid, text, text, text, text, timestamptz),
  app.cancel_blocked_sends_impl(timestamptz), app.claim_sends_impl(integer, timestamptz), app.mark_sent_impl(uuid, text, text, bytea, timestamptz),
  app.mark_failed_impl(uuid, text, integer, timestamptz), app.purge_unknown_senders_impl(timestamptz), app.conversation_phone(uuid), app.queue_reply_impl(uuid, bytea),
  app.lead_sends_impl(uuid)
to app_owner;
