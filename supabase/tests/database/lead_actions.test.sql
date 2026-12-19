-- R1-M8, work on a lead (blueprint 7.6 to 7.9): add a lead, log a call, schedule and finish a follow-up, change the stage with a
-- sub-reason, assign, edit. Each is an api function; each runs under the caller's policies, and each leaves a line on the timeline
-- and a row in audit_log. A refusal is returned with a code and written to audit_log; a minor writes nothing at all.
begin;
select plan(123);

-- Call a statement that returns one value as an authenticated user. Nothing is undone: a later check may read what an earlier one wrote.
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

-- The refs one caller gets back from the list, sorted, or 'none'.
create function pg_temp.refs(p_sub uuid, p_aal text, p_filters text default '{}') returns text
language sql as $fn$
  select pg_temp.val(p_sub, p_aal, format($$select coalesce(string_agg(enquiry_ref, ',' order by enquiry_ref), 'none') from api.search_leads(%L::jsonb, 100, 0)$$, p_filters))
$fn$;

-- One college. Staff: 01 director, 02 administrator, 03 DPO, 04 team A leader, 05 and 06 team A counsellors, 07 team A
-- tele-caller (queue: stage new, programme 1), 08 leadership viewer, 09 team B leader, 10 team B counsellor.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@scope.invalid'), ('44444444-4444-4444-8444-000000000002', 'adm@scope.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'dpo@scope.invalid'), ('44444444-4444-4444-8444-000000000004', 'tla@scope.invalid'),
  ('44444444-4444-4444-8444-000000000005', 'cns1@scope.invalid'), ('44444444-4444-4444-8444-000000000006', 'cns2@scope.invalid'),
  ('44444444-4444-4444-8444-000000000007', 'tc@scope.invalid'), ('44444444-4444-4444-8444-000000000008', 'ldr@scope.invalid'),
  ('44444444-4444-4444-8444-000000000009', 'tlb@scope.invalid'), ('44444444-4444-4444-8444-000000000010', 'cnsb@scope.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'apl@scope.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.programmes (id, tenant_id, name, level) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc Computing', 'UG'),
  ('33333333-3333-4333-8333-000000000002', '11111111-1111-4111-8111-000000000001', 'MSc Data', 'PG');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000001', 'Team B');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Tl A'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns One'),
  ('44444444-4444-4444-8444-000000000006', '11111111-1111-4111-8111-000000000001', 'Cns Two'),
  ('44444444-4444-4444-8444-000000000007', '11111111-1111-4111-8111-000000000001', 'Tc'),
  ('44444444-4444-4444-8444-000000000008', '11111111-1111-4111-8111-000000000001', 'Ldr'),
  ('44444444-4444-4444-8444-000000000009', '11111111-1111-4111-8111-000000000001', 'Tl B'),
  ('44444444-4444-4444-8444-000000000010', '11111111-1111-4111-8111-000000000001', 'Cns B');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid, v.progs, v.stages
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null, '{}'::uuid[], '{}'::text[]),
  ('44444444-4444-4444-8444-000000000002', 'ADM', null, '{}', '{}'),
  ('44444444-4444-4444-8444-000000000003', 'DPO', null, '{}', '{}'),
  ('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000006', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000007', 'TC', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], array['new']),
  ('44444444-4444-4444-8444-000000000008', 'LDR', null, '{}', '{}'),
  ('44444444-4444-4444-8444-000000000009', 'TL', '22222222-2222-4222-8222-000000000002', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000010', 'CNS', '22222222-2222-4222-8222-000000000002', '{}', '{}')
) as v(sid, role, team, progs, stages);
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self');

select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.seed_default_stages())->>'seeded'$$), 'true', 'the administrator seeds the standard stages');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.seed_default_stages())->>'code'$$), 'already_has_stages', 'a second seed changes nothing');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.seed_default_stages())->>'code'$$), 'not_permitted', 'and a counsellor cannot seed at all');

