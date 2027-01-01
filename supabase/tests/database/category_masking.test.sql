-- R2-M1 acceptance: the counsellor never sees an applicant's category, and no export carries it (blueprint C-3, 4.4). The row
-- reads run as app_owner with the person's claims, which is how every api function reads, so the policies are what is tested.
begin;
select plan(37);

create function pg_temp.val(p_sub uuid, p_stmt text, p_role text default 'authenticated') returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', 'aal2')::text, true);
  begin
    execute format('set local role %I', p_role);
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
-- How many rows of each table the person's policies let through.
create function pg_temp.seen(p_sub uuid) returns text
language sql as $fn$
  select string_agg(pg_temp.val(p_sub, format('select count(*)::text from app.%s', t), 'app_owner'), ',' order by n)
  from unnest(array['applicant_sensitive', 'lead_sensitive', 'offers', 'merit_list_entries', 'waitlist_entries', 'seat_allocations',
                    'documents where doc_type = ''category_certificate''']) with ordinality as u(t, n)
$fn$;

-- Staff: 01 director, 04 team A leader, 06 team A counsellor (owns L1), 10 merit and offers (P1), 11 accounts.
insert into auth.users (id, email)
select u::uuid, u || '@cm.invalid' from unnest(array[
  '44444444-4444-4444-8444-000000000001', '44444444-4444-4444-8444-000000000004', '44444444-4444-4444-8444-000000000006',
  '44444444-4444-4444-8444-000000000010', '44444444-4444-4444-8444-000000000011']) as u;
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG');
insert into app.intakes (id, tenant_id, academic_year) values ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name)
select u::uuid, '11111111-1111-4111-8111-000000000001', n from (values
  ('44444444-4444-4444-8444-000000000001', 'Dir'), ('44444444-4444-4444-8444-000000000004', 'Tl'), ('44444444-4444-4444-8444-000000000006', 'Cns'),
  ('44444444-4444-4444-8444-000000000010', 'Mof'), ('44444444-4444-4444-8444-000000000011', 'Acc')) v(u, n);
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid, v.progs, v.stages
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null, '{}'::uuid[], '{}'::text[]),
  ('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000006', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000010', 'MOF', null, array['33333333-3333-4333-8333-000000000001']::uuid[], '{}'),
  ('44444444-4444-4444-8444-000000000011', 'ACC', null, array['33333333-3333-4333-8333-000000000001']::uuid[], array['under_scrutiny'])
) as v(sid, role, team, progs, stages);
insert into app.leads (id, tenant_id, enquiry_ref, first_name, owner_id, team_id, interested_programme_ids)
values ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-CM0001', 'Asha',
  '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[]);
insert into app.lead_sensitive (lead_id, tenant_id, category_declared) values ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'zzcategoryzz');
insert into app.applicant_sensitive (lead_id, tenant_id, category) values ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'obc_ncl');
do $f$
declare
  v_t uuid := '11111111-1111-4111-8111-000000000001'; v_prog uuid := '33333333-3333-4333-8333-000000000001';
  v_intake uuid := 'eeeeeeee-eeee-4eee-8eee-000000000001'; v_lead uuid := '77777777-7777-4777-8777-000000000001';
  v_app uuid; v_list uuid; v_cell uuid;
begin
  insert into app.applications (tenant_id, lead_id, intake_id, programme_ids, status) values (v_t, v_lead, v_intake, array[v_prog], 'under_scrutiny') returning id into v_app;
  insert into app.documents (tenant_id, application_id, doc_type, s3_key) values (v_t, v_app, 'class_10', 'a'), (v_t, v_app, 'category_certificate', 'b'),
    (v_t, v_app, 'passport', 'c'), (v_t, v_app, 'transfer_certificate', 'd');
  insert into app.offers (tenant_id, application_id, programme_id, category_seat) values (v_t, v_app, v_prog, 'obc_ncl');
  insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules) values (v_t, v_prog, v_intake, 1, '{}');
  insert into app.merit_lists (tenant_id, programme_id, intake_id, round, category) values (v_t, v_prog, v_intake, 1, 'obc_ncl') returning id into v_list;
  insert into app.merit_list_entries (tenant_id, merit_list_id, application_id, rank_overall, rank_category, score) values (v_t, v_list, v_app, 1, 1, 1);
  insert into app.waitlist_entries (tenant_id, programme_id, intake_id, round, category, application_id, position) values (v_t, v_prog, v_intake, 1, 'obc_ncl', v_app, 1);
  insert into app.seat_matrix (tenant_id, programme_id, intake_id, category, sanctioned) values (v_t, v_prog, v_intake, 'obc_ncl', 1) returning id into v_cell;
  insert into app.seat_allocations (tenant_id, seat_matrix_id, application_id, lead_id, intake_id, status) values (v_t, v_cell, v_app, v_lead, v_intake, 'held');
