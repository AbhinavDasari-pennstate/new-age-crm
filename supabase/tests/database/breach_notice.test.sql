-- R1-M13: the bulk breach notice through the message queue (blueprint 7.31, C-5, DPDP Rules r.7(1)).
--   A. the four templates a college is given, and which of them can be sent.
--   B. queuing the notice: what is refused, who is told by what, and that a profile held for erasure, frozen or merged since it was listed is skipped.
--   C. what the queue keeps: the incident on every send, the five items as ciphertext, what each person was told, the log row, the clock.
--   D. the sender's checks just before a notice leaves: a profile that is gone, a contact that changed, a template pulled or unregistered stop it; a withdrawn
--      consent does not, because this is a notice the person is owed.
--   E. the portal banner: the account holder sees the notice for the profiles they may view and never for a profile held for erasure.
begin;
select plan(63);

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
-- The DPO with a second factor.
create function pg_temp.dpo(p_stmt text) returns text language sql as $$ select pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', p_stmt) $$;
create function pg_temp.l(n int) returns text language sql as $$ select '77777777-7777-4777-8777-00000000000' || n $$;
create temp table ids (k text primary key, v text not null);
create function pg_temp.id(p_k text) returns text language sql as $$ select v from ids where k = p_k $$;

-- Staff: 01 director, 02 administrator, 03 DPO, 05 counsellor. Holders: 55..01 holds profile 1 (and so sees its banner), 55..02 holds profile 4.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@br.invalid'), ('44444444-4444-4444-8444-000000000002', 'adm@br.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'dpo@br.invalid'), ('44444444-4444-4444-8444-000000000005', 'cns@br.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'one@br.invalid'), ('55555555-5555-4555-8555-000000000002', 'two@br.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null), ('44444444-4444-4444-8444-000000000002', 'ADM', null),
  ('44444444-4444-4444-8444-000000000003', 'DPO', null), ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001')
) as v(sid, role, team);
insert into app.account_holders (id, tenant_id, kind, name) values
  ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self', 'One'),
  ('55555555-5555-4555-8555-000000000002', '11111111-1111-4111-8111-000000000001', 'self', 'Two');
-- 1 adult with a phone and an email, 2 a minor with a phone, 3 an adult with no contact, 4 held for erasure, 5 merged into 1, 6 deleted, 7 frozen, 8 an adult with both.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, email_bidx, email_masked, owner_id, team_id, stage, dob_declared) values
  (pg_temp.l(1)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0001', 'Asha', 'p-1', '98xxxxxx01', 'e-1', 'a***@g***.com', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01'),
  (pg_temp.l(2)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0002', 'Bala', 'p-2', '98xxxxxx02', null, null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', (current_date - interval '15 years')::date),
  (pg_temp.l(3)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0003', 'Chitra', null, null, null, null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-03-03'),
  (pg_temp.l(4)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0004', 'Dev', 'p-4', '98xxxxxx04', 'e-4', 'd***@g***.com', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-04-04'),
  (pg_temp.l(5)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0005', 'Asha', 'p-5', '98xxxxxx05', null, null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01'),
  (pg_temp.l(6)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0006', 'Fay', 'p-6', '98xxxxxx06', null, null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-06-06'),
  (pg_temp.l(7)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0007', 'Gita', 'p-7', '98xxxxxx07', null, null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', (current_date - interval '14 years')::date),
  (pg_temp.l(8)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0008', 'Hari', 'p-8', '98xxxxxx08', 'e-8', 'h***@g***.com', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-08-08');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.l(4)::uuid;
