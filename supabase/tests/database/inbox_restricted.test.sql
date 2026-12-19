-- R1-M11 meets R1-M12: the Inbox and a restricted profile (a profile held under 18, or restricted by an approved erasure). Every api
-- function of the Inbox, as the narrowest role that can use it, answers for a thread whose profiles are all restricted as it would for
-- a thread that is not there, while the same call on a thread that is live works (so none of this passes because the call was wrong).
--   A. the fixture: threads on a number one profile holds (91 erased by an approval, 95 restricted, 96 frozen), the siblings' threads
--      (92 where one sibling is erased by an approval, 97 where one is restricted), and a control (94).
--   B. before: each function works on 91, 95 and 96. After: each answers as for a thread that is not there, for the counsellor and for the director.
--   C. the siblings' threads stay for the sibling who is still live: the words filed on the restricted profile are not shown, a pick never lands
--      on it and never takes its lines, a reply goes on the live one.
--   D. a reply that waits is cancelled when its profile is restricted after it was queued (free text too), and a template reply
--      follows the same consent rule as every send: a consent the handover at 18 retired is no consent.
begin;
select plan(49);

create function pg_temp.val(p_sub uuid, p_aal text, p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text; v_role text := case when p_sub is null then 'anon' else 'authenticated' end;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', v_role, 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    execute format('set local role %I', v_role);
    execute p_stmt into v;
    reset role;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;
create function pg_temp.svc(p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  begin
    set local role service_role;
    execute p_stmt into v;
    reset role;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;
create function pg_temp.c(p_n int) returns text language sql as $fn$ select 'cccccccc-cccc-4ccc-8ccc-0000000000' || lpad(p_n::text, 2, '0') $fn$;
create function pg_temp.l(p_n int) returns text language sql as $fn$ select '77777777-7777-4777-8777-0000000000' || lpad(p_n::text, 2, '0') $fn$;

-- 01 director, 03 DPO, 05 counsellor of team A, who owns every profile.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@ir.invalid'), ('44444444-4444-4444-8444-000000000003', 'dpo@ir.invalid'), ('44444444-4444-4444-8444-000000000005', 'cns@ir.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null), ('44444444-4444-4444-8444-000000000003', 'DPO', null),
  ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001')
) as v(sid, role, team);
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open'),
  ('11111111-1111-4111-8111-000000000001', 'lost', 'Lost', 'Lost', 40, 'closed');

-- 1 Asha holds a number alone (erased by an approval). 2 Bram and 3 Chitra are siblings on one number (Bram erased by an approval). 4 Dev is the
-- control. 5 Esha is restricted and 6 Fara is frozen under 18 (each alone on a number). 7 Gauri and 8 Hemant are siblings on one number (Gauri restricted).
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, owner_id, team_id, stage, dob_declared, created_at, updated_at, last_activity_at)
select pg_temp.l(v.n)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-IR000' || v.n, v.name, v.bidx, '97xxxxxx0' || v.n, '44444444-4444-4444-8444-000000000005',
       '22222222-2222-4222-8222-000000000001', 'new', (current_date - interval '25 years')::date, now() - interval '30 days', now() - interval '30 days', now() - interval '30 days'
