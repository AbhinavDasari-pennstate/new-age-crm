-- R1-M7: who owns a profile (roadmap R1-M7 acceptance, blueprint 2.3 account_profile_links).
--   A. a self account owns exactly one profile, and only by the self link.
--   B. only a verified parent account owns, sees or consents for a child's profile, and one verified parent owns several.
--   C. a parent link on an adult's profile can pay and nothing more (followups R1-M3 item 4); rights already given are not re-judged.
--   D. each profile has exactly one owner, checked at commit so a handover can happen in one transaction.
--   E. a staff-created lead binds only through its enquiry reference plus a code on the profile's contact; a contact that already
--      has an account is refused.
begin;
select plan(46);

create function pg_temp.call(p_role text, p_sub uuid, p_stmt text) returns text language plpgsql as $fn$
declare v text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', p_role, 'sub', p_sub)::text, true);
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

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into auth.users (id, email)
  select ('55555555-5555-4555-8555-0000000000' || lpad(n::text, 2, '0'))::uuid, 'u' || n || '@x.example' from generate_series(1, 12) n;
insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000003', 'cns@college.example');
insert into app.staff_users (id, tenant_id, name, work_email) values ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Counsellor', 'cns@college.example');
-- 01 and 02 are applicants (self); 03 and 04 are verified parents; 05 is a parent who was never verified.
insert into app.account_holders (id, tenant_id, kind, name, interim_ref, interim_verified_at) values
  ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self', 'Applicant One', null, null),
  ('55555555-5555-4555-8555-000000000002', '11111111-1111-4111-8111-000000000001', 'self', 'Applicant Two', null, null),
  ('55555555-5555-4555-8555-000000000003', '11111111-1111-4111-8111-000000000001', 'parent', 'Parent Three', 'LAW-1', now()),
  ('55555555-5555-4555-8555-000000000004', '11111111-1111-4111-8111-000000000001', 'parent', 'Parent Four', 'LAW-1', now()),
  ('55555555-5555-4555-8555-000000000005', '11111111-1111-4111-8111-000000000001', 'parent', 'Parent Five', null, null);
-- Adults a1 a2 and minors m1 to m4. a1 is owned by applicant 01.
insert into app.leads (id, tenant_id, first_name, dob_declared, source) values
  ('77777777-7777-4777-8777-0000000000a1', '11111111-1111-4111-8111-000000000001', 'Adult', (current_date - interval '30 years')::date, 'web_enquiry'),
  ('77777777-7777-4777-8777-0000000000a2', '11111111-1111-4111-8111-000000000001', 'Adult', (current_date - interval '25 years')::date, 'web_enquiry'),
  ('77777777-7777-4777-8777-0000000000b1', '11111111-1111-4111-8111-000000000001', 'Minor', (current_date - interval '10 years')::date, 'staff'),
  ('77777777-7777-4777-8777-0000000000b2', '11111111-1111-4111-8111-000000000001', 'Minor', (current_date - interval '11 years')::date, 'staff'),
  ('77777777-7777-4777-8777-0000000000b3', '11111111-1111-4111-8111-000000000001', 'Minor', (current_date - interval '12 years')::date, 'staff'),
  ('77777777-7777-4777-8777-0000000000b4', '11111111-1111-4111-8111-000000000001', 'Minor', (current_date - interval '13 years')::date, 'staff');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-0000000000a1', 'self', true, true, true, true);

create function pg_temp.link(p_holder text, p_lead text, p_relation text, p_owner boolean default false, p_view boolean default false, p_pay boolean default false, p_giver boolean default false)
returns text language plpgsql as $fn$
begin
  insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver)
  values ('11111111-1111-4111-8111-000000000001', ('55555555-5555-4555-8555-0000000000' || p_holder)::uuid, ('77777777-7777-4777-8777-0000000000' || p_lead)::uuid, p_relation, p_owner, p_view, p_pay, p_giver);
  return 'ok';
exception when others then return sqlstate;
end $fn$;

-- ---- A. a self account owns exactly one profile ---------------------------------------------------------------------
select is(pg_temp.link('01', 'a2', 'self', true, true, true, true), '23505', 'an applicant''s account cannot own a second profile');
select is(pg_temp.link('01', 'a2', 'self'), '23505', 'nor hold a second self link of any kind');
select is(pg_temp.link('01', 'b1', 'parent', true, true), '23514', 'an applicant''s account holds no parent link');
select is(pg_temp.link('03', 'a2', 'self', true, true), '23514', 'a parent account holds no self link');
select is((select count(*) from app.account_profile_links where account_holder_id = '55555555-5555-4555-8555-000000000001'), 1::bigint, 'the applicant still has the one profile');

