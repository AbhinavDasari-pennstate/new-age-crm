-- R2-M9: the message to somebody whose seat was gone when their money arrived (the money is going back and they are first on the
-- waitlist). The college writes and registers it; it names no amount, so it has no variable. No approved template: no message.

-- The latest constraints (20270101340000) with seat_lost added.
alter table app.templates drop constraint templates_system_use_check;
alter table app.templates add constraint templates_system_use_check
  check (system_use is null or system_use in ('unknown_sender_reply', 'otp_fallback', 'breach_notice', 'draft_reminder', 'document_deficiency', 'fee_reminder', 'seat_lost'));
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
    when 'seat_lost' then category = 'utility' and consent_purpose = 'application_processing' and variable_count = 0
    else true
  end
);

-- Queued once, when confirm_seat has just put the person first on the waitlist (a lost last seat). Nothing here may stop the payment
-- being recorded, so a failure of the message alone is dropped.
create function app.queue_seat_lost(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a app.applications;
  v_programme uuid;
  v_lang text;
  t record;
begin
  select x.* into a from app.payments m join app.applications x on x.id = m.application_id where m.id = p_payment_id and m.tenant_id = app.tenant_id();
  select o.programme_id into v_programme from app.payments m join app.offers o on o.id = m.offer_id where m.id = p_payment_id;
  if not exists (select 1 from app.waitlist_entries w where w.application_id = a.id and w.programme_id = v_programme
       and w.reason = 'lost_last_seat' and w.promoted_at is null and w.updated_at = now())
     or exists (select 1 from app.leads l where l.id = a.lead_id and (l.restricted_at is not null or l.frozen_at is not null)) then
    return;
  end if;
  -- The language of the person's application notice, and in it WhatsApp, SMS, email; the other language only when none may go.
  select n.language into v_lang from app.consents c join app.consent_notices n on n.id = c.notice_id
  where c.lead_id = a.lead_id and c.purpose = 'application_processing' order by c.seq desc limit 1;
  for t in
    select x.id from app.templates x where x.tenant_id = a.tenant_id and x.system_use = 'seat_lost' and x.active
    order by x.language is distinct from v_lang, array_position(array['whatsapp', 'sms', 'email'], x.channel), x.id
  loop
    -- Saving a template locks its row and then waits for the audit lock, which this holds: a busy one is passed over.
    perform 1 from app.templates x where x.id = t.id for key share skip locked;
    continue when not found;
    if app.send_block_reason(a.lead_id, t.id) is null then
      perform app.queue_send_impl(a.lead_id, t.id, null, 0, null);
      return;
    end if;
  end loop;
exception when others then
  raise warning 'seat_lost message not queued (%)', sqlstate;
end
$$;

-- Why a queued seat_lost may no longer go, or null. The ordinary checks run too (contact, consent).
create function app.seat_lost_send_block_reason(s app.message_sends)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from app.templates t where t.id = s.template_id and t.system_use = 'seat_lost') then
    return null;
  end if;
  if exists (select 1 from app.leads l where l.id = s.lead_id and (l.restricted_at is not null or l.frozen_at is not null)) then
    return 'lead_unavailable';
  end if;
  -- It goes while they still wait for the seat they lost, also when the money is back already.
  -- ponytail: any such wait of the profile keeps it going; a message row names no payment, so a second lost seat is not told apart.
  if not exists (select 1 from app.waitlist_entries w join app.applications a on a.id = w.application_id
       where a.lead_id = s.lead_id and w.tenant_id = s.tenant_id and w.reason = 'lost_last_seat' and w.promoted_at is null and app.seat_open(a.id)) then
    return 'seat_lost_over';
  end if;
  return null;
end
$$;

revoke all on function app.queue_seat_lost(uuid), app.seat_lost_send_block_reason(app.message_sends) from public;
grant execute on function app.queue_seat_lost(uuid), app.seat_lost_send_block_reason(app.message_sends) to app_owner;

-- The latest definition (20270102110000) with that one branch added.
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
  -- R2-M9: and so does the message about a lost seat.
  v_code := app.seat_lost_send_block_reason(s);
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

-- The latest definition (20270102210000) with the message when the seat was lost.
create or replace function app.payment_captured(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p app.payments;
begin
  select * into p from app.payments x where x.id = p_payment_id and x.tenant_id = app.tenant_id();
  if p.purpose = 'application_fee' then
    with moved as (
      update app.applications a set status = 'fee_paid', updated_at = now() where a.id = p.application_id and a.status = 'submitted' returning a.id, a.tenant_id
    )
    insert into app.application_status_history (tenant_id, application_id, from_status, to_status, reason)
    select tenant_id, id, 'submitted', 'fee_paid', 'application_fee_paid' from moved;
  end if;
  if p.purpose = 'admission_fee' then
    -- It may raise lock_not_available: nothing catches it, so the whole payment is rolled back and tried again.
    if app.confirm_seat(p.application_id, p.id) = 'no_seat' then
      perform app.queue_seat_lost(p.id);
    end if;
  end if;
end
$$;
