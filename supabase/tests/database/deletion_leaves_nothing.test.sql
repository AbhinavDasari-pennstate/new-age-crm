-- What a deletion leaves behind (the R1 gate, items 1 and 4): when the nightly purge or the frozen profile job deletes a person, no
-- sign-in record and no thread of theirs stays, one odd person never stops the job, and freeze and restriction stay two states.
--   A. the purge: the account holder and the sign-in go with the last profile; a staff member keeps theirs; a person a turning-18 case
--      still names is kept and the run finishes.
--   B. the frozen profile job: the person goes whole, a thread only they held is cleared, a shared one is kept.
--   C. the automatic reply to an unknown sender does not stop the deletion of the person who later enquired.
--   D. a lead deleted for age leaves no thread with its number.
--   F. a number the person no longer holds: the thread they were on goes with them all the same.
--   G. an approved erasure takes the account a student made for a claim at 18 that was not finished.
--   E. the application rows of a purged and of a frozen profile go with it, and the log names no person.
begin;
select plan(48);

create function pg_temp.uid(n integer) returns uuid language sql immutable as $fn$ select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $fn$;
create function pg_temp.val(p_sub uuid, p_aal text, p_stmt text) returns text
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

insert into app.tenants (id, name) values (pg_temp.uid(1), 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, pg_temp.uid(1), 'LAW-1');
-- Staff: 101 director, 103 DPO, 104 a person who is both staff and an applicant.
insert into auth.users (id, email) select pg_temp.uid(n), n || '@dl.invalid' from unnest(array[101, 103, 104, 201, 202, 203, 204, 205, 206, 207]) n;
insert into app.staff_users (id, tenant_id, name) select pg_temp.uid(n), pg_temp.uid(1), 'Staff ' || n from unnest(array[101, 103, 104]) n;
insert into app.memberships (tenant_id, staff_user_id, role_id)
select pg_temp.uid(1), pg_temp.uid(v.n), (select id from app.roles where code = v.role) from (values (101, 'DIR'), (103, 'DPO')) v(n, role);
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  (pg_temp.uid(1), 'new', 'New', 'New', 10, 'open'), (pg_temp.uid(1), 'lost', 'Lost', 'Lost', 40, 'closed');
insert into app.consent_notices (id, tenant_id, version, language, body) values
  (pg_temp.uid(2), pg_temp.uid(1), 1, 'en', '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true}]}');
insert into app.templates (id, tenant_id, code, name, channel, language, category, body, variable_count, consent_purpose, wa_template_name, wa_approval_status, active, system_use) values
  (pg_temp.uid(3), pg_temp.uid(1), 'wa_unknown', 'Unknown sender', 'whatsapp', 'en', 'utility', 'Thanks for writing. Please send an enquiry.', 0, 'counselling_contact', 'wa_unknown', 'approved', true, 'unknown_sender_reply');

-- One profile. p_n is its number in ids; p_bidx its blind index, if it has a number.
create function pg_temp.lead(p_n integer, p_bidx text default null, p_stage text default 'new', p_of integer default null) returns void language sql as $fn$
  insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, stage, dob_declared, duplicate_of, merged_at, created_at, updated_at, last_activity_at)
  values (pg_temp.uid(p_n), pg_temp.uid(1), 'NA-27-DL' || p_n, 'Zzperson' || p_n, p_bidx, case when p_bidx is not null then '98xxxxxx01' end, p_stage, (current_date - interval '25 years')::date,
          case when p_of is not null then pg_temp.uid(p_of) end, case when p_of is not null then now() end, now() - interval '800 days', now() - interval '800 days', now() - interval '800 days')
$fn$;
create function pg_temp.holder(p_n integer, p_kind text default 'self') returns void language sql as $fn$
  insert into app.account_holders (id, tenant_id, kind) values (pg_temp.uid(p_n), pg_temp.uid(1), p_kind)