update app.leads set duplicate_of = pg_temp.l(1)::uuid where id = pg_temp.l(5)::uuid;
update app.leads set deleted_at = now() where id = pg_temp.l(6)::uuid;
update app.leads set erasure_state = 'restricted', frozen_at = now() where id = pg_temp.l(7)::uuid;
insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc) values
  (pg_temp.l(1)::uuid, '11111111-1111-4111-8111-000000000001', decode('aa01', 'hex'), decode('ee01', 'hex')),
  (pg_temp.l(2)::uuid, '11111111-1111-4111-8111-000000000001', decode('aa02', 'hex'), null),
  (pg_temp.l(8)::uuid, '11111111-1111-4111-8111-000000000001', decode('aa08', 'hex'), decode('ee08', 'hex'));
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true}]}'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000002', '11111111-1111-4111-8111-000000000001', 1, 'hi',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true}]}');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values
  ('11111111-1111-4111-8111-000000000001', pg_temp.l(1)::uuid, 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff'),
  ('11111111-1111-4111-8111-000000000001', pg_temp.l(2)::uuid, 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', 'staff');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', pg_temp.l(1)::uuid, 'self', true, true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000002', pg_temp.l(4)::uuid, 'self', true, true, true);
select app.seed_breach_templates('11111111-1111-4111-8111-000000000001');


create function pg_temp.item(n int, lang text) returns jsonb language sql as $$
  select jsonb_build_object('lead_id', pg_temp.l(n), 'language', lang, 'vars_enc', '\x0a0b0c' || lpad(n::text, 2, '0'))
$$;
create function pg_temp.items(variadic p jsonb[]) returns text language sql as $$ select to_jsonb(p)::text $$;
create function pg_temp.queue(p_breach text, p_items text) returns text language sql as $$
  select pg_temp.dpo(format($f$select (api.queue_breach_notices(%L, %L::jsonb))::text$f$, pg_temp.id(p_breach), p_items))
$$;
create function pg_temp.field(p_json text, p_key text) returns text language sql as $$ select p_json::jsonb ->> p_key $$;

-- ---- A. the templates ----------------------------------------------------------------------------------------------------------
select is((select count(*) from app.templates where system_use = 'breach_notice'), 4::bigint, 'a college has four notice templates: email and SMS, English and Hindi');
select is(app.seed_breach_templates('11111111-1111-4111-8111-000000000001'), 0, 'seeding again adds nothing');
select is(pg_temp.svc($$select api.svc_seed_breach_templates()::text$$), '0', 'the service role can run it again');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select api.svc_seed_breach_templates()::text$$), 'error:42501', 'a person cannot');
select is((select string_agg(channel || '/' || language || '/' || variable_count, ',' order by channel, language) from app.templates where system_use = 'breach_notice'), 'email/en/5,email/hi/5,sms/en/5,sms/hi/5', 'each carries five variables: the five items');
select is((select string_agg(channel || '/' || language, ',' order by channel, language) from app.templates where system_use = 'breach_notice' and app.template_registered(templates)), 'email/en,email/hi', 'the emails can be sent now; the SMS wait for the college''s DLT registration');
select is((select bool_and(category = 'utility') from app.templates where system_use = 'breach_notice'), true, 'none of them is marketing');
select is((select count(*) from app.templates where system_use = 'breach_notice' and body !~ 'What happened|क्या हुआ'), 0::bigint, 'every one carries the heading of the first item');

-- ---- B. queuing ---------------------------------------------------------------------------------------------------------------------
insert into ids select 'b1', pg_temp.dpo($$select (api.open_breach(now() - interval '30 minutes', 'Mailbox exposed', array['contact'], 5, 1))->>'id'$$);
select is(pg_temp.dpo(format($$select (api.add_breach_affected(%L, array['NA-27-BR0001', 'NA-27-BR0002', 'NA-27-BR0003', 'NA-27-BR0008']))->>'new'$$, pg_temp.id('b1'))), '4', 'four live profiles are listed');
select is(pg_temp.field(pg_temp.queue('b1', pg_temp.items(pg_temp.item(1, 'en'))), 'code'), 'no_notice', 'nothing is queued before the five items are written');
select is(pg_temp.dpo(format($$select (api.set_breach_notice(%L, %L::jsonb))->>'saved'$$, pg_temp.id('b1'),
  jsonb_build_object(
    'en', jsonb_build_object('what_happened', 'A mailbox was exposed.', 'consequences', 'Your name and number may be seen.', 'what_we_did', 'We closed it.', 'what_to_do', 'Ignore unknown callers.', 'contact', 'dpo@college.example'),
    'hi', jsonb_build_object('what_happened', 'a', 'consequences', 'b', 'what_we_did', 'c', 'what_to_do', 'd', 'contact', 'e')))), 'true', 'the items are written');
