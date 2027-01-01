-- R3-M3: api.communications, the Communications figures (blueprint 7.5). Counts only, per channel, for a range of IST days and
-- the equal range before it. The fixture is counted by hand in the comments beside each row.
--   current range   11 to 20 June 2026 (IST), 10 days
--   previous range  1 to 10 June 2026 (IST)
begin;
select plan(46);

create function pg_temp.val(p_sub uuid, p_stmt text, p_aal text default 'aal2') returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal)::text, true);
  begin
    set local role authenticated;
    execute p_stmt into v;
    reset role;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;

create function pg_temp.uid(p_kind text, p_n int) returns uuid language sql immutable as $fn$
  select (p_kind || '0000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid
$fn$;
-- A time on the wall clock of India.
create function pg_temp.ist(p_at text) returns timestamptz language sql immutable as $fn$ select (p_at || '+05:30')::timestamptz $fn$;

insert into app.tenants (id, name) values (pg_temp.uid('1', 1), 'College One');
insert into app.settings (singleton, tenant_id) values (true, pg_temp.uid('1', 1));
insert into app.teams (id, tenant_id, name) values (pg_temp.uid('2', 1), pg_temp.uid('1', 1), 'Team A');

-- Staff 1 ADM, 2 DIR, 3 LDR, 4 DPO, 5 MKM, 6 MKE, 7 ACC (these see the college), 8 TL, 9 CNS, 10 SCR, 11 MOF, 12 TC; 13 is no staff.
insert into auth.users (id, email) select pg_temp.uid('4', n), 'u' || n || '@comms.invalid' from generate_series(1, 13) n;
insert into app.staff_users (id, tenant_id, name) select pg_temp.uid('4', n), pg_temp.uid('1', 1), 'Staff ' || n from generate_series(1, 12) n;
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select pg_temp.uid('1', 1), pg_temp.uid('4', v.n), (select id from app.roles where code = v.role), case when v.role in ('TL', 'CNS', 'TC') then pg_temp.uid('2', 1) end
from (values (1, 'ADM'), (2, 'DIR'), (3, 'LDR'), (4, 'DPO'), (5, 'MKM'), (6, 'MKE'), (7, 'ACC'), (8, 'TL'), (9, 'CNS'), (10, 'SCR'), (11, 'MOF'), (12, 'TC')) v(n, role);

-- Profiles 1 to 8 and 20 to 22 live; 9 restricted, 10 frozen, 11 deleted; 12 merged into 1, 13 merged into the restricted 9.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, phone_bidx, dob_declared)
select pg_temp.uid('7', n), pg_temp.uid('1', 1), 'NA-27-CM' || lpad(n::text, 4, '0'), 'Zzyname' || n, '98xxxxxx' || lpad(n::text, 2, '0'), 'p' || n, '2000-01-01'
from generate_series(1, 22) n where n not between 14 and 19;
update app.leads set restricted_at = now(), erasure_state = 'restricted' where id = pg_temp.uid('7', 9);
update app.leads set frozen_at = now() where id = pg_temp.uid('7', 10);
update app.leads set deleted_at = now() where id = pg_temp.uid('7', 11);
update app.leads set duplicate_of = pg_temp.uid('7', 1), merged_at = now() where id = pg_temp.uid('7', 12);
update app.leads set duplicate_of = pg_temp.uid('7', 9), merged_at = now() where id = pg_temp.uid('7', 13);

insert into app.templates (id, tenant_id, code, name, channel, language, category, body, variable_count, consent_purpose, wa_template_name, wa_approval_status, dlt_template_id, dlt_header, dlt_category, subject) values
  (pg_temp.uid('b', 1), pg_temp.uid('1', 1), 'c_wa', 'Wa', 'whatsapp', 'en', 'utility', 'An update.', 0, 'counselling_contact', 'c_wa', 'approved', null, null, null, null),
  (pg_temp.uid('b', 2), pg_temp.uid('1', 1), 'c_sms', 'Sms', 'sms', 'en', 'utility', 'An update.', 0, 'counselling_contact', null, null, '1107160000000000001', 'COLLEG', 'service_implicit', null),
  (pg_temp.uid('b', 3), pg_temp.uid('1', 1), 'c_mail', 'Mail', 'email', 'en', 'utility', 'An update.', 0, 'counselling_contact', null, null, null, null, null, 'News');