from (values (1, 'Asha', 'bx1'), (2, 'Bram', 'bx2'), (3, 'Chitra', 'bx2'), (4, 'Dev', 'bx4'), (5, 'Esha', 'bx5'), (6, 'Fara', 'bx6'), (7, 'Gauri', 'bx7'), (8, 'Hemant', 'bx7')) as v(n, name, bidx);
insert into app.lead_contact (lead_id, tenant_id, phone_enc)
select id, '11111111-1111-4111-8111-000000000001', decode('aa0' || right(enquiry_ref, 1), 'hex') from app.leads;
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true}]}');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
select '11111111-1111-4111-8111-000000000001', l.id, 'counselling_contact', now() - interval '30 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry' from app.leads l;
insert into app.templates (id, tenant_id, code, name, channel, language, category, body, variable_count, consent_purpose, wa_template_name, wa_approval_status, active) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', '11111111-1111-4111-8111-000000000001', 'wa_update', 'Update', 'whatsapp', 'en', 'utility', 'Hi {{1}}, an update.', 1, 'counselling_contact', 'wa_update', 'approved', true);
insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, selected_lead_id, first_inbound_at, last_inbound_at, unread_count)
select pg_temp.c(v.n)::uuid, '11111111-1111-4111-8111-000000000001', 'whatsapp', v.bidx, '98xxxxxx' || lpad(v.n::text, 2, '0'), decode('c0' || lpad(v.n::text, 2, '0'), 'hex'), case when v.sel is null then null else pg_temp.l(v.sel)::uuid end, now(), now(), v.unread
from (values (91, 'bx1', null::int, 2), (92, 'bx2', 2, 1), (94, 'bx4', null, 1), (95, 'bx5', null, 2), (96, 'bx6', null, 1), (97, 'bx7', 7, 1)) as v(n, bidx, sel, unread);
-- One message that belongs to no profile in each thread, and, in the siblings' threads, a later one filed on the sibling who is restricted below.
insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, body_enc, actor_kind, occurred_at)
select '11111111-1111-4111-8111-000000000001', null, pg_temp.c(n)::uuid, 'whatsapp', 'inbound', decode('0b' || lpad(n::text, 2, '0'), 'hex'), 'system', now() - interval '1 minute' from unnest(array[91, 92, 94, 95, 96, 97]) n;
insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, body_enc, actor_kind, occurred_at, picked_at) values
  ('11111111-1111-4111-8111-000000000001', pg_temp.l(2)::uuid, pg_temp.c(92)::uuid, 'whatsapp', 'inbound', decode('0c92', 'hex'), 'system', now(), now()),
  ('11111111-1111-4111-8111-000000000001', pg_temp.l(7)::uuid, pg_temp.c(97)::uuid, 'whatsapp', 'inbound', decode('0c97', 'hex'), 'system', now(), now());
insert into app.privacy_requests (id, tenant_id, kind, lead_id, enquiry_ref, requester_id, raised_by, verification_method, due_at, created_by) values
  ('88888888-8888-4888-8888-000000000001', '11111111-1111-4111-8111-000000000001', 'erasure', pg_temp.l(1)::uuid, 'NA-27-IR0001', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000003'),
  ('88888888-8888-4888-8888-000000000002', '11111111-1111-4111-8111-000000000001', 'erasure', pg_temp.l(2)::uuid, 'NA-27-IR0002', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000003');

-- ---- B. each function, before and after, on the three threads whose profile is restricted below ----------------------------------------------
create temp table probes (n serial primary key, label text, thread int, stmt text, before_seen text, after_seen text);
insert into probes (label, thread, stmt)
select p.label, t.thread, replace(replace(p.stmt, '$C', pg_temp.c(t.thread)), '$L', pg_temp.l(t.lead))
from (values
  ('list', $$select count(*)::text from api.list_conversations('all', 200) t where t.id = '$C'$$),
  ('thread', $$select (api.conversation_thread('$C') is not null)::text$$),
  ('assignees', $$select (count(*) > 0)::text from api.conversation_assignees('$C')$$),
  ('assign', $$select coalesce((api.assign_conversation('$C', '44444444-4444-4444-8444-000000000005'))->>'code', 'ok')$$),
  ('pick', $$select coalesce((api.pick_conversation_profile('$C', '$L', false))->>'code', 'ok')$$),
  ('reply', $$select coalesce((api.queue_reply('$C', decode('beef', 'hex')))->>'code', 'ok')$$),
  ('template', $$select coalesce((api.queue_reply_template('$C', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('0a0b', 'hex'), 1))->>'code', 'ok')$$),
  ('read', $$select coalesce((api.mark_conversation_read('$C'))->>'code', 'ok')$$)
) as p(label, stmt)
cross join (values (91, 1), (95, 5), (96, 6)) as t(thread, lead)
order by array_position(array['list', 'thread', 'assignees', 'assign', 'pick', 'reply', 'template', 'read'], p.label), t.thread;

do
$do$
declare p record;
begin
  for p in select * from probes order by n loop
    update probes set before_seen = pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', p.stmt) where n = p.n;
  end loop;
end
$do$;

select is((select string_agg(before_seen, ',' order by thread) from probes where label = 'list'), '1,1,1', 'before: all three threads are in the counsellor''s list');
select is((select string_agg(before_seen, ',' order by thread) from probes where label = 'thread'), 'true,true,true', 'before: each opens');
select is((select string_agg(before_seen, ',' order by thread) from probes where label = 'assignees'), 'true,true,true', 'before: each offers people to give it to');
select is((select string_agg(before_seen, ',' order by thread) from probes where label = 'assign'), 'ok,ok,ok', 'before: it can be given to someone');
select is((select string_agg(before_seen, ',' order by label, thread) from probes where label in ('pick', 'reply', 'template', 'read')), 'ok,ok,ok,ok,ok,ok,ok,ok,ok,ok,ok,ok', 'before: a profile can be picked, a reply and a template queued, and the thread marked read');

-- What the probes changed goes back, so the counts below are the fixture's.
update app.conversations set unread_count = case id when pg_temp.c(91)::uuid then 2 when pg_temp.c(95)::uuid then 2 else 1 end, assigned_to = null, selected_lead_id = null
 where id in (pg_temp.c(91)::uuid, pg_temp.c(95)::uuid, pg_temp.c(96)::uuid);
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', 'select api.inbox_unread_count()::text'), '6', 'before: six threads have something unread');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.inbox_summary())->>'unread'$$), '6', 'before: and the summary says the same');

-- ---- restrict ----------------------------------------------------------------------------------------------------------------------------------
-- Esha and Gauri by a bare update of the state (as erasure_restricted.test.sql does), Fara as the freeze of a profile under 18 sets it; Asha and
-- Bram by the real approval, which also takes Asha's thread apart and keeps the siblings'.
update app.leads set erasure_state = 'restricted', restricted_at = now() where id in (pg_temp.l(5)::uuid, pg_temp.l(7)::uuid);
update app.leads set erasure_state = 'restricted', frozen_at = now() where id = pg_temp.l(6)::uuid;
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000001'))->>'submitted'$$), 'true', 'the DPO takes Asha''s erasure forward');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000001', true))->>'status'$$), 'approved', 'the director approves it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000002'))->>'submitted'$$), 'true', 'the DPO takes Bram''s forward');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000002', true))->>'status'$$), 'approved', 'and the director approves it');

