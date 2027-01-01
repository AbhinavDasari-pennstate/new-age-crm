-- R1-M12: a restricted profile is not there (blueprint 2.4, C-6). Every api function, as the narrowest role that can use it on the
-- profile, returns nothing about a restricted profile and changes nothing on it, while the same call on a profile that is not restricted
-- works (so none of this passes because the call was wrong).
--   A. the fixture: a profile (L1), an identical control (L2) beside it, a duplicate pair, an unassigned profile (L3).
--   B. reads, before and after: each function shows L1 before it is restricted and not after.
--   C. writes: each is refused on L1, works on L2, and L1 is as it was.
--   D. the convention: every function in schema api is either exercised above or named as not touching a profile. A new function
--      fails this test until it is classified, so a lead function added later cannot forget the restriction.
-- The restriction here is set by a bare update, with the contact index and owner left in place, so the test proves the policies and
-- helpers do the hiding, not the clearing of columns that the approval also does.
begin;
select plan(113);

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

-- Staff: 01 director, 03 DPO, 04 team A leader, 05 team A counsellor (owns L1 and L2), 07 team A tele-caller (queue: stage new, programme 1).
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@rs.invalid'), ('44444444-4444-4444-8444-000000000003', 'dpo@rs.invalid'),
  ('44444444-4444-4444-8444-000000000004', 'tl@rs.invalid'), ('44444444-4444-4444-8444-000000000005', 'cns@rs.invalid'),
  ('44444444-4444-4444-8444-000000000007', 'tc@rs.invalid'), ('44444444-4444-4444-8444-000000000009', 'acc@rs.invalid'), ('55555555-5555-4555-8555-000000000001', 'apl@rs.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc Computing', 'UG');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Tl A'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns One'),
  ('44444444-4444-4444-8444-000000000007', '11111111-1111-4111-8111-000000000001', 'Tc'),
  ('44444444-4444-4444-8444-000000000009', '11111111-1111-4111-8111-000000000001', 'Acc');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid, v.progs, v.stages
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null, '{}'::uuid[], '{}'::text[]),
  ('44444444-4444-4444-8444-000000000003', 'DPO', null, '{}', '{}'),
  ('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000007', 'TC', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], array['new']),
  ('44444444-4444-4444-8444-000000000009', 'ACC', null, '{}', '{}')
) as v(sid, role, team, progs, stages);
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self');
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind, sub_reasons) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open', '[]'),
  ('11111111-1111-4111-8111-000000000001', 'lost', 'Lost', 'Lost', 40, 'closed', '[{"code":"chose_other","name_en":"Chose another","name_hi":"x"}]');
insert into app.assignment_rules (tenant_id, name, team_id, programme_ids) values
  ('11111111-1111-4111-8111-000000000001', 'Team A', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[]);

-- L1 (the one that gets restricted) and L2 (its control) are alike and share a phone index, so they are a duplicate pair.
-- L3 is unassigned, for the assignment job; L4 is another unassigned profile that is never restricted.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_bidx, phone_masked, owner_id, team_id, stage, interested_programme_ids, dob_declared, created_at, last_activity_at) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-RS0001', 'Zebra', 'Alpha', 'shared-bidx', '98xxxxxx01', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2000-01-01', now() - interval '3 days', now() - interval '3 days'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-RS0002', 'Yak', 'Beta', 'shared-bidx', '98xxxxxx01', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2000-01-01', now() - interval '3 days', now() - interval '3 days'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-RS0003', 'Xerus', 'Gamma', 'other-bidx', '97xxxxxx03', null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2000-01-01', now() - interval '3 days', now() - interval '3 days'),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-RS0004', 'Wolf', 'Delta', 'wolf-bidx', '96xxxxxx04', null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2000-01-01', now() - interval '3 days', now() - interval '3 days');
insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', decode('aa01', 'hex'), decode('bb01', 'hex')),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', decode('aa02', 'hex'), decode('bb02', 'hex'));
insert into app.lead_sensitive (lead_id, tenant_id, category_declared) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'general'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'general');
insert into app.interactions (tenant_id, lead_id, kind, actor_id) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'note', '44444444-4444-4444-8444-000000000005'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'note', '44444444-4444-4444-8444-000000000005');
-- R2-M2: a draft application of L1, in an open intake, for a listed programme with a published form.
update app.programmes set listed = true, slug = 'p-one', name_hi = 'x', summary = '{"en":"s","hi":"x"}' where id = '33333333-3333-4333-8333-000000000001';
insert into app.intakes (id, tenant_id, academic_year, opens_on) values ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28', current_date - 1);
insert into app.application_forms (tenant_id, programme_id, version, status, definition, published_at) values
  ('11111111-1111-4111-8111-000000000001', '33333333-3333-4333-8333-000000000001', 1, 'published',
   '{"sections":[{"id":"s","title":{"en":"S","hi":"x"},"fields":[{"key":"legal_name","required":true,"label":{"en":"N","hi":"x"}},{"key":"nationality","required":false,"label":{"en":"C","hi":"x"}}]}]}', now());
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids) values
  ('abababab-abab-4bab-8bab-000000000001', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[]);
update app.applications set application_number = 'NA-A27-900001' where id = 'abababab-abab-4bab-8bab-000000000001';
-- One overdue follow-up on each, so the counts have something to count.
insert into app.tasks (id, tenant_id, lead_id, due_at, assignee_id) values
  ('99999999-9999-4999-8999-000000000001', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', now() - interval '1 day', '44444444-4444-4444-8444-000000000005'),
  ('99999999-9999-4999-8999-000000000002', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', now() - interval '1 day', '44444444-4444-4444-8444-000000000005');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'self', true, true, true);
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true},{"purpose":"marketing_whatsapp","label":"m","detail":"d","required":false},{"purpose":"application_processing","label":"a","detail":"d","required":false}]}');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'counselling_contact', now() - interval '3 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'marketing_whatsapp', now() - interval '3 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'application_processing', now() - interval '3 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'portal');

-- R2-M6: a payment of L1 that has been started, and online payment on, so that starting one answers about the fee.
update app.settings set payments_ready_ref = 'OWNER-1';
insert into app.payments (id, tenant_id, application_id, payer, purpose, amount_paise) values
  ('d0d0d0d0-0000-4000-8000-000000000001', '11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000001', 'applicant', 'application_fee', 50000);
-- And one taken at the office, waiting for its check.
insert into app.payments (id, tenant_id, application_id, payer, purpose, channel, method, amount_paise, reference, bank, received_on, recorded_by, recorded_at) values
  ('d0d0d0d0-0000-4000-8000-000000000002', '11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000001', 'applicant', 'application_fee', 'office', 'dd', 50000, upper('dd ' || 'one'), 'SBI', current_date, '44444444-4444-4444-8444-000000000009', now());

-- A paid one with its receipt, and one more waiting for a check, so the menu number has something to lose.
insert into app.payments (id, tenant_id, application_id, payer, purpose, status, method, amount_paise, receipt_number, captured_at) values
  ('d0d0d0d0-0000-4000-8000-000000000003', '11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000001', 'applicant', 'application_fee', 'captured', 'upi', 50000, 'NA-R27-900001', now());