-- Conversations: number n is the number of profile n. Numbers 15 and 16 are nobody's, so their threads are on hold and staff cannot answer them.
create function pg_temp.conv(p_n int, p_channel text) returns uuid language sql as $fn$
  insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, first_inbound_at, last_inbound_at, hold_until)
  values (pg_temp.uid(case when p_channel = 'sms' then 'd' else 'c' end, p_n), pg_temp.uid('1', 1), p_channel, 'p' || p_n, '98xxxxxx99', decode('00', 'hex'), now(), now(), case when p_n in (15, 16) then now() + interval '7 days' end)
  returning id
$fn$;

-- One send. p_end: 'delivered', 'read', 'sent' (accepted, no report yet), 'bounced:<code>' (accepted, then a failed report),
-- 'failed:<code>' (never accepted), 'cancelled:<code>', 'queued' (a retry waiting). p_lead 0: no profile, into conversation p_conv.
create function pg_temp.send(p_lead int, p_channel text, p_end text, p_at timestamptz, p_conv uuid default null) returns void
language plpgsql as $fn$
declare
  v_status text := case when split_part(p_end, ':', 1) in ('failed', 'cancelled', 'queued') then split_part(p_end, ':', 1) else 'sent' end;
  v_code text := nullif(split_part(p_end, ':', 2), '');
  v_lead uuid := case when p_lead > 0 then pg_temp.uid('7', p_lead) end;
  v_line uuid;
begin
  if v_status = 'sent' then
    insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, delivery_status, failure_code, actor_kind, occurred_at)
    values (pg_temp.uid('1', 1), v_lead, p_conv, p_channel, 'outbound', case when p_end like 'bounced:%' then 'failed' else p_end end,
            case when p_end like 'bounced:%' then v_code end, 'system', p_at)
    returning id into v_line;
    v_code := null;
  end if;
  insert into app.message_sends (tenant_id, lead_id, conversation_id, channel, template_id, purpose, dest_bidx, status, cancel_code, attempts, claimed_at, sent_at, interaction_id)
  values (pg_temp.uid('1', 1), v_lead, p_conv, p_channel, pg_temp.uid('b', case p_channel when 'whatsapp' then 1 when 'sms' then 2 else 3 end), 'counselling_contact',
          'p' || coalesce(nullif(p_lead, 0), 15), v_status, v_code, case v_status when 'cancelled' then 0 when 'failed' then 3 else 1 end,
          case when v_status in ('sent', 'failed') then p_at end, case when v_status = 'sent' then p_at end, v_line);
end
$fn$;

-- A line in a thread: 'in' from the person, 'staff' an answer, 'auto' the automatic reply, 'lost' a staff message that failed.
create function pg_temp.line(p_conv uuid, p_what text, p_at timestamptz, p_lead int default null, p_channel text default 'whatsapp') returns void
language sql as $fn$
  insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, delivery_status, actor_kind, occurred_at)
  values (pg_temp.uid('1', 1), case when p_lead is not null then pg_temp.uid('7', p_lead) end, p_conv, p_channel,
          case when p_what = 'in' then 'inbound' else 'outbound' end,
          case p_what when 'in' then null when 'lost' then 'failed' else 'sent' end,
          case when p_what in ('in', 'auto') then 'system' else 'staff' end, p_at)
$fn$;

select pg_temp.conv(n, 'whatsapp') from unnest(array[1, 2, 3, 4, 5, 7, 8, 9, 10, 15, 16, 20, 21, 22]) n;
select pg_temp.conv(1, 'sms');

