-- R2-M2: the purge clock reads the application too. A closed lead past its period with an application that changed inside
-- the period is not due, whichever R2 table holds the change. Every person here has a row in all fourteen tables that hold
-- something about them, all 800 days old; each case then moves one table's row to 100 days ago. The period is two years.
begin;
select plan(24);

create function pg_temp.lead(n integer) returns uuid language sql immutable as $$ select ('77777777-7777-4777-8777-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.app_id(n integer) returns uuid language sql immutable as $$ select ('99999999-9999-4999-8999-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.ago(n integer) returns timestamptz language sql stable as $$ select now() - make_interval(days => n) $$;
create function pg_temp.purge(p_now timestamptz) returns jsonb
language plpgsql as $fn$
declare v jsonb;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  v := api.svc_purge_run(p_now);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;
create function pg_temp.notices(n integer) returns bigint language sql as $$ select count(*) from app.privacy_notices where lead_id = pg_temp.lead(n) $$;

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open'),
  ('11111111-1111-4111-8111-000000000001', 'lost', 'Lost', 'Lost', 40, 'closed');
select api.svc_seed_retention_policies();
update app.retention_policies set period_days = 730 where rule_key = 'non_converted_lead';
insert into app.programmes (id, tenant_id, name, level) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG');
insert into app.intakes (id, tenant_id, academic_year) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28');
insert into app.seat_matrix (id, tenant_id, programme_id, intake_id, category, sanctioned) values
  ('44444444-4444-4444-8444-0000000000a1', '11111111-1111-4111-8111-000000000001', '22222222-2222-4222-8222-000000000001', '33333333-3333-4333-8333-000000000001', 'gen', 100);
insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules) values
  ('11111111-1111-4111-8111-000000000001', '22222222-2222-4222-8222-000000000001', '33333333-3333-4333-8333-000000000001', 1, '{}');
insert into app.score_imports (id, tenant_id, intake_id, programme_ids, label, sha256, heading, rows_total, matched) values
  ('44444444-4444-4444-8444-0000000000c1', '11111111-1111-4111-8111-000000000001', '33333333-3333-4333-8333-000000000001', array['22222222-2222-4222-8222-000000000001']::uuid[], 'x', repeat('0', 64), 'Score', 1, 1);
insert into app.merit_lists (id, tenant_id, programme_id, intake_id, round, category) values
  ('44444444-4444-4444-8444-0000000000b1', '11111111-1111-4111-8111-000000000001', '22222222-2222-4222-8222-000000000001', '33333333-3333-4333-8333-000000000001', 1, 'gen');

-- A closed lead last touched 800 days ago.
create function pg_temp.add_lead(n integer, p_duplicate_of integer default null) returns void language sql as $$
  insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, stage, created_at, updated_at, last_activity_at, duplicate_of)
  values (pg_temp.lead(n), '11111111-1111-4111-8111-000000000001', 'NA-27-AD' || lpad(n::text, 4, '0'), 'P' || n, '98xxxxxx01', 'lost',
          pg_temp.ago(900), pg_temp.ago(800), pg_temp.ago(800), case when p_duplicate_of is null then null else pg_temp.lead(p_duplicate_of) end)
$$;

-- One row in every table that holds something about the person.
create function pg_temp.add_rows(n integer) returns void language plpgsql as $fn$
declare
  t constant uuid := '11111111-1111-4111-8111-000000000001';
  v_lead uuid := pg_temp.lead(n);
  v_app uuid := pg_temp.app_id(n);
  v_pay uuid := gen_random_uuid();
begin
  insert into app.applicants (lead_id, tenant_id) values (v_lead, t);
  insert into app.applicant_sensitive (lead_id, tenant_id) values (v_lead, t);
  insert into app.guardians (tenant_id, lead_id, relation) values (t, v_lead, 'mother');
  insert into app.academic_records (tenant_id, lead_id, kind) values (t, v_lead, 'class_12');
  insert into app.applications (id, tenant_id, lead_id, intake_id) values (v_app, t, v_lead, '33333333-3333-4333-8333-000000000001');
  insert into app.application_status_history (tenant_id, application_id, to_status) values (t, v_app, 'draft');
  insert into app.documents (tenant_id, application_id, doc_type, s3_key) values (t, v_app, 'photo', 'k' || n);
  insert into app.offers (tenant_id, application_id, programme_id) values (t, v_app, '22222222-2222-4222-8222-000000000001');
  insert into app.payments (id, tenant_id, application_id, payer, purpose, amount_paise) values (v_pay, t, v_app, 'applicant', 'application_fee', 100);
  insert into app.refunds (tenant_id, application_id, payment_id, reason, amount_paise) values (t, v_app, v_pay, 'r', 1);
  insert into app.merit_list_entries (tenant_id, merit_list_id, application_id, rank_overall, rank_category, score) values (t, '44444444-4444-4444-8444-0000000000b1', v_app, n, n, 1);
  insert into app.entrance_scores (tenant_id, application_id, programme_id, score, import_id)
  values (t, v_app, '22222222-2222-4222-8222-000000000001', 1, '44444444-4444-4444-8444-0000000000c1');
  insert into app.waitlist_entries (tenant_id, programme_id, intake_id, round, category, application_id, position)
  values (t, '22222222-2222-4222-8222-000000000001', '33333333-3333-4333-8333-000000000001', 1, 'gen', v_app, n);
  insert into app.seat_allocations (tenant_id, seat_matrix_id, application_id, lead_id, intake_id, status)
  values (t, '44444444-4444-4444-8444-0000000000a1', v_app, v_lead, '33333333-3333-4333-8333-000000000001', 'released');