$fn$;
create function pg_temp.link(p_holder integer, p_lead integer, p_relation text default 'self') returns void language sql as $fn$
  insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, consent_giver)
  values (pg_temp.uid(1), pg_temp.uid(p_holder), pg_temp.uid(p_lead), p_relation, true, true, true)
$fn$;
-- A thread on a number: the conversation, a line that belongs to no profile, a raw event and a queued reply, all with words.
create function pg_temp.thread(p_n integer, p_bidx text) returns void language plpgsql as $fn$
begin
  insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, first_inbound_at, last_inbound_at, unread_count)
  values (pg_temp.uid(p_n), pg_temp.uid(1), 'whatsapp', p_bidx, '98xxxxxx01', decode('c0de', 'hex'), now(), now(), 1);
  insert into app.interactions (id, tenant_id, conversation_id, kind, direction, body_enc, actor_kind)
  values (pg_temp.uid(p_n + 10000), pg_temp.uid(1), pg_temp.uid(p_n), 'whatsapp', 'inbound', decode('0b01', 'hex'), 'system');
  insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc)
  values (pg_temp.uid(p_n + 20000), pg_temp.uid(1), 'whatsapp', 'ev-' || p_n, 'message', p_bidx, decode('0e01', 'hex'));
  insert into app.message_sends (id, tenant_id, conversation_id, channel, free_text_enc, purpose, dest_bidx, scheduled_at)
  values (pg_temp.uid(p_n + 30000), pg_temp.uid(1), pg_temp.uid(p_n), 'whatsapp', decode('0f01', 'hex'), 'service_reply', p_bidx, now() + interval '1 day');
end
$fn$;
-- What is left of a thread: 'cleared' or 'kept', or the mix that shows which part was missed.
create function pg_temp.left_of(p_n integer) returns text language sql as $fn$
  select case
    when c.phone_bidx like 'erased-%' and c.phone_masked = 'xxxx' and octet_length(c.phone_enc) = 0 and c.text_purged_at is not null and c.account_holder_id is null and c.selected_lead_id is null and c.hold_until is null
         and i.body_enc is null and octet_length(e.payload_enc) = 0 and e.phone_bidx is null and s.status = 'cancelled' and s.cancel_code = 'lead_unavailable' and s.dest_bidx = 'erased' and octet_length(s.free_text_enc) = 0 then 'cleared'
    when c.phone_bidx not like 'erased-%' and octet_length(c.phone_enc) = 2 and c.text_purged_at is null and i.body_enc is not null and octet_length(e.payload_enc) = 2 and s.status = 'queued' and octet_length(s.free_text_enc) = 2 then 'kept'
    else concat_ws('|', c.phone_bidx, octet_length(c.phone_enc), (i.body_enc is null)::text, octet_length(e.payload_enc), s.status, s.dest_bidx)
  end
  from app.conversations c
  join app.interactions i on i.id = pg_temp.uid(p_n + 10000)
  join app.inbound_events e on e.id = pg_temp.uid(p_n + 20000)
  join app.message_sends s on s.id = pg_temp.uid(p_n + 30000)
  where c.id = pg_temp.uid(p_n)
$fn$;
create function pg_temp.there(p_n integer) returns boolean language sql as $fn$ select exists (select 1 from app.leads where id = pg_temp.uid(p_n)) $fn$;
create function pg_temp.signin(p_n integer) returns text language sql as $fn$
  select (select count(*) from app.account_holders where id = pg_temp.uid(p_n))::text || ':' || (select count(*) from auth.users where id = pg_temp.uid(p_n))::text
$fn$;
create function pg_temp.due(p_ns integer[]) returns void language sql as $fn$
  update app.leads set erasure_state = 'restricted', restricted_at = now(), erase_after = current_date - 1 where id in (select pg_temp.uid(n) from unnest(p_ns) n)