-- ---- WhatsApp, current: sent 9, delivered 5, read 1, failed 3 -----------------------------------------------------------------
select pg_temp.send(1, 'whatsapp', 'delivered', pg_temp.ist('2026-06-11 00:00:00'));          -- W1: the first instant of the range
select pg_temp.send(2, 'whatsapp', 'read', pg_temp.ist('2026-06-12 12:00:00'));               -- W2: delivered and read
select pg_temp.send(2, 'whatsapp', 'delivered', pg_temp.ist('2026-06-12 12:30:00'));          -- W16: a resend counts again
select pg_temp.send(3, 'whatsapp', 'sent', pg_temp.ist('2026-06-13 12:00:00'));               -- W3: no report yet
select pg_temp.send(4, 'whatsapp', 'bounced:meta_131026', pg_temp.ist('2026-06-14 12:00:00')); -- W4: failed by a report
select pg_temp.send(5, 'whatsapp', 'failed:meta_131026', pg_temp.ist('2026-06-15 12:00:00'));  -- W5: three attempts, one message
select pg_temp.send(6, 'whatsapp', 'failed:lease_expired', pg_temp.ist('2026-06-16 12:00:00')); -- W6: may have gone
select pg_temp.send(12, 'whatsapp', 'delivered', pg_temp.ist('2026-06-20 23:59:59'));         -- W10: merged into 1, the last instant
select pg_temp.send(0, 'whatsapp', 'delivered', pg_temp.ist('2026-06-17 12:00:00'), pg_temp.uid('c', 15)); -- W15: a number with no profile
-- Not sent: stopped by our own guards before any provider, or not tried yet.
select pg_temp.send(7, 'whatsapp', 'failed:no_provider', pg_temp.ist('2026-06-15 13:00:00'));
select pg_temp.send(7, 'whatsapp', 'cancelled:withdrawn', pg_temp.ist('2026-06-15 14:00:00'));
select pg_temp.send(8, 'whatsapp', 'queued', pg_temp.ist('2026-06-15 15:00:00'));
-- Left out: restricted, frozen, deleted, and a profile merged into a restricted one.
select pg_temp.send(9, 'whatsapp', 'read', pg_temp.ist('2026-06-15 12:00:00'));
select pg_temp.send(10, 'whatsapp', 'failed:meta_131026', pg_temp.ist('2026-06-15 12:00:00'));
select pg_temp.send(11, 'whatsapp', 'delivered', pg_temp.ist('2026-06-15 12:00:00'));
select pg_temp.send(13, 'whatsapp', 'delivered', pg_temp.ist('2026-06-15 12:00:00'));
-- ---- WhatsApp, previous: sent 2, delivered 2, read 1. Outside both: one second before it, and the first instant after the range.
select pg_temp.send(1, 'whatsapp', 'delivered', pg_temp.ist('2026-06-10 23:59:59'));          -- P1
select pg_temp.send(2, 'whatsapp', 'read', pg_temp.ist('2026-06-01 00:00:00'));               -- P2
select pg_temp.send(3, 'whatsapp', 'delivered', pg_temp.ist('2026-05-31 23:59:59'));
select pg_temp.send(3, 'whatsapp', 'delivered', pg_temp.ist('2026-06-21 00:00:00'));
-- ---- SMS, current: sent 7, delivered 1, failed 6, refused by DLT 2 ------------------------------------------------------------
select pg_temp.send(1, 'sms', 'delivered', pg_temp.ist('2026-06-12 10:00:00'));
select pg_temp.send(2, 'sms', 'failed:dlt_rejected', pg_temp.ist('2026-06-12 10:00:00'));
select pg_temp.send(3, 'sms', 'bounced:dlt_rejected', pg_temp.ist('2026-06-12 10:00:00'));
select pg_temp.send(4, 'sms', 'failed:b_code', pg_temp.ist('2026-06-12 10:00:00'));
select pg_temp.send(5, 'sms', 'failed:c_code', pg_temp.ist('2026-06-12 10:00:00'));
select pg_temp.send(6, 'sms', 'failed:c_code', pg_temp.ist('2026-06-12 10:00:00'));
select pg_temp.send(7, 'sms', 'failed:d_code', pg_temp.ist('2026-06-12 10:00:00'));
select pg_temp.send(8, 'sms', 'failed:dnd', pg_temp.ist('2026-06-12 10:00:00'));              -- our own guard: not sent
-- ---- email, current: sent 3, delivered 1, failed 1 -----------------------------------------------------------------------------
select pg_temp.send(1, 'email', 'delivered', pg_temp.ist('2026-06-12 10:00:00'));
select pg_temp.send(2, 'email', 'failed:bounce', pg_temp.ist('2026-06-12 10:00:00'));
select pg_temp.send(3, 'email', 'sent', pg_temp.ist('2026-06-12 10:00:00'));

