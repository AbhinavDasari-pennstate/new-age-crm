-- R2-M2: who writes the applicant and application rows. app.owns_profile: a live account of this college whose link to the
-- profile is owner, consent giver and may view, on a profile that is here, not removed, not merged away, not restricted and not
-- frozen. Then the write policies that rest on it, run as app_owner (the role api functions run as) with the caller's claims,
-- and the new columns they write.
begin;
select plan(57);

create function pg_temp.lead(n integer) returns uuid language sql immutable as $$ select ('77777777-7777-4777-8777-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.holder(n integer) returns uuid language sql immutable as $$ select ('55555555-5555-4555-8555-' || lpad(n::text, 12, '0'))::uuid $$;
-- The number of rows a statement touched, or the error it raised.
create function pg_temp.run(p_sub uuid, p_stmt text) returns text
language plpgsql as $fn$
declare v_n bigint; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', case when p_sub is null then 'anon' else 'authenticated' end, 'sub', p_sub))::text, true);
  begin
    set local role app_owner;
    execute p_stmt;
    get diagnostics v_n = row_count;
    reset role;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_n::text;
end
$fn$;
create function pg_temp.owns(p_sub uuid, n integer, p_aal text default null) returns text
language plpgsql as $fn$
declare v text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', case when p_sub is null then 'anon' else 'authenticated' end, 'sub', p_sub, 'aal', p_aal))::text, true);
  set local role app_owner;
  v := app.owns_profile(pg_temp.lead(n))::text;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;

insert into auth.users (id, email)
  select pg_temp.holder(n), 'h' || n || '@own.invalid' from generate_series(1, 12) n;
insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000001', 'dir@own.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One'), ('11111111-1111-4111-8111-000000000002', 'College Two');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Director');
insert into app.memberships (tenant_id, staff_user_id, role_id) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'DIR'));
-- 1 the applicant, 2 a parent linked by them, 3 someone else, 4 an account of the other college, 5 a removed account. An account
-- holds one profile of its own, so 6 to 12 are one account for each way a link or a profile falls short (lead 2 to lead 8).
insert into app.account_holders (id, tenant_id, kind, interim_ref, interim_verified_at, deleted_at) values
  (pg_temp.holder(1), '11111111-1111-4111-8111-000000000001', 'self', null, null, null),
  (pg_temp.holder(2), '11111111-1111-4111-8111-000000000001', 'parent', 'LAW-1', now(), null),
  (pg_temp.holder(3), '11111111-1111-4111-8111-000000000001', 'self', null, null, null),
  (pg_temp.holder(4), '11111111-1111-4111-8111-000000000002', 'self', null, null, null),
  (pg_temp.holder(5), '11111111-1111-4111-8111-000000000001', 'self', null, null, now());
insert into app.account_holders (id, tenant_id, kind)
  select pg_temp.holder(n), '11111111-1111-4111-8111-000000000001', 'self' from generate_series(6, 12) n;
insert into app.leads (id, tenant_id, enquiry_ref, first_name, stage, erasure_state, restricted_at, frozen_at, duplicate_of, deleted_at)
  select pg_temp.lead(n), case when n = 9 then '11111111-1111-4111-8111-000000000002'::uuid else '11111111-1111-4111-8111-000000000001'::uuid end,
    'NA-27-OW' || lpad(n::text, 4, '0'), 'L' || n, 'new', case when n in (5, 6) then 'restricted' else 'none' end,
    case when n = 5 then now() end, case when n = 6 then now() end, case when n = 7 then pg_temp.lead(1) end, case when n = 8 then now() end
  from generate_series(1, 12) n;
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, consent_giver, can_view)
  select case when l.holder = 4 then '11111111-1111-4111-8111-000000000002'::uuid else '11111111-1111-4111-8111-000000000001'::uuid end,
    pg_temp.holder(l.holder), pg_temp.lead(l.lead), l.relation, l.owner, l.consent, l.view
  from (values
    (1, 1, 'self', true, true, true), (2, 1, 'parent', false, false, true), (6, 2, 'self', true, false, true), (7, 3, 'self', false, true, true),
    (8, 4, 'self', true, true, false), (9, 5, 'self', true, true, true), (10, 6, 'self', true, true, true), (11, 7, 'self', true, true, true),
    (12, 8, 'self', true, true, true), (4, 9, 'self', true, true, true), (5, 10, 'self', true, true, true), (2, 11, 'parent', true, true, true),
    (3, 12, 'self', true, true, true)
  ) as l(holder, lead, relation, owner, consent, view);

-- ---- who owns a profile ---------------------------------------------------------------------------------------------------------
select is(pg_temp.owns(pg_temp.holder(1), 1), 'true', 'the applicant owns their own profile');
select is(pg_temp.owns(pg_temp.holder(2), 11), 'true', 'a parent who owns their child''s profile');
select is(pg_temp.owns(pg_temp.holder(2), 1), 'false', 'not a parent linked by an adult');
select is(pg_temp.owns(pg_temp.holder(3), 1), 'false', 'not another person');
select is(pg_temp.owns('44444444-4444-4444-8444-000000000001', 1, 'aal2'), 'false', 'not staff, whatever their role');
select is(pg_temp.owns(null, 1), 'false', 'not a visitor');
select is(pg_temp.owns(pg_temp.holder(6), 2), 'false', 'not an owner who is not the consent giver');
select is(pg_temp.owns(pg_temp.holder(7), 3), 'false', 'not a consent giver who is not the owner');
select is(pg_temp.owns(pg_temp.holder(8), 4), 'false', 'not a link that may not view');
select is(pg_temp.owns(pg_temp.holder(9), 5), 'false', 'not a restricted profile');
select is(pg_temp.owns(pg_temp.holder(10), 6), 'false', 'not a frozen profile');
select is(pg_temp.owns(pg_temp.holder(11), 7), 'false', 'not a profile merged into another');
select is(pg_temp.owns(pg_temp.holder(12), 8), 'false', 'not a removed profile');
select is(pg_temp.owns(pg_temp.holder(4), 9), 'false', 'not an account of another college');
select is(pg_temp.owns(pg_temp.holder(5), 10), 'false', 'not a removed account');

