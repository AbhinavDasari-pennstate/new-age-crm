-- R1 gate, plan/followups.md "From R1-M12 build" item 11: a person who withdrew "Contact me about my enquiry" (counselling_contact) is not called.
-- The staff Call and Reveal actions are api.read_contact (the everyday read: a counsellor on their own lead, a team leader on the team's, a
-- tele-caller's phone) and api.reveal (the director, the administrator, the DPO and a team leader, with a reason). Both refuse with the code
-- contact_withdrawn while the LATEST counselling_contact row of the profile is a withdrawal (the ledger's own rule: the latest row per profile
-- and purpose, by seq, decides, as app.consent_in_force and app.send_block_reason read it), and write an access_denied row, never a read row.
--   A. app.consent_withdrawn_at: the one question both ask, and the two screens' field (api.get_lead, api.my_day) built on it.
--   B. api.read_contact: withdrawn refuses (every field), re-given allows, another purpose withdrawn does not refuse, no row at all does not refuse.
--   C. api.reveal: the same four cases, and a refusal is not counted against the daily limit.
--   D. the person gives consent again: Call and Reveal come back on the next request.
--   E. one person, two profiles: after a merge the ledger is read over the whole family (app.privacy_family), so a withdrawal written on the
--      duplicate (the web enquiry, the account link) refuses the survivor too, whether it came before or after the merge.
begin;
select plan(60);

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
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;
create function pg_temp.contact(p_sub uuid, p_aal text, p_field text, p_lead text) returns text
language sql as $fn$
  select pg_temp.val(p_sub, p_aal, format($$select granted::text || ':' || code || ':' || coalesce(encode(ciphertext, 'hex'), '') from api.read_contact(%L, %L::uuid)$$, p_field, p_lead))
$fn$;
create function pg_temp.reveal(p_sub uuid, p_aal text, p_field text, p_lead text, p_reason text) returns text
language sql as $fn$
  select pg_temp.val(p_sub, p_aal, format($$select granted::text || ':' || code || ':' || coalesce(encode(ciphertext, 'hex'), '') from api.reveal(%L, %L::uuid, %L)$$, p_field, p_lead, p_reason))
$fn$;

-- Staff: 01 director, 02 administrator, 04 team A leader, 05 and 06 team A counsellors.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@cw.invalid'), ('44444444-4444-4444-8444-000000000002', 'adm@cw.invalid'),
  ('44444444-4444-4444-8444-000000000004', 'tla@cw.invalid'), ('44444444-4444-4444-8444-000000000005', 'cns1@cw.invalid'),
  ('44444444-4444-4444-8444-000000000006', 'cns2@cw.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Tl A'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns One'),
  ('44444444-4444-4444-8444-000000000006', '11111111-1111-4111-8111-000000000001', 'Cns Two');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid, '{}', '{}'
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null),
  ('44444444-4444-4444-8444-000000000002', 'ADM', null),
  ('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000006', 'CNS', '22222222-2222-4222-8222-000000000001')
) as v(sid, role, team);
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open'),
  ('11111111-1111-4111-8111-000000000001', 'lost', 'Lost', 'Lost', 30, 'closed');