-- ---- replies and reply times ------------------------------------------------------------------------------------------------
-- Thread 1: exactly 72 hours after W1 (one second too late for P1). A staff answer 30 minutes later.
select pg_temp.line(pg_temp.uid('c', 1), 'in', pg_temp.ist('2026-06-14 00:00:00'), 1);
select pg_temp.line(pg_temp.uid('c', 1), 'staff', pg_temp.ist('2026-06-14 00:30:00'), 1);
-- Thread 2: a reply to P2 (previous, answered in 10), then two messages in one wait answering both W2 and W16 (answered in 20).
select pg_temp.line(pg_temp.uid('c', 2), 'in', pg_temp.ist('2026-06-02 12:00:00'), 2);
select pg_temp.line(pg_temp.uid('c', 2), 'staff', pg_temp.ist('2026-06-02 12:10:00'), 2);
select pg_temp.line(pg_temp.uid('c', 2), 'in', pg_temp.ist('2026-06-13 12:00:00'), 2);
select pg_temp.line(pg_temp.uid('c', 2), 'in', pg_temp.ist('2026-06-13 12:05:00'), 2);
select pg_temp.line(pg_temp.uid('c', 2), 'staff', pg_temp.ist('2026-06-13 12:20:00'), 2);
-- Thread 3: one second after the 72 hours of W3, and only the automatic reply: waiting.
select pg_temp.line(pg_temp.uid('c', 3), 'in', pg_temp.ist('2026-06-16 12:00:01'), 3);
select pg_temp.line(pg_temp.uid('c', 3), 'auto', pg_temp.ist('2026-06-16 12:00:02'), 3);
-- Thread 4: wrote before W4 (not a reply to it); the answer failed, so still waiting.
select pg_temp.line(pg_temp.uid('c', 4), 'in', pg_temp.ist('2026-06-14 11:00:00'), 4);
select pg_temp.line(pg_temp.uid('c', 4), 'lost', pg_temp.ist('2026-06-14 11:10:00'), 4);
-- Thread 15: a number with no profile answers W15 (a reply). Staff cannot answer it, so it is no wait.
select pg_temp.line(pg_temp.uid('c', 15), 'in', pg_temp.ist('2026-06-17 13:00:00'));
-- Thread 8: answered in 40.
select pg_temp.line(pg_temp.uid('c', 8), 'in', pg_temp.ist('2026-06-17 13:00:00'), 8);
select pg_temp.line(pg_temp.uid('c', 8), 'staff', pg_temp.ist('2026-06-17 13:40:00'), 8);
-- Thread 9, the restricted profile: counts nowhere.
select pg_temp.line(pg_temp.uid('c', 9), 'in', pg_temp.ist('2026-06-15 13:00:00'), 9);
-- Thread 20: a wait that began late on the 10th (previous) and was answered on the 11th: 120 minutes, previous.
select pg_temp.line(pg_temp.uid('c', 20), 'in', pg_temp.ist('2026-06-10 23:00:00'));
select pg_temp.line(pg_temp.uid('c', 20), 'staff', pg_temp.ist('2026-06-11 01:00:00'));
-- Thread 21: waiting since 31 May, wrote again in June: one wait, which began before both ranges.
select pg_temp.line(pg_temp.uid('c', 21), 'in', pg_temp.ist('2026-05-31 10:00:00'));
select pg_temp.line(pg_temp.uid('c', 21), 'in', pg_temp.ist('2026-06-15 10:00:00'));
-- Thread 22: waiting since the 5th (previous).
select pg_temp.line(pg_temp.uid('c', 22), 'in', pg_temp.ist('2026-06-05 10:00:00'));
-- The SMS thread of number 1 answers the SMS within an hour. SMS has no reply time.
select pg_temp.line(pg_temp.uid('d', 1), 'in', pg_temp.ist('2026-06-12 11:00:00'), 1, 'sms');