-- ---- the write policies -------------------------------------------------------------------------------------------------------------
insert into app.intakes (id, tenant_id, academic_year) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28');
create temp table writes (n integer primary key, tbl text, ins text);
insert into writes values
  (1, 'applicants', 'insert into app.applicants (lead_id, tenant_id) values (%L, %L)'),
  (2, 'applicant_sensitive', 'insert into app.applicant_sensitive (lead_id, tenant_id, needs_support) values (%L, %L, true)'),
  (3, 'guardians', 'insert into app.guardians (lead_id, tenant_id, relation) values (%L, %L, ''mother'')'),
  (4, 'academic_records', 'insert into app.academic_records (lead_id, tenant_id, kind, qualification) values (%L, %L, ''class_12'', ''Science'')'),
  (5, 'applications', 'insert into app.applications (lead_id, tenant_id, intake_id) values (%L, %L, ''33333333-3333-4333-8333-000000000001'')');
grant select on writes to app_owner;
create function pg_temp.ins(p_sub uuid, p_lead integer, p_ins text) returns text
language sql as $$ select pg_temp.run(p_sub, format(p_ins, pg_temp.lead(p_lead), '11111111-1111-4111-8111-000000000001')) $$;

select is(pg_temp.ins(pg_temp.holder(3), 1, ins), 'error:42501', tbl || ': another person cannot add a row for them') from writes order by n;
select is(pg_temp.ins(pg_temp.holder(1), 1, ins), '1', tbl || ': the owner adds one') from writes order by n;
select is(pg_temp.run(pg_temp.holder(1), format('update app.%I set updated_at = now() where lead_id = %L', tbl, pg_temp.lead(1))), '1', tbl || ': and changes it') from writes order by n;
select is(pg_temp.run(pg_temp.holder(3), format('update app.%I set updated_at = now()', tbl)), '0', tbl || ': another person changes nothing') from writes order by n;
-- No WHERE, so only the policy on the new row can stop the move.
select is(pg_temp.run(pg_temp.holder(1), format('update app.%I set lead_id = %L', tbl, pg_temp.lead(12))), 'error:42501', tbl || ': the owner cannot move a row to another person') from writes order by n;
select is(pg_temp.run(pg_temp.holder(1), format('delete from app.%I', tbl)), '0', tbl || ': nobody deletes') from writes order by n;

create function pg_temp.history() returns text language sql as $$
  select format('insert into app.application_status_history (tenant_id, application_id, to_status) values (%L, %L, ''submitted'')',
    '11111111-1111-4111-8111-000000000001', (select id from app.applications where lead_id = pg_temp.lead(1)))
$$;
select is(pg_temp.run(pg_temp.holder(3), pg_temp.history()), 'error:42501', 'another person cannot add to the status history');
select is(pg_temp.run(pg_temp.holder(1), pg_temp.history()), '1', 'the owner can, through their application');
select is(pg_temp.run(pg_temp.holder(1), 'update app.application_status_history set updated_at = now()'), '0', 'and cannot change it');
select is(pg_temp.run(pg_temp.holder(1), 'delete from app.application_status_history'), '0', 'or delete it');

-- ---- the new columns ---------------------------------------------------------------------------------------------------------------
select throws_ok(format($$insert into app.academic_records (lead_id, tenant_id, kind) values (%L, '11111111-1111-4111-8111-000000000001', 'class_12')$$, pg_temp.lead(1)), '23505', null, 'one live record of each kind');
select lives_ok($$update app.academic_records set deleted_at = now()$$, 'a removed record');
select lives_ok(format($$insert into app.academic_records (lead_id, tenant_id, kind) values (%L, '11111111-1111-4111-8111-000000000001', 'class_12')$$, pg_temp.lead(1)), 'leaves room for a new one');
select throws_ok(format($$insert into app.academic_records (lead_id, tenant_id, kind) values (%L, '11111111-1111-4111-8111-000000000001', 'class_9')$$, pg_temp.lead(1)), '23514', null, 'the kinds are fixed');
select throws_ok(format($$insert into app.guardians (lead_id, tenant_id, relation) values (%L, '11111111-1111-4111-8111-000000000001', 'mother')$$, pg_temp.lead(1)), '23505', null, 'one guardian row for each relation');
select is((select form_ids::text || ':' || coalesce(resume_key, 'none') from app.applications where lead_id = pg_temp.lead(1)), '{}:none', 'a new application has no forms and no place to resume');
select ok(has_sequence_privilege('app_owner', 'app.application_number_seq', 'usage'), 'the functions can draw application numbers');
select ok(not has_sequence_privilege('authenticated', 'app.application_number_seq', 'usage'), 'and a client cannot');

select * from finish();
rollback;
