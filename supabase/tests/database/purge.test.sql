-- R1-M12: the nightly purge (blueprint 2.4, C-6). The clock is a parameter, so each night is run on the day the test says.
--   A. nothing happens on a blank period; an erasure that has reached its floor is deleted, one under a legal hold is not.
--   B. a retention period queues a notice, and a lead is deleted no sooner than 48 hours after the notice went out; no notice, no deletion.
--   C. a lead with no contact left is undeliverable and waits the same 48 hours.
--   D. the floor: a lead is not touched before its last processing plus the period, and the period is never under a year.
--   E. what a deletion removes and what it keeps; every deletion is in the audit log, which still verifies.
begin;
select plan(67);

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
create function pg_temp.has(p_id text) returns boolean language sql as $$ select exists (select 1 from app.leads where id = p_id::uuid) $$;

insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000003', 'dpo@pg.invalid'), ('55555555-5555-4555-8555-000000000001', 'h1@pg.invalid'), ('55555555-5555-4555-8555-000000000002', 'h2@pg.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo');
insert into app.memberships (tenant_id, staff_user_id, role_id) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000003', (select id from app.roles where code = 'DPO'));
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open'),
  ('11111111-1111-4111-8111-000000000001', 'lost', 'Lost', 'Lost', 40, 'closed');
select api.svc_seed_retention_policies();

-- A: closed, last touched 800 days ago, has a contact, an account that has only this profile, and a request with text.
-- B: as A, under a legal hold. C: closed, last touched 100 days ago. D: open stage, 800 days ago. H: as A with no contact.
-- E: restricted, erase_after in 30 days. F: restricted, erase_after yesterday, with an approved erasure request and an account of its own.
-- G: restricted, erase_after yesterday, under a legal hold. I: restricted, erase_after yesterday, with a merged duplicate J.
-- K: closed, last touched 300 days ago (for the floor).
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, stage, created_at, updated_at, last_activity_at, erasure_state, restricted_at, erase_after, legal_hold, duplicate_of) values
  ('77777777-7777-4777-8777-00000000000a', '11111111-1111-4111-8111-000000000001', 'NA-27-PG000A', 'Anil', 'ba', 'lost', now() - interval '900 days', now() - interval '800 days', now() - interval '800 days', 'none', null, null, false, null),
  ('77777777-7777-4777-8777-00000000000b', '11111111-1111-4111-8111-000000000001', 'NA-27-PG000B', 'Bela', 'bb', 'lost', now() - interval '900 days', now() - interval '800 days', now() - interval '800 days', 'none', null, null, true, null),
  ('77777777-7777-4777-8777-00000000000c', '11111111-1111-4111-8111-000000000001', 'NA-27-PG000C', 'Chandu', 'bc', 'lost', now() - interval '200 days', now() - interval '100 days', now() - interval '100 days', 'none', null, null, false, null),
  ('77777777-7777-4777-8777-00000000000d', '11111111-1111-4111-8111-000000000001', 'NA-27-PG000D', 'Dev', 'bd', 'new', now() - interval '900 days', now() - interval '800 days', now() - interval '800 days', 'none', null, null, false, null),
  ('77777777-7777-4777-8777-00000000000e', '11111111-1111-4111-8111-000000000001', 'NA-27-PG000E', 'Esha', null, 'new', now() - interval '900 days', now() - interval '500 days', now() - interval '500 days', 'restricted', now() - interval '5 days', current_date + 30, false, null),
  ('77777777-7777-4777-8777-00000000000f', '11111111-1111-4111-8111-000000000001', 'NA-27-PG000F', 'Farah', null, 'new', now() - interval '900 days', now() - interval '800 days', now() - interval '800 days', 'restricted', now() - interval '5 days', current_date - 1, false, null),
  ('77777777-7777-4777-8777-000000000010', '11111111-1111-4111-8111-000000000001', 'NA-27-PG0010', 'Gita', null, 'new', now() - interval '900 days', now() - interval '800 days', now() - interval '800 days', 'restricted', now() - interval '5 days', current_date - 1, true, null),
  ('77777777-7777-4777-8777-000000000011', '11111111-1111-4111-8111-000000000001', 'NA-27-PG0011', 'Hari', 'bh', 'lost', now() - interval '900 days', now() - interval '800 days', now() - interval '800 days', 'none', null, null, false, null),
  ('77777777-7777-4777-8777-000000000012', '11111111-1111-4111-8111-000000000001', 'NA-27-PG0012', 'Indu', null, 'new', now() - interval '900 days', now() - interval '800 days', now() - interval '800 days', 'restricted', now() - interval '5 days', current_date - 1, false, null),
  ('77777777-7777-4777-8777-000000000013', '11111111-1111-4111-8111-000000000001', 'NA-27-PG0013', 'Indu', null, 'new', now() - interval '900 days', now() - interval '800 days', now() - interval '800 days', 'restricted', now() - interval '5 days', current_date - 1, false, '77777777-7777-4777-8777-000000000012'),
  ('77777777-7777-4777-8777-000000000014', '11111111-1111-4111-8111-000000000001', 'NA-27-PG0014', 'Kiran', 'bk', 'lost', now() - interval '400 days', now() - interval '300 days', now() - interval '300 days', 'none', null, null, false, null);