-- Leads: 1 and 2 are team A counsellors', 3 is team B's, 4 is unassigned (team A, a tele-caller's queue), 5 is the team A leader's own.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, owner_id, team_id, stage, interested_programme_ids, dob_declared, created_at) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-LA0001', 'Asha', 'Rao', '98xxxxxx01', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', now() - interval '3 days'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-LA0002', 'Bhavna', 'Iyer', '98xxxxxx02', '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2002-02-02', now() - interval '3 days'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-LA0003', 'Chirag', 'Shah', '99xxxxxx03', '44444444-4444-4444-8444-000000000010', '22222222-2222-4222-8222-000000000002', 'new', array['33333333-3333-4333-8333-000000000002']::uuid[], '2003-03-03', now() - interval '3 days'),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-LA0004', 'Deepa', 'Nair', '97xxxxxx04', null, '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2004-04-04', now() - interval '3 days'),
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-LA0005', 'Esha', 'Gupta', '96xxxxxx05', '44444444-4444-4444-8444-000000000004', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2000-05-05', now() - interval '3 days');

-- ---- adding a lead (blueprint 7.0: the date of birth comes first) ----------------------------------------------------------
create temp table audit_before as select count(*) as n from app.audit_log;
select is(
  pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.create_lead('88888888-8888-4888-8888-000000000001', 'Gita', 'Menon', '1999-09-09', decode('0a0b0c0d', 'hex'), 'bidx-phone-1', '98xxxxxx99', decode('0e0f1011', 'hex'), 'bidx-email-1', 'g***@m***.com', 'Kerala', 'Kochi', array['33333333-3333-4333-8333-000000000001']::uuid[], 'walk-in', true))->>'created'$$),
  'true', 'a counsellor adds an adult lead'
);
select is((select owner_id::text || '|' || team_id::text || '|' || stage || '|' || phone_masked || '|' || phone_bidx from app.leads where id = '88888888-8888-4888-8888-000000000001'), '44444444-4444-4444-8444-000000000005|22222222-2222-4222-8222-000000000001|new|98xxxxxx99|bidx-phone-1', 'it is theirs, in their team, at the first stage, with the masked phone and the blind index stored');
select is((select encode(phone_enc, 'hex') || '|' || encode(email_enc, 'hex') from app.lead_contact where lead_id = '88888888-8888-4888-8888-000000000001'), '0a0b0c0d|0e0f1011', 'the contact is stored as the ciphertext the application sent');
select is((select count(*) from app.leads where id = '88888888-8888-4888-8888-000000000001' and enquiry_ref ~ '^NA-[0-9]{2}-[0-9]{6}$' and marketing_blocked), 1::bigint, 'it got a readable reference, and marketing is blocked until consent');
select is((select count(*) from app.interactions where lead_id = '88888888-8888-4888-8888-000000000001' and kind = 'created' and actor_id = '44444444-4444-4444-8444-000000000005'), 1::bigint, 'the timeline starts with a created line');
select is((select count(*) from app.audit_log where table_name = 'leads' and row_id = '88888888-8888-4888-8888-000000000001' and action = 'insert'), 1::bigint, 'and the audit log has the insert');
select is((select count(*) from app.audit_log a where a::text ~* '(0a0b0c0d|0e0f1011|bidx-phone-1|98xxxxxx99)'), 0::bigint, 'and no audit row carries the ciphertext, the index or the masked phone');
select is((select count(*) from app.audit_log where table_name = 'lead_contact' and row_id = '88888888-8888-4888-8888-000000000001'), 1::bigint, 'the contact write is audited by name of column only');