end
$f$;

-- ---- the rows ------------------------------------------------------------------------------------------------------------------
select is(pg_temp.seen('44444444-4444-4444-8444-000000000006'), '0,0,0,0,0,0,0', 'the counsellor who owns the lead reads no row that carries the category');
select is(pg_temp.seen('44444444-4444-4444-8444-000000000004'), '0,0,0,0,0,0,0', 'nor does their team leader');
select is(pg_temp.seen('44444444-4444-4444-8444-000000000011'), '0,0,0,0,0,0,0', 'nor accounts');
select is(pg_temp.seen('44444444-4444-4444-8444-000000000010'), '1,0,1,1,1,1,1', 'the merit and offers officer reads each of them but the lead''s own record (4.2: applications, not leads), so the zeros above are the rule and not an empty table');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'select count(*)::text from app.documents', 'app_owner'), '1', 'the counsellor still sees the other document');
-- A passport is hidden from both by 4.4, and a transfer certificate often states the caste.
select is(
  (select string_agg(pg_temp.val(u::uuid, $$select count(*)::text from app.documents where doc_type in ('passport', 'transfer_certificate')$$, 'app_owner'), ',' order by n)
   from unnest(array['44444444-4444-4444-8444-000000000006', '44444444-4444-4444-8444-000000000004']) with ordinality as t(u, n)),
  '0,0', 'neither the counsellor nor the team leader reads a passport or a transfer certificate');
select is(pg_temp.val('44444444-4444-4444-8444-000000000010', $$select string_agg(doc_type, ',' order by doc_type) from app.documents$$, 'app_owner'),
  'category_certificate,class_10,passport,transfer_certificate', 'the merit and offers officer reads them');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', $$select string_agg(doc_type, ',' order by doc_type) from app.documents$$, 'app_owner'),
  'class_10', 'and the counsellor''s one document is the mark sheet');
select is(
  (select string_agg(table_name || '.' || column_name, ',' order by table_name, column_name) from information_schema.columns
   where table_schema = 'app' and column_name ~ 'categor|caste' and table_name <> 'templates'),  -- a template's category is the message kind
  'applicant_sensitive.category,applicant_sensitive.category_certificate_no_enc,lead_sensitive.category_declared,merit_list_entries.rank_category,merit_lists.category,offers.category_seat,seat_matrix.category,waitlist_entries.category',
  'these are all the columns that hold a category: a new one must be added here and hidden from the counsellor (merit_lists and seat_matrix name no person)');

-- ---- the functions -------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', $$select api.get_applicant_sensitive('77777777-7777-4777-8777-000000000001') ->> 'code'$$), 'no_access', 'the counsellor cannot open the sensitive record');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', $$select api.get_lead_sensitive('77777777-7777-4777-8777-000000000001') ->> 'code'$$), 'no_access', 'nor the declared one from the enquiry');
create temp table out (who text, fn text, body text);
insert into out
select 'CNS', f, pg_temp.val('44444444-4444-4444-8444-000000000006', q) from (values
  ('get_lead', $$select api.get_lead('77777777-7777-4777-8777-000000000001')::text$$),
  ('list_leads', $$select api.list_leads()::text$$),
  ('lead_timeline', $$select api.lead_timeline('77777777-7777-4777-8777-000000000001')::text$$)) v(f, q);
select ok((select body like '%NA-27-CM0001%' from out where fn = 'get_lead'), 'the counsellor does read the lead');
select is((select string_agg(fn, ',') from out where body ~ 'zzcategoryzz|obc_ncl|"category' or body like 'error:%'), null, 'and no lead read of theirs carries a category');