end
$fn$;

create temp table cases (n integer primary key, tbl text, by_lead boolean);
insert into cases values
  (1, 'applicants', true), (2, 'applicant_sensitive', true), (3, 'guardians', true), (4, 'academic_records', true), (5, 'applications', true),
  (6, 'application_status_history', false), (7, 'documents', false), (8, 'offers', false), (9, 'payments', false), (10, 'refunds', false),
  (11, 'merit_list_entries', false), (12, 'waitlist_entries', false), (13, 'seat_allocations', true), (21, 'entrance_scores', false);

-- 14: every row old (due). 15: only the application's created_at is recent. 16: no application at all (due). 17 and 18: a
-- person and the profile merged into them, whose application changed. 19: an erasure approval. 20: the application changes
-- after the notice.
do $$
declare i integer;
begin
  for i in select n from cases union all select unnest(array[14, 15, 17, 19, 20]) loop
    perform pg_temp.add_lead(i);
  end loop;
  perform pg_temp.add_lead(16);
  perform pg_temp.add_lead(18, 17);
  for i in select n from cases union all select unnest(array[14, 15, 18, 19, 20]) loop
    perform pg_temp.add_rows(i);
  end loop;
end
$$;
do $$
declare t text;
begin
  for t in select tbl from cases loop
    execute format('update app.%I set created_at = pg_temp.ago(800), updated_at = pg_temp.ago(800)', t);
  end loop;
end
$$;
do $$
declare c record;
begin
  for c in select * from cases loop
    execute format('update app.%I set updated_at = pg_temp.ago(100) where %s', c.tbl,
      case when c.by_lead then 'lead_id = pg_temp.lead($1)' else 'application_id = pg_temp.app_id($1)' end) using c.n;
  end loop;
end
$$;
update app.applications set created_at = pg_temp.ago(100) where id = pg_temp.app_id(15);
update app.applications set updated_at = pg_temp.ago(100) where id in (pg_temp.app_id(18), pg_temp.app_id(19));

-- ---- the notice --------------------------------------------------------------------------------------------------------------------
select is(pg_temp.purge(now()) ->> 'queued_notices', '3', 'three people are due: the two with nothing recent and the one whose application is still to change');
select is(pg_temp.notices(n), 0::bigint, tbl || ': a row changed inside the period keeps the person, so no notice') from cases order by n;
select is(pg_temp.notices(15), 0::bigint, 'an application made inside the period counts, not only a change');
select is(pg_temp.notices(14), 1::bigint, 'the same lead with every row old is due');
select is(pg_temp.notices(16), 1::bigint, 'and so is a lead with no application at all');
select is(pg_temp.notices(17) + pg_temp.notices(18), 0::bigint, 'a merged family counts the duplicate''s application');

-- ---- the deletion ------------------------------------------------------------------------------------------------------------------
update app.privacy_notices set sent_at = now();
update app.applications set updated_at = now() + interval '1 hour' where id = pg_temp.app_id(20);
select is(pg_temp.purge(now() + interval '3 days') ->> 'deleted_by_retention', '2', 'only the two with nothing recent are deleted');
select is((select count(*) from app.leads where id in (pg_temp.lead(14), pg_temp.lead(16))), 0::bigint, 'those two');
select is((select count(*) from app.leads where id in (select pg_temp.lead(n) from cases)), 14::bigint, 'none of the fourteen cases is deleted');
select is((select count(*) from app.leads where id = pg_temp.lead(20)), 1::bigint, 'an application changed after the notice stops the deletion');

-- ---- an approved erasure -------------------------------------------------------------------------------------------------------------
do $$ begin perform app.restrict_family(pg_temp.lead(19), gen_random_uuid(), null); end $$;
select is((select erase_after from app.leads where id = pg_temp.lead(19)), (pg_temp.ago(100) + make_interval(days => app.erasure_floor_days()))::date,
  'the erase date counts from the application, a year after it');

select * from finish();
rollback;