-- Counsellor 05's leads. 7 and 8 are one person twice, 9 and 10 another (section E: the walk-in survivor 7 or 9 has nothing on the ledger, the web
-- enquiry 8 or 10 gave counselling). 1 withdrew counselling. 2 gave counselling and withdrew two other purposes. 3 withdrew counselling and gave it again.
-- 4 has nothing on the ledger at all (an import, a walk-in). 5 withdrew counselling (the one the test turns back on). 6 withdrew counselling,
-- and a LATER row on the ledger is another purpose being given: the latest row of its own purpose still decides.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, owner_id, team_id, stage, interested_programme_ids, dob_declared) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-CW0001', 'Asha', '98xxxxxx01', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-01-01'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-CW0002', 'Bhavna', '98xxxxxx02', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2001-01-01'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-CW0003', 'Chirag', '98xxxxxx03', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2002-01-01'),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-CW0004', 'Deepa', '98xxxxxx04', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2003-01-01'),
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-CW0005', 'Esha', '98xxxxxx05', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-05-05'),
  ('77777777-7777-4777-8777-000000000006', '11111111-1111-4111-8111-000000000001', 'NA-27-CW0006', 'Farhan', '98xxxxxx06', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-06-06'),
  ('77777777-7777-4777-8777-000000000007', '11111111-1111-4111-8111-000000000001', 'NA-27-CW0007', 'Gita', '98xxxxxx07', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-07-07'),
  ('77777777-7777-4777-8777-000000000008', '11111111-1111-4111-8111-000000000001', 'NA-27-CW0008', 'Gita', '98xxxxxx07', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-07-07'),
  ('77777777-7777-4777-8777-000000000009', '11111111-1111-4111-8111-000000000001', 'NA-27-CW0009', 'Hari', '98xxxxxx09', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-09-09'),
  ('77777777-7777-4777-8777-000000000010', '11111111-1111-4111-8111-000000000001', 'NA-27-CW0010', 'Hari', '98xxxxxx09', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-09-09');
insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc, alt_phone_enc)
select ('77777777-7777-4777-8777-00000000000' || n)::uuid, '11111111-1111-4111-8111-000000000001', decode('a' || n || 'a' || n || 'a' || n || 'a' || n || 'a' || n || 'a' || n || 'a' || n || 'a' || n, 'hex'),
       decode('e' || n || 'e' || n || 'e' || n || 'e' || n, 'hex'), decode('b' || n || 'b' || n || 'b' || n || 'b' || n, 'hex')
from generate_series(1, 6) n;
-- The survivors of section E have contact of their own; the duplicates do not need any.
insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc, alt_phone_enc)
select v.id::uuid, '11111111-1111-4111-8111-000000000001', decode(v.phone, 'hex'), decode('e0e0e0e0', 'hex'), decode('b0b0b0b0', 'hex')
from (values ('77777777-7777-4777-8777-000000000007', 'a7a7a7a7a7a7a7a7'), ('77777777-7777-4777-8777-000000000009', 'a9a9a9a9a9a9a9a9')) v(id, phone);

insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"application_processing","label":"l","detail":"d","required":false},{"purpose":"marketing_whatsapp","label":"l","detail":"d","required":false},{"purpose":"marketing_sms","label":"l","detail":"d","required":false}]}');
-- One row on the ledger: given (true) or withdrawn (false). The ledger is ordered by seq, so rows written in one statement still have an order.
create function pg_temp.consent(p_lead int, p_purpose text, p_given boolean) returns void language sql as $fn$
  insert into app.consents (tenant_id, lead_id, purpose, given_at, withdrawn_at, notice_id, channel)
  values ('11111111-1111-4111-8111-000000000001', ('77777777-7777-4777-8777-' || lpad(p_lead::text, 12, '0'))::uuid, p_purpose, case when p_given then now() end, case when not p_given then now() end, 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'portal')
$fn$;
select pg_temp.consent(1, 'counselling_contact', true);
select pg_temp.consent(1, 'counselling_contact', false);
select pg_temp.consent(2, 'counselling_contact', true);
select pg_temp.consent(2, 'marketing_sms', true);
select pg_temp.consent(2, 'marketing_sms', false);
select pg_temp.consent(2, 'application_processing', true);
select pg_temp.consent(2, 'application_processing', false);
select pg_temp.consent(3, 'counselling_contact', true);
select pg_temp.consent(3, 'counselling_contact', false);
select pg_temp.consent(3, 'counselling_contact', true);
select pg_temp.consent(5, 'counselling_contact', true);
select pg_temp.consent(5, 'counselling_contact', false);
select pg_temp.consent(6, 'counselling_contact', true);
select pg_temp.consent(6, 'counselling_contact', false);
select pg_temp.consent(6, 'marketing_whatsapp', true);

-- Two follow-ups that are overdue, so leads 1, 3 and 4 are on counsellor 05's My Day.
insert into app.tasks (tenant_id, lead_id, due_at, assignee_id, status)
select '11111111-1111-4111-8111-000000000001', ('77777777-7777-4777-8777-00000000000' || n)::uuid, now() - interval '2 hours', '44444444-4444-4444-8444-000000000005', 'open'
from unnest(array[1, 3, 4]) n;
-- The survivors of section E are on My Day too.
insert into app.tasks (tenant_id, lead_id, due_at, assignee_id, status)
select '11111111-1111-4111-8111-000000000001', n::uuid, now() - interval '2 hours', '44444444-4444-4444-8444-000000000005', 'open'
from unnest(array['77777777-7777-4777-8777-000000000007', '77777777-7777-4777-8777-000000000009']) n;