-- L: a profile frozen under 18 (R1-M7): restricted with frozen_at, no restricted_at, erase_after passed. Its own job erases it (svc_erase_frozen,
-- and only when no parent owns it); the purge here never touches it.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, stage, created_at, updated_at, last_activity_at, erasure_state, frozen_at, erase_after, legal_hold)
values ('77777777-7777-4777-8777-000000000015', '11111111-1111-4111-8111-000000000001', 'NA-27-PG0015', 'Lata', 'new', now() - interval '20 days', now() - interval '20 days', now() - interval '20 days', 'restricted', now() - interval '16 days', current_date - 1, false);
update app.leads set phone_masked = '98xxxxxx01' where first_name in ('Anil', 'Bela', 'Chandu', 'Dev', 'Esha', 'Farah', 'Gita', 'Kiran');
insert into app.lead_contact (lead_id, tenant_id, phone_enc) select id, '11111111-1111-4111-8111-000000000001', decode('0102', 'hex') from app.leads where first_name in ('Anil', 'Bela', 'Chandu', 'Dev', 'Esha', 'Farah', 'Gita', 'Kiran');
insert into app.interactions (tenant_id, lead_id, kind, actor_id) select '11111111-1111-4111-8111-000000000001', id, 'note', '44444444-4444-4444-8444-000000000003' from app.leads where first_name in ('Anil', 'Farah');
insert into app.tasks (tenant_id, lead_id, due_at, status) select '11111111-1111-4111-8111-000000000001', id, now() + interval '1 day', 'cancelled' from app.leads where first_name = 'Anil';
-- The second account is a verified parent (R1-M7: a parent link needs the path open and a verified parent) who holds the profiles of A and C.
insert into app.account_holders (id, tenant_id, kind, interim_ref, interim_verified_at) values
  ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self', null, null),
  ('55555555-5555-4555-8555-000000000002', '11111111-1111-4111-8111-000000000001', 'parent', 'LAW-1', now());
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-00000000000f', 'self', true, true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000002', '77777777-7777-4777-8777-00000000000a', 'parent', true, true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000002', '77777777-7777-4777-8777-00000000000c', 'parent', false, true, true);
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true}]}');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-00000000000a', 'counselling_contact', now() - interval '900 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-00000000000f', 'counselling_contact', now() - interval '900 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry');
insert into app.privacy_requests (id, tenant_id, kind, lead_id, enquiry_ref, requester_id, raised_by, verification_method, due_at, status, first_approver_id, second_approver_id, created_by, details_enc, response_enc, actions_taken) values
  ('88888888-8888-4888-8888-00000000000f', '11111111-1111-4111-8111-000000000001', 'erasure', '77777777-7777-4777-8777-00000000000f', 'NA-27-PG000F', null, 'dpo', 'enquiry_ref_otp', now() + interval '80 days', 'approved',
   '44444444-4444-4444-8444-000000000003', '44444444-4444-4444-8444-000000000009', '44444444-4444-4444-8444-000000000003', decode('beef', 'hex'), decode('f00d', 'hex'), '["restricted"]'),
  ('88888888-8888-4888-8888-00000000000a', '11111111-1111-4111-8111-000000000001', 'grievance', '77777777-7777-4777-8777-00000000000a', 'NA-27-PG000A', '55555555-5555-4555-8555-000000000002', 'portal', 'portal_session', now() + interval '80 days', 'open',
   null, null, '55555555-5555-4555-8555-000000000002', decode('cafe', 'hex'), null, '[]');
create temp table marks as select (select count(*) from app.consents) as ledger, (select count(*) from app.audit_log) as audit_rows;