-- The adult path only. A minor, or no date at all, writes nothing, not even an audit row.
update audit_before set n = (select count(*) from app.audit_log);
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select (api.create_lead(gen_random_uuid(), 'Kid', null, %L::date, decode('0a', 'hex'), 'b1', '98xxxxxx11', null, null, null, null, null, '{}'::uuid[], 'walk-in', true))->>'code'$$, (current_date - interval '17 years 364 days')::date)), 'minor', 'a date of birth one day short of eighteen: minor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.create_lead(gen_random_uuid(), 'Kid', null, null, decode('0a', 'hex'), 'b1', '98xxxxxx11', null, null, null, null, null, '{}'::uuid[], 'walk-in', true))->>'code'$$), 'minor', 'no date of birth: treated as a minor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.create_lead(gen_random_uuid(), 'Kid', null, '2012-05-05', decode('0a', 'hex'), 'b1', '98xxxxxx11', null, null, null, null, null, '{}'::uuid[], 'walk-in', true))->>'created'$$), 'false', 'a twelve year old: not created');
select is((select count(*) from app.audit_log) - (select n from audit_before), 0::bigint, 'three refusals of minors wrote no audit row');
select is((select count(*) from app.leads where first_name = 'Kid'), 0::bigint, 'and no lead');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select (api.create_lead(gen_random_uuid(), 'Eighteen', null, %L::date, decode('0a', 'hex'), 'b18', '98xxxxxx18', null, null, null, null, null, '{}'::uuid[], 'walk-in', true))->>'created'$$, (current_date - interval '18 years')::date)), 'true', 'someone who turns eighteen today is an adult');

select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.create_lead(gen_random_uuid(), 'No', 'Contact', '1999-09-09', null, null, null, null, null, null, null, null, '{}'::uuid[], 'walk-in', true))->>'code'$$), 'contact_required', 'a lead needs a phone or an email');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.create_lead(gen_random_uuid(), '  ', null, '1999-09-09', decode('0a', 'hex'), 'bn', '98xxxxxx12', null, null, null, null, null, '{}'::uuid[], 'walk-in', true))->>'code'$$), 'name_required', 'and a name');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.create_lead(gen_random_uuid(), 'Half', null, '1999-09-09', decode('0a', 'hex'), null, null, null, null, null, null, null, '{}'::uuid[], 'walk-in', true))->>'created'$$), 'error:22023', 'contact parts arrive together: a ciphertext without its index and mask is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.create_lead(gen_random_uuid(), 'Plain', null, '1999-09-09', decode('0a', 'hex'), 'bp', '9876543210', null, null, null, null, null, '{}'::uuid[], 'walk-in', true))->>'created'$$), 'error:23514', 'a phone number cannot be stored where the masked copy goes (R1-M4 follow-up 7)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.create_lead(gen_random_uuid(), 'Plain', null, '1999-09-09', null, null, null, decode('0a', 'hex'), 'be', 'plain@example.com', null, null, '{}'::uuid[], 'walk-in', true))->>'created'$$), 'error:23514', 'nor an email address');
select is((select count(*) from app.leads where first_name in ('Half', 'Plain')), 0::bigint, 'the refused rows are not left behind');

select is(pg_temp.val('44444444-4444-4444-8444-000000000008', 'aal2', $$select (api.create_lead(gen_random_uuid(), 'Leader', null, '1999-09-09', decode('0a', 'hex'), 'bl', '98xxxxxx13', null, null, null, null, null, '{}'::uuid[], 'walk-in', true))->>'code'$$), 'not_permitted', 'a leadership viewer cannot add a lead');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal1', $$select (api.create_lead(gen_random_uuid(), 'Aal', null, '1999-09-09', decode('0a', 'hex'), 'ba', '98xxxxxx14', null, null, null, null, null, '{}'::uuid[], 'walk-in', true))->>'code'$$), 'mfa_required', 'nor can anyone without a second factor');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'lead_create'), 2::bigint, 'both refusals are in the audit log');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.create_lead('88888888-8888-4888-8888-000000000002', 'Hema', null, '1999-09-09', decode('1a1b', 'hex'), 'bidx-phone-2', '98xxxxxx22', null, null, null, null, null, '{}'::uuid[], 'import', false))->>'created'$$), 'true', 'the director adds a lead and defers its assignment');
select is((select (owner_id is null)::text from app.leads where id = '88888888-8888-4888-8888-000000000002'), 'true', 'it waits for the assignment job with no owner');