create temp table counts as select
  (select count(*) from app.audit_log where action = 'privileged_read') as priv,
  (select count(*) from app.audit_log where action = 'reveal') as revealed,
  (select count(*) from app.audit_log where action = 'access_denied') as denied;

-- ---- A. the one question ----------------------------------------------------------------------------------------------------------------
select is(app.consent_withdrawn_at('77777777-7777-4777-8777-000000000001', 'counselling_contact') is not null, true, 'a profile whose latest counselling row is a withdrawal has a withdrawal date');
select is(app.consent_withdrawn_at('77777777-7777-4777-8777-000000000001', 'counselling_contact'),
          (select c.withdrawn_at from app.consents c where c.lead_id = '77777777-7777-4777-8777-000000000001' and c.withdrawn_at is not null),
          'and it is the date of that withdrawal');
select is(app.consent_withdrawn_at('77777777-7777-4777-8777-000000000003', 'counselling_contact'), null::timestamptz, 'given again after a withdrawal: no withdrawal date, the latest row is a given one');
select is(app.consent_withdrawn_at('77777777-7777-4777-8777-000000000004', 'counselling_contact'), null::timestamptz, 'nothing on the ledger: no withdrawal date');
select is(app.consent_withdrawn_at('77777777-7777-4777-8777-000000000002', 'counselling_contact'), null::timestamptz, 'another purpose withdrawn does not make the counselling contact withdrawn');
select is(app.consent_withdrawn_at('77777777-7777-4777-8777-000000000002', 'marketing_sms') is not null, true, 'it is per purpose: the purpose that was withdrawn says so');
select is(app.consent_withdrawn_at('77777777-7777-4777-8777-000000000006', 'counselling_contact') is not null, true, 'a later row of another purpose does not turn counselling back on');
select is_empty(
  $$ select c.lead_id, c.purpose from (select distinct lead_id, purpose from app.consents) c
     where app.consent_withdrawn_at(c.lead_id, c.purpose) is not null and app.consent_in_force(c.lead_id, c.purpose) $$,
  'a withdrawal date and a consent in force never go together: the helper reads the ledger as app.consent_in_force does');
select is(
  (select count(*) from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname = 'consent_withdrawn_at'
     and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))),
  0::bigint, 'no client role can execute it');

-- The two screens' field.
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select api.get_lead('77777777-7777-4777-8777-000000000001') ->> 'contact_withdrawn_at'$$)::timestamptz,
          (select c.withdrawn_at from app.consents c where c.lead_id = '77777777-7777-4777-8777-000000000001' and c.withdrawn_at is not null),
          'the lead record carries the date of the withdrawal');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.get_lead('77777777-7777-4777-8777-000000000003')) ? 'contact_withdrawn_at' and (api.get_lead('77777777-7777-4777-8777-000000000003') ->> 'contact_withdrawn_at') is null$$),
          'true', 'and a null for a person who gave consent again (the key is always there)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.get_lead('77777777-7777-4777-8777-000000000004') ->> 'contact_withdrawn_at') is null$$), 'true', 'and for a person with nothing on the ledger');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.get_lead('77777777-7777-4777-8777-000000000002') ->> 'contact_withdrawn_at') is null$$), 'true', 'and for one who withdrew another purpose');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select api.get_lead('77777777-7777-4777-8777-000000000001') is null$$), 'true', 'a colleague who may not read the lead still gets nothing (the record is null, the date is not offered)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select r ->> 'contact_withdrawn_at' from jsonb_array_elements(api.my_day() -> 'rows') r where r ->> 'enquiry_ref' = 'NA-27-CW0001'$$)::timestamptz,
          (select c.withdrawn_at from app.consents c where c.lead_id = '77777777-7777-4777-8777-000000000001' and c.withdrawn_at is not null),
          'My Day carries the date on the row of the person who withdrew');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*) from jsonb_array_elements(api.my_day() -> 'rows') r where r ? 'contact_withdrawn_at' and r ->> 'contact_withdrawn_at' is null and r ->> 'enquiry_ref' in ('NA-27-CW0003', 'NA-27-CW0004')$$),
          '2', 'and a null on the rows of the one who gave consent again and the one with nothing on the ledger');