-- ---- exports -------------------------------------------------------------------------------------------------------------------
create temp table exports (who text primary key, body text);
insert into exports
select who, pg_temp.val(sub::uuid, 'select api.export_leads_masked()::text') from (values
  ('DIR', '44444444-4444-4444-8444-000000000001'), ('TL', '44444444-4444-4444-8444-000000000004'), ('CNS', '44444444-4444-4444-8444-000000000006'),
  ('MOF', '44444444-4444-4444-8444-000000000010'), ('ACC', '44444444-4444-4444-8444-000000000011')) v(who, sub);
select ok((select body like '%NA-27-CM0001%' from exports where who = 'DIR'), 'the director''s export holds the lead');
select ok((select body like '%NA-27-CM0001%' from exports where who = 'TL'), 'the team leader''s too');
select is((select body::jsonb ->> 'code' from exports where who = 'CNS'), 'not_permitted', 'the counsellor cannot export');
select is((select string_agg(who, ',' order by who) from exports where body ~ 'zzcategoryzz|obc_ncl|"category|"caste'), null, 'no export carries a category, for any role');
-- Every function that writes an export is named: a new one has to be checked for the category here.
select is(
  (select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and p.proname ~ 'export'),
  'export_leads_masked,export_payments,privacy_export', 'the three export functions: the masked lead list, the payments file and the person''s own data');
select is(
  (select count(*) from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname = 'export_payments_impl' and p.prosrc ~* 'sensitive|categor|quota|offers|waitlist|merit|seat_'),
  0::bigint, 'the payments file reads nothing that carries a category');
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'api' and p.proname = 'export_leads_masked' and p.prosrc ~* 'sensitive|applicant|categor|offers|waitlist|merit|seat_'),
  0::bigint, 'the masked export reads nothing that carries a category');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', $$select count(*)::text from app.applicant_sensitive$$), 'error:42501', 'and no login reads the table itself');

-- ---- an enquirer who never applied (blueprint 4.2: a programme grant is over applications, never over a lead) -----------------------
-- E is interested in the officer's programme, has no application, and has written to the college.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, phone_bidx, stage, interested_programme_ids)
values ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-CM0002', 'zzenquirerzz', '98xxxxxx02', 'ph-enq', 'new',
  array['33333333-3333-4333-8333-000000000001']::uuid[]);
insert into app.lead_contact (lead_id, tenant_id, phone_enc) values ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', decode('0102', 'hex'));
insert into app.lead_sensitive (lead_id, tenant_id, category_declared) values ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'zzenquirercategoryzz');
insert into app.consent_notices (id, tenant_id, version, language, body)
values ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en', jsonb_build_object(
  'title', 'Notice', 'intro', 'Why we ask', 'withdrawal', 'Withdraw any time',
  'fields', jsonb_build_array(jsonb_build_object('key', 'name', 'label', 'Name')),
  'purposes', jsonb_build_array(jsonb_build_object('purpose', 'counselling_contact', 'label', 'Contact', 'detail', 'Detail', 'required', true))));
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel, given_by_relation)
values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry', 'self');
insert into app.tasks (tenant_id, lead_id, due_at) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', now());
insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, first_inbound_at, last_inbound_at)
values ('cccccccc-cccc-4ccc-8ccc-000000000001', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ph-enq', '98xxxxxx02', decode('aa02', 'hex'), now(), now());
insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, body_enc, actor_kind)
values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'cccccccc-cccc-4ccc-8ccc-000000000001', 'whatsapp', 'inbound', decode('0102', 'hex'), 'system');
-- How many of the lead side rows the person's policies let through.
create function pg_temp.lead_rows(p_sub uuid) returns text
language sql as $fn$
  select string_agg(pg_temp.val(p_sub, format('select count(*)::text from app.%s', t), 'app_owner'), ',' order by n)
  from unnest(array['leads', 'lead_contact', 'lead_sensitive', 'consents', 'tasks', 'interactions']) with ordinality as u(t, n)