$fn$;
create function pg_temp.purge(p_ns integer[]) returns text language sql as $fn$
  select pg_temp.svc(format('select api.svc_purge_run(now(), %L::uuid[])->>''deleted_by_erasure''', (select array_agg(pg_temp.uid(n)) from unnest(p_ns) n)))
$fn$;
create function pg_temp.freeze(p_n integer, p_in integer default 0) returns text language sql as $fn$
  select pg_temp.svc(format('select api.svc_record_verified_dob(%L, (current_date - interval ''16 years'')::date, current_date + %s)->>''status''', pg_temp.uid(p_n), p_in))
$fn$;

-- ---- A. the purge and the sign-in -------------------------------------------------------------------------------------------------------
select pg_temp.lead(n) from generate_series(301, 309) n;
select pg_temp.holder(201), pg_temp.holder(104), pg_temp.holder(204), pg_temp.holder(205);
-- 202 and 203 are verified parents (a child profile takes no other).
select pg_temp.svc(format('select api.svc_parent_begin(%L)->>''status''', pg_temp.uid(n))),
       pg_temp.svc(format('select api.svc_parent_verify(%L, ''interim_declaration'', null, ''Parent'', (current_date - interval ''40 years'')::date)->>''status''', pg_temp.uid(n)))
from unnest(array[202, 203]) n;
update app.leads set dob_declared = (current_date - interval '10 years')::date where id in (pg_temp.uid(302), pg_temp.uid(303), pg_temp.uid(305));
select pg_temp.link(201, 301);
select pg_temp.link(202, 302, 'parent'), pg_temp.link(202, 303, 'parent');
select pg_temp.link(104, 304);
select pg_temp.link(203, 305, 'parent'), pg_temp.link(204, 306);
-- The child 306 turned 18 and took the profile over; the adult has ended the parent's link.
insert into app.handover_cases (tenant_id, lead_id, parent_account_id, opened_on, window_ends_on, status, student_account_id, claimed_via, claimed_at)
values (pg_temp.uid(1), pg_temp.uid(306), pg_temp.uid(203), current_date - 40, current_date - 10, 'claimed', pg_temp.uid(204), 'digilocker', now());
-- A student has made their own account in an open case and has no profile link yet.
insert into app.handover_cases (tenant_id, lead_id, parent_account_id, opened_on, window_ends_on, student_account_id)
values (pg_temp.uid(1), pg_temp.uid(307), pg_temp.uid(201), current_date - 40, current_date - 10, pg_temp.uid(205));

select pg_temp.due(array[301, 302, 304, 305]);
select is(pg_temp.purge(array[301, 302, 304, 305]), '4', 'the run finishes, though one parent is still named by a claimed case with no link left');
select is(pg_temp.signin(201), '1:1', 'an account that a case of another child still names is kept, with its sign-in');
select is(pg_temp.signin(202), '1:1', 'an account with another profile stays, with its sign-in');
select is(pg_temp.signin(104), '0:1', 'a staff member keeps their sign-in, and loses the applicant account');
select is(pg_temp.signin(203), '1:1', 'the parent a claimed case names is kept, with the sign-in');
select pg_temp.due(array[303, 306, 307]);
select is(pg_temp.purge(array[303, 306, 307]), '3', 'the second night deletes the rest');
select is(pg_temp.signin(202), '0:0', 'the account with two profiles goes, with its sign-in, when the second goes');
select is(pg_temp.signin(201), '0:0', 'an account with one profile is gone, sign-in too, once no case names it');
select is(concat_ws(' ', pg_temp.signin(203), pg_temp.signin(204), pg_temp.signin(205)), '0:0 0:0 0:0', 'the accounts only those cases named go with the profiles: nothing stays behind');