-- ---- A. a blank period, an erasure at its floor, a hold -----------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.svc_purge_run(now()))::text$$), 'error:42501', 'a token cannot run the purge, not even the DPO''s');
select is(pg_temp.svc($$select (api.svc_purge_run(now(), array['77777777-7777-4777-8777-00000000000e']::uuid[]))->>'deleted_by_erasure'$$), '0', 'a run limited to one profile that is not yet due deletes nothing');
select is(pg_temp.has('77777777-7777-4777-8777-00000000000f'), true, 'and leaves a due profile outside its list alone');
select is(pg_temp.svc($$select (api.svc_purge_run(now()))->>'queued_notices'$$), '0', 'night 1, blank periods: no notice is queued');
select is(pg_temp.has('77777777-7777-4777-8777-00000000000a'), true, 'a lead a thousand days old is kept while the period is blank');
select is(pg_temp.has('77777777-7777-4777-8777-00000000000f'), false, 'an erased profile that reached its floor was deleted');
select is(pg_temp.has('77777777-7777-4777-8777-00000000000e'), true, 'one that has not reached it was not');
select is(pg_temp.has('77777777-7777-4777-8777-000000000010'), true, 'one under a legal hold was not, though its floor has passed');
select is(pg_temp.has('77777777-7777-4777-8777-000000000012') or pg_temp.has('77777777-7777-4777-8777-000000000013'), false, 'a person and the profile merged into them are deleted together');
select is(pg_temp.svc($$select (api.svc_purge_run(now()))->>'skipped_for_hold'$$), '1', 'the held profile is counted as skipped on every night');
select is(pg_temp.has('77777777-7777-4777-8777-000000000015'), true, 'a profile frozen under 18 is not deleted by the purge, though its date has passed: R1-M7''s own job erases it');
select is(pg_temp.svc($$select (api.svc_purge_run(now()))->>'deleted_by_erasure'$$), '0', 'and it is not counted among the erasure deletions');

-- ---- E (first part). what the deletion removed and kept ---------------------------------------------------------------------------
select is((select count(*) from app.lead_contact where lead_id = '77777777-7777-4777-8777-00000000000f'), 0::bigint, 'its contact went with it');
select is((select count(*) from app.interactions where lead_id = '77777777-7777-4777-8777-00000000000f'), 0::bigint, 'and its timeline');
select is((select count(*) from app.account_profile_links where lead_id = '77777777-7777-4777-8777-00000000000f'), 0::bigint, 'and its link to an account');
select is((select count(*) from app.account_holders where id = '55555555-5555-4555-8555-000000000001'), 0::bigint, 'the account that had only this profile went too');
select is((select count(*) from app.account_holders where id = '55555555-5555-4555-8555-000000000002'), 1::bigint, 'an account that has other profiles stayed');
select is((select status || '|' || outcome || '|' || (details_enc is null)::text || '|' || (response_enc is null)::text || '|' || enquiry_ref from app.privacy_requests where id = '88888888-8888-4888-8888-00000000000f'), 'completed|erased|true|true|NA-27-PG000F', 'its request keeps its reference, kind and dates, closed as erased, and has lost its text');
select is((select actions_taken::text from app.privacy_requests where id = '88888888-8888-4888-8888-00000000000f'), '["restricted", "hard_deleted"]', 'and says what happened');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-00000000000f'), 1::bigint, 'the consent ledger keeps its proof that consent was given');
select is((select count(*) from app.audit_log where action = 'delete' and table_name = 'leads' and row_id = '77777777-7777-4777-8777-00000000000f'), 1::bigint, 'the deletion of the profile is an audit row');
select is((select count(*) from app.audit_log where action = 'delete' and table_name = 'lead_contact' and row_id = '77777777-7777-4777-8777-00000000000f'), 1::bigint, 'and so is that of its contact');
select is((select count(*) from app.audit_log where action = 'delete' and detail ->> 'kind' = 'purge'), 4::bigint, 'each run is one summary row');
select is((select count(*) from app.audit_log a where a::text ~* '(Farah|Indu|Anil|Gita|Esha)'), 0::bigint, 'no audit row carries a name or a value');
select is((select actor_label from app.audit_log where action = 'delete' and table_name = 'leads' and row_id = '77777777-7777-4777-8777-00000000000f'), 'system:privacy_purge', 'and says the purge did it');

