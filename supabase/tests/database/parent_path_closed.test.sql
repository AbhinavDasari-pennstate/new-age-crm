-- R1-M7: the parent path is CLOSED until a recorded lawyer sign-off reference opens it (roadmap R1-M7, blueprint 7.0 step 6).
--   A. the default: closed, and the status is readable by anyone (the public page needs it).
--   B. closed means closed: every parent function answers "closed" and writes nothing, and no profile can be linked with the
--      relation parent or legal_guardian by any route (the database refuses the link itself).
--   C. who records the sign-off: the administrator at aal2 only; every other attempt is refused and audited.
--   D. what the sign-off does: it opens the path, DigiLocker (when an approval is recorded) or the interim declaration (when not).
--   E. the notice a parent sees: an optional parent section that is validated, never offers marketing, and matches in both languages.
begin;
select plan(55);

create function pg_temp.call(p_role text, p_sub uuid, p_stmt text, p_aal text default null) returns text language plpgsql as $fn$
declare v text;
begin
  perform set_config('request.jwt.claims', (jsonb_build_object('role', p_role, 'sub', p_sub) || case when p_aal is null then '{}'::jsonb else jsonb_build_object('aal', p_aal) end)::text, true);
  begin
    execute format('set local role %I', p_role);
    execute p_stmt into v;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || sqlstate;
  end;
end $fn$;

create function pg_temp.body(p_label text, p_purposes text[]) returns jsonb language sql as $fn$
  select jsonb_build_object(
    'title', p_label, 'intro', 'Why we ask', 'withdrawal', 'Withdraw any time on your account page',
    'fields', jsonb_build_array(jsonb_build_object('key', 'name', 'label', 'Name'), jsonb_build_object('key', 'phone', 'label', 'Phone')),
    'purposes', (select jsonb_agg(jsonb_build_object('purpose', p, 'label', p_label || ' ' || p, 'detail', 'Detail of ' || p, 'required', p = 'counselling_contact')) from unnest(p_purposes) p))
$fn$;

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'adm@college.example'), ('44444444-4444-4444-8444-000000000002', 'dir@college.example'),
  ('44444444-4444-4444-8444-000000000003', 'cns@college.example'), ('55555555-5555-4555-8555-000000000001', 'parent@x.example');
insert into app.staff_users (id, tenant_id, name, work_email) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Admin', 'adm@college.example'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Director', 'dir@college.example'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Counsellor', 'cns@college.example');
insert into app.memberships (tenant_id, staff_user_id, role_id) values
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'ADM')),
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000002', (select id from app.roles where code = 'DIR')),
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000003', (select id from app.roles where code = 'CNS'));
insert into app.programmes (id, tenant_id, name, name_hi, slug, level, summary, listed) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc Computing', 'BSc Computing Hi', 'bsc-computing', 'UG', '{"en":"About","hi":"About hi"}', true);

-- ---- A. the default ----------------------------------------------------------------------------------------------
select is(pg_temp.call('anon', null, $$ select api.parent_path_status()::text $$), '{"open": false, "method": null}', 'out of the box the parent path is closed, and anyone can ask');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select (api.parent_path_status() ->> 'open') $$), 'false', 'a signed-in person sees the same');
select is((select parent_path_signoff_ref from app.settings), null, 'no sign-off reference is recorded');

-- ---- B. closed means closed --------------------------------------------------------------------------------------
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_link_open('0123456789abcdef', 'bsc-computing') ->> 'status' $$), 'closed', 'a parent link cannot be opened while the path is closed');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_begin('55555555-5555-4555-8555-000000000001') ->> 'status' $$), 'closed', 'a parent account cannot begin');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_verify('55555555-5555-4555-8555-000000000001', 'interim_declaration', null, 'Parent', (current_date - interval '40 years')::date) ->> 'status' $$), 'closed', 'a parent cannot be verified');
select is(
  pg_temp.call('service_role', null, $$ select api.svc_parent_create_child(
    '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', null, 'Child', 'Rao', 'Telangana', array['33333333-3333-4333-8333-000000000001']::uuid[],
    (current_date - interval '12 years')::date, 'parent', gen_random_uuid(), array['counselling_contact'], 'bidx-1', '98xxxxxx01', decode('0a0b', 'hex'), null, null, null, null) ->> 'status' $$),
  'closed', 'a child profile cannot be created');
select is((select count(*) from app.parent_starts), 0::bigint, 'no parent start row exists');
select is((select count(*) from app.account_holders), 0::bigint, 'no account holder exists');
select is((select count(*) from app.leads), 0::bigint, 'no profile exists');
select is((select count(*) from app.consents), 0::bigint, 'no consent exists');