-- ---- B. the frozen profile job ---------------------------------------------------------------------------------------------------------
-- 401 holds its number alone. 402 shares with a live sibling (403), 404 with a frozen sibling due later (405).
-- 406 is a survivor with a duplicate (407) on another number. 408 is a frozen duplicate of the live survivor 409.
-- 410 has a duplicate (411) under a legal hold.
select pg_temp.lead(401, 'zz-401'), pg_temp.lead(402, 'zz-402'), pg_temp.lead(403, 'zz-402'), pg_temp.lead(404, 'zz-404'), pg_temp.lead(405, 'zz-404'),
       pg_temp.lead(406, 'zz-406'), pg_temp.lead(409, 'zz-409'), pg_temp.lead(410, 'zz-410');
select pg_temp.lead(407, 'zz-407', 'new', 406), pg_temp.lead(408, 'zz-408', 'new', 409), pg_temp.lead(411, 'zz-411', 'new', 410);
update app.leads set legal_hold = true where id = pg_temp.uid(411);
select pg_temp.holder(206);
select pg_temp.link(206, 401);
select pg_temp.thread(n + 1000, 'zz-' || n) from unnest(array[401, 402, 404, 406, 407, 408, 409, 410, 411]) n;
update app.conversations set account_holder_id = pg_temp.uid(206), selected_lead_id = pg_temp.uid(401) where id = pg_temp.uid(1401);
create temp table before_freeze as select id, phone_bidx, updated_at, text_purged_at from app.conversations;

select is((select string_agg(pg_temp.freeze(n), ' ') from unnest(array[401, 402, 404, 406, 407, 408, 410]) n), 'frozen frozen frozen frozen frozen frozen frozen', 'the profiles freeze');
select pg_temp.freeze(405, 10);
select is((select count(*) from app.leads where frozen_at is not null and restricted_at is not null), 0::bigint, 'freezing sets no restricted_at');
select is((select count(*) from app.conversations c join before_freeze b using (id) where c.phone_bidx = b.phone_bidx and c.updated_at = b.updated_at and c.text_purged_at is null), (select count(*) from before_freeze), 'and touches no thread');

select is(pg_temp.svc($$select api.svc_erase_frozen(current_date + 15)->>'erased'$$), '5', 'on the day one count for each person, and the job finishes: 401, 402, 404, 406 with its duplicate, and 408');
select is(pg_temp.left_of(1401), 'cleared', 'the thread of a number nobody else holds is cleared');
select is(pg_temp.left_of(1402), 'kept', 'a number a live sibling holds keeps its thread whole');
select is(pg_temp.left_of(1404), 'kept', 'and one a frozen sibling holds');
select is(concat_ws(' ', pg_temp.there(406), pg_temp.there(407), pg_temp.left_of(1406), pg_temp.left_of(1407)), 'f f cleared cleared', 'a survivor goes whole, with its merged duplicate and both threads');
select is(concat_ws(' ', pg_temp.there(408), pg_temp.there(409), pg_temp.left_of(1408), pg_temp.left_of(1409)), 'f t cleared kept', 'a frozen duplicate takes only itself, and leaves the live survivor');
select is(concat_ws(' ', pg_temp.there(410), pg_temp.there(411), pg_temp.left_of(1410), pg_temp.left_of(1411)), 't t kept kept', 'a legal hold on the duplicate spares both');
select is((select (deleted_at is not null)::text from app.account_holders where id = pg_temp.uid(206)), 'true', 'the account of a frozen profile is closed');

-- The cleared number writes again.
insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc)
values (pg_temp.uid(901), pg_temp.uid(1), 'whatsapp', 'wamid.new', 'message', 'zz-401', decode('00', 'hex'));
select is(pg_temp.svc(format($$select api.svc_apply_inbound_message(%L, %L, 'whatsapp', 'wamid.new', 'zz-401', '98xxxxxx01', decode('c0de', 'hex'), decode('beef', 'hex'), now())->>'unknown'$$, pg_temp.uid(901), pg_temp.uid(902))), 'true', 'its next message is from an unknown sender');
select is((select (hold_until - first_inbound_at)::text || '|' || (select count(*) from app.interactions i where i.conversation_id = c.id) from app.conversations c where c.phone_bidx = 'zz-401'), '7 days|1', 'a new thread, held for seven days, with none of the old words');