-- ---- editing --------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_lead('77777777-7777-4777-8777-000000000001', '{"first_name":" Asha ","city":"Mysuru","programme_ids":["33333333-3333-4333-8333-000000000002","33333333-3333-4333-8333-0000000000ff"]}'::jsonb))->>'updated'$$), 'true', 'a counsellor corrects the name, the city and the programmes of their lead');
select is((select first_name || '|' || city || '|' || cardinality(interested_programme_ids) from app.leads where id = '77777777-7777-4777-8777-000000000001'), 'Asha|Mysuru|1', 'it is stored trimmed, and a programme that does not exist is dropped');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_lead('77777777-7777-4777-8777-000000000003', '{"first_name":"Hacked"}'::jsonb))->>'code'$$), 'no_access', 'but not the lead of another team');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_lead('77777777-7777-4777-8777-000000000001', '{"owner_id":"44444444-4444-4444-8444-000000000006","stage":"lost","team_id":null}'::jsonb))->>'updated'$$), 'true', 'a field the function does not know is ignored');
select is((select owner_id::text || '|' || stage from app.leads where id = '77777777-7777-4777-8777-000000000001'), '44444444-4444-4444-8444-000000000005|new', 'so owner and stage cannot be changed through an edit');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_lead_contact('77777777-7777-4777-8777-000000000001', decode('99887766', 'hex'), 'bidx-phone-new', '98xxxxxx77', null, null, null))->>'updated'$$), 'true', 'a counsellor changes the phone of their lead');
select is((select encode(c.phone_enc, 'hex') || '|' || l.phone_bidx || '|' || l.phone_masked from app.lead_contact c join app.leads l on l.id = c.lead_id where c.lead_id = '77777777-7777-4777-8777-000000000001'), '99887766|bidx-phone-new|98xxxxxx77', 'ciphertext, index and mask move together');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_lead_contact('77777777-7777-4777-8777-000000000001', decode('99887766', 'hex'), 'x', '9876543210', null, null, null))->>'updated'$$), 'error:23514', 'a plain number in the masked column is refused again, on update');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_lead_contact('77777777-7777-4777-8777-000000000003', decode('99887766', 'hex'), 'x', '98xxxxxx77', null, null, null))->>'code'$$), 'no_access', 'and the contact of another team''s lead cannot be changed');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.update_lead_contact('77777777-7777-4777-8777-000000000001', decode('11', 'hex'), 'x', '98xxxxxx11', null, null, null))->>'updated'$$), 'true', 'the administrator, who edits any lead, can change a contact (and still cannot read it)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000008', 'aal2', $$select (api.update_lead('77777777-7777-4777-8777-000000000001', '{"city":"x"}'::jsonb))->>'code'$$), 'no_access', 'a leadership viewer edits nothing');

-- ---- work on a lead: a call, a follow-up, a stage change --------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.log_interaction('77777777-7777-4777-8777-000000000001', 'call', 'outbound', 'connected', 120, decode('c0ffee', 'hex')))->>'logged'$$), 'true', 'a counsellor logs a call on their lead');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select kind || ':' || outcome || ':' || duration_seconds || ':' || encode(body_enc, 'hex') || ':' || actor_name from api.lead_timeline('77777777-7777-4777-8777-000000000001') where kind = 'call'$$), 'call:connected:120:c0ffee:Cns One', 'it is on the timeline, with the note as ciphertext and the name of who logged it');
select is((select count(*) from app.audit_log where table_name = 'interactions' and action = 'insert' and actor_id = '44444444-4444-4444-8444-000000000005' and row_id = (select id::text from app.interactions where lead_id = '77777777-7777-4777-8777-000000000001' and kind = 'call')), 1::bigint, 'and in the audit log');
select is((select last_activity_at is not null from app.leads where id = '77777777-7777-4777-8777-000000000001'), true, 'the lead''s last activity moved');
select is((select count(*) from app.audit_log a where a::text ~* 'c0ffee'), 0::bigint, 'the note is not in the audit log');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.log_interaction('77777777-7777-4777-8777-000000000003', 'call', 'outbound', 'connected', 5, null))->>'code'$$), 'no_access', 'a counsellor cannot log on a lead of another team');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.log_interaction('77777777-7777-4777-8777-000000000001', 'wire_transfer', null, null, null, null))->>'code'$$), 'bad_kind', 'an unknown kind of interaction is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.log_interaction('77777777-7777-4777-8777-000000000001', 'call', 'outbound', 'unreachable', 5, null))->>'logged'$$), 'error:23514', 'and an outcome the table does not know');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal1', $$select (api.log_interaction('77777777-7777-4777-8777-000000000001', 'note', null, null, null, decode('aa', 'hex')))->>'code'$$), 'mfa_required', 'without a second factor nothing is logged');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select count(*) from api.lead_timeline('77777777-7777-4777-8777-000000000001')$$), '0', 'the DPO reads no timeline');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', null, $$select count(*) from api.lead_timeline('77777777-7777-4777-8777-000000000001')$$), '0', 'nor does an applicant, whose lead it is');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select count(*) from api.lead_timeline('77777777-7777-4777-8777-000000000001')$$), '1', 'a team leader reads the timeline of a lead of their team');