select is(pg_temp.field(pg_temp.queue('b1', '{"not": "a list"}'), 'code'), 'bad_items', 'a request that is not a list is refused');
select is(pg_temp.field(pg_temp.queue('b1', jsonb_build_array(jsonb_build_object('lead_id', 'nope', 'language', 'en', 'vars_enc', '\x0a'))::text), 'code'), 'bad_items', 'a profile id that is not an id is refused');
select is(pg_temp.field(pg_temp.queue('b1', jsonb_build_array(jsonb_build_object('lead_id', pg_temp.l(1), 'language', 'fr', 'vars_enc', '\x0a'))::text), 'code'), 'bad_items', 'a language that is not English or Hindi is refused');
select is(pg_temp.field(pg_temp.queue('b1', jsonb_build_array(jsonb_build_object('lead_id', pg_temp.l(1), 'language', 'en', 'vars_enc', 'plain text, not ciphertext'))::text), 'code'), 'bad_items', 'values that are not ciphertext are refused');
select is((select count(*) from app.message_sends where purpose = 'breach_notice'), 0::bigint, 'none of the refused requests queued anything');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', format($$select (api.queue_breach_notices(%L, '[]'))->>'code'$$, pg_temp.id('b1'))), 'not_permitted', 'nobody but the DPO queues a notice');
-- Profile 8 is held for erasure after it was listed; profile 4 was never listed.
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.l(8)::uuid;
insert into ids select 'q1', pg_temp.queue('b1', pg_temp.items(pg_temp.item(1, 'en'), pg_temp.item(2, 'hi'), pg_temp.item(3, 'en'), pg_temp.item(8, 'en'), pg_temp.item(4, 'en')));
select is(pg_temp.field(pg_temp.id('q1'), 'queued'), 'true', 'the notice is queued for the batch');
select is(pg_temp.field(pg_temp.id('q1'), 'told'), '3', 'three people are told');
select is(pg_temp.field(pg_temp.id('q1'), 'email'), '1', 'one by email: the only one with an address');
select is(pg_temp.field(pg_temp.id('q1'), 'sms'), '0', 'none by SMS: the SMS templates are not registered, and the answer says so');
select is(pg_temp.field(pg_temp.id('q1'), 'no_template'), '2', 'two sends were skipped for want of a registered template');
select is(pg_temp.field(pg_temp.id('q1'), 'portal_only'), '2', 'two people are told on the banner only');
select is(pg_temp.field(pg_temp.id('q1'), 'unavailable'), '1', 'the profile held for erasure since is skipped');
select is(pg_temp.field(pg_temp.id('q1'), 'not_listed'), '1', 'and a profile that was never listed is not told');
select is((select count(*) from app.message_sends where lead_id in (pg_temp.l(4)::uuid, pg_temp.l(8)::uuid)), 0::bigint, 'nothing is queued for either of them');

-- ---- C. what the queue keeps ------------------------------------------------------------------------------------------------------------
select is((select count(*) from app.message_sends where breach_id = pg_temp.id('b1')::uuid), 1::bigint, 'one message is queued');
select is((select channel || '/' || purpose || '/' || status || '/' || var_count from app.message_sends where breach_id = pg_temp.id('b1')::uuid), 'email/breach_notice/queued/5', 'an email, for the breach notice, waiting, with five values');
select is((select lead_id from app.message_sends where breach_id = pg_temp.id('b1')::uuid), pg_temp.l(1)::uuid, 'to profile 1');
select is((select dest_bidx from app.message_sends where breach_id = pg_temp.id('b1')::uuid), 'e-1', 'at the address it holds now');
select is((select encode(vars_enc, 'hex') from app.message_sends where breach_id = pg_temp.id('b1')::uuid), '0a0b0c01', 'the values are the ciphertext the application made');
select is((select count(*) from app.breach_affected where breach_id = pg_temp.id('b1')::uuid and notified_at is not null), 3::bigint, 'three are marked told');
select is((select string_agg(cardinality(channels)::text, ',' order by lead_id) from app.breach_affected where breach_id = pg_temp.id('b1')::uuid and notified_at is not null), '2,1,1', 'one by portal and email, two by portal only');
select is((select told ->> 'language' from app.breach_affected where breach_id = pg_temp.id('b1')::uuid and lead_id = pg_temp.l(2)::uuid), 'hi', 'the Hindi reader was told in Hindi');
select is((select told -> 'items' ->> 'what_happened' from app.breach_affected where breach_id = pg_temp.id('b1')::uuid and lead_id = pg_temp.l(1)::uuid), 'A mailbox was exposed.', 'the row keeps what each person was told');
select is((select count(*) from app.breach_notifications where breach_id = pg_temp.id('b1')::uuid and recipient = 'principals' and via = 'bulk' and count = 3), 1::bigint, 'the log has one batch of three');
select is(pg_temp.dpo(format($$select (select c ->> 'state' from jsonb_array_elements((api.get_breach(%L))->'breach'->'clocks') c where c ->> 'to' = 'principals')$$, pg_temp.id('b1'))), 'sent', 'the clock of the people affected stops at the first one told');
select is(pg_temp.field(pg_temp.queue('b1', pg_temp.items(pg_temp.item(1, 'en'))), 'already'), '1', 'telling the same person again is counted and does nothing');
select is((select count(*) from app.message_sends where breach_id = pg_temp.id('b1')::uuid), 1::bigint, 'no second message');
select is(pg_temp.dpo(format($$select (api.set_breach_notice(%L, %L::jsonb))->>'code'$$, pg_temp.id('b1'), (select notice_items::text from app.breach_register where id = pg_temp.id('b1')::uuid))), 'already_sent', 'once anyone has been told the items are what was told and are not changed');
select is(pg_temp.dpo(format($$select (api.get_breach(%L))->'sends'->'by_channel'->'email'->>'queued'$$, pg_temp.id('b1'))), '1', 'the incident page counts what is waiting, by channel');
select is((select count(*) from app.pending_marketing_sends() where purpose = 'breach_notice'), 0::bigint, 'a breach notice is never counted as a marketing send a withdrawal should have stopped');