insert into app.payments (id, tenant_id, application_id, payer, purpose, channel, method, amount_paise, reference, received_on, recorded_by, recorded_at) values
  ('d0d0d0d0-0000-4000-8000-000000000004', '11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000001', 'applicant', 'admission_fee', 'office', 'bank_transfer', 50000, upper('bt' || 'one1'), current_date, '44444444-4444-4444-8444-000000000001', now());

insert into app.payment_gaps (tenant_id, kind, gateway_payment_id, payment_id) values ('11111111-1111-4111-8111-000000000001', 'settlement_late', 'pay_l1', 'd0d0d0d0-0000-4000-8000-000000000003');

-- ---- B. reads: before ---------------------------------------------------------------------------------------------------------
-- Each probe counts what a caller gets back about L1 (by its id or its reference); the same probe runs again after the restriction.
create temp table probes (n serial primary key, label text, sub uuid, aal text, stmt text, before_seen text, after_seen text);
insert into probes (label, sub, aal, stmt) values
  ('list_leads', '44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.list_leads(100, 0) t where t.id = '77777777-7777-4777-8777-000000000001'$$),
  ('search_leads', '44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.search_leads('{}'::jsonb, 100, 0, null, true) t where t.id = '77777777-7777-4777-8777-000000000001'$$),
  ('search_leads by name', '44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.search_leads('{"q":"Zebra"}'::jsonb, 100, 0, null, true) t$$),
  ('lead_counts', '44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.lead_counts('{}'::jsonb))->>'in_view'$$),
  ('lead_counts overdue', '44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.lead_counts('{}'::jsonb))->>'overdue'$$),
  ('get_lead', '44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.get_lead('77777777-7777-4777-8777-000000000001') is not null)::text$$),
  ('get_lead_sensitive', '44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.get_lead_sensitive('77777777-7777-4777-8777-000000000001'))->>'granted'$$),
  ('lead_timeline', '44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.lead_timeline('77777777-7777-4777-8777-000000000001', 50)$$),
  ('lead_follow_ups', '44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.lead_follow_ups('77777777-7777-4777-8777-000000000001')$$),
  ('list_follow_ups', '44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.list_follow_ups('open', null, null, 100) t where t.lead_id = '77777777-7777-4777-8777-000000000001'$$),
  ('list_follow_ups tele-caller', '44444444-4444-4444-8444-000000000007', 'aal2', $$select count(*)::text from api.list_follow_ups('open', null, null, 100) t where t.lead_id = '77777777-7777-4777-8777-000000000001'$$),
  ('overdue_follow_ups', '44444444-4444-4444-8444-000000000005', 'aal2', $$select api.overdue_follow_ups()::text$$),
  ('follow_up_summary', '44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.follow_up_summary())->>'overdue'$$),
  ('list_duplicate_pairs', '44444444-4444-4444-8444-000000000004', 'aal2', $$select count(*)::text from api.list_duplicate_pairs(100)$$),
  ('duplicate_summary', '44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.duplicate_summary())->>'open_pairs'$$),
  ('export_leads_masked', '44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.export_leads_masked(100, '{}'::jsonb))::text like '%NA-27-RS0001%'$$),
  ('read_contact', '44444444-4444-4444-8444-000000000005', 'aal2', $$select granted::text from api.read_contact('phone', '77777777-7777-4777-8777-000000000001')$$),
  ('reveal', '44444444-4444-4444-8444-000000000004', 'aal2', $$select granted::text from api.reveal('phone', '77777777-7777-4777-8777-000000000001', 'the caller asked to confirm the number')$$),
  ('my_enquiry', '55555555-5555-4555-8555-000000000001', 'aal1', $$select coalesce((api.my_enquiry())->>'enquiry_ref', 'none')$$),
  ('withdraw_consent', '55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.withdraw_consent('77777777-7777-4777-8777-000000000001', 'marketing_whatsapp'))->>'status'$$),
  -- R1-M7 and R1-M9: the person's own list of profiles, the adult's own consent, and the work queue.
  ('my_profiles', '55555555-5555-4555-8555-000000000001', 'aal1', $$select jsonb_array_length(api.my_profiles() -> 'profiles')::text$$),
  ('give_consent', '55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.give_consent('77777777-7777-4777-8777-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', array['marketing_whatsapp']))->>'status'$$),
  ('my_day', '44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from jsonb_array_elements(api.my_day(100) -> 'rows') r where r ->> 'lead_id' = '77777777-7777-4777-8777-000000000001'$$),
  -- R2-M2: consent to application processing (already in force, so it answers without writing).
  ('give_application_consent', '55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.give_application_consent('77777777-7777-4777-8777-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001'))->>'status'$$),
  -- R2-M2: the application form, each by the profile's owner.
  ('application_options', '55555555-5555-4555-8555-000000000001', 'aal1', $$select coalesce(r ->> 'code', 'ok') from (select api.application_options('77777777-7777-4777-8777-000000000001') as r) x$$),
  ('start_application', '55555555-5555-4555-8555-000000000001', 'aal1', $$select coalesce(r ->> 'code', 'ok') from (select api.start_application('77777777-7777-4777-8777-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[]) as r) x$$),
  ('set_programme_choices', '55555555-5555-4555-8555-000000000001', 'aal1', $$select coalesce(r ->> 'code', 'ok') from (select api.set_programme_choices('abababab-abab-4bab-8bab-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[]) as r) x$$),
  ('save_application_fields', '55555555-5555-4555-8555-000000000001', 'aal1', $$select coalesce(r ->> 'code', 'ok') from (select api.save_application_fields('abababab-abab-4bab-8bab-000000000001', '{"nationality":"Indian"}') as r) x$$),
  ('get_my_application', '55555555-5555-4555-8555-000000000001', 'aal1', $$select coalesce(r ->> 'code', 'ok') from (select api.get_my_application('abababab-abab-4bab-8bab-000000000001') as r) x$$),
  ('submit_application', '55555555-5555-4555-8555-000000000001', 'aal1', $$select coalesce(r ->> 'code', 'ok') from (select api.submit_application('abababab-abab-4bab-8bab-000000000001') as r) x$$),
  ('my_applications', '55555555-5555-4555-8555-000000000001', 'aal1', $$select jsonb_array_length(api.my_applications())::text$$),
  -- R2-M2: the staff list of applications, its counts and the accessibility flag on the lead record.
  ('list_applications', '44444444-4444-4444-8444-000000000001', 'aal2', $$select count(*)::text from jsonb_array_elements(api.list_applications() -> 'rows') r where r ->> 'id' = 'abababab-abab-4bab-8bab-000000000001'$$),
  ('application_counts', '44444444-4444-4444-8444-000000000001', 'aal2', $$select coalesce(api.application_counts() -> 'counts' ->> 'draft', '0')$$),
  ('accessibility_support', '44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.accessibility_support('77777777-7777-4777-8777-000000000001'))->>'granted'$$),
  -- R2-M3: the portal. The person's messages, and removing a linked parent (nobody is linked, so it says so).
  ('my_messages', '55555555-5555-4555-8555-000000000001', 'aal1', $$select coalesce(r ->> 'code', 'ok') from (select api.my_messages('77777777-7777-4777-8777-000000000001') as r) x$$),
  ('remove_parent_link', '55555555-5555-4555-8555-000000000001', 'aal1', $$select r ->> 'code' from (select api.remove_parent_link('77777777-7777-4777-8777-000000000001') as r) x$$),
  -- Nobody may read it here (the owner is not a linked parent); adult_linked_parent.test.sql shows the one who may, and each state that hides the profile.
  ('linked_profile', '55555555-5555-4555-8555-000000000001', 'aal1', $$select api.linked_profile('77777777-7777-4777-8777-000000000001') ->> 'code'$$),
  -- R2-M6: the owner's fees and payments, starting one, and the checkout page of one already started.
  ('my_payments', '55555555-5555-4555-8555-000000000001', 'aal1', $$select api.my_payments('77777777-7777-4777-8777-000000000001') ->> 'code'$$),
  ('start_payment', '55555555-5555-4555-8555-000000000001', 'aal1', $$select api.start_payment('abababab-abab-4bab-8bab-000000000001', 'application_fee') ->> 'status'$$),
  ('my_checkout', '55555555-5555-4555-8555-000000000001', 'aal1', $$select api.my_checkout('d0d0d0d0-0000-4000-8000-000000000001') ->> 'code'$$),
  -- R2-M6: the office. Finding the payer, recording and checking.
  ('find_payer', '44444444-4444-4444-8444-000000000009', 'aal2', $$select api.find_payer('NA-A27-900001') ->> 'code'$$),
  ('record_office_payment', '44444444-4444-4444-8444-000000000009', 'aal2', $$select api.record_office_payment('abababab-abab-4bab-8bab-000000000001', 'application_fee', 'dd', 'DD 654321', 'SBI', current_date) ->> 'status'$$),
  ('check_office_payment', '44444444-4444-4444-8444-000000000001', 'aal2', $$select api.check_office_payment('d0d0d0d0-0000-4000-8000-000000000002', false, 'No such transfer') ->> 'status'$$),
  -- R2-M6: what staff read. Nothing of L1 once restricted.
  ('list_payments', '44444444-4444-4444-8444-000000000001', 'aal2', $$select count(*)::text from jsonb_array_elements(api.list_payments() -> 'rows') r where r ->> 'application_id' = 'abababab-abab-4bab-8bab-000000000001'$$),
  ('get_payment', '44444444-4444-4444-8444-000000000001', 'aal2', $$select api.get_payment('d0d0d0d0-0000-4000-8000-000000000001') ->> 'code'$$),
  ('payment_receipt', '55555555-5555-4555-8555-000000000001', 'aal1', $$select api.payment_receipt('d0d0d0d0-0000-4000-8000-000000000003') ->> 'code'$$),
  ('payment_summary', '44444444-4444-4444-8444-000000000001', 'aal2', $$select api.payment_summary(current_date - 30, current_date + 1) ->> 'collected_paise'$$),
  ('export_payments', '44444444-4444-4444-8444-000000000001', 'aal2', $$select count(*) || ' rows, ' || count(x ->> 'application_number') || ' named' from jsonb_array_elements(api.export_payments(current_date - 30, current_date + 1) -> 'rows') x$$),
  ('payment_attention', '44444444-4444-4444-8444-000000000009', 'aal2', $$select api.payment_attention()::text$$),
  ('payment_checks', '44444444-4444-4444-8444-000000000001', 'aal2', $$select count(*)::text from jsonb_array_elements(api.payment_checks() -> 'open') g where g ->> 'application_number' = 'NA-A27-900001'$$);

-- The same call on a profile of the same shape that is never restricted, so a probe that answers "nothing" because it is built wrong
-- cannot pass: the control L2 must show up in the probes that name a profile. (Probes that count what the caller may see in all are
-- compared with their own earlier answer.)
do
$do$
declare p record; v text;
begin
  for p in select * from probes order by n loop
    v := pg_temp.val(p.sub, p.aal, p.stmt);
    update probes set before_seen = v where n = p.n;
  end loop;
end
$do$;

-- Before: the profile shows up everywhere it should.
select is((select before_seen from probes where label = 'list_leads'), '1', 'before: the counsellor sees L1 in the list');
select is((select before_seen from probes where label = 'search_leads'), '1', 'before: and in the search');
select is((select before_seen from probes where label = 'search_leads by name'), '1', 'before: and finds it by name');
select is((select before_seen from probes where label = 'lead_counts'), '2', 'before: the counts hold L1 and its control');
select is((select before_seen from probes where label = 'get_lead'), 'true', 'before: the record opens');
select is((select before_seen from probes where label = 'get_lead_sensitive'), 'true', 'before: the director reads the sensitive part');
select is((select before_seen from probes where label = 'lead_timeline'), '1', 'before: the timeline has its line');
select is((select before_seen from probes where label = 'lead_follow_ups'), '1', 'before: the follow-ups of the profile');
select is((select before_seen from probes where label = 'list_follow_ups'), '1', 'before: the follow-ups page');
select is((select before_seen from probes where label = 'list_follow_ups tele-caller'), '1', 'before: the tele-caller sees it through their queue');
select is((select before_seen from probes where label = 'overdue_follow_ups'), '2', 'before: both overdue follow-ups are counted');
select is((select before_seen from probes where label = 'list_duplicate_pairs'), '1', 'before: L1 and L2 are a duplicate pair');
select is((select before_seen from probes where label = 'export_leads_masked'), 'true', 'before: the masked export holds it');
select is((select before_seen from probes where label = 'read_contact'), 'true', 'before: the owner reads the contact');
select is((select before_seen from probes where label = 'reveal'), 'true', 'before: the team leader may reveal it with a reason');
select is((select before_seen from probes where label = 'my_enquiry'), 'NA-27-RS0001', 'before: the account holder sees their enquiry');
select is((select before_seen from probes where label = 'withdraw_consent'), 'withdrawn', 'before: they can withdraw a consent');
select is((select before_seen from probes where label = 'my_profiles'), '1', 'before: the person''s list of profiles holds it');
select is((select before_seen from probes where label = 'give_consent'), 'given', 'before: an adult can give a consent of their own');
select is((select before_seen from probes where label = 'my_day'), '1', 'before: it is in the counsellor''s queue for the day');
-- That withdrawal wrote a ledger row; put the state back the way the later checks expect: nothing else depends on it.

-- ---- restrict L1 (a bare update, nothing else cleared) ------------------------------------------------------------------------
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = '77777777-7777-4777-8777-000000000001';

do
$do$
declare p record; v text;
begin
  for p in select * from probes order by n loop
    v := pg_temp.val(p.sub, p.aal, p.stmt);
    update probes set after_seen = v where n = p.n;
  end loop;
end
$do$;

select is((select before_seen || ',' || after_seen from probes where label = 'my_messages'), 'ok,no_access', 'my_messages: the person''s own messages, and not once restricted');
select is((select before_seen || ',' || after_seen from probes where label = 'remove_parent_link'), 'none,no_access', 'remove_parent_link: nothing to remove, and not once restricted');
select is((select before_seen || ',' || after_seen from probes where label = 'linked_profile'), 'no_access,no_access', 'linked_profile: not for the owner, before or after');
select is((select before_seen || ',' || after_seen from probes where label = 'my_payments'), 'ok,no_access', 'my_payments: the owner''s own, and not once restricted');
select is((select before_seen || ',' || after_seen from probes where label = 'start_payment'), 'not_due,no_access', 'start_payment: nothing starts once restricted');
select is((select before_seen || ',' || after_seen from probes where label = 'my_checkout'), 'ok,no_access', 'my_checkout: nor does the page of one already started');
select is((select before_seen || ',' || after_seen from probes where label = 'find_payer'), 'ok,not_found', 'find_payer: a restricted profile is no such number');
select is((select before_seen || ',' || after_seen from probes where label = 'record_office_payment'), 'not_due,no_access', 'record_office_payment: nothing is recorded once restricted');
select is((select before_seen || ',' || after_seen from probes where label = 'check_office_payment'), 'refused,no_access', 'check_office_payment: the one refused before is settled, and is not decided again once restricted');
select is(pg_temp.val('44444444-4444-4444-8444-000000000009', 'aal2', $$select api.check_office_payment('d0d0d0d0-0000-4000-8000-000000000004', false, 'No such transfer') ->> 'status'$$), 'refused',
  'check_office_payment: one still waiting is decided, for the money is already with the college');
select is((select before_seen || ' then ' || after_seen from probes where label = 'list_payments'), '3 then 0', 'list_payments: L1''s payments are in no list');
select is((select before_seen || ',' || after_seen from probes where label = 'get_payment'), 'ok,no_access', 'get_payment: nor opened');
select is((select before_seen || ',' || after_seen from probes where label = 'payment_receipt'), 'ok,no_access', 'payment_receipt: nor its receipt for its own payer');
select is((select before_seen || ' then ' || after_seen from probes where label = 'payment_summary'), '50000 then 50000', 'payment_summary: the money stays in the sums, which name nobody');
select is((select before_seen || ' then ' || after_seen from probes where label = 'export_payments'), '3 rows, 3 named then 3 rows, 0 named', 'export_payments: the file keeps the money, without the numbers that lead to the person');
select is((select before_seen || ' then ' || after_seen from probes where label = 'payment_attention'), '2 then 2', 'payment_attention: the money waiting for its check stays, as the open gap (money) does');
select is((select before_seen || ' then ' || after_seen from probes where label = 'payment_checks'), '1 then 0', 'payment_checks: a gap of L1 no longer says whose it is');
select is((select after_seen from probes where label = 'list_leads'), '0', 'after: L1 is not in the list');
select is((select after_seen from probes where label = 'search_leads'), '0', 'after: nor in the search');
select is((select after_seen from probes where label = 'search_leads by name'), '0', 'after: nor found by name');
select is((select after_seen from probes where label = 'lead_counts'), '1', 'after: the counts hold only the control');
select is((select after_seen from probes where label = 'lead_counts overdue'), '1', 'after: and the overdue count only the control follow-up');
select is((select after_seen from probes where label = 'get_lead'), 'false', 'after: the record does not open');
select is((select after_seen from probes where label = 'get_lead_sensitive'), 'false', 'after: the sensitive part is refused');
select is((select after_seen from probes where label = 'lead_timeline'), '0', 'after: no timeline');
select is((select after_seen from probes where label = 'lead_follow_ups'), '0', 'after: no follow-ups on the profile');
select is((select after_seen from probes where label = 'list_follow_ups'), '0', 'after: none on the follow-ups page');
select is((select after_seen from probes where label = 'list_follow_ups tele-caller'), '0', 'after: none for the tele-caller either');
select is((select after_seen from probes where label = 'overdue_follow_ups'), '1', 'after: one overdue follow-up is left: the control''s');
select is((select after_seen from probes where label = 'follow_up_summary'), '1', 'after: the summary agrees');
select is((select after_seen from probes where label = 'list_duplicate_pairs'), '0', 'after: no duplicate pair');
select is((select after_seen from probes where label = 'duplicate_summary'), '0', 'after: no open pairs');
select is((select after_seen from probes where label = 'export_leads_masked'), 'false', 'after: the masked export does not hold it');
select is((select after_seen from probes where label = 'read_contact'), 'false', 'after: the contact is not read');
select is((select after_seen from probes where label = 'reveal'), 'false', 'after: the contact is not revealed');
select is((select after_seen from probes where label = 'my_enquiry'), 'none', 'after: the account holder sees no enquiry');
select is((select after_seen from probes where label = 'withdraw_consent'), 'denied', 'after: and a withdrawal is refused as for a profile that is not theirs');
select is((select after_seen from probes where label = 'my_profiles'), '0', 'after: the person''s list of profiles is empty');
select is((select after_seen from probes where label = 'give_consent'), 'denied', 'after: and a new consent is refused');
select is((select after_seen from probes where label = 'my_day'), '0', 'after: it is not in the counsellor''s queue');
select is((select before_seen from probes where label = 'give_application_consent'), 'given', 'before: the application consent answers for the person');
select is((select after_seen from probes where label = 'give_application_consent'), 'no_access', 'after: and is refused as for a profile that is not theirs');
select is((select before_seen || ' then ' || after_seen from probes where label = 'application_options'), 'ok then no_access', 'application_options: answers the owner before, and not after');
select is((select before_seen || ' then ' || after_seen from probes where label = 'start_application'), 'ok then no_access', 'start_application: answers the owner before, and not after');
select is((select before_seen || ' then ' || after_seen from probes where label = 'set_programme_choices'), 'ok then no_access', 'set_programme_choices: answers the owner before, and not after');
select is((select before_seen || ' then ' || after_seen from probes where label = 'save_application_fields'), 'ok then no_access', 'save_application_fields: answers the owner before, and not after');
select is((select before_seen || ' then ' || after_seen from probes where label = 'get_my_application'), 'ok then no_access', 'get_my_application: answers the owner before, and not after');
select is((select before_seen || ' then ' || after_seen from probes where label = 'submit_application'), 'incomplete then no_access', 'submit_application: answers the owner before, and not after');
select is((select before_seen || ' then ' || after_seen from probes where label = 'my_applications'), '1 then 0', 'my_applications: answers the owner before, and not after');
select is((select before_seen || ' then ' || after_seen from probes where label = 'list_applications'), '1 then 0', 'list_applications: not in the director''s list after');
select is((select before_seen || ' then ' || after_seen from probes where label = 'application_counts'), '1 then 0', 'application_counts: nor counted');
select is((select before_seen || ' then ' || after_seen from probes where label = 'accessibility_support'), 'true then false', 'accessibility_support: the owner gets the flag before, and not after');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.list_leads(100, 0) t where t.id = '77777777-7777-4777-8777-000000000002'$$), '1', 'the control is still in the list');

-- ---- C. writes ----------------------------------------------------------------------------------------------------------------
create temp table before_state as select
  (select stage || '|' || coalesce(owner_id::text, '') || '|' || coalesce(first_name, '') || '|' || coalesce(city, '') from app.leads where id = '77777777-7777-4777-8777-000000000001') as l1,
  (select count(*) from app.interactions where lead_id = '77777777-7777-4777-8777-000000000001') as l1_interactions,
  (select count(*) from app.tasks where lead_id = '77777777-7777-4777-8777-000000000001') as l1_tasks,
  (select encode(phone_enc, 'hex') from app.lead_contact where lead_id = '77777777-7777-4777-8777-000000000001') as l1_phone;

select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000001']::uuid[], 'lost', 'chose_other'))->>'code'$$), 'no_access', 'the stage of L1 cannot be changed');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.assign_leads(array['77777777-7777-4777-8777-000000000001']::uuid[], '44444444-4444-4444-8444-000000000005'))->>'code'$$), 'no_access', 'L1 cannot be assigned');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_lead('77777777-7777-4777-8777-000000000001', '{"city":"Pune"}'::jsonb))->>'code'$$), 'no_access', 'L1 cannot be edited');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_lead('77777777-7777-4777-8777-000000000002', '{"city":"Pune"}'::jsonb))->>'updated'$$), 'true', 'the control can');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_lead_contact('77777777-7777-4777-8777-000000000001', decode('cc01', 'hex'), 'bx', '98xxxxxx09', null, null, null))->>'code'$$), 'no_access', 'its contact cannot be replaced');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.log_interaction('77777777-7777-4777-8777-000000000001', 'note', null, null, null, decode('dd', 'hex')))->>'code'$$), 'no_access', 'nothing can be logged on it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.log_interaction('77777777-7777-4777-8777-000000000002', 'note', null, null, null, decode('dd', 'hex')))->>'logged'$$), 'true', 'the control can');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.schedule_follow_up('77777777-7777-4777-8777-000000000001', now() + interval '2 days', null, null))->>'code'$$), 'no_access', 'no follow-up can be scheduled on it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_follow_up('99999999-9999-4999-8999-000000000001', 'done'))->>'code'$$), 'no_access', 'its follow-up cannot be completed');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.update_follow_up('99999999-9999-4999-8999-000000000002', 'done'))->>'updated'$$), 'true', 'the control''s can');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000002']::uuid[], 'lost', 'chose_other'))->>'changed'$$), '1', 'the control''s can (it takes its open follow-ups with it, so this comes after theirs)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.dismiss_suggestion('77777777-7777-4777-8777-000000000001', 'quiet', 'not_relevant'))->>'code'$$), 'no_access', 'no suggestion about it can be dismissed');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.dismiss_suggestion('77777777-7777-4777-8777-000000000002', 'quiet', 'not_relevant'))->>'dismissed'$$), 'true', 'the control''s can');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.dismiss_duplicate('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002'))->>'dismissed'$$), 'false', 'it cannot be dismissed as a duplicate of the control');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000002', '77777777-7777-4777-8777-000000000001', '{}'::jsonb))->>'merged'$$), 'false', 'it cannot be merged into the control');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002', '{}'::jsonb))->>'merged'$$), 'false', 'nor the control into it');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = '77777777-7777-4777-8777-000000000003';
select is(pg_temp.svc($$select api.svc_run_assignment(100, null)::text$$), '1', 'the assignment job assigns the one unassigned profile that is not restricted (L4), not L3');
select is((select owner_id is not null from app.leads where id = '77777777-7777-4777-8777-000000000004'), true, 'L4 has an owner now');
select is((select owner_id from app.leads where id = '77777777-7777-4777-8777-000000000003'), null::uuid, 'the restricted unassigned profile has no owner');
select is((select stage || '|' || coalesce(owner_id::text, '') || '|' || coalesce(first_name, '') || '|' || coalesce(city, '') from app.leads where id = '77777777-7777-4777-8777-000000000001'), (select l1 from before_state), 'L1 is exactly as it was');
select is((select count(*) from app.interactions where lead_id = '77777777-7777-4777-8777-000000000001'), (select l1_interactions from before_state), 'it has no new timeline line');
select is((select count(*) from app.tasks where lead_id = '77777777-7777-4777-8777-000000000001'), (select l1_tasks from before_state), 'and no new follow-up');
select is((select encode(phone_enc, 'hex') from app.lead_contact where lead_id = '77777777-7777-4777-8777-000000000001'), (select l1_phone from before_state), 'and its contact is untouched');
select is((select count(*) from app.audit_log where action = 'access_denied' and row_id = '77777777-7777-4777-8777-000000000001') >= 5, true, 'the refusals on L1 are in the audit log');
select is((select count(*) from app.audit_log a where a::text ~* '(Zebra|Alpha)'), 0::bigint, 'and no audit row names the person');
-- The index is what a new enquiry is matched on: a restricted profile has none left after a real approval (the two-person test shows it);
-- here the bare update left it in place, and the duplicate pair above still did not show, which is the policy at work.

-- R2-M8: the entrance score candidates and the import. Both applications were sent, L1 is restricted by now.
insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000010', 'mof@rs.invalid');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000010', '11111111-1111-4111-8111-000000000001', 'Mof');
insert into app.memberships (tenant_id, staff_user_id, role_id, programme_ids)
values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000010', (select id from app.roles where code = 'MOF'), array['33333333-3333-4333-8333-000000000001']::uuid[]);
insert into app.intakes (id, tenant_id, academic_year, opens_on) values ('eeeeeeee-eeee-4eee-8eee-000000000002', '11111111-1111-4111-8111-000000000001', '2028-29', current_date - 1);
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number)
select a::uuid, '11111111-1111-4111-8111-000000000001', l::uuid, 'eeeeeeee-eeee-4eee-8eee-000000000002', array['33333333-3333-4333-8333-000000000001']::uuid[], 'submitted', n
from (values ('abababab-abab-4bab-8bab-000000000021', '77777777-7777-4777-8777-000000000001', 'RS-1'),
  ('abababab-abab-4bab-8bab-000000000022', '77777777-7777-4777-8777-000000000002', 'RS-2')) v(a, l, n);
select is(pg_temp.val('44444444-4444-4444-8444-000000000010', 'aal2', $$select string_agg(c ->> 'application_number', ',') from jsonb_array_elements(api.score_candidates('eeeeeeee-eeee-4eee-8eee-000000000002', array['33333333-3333-4333-8333-000000000001']::uuid[]) -> 'candidates') c$$),
  'RS-2', 'the score candidates leave the restricted profile out');
create function pg_temp.import_for(p_app text) returns text language sql as $f$
  select pg_temp.svc(format($$select api.svc_import_scores('44444444-4444-4444-8444-000000000010', 'eeeeeeee-eeee-4eee-8eee-000000000002', array['33333333-3333-4333-8333-000000000001']::uuid[], 't', repeat('0', 64), repeat('0', 64), 'Score', 1, '[{"application_id": "%s", "score": 1}]', '{}', '[]') ->> 'status'$$, p_app))
$f$;
select is(pg_temp.import_for('abababab-abab-4bab-8bab-000000000021'), 'bad_input', 'a score for the restricted profile is refused');
select is((select count(*) from app.entrance_scores), 0::bigint, 'and nothing is stored');
select is(pg_temp.import_for('abababab-abab-4bab-8bab-000000000022'), 'imported', 'the control''s is taken');
select is((select count(*) from app.entrance_scores where application_id = 'abababab-abab-4bab-8bab-000000000022'), 1::bigint, 'and stored');

-- R2-M8: the merit functions. L2 is ready for a list; L1, restricted, is not there.
update app.applications set status = 'docs_verified' where id in ('abababab-abab-4bab-8bab-000000000021', 'abababab-abab-4bab-8bab-000000000022');
insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules) values ('11111111-1111-4111-8111-000000000001', '33333333-3333-4333-8333-000000000001',
  'eeeeeeee-eeee-4eee-8eee-000000000002', 1, '{"weights": {"class_12": 100}, "tie_breaks": [], "conversions": []}');
insert into app.seat_matrix (tenant_id, programme_id, intake_id, category, sanctioned) values ('11111111-1111-4111-8111-000000000001', '33333333-3333-4333-8333-000000000001',
  'eeeeeeee-eeee-4eee-8eee-000000000002', 'gen', 1);
create function pg_temp.merit(p_sub int, p_call text) returns jsonb language sql as $f$
  select pg_temp.val(('44444444-4444-4444-8444-' || lpad(p_sub::text, 12, '0'))::uuid, 'aal2', format('select (%s)::text', format(p_call,
    '33333333-3333-4333-8333-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000002')))::jsonb
$f$;
select is((select string_agg(a ->> 'application_number', ',') from jsonb_array_elements(pg_temp.merit(10, 'api.merit_inputs(%L, %L, ''general'')') -> 'applicants') a),
  'RS-2', 'the merit engine is not given the restricted profile');
create function pg_temp.draft(p_app text) returns text language sql as $f$
  select pg_temp.svc(format($$select api.svc_save_merit_draft('44444444-4444-4444-8444-000000000010', '33333333-3333-4333-8333-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000002', 'general', 1,
    jsonb_build_array(jsonb_build_object('application_id', %L, 'category', 'gen', 'rank_overall', 1, 'rank_category', 1, 'score', 1, 'parts', '{}'::jsonb, 'input_hash', %L))) ->> 'status'$$,
    p_app, pg_temp.merit(10, 'api.merit_inputs(%L, %L, ''general'')') -> 'applicants' -> 0 ->> 'hash'))
$f$;
select is(pg_temp.draft('abababab-abab-4bab-8bab-000000000021'), 'changed', 'a draft naming the restricted profile is refused');
select is(pg_temp.draft('abababab-abab-4bab-8bab-000000000022'), 'saved', 'the control''s is saved');
select is((select string_agg(r ->> 'application_number', ',') from jsonb_array_elements(pg_temp.merit(1, 'api.merit_list(%L, %L, ''general'')') -> 'rows') r), 'RS-2', 'the list shows the control');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = '77777777-7777-4777-8777-000000000002';
select is(pg_temp.merit(1, 'api.merit_list(%L, %L, ''general'')') -> 'rows', '[]'::jsonb, 'and not once it is restricted');
select is((select r ->> 'ready' from jsonb_array_elements(pg_temp.merit(1, 'api.merit_home(''eeeeeeee-eeee-4eee-8eee-000000000002'')') -> 'rows') r), '0', 'nor is it counted on the home page');
select is(pg_temp.merit(1, 'api.publish_merit_list(%L, %L, ''general'', ' || quote_literal((select run_id from app.merit_lists limit 1)) || ')') ->> 'status', 'stale',
  'and the draft that holds it is not published');

-- ---- D. the convention --------------------------------------------------------------------------------------------------------
-- Functions that use a profile and are exercised above (reads in B, writes in C), by name.
create temp table classified (fn text primary key, how text not null);
insert into classified (fn, how) values
  ('list_leads', 'exercised'), ('search_leads', 'exercised'), ('lead_counts', 'exercised'), ('get_lead', 'exercised'),
  ('get_lead_sensitive', 'exercised'), ('lead_timeline', 'exercised'), ('lead_follow_ups', 'exercised'), ('list_follow_ups', 'exercised'),
  ('overdue_follow_ups', 'exercised'), ('follow_up_summary', 'exercised'), ('list_duplicate_pairs', 'exercised'), ('duplicate_summary', 'exercised'),
  ('export_leads_masked', 'exercised'), ('read_contact', 'exercised'), ('reveal', 'exercised'), ('my_enquiry', 'exercised'),
  ('withdraw_consent', 'exercised'), ('change_stage', 'exercised'), ('assign_leads', 'exercised'), ('update_lead', 'exercised'),
  ('update_lead_contact', 'exercised'), ('log_interaction', 'exercised'), ('schedule_follow_up', 'exercised'), ('update_follow_up', 'exercised'),
  ('dismiss_duplicate', 'exercised'), ('merge_leads', 'exercised'), ('svc_run_assignment', 'exercised'),
  ('my_profiles', 'exercised'), ('give_consent', 'exercised'), ('give_application_consent', 'exercised'), ('my_day', 'exercised'), ('dismiss_suggestion', 'exercised'),
  -- Exercised on a restricted profile in the files named: the messaging path (erasure_messaging.test.sql), and the turning-18 scan and the three lookups by
  -- reference (claim a staff-made profile, start the claim at 18, add a child again) in erasure_handover.test.sql.
  ('queue_message', 'elsewhere'), ('lead_sends', 'elsewhere'), ('svc_claim_sends', 'elsewhere'), ('svc_cancel_blocked_sends', 'elsewhere'), ('svc_turning18_scan', 'elsewhere'),
  ('svc_bind_lead', 'elsewhere'), ('svc_turning18_claim_start', 'elsewhere'), ('svc_parent_create_child', 'elsewhere'),
  -- The Inbox (R1-M11): a thread is in scope only through a live profile that holds its number, so a thread whose profiles are all restricted, frozen or
  -- erased is in nobody's list. inbox_restricted.test.sql runs every one of these (and queue_reply above) before and after, for the counsellor and the director.
  ('list_conversations', 'elsewhere'), ('conversation_thread', 'elsewhere'), ('inbox_summary', 'elsewhere'), ('inbox_unread_count', 'elsewhere'),
  ('conversation_assignees', 'elsewhere'), ('pick_conversation_profile', 'elsewhere'), ('assign_conversation', 'elsewhere'),
  ('mark_conversation_read', 'elsewhere'), ('queue_reply_template', 'elsewhere'),
  -- The Admissions Overview and the pilot metrics (R1-M15): every figure and list is built from live profiles only (not restricted, frozen, deleted or merged), read
  -- from app.leads at the moment of the call, so a profile restricted after the last refresh drops out at once. kpi_scope.test.sql restricts, freezes and deletes
  -- profiles after a refresh and checks every figure and list; pilot_metrics.test.sql does the same for the four pilot figures.
  ('overview', 'elsewhere'), ('overview_drill', 'elsewhere'), ('pilot_metrics', 'elsewhere'), ('svc_refresh_overview', 'elsewhere'),
  -- R3-M3: counts only; communications.test.sql restricts, freezes and deletes profiles and checks every figure.
  ('communications', 'elsewhere'),
  -- R3-M4: campaigns answer with counts only. campaign_audience.test.sql restricts and freezes profiles and shows neither is counted in a view or
  -- sent to (before and after queueing), and campaign_send.test.sql that they drop out of the figures and that no answer holds a profile id.
  ('list_campaigns', 'elsewhere'), ('campaign', 'elsewhere'), ('send_campaign', 'elsewhere'), ('test_campaign', 'elsewhere'), ('stop_campaign', 'elsewhere'),
  ('save_campaign', 'no profile'),
  -- Read leads only through app.leads under its policies (the same base as my_day above), which hide a restricted profile; they return counts or other people's rows.
  ('my_day_summary', 'policy'), ('team_strip', 'policy'), ('nba_dismissal_counts', 'policy'),
  -- The applicant's sensitive record (R2-M1): p3_read_audit.test.sql reads a restricted profile's and is refused.
  ('get_applicant_sensitive', 'elsewhere'),
  -- The applicant's own files (R2-M4): documents_write.test.sql runs each of them for a restricted and for a frozen profile, and documents_scan.test.sql the DigiLocker one.
  ('my_documents', 'elsewhere'), ('start_document', 'elsewhere'), ('document_upload_opened', 'elsewhere'), ('my_upload', 'elsewhere'),
  ('finish_document', 'elsewhere'), ('open_document', 'elsewhere'),
  -- R2-M5: each is called on a restricted profile in scrutiny_scope.test.sql.
  ('scrutiny_queue', 'elsewhere'), ('scrutiny_summary', 'elsewhere'), ('scrutiny_application', 'elsewhere'), ('decide_document', 'elsewhere'),
  ('raise_deficiency', 'elsewhere'), ('drop_deficiency', 'elsewhere'), ('finish_scrutiny', 'elsewhere'), ('remove_document', 'elsewhere'), ('svc_digilocker_document', 'elsewhere'),
  -- Match contact indexes, which an approval clears (as the enquiry path does).
  ('existing_contacts', 'by index'), ('svc_apply_inbound_message', 'by index'), ('queue_reply', 'by index'),
  -- The turning-18 handover works on an open case, and an approved erasure deletes the case (erasure_handover.test.sql); the checks are on the case.
  ('approve_identity_check', 'case'), ('list_identity_checks', 'case'), ('record_identity_check', 'case'), ('reject_identity_check', 'case'),
  ('svc_turning18_claim_digilocker', 'case'), ('svc_turning18_claim_seal', 'case'), ('svc_turning18_pending', 'case'),
  ('svc_turning18_request_recovery', 'case'), ('svc_turning18_sent', 'case'),
  -- The parent path makes accounts and profiles, or reads the settings.
  ('svc_parent_begin', 'parent path'), ('svc_parent_link_open', 'parent path'), ('svc_parent_verify', 'parent path'),
  ('svc_record_verified_dob', 'parent path'), ('svc_erase_frozen', 'parent path'),
  -- Creates a profile, so there is no restricted one to ask about; the enquiry path matches on contact indexes, which an approval clears.
  ('create_lead', 'creates'), ('svc_adult_enquiry', 'creates'),
  -- R1-M12's own functions: they take a profile by id or reference. privacy_requests.test.sql runs the export, the request and the
  -- identification on a restricted profile and shows each answers as for a profile that is not there.
  ('submit_erasure', 'privacy'), ('decide_erasure', 'privacy'), ('list_erasure_approvals', 'privacy'), ('set_legal_hold', 'privacy'),
  ('list_retention_policies', 'privacy'), ('set_retention_period', 'privacy'), ('svc_seed_retention_policies', 'privacy'),
  ('my_privacy_profiles', 'privacy'), ('create_privacy_request', 'privacy'), ('list_privacy_requests', 'privacy'), ('respond_privacy_request', 'privacy'),
  ('apply_correction', 'privacy'), ('privacy_export', 'privacy'), ('svc_privacy_contact', 'privacy'), ('svc_privacy_identify', 'privacy'),
  ('svc_create_privacy_request', 'privacy'), ('svc_purge_run', 'privacy'), ('svc_pending_privacy_notices', 'privacy'),
  ('svc_privacy_notice_done', 'privacy'), ('privacy_kpis', 'privacy'), ('svc_withdraw_by_link', 'privacy'),
  -- R1-M13: the breach functions that read or write the profiles an incident touched. breach_register.test.sql runs each of them with a profile that is held for erasure,
  -- one merged away and one frozen among the people affected, and shows none of them is counted, listed, queued for or shown on the banner.
  ('add_breach_affected', 'elsewhere'), ('breach_recipients', 'elsewhere'), ('queue_breach_notices', 'elsewhere'), ('get_breach', 'elsewhere'),
  ('breach_pack', 'elsewhere'), ('my_breach_notices', 'elsewhere'),
  -- R1-M13's others: the incident itself, the notices to the offices, the agreement, the onboarding list, the audit page and the alert feed. None names a profile.
  ('open_breach', 'no profile'), ('update_breach', 'no profile'), ('set_breach_notice', 'no profile'), ('record_breach_notification', 'no profile'),
  ('list_breaches', 'no profile'), ('svc_seed_breach_templates', 'no profile'), ('record_processing_agreement', 'no profile'), ('onboarding_status', 'no profile'),
  ('set_onboarding_item', 'no profile'), ('finish_onboarding', 'no profile'), ('audit_search', 'no profile'), ('audit_kpis', 'no profile'), ('svc_recent_alerts', 'no profile'),
  -- R2-M2: the application forms are setup, and name no person.
  ('list_application_forms', 'no profile'), ('get_application_form', 'no profile'), ('save_application_form', 'no profile'), ('publish_application_form', 'no profile'),
  ('application_options', 'exercised'), ('start_application', 'exercised'), ('set_programme_choices', 'exercised'), ('get_my_application', 'exercised'),
  ('save_application_fields', 'exercised'), ('submit_application', 'exercised'), ('my_applications', 'exercised'),
  ('list_applications', 'exercised'), ('application_counts', 'exercised'), ('accessibility_support', 'exercised'),
  ('my_messages', 'exercised'), ('remove_parent_link', 'exercised'), ('linked_profile', 'exercised'),
  -- R2-M6: collecting. News of a payment is applied whatever has happened to the profile since (the money is real), which
  -- payments_collect.test.sql shows on a restricted profile; the rest of the server's functions take a payment, a refund or an event.
  ('my_payments', 'exercised'), ('start_payment', 'exercised'), ('my_checkout', 'exercised'), ('svc_apply_payment', 'elsewhere'),
  ('svc_attach_order', 'no profile'), ('svc_store_payment_event', 'no profile'), ('svc_claim_payment_events', 'no profile'), ('svc_finish_payment_event', 'no profile'),
  ('svc_retry_payment_event', 'no profile'), ('svc_claim_refunds', 'no profile'), ('svc_refund_result', 'no profile'),
  ('find_payer', 'exercised'), ('list_payments', 'exercised'), ('get_payment', 'exercised'), ('payment_receipt', 'exercised'), ('payment_summary', 'exercised'),
  ('export_payments', 'exercised'), ('payment_attention', 'exercised'), ('payment_checks', 'exercised'), ('close_payment_gap', 'no profile'),
  -- The nightly check compares money with the gateway whatever has happened to the profile since, as svc_apply_payment does.
  ('svc_reconcile', 'elsewhere'), ('svc_reconcile_due', 'no profile'), ('svc_reconcile_missing', 'no profile'), ('svc_reconcile_failed', 'no profile'), ('record_office_payment', 'exercised'), ('check_office_payment', 'exercised'), ('fee_settings', 'no profile'), ('save_intake_fees', 'no profile'),
  -- R2-M3: the abandonment job takes live profiles only; abandonment.test.sql runs it beside a restricted and a frozen profile, and shows
  -- neither gets a row, a task or a message and that a queued reminder is cancelled when the profile is restricted afterwards.
  ('svc_abandonment_run', 'elsewhere'),
  -- Functions about staff, setup, sign-in, the audit log, public pages and the service jobs: they read no profile.
  ('audit_ship_batch', 'no profile'), ('audit_ship_commit', 'no profile'), ('claim_staff_access', 'no profile'), ('decide_membership_grant', 'no profile'),
  ('delete_assignment_rule', 'no profile'), ('delete_saved_view', 'no profile'), ('grant_membership', 'no profile'), ('invite_staff', 'no profile'),
  ('list_assignees', 'no profile'), ('list_assignment_rules', 'no profile'), ('list_audit', 'no profile'), ('list_intakes', 'no profile'),
  ('list_membership_grants', 'no profile'), ('list_programmes', 'no profile'), ('list_saved_views', 'no profile'), ('list_staff', 'no profile'),
  ('list_stages', 'no profile'), ('list_teams', 'no profile'), ('log_access_denied', 'no profile'), ('offboard_staff', 'no profile'),
  ('public_intakes', 'no profile'), ('public_notice', 'no profile'), ('public_programmes', 'no profile'), ('record_privileged_read', 'no profile'),
  ('revoke_membership', 'no profile'), ('save_assignment_rule', 'no profile'), ('save_intake', 'no profile'), ('save_programme', 'no profile'),
  ('set_stage_target', 'no profile'), ('set_pilot_baseline', 'no profile'), ('save_stage', 'no profile'), ('save_view', 'no profile'), ('seed_default_stages', 'no profile'), ('staff_mfa_summary', 'no profile'),
  ('svc_otp_consume', 'no profile'), ('svc_otp_gate', 'no profile'), ('svc_otp_purge', 'no profile'), ('svc_otp_record_verify', 'no profile'),
  ('svc_otp_verify_status', 'no profile'), ('svc_publish_consent_notice', 'no profile'), ('svc_seed_sub_processors', 'no profile'), ('whoami', 'no profile'),
  -- R1-M7 to R1-M10: setup, imports, templates, the raw message events, push and the parent path's settings. None of them names a profile.
  ('check_push_subscription', 'no profile'), ('delete_push_subscription', 'no profile'), ('get_import', 'no profile'), ('import_begin', 'no profile'), ('import_cancel', 'no profile'), ('import_checked', 'no profile'),
  ('import_fail', 'no profile'), ('import_finish', 'no profile'), ('import_start', 'no profile'), ('list_imports', 'no profile'), ('list_templates', 'no profile'),
  ('nba_rules', 'no profile'), ('parent_path_settings', 'no profile'), ('parent_path_status', 'no profile'), ('parent_start_kpi', 'no profile'), ('public_parent_notice', 'no profile'),
  ('publish_nba_rules', 'no profile'), ('save_push_subscription', 'no profile'), ('save_template', 'no profile'), ('move_template', 'no profile'), ('set_parent_path', 'no profile'),
  ('svc_claim_inbound', 'no profile'), ('svc_expire_imports', 'no profile'), ('svc_fail_event', 'no profile'), ('svc_finish_event', 'no profile'), ('svc_mark_failed', 'no profile'),
  ('svc_mark_sent', 'no profile'), ('svc_apply_status', 'no profile'), ('svc_otp_mark_whatsapp', 'no profile'), ('svc_otp_via', 'no profile'), ('svc_purge_unknown_senders', 'no profile'),
  ('svc_push_forget', 'no profile'), ('svc_push_targets', 'no profile'), ('svc_store_inbound_events', 'no profile'), ('svc_system_template', 'no profile'),
  -- R2-M4: document setup, and the scan and deletion queues, which hand the worker random file keys.
  ('document_settings', 'no profile'), ('set_digilocker_documents', 'no profile'), ('set_required_documents', 'no profile'),
  ('svc_documents_to_scan', 'no profile'), ('svc_document_result', 'no profile'), ('svc_files_to_delete', 'no profile'), ('svc_file_deleted', 'no profile'),
  -- R2-M8: seats, rules and the import log name no person; the score candidates and the import are exercised above.
  ('seat_matrix', 'no profile'), ('save_seats', 'no profile'), ('merit_rules', 'no profile'), ('save_merit_rules', 'no profile'), ('score_imports', 'no profile'),
  ('score_candidates', 'exercised'), ('svc_import_scores', 'exercised'),
  -- R2-M8: the merit lists, exercised above; the count of waiting drafts names no person.
  ('merit_inputs', 'exercised'), ('svc_save_merit_draft', 'exercised'), ('merit_list', 'exercised'), ('merit_home', 'exercised'), ('publish_merit_list', 'exercised'),
  ('merit_waiting', 'no profile'),
  -- R2-M9: the minute job that frees holds takes a number and answers with two; the people it offers are only live profiles (seat_open).
  ('svc_expire_holds', 'no profile'),
  -- R2-M9: the nightly check of seats takes nothing and answers with a number.
  ('svc_check_seats', 'no profile');

select is(
  (select string_agg(p.proname::text, ',' order by p.proname) from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname not in (select fn from classified)),
  null, 'every function in schema api is classified: a new one fails here until it is exercised above or named as not using a profile'
);
select is(
  (select string_agg(c.fn, ',' order by c.fn) from classified c where not exists (select 1 from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = c.fn)),
  null, 'and nothing in the list is a function that does not exist'
);
select is(
  (select string_agg(p.proname::text, ',' order by p.proname) from pg_proc p join classified c on c.fn = p.proname
    where p.pronamespace = 'api'::regnamespace and c.how = 'no profile' and p.prosrc ~* '(app\.leads|lead_scope|lead_contact|interactions|app\.tasks|app\.consents|history_scope|survivor_of|merged_ids|account_profile_links)'),
  null, 'and none of the functions named as not using a profile mentions one'
);

select * from finish();
rollback;