-- ---- one case a day in August, outside both ranges ------------------------------------------------------------------------------
-- 1 August: 7 writes; a template sent from the lead's page five minutes later names the profile and no thread.
select pg_temp.line(pg_temp.uid('c', 7), 'in', pg_temp.ist('2026-08-01 10:00:00'), 7);
select pg_temp.line(null, 'staff', pg_temp.ist('2026-08-01 10:05:00'), 7);
-- 2 August: 8 writes; a call logged on the profile 50 minutes later, and a message in the thread the next day.
select pg_temp.line(pg_temp.uid('c', 8), 'in', pg_temp.ist('2026-08-02 10:00:00'), 8);
insert into app.interactions (tenant_id, lead_id, kind, direction, actor_kind, occurred_at) values (pg_temp.uid('1', 1), pg_temp.uid('7', 8), 'call', 'outbound', 'staff', pg_temp.ist('2026-08-02 10:50:00'));
select pg_temp.line(pg_temp.uid('c', 8), 'staff', pg_temp.ist('2026-08-03 10:00:00'), 8);
-- 4 August: number 16, nobody's, writes and gets the one automatic reply.
select pg_temp.line(pg_temp.uid('c', 16), 'in', pg_temp.ist('2026-08-04 10:00:00'));
select pg_temp.line(pg_temp.uid('c', 16), 'auto', pg_temp.ist('2026-08-04 10:00:01'));
-- 5 August: the thread of the frozen 10, on a line that names nobody.
select pg_temp.line(pg_temp.uid('c', 10), 'in', pg_temp.ist('2026-08-05 10:00:00'));
-- 6 August: the provider refuses a message to 5, who writes of their own accord two hours later.
select pg_temp.send(5, 'whatsapp', 'failed:meta_131026', pg_temp.ist('2026-08-06 10:00:00'));
select pg_temp.line(pg_temp.uid('c', 5), 'in', pg_temp.ist('2026-08-06 12:00:00'), 5);

-- ---- consents withdrawn ---------------------------------------------------------------------------------------------------------
insert into app.consent_notices (id, tenant_id, version, language, body) values
  (pg_temp.uid('a', 1), pg_temp.uid('1', 1), 1, 'en', '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true},{"purpose":"marketing_whatsapp","label":"w","detail":"d","required":false},{"purpose":"marketing_sms","label":"s","detail":"d","required":false},{"purpose":"marketing_email","label":"e","detail":"d","required":false}]}');
create function pg_temp.out(p_lead int, p_purpose text, p_way text, p_at timestamptz) returns void language sql as $fn$
  insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel)
  values (pg_temp.uid('1', 1), pg_temp.uid('7', p_lead), p_purpose, p_at, pg_temp.uid('a', 1), p_way)
$fn$;
-- WhatsApp, current: 4 people (1 once although 12 is merged into it; 2; 3; 4). Previous: 1 (6).
select pg_temp.out(1, 'marketing_whatsapp', 'stop', pg_temp.ist('2026-06-11 00:00:00'));
select pg_temp.out(12, 'marketing_whatsapp', 'link', pg_temp.ist('2026-06-18 10:00:00'));
select pg_temp.out(2, 'marketing_whatsapp', 'link', pg_temp.ist('2026-06-18 10:00:00'));
select pg_temp.out(3, 'marketing_whatsapp', 'portal', pg_temp.ist('2026-06-18 10:00:00'));
select pg_temp.out(4, 'marketing_whatsapp', 'staff', pg_temp.ist('2026-06-20 23:59:59'));
select pg_temp.out(5, 'marketing_whatsapp', 'erasure', pg_temp.ist('2026-06-18 10:00:00'));  -- an erasure wrote it
select pg_temp.out(9, 'marketing_whatsapp', 'stop', pg_temp.ist('2026-06-18 10:00:00'));     -- restricted
select pg_temp.out(13, 'marketing_whatsapp', 'stop', pg_temp.ist('2026-06-18 10:00:00'));    -- merged into the restricted
select pg_temp.out(6, 'marketing_whatsapp', 'stop', pg_temp.ist('2026-06-10 23:59:59'));     -- previous
select pg_temp.out(7, 'marketing_whatsapp', 'stop', pg_temp.ist('2026-06-21 00:00:00'));     -- after
select pg_temp.out(1, 'marketing_sms', 'stop', pg_temp.ist('2026-06-11 00:00:00'));
select pg_temp.out(2, 'marketing_email', 'link', pg_temp.ist('2026-06-18 10:00:00'));
select pg_temp.out(8, 'counselling_contact', 'portal', pg_temp.ist('2026-06-18 10:00:00'));  -- not marketing