-- The database itself refuses a parent link, whoever tries and however the rows got there.
insert into auth.users (id, email) values ('55555555-5555-4555-8555-000000000002', 'adultparent@x.example');
insert into app.account_holders (id, tenant_id, kind, name) values ('55555555-5555-4555-8555-000000000002', '11111111-1111-4111-8111-000000000001', 'parent', 'Unverified');
insert into app.leads (id, tenant_id, enquiry_ref, first_name, dob_declared, source) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-CLOSED1', 'Kid', (current_date - interval '12 years')::date, 'staff');
select throws_ok(
  $$ insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, consent_giver)
     values ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000002', '77777777-7777-4777-8777-000000000001', 'parent', true, true, true) $$,
  '23514', null, 'with the path closed no profile can be linked with the relation parent');
select throws_ok(
  $$ insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, consent_giver)
     values ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000002', '77777777-7777-4777-8777-000000000001', 'legal_guardian', true, true, true) $$,
  '23514', null, 'nor with the relation legal_guardian');
select throws_ok(
  $$ insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation) values ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000002', '77777777-7777-4777-8777-000000000001', 'parent') $$,
  '23514', null, 'not even a link with no rights');
select is((select count(*) from app.account_profile_links), 0::bigint, 'the closed path left no link');

-- ---- C. who records the sign-off ---------------------------------------------------------------------------------
select is(pg_temp.call('anon', null, $$ select api.set_parent_path('LAW-2026-114', null) ->> 'status' $$), 'error:42501', 'a visitor cannot record a sign-off');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', $$ select api.set_parent_path('LAW-2026-114', null) ->> 'status' $$, 'aal2'), 'denied', 'a counsellor cannot');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', $$ select api.set_parent_path('LAW-2026-114', null) ->> 'status' $$, 'aal2'), 'denied', 'the director cannot either: Setup belongs to the administrator');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select api.set_parent_path('LAW-2026-114', null) ->> 'status' $$, 'aal1'), 'denied', 'the administrator without the second factor cannot');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select api.set_parent_path('LAW-2026-114', null) ->> 'status' $$), 'denied', 'a parent account cannot');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'parent_path'), 4::bigint, 'each refusal is audited');
select is((select parent_path_signoff_ref from app.settings), null, 'and nothing was recorded');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', $$ select api.parent_path_settings()::text $$, 'aal2'), 'error:42501', 'the recorded references are for the administrator to read');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select api.set_parent_path(repeat('x', 201), null) ->> 'status' $$, 'aal2'), 'error:22023', 'a reference longer than 200 characters is refused');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select api.set_parent_path(null, 'DL-APPROVAL-1') ->> 'status' $$, 'aal2'), 'sign_off_required', 'a DigiLocker approval without a sign-off does not open anything');

-- ---- D. what the sign-off does -----------------------------------------------------------------------------------
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select api.set_parent_path('  LAW-2026-114  ', null) ->> 'status' $$, 'aal2'), 'saved', 'the administrator records the sign-off reference');
select is((select parent_path_signoff_ref from app.settings), 'LAW-2026-114', 'it is stored trimmed');
select is(pg_temp.call('anon', null, $$ select api.parent_path_status()::text $$), '{"open": true, "method": "interim_declaration"}', 'the path is open, by the interim declaration');
select is(pg_temp.call('anon', null, $$ select api.parent_path_status()::text $$) like '%LAW-2026%', false, 'the public status never carries the reference');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_link_open('0123456789abcdef', 'bsc-computing') ->> 'status' $$), 'opened', 'now a link opens');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select api.set_parent_path('LAW-2026-114', 'DL-APPROVAL-1') ->> 'status' $$, 'aal2'), 'saved', 'a DigiLocker approval is recorded beside it');
select is(pg_temp.call('anon', null, $$ select api.parent_path_status()::text $$), '{"open": true, "method": "digilocker"}', 'DigiLocker then becomes the method');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select api.parent_path_settings()::text $$, 'aal2') like '%LAW-2026-114%DL-APPROVAL-1%' or pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select api.parent_path_settings()::text $$, 'aal2') like '%DL-APPROVAL-1%LAW-2026-114%', true, 'the administrator reads both references back');
select is((select count(*) from app.audit_log where table_name = 'settings' and action = 'update' and fields && array['parent_path_signoff_ref', 'digilocker_approval_ref'] and actor_id = '44444444-4444-4444-8444-000000000001'), 2::bigint, 'each recording is audited, by the administrator, naming the columns');
select is((select count(*) from app.audit_log a where a::text like '%LAW-2026%' or a::text like '%DL-APPROVAL%'), 0::bigint, 'no audit row carries a reference: they name the change');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select api.set_parent_path('   ', '   ') ->> 'status' $$, 'aal2'), 'saved', 'blank references clear the settings');
select is(pg_temp.call('anon', null, $$ select api.parent_path_status()::text $$), '{"open": false, "method": null}', 'and the path closes again');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_begin('55555555-5555-4555-8555-000000000001') ->> 'status' $$), 'closed', 'closing it stops a new parent at once');

-- ---- E. the notice a parent sees ---------------------------------------------------------------------------------
create function pg_temp.with_parent(p_body jsonb, p_parent jsonb) returns jsonb language sql as $fn$ select p_body || jsonb_build_object('parent', p_parent) $fn$;
create function pg_temp.publish(p_en jsonb, p_hi jsonb) returns text language sql as $fn$
  select pg_temp.call('service_role', null, format($$ select api.svc_publish_consent_notice(%L::jsonb, %L::jsonb) ->> 'version' $$, p_en, p_hi))
