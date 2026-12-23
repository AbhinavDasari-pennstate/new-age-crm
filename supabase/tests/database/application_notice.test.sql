-- R2-M2: consent to application processing. The notice's two optional sections (application for an adult,
-- application_parent for a parent): their shape, publishing both languages together, the ledger accepting a purpose of
-- either, the label a consent reads, and api.give_application_consent.
begin;
select plan(45);

create function pg_temp.val(p_sub uuid, p_stmt text, p_role text default null) returns text
language plpgsql as $fn$
declare v text; v_state text; v_role text := coalesce(p_role, case when p_sub is null then 'anon' else 'authenticated' end);
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', v_role, 'sub', p_sub))::text, true);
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

-- A section of a notice that requires p_required and also offers p_optional.
create function pg_temp.sec(p_label text, p_required text, p_optional text default null) returns jsonb
language sql as $fn$
  select jsonb_build_object('title', p_label, 'intro', 'i', 'withdrawal', 'w', 'fields', jsonb_build_array(jsonb_build_object('key', 'name', 'label', 'Name')),
    'purposes', jsonb_build_array(jsonb_build_object('purpose', p_required, 'label', p_label, 'detail', 'd', 'required', true))
      || case when p_optional is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('purpose', p_optional, 'label', 'opt', 'detail', 'd', 'required', false)) end)
$fn$;
create function pg_temp.notice() returns jsonb language sql as $fn$
  select pg_temp.sec('main', 'counselling_contact')
    || jsonb_build_object('parent', pg_temp.sec('par', 'counselling_contact'),
         'application', pg_temp.sec('APP self', 'application_processing'),
         'application_parent', pg_temp.sec('APP parent', 'application_processing'))
$fn$;