-- An approved erasure is the other state.
select pg_temp.lead(412, 'zz-412');
insert into app.privacy_requests (id, tenant_id, kind, lead_id, enquiry_ref, requester_id, raised_by, verification_method, due_at, created_by) values
  (pg_temp.uid(903), pg_temp.uid(1), 'erasure', pg_temp.uid(412), 'NA-27-DL412', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', pg_temp.uid(103));
select pg_temp.val(pg_temp.uid(103), 'aal2', format('select api.submit_erasure(%L)->>''submitted''', pg_temp.uid(903)));
select pg_temp.val(pg_temp.uid(101), 'aal2', format('select api.decide_erasure(%L, true)->>''status''', pg_temp.uid(903)));
select is((select (restricted_at is not null)::text || ':' || (frozen_at is null)::text from app.leads where id = pg_temp.uid(412)), 'true:true', 'an approved erasure restricts and sets no frozen_at');

-- ---- C. the automatic reply -------------------------------------------------------------------------------------------------------------
create function pg_temp.writes(p_n integer, p_bidx text, p_thread integer default null) returns text language sql as $fn$
  insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc)
  values (pg_temp.uid(p_n), pg_temp.uid(1), 'whatsapp', 'wamid.' || p_n, 'message', p_bidx, decode('00', 'hex'));
  select pg_temp.svc(format($$select api.svc_apply_inbound_message(%L, %L, 'whatsapp', 'wamid.%s', %L, '98xxxxxx01', decode('c0de', 'hex'), decode('beef', 'hex'), now())->>'reply_queued'$$, pg_temp.uid(p_n), pg_temp.uid(coalesce(p_thread, p_n + 1)), p_n, p_bidx));
$fn$;
select is(concat_ws(' ', pg_temp.writes(910, 'zz-501'), pg_temp.writes(912, 'zz-502')), 'true true', 'two unknown senders write and each is owed the one reply');
create temp table claimed as select pg_temp.svc($$select api.svc_claim_sends(10)::text$$)::jsonb as r;
select pg_temp.svc(format($$select api.svc_mark_sent(%L, 'fake', 'prov-%s', decode('beef', 'hex'))->>'status'$$, x ->> 'id', x ->> 'id')) from claimed, jsonb_array_elements(r) x;
select is((select count(*) from app.message_sends where status = 'sent' and conversation_id in (pg_temp.uid(911), pg_temp.uid(913))), 2::bigint, 'both replies go');
-- Both complete an enquiry: their threads move to their profiles, and the reply's line with them.
select pg_temp.lead(501, 'zz-501'), pg_temp.lead(502, 'zz-502');
select pg_temp.svc('select api.svc_purge_unknown_senders(now())::text');
select is((select count(*) from app.message_sends s join app.interactions i on i.id = s.interaction_id where i.lead_id in (pg_temp.uid(501), pg_temp.uid(502))), 2::bigint, 'each reply points at a line on the profile');
select pg_temp.due(array[501]);
select is(pg_temp.purge(array[501]), '1', 'the purge deletes the one with the reply');
select pg_temp.freeze(502);
select is(pg_temp.svc($$select api.svc_erase_frozen(current_date + 15)->>'erased'$$), '1', 'and the frozen profile job the other');

