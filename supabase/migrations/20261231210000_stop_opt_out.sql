-- STOP (the R1 gate, item 3). A person who answers STOP by SMS or WhatsApp gets no more marketing on that number. The worker reads the word (the
-- database gets ciphertext) and passes p_opt_out; the withdrawal is an ordinary ledger row, so app.send_block_reason refuses what follows and the
-- cancel step stops what waits. The channel of the row says how it came.

alter table app.consents drop constraint consents_channel_check;
alter table app.consents add constraint consents_channel_check
  check (channel in ('web_enquiry', 'widget', 'parent_start', 'staff', 'import', 'portal', 'link', 'erasure', 'stop'));

-- One new last argument, so the old signatures go: there is one function, and PostgREST finds it.
drop function api.svc_apply_inbound_message(uuid, uuid, text, text, text, text, bytea, bytea, timestamptz, timestamptz);
drop function app.apply_inbound_message_impl(uuid, uuid, text, text, text, text, bytea, bytea, timestamptz, timestamptz);

-- app.apply_inbound_message_impl of 20261219800100, changed in two places: STOP withdraws the marketing of the number, and no automatic reply goes
-- to a number a frozen profile holds.
create function app.apply_inbound_message_impl(
  p_event_id uuid, p_conversation_id uuid, p_channel text, p_provider_message_id text, p_number_bidx text, p_number_masked text,
  p_number_enc bytea, p_body_enc bytea, p_occurred_at timestamptz, p_now timestamptz,
  p_opt_out boolean default false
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
  v_picked boolean := false;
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

  -- One profile holds the number: the line goes on its timeline. Two or more: it goes on the profile staff picked for this thread, if one is
  -- picked and still live, and otherwise stays with the conversation, for staff to pick. None: it stays with the conversation.
  v_lead := case when cardinality(v_leads) = 1 then v_leads[1] when c.selected_lead_id = any (v_leads) then c.selected_lead_id end;
  v_picked := v_lead is not null and cardinality(v_leads) <> 1;
  insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, body_enc, provider_message_id, actor_kind, occurred_at, created_by, picked_at)
  values (v_tenant, v_lead, c.id, p_channel, 'inbound', p_body_enc, p_provider_message_id, 'system', v_at, null, case when v_picked then v_now end)
  returning id into v_interaction;
  if v_lead is not null then
    update app.leads set last_activity_at = v_at, updated_at = v_now where id = v_lead;
  end if;

  -- STOP is about this number, whoever's thread it is filed on: marketing by WhatsApp and by SMS is withdrawn on every live profile that holds
  -- it, by a new row in the ledger, where the consent is in force. Marketing by email is not the number's and stays, as does everything else.
  if p_opt_out then
    insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel)
    select k.tenant_id, k.lead_id, k.purpose, v_now, k.notice_id, 'stop'
    from unnest(v_leads) l(id)
    cross join unnest(array['marketing_whatsapp', 'marketing_sms']) p(purpose)
    cross join lateral (select x.* from app.consents x where x.tenant_id = v_tenant and x.lead_id = l.id and x.purpose = p.purpose order by x.seq desc limit 1) k
    where app.consent_in_force(l.id, p.purpose);
  end if;

  -- An unknown sender gets one reply, ever: the update that claims it is the lock. A frozen profile is not a live one, so its number reads as
  -- unknown, but nothing is sent to a frozen profile.
  if v_unknown and c.auto_reply_at is null
     and not exists (select 1 from app.leads l where l.tenant_id = v_tenant and l.phone_bidx = p_number_bidx and l.frozen_at is not null) then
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

create function api.svc_apply_inbound_message(
  p_event_id uuid, p_conversation_id uuid, p_channel text, p_provider_message_id text, p_number_bidx text, p_number_masked text,
  p_number_enc bytea, p_body_enc bytea, p_occurred_at timestamptz, p_now timestamptz default null, p_opt_out boolean default false
)
returns jsonb language sql security definer set search_path = '' as $$
  select app.apply_inbound_message_impl(p_event_id, p_conversation_id, p_channel, p_provider_message_id, p_number_bidx, p_number_masked, p_number_enc, p_body_enc, p_occurred_at, p_now, p_opt_out)
$$;

alter function api.svc_apply_inbound_message(uuid, uuid, text, text, text, text, bytea, bytea, timestamptz, timestamptz, boolean) owner to app_owner;
revoke all on function api.svc_apply_inbound_message(uuid, uuid, text, text, text, text, bytea, bytea, timestamptz, timestamptz, boolean) from public;
grant execute on function api.svc_apply_inbound_message(uuid, uuid, text, text, text, text, bytea, bytea, timestamptz, timestamptz, boolean) to service_role;
revoke all on function app.apply_inbound_message_impl(uuid, uuid, text, text, text, text, bytea, bytea, timestamptz, timestamptz, boolean) from public;
grant execute on function app.apply_inbound_message_impl(uuid, uuid, text, text, text, text, bytea, bytea, timestamptz, timestamptz, boolean) to app_owner;