select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.schedule_follow_up('77777777-7777-4777-8777-000000000001', now() + interval '2 days', decode('beef', 'hex')))->>'scheduled'$$), 'true', 'a counsellor schedules a follow-up');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select status || ':' || encode(note_enc, 'hex') || ':' || assignee_name from api.lead_follow_ups('77777777-7777-4777-8777-000000000001')$$), 'open:beef:Cns One', 'it is open, assigned to the lead''s owner, with the note as ciphertext');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select detail ->> 'state' from api.lead_timeline('77777777-7777-4777-8777-000000000001') where kind = 'follow_up'$$), 'scheduled', 'the timeline says it was scheduled');
select is((select count(*) from app.audit_log where table_name = 'tasks' and action = 'insert' and actor_id = '44444444-4444-4444-8444-000000000005'), 1::bigint, 'the audit log has the task');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.schedule_follow_up('77777777-7777-4777-8777-000000000001', now() - interval '2 days', null))->>'code'$$), 'bad_due', 'a follow-up in the past is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.schedule_follow_up('77777777-7777-4777-8777-000000000001', now() + interval '5 years', null))->>'code'$$), 'bad_due', 'and one five years away');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.schedule_follow_up('77777777-7777-4777-8777-000000000002', now() + interval '1 day', null))->>'code'$$), 'no_access', 'a counsellor cannot schedule on a colleague''s lead');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.schedule_follow_up('77777777-7777-4777-8777-000000000002', now() + interval '1 day', null, '44444444-4444-4444-8444-000000000006'))->>'scheduled'$$), 'true', 'a team leader can, for the lead of one of their counsellors');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.schedule_follow_up('77777777-7777-4777-8777-000000000002', now() + interval '1 day', null, gen_random_uuid()))->>'code'$$), 'bad_assignee', 'to a person who is not staff, no');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select (api.update_follow_up((select id from api.list_follow_ups('open') where lead_id = '77777777-7777-4777-8777-000000000001' limit 1), 'done'))->>'code'$$), 'no_access', 'a colleague cannot finish a follow-up of another counsellor''s lead');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select count(*) from api.list_follow_ups('open')$$), '1', 'a counsellor''s follow-up list holds their own leads'' tasks only');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_follow_up((select id from api.list_follow_ups('open') limit 1), 'reschedule', now() + interval '3 days'))->>'updated'$$), 'true', 'the owner moves a follow-up to another day');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_follow_up((select id from api.list_follow_ups('open') limit 1), 'reschedule', now() - interval '3 days'))->>'code'$$), 'bad_due', 'but not into the past');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_follow_up((select id from api.list_follow_ups('open') limit 1), 'done'))->>'updated'$$), 'true', 'and marks it done');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select string_agg(detail ->> 'state', ',' order by occurred_at, id) from api.lead_timeline('77777777-7777-4777-8777-000000000001') where kind = 'follow_up'$$), 'scheduled,rescheduled,done', 'the timeline holds all three');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.follow_up_summary())->>'done_today'$$), '1', 'the Follow-ups page counts it done today');
select is((select count(*) from app.audit_log where table_name = 'tasks' and action = 'update'), 2::bigint, 'and the audit log has both changes');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_follow_up((select t.id from api.lead_follow_ups('77777777-7777-4777-8777-000000000001') t limit 1), 'done'))->>'code'$$), 'no_access', 'a task that is done cannot be done again');