-- ---- D. a lead deleted for age ----------------------------------------------------------------------------------------------------------
select pg_temp.lead(601, 'zz-601', 'lost');
select pg_temp.thread(1601, 'zz-601');
select pg_temp.svc('select api.svc_seed_retention_policies()::text');
select pg_temp.val(pg_temp.uid(103), 'aal2', $$select api.set_retention_period('non_converted_lead', 365)->>'saved'$$);
select pg_temp.svc(format('select api.svc_purge_run(now(), array[%L]::uuid[])::text', pg_temp.uid(601)));
select pg_temp.svc(format('select api.svc_privacy_notice_done(%L, true, now())::text', (select id from app.privacy_notices where lead_id = pg_temp.uid(601))));
select is(pg_temp.svc(format($$select api.svc_purge_run(now() + interval '3 days', array[%L]::uuid[])->>'deleted_by_retention'$$, pg_temp.uid(601))), '1', 'the aged lead is deleted after its notice');
select is(pg_temp.left_of(1601), 'cleared', 'and no thread keeps its number');

-- ---- F. a number that was corrected -----------------------------------------------------------------------------------------------------
-- 611 (purge) and 612 (frozen job) write, and staff correct their number. 613 does too, while a live sibling (615) holds the old one.
-- 614's thread only has them selected.
select pg_temp.thread(n + 1000, 'zz-' || n) from unnest(array[611, 612, 613, 614]) n;
select pg_temp.lead(n, 'zz-' || n) from generate_series(611, 614) n;
update app.conversations set selected_lead_id = pg_temp.uid(614) where id = pg_temp.uid(1614);
select pg_temp.writes(930, 'zz-611', 1611), pg_temp.writes(932, 'zz-612', 1612), pg_temp.writes(934, 'zz-613', 1613);
select is((select count(*) from app.interactions where (lead_id, conversation_id) in ((pg_temp.uid(611), pg_temp.uid(1611)), (pg_temp.uid(612), pg_temp.uid(1612)), (pg_temp.uid(613), pg_temp.uid(1613)))), 3::bigint,
          'what they write goes on their timeline, in the thread of their number');
select pg_temp.lead(615, 'zz-613');
select is((select string_agg(pg_temp.val(pg_temp.uid(101), 'aal2', format($$select api.update_lead_contact(%L, decode('c0de', 'hex'), 'zz-%s', '98xxxxxx01', null, null, null)->>'updated'$$, pg_temp.uid(n), n + 100)), ' ' order by n)
           from generate_series(611, 614) n), 'true true true true', 'staff correct the numbers');
select pg_temp.due(array[611, 613, 614]);
select pg_temp.purge(array[611, 613, 614]);
select pg_temp.freeze(612);
select pg_temp.svc($$select api.svc_erase_frozen(current_date + 15)::text$$);
select is(concat_ws(' ', pg_temp.there(611), pg_temp.left_of(1611), (select octet_length(payload_enc) from app.inbound_events where id = pg_temp.uid(930))), 'f cleared 0',
          'the purge clears the thread on the old number, with its raw message');
select is(concat_ws(' ', pg_temp.there(612), pg_temp.left_of(1612), (select octet_length(payload_enc) from app.inbound_events where id = pg_temp.uid(932))), 'f cleared 0',
          'and so does the frozen profile job');
select is(concat_ws(' ', pg_temp.there(613), pg_temp.left_of(1613)), 'f kept', 'the old number a live sibling holds keeps its thread whole');
select is(concat_ws(' ', pg_temp.there(614), pg_temp.left_of(1614)), 'f cleared', 'a thread that only had them selected is cleared too');
select pg_temp.writes(936, 'zz-611');
select is((select (hold_until - first_inbound_at)::text || '|' || (select count(*) from app.interactions i where i.conversation_id = c.id) from app.conversations c where c.phone_bidx = 'zz-611'), '7 days|1',
          'the next message from the old number starts a new thread with the hold');