do
$do$
declare p record;
begin
  for p in select * from probes order by n loop
    update probes set after_seen = pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', p.stmt) where n = p.n;
  end loop;
end
$do$;

select is((select string_agg(after_seen, ',' order by thread) from probes where label = 'list'), '0,0,0', 'after: none of the three is in the list');
select is((select string_agg(after_seen, ',' order by thread) from probes where label = 'thread'), 'false,false,false', 'after: none opens');
select is((select string_agg(after_seen, ',' order by thread) from probes where label = 'assignees'), 'false,false,false', 'after: none offers people to give it to');
select is((select string_agg(after_seen, ',' order by thread) from probes where label = 'assign'), 'no_access,no_access,no_access', 'after: none can be given to anyone');
select is((select string_agg(after_seen, ',' order by thread) from probes where label = 'pick'), 'no_access,no_access,no_access', 'after: a pick is refused');
select is((select string_agg(after_seen, ',' order by thread) from probes where label = 'reply'), 'no_access,no_access,no_access', 'after: free text is refused');
select is((select string_agg(after_seen, ',' order by thread) from probes where label = 'template'), 'no_access,no_access,no_access', 'after: a template is refused');
select is((select string_agg(after_seen, ',' order by thread) from probes where label = 'read'), 'no_access,no_access,no_access', 'after: it cannot be marked read');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', format($$select (api.conversation_thread(%L) is not null)::text$$, pg_temp.c(95))), 'false', 'and the director does not see the bare-restricted thread either');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', format($$select (api.conversation_thread(%L) is not null)::text$$, pg_temp.c(96))), 'false', 'nor the frozen one: a thread whose profiles are all restricted is nobody''s, not a stranger''s');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', 'select api.inbox_unread_count()::text'), '3', 'after: three threads have something unread: the siblings'' two and the control');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.inbox_summary())->>'unread'$$), '3', 'after: the summary agrees');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select string_agg(right(id::text, 2), ',' order by id) from api.list_conversations('all', 200)$$), '92,94,97', 'after: the list holds the siblings'' threads and the control');