select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000001']::uuid[], 'contacted', 'interested'))->>'changed'$$), '1', 'a counsellor moves their lead to a stage with a sub-reason');
select is((select stage || ':' || sub_reason from app.leads where id = '77777777-7777-4777-8777-000000000001'), 'contacted:interested', 'the lead holds both');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (detail ->> 'from') || '>' || (detail ->> 'to') || ':' || (detail ->> 'sub_reason') from api.lead_timeline('77777777-7777-4777-8777-000000000001') where kind = 'stage_change'$$), 'new>contacted:interested', 'the timeline names the move and the sub-reason');
select ok((select fields @> array['stage', 'sub_reason'] from app.audit_log where table_name = 'leads' and row_id = '77777777-7777-4777-8777-000000000001' and action = 'update' order by id desc limit 1), 'the audit log names the stage and the sub-reason among the columns that changed');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000001']::uuid[], 'lost', null))->>'code'$$), 'sub_reason_required', 'a stage with sub-reasons needs one');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000001']::uuid[], 'lost', 'made_up'))->>'code'$$), 'sub_reason_required', 'and one that the stage lists');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000001']::uuid[], 'nowhere', null))->>'code'$$), 'unknown_stage', 'an unknown stage is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000001']::uuid[], 'qualified', 'whatever'))->>'changed'$$), '1', 'a stage with no sub-reasons ignores one');
select is((select stage || ':' || coalesce(sub_reason, '-') from app.leads where id = '77777777-7777-4777-8777-000000000001'), 'qualified:-', 'and clears it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000003']::uuid[], 'contacted', 'interested'))->>'code'$$), 'no_access', 'a counsellor cannot move another team''s lead');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002']::uuid[], 'contacted', 'interested'))->>'code'$$), 'bulk_not_permitted', 'and cannot change several at once');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal1', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000001']::uuid[], 'contacted', 'interested'))->>'code'$$), 'mfa_required', 'a stage change needs a second factor');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'stage_change' and detail ->> 'code' = 'mfa_required'), 1::bigint, 'and the refusal is in the audit log');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002', '77777777-7777-4777-8777-000000000003']::uuid[], 'contacted', 'call_back'))::text$$), '{"changed": 2, "skipped": 1}', 'a team leader changes the team''s leads in bulk and skips the lead of the other team');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.change_stage('{}'::uuid[], 'contacted', 'call_back'))->>'code'$$), 'bad_selection', 'an empty selection is refused');
update app.stages set active = false where code = 'qualified';
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000001']::uuid[], 'qualified', null))->>'code'$$), 'unknown_stage', 'a stage switched off cannot be moved into');

-- A tele-caller works a lead out of their queue (R1-M3 follow-up 1): the stage moves, and the move is on the timeline.
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select count(*) from api.search_leads('{"q":"deepa"}'::jsonb, 5, 0)$$), '1', 'the tele-caller has the lead in their queue');
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000004']::uuid[], 'contacted', 'comparing'))->>'changed'$$), '1', 'and moves it to contacted');
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select count(*) from api.search_leads('{"q":"deepa"}'::jsonb, 5, 0)$$), '0', 'it leaves their queue');
select is((select count(*) from app.interactions where lead_id = '77777777-7777-4777-8777-000000000004' and kind = 'stage_change' and actor_id = '44444444-4444-4444-8444-000000000007'), 1::bigint, 'and the move is on the timeline in their name');