create temp table a as select pg_temp.val(pg_temp.uid('4', 1), $$select api.communications('2026-06-11', '2026-06-20')::text$$)::jsonb as j;
create function pg_temp.ch(p_channel text, p_part text) returns jsonb language sql as $fn$
  select c -> p_part from a, jsonb_array_elements(a.j -> 'channels') c where c ->> 'channel' = p_channel
$fn$;

select is((select j ->> 'granted' from a), 'true', 'the figures are given');
select is((select j -> 'range' from a), '{"from":"2026-06-11","to":"2026-06-20","days":10}'::jsonb, 'for the days asked');
select ok((select (j ->> 'now') is not null from a), 'with the time they were counted');
select is((select jsonb_agg(c ->> 'channel') from a, jsonb_array_elements(a.j -> 'channels') c), '["whatsapp","sms","email"]'::jsonb, 'the three channels, in this order');

select is(pg_temp.ch('whatsapp', 'current'), '{"sent":9,"delivered":5,"read":1,"failed":3,"replied":3,"opt_outs":4,"template_refused":null}'::jsonb, 'WhatsApp, this range');
select is(pg_temp.ch('whatsapp', 'previous'), '{"sent":2,"delivered":2,"read":1,"failed":0,"replied":1,"opt_outs":1,"template_refused":null}'::jsonb, 'WhatsApp, the range before');
select is(pg_temp.ch('whatsapp', 'top_failures'), '[{"code":"meta_131026","n":2},{"code":"lease_expired","n":1}]'::jsonb, 'why WhatsApp failed, most first');
select is(pg_temp.ch('sms', 'current'), '{"sent":7,"delivered":1,"read":null,"failed":6,"replied":1,"opt_outs":1,"template_refused":2}'::jsonb, 'SMS, this range: no provider reports a read, so it is not a zero');
select is(pg_temp.ch('sms', 'previous'), '{"sent":0,"delivered":0,"read":null,"failed":0,"replied":0,"opt_outs":0,"template_refused":0}'::jsonb, 'SMS, the range before: nothing');
select is(pg_temp.ch('sms', 'top_failures'), '[{"code":"c_code","n":2},{"code":"dlt_rejected","n":2},{"code":"b_code","n":1}]'::jsonb, 'at most three reasons, by count then code');
select is(pg_temp.ch('email', 'current'), '{"sent":3,"delivered":1,"read":null,"failed":1,"replied":null,"opt_outs":1,"template_refused":null}'::jsonb, 'email: opens and replies are not measured');
select is(pg_temp.ch('email', 'previous'), '{"sent":0,"delivered":0,"read":null,"failed":0,"replied":null,"opt_outs":0,"template_refused":null}'::jsonb, 'email, the range before');
select is(pg_temp.ch('email', 'top_failures'), '[{"code":"bounce","n":1}]'::jsonb, 'why email failed');
select is((select j -> 'reply_time' -> 'current' from a), '{"answered":3,"waiting":2,"median_minutes":30}'::jsonb, 'reply time: 20, 30 and 40 minutes, two still waiting');
select is((select j -> 'reply_time' -> 'previous' from a), '{"answered":2,"waiting":1,"median_minutes":65}'::jsonb, 'reply time before: 10 and 120 minutes, one waiting');

create function pg_temp.day(p_day date) returns jsonb language sql as $fn$
  select pg_temp.val(pg_temp.uid('4', 1), format('select api.communications(%L, %L)::text', p_day, p_day))::jsonb
$fn$;
select is(pg_temp.day('2026-08-01') -> 'reply_time' -> 'current', '{"answered":1,"waiting":0,"median_minutes":5}'::jsonb, 'a message sent from the lead''s page answers the thread');
select is(pg_temp.day('2026-08-02') -> 'reply_time' -> 'current', '{"answered":1,"waiting":0,"median_minutes":50}'::jsonb, 'and so does a logged call, as the inbox counts it');
select is(pg_temp.day('2026-08-04') -> 'reply_time' -> 'current', '{"answered":0,"waiting":0,"median_minutes":null}'::jsonb, 'a number with no profile, which staff cannot answer, is not waiting');
select is(pg_temp.day('2026-08-05') -> 'reply_time' -> 'current', '{"answered":0,"waiting":0,"median_minutes":null}'::jsonb, 'nor is a frozen profile''s thread');
select is((pg_temp.day('2026-08-06') -> 'channels' -> 0 -> 'current') - '{delivered,read,opt_outs,template_refused}'::text[], '{"sent":1,"failed":1,"replied":0}'::jsonb, 'a person whose message failed did not reply to it');