-- ---- B. a retention period, a notice, 48 hours --------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.set_retention_period('non_converted_lead', 730) ->> 'saved')$$), 'true', 'the DPO sets two years for non-converted leads');
select is(pg_temp.svc($$select (api.svc_purge_run(now()))->>'queued_notices'$$), '2', 'night 2: the two closed leads past two years without a hold (A and H) get a notice; held B, recent C, open D and K (300 days) do not');
select is((select string_agg(enquiry_ref, ',' order by enquiry_ref) from app.privacy_notices), 'NA-27-PG000A,NA-27-PG0011', 'those two');
select is((select count(*) from app.privacy_notices where enquiry_ref = 'NA-27-PG0011' and undeliverable_at is not null), 1::bigint, 'the one with no contact left is undeliverable at once');
select is((select min(erase_on) - current_date from app.privacy_notices), 2, 'the notice names a deletion day two days away at the soonest');
select is(pg_temp.has('77777777-7777-4777-8777-00000000000a'), true, 'the lead with a notice is still there: the notice has not gone out');
select is(pg_temp.svc($$select (select count(*) from api.svc_pending_privacy_notices(10))::text$$), '1', 'the sender is handed the one notice that can be delivered');
select is(pg_temp.svc(format($$select api.svc_privacy_notice_done(%L, true, now())::text$$, (select id from app.privacy_notices where enquiry_ref = 'NA-27-PG000A'))), 'true', 'the sender marks it sent');
select is(pg_temp.svc($$select (select count(*) from api.svc_pending_privacy_notices(10))::text$$), '0', 'and nothing is pending');
select is(pg_temp.svc(format($$select api.svc_privacy_notice_done(%L, true, now())::text$$, (select id from app.privacy_notices where enquiry_ref = 'NA-27-PG000A'))), 'false', 'a notice cannot be marked twice');
select is(pg_temp.svc($$select (api.svc_purge_run(now() + interval '1 day'))->>'deleted_by_retention'$$), '0', 'night 3 (one day after the notice): nothing is deleted');
select is(pg_temp.has('77777777-7777-4777-8777-00000000000a') and pg_temp.has('77777777-7777-4777-8777-000000000011'), true, 'both are still there');
select is(pg_temp.svc($$select (api.svc_purge_run(now() + interval '2 days 1 minute'))->>'deleted_by_retention'$$), '2', 'night 4 (48 hours and a minute after): both are deleted');
select is(pg_temp.has('77777777-7777-4777-8777-00000000000a') or pg_temp.has('77777777-7777-4777-8777-000000000011'), false, 'they are gone');
select is(pg_temp.has('77777777-7777-4777-8777-00000000000b'), true, 'the lead under a legal hold is not, though it was as old');
select is(pg_temp.has('77777777-7777-4777-8777-00000000000c') and pg_temp.has('77777777-7777-4777-8777-00000000000d') and pg_temp.has('77777777-7777-4777-8777-000000000014'), true, 'the recent one, the open one and the 300 day one are not');
select is((select status || '|' || outcome || '|' || (details_enc is null)::text from app.privacy_requests where id = '88888888-8888-4888-8888-00000000000a'), 'completed|erased|true', 'the open grievance of a deleted profile is closed as erased and has lost its text');
select is((select count(*) from app.account_holders where id = '55555555-5555-4555-8555-000000000002'), 1::bigint, 'the account whose other profile (C) remains stays');

-- ---- D. the floor ---------------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.set_retention_period('non_converted_lead', 364) ->> 'code')$$), 'below_floor', 'a period under a year is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.set_retention_period('non_converted_lead', 365) ->> 'saved')$$), 'true', 'a year is accepted');
select is(pg_temp.svc($$select (api.svc_purge_run(now() + interval '10 days'))->>'queued_notices'$$), '0', 'K (last touched 300 days ago): ten days from now is 310 days, 55 short of a year and 53 days from its notice: nothing queued');
select is(pg_temp.svc($$select (api.svc_purge_run(now() + interval '63 days'))->>'queued_notices'$$), '1', 'at 363 days since its last processing it is within 48 hours of the year and the notice is queued');
select is(pg_temp.has('77777777-7777-4777-8777-000000000014'), true, 'and it is not deleted: the year has not passed');
select is(pg_temp.svc($$select (api.svc_purge_run(now() + interval '66 days'))->>'deleted_by_retention'$$), '0', 'at 366 days the notice has not been sent, so it is still not deleted');
select is(pg_temp.svc(format($$select api.svc_privacy_notice_done(%L, true, now() + interval '66 days')::text$$, (select id from app.privacy_notices where enquiry_ref = 'NA-27-PG0014'))), 'true', 'the sender is late and marks it sent on night 66, three days after it was queued');
select is(pg_temp.svc($$select (api.svc_purge_run(now() + interval '66 days 1 hour'))->>'deleted_by_retention'$$), '0', 'an hour after it went out it is not deleted: the 48 hours run from the send, not from the queueing');
select is(pg_temp.svc($$select (api.svc_purge_run(now() + interval '68 days 1 minute'))->>'deleted_by_retention'$$), '1', 'two days and a minute after it went out it is deleted, after a year and not before');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.set_retention_period('non_converted_lead', null) ->> 'saved')$$), 'true', 'the DPO blanks the period');
select is(pg_temp.svc($$select (api.svc_purge_run(now() + interval '4000 days'))->>'deleted_by_retention'$$), '0', 'and a blank period deletes nothing, however old a lead is');
select is(pg_temp.has('77777777-7777-4777-8777-00000000000b'), true, 'the lead under a hold is there after all of it');