-- ---- D. the sender's checks ---------------------------------------------------------------------------------------------------------
-- The college registers its English SMS text, and a second incident is told by email and SMS.
update app.templates set dlt_template_id = '1107160000000000001', dlt_header = 'COLLEG', dlt_category = 'service_implicit' where system_use = 'breach_notice' and channel = 'sms' and language = 'en';
insert into ids select 'b2', pg_temp.dpo($$select (api.open_breach(now() - interval '10 minutes', 'Second incident', array['contact'], 2, 0))->>'id'$$);
select pg_temp.dpo(format($$select (api.add_breach_affected(%L, array['NA-27-BR0001', 'NA-27-BR0002']))->>'new'$$, pg_temp.id('b2')));
select pg_temp.dpo(format($$select (api.set_breach_notice(%L, %L::jsonb))->>'saved'$$, pg_temp.id('b2'),
  jsonb_build_object('en', jsonb_build_object('what_happened', 'a', 'consequences', 'b', 'what_we_did', 'c', 'what_to_do', 'd', 'contact', 'e'))));
insert into ids select 'q2', pg_temp.queue('b2', pg_temp.items(pg_temp.item(1, 'en'), pg_temp.item(2, 'hi')));
select is(pg_temp.field(pg_temp.id('q2'), 'email') || '/' || pg_temp.field(pg_temp.id('q2'), 'sms'), '1/2', 'with the English SMS registered, profile 1 gets an email and an SMS and profile 2, whose notice is English only, an SMS in English');
select is((select count(*) from app.message_sends where breach_id = pg_temp.id('b2')::uuid), 3::bigint, 'three messages are queued');
select is((select told ->> 'language' from app.breach_affected where breach_id = pg_temp.id('b2')::uuid and lead_id = pg_temp.l(2)::uuid), 'en', 'a Hindi reader of an incident with English items only is told in English');
-- The first incident's email went out in an earlier run of the worker; the claim order among equal sends is by random id, so only this incident's three are waiting.
update app.message_sends set status = 'sent', sent_at = now(), provider_message_id = 'x0' where breach_id = pg_temp.id('b1')::uuid;
-- The sender claims what is due. A breach notice carries its purpose and its template to the worker.
select is(pg_temp.svc($$select jsonb_array_length(api.svc_claim_sends(2))::text$$), '2', 'the worker claims two of them');
select is((select count(*) from app.message_sends where breach_id = pg_temp.id('b2')::uuid and status = 'sending'), 2::bigint, 'which are now sending');
-- The one still queued is checked again: profile 1 asks to stop being contacted about their enquiry. A notice they are owed still goes.
insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel) values
  ('11111111-1111-4111-8111-000000000001', pg_temp.l(1)::uuid, 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'portal');
select is(pg_temp.svc($$select (api.svc_cancel_blocked_sends())->>'cancelled'$$), '0', 'a withdrawn consent does not stop a breach notice');
select is((select count(*) from app.message_sends where breach_id = pg_temp.id('b2')::uuid and status = 'queued'), 1::bigint, 'it is still waiting');
-- A new batch for each way a notice can be stopped, one at a time.
update app.message_sends set status = 'sent', sent_at = now(), cancel_code = null, provider_message_id = 'x' where breach_id = pg_temp.id('b2')::uuid and status = 'sending';
update app.message_sends set status = 'sent', sent_at = now(), provider_message_id = 'y' where breach_id = pg_temp.id('b2')::uuid and status = 'queued';
insert into ids select 'b3', pg_temp.dpo($$select (api.open_breach(now() - interval '5 minutes', 'Third incident', array['contact'], 1, 0))->>'id'$$);
select pg_temp.dpo(format($$select (api.add_breach_affected(%L, array['NA-27-BR0001']))->>'new'$$, pg_temp.id('b3')));
select pg_temp.dpo(format($$select (api.set_breach_notice(%L, %L::jsonb))->>'saved'$$, pg_temp.id('b3'),
  jsonb_build_object('en', jsonb_build_object('what_happened', 'a', 'consequences', 'b', 'what_we_did', 'c', 'what_to_do', 'd', 'contact', 'e'))));