-- ---- B. only a verified parent owns a child's profile -----------------------------------------------------------------
select is(pg_temp.link('05', 'b1', 'parent', true, true, true, true), '23514', 'an unverified parent cannot own a child''s profile');
select is(pg_temp.link('05', 'b1', 'parent', false, true), '23514', 'nor see it');
select is(pg_temp.link('05', 'b1', 'legal_guardian', false, false, false, true), '23514', 'nor consent for it');
select is(pg_temp.link('03', 'b1', 'parent', true, true, true, true), 'ok', 'a verified parent owns a child''s profile');
select is(pg_temp.link('03', 'b2', 'legal_guardian', true, true, true, true), 'ok', 'and a second, as a legal guardian');
select is(pg_temp.link('03', 'b3', 'parent', true, true, true, true), 'ok', 'and a third');
select is((select count(*) from app.account_profile_links where account_holder_id = '55555555-5555-4555-8555-000000000003' and owner), 3::bigint, 'one verified parent owns several profiles');
select is(pg_temp.link('04', 'b1', 'parent', true, true, true, true), '23505', 'a profile has one owner: a second owner is refused');

-- ---- C. a parent link on an adult's profile -----------------------------------------------------------------------------
select is(pg_temp.link('04', 'a2', 'parent', true), '23514', 'a parent cannot own an adult''s profile');
select is(pg_temp.link('04', 'a2', 'parent', false, true), '23514', 'nor view it');
select is(pg_temp.link('04', 'a2', 'parent', false, false, false, true), '23514', 'nor give consent for it');
select is(pg_temp.link('04', 'a1', 'parent', false, false, true), 'ok', 'a parent may pay for an adult''s profile');
select is((select can_pay and not can_view and not owner and not consent_giver from app.account_profile_links where account_holder_id = '55555555-5555-4555-8555-000000000004' and lead_id = '77777777-7777-4777-8777-0000000000a1'), true, 'and that is all the link holds');
select throws_ok($$ update app.account_profile_links set can_view = true where account_holder_id = '55555555-5555-4555-8555-000000000004' and lead_id = '77777777-7777-4777-8777-0000000000a1' $$, '23514', null, 'a right cannot be added to it later');
select lives_ok($$ update app.account_profile_links set can_pay = false where account_holder_id = '55555555-5555-4555-8555-000000000004' and lead_id = '77777777-7777-4777-8777-0000000000a1' $$, 'but one can be taken away');

-- A child who turns 18 keeps the parent's owner link until the handover: rights that exist are not re-judged.
update app.leads set dob_declared = (current_date - interval '18 years' - interval '1 day')::date where id = '77777777-7777-4777-8777-0000000000b3';
select lives_ok($$ update app.account_profile_links set can_pay = false where lead_id = '77777777-7777-4777-8777-0000000000b3' $$, 'a link that was valid when made stays valid when the child turns 18');
select lives_ok($$ update app.account_profile_links set can_pay = true where lead_id = '77777777-7777-4777-8777-0000000000b3' $$, 'and is not stuck');
select lives_ok($$ update app.account_profile_links set consent_giver = false, can_view = false where lead_id = '77777777-7777-4777-8777-0000000000b3' $$, 'and rights can always be taken away');

-- ---- D. exactly one owner, at commit ---------------------------------------------------------------------------------
create function pg_temp.commit_check(p_sql text) returns text language plpgsql as $fn$
begin
  execute p_sql;
  set constraints all immediate;
  raise exception 'fine' using errcode = 'ZZ001';
exception when sqlstate 'ZZ001' then return 'ok'; when others then return sqlstate;
end $fn$;
select is(pg_temp.commit_check($$ select 1 $$), 'ok', 'control: the state so far commits');
select is(
  pg_temp.commit_check($$ insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, can_pay) values ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000004', '77777777-7777-4777-8777-0000000000b4', 'parent', true) $$),
  '23514', 'a profile whose only link is not an owner link cannot commit');
select is(
  pg_temp.commit_check($$ delete from app.account_profile_links where lead_id = '77777777-7777-4777-8777-0000000000b1' and owner $$),
  'ok', 'deleting the only link leaves a profile with no links: allowed');
select is(
  pg_temp.commit_check($$ insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, can_pay) values ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000004', '77777777-7777-4777-8777-0000000000b1', 'parent', true);
                           delete from app.account_profile_links where lead_id = '77777777-7777-4777-8777-0000000000b1' and owner $$),
  '23514', 'removing the owner while another link remains cannot commit');
select is(
  pg_temp.commit_check($$ update app.account_profile_links set owner = false where lead_id = '77777777-7777-4777-8777-0000000000b1' and owner;
                           insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, consent_giver) values ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000004', '77777777-7777-4777-8777-0000000000b1', 'parent', true, true, true) $$),
  'ok', 'a handover from one owner to another inside one transaction commits');