select ok((select (j - 'now')::text !~ '([0-9a-f]{8}-[0-9a-f]{4}|Zzyname|NA-27|xxxx|"p[0-9]+"|An update)' from a), 'no id, name, reference, number or text comes out');
select is((select string_agg(distinct k, ',' order by k) from a, jsonb_path_query(a.j, 'strict $.** ? (@.type() == "object")') o, jsonb_object_keys(o) k),
  'answered,channel,channels,code,current,days,delivered,failed,from,granted,median_minutes,n,now,opt_outs,previous,range,read,replied,reply_time,sent,template_refused,to,top_failures,waiting',
  'and no other field');

-- A range with nothing in it: zero where it is measured, null where it is not, and no median.
select is(pg_temp.val(pg_temp.uid('4', 1), $$select (api.communications('2025-01-01', '2025-01-02') -> 'reply_time' -> 'current')::text$$),
  '{"waiting": 0, "answered": 0, "median_minutes": null}', 'nothing asked, no median');
select is(pg_temp.val(pg_temp.uid('4', 1), $$select (api.communications('2025-01-01', '2025-01-02') -> 'channels' -> 0 -> 'top_failures')::text$$), '[]', 'and no reasons');
select is(pg_temp.val(pg_temp.uid('4', 1), $$select (api.communications() -> 'range' ->> 'days')$$), '30', 'with no range, the last 30 days');

-- ---- refused ranges -------------------------------------------------------------------------------------------------------------
select is(pg_temp.val(pg_temp.uid('4', 1), $$select api.communications('2026-06-20', '2026-06-11') ->> 'code'$$), 'bad_range', 'a range that ends before it begins');
select is(pg_temp.val(pg_temp.uid('4', 1), $$select api.communications('2025-01-01', '2026-01-02') ->> 'code'$$), 'bad_range', 'a range longer than a year, as on the Overview');
select is(pg_temp.val(pg_temp.uid('4', 1), $$select api.communications('2025-01-01', '2026-01-01') ->> 'granted'$$), 'true', 'a year is allowed');

-- ---- who may --------------------------------------------------------------------------------------------------------------------
select is(pg_temp.val(pg_temp.uid('4', n), $$select api.communications('2026-06-11', '2026-06-20') ->> 'granted'$$), 'true', 'open to ' || r)
from (values (1, 'ADM'), (2, 'DIR'), (3, 'LDR'), (4, 'DPO'), (5, 'MKM'), (6, 'MKE'), (7, 'ACC')) v(n, r);
select is(pg_temp.val(pg_temp.uid('4', n), $$select api.communications('2026-06-11', '2026-06-20')::text$$)::jsonb, '{"code":"not_permitted","granted":false}'::jsonb, 'refused to ' || r)
from (values (8, 'TL'), (9, 'CNS'), (10, 'SCR'), (11, 'MOF'), (12, 'TC'), (13, 'an applicant')) v(n, r);
select is(pg_temp.val(pg_temp.uid('4', 1), $$select api.communications()::text$$, 'aal1')::jsonb, '{"code":"mfa_required","granted":false}'::jsonb, 'refused without a second factor');
select ok((select count(*) >= 7 from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'communications'), 'each refusal is in the audit log');
select is(has_function_privilege('anon', 'api.communications(date, date)', 'execute'), false, 'anon cannot call it');

-- ---- a restriction takes effect at once --------------------------------------------------------------------------------------
update app.leads set restricted_at = now(), erasure_state = 'restricted' where id = pg_temp.uid('7', 2);
update a set j = pg_temp.val(pg_temp.uid('4', 5), $$select api.communications('2026-06-11', '2026-06-20')::text$$)::jsonb;
select is(pg_temp.ch('whatsapp', 'current'), '{"sent":7,"delivered":3,"read":0,"failed":3,"replied":2,"opt_outs":3,"template_refused":null}'::jsonb, 'a profile restricted now drops out of the messages, the replies and the opt-outs');
select is((select j -> 'reply_time' -> 'current' from a), '{"answered":2,"waiting":2,"median_minutes":35}'::jsonb, 'and out of the reply time');

select * from finish();
rollback;
