-- R1-M13: what the DPO does in the Breach Register, and the bulk notice (blueprint 7.31, C-5, DPDP Rules r.7).
--
--   open_breach, update_breach, set_breach_notice, record_breach_notification   the incident, its five items, the notices to the offices
--   add_breach_affected, breach_recipients, queue_breach_notices                the people affected, and the bulk notice through the messaging queue
--   list_breaches, get_breach, breach_pack                                      the list, one incident with its clocks, the pack the college files
--   my_breach_notices                                                           the portal banner
--   svc_seed_breach_templates                                                   the four notice templates (email and SMS, English and Hindi)
--
-- Every function is the DPO's (breach.register) with a second factor; a refusal is returned after its audit row is written, never raised.
-- The work is in app.*_impl functions owned by the migration role; the api functions only call them, so no api function names a table.
--
-- The bulk notice is a legal notice to the person (DPDP Rules r.7(1)), not marketing, so it does not ask for a consent: purpose breach_notice, queued
-- through the same queue and sender as every message, and checked again just before it leaves for what still matters (the profile is live, the template is
-- registered, the person's contact has not changed). Nothing is sent to a profile held for erasure, a merged or deleted one, or one frozen.

-- ---- the queue learns the breach notice ---------------------------------------------------------------------------------------

alter table app.message_sends add column breach_id uuid references app.breach_register (id);
alter table app.message_sends drop constraint message_sends_purpose_check;
alter table app.message_sends add constraint message_sends_purpose_check
  check (purpose = 'service_reply' or purpose = 'breach_notice' or purpose = any (app.consent_purposes()));
-- A breach notice belongs to its incident and nothing else does.
alter table app.message_sends add constraint message_sends_breach_shape check ((purpose = 'breach_notice') = (breach_id is not null));
create index message_sends_breach_idx on app.message_sends (breach_id) where breach_id is not null;

-- The notice templates are the system's own, one per channel and language, with the five items as variables.
alter table app.templates drop constraint templates_system_use_check;
alter table app.templates add constraint templates_system_use_check
  check (system_use is null or system_use in ('unknown_sender_reply', 'otp_fallback', 'breach_notice'));
alter table app.templates drop constraint templates_system_use;
alter table app.templates add constraint templates_system_use check (
  case system_use
    when 'unknown_sender_reply' then category = 'utility' and channel in ('whatsapp', 'sms') and variable_count = 0
    when 'otp_fallback' then category = 'authentication' and channel = 'whatsapp' and variable_count = 1
    when 'breach_notice' then category = 'utility' and channel in ('sms', 'email') and variable_count = 5
    else true
  end
);

-- A reply to someone who wrote first rests on no consent; neither does the notice of a breach. Neither is ever the subject of a withdrawal.
create or replace function app.pending_marketing_sends()
returns table (lead_id uuid, purpose text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct s.lead_id, s.purpose
  from app.message_sends s
  where s.tenant_id = app.tenant_id() and s.status = 'queued' and s.lead_id is not null and s.purpose not in ('service_reply', 'breach_notice')
$$;

-- What stops a breach notice that is queued (and checks it again just before it leaves). Null when it may go. Consent is not asked: the person has a right to
-- be told. What is asked is that the person is still a live profile, the template is still on and registered, and the number or address is the one it was
-- queued for.
create function app.breach_send_block_reason(s app.message_sends)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t app.templates;
  l app.leads;
  v_bidx text;
begin
  select * into t from app.templates x where x.id = s.template_id and x.tenant_id = s.tenant_id;
  if not found or not t.active or t.system_use is distinct from 'breach_notice' then
    return 'template_unavailable';
  end if;
  select * into l from app.leads x where x.id = s.lead_id and x.tenant_id = s.tenant_id;
  if not found or l.deleted_at is not null or l.duplicate_of is not null or l.erasure_state <> 'none' or l.restricted_at is not null or l.frozen_at is not null then
    return 'lead_unavailable';
  end if;
  if not app.template_registered(t) then
    return 'template_unregistered';
  end if;
  v_bidx := case when s.channel = 'email' then l.email_bidx else l.phone_bidx end;
  if v_bidx is null then
    return 'no_contact';
  end if;
  if v_bidx is distinct from s.dest_bidx then
    return 'contact_changed';
  end if;
  return null;
end
$$;

-- The decision of the inbox migration, with one branch added at the top: a breach notice has its own.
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

-- ---- the templates ------------------------------------------------------------------------------------------------------------

-- The frame of the notice is the five headings the rules require and nothing else: what happened, the likely consequences, what the college did, what the
-- person can do and who to contact. Each is filled with the DPO's words for that incident. The wording of the frame is for the college's lawyer to confirm or
-- replace (lawyer item 5, DPDP Rules r.7(1)); the administrator can edit it in Setup. The SMS ones are not registered: they stay unsent until the college has
-- registered the text on the DLT portal and entered the identifiers, and the Breach Register says so.
create function app.seed_breach_templates(p_tenant uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer := 0;
  v_added integer;
  r record;
begin
  for r in
    select * from (values
      ('breach_notice_email', 'Breach notice, email, English', 'email', 'en', 'A data incident that may involve your details',
       E'We are writing to tell you about a data incident that may involve your details.\n\nWhat happened: {{1}}\nLikely consequences for you: {{2}}\nWhat we have done: {{3}}\nWhat you can do: {{4}}\nWho to contact: {{5}}'),
      ('breach_notice_email', 'Breach notice, email, Hindi', 'email', 'hi', 'एक डेटा घटना जिसमें आपकी जानकारी शामिल हो सकती है',
       E'हम आपको एक डेटा घटना के बारे में बता रहे हैं जिसमें आपकी जानकारी शामिल हो सकती है।\n\nक्या हुआ: {{1}}\nआपके लिए संभावित परिणाम: {{2}}\nहमने क्या किया: {{3}}\nआप क्या कर सकते हैं: {{4}}\nसंपर्क: {{5}}'),
      ('breach_notice_sms', 'Breach notice, SMS, English', 'sms', 'en', null,
       'Data incident notice. What happened: {#var#} Likely consequences: {#var#} What we have done: {#var#} What you can do: {#var#} Contact: {#var#}'),
      ('breach_notice_sms', 'Breach notice, SMS, Hindi', 'sms', 'hi', null,
       'डेटा घटना की सूचना। क्या हुआ: {#var#} संभावित परिणाम: {#var#} हमने क्या किया: {#var#} आप क्या कर सकते हैं: {#var#} संपर्क: {#var#}')
    ) as v(code, name, channel, language, subject, body)
  loop
    insert into app.templates (tenant_id, code, name, channel, language, category, subject, body, variable_count, consent_purpose, system_use, active)
    values (p_tenant, r.code, r.name, r.channel, r.language, 'utility', r.subject, r.body, 5, 'counselling_contact', 'breach_notice', true)
    on conflict do nothing;
    get diagnostics v_added = row_count;
    v_n := v_n + v_added;
  end loop;
  return v_n;
end
$$;

create function api.svc_seed_breach_templates()
returns integer
language sql
security definer
set search_path = ''
as $$ select app.seed_breach_templates(app.tenant_id()) $$;

-- ---- the guard and the clocks ---------------------------------------------------------------------------------------------------

-- Null when the caller is the DPO with a second factor. Otherwise the code, after the refusal is written to the audit log.
create function app.breach_guard(p_kind text, p_row text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.uid() is null or not app.is_staff() then
    perform app.audit_denied(p_kind, 'not_permitted', 'breach_register', p_row);
    return 'not_permitted';
  end if;
  if app.mfa_ok() is not true then
    perform app.audit_denied(p_kind, 'mfa_required', 'breach_register', p_row);
    return 'mfa_required';
  end if;
  if not app.can_wide('breach.register') then
    perform app.audit_denied(p_kind, 'not_permitted', 'breach_register', p_row);
    return 'not_permitted';
  end if;
  return null;
end
$$;

-- The hours the college is promised: the latest signed agreement's, else the contract's 2.
create function app.breach_college_hours()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select a.breach_notice_hours from app.processing_agreements a where a.tenant_id = app.tenant_id() order by a.signed_on desc, a.created_at desc limit 1), 2)
$$;

-- The five clocks of an incident, in the order the page shows them, all counted from noticed_at.
--   college         the hours of the agreement (2)             CERT-In's 6 hours can only be met if the college hears first
--   cert_in         6 hours                                    the college files it; we show the clock so nobody forgets
--   board_initial   without delay: there is no number          shown as time elapsed, never as a deadline we invented
--   board_report    72 hours
--   principals      without delay: there is no number          the people affected, and the parents of minors
-- state: sent_on_time and sent_late have a deadline, sent has none; open and overdue have a deadline, open_no_deadline has none. p_now is a parameter so a
-- test can run a fake clock.
create function app.breach_clocks(p_breach uuid, p_now timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  b app.breach_register;
  v_hours integer := app.breach_college_hours();
  v_out jsonb := '[]'::jsonb;
  r record;
  v_due timestamptz;
  v_sent timestamptz;
  v_rule text;
  v_state text;
begin
  select * into b from app.breach_register x where x.id = p_breach and x.tenant_id = app.tenant_id();
  if not found then
    return null;
  end if;
  for r in select * from (values (1, 'college'), (2, 'cert_in'), (3, 'board_initial'), (4, 'board_report'), (5, 'principals')) as t(n, recipient) order by n
  loop
    v_due := case r.recipient
      when 'college' then b.noticed_at + make_interval(hours => v_hours)
      when 'cert_in' then b.noticed_at + interval '6 hours'
      when 'board_report' then b.noticed_at + interval '72 hours'
      else null
    end;
    v_rule := case r.recipient when 'college' then 'contract' when 'cert_in' then 'cert_in_6h' when 'board_report' then 'board_72h' else 'without_delay' end;
    select min(n.sent_at) into v_sent from app.breach_notifications n where n.breach_id = b.id and n.recipient = r.recipient;
    if r.recipient = 'principals' then
      -- The first moment any affected person was told: the banner is live from the moment the notice is queued for them.
      v_sent := least(v_sent, (select min(a.notified_at) from app.breach_affected a where a.breach_id = b.id));
    end if;
    v_state := case
      when v_sent is not null then case when v_due is null then 'sent' when v_sent <= v_due then 'sent_on_time' else 'sent_late' end
      when v_due is null then 'open_no_deadline'
      when p_now <= v_due then 'open'
      else 'overdue'
    end;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'to', r.recipient, 'rule', v_rule, 'due_at', v_due, 'sent_at', v_sent, 'state', v_state,
      'minutes_to_send', case when v_sent is null then null else floor(extract(epoch from (v_sent - b.noticed_at)) / 60) end,
      'elapsed_minutes', floor(extract(epoch from (coalesce(v_sent, p_now) - b.noticed_at)) / 60)
    ));
  end loop;
  return v_out;
end
$$;

-- ---- opening and changing an incident -----------------------------------------------------------------------------------------

create function app.open_breach_impl(p_noticed_at timestamptz, p_nature text, p_classes text[], p_affected integer, p_minors integer, p_containment text, p_drill boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.breach_guard('breach_open');
  v_nature text := btrim(coalesce(p_nature, ''));
  v_year text;
  v_ref text;
  v_id uuid;
begin
  if v_code is not null then
    return jsonb_build_object('opened', false, 'code', v_code);
  end if;
  -- The clocks run from here: a time in the future (beyond a few minutes of clock difference) or years back is a typing mistake, not an incident.
  if p_noticed_at is null or p_noticed_at > now() + interval '5 minutes' or p_noticed_at < now() - interval '365 days' then
    return jsonb_build_object('opened', false, 'code', 'bad_time');
  end if;
  if v_nature = '' or char_length(v_nature) > 2000 then
    return jsonb_build_object('opened', false, 'code', 'bad_nature');
  end if;
  if p_classes is null or cardinality(p_classes) not between 1 and 9 or not (p_classes <@ app.breach_data_classes()) then
    return jsonb_build_object('opened', false, 'code', 'bad_classes');
  end if;
  if p_affected is null or p_affected < 0 or p_minors is null or p_minors < 0 or p_minors > p_affected then
    return jsonb_build_object('opened', false, 'code', 'bad_counts');
  end if;
  if char_length(coalesce(p_containment, '')) > 2000 then
    return jsonb_build_object('opened', false, 'code', 'bad_nature');
  end if;
  perform pg_advisory_xact_lock(hashtext('breach_reference'));
  v_year := to_char(p_noticed_at at time zone 'Asia/Kolkata', 'YY');
  v_ref := 'BR-' || v_year || '-' || lpad(((select count(*) from app.breach_register b where b.tenant_id = app.tenant_id() and b.reference like 'BR-' || v_year || '-%') + 1)::text, 4, '0');
  insert into app.breach_register (tenant_id, reference, noticed_at, is_drill, nature, data_classes, affected_count, minors_affected, containment, created_by, updated_by)
  values (app.tenant_id(), v_ref, p_noticed_at, coalesce(p_drill, false), v_nature, p_classes, p_affected, p_minors, nullif(btrim(coalesce(p_containment, '')), ''), app.uid(), app.uid())
  returning id into v_id;
  -- The on-call alert: the clocks have started. A rehearsal raises it too, marked, so the alert path is exercised.
  perform app.audit_event('alert', 'breach_register', v_id::text, '{}', null, jsonb_build_object('kind', 'breach_opened', 'drill', coalesce(p_drill, false)));
  return jsonb_build_object('opened', true, 'id', v_id, 'reference', v_ref);
end
$$;

create function app.update_breach_impl(p_id uuid, f jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.breach_guard('breach_update', p_id::text);
  b app.breach_register;
  v_nature text;
  v_classes text[];
  v_affected integer;
  v_minors integer;
  v_noticed timestamptz;
  v_status text;
  v_containment text;
begin
  if v_code is not null then
    return jsonb_build_object('updated', false, 'code', v_code);
  end if;
  if f is null or jsonb_typeof(f) <> 'object' then
    return jsonb_build_object('updated', false, 'code', 'bad_request');
  end if;
  select * into b from app.breach_register x where x.id = p_id and x.tenant_id = app.tenant_id() for update;
  if not found then
    return jsonb_build_object('updated', false, 'code', 'not_found');
  end if;
  begin
    v_nature := case when f ? 'nature' then btrim(f ->> 'nature') else b.nature end;
    v_classes := case when f ? 'data_classes' then array(select jsonb_array_elements_text(f -> 'data_classes')) else b.data_classes end;
    v_affected := case when f ? 'affected_count' then (f ->> 'affected_count')::integer else b.affected_count end;
    v_minors := case when f ? 'minors_affected' then (f ->> 'minors_affected')::integer else b.minors_affected end;
    v_noticed := case when f ? 'noticed_at' then (f ->> 'noticed_at')::timestamptz else b.noticed_at end;
    v_status := case when f ? 'status' then f ->> 'status' else b.status end;
    v_containment := case when f ? 'containment' then nullif(btrim(coalesce(f ->> 'containment', '')), '') else b.containment end;
  exception when others then
    return jsonb_build_object('updated', false, 'code', 'bad_request');
  end;
  if coalesce(v_nature, '') = '' or char_length(v_nature) > 2000 or char_length(coalesce(v_containment, '')) > 2000 then
    return jsonb_build_object('updated', false, 'code', 'bad_nature');
  end if;
  if cardinality(v_classes) not between 1 and 9 or not (v_classes <@ app.breach_data_classes()) then
    return jsonb_build_object('updated', false, 'code', 'bad_classes');
  end if;
  if v_affected < 0 or v_minors < 0 or v_minors > v_affected then
    return jsonb_build_object('updated', false, 'code', 'bad_counts');
  end if;
  if v_noticed > now() + interval '5 minutes' or v_noticed < now() - interval '365 days' then
    return jsonb_build_object('updated', false, 'code', 'bad_time');
  end if;
  if v_status not in ('open', 'contained', 'closed') then
    return jsonb_build_object('updated', false, 'code', 'bad_status');
  end if;
  update app.breach_register set nature = v_nature, data_classes = v_classes, affected_count = v_affected, minors_affected = v_minors, noticed_at = v_noticed,
    containment = v_containment, status = v_status, closed_at = case when v_status = 'closed' then coalesce(b.closed_at, now()) else null end,
    updated_at = now(), updated_by = app.uid()
  where id = p_id;
  return jsonb_build_object('updated', true);
end
$$;

-- The five items. Once any person has been told they are what was told and are not changed: a correction is a new notice.
create function app.set_breach_notice_impl(p_id uuid, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.breach_guard('breach_notice_items', p_id::text);
begin
  if v_code is not null then
    return jsonb_build_object('saved', false, 'code', v_code);
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'object' or not app.breach_notice_items_ok(p_items) then
    return jsonb_build_object('saved', false, 'code', 'bad_items');
  end if;
  if not exists (select 1 from app.breach_register b where b.id = p_id and b.tenant_id = app.tenant_id()) then
    return jsonb_build_object('saved', false, 'code', 'not_found');
  end if;
  if exists (select 1 from app.breach_affected a where a.breach_id = p_id and a.notified_at is not null) then
    return jsonb_build_object('saved', false, 'code', 'already_sent');
  end if;
  update app.breach_register set notice_items = p_items, updated_at = now(), updated_by = app.uid() where id = p_id;
  return jsonb_build_object('saved', true);
end
$$;

-- The DPO reports to the college, CERT-In and the Board outside this system (by phone, by the portal of the regulator) and records here when. A notice
-- cannot be dated before the incident was noticed or in the future.
create function app.record_breach_notification_impl(p_id uuid, p_recipient text, p_sent_at timestamptz, p_via text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.breach_guard('breach_notification', p_id::text);
  b app.breach_register;
  v_id uuid;
begin
  if v_code is not null then
    return jsonb_build_object('recorded', false, 'code', v_code);
  end if;
  if p_recipient is null or p_recipient not in ('college', 'cert_in', 'board_initial', 'board_report', 'principals') then
    return jsonb_build_object('recorded', false, 'code', 'bad_recipient');
  end if;
  if p_via is null or p_via not in ('email', 'phone', 'filing') then
    return jsonb_build_object('recorded', false, 'code', 'bad_via');
  end if;
  if char_length(coalesce(p_note, '')) > 500 then
    return jsonb_build_object('recorded', false, 'code', 'bad_note');
  end if;
  select * into b from app.breach_register x where x.id = p_id and x.tenant_id = app.tenant_id();
  if not found then
    return jsonb_build_object('recorded', false, 'code', 'not_found');
  end if;
  if p_sent_at is null or p_sent_at > now() + interval '5 minutes' or p_sent_at < b.noticed_at - interval '5 minutes' then
    return jsonb_build_object('recorded', false, 'code', 'bad_time');
  end if;
  insert into app.breach_notifications (tenant_id, breach_id, recipient, sent_at, via, note, created_by)
  values (b.tenant_id, b.id, p_recipient, p_sent_at, p_via, nullif(btrim(coalesce(p_note, '')), ''), app.uid())
  returning id into v_id;
  return jsonb_build_object('recorded', true, 'id', v_id);
end
$$;

-- ---- reading ----------------------------------------------------------------------------------------------------------------------

-- The sends of one incident, by channel and where each stands, and why the ones that did not go did not.
create function app.breach_send_stats(p_breach uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'by_channel', coalesce((
      select jsonb_object_agg(c.channel, c.j) from (
        select s.channel, jsonb_object_agg(s.status, s.n) as j
        from (select s2.channel, s2.status, count(*) as n from app.message_sends s2 where s2.breach_id = p_breach and s2.tenant_id = app.tenant_id() group by s2.channel, s2.status) s
        group by s.channel
      ) c
    ), '{}'::jsonb),
    'not_sent', coalesce((
      select jsonb_object_agg(x.cancel_code, x.n)
      from (select s3.cancel_code, count(*) as n from app.message_sends s3 where s3.breach_id = p_breach and s3.tenant_id = app.tenant_id() and s3.cancel_code is not null group by s3.cancel_code) x
    ), '{}'::jsonb)
  )
$$;

-- The figures about the people affected. Only profiles that are still live count: one held for erasure, merged away or deleted is not in any figure.
create function app.breach_affected_counts(p_breach uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'selected', count(*),
    'notified', count(*) filter (where a.notified_at is not null),
    'waiting', count(*) filter (where a.notified_at is null),
    'minors', count(*) filter (where not app.is_adult(l.dob_declared, l.dob_verified, (now() at time zone 'Asia/Kolkata')::date))
  )
  from app.breach_affected a
  join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
  where a.breach_id = p_breach and a.tenant_id = app.tenant_id()
    and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none' and l.restricted_at is null and l.frozen_at is null
$$;

create function app.breach_summary(b app.breach_register, p_now timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', b.id, 'reference', b.reference, 'noticed_at', b.noticed_at, 'is_drill', b.is_drill, 'status', b.status, 'nature', b.nature,
    'data_classes', to_jsonb(b.data_classes), 'affected_count', b.affected_count, 'minors_affected', b.minors_affected, 'containment', b.containment,
    'has_notice', b.notice_items is not null, 'closed_at', b.closed_at, 'clocks', app.breach_clocks(b.id, p_now)
  )
$$;

create function app.list_breaches_impl(p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.breach_guard('breach_list');
begin
  if v_code is not null then
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  return jsonb_build_object('granted', true, 'breaches', coalesce((
    select jsonb_agg(app.breach_summary(b, coalesce(p_now, now())) order by b.noticed_at desc, b.id)
    from app.breach_register b where b.tenant_id = app.tenant_id()
  ), '[]'::jsonb));
end
$$;

create function app.get_breach_impl(p_id uuid, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.breach_guard('breach_get', p_id::text);
  b app.breach_register;
  a app.processing_agreements;
begin
  if v_code is not null then
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  select * into b from app.breach_register x where x.id = p_id and x.tenant_id = app.tenant_id();
  if not found then
    return jsonb_build_object('granted', false, 'code', 'not_found');
  end if;
  select * into a from app.processing_agreements x where x.tenant_id = app.tenant_id() order by x.signed_on desc, x.created_at desc limit 1;
  return jsonb_build_object(
    'granted', true,
    'breach', app.breach_summary(b, coalesce(p_now, now())) || jsonb_build_object('notice_items', b.notice_items),
    'notifications', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'to', n.recipient, 'sent_at', n.sent_at, 'via', n.via, 'count', n.count, 'note', n.note) order by n.sent_at, n.id)
      from app.breach_notifications n where n.breach_id = b.id
    ), '[]'::jsonb),
    'affected', app.breach_affected_counts(b.id),
    'sends', app.breach_send_stats(b.id),
    'agreement', jsonb_build_object('recorded', a.id is not null, 'hours', coalesce(a.breach_notice_hours, 2), 'version', a.version, 'signed_on', a.signed_on),
    'templates', coalesce((
      select jsonb_agg(jsonb_build_object('channel', t.channel, 'language', t.language, 'registered', app.template_registered(t)) order by t.channel, t.language)
      from app.templates t where t.tenant_id = app.tenant_id() and t.system_use = 'breach_notice' and t.active
    ), '[]'::jsonb)
  );
end
$$;

-- The incident pack the college files: the count, the data categories, the timeline and the notice log. Every export is a privileged_read row.
create function app.breach_pack_impl(p_id uuid, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.breach_guard('breach_pack', p_id::text);
  v_got jsonb;
begin
  if v_code is not null then
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  v_got := app.get_breach_impl(p_id, p_now);
  if (v_got ->> 'granted')::boolean is not true then
    return v_got;
  end if;
  perform app.audit_event('privileged_read', 'breach_register', p_id::text, array['nature', 'data_classes', 'affected_count', 'minors_affected'], null,
    jsonb_build_object('kind', 'breach_pack'));
  return v_got || jsonb_build_object('generated_at', coalesce(p_now, now()));
end
$$;

-- ---- the people affected ----------------------------------------------------------------------------------------------------------

-- Adds profiles to an incident, by enquiry reference or every live profile. A reference that is not a live profile is counted as not found, whatever the
-- reason, so the answer never says that a profile is held for erasure.
create function app.add_breach_affected_impl(p_id uuid, p_refs text[], p_all boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.breach_guard('breach_affected', p_id::text);
  b app.breach_register;
  v_refs text[];
  v_matched integer;
  v_added integer;
begin
  if v_code is not null then
    return jsonb_build_object('added', false, 'code', v_code);
  end if;
  select * into b from app.breach_register x where x.id = p_id and x.tenant_id = app.tenant_id();
  if not found then
    return jsonb_build_object('added', false, 'code', 'not_found');
  end if;
  if b.status = 'closed' then
    return jsonb_build_object('added', false, 'code', 'closed');
  end if;
  -- A drill's notice goes for real to everyone on its list, so a drill takes a list of test enquiries and never every live profile.
  if b.is_drill and coalesce(p_all, false) then
    return jsonb_build_object('added', false, 'code', 'drill_list_only');
  end if;
  select coalesce(array_agg(distinct upper(btrim(x))) filter (where btrim(x) <> ''), '{}') into v_refs from unnest(coalesce(p_refs, '{}')) x;
  if cardinality(v_refs) > 5000 or exists (select 1 from unnest(v_refs) r where char_length(r) > 40) then
    return jsonb_build_object('added', false, 'code', 'too_many');
  end if;
  if not coalesce(p_all, false) and cardinality(v_refs) = 0 then
    return jsonb_build_object('added', false, 'code', 'nothing_selected');
  end if;
  with wanted as (
    select l.id from app.leads l
    where l.tenant_id = app.tenant_id() and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none' and l.restricted_at is null and l.frozen_at is null
      and (coalesce(p_all, false) or upper(l.enquiry_ref) = any (v_refs))
  ), ins as (
    insert into app.breach_affected (tenant_id, breach_id, lead_id, created_by)
    select b.tenant_id, b.id, w.id, app.uid() from wanted w
    on conflict (breach_id, lead_id) do nothing
    returning 1
  )
  select (select count(*) from wanted), (select count(*) from ins) into v_matched, v_added;
  return jsonb_build_object('added', true, 'new', v_added, 'already', v_matched - v_added,
    'not_found', case when coalesce(p_all, false) then 0 else greatest(cardinality(v_refs) - v_matched, 0) end);
end
$$;

-- The people still to be told, a batch at a time, with the language of the notice they last agreed to (English when there is none). The application
-- encrypts the five items for each, bound to the profile, and hands them back to api.queue_breach_notices.
create function app.breach_recipients_impl(p_id uuid, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.breach_guard('breach_recipients', p_id::text);
begin
  if v_code is not null then
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  if not exists (select 1 from app.breach_register b where b.id = p_id and b.tenant_id = app.tenant_id()) then
    return jsonb_build_object('granted', false, 'code', 'not_found');
  end if;
  return jsonb_build_object('granted', true, 'recipients', coalesce((
    select jsonb_agg(jsonb_build_object('lead_id', q.id, 'language', q.language) order by q.id)
    from (
      select l.id,
             coalesce((select n.language from app.consents c join app.consent_notices n on n.id = c.notice_id where c.lead_id = l.id order by c.seq desc limit 1), 'en') as language
      from app.breach_affected a
      join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
      where a.breach_id = p_id and a.tenant_id = app.tenant_id() and a.notified_at is null
        and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none' and l.restricted_at is null and l.frozen_at is null
      order by l.id
      limit least(greatest(coalesce(p_limit, 200), 1), 500)
    ) q
  ), '[]'::jsonb));
end
$$;

-- Queues the notice for a batch: an email and an SMS where the profile has the address or number and the template is registered, and the portal banner
-- always. The vars are the five items, encrypted for each profile by the application; the database never sees them. A person who is not live, not on
-- the list, or already told is counted and skipped.
create function app.queue_breach_notices_impl(p_id uuid, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.breach_guard('breach_queue', p_id::text);
  b app.breach_register;
  a app.breach_affected;
  l app.leads;
  t app.templates;
  e jsonb;
  v_lang text;
  v_vars bytea;
  v_channels text[];
  v_ch text;
  v_bidx text;
  v_email integer := 0;
  v_sms integer := 0;
  v_portal_only integer := 0;
  v_done integer := 0;
  v_already integer := 0;
  v_not_listed integer := 0;
  v_unavailable integer := 0;
  v_no_template integer := 0;
begin
  if v_code is not null then
    return jsonb_build_object('queued', false, 'code', v_code);
  end if;
  select * into b from app.breach_register x where x.id = p_id and x.tenant_id = app.tenant_id();
  if not found then
    return jsonb_build_object('queued', false, 'code', 'not_found');
  end if;
  if b.notice_items is null then
    return jsonb_build_object('queued', false, 'code', 'no_notice');
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 500 then
    return jsonb_build_object('queued', false, 'code', 'bad_items');
  end if;
  for e in select * from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(e) <> 'object' or coalesce(e ->> 'lead_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or coalesce(e ->> 'vars_enc', '') !~ '^\\x([0-9a-f][0-9a-f])+$' or char_length(e ->> 'vars_enc') > 16386 or coalesce(e ->> 'language', '') not in ('en', 'hi') then
      return jsonb_build_object('queued', false, 'code', 'bad_items');
    end if;
  end loop;
  for e in select * from jsonb_array_elements(p_items)
  loop
    select * into a from app.breach_affected x where x.breach_id = p_id and x.lead_id = (e ->> 'lead_id')::uuid and x.tenant_id = b.tenant_id for update;
    if not found then
      v_not_listed := v_not_listed + 1;
      continue;
    end if;
    if a.notified_at is not null then
      v_already := v_already + 1;
      continue;
    end if;
    select * into l from app.leads x where x.id = a.lead_id and x.tenant_id = b.tenant_id;
    if not found or l.deleted_at is not null or l.duplicate_of is not null or l.erasure_state <> 'none' or l.restricted_at is not null or l.frozen_at is not null then
      v_unavailable := v_unavailable + 1;
      continue;
    end if;
    -- The language: Hindi only when the incident has Hindi items; otherwise English.
    v_lang := case when e ->> 'language' = 'hi' and b.notice_items ? 'hi' then 'hi' else 'en' end;
    v_vars := decode(substr(e ->> 'vars_enc', 3), 'hex');
    v_channels := array['portal'];
    foreach v_ch in array array['email', 'sms']
    loop
      v_bidx := case when v_ch = 'email' then l.email_bidx else l.phone_bidx end;
      if v_bidx is null then
        continue;
      end if;
      select * into t from app.templates x
        where x.tenant_id = b.tenant_id and x.system_use = 'breach_notice' and x.channel = v_ch and x.active and x.language = v_lang;
      if not found and v_lang <> 'en' then
        select * into t from app.templates x where x.tenant_id = b.tenant_id and x.system_use = 'breach_notice' and x.channel = v_ch and x.active and x.language = 'en';
      end if;
      if not found or not app.template_registered(t) then
        v_no_template := v_no_template + 1;
        continue;
      end if;
      insert into app.message_sends (tenant_id, lead_id, channel, template_id, vars_enc, var_count, purpose, dest_bidx, queued_by, created_by, breach_id)
      values (b.tenant_id, l.id, v_ch, t.id, v_vars, 5, 'breach_notice', v_bidx, app.uid(), app.uid(), b.id);
      v_channels := v_channels || v_ch;
      if v_ch = 'email' then v_email := v_email + 1; else v_sms := v_sms + 1; end if;
    end loop;
    if cardinality(v_channels) = 1 then
      v_portal_only := v_portal_only + 1;
    end if;
    update app.breach_affected set notified_at = now(), channels = v_channels, updated_at = now(),
      told = jsonb_build_object('reference', b.reference, 'noticed_at', b.noticed_at, 'language', v_lang, 'drill', b.is_drill, 'items', b.notice_items -> v_lang)
    where id = a.id;
    v_done := v_done + 1;
  end loop;
  if v_done > 0 then
    insert into app.breach_notifications (tenant_id, breach_id, recipient, sent_at, via, count, created_by)
    values (b.tenant_id, b.id, 'principals', now(), 'bulk', v_done, app.uid());
  end if;
  return jsonb_build_object('queued', true, 'told', v_done, 'email', v_email, 'sms', v_sms, 'portal_only', v_portal_only, 'no_template', v_no_template,
    'already', v_already, 'not_listed', v_not_listed, 'unavailable', v_unavailable);
end
$$;

-- ---- the portal banner ------------------------------------------------------------------------------------------------------------

-- The notices for the profiles this account may view, once each incident: what the person was told, in the language they were told it in. Never for a
-- profile held for erasure, merged or deleted.
create function app.my_breach_notices_impl()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(x.j order by x.at desc, x.j ->> 'reference' desc), '[]'::jsonb)
  from (
    select distinct on (a.breach_id) a.notified_at as at, jsonb_build_object(
      'breach_id', a.breach_id, 'reference', a.told ->> 'reference', 'noticed_at', a.told -> 'noticed_at', 'notified_at', a.notified_at,
      'language', a.told ->> 'language', 'items', a.told -> 'items', 'profile', l.first_name, 'enquiry_ref', l.enquiry_ref
    ) as j
    from app.breach_affected a
    join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
    join app.account_profile_links k on k.lead_id = l.id and k.account_holder_id = app.uid() and k.can_view and k.tenant_id = a.tenant_id
    where a.tenant_id = app.tenant_id() and a.told is not null and app.uid() is not null
      and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none' and l.restricted_at is null and l.frozen_at is null
    order by a.breach_id, a.notified_at
  ) x
$$;

-- ---- the api ------------------------------------------------------------------------------------------------------------------------

create function api.open_breach(p_noticed_at timestamptz, p_nature text, p_data_classes text[], p_affected integer, p_minors integer, p_containment text default null, p_drill boolean default false)
returns jsonb language sql security definer set search_path = '' as $$ select app.open_breach_impl(p_noticed_at, p_nature, p_data_classes, p_affected, p_minors, p_containment, p_drill) $$;
create function api.update_breach(p_id uuid, p_fields jsonb)
returns jsonb language sql security definer set search_path = '' as $$ select app.update_breach_impl(p_id, p_fields) $$;
create function api.set_breach_notice(p_id uuid, p_items jsonb)
returns jsonb language sql security definer set search_path = '' as $$ select app.set_breach_notice_impl(p_id, p_items) $$;
create function api.record_breach_notification(p_id uuid, p_recipient text, p_sent_at timestamptz, p_via text, p_note text default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.record_breach_notification_impl(p_id, p_recipient, p_sent_at, p_via, p_note) $$;
create function api.list_breaches(p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.list_breaches_impl(p_now) $$;
create function api.get_breach(p_id uuid, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.get_breach_impl(p_id, p_now) $$;
create function api.breach_pack(p_id uuid, p_now timestamptz default null)
returns jsonb language sql security definer set search_path = '' as $$ select app.breach_pack_impl(p_id, p_now) $$;
create function api.add_breach_affected(p_id uuid, p_refs text[] default '{}', p_all boolean default false)
returns jsonb language sql security definer set search_path = '' as $$ select app.add_breach_affected_impl(p_id, p_refs, p_all) $$;
create function api.breach_recipients(p_id uuid, p_limit integer default 200)
returns jsonb language sql security definer set search_path = '' as $$ select app.breach_recipients_impl(p_id, p_limit) $$;
create function api.queue_breach_notices(p_id uuid, p_items jsonb)
returns jsonb language sql security definer set search_path = '' as $$ select app.queue_breach_notices_impl(p_id, p_items) $$;
create function api.my_breach_notices()
returns jsonb language sql stable security definer set search_path = '' as $$ select app.my_breach_notices_impl() $$;

-- ---- ownership and grants ---------------------------------------------------------------------------------------------------------

alter function api.open_breach(timestamptz, text, text[], integer, integer, text, boolean) owner to app_owner;
alter function api.update_breach(uuid, jsonb) owner to app_owner;
alter function api.set_breach_notice(uuid, jsonb) owner to app_owner;
alter function api.record_breach_notification(uuid, text, timestamptz, text, text) owner to app_owner;
alter function api.list_breaches(timestamptz) owner to app_owner;
alter function api.get_breach(uuid, timestamptz) owner to app_owner;
alter function api.breach_pack(uuid, timestamptz) owner to app_owner;
alter function api.add_breach_affected(uuid, text[], boolean) owner to app_owner;
alter function api.breach_recipients(uuid, integer) owner to app_owner;
alter function api.queue_breach_notices(uuid, jsonb) owner to app_owner;
alter function api.my_breach_notices() owner to app_owner;
alter function api.svc_seed_breach_templates() owner to app_owner;
revoke all on function
  api.open_breach(timestamptz, text, text[], integer, integer, text, boolean), api.update_breach(uuid, jsonb), api.set_breach_notice(uuid, jsonb),
  api.record_breach_notification(uuid, text, timestamptz, text, text), api.list_breaches(timestamptz), api.get_breach(uuid, timestamptz),
  api.breach_pack(uuid, timestamptz), api.add_breach_affected(uuid, text[], boolean), api.breach_recipients(uuid, integer), api.queue_breach_notices(uuid, jsonb),
  api.my_breach_notices(), api.svc_seed_breach_templates()
from public, anon, authenticated;
grant execute on function
  api.open_breach(timestamptz, text, text[], integer, integer, text, boolean), api.update_breach(uuid, jsonb), api.set_breach_notice(uuid, jsonb),
  api.record_breach_notification(uuid, text, timestamptz, text, text), api.list_breaches(timestamptz), api.get_breach(uuid, timestamptz),
  api.breach_pack(uuid, timestamptz), api.add_breach_affected(uuid, text[], boolean), api.breach_recipients(uuid, integer), api.queue_breach_notices(uuid, jsonb),
  api.my_breach_notices()
to authenticated;
grant execute on function api.svc_seed_breach_templates() to service_role;

revoke all on function
  app.breach_send_block_reason(app.message_sends), app.seed_breach_templates(uuid), app.breach_guard(text, text), app.breach_college_hours(), app.breach_clocks(uuid, timestamptz),
  app.open_breach_impl(timestamptz, text, text[], integer, integer, text, boolean), app.update_breach_impl(uuid, jsonb), app.set_breach_notice_impl(uuid, jsonb),
  app.record_breach_notification_impl(uuid, text, timestamptz, text, text), app.breach_send_stats(uuid), app.breach_affected_counts(uuid),
  app.breach_summary(app.breach_register, timestamptz), app.list_breaches_impl(timestamptz), app.get_breach_impl(uuid, timestamptz), app.breach_pack_impl(uuid, timestamptz),
  app.add_breach_affected_impl(uuid, text[], boolean), app.breach_recipients_impl(uuid, integer), app.queue_breach_notices_impl(uuid, jsonb), app.my_breach_notices_impl()
from public;
grant execute on function
  app.breach_send_block_reason(app.message_sends), app.seed_breach_templates(uuid), app.breach_guard(text, text), app.breach_college_hours(), app.breach_clocks(uuid, timestamptz),
  app.open_breach_impl(timestamptz, text, text[], integer, integer, text, boolean), app.update_breach_impl(uuid, jsonb), app.set_breach_notice_impl(uuid, jsonb),
  app.record_breach_notification_impl(uuid, text, timestamptz, text, text), app.breach_send_stats(uuid), app.breach_affected_counts(uuid),
  app.breach_summary(app.breach_register, timestamptz), app.list_breaches_impl(timestamptz), app.get_breach_impl(uuid, timestamptz), app.breach_pack_impl(uuid, timestamptz),
  app.add_breach_affected_impl(uuid, text[], boolean), app.breach_recipients_impl(uuid, integer), app.queue_breach_notices_impl(uuid, jsonb), app.my_breach_notices_impl()
to app_owner;

-- A college that already has its row gets the four templates now.
select app.seed_breach_templates(tenant_id) from app.settings;