-- ---- assignment ------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.assign_leads(array['77777777-7777-4777-8777-000000000004']::uuid[], '44444444-4444-4444-8444-000000000006'))->>'assigned'$$), '1', 'a team leader assigns a lead to a counsellor of their team');
select is((select owner_id::text || '|' || team_id::text from app.leads where id = '77777777-7777-4777-8777-000000000004'), '44444444-4444-4444-8444-000000000006|22222222-2222-4222-8222-000000000001', 'the lead has the new owner and the owner''s team');
select is((select detail ->> 'to' from app.interactions where lead_id = '77777777-7777-4777-8777-000000000004' and kind = 'assignment'), '44444444-4444-4444-8444-000000000006', 'the timeline records who got it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.assign_leads(array['77777777-7777-4777-8777-000000000003']::uuid[], '44444444-4444-4444-8444-000000000006'))->>'code'$$), 'no_access', 'a team leader cannot take a lead of the other team');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.assign_leads(array['77777777-7777-4777-8777-000000000001']::uuid[], '44444444-4444-4444-8444-000000000010'))->>'code'$$), 'no_access', 'nor give a lead of theirs to the other team');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.assign_leads(array['77777777-7777-4777-8777-000000000001']::uuid[], '44444444-4444-4444-8444-000000000007'))->>'code'$$), 'bad_owner', 'nor to someone who does not hold leads of their own, such as a tele-caller');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.assign_leads(array['77777777-7777-4777-8777-000000000001']::uuid[], '44444444-4444-4444-8444-000000000006'))->>'code'$$), 'not_permitted', 'a counsellor cannot assign');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.assign_leads(array['77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002']::uuid[], '44444444-4444-4444-8444-000000000006'))->>'assigned'$$), '1', 'a team leader assigns in bulk; the lead already theirs is left');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.assign_leads(array['77777777-7777-4777-8777-000000000003']::uuid[], '44444444-4444-4444-8444-000000000005'))->>'assigned'$$), '1', 'the director moves a lead across teams');
select is((select team_id::text from app.leads where id = '77777777-7777-4777-8777-000000000003'), '22222222-2222-4222-8222-000000000001', 'and it takes the new owner''s team');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'assign'), 3::bigint, 'the refusals are in the audit log');

-- ---- one counter for every reference (R1-M6's trigger issues them; staff Add lead must not run a second counter) ------------------
-- The public enquiry inserts with no enquiry_ref and the trigger gives it one. Staff Add lead, in the same database, then adds a lead:
-- both succeed, with different references, whichever comes first.
insert into app.leads (id, tenant_id, first_name, phone_masked, phone_bidx, dob_declared)
values ('88888888-8888-4888-8888-000000000011', '11111111-1111-4111-8111-000000000001', 'Web', '98xxxxxx71', 'bidx-web-71', '2001-01-01');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.create_lead('88888888-8888-4888-8888-000000000012', 'Walkin', null, '1999-09-09', decode('1c1d', 'hex'), 'bidx-phone-72', '98xxxxxx72', null, null, null, null, null, '{}'::uuid[], 'walk-in', false))->>'created'$$), 'true', 'staff Add lead after a web enquiry in the same database: created, no duplicate reference');
select is((select count(distinct enquiry_ref) from app.leads where id in ('88888888-8888-4888-8888-000000000011', '88888888-8888-4888-8888-000000000012')), 2::bigint, 'the two have different references');
select is((select count(*) from app.leads where id in ('88888888-8888-4888-8888-000000000011', '88888888-8888-4888-8888-000000000012') and enquiry_ref ~ '^NA-[0-9]{2}-[0-9]{6}$'), 2::bigint, 'both in the readable shape');
create temp table answered_ref as select pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.create_lead('88888888-8888-4888-8888-000000000013', 'Again', null, '1999-09-09', decode('1e1f', 'hex'), 'bidx-phone-73', '98xxxxxx73', null, null, null, null, null, '{}'::uuid[], 'walk-in', false))->>'enquiry_ref'$$) as ref;
select is((select ref from answered_ref), (select enquiry_ref from app.leads where id = '88888888-8888-4888-8888-000000000013'), 'the reference api.create_lead answers is the one stored');