-- ---- B. api.read_contact: the everyday read ----------------------------------------------------------------------------------------------
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001'), 'false:contact_withdrawn:', 'read_contact refuses the phone of a person who withdrew, to the counsellor who owns the lead');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'email', '77777777-7777-4777-8777-000000000001'), 'false:contact_withdrawn:', 'and the email');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'alt_phone', '77777777-7777-4777-8777-000000000001'), 'false:contact_withdrawn:', 'and the alternate phone');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000004', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001'), 'false:contact_withdrawn:', 'and to the team leader');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000006'), 'false:contact_withdrawn:', 'a later row of another purpose does not lift it');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000006', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001'), 'false:no_access:', 'a colleague out of scope gets no_access, never the withdrawal (the scope is checked first)');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000003'), 'true:ok:a3a3a3a3a3a3a3a3', 'given again after a withdrawal: the phone is read');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000002'), 'true:ok:a2a2a2a2a2a2a2a2', 'another purpose withdrawn: the phone is read');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000004'), 'true:ok:a4a4a4a4a4a4a4a4', 'nothing on the ledger: the phone is read (no row is not a withdrawal)');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'contact_read' and detail ->> 'code' = 'contact_withdrawn'), 5::bigint, 'five refusals wrote five access_denied rows that name the code');
select is((select count(*) from app.audit_log where action = 'privileged_read') - (select priv from counts), 3::bigint, 'and only the three reads that were allowed wrote a privileged_read row');

-- ---- C. api.reveal: with a reason ---------------------------------------------------------------------------------------------------------
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000002', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'the person rang the front desk'), 'false:contact_withdrawn:', 'reveal refuses the phone of a person who withdrew, to the administrator');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'email', '77777777-7777-4777-8777-000000000001', 'sending the prospectus by hand'), 'false:contact_withdrawn:', 'and the email, to the director');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000004', 'aal2', 'alt_phone', '77777777-7777-4777-8777-000000000001', 'father asked us to use this number'), 'false:contact_withdrawn:', 'and the alternate phone, to a team leader');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000002', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'x'), 'false:contact_withdrawn:', 'the withdrawal is the answer even before a reason is given');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000002', 'aal2', 'phone', '77777777-7777-4777-8777-000000000006', 'the person rang the front desk'), 'false:contact_withdrawn:', 'a later row of another purpose does not lift it');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000002', 'aal2', 'phone', '77777777-7777-4777-8777-000000000003', 'the person rang the front desk'), 'true:ok:a3a3a3a3a3a3a3a3', 'given again after a withdrawal: the phone is revealed');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000002', 'aal2', 'phone', '77777777-7777-4777-8777-000000000002', 'the person rang the front desk'), 'true:ok:a2a2a2a2a2a2a2a2', 'another purpose withdrawn: the phone is revealed');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000002', 'aal2', 'phone', '77777777-7777-4777-8777-000000000004', 'the person rang the front desk'), 'true:ok:a4a4a4a4a4a4a4a4', 'nothing on the ledger: the phone is revealed');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'reveal' and detail ->> 'code' = 'contact_withdrawn'), 5::bigint, 'five refusals wrote five access_denied rows that name the code');
select is((select count(*) from app.audit_log where action = 'reveal') - (select revealed from counts), 3::bigint, 'and only the three reveals that were allowed wrote a reveal row, so a refusal is not counted against the daily limit');
select is((select count(*) from app.audit_log a where a.action = 'access_denied' and a::text ~* 'rang the front desk|prospectus|father asked'), 0::bigint, 'a refusal keeps nothing the caller typed');

-- ---- D. the person gives consent again ---------------------------------------------------------------------------------------------------
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000005'), 'false:contact_withdrawn:', 'lead 5 withdrew: read_contact refuses');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000002', 'aal2', 'phone', '77777777-7777-4777-8777-000000000005', 'the person rang the front desk'), 'false:contact_withdrawn:', 'and reveal refuses');
select pg_temp.consent(5, 'counselling_contact', true);
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000005'), 'true:ok:a5a5a5a5a5a5a5a5', 'a fresh consent on the ledger: read_contact allows again');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000002', 'aal2', 'phone', '77777777-7777-4777-8777-000000000005', 'the person rang the front desk'), 'true:ok:a5a5a5a5a5a5a5a5', 'and reveal');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.get_lead('77777777-7777-4777-8777-000000000005') ->> 'contact_withdrawn_at') is null$$), 'true', 'and the record no longer carries the date');
select pg_temp.consent(5, 'counselling_contact', false);
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000005'), 'false:contact_withdrawn:', 'withdrawn once more: refused once more');