-- ---- the shape -------------------------------------------------------------------------------------------------------------
select is(app.consent_notice_problem(pg_temp.notice()), null, 'a notice with both application sections is valid');
select is(app.consent_notice_problem(pg_temp.notice() - 'application' - 'application_parent'), null, 'one without them is still valid');
select matches(app.consent_notice_problem(pg_temp.notice() - 'application_parent'), 'come together', 'application alone is refused');
select matches(app.consent_notice_problem(pg_temp.notice() - 'application'), 'come together', 'application_parent alone is refused');
select matches(app.consent_notice_problem(jsonb_set(pg_temp.notice(), '{application,purposes,0,required}', 'false')), '^application section: application processing', 'application processing must be required');
select matches(app.consent_notice_problem(jsonb_set(pg_temp.notice(), '{application_parent}', pg_temp.sec('x', 'counselling_contact'))), '^application_parent section: application processing', 'the counselling contact is not what it asks for');
select matches(app.consent_notice_problem(jsonb_set(pg_temp.notice(), '{application}', pg_temp.sec('x', 'application_processing', 'marketing_email'))), 'no marketing and no sharing', 'no marketing in the adult application section');
select matches(app.consent_notice_problem(jsonb_set(pg_temp.notice(), '{application_parent}', pg_temp.sec('x', 'application_processing', 'sharing_with_partner'))), 'no marketing and no sharing', 'no sharing in the parent one');
select matches(app.consent_notice_problem(jsonb_set(pg_temp.notice(), '{application,parent}', pg_temp.sec('x', 'counselling_contact'))), 'holds no section of its own', 'no section inside an application section');
select matches(app.consent_notice_problem(jsonb_set(pg_temp.notice(), '{parent,application}', pg_temp.sec('x', 'application_processing'))), 'holds no section of its own', 'nor one inside the parent section');
select matches(app.consent_notice_problem(pg_temp.notice() #- '{application,title}'), '^application section: title', 'a section is checked like a notice');
select matches(app.consent_notice_problem(jsonb_set(pg_temp.notice(), '{application}', '"text"')), 'holds no section of its own', 'a section is an object');

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');

create function pg_temp.publish(p_en jsonb, p_hi jsonb) returns text language sql as $fn$
  select pg_temp.val(null, format('select api.svc_publish_consent_notice(%L, %L)::text', p_en, p_hi), 'service_role')
$fn$;
select is(pg_temp.publish(pg_temp.notice(), pg_temp.notice() - 'application' - 'application_parent'), 'error:22023', 'English with application sections, Hindi without: refused');
select is(pg_temp.publish(pg_temp.notice(), jsonb_set(pg_temp.notice(), '{application}', pg_temp.sec('x', 'application_processing', 'scholarship_assessment'))), 'error:22023', 'the two languages list different purposes in application: refused');
select is(pg_temp.publish(pg_temp.notice(), jsonb_set(pg_temp.notice(), '{application_parent}', pg_temp.sec('x', 'application_processing', 'scholarship_assessment'))), 'error:22023', 'and in application_parent');
select is((select count(*) from app.consent_notices), 0::bigint, 'nothing was published');
-- Version 1 has no application sections, version 2 does.
select matches(pg_temp.publish(pg_temp.notice() - 'application' - 'application_parent', pg_temp.notice() - 'application' - 'application_parent'), '"version": 1', 'a notice without them publishes');

-- ---- the people -------------------------------------------------------------------------------------------------------------
-- 1 an adult applicant (lead 1), 2 a parent verified by declaration (lead 2, a child of 12), 3 someone else, 4 a parent verified by
-- DigiLocker (lead 3, a child), 5 a self account that is a minor (lead 4), 6 the parent of an adult (lead 5), 7 and 8 adults on a
-- restricted and a frozen profile (leads 6 and 7).
create function pg_temp.lead(n integer) returns uuid language sql immutable as $$ select ('77777777-7777-4777-8777-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.holder(n integer) returns uuid language sql immutable as $$ select ('55555555-5555-4555-8555-' || lpad(n::text, 12, '0'))::uuid $$;
insert into auth.users (id, email) select pg_temp.holder(n), 'h' || n || '@note.invalid' from generate_series(1, 8) n;
insert into app.account_holders (id, tenant_id, kind, interim_ref, interim_verified_at, digilocker_ref, digilocker_verified_at) values
  (pg_temp.holder(1), '11111111-1111-4111-8111-000000000001', 'self', null, null, null, null),
  (pg_temp.holder(2), '11111111-1111-4111-8111-000000000001', 'parent', 'LAW-1', now(), null, null),
  (pg_temp.holder(3), '11111111-1111-4111-8111-000000000001', 'self', null, null, null, null),
  (pg_temp.holder(4), '11111111-1111-4111-8111-000000000001', 'parent', null, null, 'dl-token', now()),
  (pg_temp.holder(5), '11111111-1111-4111-8111-000000000001', 'self', null, null, null, null),
  (pg_temp.holder(6), '11111111-1111-4111-8111-000000000001', 'parent', 'LAW-1', now(), null, null),
  (pg_temp.holder(7), '11111111-1111-4111-8111-000000000001', 'self', null, null, null, null),
  (pg_temp.holder(8), '11111111-1111-4111-8111-000000000001', 'self', null, null, null, null);
insert into app.leads (id, tenant_id, enquiry_ref, first_name, dob_declared, erasure_state, restricted_at, frozen_at)
select pg_temp.lead(n), '11111111-1111-4111-8111-000000000001', 'NA-27-CN' || lpad(n::text, 4, '0'), 'L' || n,
  case when n in (2, 3, 4, 5) then (current_date - interval '12 years')::date else date '2000-01-01' end,
  case when n in (6, 7) then 'restricted' else 'none' end, case when n = 6 then now() end, case when n = 7 then now() end
from generate_series(1, 7) n;
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, consent_giver, can_view)
select '11111111-1111-4111-8111-000000000001', pg_temp.holder(h), pg_temp.lead(l), r, true, true, true
from (values (1, 1, 'self'), (2, 2, 'parent'), (4, 3, 'legal_guardian'), (5, 4, 'self'), (6, 5, 'parent'), (7, 6, 'self'), (8, 7, 'self')) v(h, l, r);
-- A child on lead 5 who has turned 18 since (a parent link cannot be made on an adult), before the handover.
update app.leads set dob_declared = date '2000-01-01' where id = pg_temp.lead(5);

create function pg_temp.notice_id(p_lang text default 'en') returns uuid language sql as $$
  select id from app.consent_notices where language = p_lang order by version desc limit 1 $$;
grant execute on function pg_temp.notice_id(text), pg_temp.lead(integer) to authenticated;
create function pg_temp.give(p_holder integer, p_lead integer, p_notice uuid default null) returns text language sql as $$
  select pg_temp.val(pg_temp.holder(p_holder), format('select (api.give_application_consent(%L, %L))->>''status''', pg_temp.lead(p_lead), coalesce(p_notice, pg_temp.notice_id())))
$$;
create function pg_temp.consents(p_lead integer) returns bigint language sql as $$
  select count(*) from app.consents where lead_id = pg_temp.lead(p_lead) $$;

select is(pg_temp.give(1, 1), 'closed', 'the current notice has no application section: nobody can apply');
select is(pg_temp.consents(1), 0::bigint, 'and nothing is written');
create temp table v1 as select pg_temp.notice_id() as id;
grant select on v1 to authenticated;
select matches(pg_temp.publish(pg_temp.notice(), pg_temp.notice()), '"version": 2', 'the notice with the sections publishes');
select is(pg_temp.give(1, 1, (select id from v1)), 'notice_changed', 'an old notice is refused');

select is(pg_temp.give(3, 1), 'no_access', 'another person cannot consent for the profile');
select is((select count(*) from app.audit_log where action = 'access_denied' and actor_id = pg_temp.holder(3) and row_id = pg_temp.lead(1)::text), 1::bigint, 'the refusal is in the audit log');
select is(pg_temp.give(7, 6), 'no_access', 'a restricted profile takes no consent');
select is(pg_temp.give(8, 7), 'no_access', 'nor a frozen one');
select is(pg_temp.val(null, format('select api.give_application_consent(%L, %L)::text', pg_temp.lead(1), pg_temp.notice_id())), 'error:42501', 'the anon role cannot call it');
select is(pg_temp.give(5, 4), 'not_adult', 'a self account must be an adult');
select is(pg_temp.give(6, 5), 'child_is_adult', 'a parent does not consent for an adult');
select is(pg_temp.consents(4) + pg_temp.consents(5) + pg_temp.consents(6) + pg_temp.consents(7), 0::bigint, 'no refused call wrote anything');

select is(pg_temp.give(1, 1), 'given', 'an adult applicant consents');
select is(
  (select concat_ws('|', purpose, channel, given_by_relation, (given_by = pg_temp.holder(1))::text, coalesce(verification_method, 'none'), (notice_id = pg_temp.notice_id())::text)
   from app.consents where lead_id = pg_temp.lead(1)),
  'application_processing|portal|self|true|none|true', 'the ledger row: the purpose, the account, the notice');
select is(pg_temp.give(1, 1), 'given', 'asked again, the answer is given');
select is(pg_temp.consents(1), 1::bigint, 'and no second row');
select is(pg_temp.give(2, 2), 'given', 'a verified parent consents for a child');
select is(
  (select concat_ws('|', given_by_relation, verification_method, verification_ref, (verified_at is not null)::text) from app.consents where lead_id = pg_temp.lead(2)),
  'parent|interim_declaration|LAW-1|true', 'with the parent verification, as the parent start writes it');
select is(pg_temp.give(4, 3), 'given', 'so does a guardian verified by DigiLocker');
select is(
  (select concat_ws('|', given_by_relation, verification_method, verification_ref) from app.consents where lead_id = pg_temp.lead(3)),
  'legal_guardian|digilocker|dl-token', 'under that method');

-- The label each reads is from their own section.
select is((select app.consent_labels(notice_id, purpose, given_by_relation) ->> 'en' from app.consents where lead_id = pg_temp.lead(1)), 'APP self', 'an adult reads the application section');
select is((select app.consent_labels(notice_id, purpose, given_by_relation) ->> 'en' from app.consents where lead_id = pg_temp.lead(2)), 'APP parent', 'a parent reads application_parent');
select is((select app.consent_labels(notice_id, 'counselling_contact', 'self') ->> 'en' from app.consents where lead_id = pg_temp.lead(1)), 'main', 'other purposes read as before');

-- The ledger takes a purpose of either application section, and still no other.
select lives_ok(format($$insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel)
  values ('11111111-1111-4111-8111-000000000001', %L, 'application_processing', now(), %L, 'portal')$$, pg_temp.lead(1), pg_temp.notice_id()), 'a withdrawal may name it');
select throws_ok(format($$insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
  values ('11111111-1111-4111-8111-000000000001', %L, 'marketing_sms', now(), %L, 'portal')$$, pg_temp.lead(1), pg_temp.notice_id()), '23514', null, 'a purpose no section lists is refused');
select is(pg_temp.give(1, 1), 'given', 'after a withdrawal the person can consent again');
select is(pg_temp.consents(1), 3::bigint, 'which is a new row');

-- With the parent path closed, no consent is taken for a child.
update app.settings set parent_path_signoff_ref = null;
insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel)
values ('11111111-1111-4111-8111-000000000001', pg_temp.lead(2), 'application_processing', now(), pg_temp.notice_id(), 'portal');
select is(pg_temp.give(2, 2), 'closed', 'the parent path is closed');

select * from finish();
rollback;