select pg_temp.queue('b3', pg_temp.items(pg_temp.item(1, 'en')));
create function pg_temp.requeue() returns void language sql as $$ update app.message_sends set status = 'queued', cancel_code = null where breach_id = pg_temp.id('b3')::uuid $$;
select is((select count(*) from app.message_sends where breach_id = pg_temp.id('b3')::uuid and status = 'queued'), 2::bigint, 'an email and an SMS are waiting');
update app.leads set email_bidx = 'e-1-new' where id = pg_temp.l(1)::uuid;
select pg_temp.svc($$select api.svc_cancel_blocked_sends()::text$$);
select is((select cancel_code from app.message_sends where breach_id = pg_temp.id('b3')::uuid and channel = 'email'), 'contact_changed', 'an address that changed since the notice was queued stops it: it is not the address the notice was queued for');
select is((select status from app.message_sends where breach_id = pg_temp.id('b3')::uuid and channel = 'sms'), 'queued', 'the SMS, to the same number, still goes');
update app.leads set email_bidx = 'e-1' where id = pg_temp.l(1)::uuid;
update app.templates set dlt_template_id = null where system_use = 'breach_notice' and channel = 'sms' and language = 'en';
select pg_temp.svc($$select api.svc_cancel_blocked_sends()::text$$);
select is((select cancel_code from app.message_sends where breach_id = pg_temp.id('b3')::uuid and channel = 'sms'), 'template_unregistered', 'an SMS template that lost its registration stops the SMS');
select pg_temp.requeue();
update app.templates set active = false where system_use = 'breach_notice' and channel = 'email' and language = 'en';
select pg_temp.svc($$select api.svc_cancel_blocked_sends()::text$$);
select is((select cancel_code from app.message_sends where breach_id = pg_temp.id('b3')::uuid and channel = 'email'), 'template_unavailable', 'a template that was switched off stops the email');
update app.templates set active = true where system_use = 'breach_notice' and channel = 'email' and language = 'en';
select pg_temp.requeue();
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.l(1)::uuid;
select pg_temp.svc($$select api.svc_cancel_blocked_sends()::text$$);
select is((select string_agg(cancel_code, ',') from app.message_sends where breach_id = pg_temp.id('b3')::uuid), 'lead_unavailable,lead_unavailable', 'a profile held for erasure since is not written to, by either channel');
select is(pg_temp.dpo(format($$select (api.get_breach(%L))->'sends'->'not_sent'->>'lead_unavailable'$$, pg_temp.id('b3'))), '2', 'and the incident page says why those two did not go');
update app.leads set erasure_state = 'none', restricted_at = null where id = pg_temp.l(1)::uuid;

-- ---- E. the portal banner -----------------------------------------------------------------------------------------------------------
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select jsonb_array_length(api.my_breach_notices())::text$$), '3', 'the holder of profile 1 sees the three incidents it was told about');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.my_breach_notices())->0->'items'->>'contact'$$), 'e', 'with the five items it was told, newest first');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (select string_agg(n ->> 'language', ',' order by n ->> 'notified_at' desc) from jsonb_array_elements(api.my_breach_notices()) n)$$), 'en,en,en', 'each in the language it was told in');
-- The sealed address is the fixture text e-1. A random id can hold the same three characters (...8e-1f...), so the address must not follow a hex digit.
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.my_breach_notices())::text ~ 'p-1|[^0-9a-f]e-1|98xxxxxx'$$), 'false', 'it names no number or address');
-- Profile 4 is held for erasure: a row that says it was told is not shown.
insert into app.breach_affected (tenant_id, breach_id, lead_id, notified_at, channels, told)
values ('11111111-1111-4111-8111-000000000001', pg_temp.id('b1')::uuid, pg_temp.l(4)::uuid, now(), array['portal'], '{"reference":"BR-X","language":"en","items":{}}'::jsonb);
select is(pg_temp.val('55555555-5555-4555-8555-000000000002', 'aal1', $$select jsonb_array_length(api.my_breach_notices())::text$$), '0', 'the holder of a profile held for erasure sees no banner');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select jsonb_array_length(api.my_breach_notices())::text$$), '0', 'a member of staff, who holds no profile, sees none');
select is(pg_temp.val(null, null, $$select api.my_breach_notices()::text$$), 'error:42501', 'and a call with no sign-in is refused');

select * from finish();
rollback;