-- ---- E. one person, two profiles ---------------------------------------------------------------------------------------------------------
-- The walk-in lead (7) and the web enquiry (8) are the same person; the director merges the enquiry into the walk-in. The enquiry has the account
-- link, so the person's Privacy and consent page lists it, and that is where the withdrawal is written: under the duplicate, never the survivor.
select pg_temp.consent(8, 'counselling_contact', true);
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000007', '77777777-7777-4777-8777-000000000008', '{}'::jsonb))->>'merged'$$), 'true', 'the director merges the web enquiry (8) into the walk-in lead (7)');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000007'), 'true:ok:a7a7a7a7a7a7a7a7', 'the family gave counselling (on the duplicate): the survivor''s phone is read');
select pg_temp.consent(8, 'counselling_contact', false);
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000007'), 'false:contact_withdrawn:', 'merge, then the person withdraws on the duplicate: read_contact refuses the survivor');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000002', 'aal2', 'phone', '77777777-7777-4777-8777-000000000007', 'the person rang the front desk'), 'false:contact_withdrawn:', 'and reveal refuses the survivor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select api.get_lead('77777777-7777-4777-8777-000000000007') ->> 'contact_withdrawn_at'$$)::timestamptz,
          (select c.withdrawn_at from app.consents c where c.lead_id = '77777777-7777-4777-8777-000000000008' and c.withdrawn_at is not null),
          'the survivor''s record carries the date of the withdrawal written under the duplicate');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select r ->> 'contact_withdrawn_at' from jsonb_array_elements(api.my_day() -> 'rows') r where r ->> 'enquiry_ref' = 'NA-27-CW0007'$$)::timestamptz,
          (select c.withdrawn_at from app.consents c where c.lead_id = '77777777-7777-4777-8777-000000000008' and c.withdrawn_at is not null),
          'and so does the survivor''s row on My Day');
select pg_temp.consent(7, 'counselling_contact', true);
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000007'), 'true:ok:a7a7a7a7a7a7a7a7', 'a fresh consent given on the survivor is the latest row of the family: read_contact allows again');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000002', 'aal2', 'phone', '77777777-7777-4777-8777-000000000007', 'the person rang the front desk'), 'true:ok:a7a7a7a7a7a7a7a7', 'and reveal');

-- The other order: the enquiry (10) gave and withdrew before the director merged it into the walk-in lead (9).
select pg_temp.consent(10, 'counselling_contact', true);
select pg_temp.consent(10, 'counselling_contact', false);
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000009'), 'true:ok:a9a9a9a9a9a9a9a9', 'before the merge the walk-in lead (9) is a profile of its own: its phone is read');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000009', '77777777-7777-4777-8777-000000000010', '{}'::jsonb))->>'merged'$$), 'true', 'the director merges the withdrawn enquiry (10) into it');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000009'), 'false:contact_withdrawn:', 'withdrawn first, merged after: read_contact refuses the survivor');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000002', 'aal2', 'phone', '77777777-7777-4777-8777-000000000009', 'the person rang the front desk'), 'false:contact_withdrawn:', 'and reveal refuses the survivor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select api.get_lead('77777777-7777-4777-8777-000000000009') ->> 'contact_withdrawn_at'$$)::timestamptz,
          (select c.withdrawn_at from app.consents c where c.lead_id = '77777777-7777-4777-8777-000000000010' and c.withdrawn_at is not null),
          'the survivor''s record carries the date of the withdrawal');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select r ->> 'contact_withdrawn_at' from jsonb_array_elements(api.my_day() -> 'rows') r where r ->> 'enquiry_ref' = 'NA-27-CW0009'$$)::timestamptz,
          (select c.withdrawn_at from app.consents c where c.lead_id = '77777777-7777-4777-8777-000000000010' and c.withdrawn_at is not null),
          'and so does its row on My Day');

-- ---- the refusals that were there before still come first -------------------------------------------------------------------------------
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal1', 'phone', '77777777-7777-4777-8777-000000000001'), 'false:mfa_required:', 'no second factor: mfa_required, the withdrawal is not read for them');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'the person rang the front desk'), 'false:not_permitted:', 'a counsellor has no right to reveal: not_permitted, as before');

select * from finish();
rollback;