-- ---- C. the siblings' threads --------------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select (api.conversation_thread(%L))::jsonb #>> '{conversation,effective_lead_id}'$$, pg_temp.c(92))), pg_temp.l(3), 'Bram''s erasure leaves the thread on Chitra, the one live profile on the number');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select count(*) filter (where m ->> 'body_enc' is null)::text || '/' || count(*)::text from jsonb_array_elements((api.conversation_thread(%L))::jsonb -> 'messages') m$$, pg_temp.c(92))), '1/2', 'its words filed on Bram are not shown, the other message is');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select count(*) filter (where m ->> 'body_enc' is null)::text || '/' || count(*)::text from jsonb_array_elements((api.conversation_thread(%L))::jsonb -> 'messages') m$$, pg_temp.c(97))), '1/2', 'the same for Gauri, restricted by a bare update');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select (select l.last_body_enc is null from api.list_conversations('all', 200) l where l.id = %L)::text$$, pg_temp.c(92))), 'true', 'and the list does not show the words of the last line when it is filed on a restricted profile');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select (select l.last_body_enc is not null from api.list_conversations('all', 200) l where l.id = %L)::text$$, pg_temp.c(94))), 'true', 'while the control''s last line is shown');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select coalesce((api.pick_conversation_profile(%L, %L, false))->>'code', 'ok')$$, pg_temp.c(92), pg_temp.l(2))), 'bad_profile', 'a pick never lands on the erased sibling');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select coalesce((api.pick_conversation_profile(%L, %L, false))->>'code', 'ok')$$, pg_temp.c(97), pg_temp.l(7))), 'bad_profile', 'nor on the restricted one');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select coalesce((api.pick_conversation_profile(%L, %L, true))->>'code', 'ok')$$, pg_temp.c(97), pg_temp.l(8))), 'ok', 'a pick of the live sibling works, with the earlier lines');
select is((select string_agg(right(lead_id::text, 1) || case when picked_at is not null then '*' else '' end, ',' order by occurred_at, id) from app.interactions where conversation_id = pg_temp.c(97)::uuid), '8*,7*',
          'it takes the line that belonged to no profile, and leaves the line on the restricted profile where it is');
select is((select selected_lead_id from app.conversations where id = pg_temp.c(97)::uuid), pg_temp.l(8)::uuid, 'the thread now selects the live sibling');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select coalesce((api.queue_reply(%L, decode('beef', 'hex')))->>'code', 'ok')$$, pg_temp.c(97))), 'ok', 'a reply goes');
select is((select right(lead_id::text, 1) from app.message_sends where conversation_id = pg_temp.c(97)::uuid and status = 'queued' and template_id is null), '8', 'on the live sibling');

-- ---- D. what waits, and a consent the handover retired ------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select coalesce((api.queue_reply_template(%L, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('0a0b', 'hex'), 1))->>'code', 'ok')$$, pg_temp.c(97))), 'ok', 'a template reply on the live sibling goes while their consent is in force');
select is(pg_temp.svc($$select (api.svc_cancel_blocked_sends())->>'cancelled'$$), '4', 'the cancel step cancels what the three restricted threads had queued before (a reply and a template each for Esha and Fara), and nothing of the live sibling''s');
select is((select count(*) from app.message_sends where conversation_id in (pg_temp.c(95)::uuid, pg_temp.c(96)::uuid) and status = 'cancelled' and cancel_code is not null), 4::bigint, 'each with a code');
select is((select count(*) from app.message_sends where conversation_id = pg_temp.c(97)::uuid and status = 'queued'), 2::bigint, 'the live sibling''s two replies are still waiting');
-- The handover at 18 retires the consent a parent gave: no consent in force, the same rule every send reads (app.consent_in_force).
insert into app.consent_supersessions (consent_id, tenant_id, lead_id)
select id, tenant_id, lead_id from app.consents where lead_id = pg_temp.l(8)::uuid and purpose = 'counselling_contact';
select is(app.consent_in_force(pg_temp.l(8)::uuid, 'counselling_contact'), false, 'the consent of Hemant is retired');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select coalesce((api.queue_reply_template(%L, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('0a0b', 'hex'), 1))->>'code', 'ok')$$, pg_temp.c(97))), 'no_opt_in', 'a template reply to him is refused: a retired consent is no consent');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select coalesce((api.queue_reply(%L, decode('beef', 'hex')))->>'code', 'ok')$$, pg_temp.c(97))), 'ok', 'free text inside the window needs no consent and still goes');
select is(pg_temp.svc($$select (api.svc_cancel_blocked_sends())->>'cancelled'$$), '1', 'the cancel step cancels the template that was waiting, and not the free text');
select is((select cancel_code from app.message_sends where conversation_id = pg_temp.c(97)::uuid and template_id is not null), 'no_opt_in', 'with the reason');
-- Hemant is restricted too: nothing waiting for him goes out, and the thread is nobody''s.
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.l(8)::uuid;
select is(pg_temp.svc($$select (api.svc_cancel_blocked_sends())->>'cancelled'$$), '2', 'when the last live sibling is restricted the cancel step cancels his free-text replies too');
select is((select string_agg(distinct cancel_code, ',') from app.message_sends where conversation_id = pg_temp.c(97)::uuid and template_id is null), 'lead_unavailable', 'with the profile''s own reason');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select string_agg(right(id::text, 2), ',' order by id) from api.list_conversations('all', 200)$$), '92,94', 'and the thread whose profiles are all restricted leaves the list');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', format($$select (api.conversation_thread(%L) is not null)::text$$, pg_temp.c(97))), 'false', 'for the director too');

select * from finish();
rollback;