-- ---- G. a claim at 18 that was not finished ---------------------------------------------------------------------------------------------
-- 222 claims 621. 223 claims 622 and 623, of which only 622 is erased. 103 is staff and is named on the case of 624.
insert into auth.users (id, email) select pg_temp.uid(n), n || '@dl.invalid' from unnest(array[221, 222, 223]) n;
select pg_temp.holder(221), pg_temp.holder(103);
select pg_temp.lead(n) from generate_series(621, 624) n;
insert into app.handover_cases (tenant_id, lead_id, parent_account_id, opened_on, window_ends_on, student_account_id)
select pg_temp.uid(1), pg_temp.uid(n), pg_temp.uid(221), current_date - 5, current_date + 25, case when n = 624 then pg_temp.uid(103) end from generate_series(621, 624) n;
select is((select string_agg(pg_temp.svc(format($$select api.svc_turning18_claim_start(%L, 'NA-27-DL%s', (current_date - interval '25 years')::date, '97xxxxxx09')->>'status'$$, pg_temp.uid(v.u), v.l)), ' ' order by v.l)
           from (values (222, 621), (223, 622), (223, 623)) v(u, l)), 'started started started', 'students make their account and start the claim');
insert into app.privacy_requests (id, tenant_id, kind, lead_id, enquiry_ref, requester_id, raised_by, verification_method, due_at, created_by)
select pg_temp.uid(n + 1000), pg_temp.uid(1), 'erasure', pg_temp.uid(n), 'NA-27-DL' || n, null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', pg_temp.uid(103) from unnest(array[621, 622, 624]) n;
select pg_temp.val(pg_temp.uid(103), 'aal2', format('select api.submit_erasure(%L)->>''submitted''', pg_temp.uid(n + 1000))) from unnest(array[621, 622, 624]) n;
select is((select string_agg(pg_temp.val(pg_temp.uid(101), 'aal2', format('select api.decide_erasure(%L, true)->>''status''', pg_temp.uid(n + 1000))), ' ') from unnest(array[621, 622, 624]) n),
          'approved approved approved', 'their erasures are approved');
select is(pg_temp.signin(222), '0:0', 'the account and sign-in of an unfinished claim go at approval');
select is(pg_temp.signin(223), '1:1', 'a claimant another child''s case still names keeps both');
select is(pg_temp.signin(103), '0:1', 'a staff member keeps the sign-in and loses the account');