$fn$;
select is(pg_temp.lead_rows('44444444-4444-4444-8444-000000000001'), '2,1,2,1,1,1', 'the director reads the rows of both leads, so the zeros below are the rule and not an empty table');
select is(pg_temp.lead_rows('44444444-4444-4444-8444-000000000010'), '0,0,0,0,0,0', 'the merit and offers officer reads no lead row, not even of an applicant in their programme');
select ok(pg_temp.val('44444444-4444-4444-8444-000000000001', $$select api.get_lead('77777777-7777-4777-8777-000000000002')::text$$) like '%zzenquirerzz%', 'the director opens the enquirer');
select is(pg_temp.val('44444444-4444-4444-8444-000000000010', $$select api.get_lead('77777777-7777-4777-8777-000000000002')::text$$), null, 'the officer gets no record, so no name');
select is(pg_temp.val('44444444-4444-4444-8444-000000000010', $$select api.get_lead_sensitive('77777777-7777-4777-8777-000000000002') ->> 'code'$$), 'no_access', 'nor the declared category');
select is(pg_temp.val('44444444-4444-4444-8444-000000000010', $$select code from api.read_contact('phone', '77777777-7777-4777-8777-000000000002')$$), 'no_access', 'nor the phone number');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', $$select count(*)::text from api.list_conversations('all', 100)$$), '1', 'the director''s inbox holds the enquirer''s thread');
select is(pg_temp.val('44444444-4444-4444-8444-000000000010', $$select count(*)::text from api.list_conversations('all', 100)$$), '0', 'the officer''s inbox does not');
select is(pg_temp.val('44444444-4444-4444-8444-000000000010', $$select api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000001')::text$$), null, 'and the thread does not open for them');
select is(app.staff_in_conversation_scope('44444444-4444-4444-8444-000000000010', 'cccccccc-cccc-4ccc-8ccc-000000000001'), false, 'nor can it be assigned to them');

-- ---- R2-M2: the applicant saves their category through the form ------------------------------------------------------------------
insert into auth.users (id, email) values ('55555555-5555-4555-8555-000000000001', 'h1@cm.invalid');
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, consent_giver, can_view) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'self', true, true, true);
insert into app.consent_notices (id, tenant_id, version, language, body) values ('aaaaaaaa-aaaa-4aaa-8aaa-000000000002', '11111111-1111-4111-8111-000000000001', 2, 'en',
  '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true},{"purpose":"application_processing","label":"a","detail":"d","required":false}]}');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'application_processing', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', 'portal');
insert into app.intakes (id, tenant_id, academic_year, opens_on) values ('eeeeeeee-eeee-4eee-8eee-000000000002', '11111111-1111-4111-8111-000000000001', '2028-29', current_date - 1);
insert into app.application_forms (tenant_id, programme_id, version, status, definition, published_at) values
  ('11111111-1111-4111-8111-000000000001', '33333333-3333-4333-8333-000000000001', 1, 'published',
   '{"sections":[{"id":"s","title":{"en":"S","hi":"x"},"fields":[{"key":"category","required":true,"label":{"en":"C","hi":"x"}}]}]}', now());
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids) values
  ('abababab-abab-4bab-8bab-000000000002', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000002', array['33333333-3333-4333-8333-000000000001']::uuid[]);

select is(pg_temp.val('55555555-5555-4555-8555-000000000001', $$select api.save_application_fields('abababab-abab-4bab-8bab-000000000002', '{"category":"st"}') -> 'fields' -> 'category' ->> 'ok'$$), 'true', 'the applicant saves a category');
select is((select category from app.applicant_sensitive), 'st', 'it is stored');
select is(pg_temp.seen('44444444-4444-4444-8444-000000000006'), '0,0,0,0,0,0,0', 'the counsellor who owns the lead still reads no row that carries it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', $$select api.get_my_application('abababab-abab-4bab-8bab-000000000002') ->> 'code'$$), 'no_access', 'nor the form');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', $$select api.my_applications()::text$$), '[]', 'nor any application through the applicant''s list');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', $$select api.get_applicant_sensitive('77777777-7777-4777-8777-000000000001') ->> 'granted'$$), 'false', 'nor through the staff read of the sensitive part');

select * from finish();
rollback;