-- ---- E. binding a staff-created lead --------------------------------------------------------------------------------
-- Staff created these profiles: nobody owns them. s1 holds a phone, s2 an email, s3 a child, s4 a phone that applicant 01 owns too.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, email_bidx, dob_declared, source) values
  ('77777777-7777-4777-8777-0000000000c1', '11111111-1111-4111-8111-000000000001', 'NA-27-STAFF1', 'Staff', 'bidx-s1', null, null, 'staff'),
  ('77777777-7777-4777-8777-0000000000c2', '11111111-1111-4111-8111-000000000001', 'NA-27-STAFF2', 'Staff', null, 'bidx-s2', (current_date - interval '22 years')::date, 'staff'),
  ('77777777-7777-4777-8777-0000000000c3', '11111111-1111-4111-8111-000000000001', 'NA-27-STAFF3', 'Staff', 'bidx-s3', null, (current_date - interval '12 years')::date, 'staff'),
  ('77777777-7777-4777-8777-0000000000c4', '11111111-1111-4111-8111-000000000001', 'NA-27-STAFF4', 'Staff', 'bidx-a1', null, (current_date - interval '20 years')::date, 'staff');
update app.leads set phone_bidx = 'bidx-a1' where id = '77777777-7777-4777-8777-0000000000a1';

create function pg_temp.bind(p_user text, p_ref text, p_phone text, p_email text, p_years int default 30) returns text language plpgsql as $fn$
begin
  return pg_temp.call('service_role', null, format($$ select api.svc_bind_lead(%L::uuid, %L, %L, %L, (current_date - make_interval(years => %s))::date)::text $$,
    '55555555-5555-4555-8555-0000000000' || p_user, p_ref, p_phone, p_email, p_years));
end $fn$;
select is(pg_temp.call('anon', null, $$ select api.svc_bind_lead('55555555-5555-4555-8555-000000000009', 'NA-27-STAFF1', 'bidx-s1', null, date '1990-01-01')::text $$), 'error:42501', 'a visitor cannot bind');
select is(pg_temp.bind('09', 'NA-27-NOPE00', 'bidx-s1', null), '{"status": "not_found"}', 'a reference no profile holds finds nothing');
select is(pg_temp.bind('09', 'NA-27-STAFF1', 'bidx-wrong', null), '{"status": "not_found"}', 'a code on another number finds nothing, with the same answer');
select is(pg_temp.bind('09', 'NA-27-STAFF1', null, 'bidx-s2'), '{"status": "not_found"}', 'so does the right kind of contact of another profile');
select is(pg_temp.bind('09', 'NA-27-STAFF3', 'bidx-s3', null, 30), '{"status": "not_adult"}', 'a profile of a child is the parent path''s: the person''s age does not matter');
select is(pg_temp.bind('09', 'NA-27-STAFF1', 'bidx-s1', null, 15), '{"status": "not_adult"}', 'and a person under 18 binds nothing');
select is(pg_temp.bind('02', 'NA-27-STAFF1', 'bidx-s1', null), '{"status": "taken"}', 'someone who already has an account is told to sign in');
select is(pg_temp.call('service_role', null, $$ select api.svc_bind_lead('44444444-4444-4444-8444-000000000003', 'NA-27-STAFF1', 'bidx-s1', null, date '1990-01-01')::text $$), '{"status": "taken"}', 'a staff member cannot bind either');
select is(pg_temp.bind('10', 'NA-27-STAFF4', 'bidx-a1', null), '{"status": "taken"}', 'a contact that already owns a profile is refused: the person signs up with their own phone or email');
select is((select count(*) from app.account_holders where id = '55555555-5555-4555-8555-000000000010'), 0::bigint, 'and nothing was created');
select is(pg_temp.bind('09', 'na-27-staff1', 'bidx-s1', null), '{"status": "bound", "lead_id": "77777777-7777-4777-8777-0000000000c1", "enquiry_ref": "NA-27-STAFF1"}', 'the reference plus the profile''s own contact binds it (the reference may be typed in lower case)');
select is((select kind from app.account_holders where id = '55555555-5555-4555-8555-000000000009'), 'self', 'the account is a self account');
select is((select relation || ':' || owner from app.account_profile_links where account_holder_id = '55555555-5555-4555-8555-000000000009'), 'self:true', 'and owns the profile');
select is((select dob_declared is not null and verified_at is not null from app.leads where id = '77777777-7777-4777-8777-0000000000c1'), true, 'the profile gains the declared date of birth and the verified contact');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-0000000000c1'), 0::bigint, 'no consent is invented by binding');
select is(pg_temp.bind('11', 'NA-27-STAFF1', 'bidx-s1', null), '{"status": "taken"}', 'a profile that has an owner cannot be bound again');
select is(pg_temp.bind('09', 'NA-27-STAFF2', null, 'bidx-s2'), '{"status": "taken"}', 'and one account binds one profile');
select is(pg_temp.bind('12', 'NA-27-STAFF2', null, 'bidx-s2', 22), '{"status": "bound", "lead_id": "77777777-7777-4777-8777-0000000000c2", "enquiry_ref": "NA-27-STAFF2"}', 'a profile held by an email binds on a code to that email');

select * from finish();
rollback;
