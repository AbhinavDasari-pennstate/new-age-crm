-- R2-M2: the staff list of applications (api.list_applications, api.application_counts). For every role the list is exactly
-- what the policies of the applications table let that role read, and the category filter is for the full sensitive grant only:
-- it is refused and audited for anyone else, and it never reaches further than the policies of applicant_sensitive do.
begin;
select plan(88);

create function pg_temp.val(p_sub uuid, p_stmt text, p_aal text default 'aal2', p_role text default null) returns text
language plpgsql as $fn$
declare v text; v_state text; v_role text := coalesce(p_role, case when p_sub is null then 'anon' else 'authenticated' end);
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', case when p_sub is null then 'anon' else 'authenticated' end, 'sub', p_sub, 'aal', p_aal))::text, true);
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

-- Short names: staff s(n), leads l(n), applications a(n).
create function pg_temp.s(n int) returns uuid language sql as $$ select ('44444444-4444-4444-8444-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.l(n int) returns uuid language sql as $$ select ('77777777-7777-4777-8777-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.a(n int) returns uuid language sql as $$ select ('abababab-abab-4bab-8bab-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.p(n int) returns uuid language sql as $$ select ('33333333-3333-4333-8333-' || lpad(n::text, 12, '0'))::uuid $$;

create function pg_temp.call(p_n int, p_filters jsonb default '{}', p_more text default '') returns jsonb
language sql as $fn$
  select case when v like 'error:%' then jsonb_build_object('code', v) else v::jsonb end
  from pg_temp.val(pg_temp.s(p_n), format('select api.list_applications(%L::jsonb%s)::text', p_filters, p_more)) v
$fn$;
create function pg_temp.counts(p_n int, p_filters jsonb default '{}') returns jsonb
language sql as $fn$ select pg_temp.val(pg_temp.s(p_n), format('select api.application_counts(%L::jsonb)::text', p_filters))::jsonb $fn$;
-- The listed applications by their short names, in the order of the answer.
create function pg_temp.ids(p jsonb) returns text language sql as $fn$
  select coalesce(string_agg(right(r.row ->> 'id', 2), ',' order by r.n), '') from jsonb_array_elements(p -> 'rows') with ordinality as r(row, n)
$fn$;
create function pg_temp.listed(p_n int, p_filters jsonb default '{}') returns text language sql as $fn$
  select coalesce(string_agg(x, ',' order by x), '') from unnest(string_to_array(pg_temp.ids(pg_temp.call(p_n, p_filters)), ',')) x
$fn$;
-- What the policies let the person read, as every api function reads. A removed application and a removed lead are in no list.
create function pg_temp.policy(p_n int, p_category text default null) returns text language sql as $fn$
  select coalesce(pg_temp.val(pg_temp.s(p_n), format(
    'select string_agg(right(a.id::text, 2), '','' order by a.id) from app.applications a
       where a.deleted_at is null and a.lead_id <> %L %s', pg_temp.l(7),
    case when p_category is null then '' else format('and exists (select 1 from app.applicant_sensitive x where x.lead_id = a.lead_id and x.category = %L)', p_category) end),
    'aal2', 'app_owner'), '')
$fn$;

-- Staff: 01 director, 02 administrator, 03 data protection, 04 team A leader, 05 counsellor (team A, owns L1, L2 and the
-- restricted, frozen and removed ones), 06 counsellor (team B, owns L3), 07 telecaller, 08 leadership, 09 scrutiny
-- (fee paid and under scrutiny, P1), 10 merit and offers (P2), 11 accounts (P1), 12 counsellor of team B (owns L4) who is
-- also a scrutiny officer for submitted applications of P2. 55..01 is L1's own account.
insert into auth.users (id, email)
select pg_temp.s(n), 'al' || n || '@al.invalid' from generate_series(1, 12) n;
insert into auth.users (id, email) values ('55555555-5555-4555-8555-000000000001', 'applicant@al.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One'), ('11111111-1111-4111-8111-000000000002', 'College Two');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.programmes (id, tenant_id, name, name_hi, level) values
  (pg_temp.p(1), '11111111-1111-4111-8111-000000000001', 'BSc Physics', 'बीएससी भौतिकी', 'UG'),
  (pg_temp.p(2), '11111111-1111-4111-8111-000000000001', 'MA English', null, 'PG'),
  (pg_temp.p(3), '11111111-1111-4111-8111-000000000001', 'BCom', null, 'UG'),
  (pg_temp.p(9), '11111111-1111-4111-8111-000000000002', 'Elsewhere', null, 'UG');
insert into app.intakes (id, tenant_id, academic_year) values
  ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28'),
  ('eeeeeeee-eeee-4eee-8eee-000000000002', '11111111-1111-4111-8111-000000000001', '2026-27'),
  ('eeeeeeee-eeee-4eee-8eee-000000000009', '11111111-1111-4111-8111-000000000002', '2027-28');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000001', 'Team B');
insert into app.staff_users (id, tenant_id, name)
select pg_temp.s(n), '11111111-1111-4111-8111-000000000001', 'Staff ' || n from generate_series(1, 12) n;
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select '11111111-1111-4111-8111-000000000001', pg_temp.s(v.n), (select id from app.roles where code = v.role), v.team::uuid, v.progs, v.stages
from (values
  (1, 'DIR', null, '{}'::uuid[], '{}'::text[]),
  (2, 'ADM', null, '{}', '{}'),
  (3, 'DPO', null, '{}', '{}'),
  (4, 'TL', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  (5, 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  (6, 'CNS', '22222222-2222-4222-8222-000000000002', '{}', '{}'),
  (7, 'TC', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  (8, 'LDR', null, '{}', '{}'),
  (9, 'SCR', null, array[pg_temp.p(1)], array['fee_paid', 'under_scrutiny']),
  (10, 'MOF', null, array[pg_temp.p(2)], '{}'),
  (11, 'ACC', null, array[pg_temp.p(1)], array['under_scrutiny']),
  (12, 'CNS', '22222222-2222-4222-8222-000000000002', '{}', '{}'),
  (12, 'SCR', null, array[pg_temp.p(2)], array['submitted'])
) as v(n, role, team, progs, stages);
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self');

-- L2 is under 18; the date of birth of L8 is not known, which counts as under 18 everywhere. L8 has no owner.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, owner_id, team_id, dob_declared)
select pg_temp.l(v.n), '11111111-1111-4111-8111-000000000001', 'NA-27-AL000' || v.n, 'First' || v.n, 'Last' || v.n,
  case when v.owner is null then null else pg_temp.s(v.owner) end, v.team::uuid, v.dob::date
from (values
  (1, 5, '22222222-2222-4222-8222-000000000001', '2000-01-01'),
  (2, 5, '22222222-2222-4222-8222-000000000001', '2012-01-01'),
  (3, 6, '22222222-2222-4222-8222-000000000002', '2000-01-01'),
  (4, 12, '22222222-2222-4222-8222-000000000002', '2000-01-01'),
  (5, 5, '22222222-2222-4222-8222-000000000001', '2000-01-01'),
  (6, 5, '22222222-2222-4222-8222-000000000001', '2000-01-01'),
  (7, 5, '22222222-2222-4222-8222-000000000001', '2000-01-01'),
  (8, null, null, null)
) as v(n, owner, team, dob);
insert into app.leads (id, tenant_id, enquiry_ref, first_name, dob_declared) values (pg_temp.l(9), '11111111-1111-4111-8111-000000000002', 'NA-27-AL0009', 'Other', '2000-01-01');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver)
values ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', pg_temp.l(1), 'self', true, true, true, true);

-- 01..04 and 09 are listed. 05 restricted, 06 frozen, 07 on a removed lead, 08 a removed application, 10 another college's
-- (naming this college's programmes, which nothing stops a row from doing).
insert into app.applications (id, tenant_id, lead_id, intake_id, application_number, programme_ids, status, quota, updated_at, submitted_at, deleted_at)
select pg_temp.a(v.n), v.tenant::uuid, pg_temp.l(v.lead), ('eeeeeeee-eeee-4eee-8eee-00000000000' || v.intake)::uuid,
  case when v.status = 'draft' then null else 'NA-A27-' || lpad(v.n::text, 6, '0') end, v.progs, v.status, v.quota,
  now() - make_interval(days => v.age), case when v.status = 'draft' then null else now() - make_interval(days => v.age) end, case when v.n = 8 then now() end
from (values
  (1, '11111111-1111-4111-8111-000000000001', 1, 1, array[pg_temp.p(1)], 'under_scrutiny', 'general', 5),
  (2, '11111111-1111-4111-8111-000000000001', 2, 1, array[pg_temp.p(2)], 'draft', 'management', 1),
  (3, '11111111-1111-4111-8111-000000000001', 3, 1, array[pg_temp.p(1), pg_temp.p(2)], 'submitted', 'nri', 3),
  (4, '11111111-1111-4111-8111-000000000001', 4, 2, array[pg_temp.p(2)], 'draft', 'general', 2),
  (5, '11111111-1111-4111-8111-000000000001', 5, 1, array[pg_temp.p(1), pg_temp.p(2)], 'under_scrutiny', 'general', 1),
  (6, '11111111-1111-4111-8111-000000000001', 6, 1, array[pg_temp.p(1), pg_temp.p(2)], 'under_scrutiny', 'general', 1),
  (7, '11111111-1111-4111-8111-000000000001', 7, 1, array[pg_temp.p(1), pg_temp.p(2)], 'under_scrutiny', 'general', 1),
  (8, '11111111-1111-4111-8111-000000000001', 1, 2, array[pg_temp.p(1), pg_temp.p(2)], 'under_scrutiny', 'general', 1),
  (9, '11111111-1111-4111-8111-000000000001', 8, 1, array[pg_temp.p(3)], 'fee_paid', 'general', 4),
  (10, '11111111-1111-4111-8111-000000000002', 9, 9, array[pg_temp.p(1), pg_temp.p(2)], 'under_scrutiny', 'general', 1)
) as v(n, tenant, lead, intake, progs, status, quota, age);
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.l(5);
update app.leads set erasure_state = 'restricted', frozen_at = now() where id = pg_temp.l(6);
update app.leads set deleted_at = now() where id = pg_temp.l(7);
insert into app.applicant_sensitive (lead_id, tenant_id, category)
select pg_temp.l(v.n), '11111111-1111-4111-8111-000000000001', v.c
from (values (1, 'sc'), (2, 'obc_ncl'), (3, 'gen'), (4, 'st'), (5, 'sc'), (6, 'sc'), (7, 'sc'), (8, 'ews')) v(n, c);

-- ---- scope -------------------------------------------------------------------------------------------------------------
select is(pg_temp.listed(1), '01,02,03,04,09', 'the director: every application of the college that is not restricted, frozen or removed');
select is(pg_temp.listed(4), '01,02', 'a team leader: the leads of the team');
select is(pg_temp.listed(5), '01,02', 'a counsellor: their own leads');
select is(pg_temp.listed(6), '03', 'the other counsellor: their own lead');
select is(pg_temp.listed(9), '01', 'scrutiny: the queue stages of their programmes');
select is(pg_temp.listed(10), '02,03,04', 'merit and offers: the applications of their programmes');
select is(pg_temp.listed(12), '03,04', 'two roles: the two scopes together');
select is(pg_temp.listed(n), pg_temp.policy(n), format('staff %s: the list is what the table policy reads', n))
from unnest(array[1, 4, 5, 6, 9, 10, 12]) n;
select is(pg_temp.policy(n), '', format('staff %s: the policy reads no application', n)) from unnest(array[2, 3, 7, 8, 11]) n;
select is((pg_temp.call(n) ->> 'code') || ' ' || ((pg_temp.call(n) -> 'rows') is null), 'no_access true', format('staff %s: no list', n))
from unnest(array[2, 3, 7, 8, 11]) n;
select is(pg_temp.counts(7) ->> 'code', 'no_access', 'and no counts');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'select api.list_applications()::text')::jsonb ->> 'code', 'no_access', 'an applicant has no staff list');
select is(pg_temp.val(null, 'select api.list_applications()::text'), 'error:42501', 'anonymous cannot call it');
select is(pg_temp.val(null, 'select api.application_counts()::text'), 'error:42501', 'nor the counts');
select is(pg_temp.val(pg_temp.s(1), 'select api.list_applications()::text', 'aal1')::jsonb ->> 'code', 'mfa_required', 'without the second factor nothing is listed');
select is(pg_temp.val(pg_temp.s(1), 'select api.application_counts()::text', 'aal1')::jsonb ->> 'code', 'mfa_required', 'or counted');

-- ---- counts ------------------------------------------------------------------------------------------------------------
select is(pg_temp.counts(1) -> 'counts', '{"draft": 2, "submitted": 1, "fee_paid": 1, "under_scrutiny": 1}'::jsonb, 'the director''s counts by status');
select is(pg_temp.counts(5) -> 'counts', '{"draft": 1, "under_scrutiny": 1}'::jsonb, 'a counsellor counts their own only');
select is(pg_temp.counts(10, '{"status": "draft", "quota": "general"}') -> 'counts', '{"draft": 1}'::jsonb, 'counts keep every filter but the status');

-- ---- the rows ----------------------------------------------------------------------------------------------------------
select is(pg_temp.ids(pg_temp.call(1)), '02,04,03,09,01', 'newest change first');
select is((pg_temp.call(1) ->> 'total') || ' ' || (pg_temp.call(1, '{}', ', 2, 2') ->> 'total'), '5 5', 'the total is of the whole list');
select is(pg_temp.ids(pg_temp.call(1, '{}', ', 2, 2')), '03,09', 'a page of it');
select is(
  (select r - 'updated_at' - 'submitted_at' from jsonb_array_elements(pg_temp.call(1) -> 'rows') r where r ->> 'id' = pg_temp.a(3)::text),
  jsonb_build_object('id', pg_temp.a(3), 'application_number', 'NA-A27-000003', 'first_name', 'First3', 'last_name', 'Last3', 'lead_id', pg_temp.l(3),
    'programmes', jsonb_build_array(
      jsonb_build_object('id', pg_temp.p(1), 'name', jsonb_build_object('en', 'BSc Physics', 'hi', 'बीएससी भौतिकी')),
      jsonb_build_object('id', pg_temp.p(2), 'name', jsonb_build_object('en', 'MA English', 'hi', 'MA English'))),
    'academic_year', '2027-28', 'quota', 'nri', 'status', 'submitted', 'owner_name', 'Staff 6', 'minor', false),
  'a row: the number, the name, the programmes in order, the intake, quota, status, owner and age; no contact and no category');
select is((select count(*)::int from jsonb_array_elements(pg_temp.call(1) -> 'rows') r where r ? 'updated_at' and r ? 'submitted_at' and (r ->> 'minor')::boolean), 2,
  'under 18, and an age nobody gave');
select ok(pg_temp.call(n)::text !~* 'categor|obc_ncl|"(sc|st|ews|gen)"' and pg_temp.counts(n)::text !~* 'categor|obc_ncl', format('staff %s: no answer carries a category', n))
from unnest(array[1, 4, 5, 9, 10]) n;
-- The link to the lead record is there only for a lead the person can read.
create function pg_temp.links_agree(p_n int) returns boolean language plpgsql as $fn$
declare r jsonb; v_lead uuid; v_read boolean;
begin
  for r in select * from jsonb_array_elements(pg_temp.call(p_n) -> 'rows') loop
    select lead_id into v_lead from app.applications where id = (r ->> 'id')::uuid;
    v_read := pg_temp.val(pg_temp.s(p_n), format('select (api.get_lead(%L) is not null)::text', v_lead)) = 'true';
    if (r ->> 'lead_id' is not null) is distinct from v_read then return false; end if;
    if v_read and r ->> 'lead_id' <> v_lead::text then return false; end if;
  end loop;
  return true;
end
$fn$;
select ok(pg_temp.links_agree(n), format('staff %s: lead_id exactly where the lead record opens', n)) from unnest(array[1, 4, 5, 9, 10, 12]) n;
select is((select count(*)::int from jsonb_array_elements(pg_temp.call(10) -> 'rows') r where r ->> 'lead_id' is not null), 0, 'merit and offers reads no lead');

-- ---- filters -----------------------------------------------------------------------------------------------------------
select is(pg_temp.listed(1, '{"status": "draft"}'), '02,04', 'by status');
select is(pg_temp.listed(1, jsonb_build_object('programme_id', pg_temp.p(2))), '02,03,04', 'by programme, any choice');
select is(pg_temp.listed(1, '{"intake_id": "eeeeeeee-eeee-4eee-8eee-000000000002"}'), '04', 'by intake');
select is(pg_temp.listed(1, '{"quota": "nri"}'), '03', 'by quota');
select is(pg_temp.listed(1, '{"minor": "true"}') || ' ' || pg_temp.listed(1, '{"minor": "false"}'), '02,09 01,03,04', 'under 18 or not');
select is(pg_temp.listed(1, '{"q": "na-a27-000003"}') || ' ' || pg_temp.listed(1, '{"q": "NA-27-AL0001"}') || ' ' || pg_temp.listed(1, '{"q": " NA-27-AL "}'),
  '03 01 01,02,03,04,09', 'a search on the application number or the enquiry reference, from its start');
select is(pg_temp.listed(1, '{"q": "%"}') || pg_temp.listed(1, '{"q": "First3"}'), '', 'no wildcard, and no name search');
select is(pg_temp.listed(5, '{"q": "NA-27-AL0003"}'), '', 'a search stays inside the scope');
select is(pg_temp.listed(1, '{"status": "nonsense", "intake_id": "x"}'), '', 'a value that names nothing lists nothing');

-- ---- the category filter -----------------------------------------------------------------------------------------------
select is(pg_temp.listed(1, '{"category": "sc"}'), '01', 'the director filters by category');
select is(pg_temp.counts(1, '{"category": "sc"}') -> 'counts', '{"under_scrutiny": 1}'::jsonb, 'and the counts follow');
select is(
  (select count(*) || ' ' || min(table_name) || ' ' || min(array_to_string(fields, ',')) from app.audit_log
    where action = 'privileged_read' and actor_id = pg_temp.s(1)),
  '2 applicant_sensitive category', 'each use writes one privileged_read row');
select is((select count(*)::int from app.audit_log where action = 'privileged_read' and detail::text ~ '"(sc|st|ews|gen|obc_ncl)"'), 0, 'which does not say the value');
select is(pg_temp.listed(1) || ' ' || (select count(*) from app.audit_log where action = 'privileged_read' and actor_id = pg_temp.s(1)), '01,02,03,04,09 2',
  'a list without the filter reads no category and writes none');
select is((pg_temp.call(n, '{"category": "sc"}') ->> 'code') || ' ' || ((pg_temp.call(n, '{"category": "sc"}') -> 'rows') is null), 'not_permitted true',
  format('staff %s: the category filter is refused', n)) from unnest(array[4, 5]) n;
select is((pg_temp.counts(n, '{"category": "sc"}') ->> 'code') || ' ' || ((pg_temp.counts(n, '{"category": "sc"}') -> 'counts') is null), 'not_permitted true',
  format('staff %s: nor can it be counted', n)) from unnest(array[4, 5]) n;
select is((select count(*)::int from app.audit_log where action = 'access_denied' and actor_id = pg_temp.s(5) and detail ->> 'kind' = 'application_list'
    and detail ->> 'code' = 'not_permitted'), 4, 'and every refusal is in the log');
select is((select count(*)::int from app.audit_log where action = 'privileged_read' and actor_id in (pg_temp.s(4), pg_temp.s(5))), 0, 'a refusal reads nothing');
select is(pg_temp.listed(n, jsonb_build_object('category', c)), pg_temp.policy(n, c), format('staff %s, %s: only the applicants whose record the policy reads', n, c))
from unnest(array[1, 9, 10, 12]) n, unnest(array['gen', 'obc_ncl', 'sc', 'st']) c;
-- A scrutiny officer who also counsels learns no category of the leads reached only as a counsellor.
select is(pg_temp.listed(12, '{"category": "st"}') || '|' || pg_temp.listed(12, '{"category": "gen"}'), '|03', 'two roles: own lead stays unfiltered');
select is(pg_temp.counts(12, '{"category": "st"}') -> 'counts', '{}'::jsonb, 'and uncounted');

select * from finish();
rollback;