-- ---- E. the application rows and the log ------------------------------------------------------------------------------------------------
insert into app.intakes (id, tenant_id, academic_year, opens_on) values (pg_temp.uid(4), pg_temp.uid(1), '2027-28', '2020-01-01');
insert into app.programmes (id, tenant_id, name, slug, level) values (pg_temp.uid(5), pg_temp.uid(1), 'BSc One', 'bsc-one', 'UG');
select pg_temp.lead(701), pg_temp.lead(702);
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids)
select pg_temp.uid(n + 100), pg_temp.uid(1), pg_temp.uid(n), pg_temp.uid(4), array[pg_temp.uid(5)] from unnest(array[701, 702]) n;
insert into app.documents (tenant_id, application_id, doc_type, s3_key) select pg_temp.uid(1), pg_temp.uid(n + 100), 'photo', 'key-' || n from unnest(array[701, 702]) n;
insert into app.deficiencies (tenant_id, application_id, doc_type, reason_code) select pg_temp.uid(1), pg_temp.uid(n + 100), 'class_10', 'missing' from unnest(array[701, 702]) n;
insert into app.abandoned_drafts (application_id, tenant_id, lead_id, abandoned_at) select pg_temp.uid(n + 100), pg_temp.uid(1), pg_temp.uid(n), now() from unnest(array[701, 702]) n;
-- R2-M6: their payments, refunds and the gaps about them; a gap that only names a gateway payment holds nothing about a person.
insert into app.payments (id, tenant_id, application_id, payer, purpose, amount_paise, status)
select pg_temp.uid(n + 200), pg_temp.uid(1), pg_temp.uid(n + 100), 'applicant', 'application_fee', 100, 'duplicate' from unnest(array[701, 702]) n;
insert into app.refunds (id, tenant_id, application_id, payment_id, reason, amount_paise)
select pg_temp.uid(n + 300), pg_temp.uid(1), pg_temp.uid(n + 100), pg_temp.uid(n + 200), 'duplicate_capture', 100 from unnest(array[701, 702]) n;
insert into app.payment_gaps (tenant_id, kind, payment_id, refund_id) select pg_temp.uid(1), 'refund_failed', pg_temp.uid(n + 200), pg_temp.uid(n + 300) from unnest(array[701, 702]) n;
insert into app.payment_gaps (tenant_id, kind, gateway_payment_id) values (pg_temp.uid(1), 'unknown_payment', 'pay_nobody');
-- R2-M8: an entrance score, and a place on a published merit list and on its waitlist.
insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules) values (pg_temp.uid(1), pg_temp.uid(5), pg_temp.uid(4), 1, '{}');
insert into app.score_imports (id, tenant_id, intake_id, programme_ids, label, sha256, heading, rows_total, matched)
values (pg_temp.uid(6), pg_temp.uid(1), pg_temp.uid(4), array[pg_temp.uid(5)], 'Test', repeat('0', 64), 'Score', 2, 2);
insert into app.entrance_scores (tenant_id, application_id, programme_id, score, import_id) select pg_temp.uid(1), pg_temp.uid(n + 100), pg_temp.uid(5), 1, pg_temp.uid(6) from unnest(array[701, 702]) n;
insert into app.merit_lists (id, tenant_id, programme_id, intake_id, round, category, published_at) values (pg_temp.uid(7), pg_temp.uid(1), pg_temp.uid(5), pg_temp.uid(4), 1, 'gen', now());
insert into app.merit_list_entries (tenant_id, merit_list_id, application_id, rank_overall, rank_category, score) select pg_temp.uid(1), pg_temp.uid(7), pg_temp.uid(n + 100), n, n, 1 from unnest(array[701, 702]) n;
insert into app.waitlist_entries (tenant_id, programme_id, intake_id, round, category, application_id, position) select pg_temp.uid(1), pg_temp.uid(5), pg_temp.uid(4), 1, 'gen', pg_temp.uid(n + 100), n from unnest(array[701, 702]) n;
select is((select (select count(*) from app.entrance_scores) + (select count(*) from app.merit_list_entries) + (select count(*) from app.waitlist_entries)), 6::bigint, 'both have a score and a place on a list and its waitlist');
select pg_temp.due(array[701]);
select pg_temp.freeze(702);
select pg_temp.purge(array[701]);
select pg_temp.svc($$select api.svc_erase_frozen(current_date + 15)::text$$);
select is((select (select count(*) from app.applications where lead_id in (pg_temp.uid(701), pg_temp.uid(702)))
                + (select count(*) from app.documents where application_id in (pg_temp.uid(801), pg_temp.uid(802)))
                + (select count(*) from app.deficiencies where application_id in (pg_temp.uid(801), pg_temp.uid(802)))
                + (select count(*) from app.abandoned_drafts where application_id in (pg_temp.uid(801), pg_temp.uid(802)))
                + (select count(*) from app.payments where application_id in (pg_temp.uid(801), pg_temp.uid(802)))
                + (select count(*) from app.refunds where application_id in (pg_temp.uid(801), pg_temp.uid(802)))),
          0::bigint, 'the application, its file, what was asked for, the draft reminder and the money rows are gone with the profile, both ways');
select is((select string_agg(kind, ',') from app.payment_gaps), 'unknown_payment', 'the gaps about their payments went with them; one that only names a gateway payment stays');
select is((select (select count(*) from app.entrance_scores) + (select count(*) from app.merit_list_entries) + (select count(*) from app.waitlist_entries)), 0::bigint, 'and so are the entrance score, the place on a published list and the place on the waitlist');
select is((select count(*) from app.audit_log a where a::text ~* '(zzperson|zz-[0-9]|98xxxxxx01)'), 0::bigint, 'and no audit row carries a name or a number');
select is((select ok from app.verify_audit_chain()), true, 'and the chain still verifies');

select * from finish();
rollback;