$fn$;
grant execute on function pg_temp.call(text, uuid, text, text), pg_temp.with_parent(jsonb, jsonb), pg_temp.body(text, text[]), pg_temp.publish(jsonb, jsonb) to public;

select is(
  pg_temp.publish(pg_temp.with_parent(pg_temp.body('EN', array['counselling_contact']), pg_temp.body('PEN', array['counselling_contact', 'contact_child_directly'])),
                  pg_temp.with_parent(pg_temp.body('HI', array['counselling_contact']), pg_temp.body('PHI', array['counselling_contact', 'contact_child_directly']))),
  '1', 'a notice with a parent section (the counselling contact and the child''s own number) is published');
select is((select count(*) from app.consent_notices), 2::bigint, 'one row per language');
select is(
  pg_temp.publish(pg_temp.with_parent(pg_temp.body('EN', array['counselling_contact']), pg_temp.body('PEN', array['counselling_contact', 'marketing_email'])),
                  pg_temp.with_parent(pg_temp.body('HI', array['counselling_contact']), pg_temp.body('PHI', array['counselling_contact', 'marketing_email']))),
  'error:22023', 'a parent section never offers marketing');
select is(
  pg_temp.publish(pg_temp.with_parent(pg_temp.body('EN', array['counselling_contact']), pg_temp.body('PEN', array['counselling_contact', 'sharing_with_partner'])),
                  pg_temp.with_parent(pg_temp.body('HI', array['counselling_contact']), pg_temp.body('PHI', array['counselling_contact', 'sharing_with_partner']))),
  'error:22023', 'nor sharing with a partner');
select is(
  pg_temp.publish(pg_temp.with_parent(pg_temp.body('EN', array['counselling_contact']), pg_temp.body('PEN', array['contact_child_directly'])),
                  pg_temp.with_parent(pg_temp.body('HI', array['counselling_contact']), pg_temp.body('PHI', array['contact_child_directly']))),
  'error:22023', 'a parent section lists the counselling contact as required, like any notice');
select is(
  pg_temp.publish(pg_temp.with_parent(pg_temp.body('EN', array['counselling_contact']), pg_temp.body('PEN', array['counselling_contact'])), pg_temp.body('HI', array['counselling_contact'])),
  'error:22023', 'English with a parent section and Hindi without is refused: a version is never half translated');
select is(
  pg_temp.publish(pg_temp.with_parent(pg_temp.body('EN', array['counselling_contact']), pg_temp.body('PEN', array['counselling_contact', 'contact_child_directly'])),
                  pg_temp.with_parent(pg_temp.body('HI', array['counselling_contact']), pg_temp.body('PHI', array['counselling_contact']))),
  'error:22023', 'parent sections that list different purposes are refused');
select is(
  pg_temp.publish(pg_temp.with_parent(pg_temp.body('EN', array['counselling_contact']), pg_temp.with_parent(pg_temp.body('PEN', array['counselling_contact']), pg_temp.body('X', array['counselling_contact']))),
                  pg_temp.with_parent(pg_temp.body('HI', array['counselling_contact']), pg_temp.with_parent(pg_temp.body('PHI', array['counselling_contact']), pg_temp.body('X', array['counselling_contact'])))),
  'error:22023', 'a parent section cannot hold another');
select is(pg_temp.publish((pg_temp.body('EN', array['counselling_contact']) || '{"parent": "text"}'::jsonb), (pg_temp.body('HI', array['counselling_contact']) || '{"parent": "text"}'::jsonb)), 'error:22023', 'a parent section is an object');
select is((select count(*) from app.consent_notices), 2::bigint, 'every refusal wrote nothing');
select is(pg_temp.call('anon', null, $$ select api.public_parent_notice('en') -> 'body' ->> 'title' $$), 'PEN', 'the public parent notice is the parent section of the newest notice');
select is(pg_temp.call('anon', null, $$ select api.public_parent_notice('hi') -> 'body' ->> 'title' $$), 'PHI', 'in Hindi too');
select is(pg_temp.call('anon', null, $$ select api.public_parent_notice('en') ->> 'version' $$), '1', 'with its version');
select is(pg_temp.call('anon', null, $$ select api.public_notice('en') -> 'body' ->> 'title' $$), 'EN', 'the adult notice is untouched');
select is(pg_temp.publish(pg_temp.body('EN2', array['counselling_contact']), pg_temp.body('HI2', array['counselling_contact'])), '2', 'a college that publishes no parent section still publishes (adults only)');
select is(pg_temp.call('anon', null, $$ select api.public_parent_notice('en')::text $$), null, 'then the newest notice has no parent wording and the parent path has nothing to show');
select is(pg_temp.call('anon', null, $$ select (api.public_parent_notice('xx') is null)::text $$), 'true', 'an unknown language has no notice');

select * from finish();
rollback;