-- ---- a lead that leaves the pipeline takes its open follow-up with it (slop re-check round 2) ----------------------------------------
-- Moved to a closed stage (Not pursuing), a lead keeps no open task: left open it would turn overdue for ever and the only way out
-- would be Mark done, which counts as on time. The task is cancelled, not done, so the on-time figure is not touched.
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.schedule_follow_up('77777777-7777-4777-8777-000000000001', now() + interval '1 day', decode('beef', 'hex')))->>'scheduled'$$), 'true', 'a lead has an open follow-up');
select is((select count(*) from app.tasks where lead_id = '77777777-7777-4777-8777-000000000001' and status = 'open'), 1::bigint, 'one is open');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000001']::uuid[], 'contacted', 'interested'))->>'changed'$$), '1', 'a move to an open stage');
select is((select count(*) from app.tasks where lead_id = '77777777-7777-4777-8777-000000000001' and status = 'open'), 1::bigint, 'leaves the follow-up open');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000001']::uuid[], 'lost', 'fees'))->>'changed'$$), '1', 'a move to a closed stage');
select is((select count(*) from app.tasks where lead_id = '77777777-7777-4777-8777-000000000001' and status = 'open'), 0::bigint, 'leaves no open follow-up');
select is((select string_agg(status || ':' || n, ',' order by status) from (select status, count(*) n from app.tasks where lead_id = '77777777-7777-4777-8777-000000000001' group by status) x), 'cancelled:1,done:1', 'it is cancelled, not done, so the one finished earlier is the only one counted as done');
select is((select count(*) from app.audit_log where table_name = 'tasks' and action = 'update' and row_id = (select id::text from app.tasks where lead_id = '77777777-7777-4777-8777-000000000001' and status = 'cancelled')), 1::bigint, 'and the cancellation is in the audit log');

-- ---- the same, with the narrowest role, and with merged duplicates (review round 4) ------------------------------------------------
-- A tele-caller's grant is a queue (stage new): once the lead is in a closed stage it no longer matches, so the cancel must run while the
-- lead is still in the caller's scope. A task on a lead merged into this one belongs to the survivor's history and is cancelled with it.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, owner_id, team_id, stage, interested_programme_ids, dob_declared, created_at) values
  ('77777777-7777-4777-8777-000000000031', '11111111-1111-4111-8111-000000000001', 'NA-27-LA0031', 'Queue', 'One', '95xxxxxx31', null, '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2000-01-01', now() - interval '2 days'),
  ('77777777-7777-4777-8777-000000000032', '11111111-1111-4111-8111-000000000001', 'NA-27-LA0032', 'Keep', 'Two', '95xxxxxx32', null, '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2000-01-02', now() - interval '2 days'),
  ('77777777-7777-4777-8777-000000000033', '11111111-1111-4111-8111-000000000001', 'NA-27-LA0033', 'Dup', 'Three', '95xxxxxx33', null, '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2000-01-03', now() - interval '2 days');
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select (api.schedule_follow_up('77777777-7777-4777-8777-000000000031', now() + interval '1 day', null))->>'scheduled'$$), 'true', 'a tele-caller schedules a follow-up on a lead in their queue');
select is((select count(*) from app.tasks where lead_id = '77777777-7777-4777-8777-000000000031' and status = 'open'), 1::bigint, 'it is open');
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000031']::uuid[], 'lost', 'fees'))->>'changed'$$), '1', 'and closes the lead, which takes it out of their queue');
select is((select count(*) from app.tasks where lead_id = '77777777-7777-4777-8777-000000000031' and status = 'open'), 0::bigint, 'the follow-up is not left open');
select is((select string_agg(status || ':' || n, ',' order by status) from (select status, count(*) n from app.tasks where lead_id = '77777777-7777-4777-8777-000000000031' group by status) x), 'cancelled:1', 'it is cancelled');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select count(*) from api.list_follow_ups('open') where lead_id = '77777777-7777-4777-8777-000000000031'$$), '0', 'and the team leader no longer sees it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select (api.schedule_follow_up('77777777-7777-4777-8777-000000000033', now() + interval '1 day', null))->>'scheduled'$$), 'true', 'a tele-caller schedules a follow-up on a lead that is later merged into another');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000032', '77777777-7777-4777-8777-000000000033', '{}'::jsonb))->>'merged'$$), 'true', 'the director merges the pair');
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000032']::uuid[], 'lost', 'fees'))->>'changed'$$), '1', 'the tele-caller closes the survivor');
select is((select count(*) from app.tasks where lead_id in ('77777777-7777-4777-8777-000000000032', '77777777-7777-4777-8777-000000000033') and status = 'open'), 0::bigint, 'no follow-up is left open on it or on the lead merged into it');
select is((select string_agg(status || ':' || n, ',' order by status) from (select status, count(*) n from app.tasks where lead_id = '77777777-7777-4777-8777-000000000033' group by status) x), 'cancelled:1', 'the one on the merged lead is cancelled');

select * from finish();
rollback;