-- ---- F. one person, one floor: a merged profile is not deleted before its own year is up -------------------------------------------------
-- R1 was last touched 700 days ago, the profile merged into it (D1) 100 days ago, when the person enquired again.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, stage, created_at, updated_at, last_activity_at, duplicate_of) values
  ('77777777-7777-4777-8777-000000000020', '11111111-1111-4111-8111-000000000001', 'NA-27-PG0020', 'Ravi', 'new', now() - interval '800 days', now() - interval '700 days', now() - interval '700 days', null),
  ('77777777-7777-4777-8777-000000000021', '11111111-1111-4111-8111-000000000001', 'NA-27-PG0021', 'Ravi', 'new', now() - interval '120 days', now() - interval '100 days', now() - interval '100 days', '77777777-7777-4777-8777-000000000020');
do $$ begin perform app.restrict_family('77777777-7777-4777-8777-000000000020', gen_random_uuid(), null); end $$;
select is((select count(distinct erase_after) from app.leads where id in ('77777777-7777-4777-8777-000000000020', '77777777-7777-4777-8777-000000000021')), 1::bigint, 'approval gives the whole person one floor date');
select is((select erase_after from app.leads where id = '77777777-7777-4777-8777-000000000020'), (now() - interval '100 days' + make_interval(days => app.erasure_floor_days()))::date, 'a year after the latest thing done on any of their profiles');
select is(pg_temp.svc($$select (api.svc_purge_run(now(), array['77777777-7777-4777-8777-000000000020']::uuid[]))->>'deleted_by_erasure'$$), '0', 'the night after approval nothing is deleted: the merged profile has 265 days left');
select is(pg_temp.has('77777777-7777-4777-8777-000000000020') and pg_temp.has('77777777-7777-4777-8777-000000000021'), true, 'neither profile is gone');
select is(pg_temp.svc($$select (api.svc_purge_run(now() + interval '266 days', array['77777777-7777-4777-8777-000000000020']::uuid[]))->>'deleted_by_erasure'$$), '2', 'once the year is up both are deleted together');
-- The same for a retention period: a survivor untouched for 800 days with a merged profile touched 100 days ago is not due.
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.set_retention_period('non_converted_lead', 730) ->> 'saved')$$), 'true', 'the DPO sets two years again');
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, stage, created_at, updated_at, last_activity_at, duplicate_of) values
  ('77777777-7777-4777-8777-000000000022', '11111111-1111-4111-8111-000000000001', 'NA-27-PG0022', 'Sunil', 'bs', '98xxxxxx02', 'lost', now() - interval '900 days', now() - interval '800 days', now() - interval '800 days', null),
  ('77777777-7777-4777-8777-000000000023', '11111111-1111-4111-8111-000000000001', 'NA-27-PG0023', 'Sunil', 'bt', '98xxxxxx02', 'lost', now() - interval '120 days', now() - interval '100 days', now() - interval '100 days', '77777777-7777-4777-8777-000000000022');
select is(pg_temp.svc($$select (api.svc_purge_run(now(), array['77777777-7777-4777-8777-000000000022']::uuid[]))->>'queued_notices'$$), '0', 'no notice is queued for a person whose merged profile was touched 100 days ago');
select is(pg_temp.svc($$select (api.svc_purge_run(now() + interval '629 days', array['77777777-7777-4777-8777-000000000022']::uuid[]))->>'queued_notices'$$), '1', 'it is queued when two years have passed since that, not since the first profile');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.set_retention_period('non_converted_lead', null) ->> 'saved')$$), 'true', 'the DPO blanks the period again');

-- ---- E. the ledger and the log ------------------------------------------------------------------------------------------------------------
select is((select count(*) from app.consents) - (select ledger from marks), 0::bigint, 'the consent ledger lost nothing and gained nothing');
select ok((select count(*) from app.audit_log) > (select audit_rows from marks) + 10, 'the log grew by every deletion');
select is((select ok from app.verify_audit_chain()), true, 'and the chain still verifies');

select * from finish();
rollback;
