-- R3-M3: what the marketing manager (MKM) and the marketing executive (MKE) can do. Blueprint 4.3 gives them lead.read with
-- contact masked, lead.create, lead.import, lead.export_masked, templates and aggregate reports, and nothing else about a
-- person: no contact, no category, no date of birth, no note, no follow-up, no application, no document, no message.
-- Every question below is asked twice, as the manager and as the executive, at aal2, about a lead that has all of it.
begin;
select plan(100);

create function pg_temp.val(p_sub uuid, p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', 'aal2')::text, true);
  begin
    set local role authenticated;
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

-- The same question as MKM and then as MKE.
create function pg_temp.both(p_stmt text) returns text
language sql as $fn$
  select pg_temp.val('44444444-4444-4444-8444-000000000001', p_stmt) || ' / ' || pg_temp.val('44444444-4444-4444-8444-000000000002', p_stmt)
$fn$;

insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'mkm@mk.invalid'), ('44444444-4444-4444-8444-000000000002', 'mke@mk.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'cns@mk.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Mkm'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Mke'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Cns');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000001', 'MKM', null),
  ('44444444-4444-4444-8444-000000000002', 'MKE', null),
  ('44444444-4444-4444-8444-000000000003', 'CNS', '22222222-2222-4222-8222-000000000001')
) as v(sid, role, team);
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open'), ('11111111-1111-4111-8111-000000000001', 'contacted', 'Contacted', 'Contacted', 20, 'open');
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc Computing', 'UG');
insert into app.intakes (id, tenant_id, academic_year) values ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28');

-- The lead that has everything: contact, category, a date of birth, a note, a follow-up, an application, a document and an open conversation.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, email_masked, phone_bidx, stage, owner_id, team_id, interested_programme_ids, dob_declared, source)
values ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-MK0001', 'Asha', '98xxxxxx01', 'a***@g***.com', 'mk-bidx-1', 'new',
  '44444444-4444-4444-8444-000000000003', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], '2003-04-05', 'fair');
insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc) values ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', decode('0102', 'hex'), decode('0304', 'hex'));
insert into app.lead_sensitive (lead_id, tenant_id, category_declared, pwd_flag, family_income_band) values ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'sc', true, 'band-2');
insert into app.interactions (tenant_id, lead_id, kind, body_enc) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'note', decode('0a0b', 'hex'));
insert into app.tasks (tenant_id, lead_id, due_at) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', now() - interval '1 day');
insert into app.applicants (lead_id, tenant_id, legal_name) values ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'Asha Legal');
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status) values ('bbbbbbbb-bbbb-4bbb-8bbb-000000000201', '11111111-1111-4111-8111-000000000001',
  '77777777-7777-4777-8777-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], 'under_scrutiny');
insert into app.documents (id, tenant_id, application_id, doc_type, s3_key) values ('bbbbbbbb-bbbb-4bbb-8bbb-000000000221', '11111111-1111-4111-8111-000000000001',
  'bbbbbbbb-bbbb-4bbb-8bbb-000000000201', 'class_10', format('%s/%s', 'fixture', 'D1'));
insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, first_inbound_at, last_inbound_at, hold_until)
values ('bbbbbbbb-bbbb-4bbb-8bbb-000000000111', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'mk-bidx-1', '98xxxxxx01', decode('0506', 'hex'), now(), now(), now() + interval '7 days');

-- ---- what they can do ---------------------------------------------------------------------------------------------------------
select is(pg_temp.both($$select count(*)::text from api.search_leads()$$), '1 / 1', 'both list the leads of the college');
select is(pg_temp.both($$select phone_masked || ' ' || email_masked from api.search_leads()$$), '98xxxxxx01 a***@g***.com / 98xxxxxx01 a***@g***.com', 'with contact masked');
select is(pg_temp.both($$select (api.get_lead('77777777-7777-4777-8777-000000000001') ->> 'phone_masked')$$), '98xxxxxx01 / 98xxxxxx01', 'and open one');
select is(pg_temp.both($$select (api.get_lead('77777777-7777-4777-8777-000000000001') ->> 'can_edit') || (api.get_lead('77777777-7777-4777-8777-000000000001') ->> 'can_see_contact') || (api.get_lead('77777777-7777-4777-8777-000000000001') ->> 'can_reveal')$$), 'falsefalsefalse / falsefalsefalse', 'which says they may not edit, read or reveal contact');
select is(pg_temp.both($$select (api.lead_counts() ->> 'in_view') || ':' || (api.lead_counts() ->> 'overdue')$$), '1:0 / 1:0', 'and count them (the follow-up that is overdue is not theirs to see)');
select is(pg_temp.both($$select (api.export_leads_masked(50) ->> 'code')$$), 'ok / ok', 'and export them');
select is(pg_temp.both($$select (api.export_leads_masked(50) -> 'rows' -> 0 ->> 'phone_masked')$$), '98xxxxxx01 / 98xxxxxx01', 'masked');
select is(pg_temp.both($$select ((api.get_lead('77777777-7777-4777-8777-000000000001'))::text || (api.export_leads_masked(50))::text || (select coalesce(jsonb_agg(to_jsonb(s))::text, '') from api.search_leads() s)) ~* '(2003-04-05|dob|date_of_birth|category|religion|income|pwd|guardian|body_enc|note|payment|document|applica)'$$), 'false / false',
  'and none of the three holds a date of birth, a category, a note, a document or an application');
select is(pg_temp.both($$select count(*)::text from api.list_templates()$$), '4 / 4', 'both list the templates the college starts with');
select is(pg_temp.both($$select (api.overview() ->> 'granted')$$), 'true / true', 'both read the Overview figures');
select is(pg_temp.both($$select (api.communications() ->> 'granted')$$), 'true / true', 'and the Communications figures');

-- The import, from the run to the finish: the executive and the manager each write a lead through it.
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', $$select (api.import_start('99999999-9999-4999-8999-000000000001', 'Kochi fair', 'none') ->> 'started')$$), 'true', 'the executive starts an import run');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', $$select (api.import_checked('99999999-9999-4999-8999-000000000001', '{"rows":1,"to_create":1,"duplicates":0,"errors":0,"dropped_dob":0,"without_consent":0}'::jsonb, '[]'::jsonb) ->> 'checked')$$), 'true', 'checks it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', $$select (api.import_begin('99999999-9999-4999-8999-000000000001') ->> 'begun')$$), 'true', 'begins it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', $$select (api.create_lead('77777777-7777-4777-8777-000000000002', 'Ravi', 'Kumar', date '2002-02-02', decode('01', 'hex'), 'mk-bidx-2', '98xxxxxx02', null, null, null, 'KL', 'Kochi', array['33333333-3333-4333-8333-000000000001']::uuid[], 'Kochi fair') ->> 'created')$$), 'true', 'writes its row');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', $$select (api.import_finish('99999999-9999-4999-8999-000000000001', 1, 0, 0, '[]'::jsonb) ->> 'finished')$$), 'true', 'and finishes it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', $$select (api.create_lead('77777777-7777-4777-8777-000000000003', 'Meena', 'Nair', date '2001-01-01', null, null, null, decode('02', 'hex'), 'mk-e-3', 'm***@g***.com', null, null, '{}', 'staff') ->> 'created')$$), 'true', 'and the manager adds a lead by hand');
select is((select string_agg(actor_id::text, ',' order by lead_id) from app.interactions where kind = 'created'), '44444444-4444-4444-8444-000000000002,44444444-4444-4444-8444-000000000001', 'each new lead has one created line, in the name of the person who made it');
select is((select detail ->> 'source' from app.interactions where kind = 'created' and lead_id = '77777777-7777-4777-8777-000000000002'), 'Kochi fair', 'with the source');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', $$select count(*)::text from api.lead_timeline('77777777-7777-4777-8777-000000000002')$$), '0', 'and the executive still reads no timeline, not even of a lead they made');

-- ---- what is refused or empty --------------------------------------------------------------------------------------------------
select is(pg_temp.both($$select code from api.read_contact('phone', '77777777-7777-4777-8777-000000000001')$$), 'no_access / no_access', 'contact is not read');
select is(pg_temp.both($$select code from api.reveal('phone', '77777777-7777-4777-8777-000000000001', 'testing the refusal')$$), 'not_permitted / not_permitted', 'or revealed');
select is(pg_temp.both($$select (api.get_lead_sensitive('77777777-7777-4777-8777-000000000001') ->> 'code')$$), 'no_access / no_access', 'nor the category of the lead');
select is(pg_temp.both($$select (api.get_applicant_sensitive('77777777-7777-4777-8777-000000000001') ->> 'code')$$), 'no_access / no_access', 'nor of the applicant');
select is(pg_temp.both($$select (api.accessibility_support('77777777-7777-4777-8777-000000000001') ->> 'code')$$), 'no_access / no_access', 'nor the needs-support flag');
select is(pg_temp.both($$select (api.linked_profile('77777777-7777-4777-8777-000000000001') ->> 'code')$$), 'no_access / no_access', 'nor a linked profile');
select is(pg_temp.both($$select count(*)::text from api.lead_timeline('77777777-7777-4777-8777-000000000001')$$), '0 / 0', 'the timeline and its note are empty');
select is(pg_temp.both($$select count(*)::text from api.lead_follow_ups('77777777-7777-4777-8777-000000000001')$$), '0 / 0', 'so are the follow-ups of the lead');
select is(pg_temp.both($$select count(*)::text from api.list_follow_ups('overdue')$$), '0 / 0', 'and the follow-up list');
select is(pg_temp.both($$select (api.follow_up_summary() ->> 'overdue') || ':' || api.overdue_follow_ups()::text$$), '0:0 / 0:0', 'and its counts');
select is(pg_temp.both($$select count(*)::text from api.lead_sends('77777777-7777-4777-8777-000000000001')$$), '0 / 0', 'nothing sent to the lead is listed');
select is(pg_temp.both($$select (api.update_lead('77777777-7777-4777-8777-000000000001', '{"first_name":"X"}'::jsonb) ->> 'code')$$), 'no_access / no_access', 'a lead is not edited');
select is(pg_temp.both($$select (api.update_lead_contact('77777777-7777-4777-8777-000000000001', decode('01', 'hex'), 'x', '98xxxxxx09', null, null, null) ->> 'code')$$), 'no_access / no_access', 'nor its contact');
select is(pg_temp.both($$select (api.change_stage(array['77777777-7777-4777-8777-000000000001']::uuid[], 'contacted', null) ->> 'changed')$$), '0 / 0', 'nor its stage');
select is(pg_temp.both($$select (api.assign_leads(array['77777777-7777-4777-8777-000000000001']::uuid[], '44444444-4444-4444-8444-000000000003') ->> 'code')$$), 'not_permitted / not_permitted', 'nor its owner');
select is(pg_temp.both($$select (api.merge_leads('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002', '{}'::jsonb) ->> 'code')$$), 'no_access / no_access', 'leads are not merged');
select is(pg_temp.both($$select (api.dismiss_duplicate('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002') ->> 'code')$$), 'no_access / no_access', 'or dismissed as duplicates');
select is(pg_temp.both($$select count(*)::text from api.list_duplicate_pairs()$$), '0 / 0', 'no duplicate pairs are listed');
select is(pg_temp.both($$select (api.dismiss_suggestion('77777777-7777-4777-8777-000000000001', 'quiet', 'wrong_time') ->> 'code')$$), 'no_access / no_access', 'no suggestion is dismissed');
select is(pg_temp.both($$select (api.log_interaction('77777777-7777-4777-8777-000000000001', 'call', 'outbound', 'connected', 60, null) ->> 'code')$$), 'no_access / no_access', 'no call is logged');
select is(pg_temp.both($$select (api.schedule_follow_up('77777777-7777-4777-8777-000000000001', now() + interval '1 day', null, null) ->> 'code')$$), 'no_access / no_access', 'no follow-up is scheduled');
select is(pg_temp.both($$select (api.queue_message('77777777-7777-4777-8777-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000101', null, 0) ->> 'code')$$), 'no_access / no_access', 'nothing is sent');
select is(pg_temp.both($$select (api.queue_reply('bbbbbbbb-bbbb-4bbb-8bbb-000000000111', decode('01', 'hex')) ->> 'code')$$), 'no_access / no_access', 'no reply is queued');
select is(pg_temp.both($$select (api.queue_reply_template('bbbbbbbb-bbbb-4bbb-8bbb-000000000111', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000101', null, 0) ->> 'code')$$), 'no_access / no_access', 'not from a template either');
select is(pg_temp.both($$select count(*)::text from api.list_conversations('all')$$), '0 / 0', 'the inbox is empty');
select is(pg_temp.both($$select coalesce(api.conversation_thread('bbbbbbbb-bbbb-4bbb-8bbb-000000000111')::text, 'nothing')$$), 'nothing / nothing', 'a thread does not open');
select is(pg_temp.both($$select count(*)::text from api.conversation_assignees('bbbbbbbb-bbbb-4bbb-8bbb-000000000111')$$), '0 / 0', 'has nobody to give it to');
select is(pg_temp.both($$select coalesce(api.inbox_summary()::text, 'nothing') || ':' || coalesce(api.inbox_unread_count()::text, 'nothing')$$), 'nothing:nothing / nothing:nothing', 'and no counts');
select is(pg_temp.both($$select (api.mark_conversation_read('bbbbbbbb-bbbb-4bbb-8bbb-000000000111') ->> 'code')$$), 'no_access / no_access', 'is not marked read');
select is(pg_temp.both($$select (api.assign_conversation('bbbbbbbb-bbbb-4bbb-8bbb-000000000111', '44444444-4444-4444-8444-000000000003') ->> 'code')$$), 'no_access / no_access', 'is not assigned');
select is(pg_temp.both($$select (api.pick_conversation_profile('bbbbbbbb-bbbb-4bbb-8bbb-000000000111', '77777777-7777-4777-8777-000000000001', false) ->> 'code')$$), 'no_access / no_access', 'and is not tied to a profile');
select is(pg_temp.both($$select (api.list_applications('{}'::jsonb) ->> 'code')$$), 'no_access / no_access', 'applications are not listed');
select is(pg_temp.both($$select (api.application_counts('{}'::jsonb) ->> 'code')$$), 'no_access / no_access', 'or counted');
select is(pg_temp.both($$select (api.application_options('77777777-7777-4777-8777-000000000001') ->> 'code')$$), 'no_access / no_access', 'or offered');
select is(pg_temp.both($$select (api.start_application('77777777-7777-4777-8777-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[]) ->> 'code')$$), 'no_access / no_access', 'or started');
select is(pg_temp.both($$select (api.get_my_application('bbbbbbbb-bbbb-4bbb-8bbb-000000000201') ->> 'code')$$), 'no_access / no_access', 'or opened');
select is(pg_temp.both($$select (api.submit_application('bbbbbbbb-bbbb-4bbb-8bbb-000000000201') ->> 'code')$$), 'no_access / no_access', 'or submitted');
select is(pg_temp.both($$select (api.scrutiny_queue('{}'::jsonb) ->> 'code') || ':' || (api.scrutiny_summary() ->> 'code')$$), 'no_access:no_access / no_access:no_access', 'there is no scrutiny queue for them');
select is(pg_temp.both($$select (api.scrutiny_application('bbbbbbbb-bbbb-4bbb-8bbb-000000000201') ->> 'code')$$), 'no_access / no_access', 'nor an application to check');
select is(pg_temp.both($$select (api.open_document('bbbbbbbb-bbbb-4bbb-8bbb-000000000221') ->> 'code')$$), 'no_access / no_access', 'a document does not open');
select is(pg_temp.both($$select (api.decide_document('bbbbbbbb-bbbb-4bbb-8bbb-000000000221', 'accept', null, null, 'pending') ->> 'status')$$), 'no_access / no_access', 'is not decided');
select is(pg_temp.both($$select (api.raise_deficiency('bbbbbbbb-bbbb-4bbb-8bbb-000000000201', array['class_10']) ->> 'status') || ':' || (api.finish_scrutiny('bbbbbbbb-bbbb-4bbb-8bbb-000000000201') ->> 'status')$$), 'no_access:no_access / no_access:no_access', 'or asked for again');
select is(pg_temp.both($$select (api.my_documents() ->> 'applications')$$), '[] / []', 'and none are listed');
-- Merit and seats (R2-M8)
insert into app.seat_matrix (tenant_id, programme_id, intake_id, category, horizontal, quota, sanctioned) values
  ('11111111-1111-4111-8111-000000000001', '33333333-3333-4333-8333-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001', 'sc', 'none', 'general', 7);
select is(pg_temp.both($$select (select sum((p ->> 'total')::integer)::text from jsonb_array_elements(api.seat_matrix() -> 'programmes') p) || ':' || (api.seat_matrix()::text ~ '(quotas|cells|categor|horizontal)')::text$$), '7:false / 7:false', 'of the Seat Matrix they read each programme''s total, as an aggregate report, and no category or quota');
select is(pg_temp.both($$select (api.save_seats('33333333-3333-4333-8333-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001', 'x', '[]'::jsonb) ->> 'status')$$), 'no_access / no_access', 'and its seats are not changed');
select is(pg_temp.both($$select (api.merit_rules('33333333-3333-4333-8333-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001') ->> 'code')$$), 'no_access / no_access', 'the merit rules are closed');
select is(pg_temp.both($$select (api.save_merit_rules('33333333-3333-4333-8333-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001', '{}'::jsonb, 0) ->> 'status')$$), 'no_access / no_access', 'and not changed');
select is(pg_temp.both($$select (api.score_candidates('eeeeeeee-eeee-4eee-8eee-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[]) ->> 'code')$$), 'no_access / no_access', 'no applicant is listed for a score file');
select is(pg_temp.both($$select (api.score_imports() ->> 'code')$$), 'no_access / no_access', 'and no score file');
select is(pg_temp.both($$select (api.merit_inputs('33333333-3333-4333-8333-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001', 'x') ->> 'code')$$), 'no_access / no_access', 'nobody is ranked');
select is(pg_temp.both($$select (api.merit_home() ->> 'code')$$), 'no_access / no_access', 'there is no merit page for them');
select is(pg_temp.both($$select (api.merit_list('33333333-3333-4333-8333-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001', 'x') ->> 'code')$$), 'no_access / no_access', 'nor a merit list');
select is(pg_temp.both($$select (api.publish_merit_list('33333333-3333-4333-8333-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001', 'x', gen_random_uuid()) ->> 'status')$$), 'no_access / no_access', 'and none is published');
select is(pg_temp.both($$select api.merit_waiting()::text$$), '0 / 0', 'and none waits for them');

-- Payments (R2-M6)
select is(pg_temp.both($$select concat_ws(',', api.list_payments() ->> 'code', api.get_payment(gen_random_uuid()) ->> 'code', coalesce(api.payment_summary(current_date, current_date)::text, 'nothing'), api.export_payments(current_date, current_date) ->> 'code',
  api.payment_checks() ->> 'code', api.find_payer('NA-A27-000001') ->> 'code', api.fee_settings() ->> 'code', api.payment_attention()::text)$$), 'no_access,no_access,nothing,no_access,no_access,no_access,no_access,0 / no_access,no_access,nothing,no_access,no_access,no_access,no_access,0', 'no payment, figure, file, check, payer or fee setting is theirs');
select is(pg_temp.both($$select concat_ws(',', api.record_office_payment(gen_random_uuid(), 'application_fee', 'dd', 'DD1', 'Bank', current_date) ->> 'status', api.check_office_payment(gen_random_uuid(), true) ->> 'status',
  api.save_intake_fees('eeeeeeee-eeee-4eee-8eee-000000000001', 100, 100) ->> 'status', api.close_payment_gap(gen_random_uuid(), 'x') ->> 'status')$$), 'no_access,no_access,no_access,no_access / no_access,no_access,no_access,no_access', 'and none is recorded, checked, set or closed by them');
-- Setup
select is(pg_temp.both($$select (api.save_stage(null, 'x', 'X', 'X', 99, 'open', '[]'::jsonb, true) ->> 'code')$$), 'not_permitted / not_permitted', 'stages are not changed');
select is(pg_temp.both($$select (api.save_assignment_rule(null, 'x', '22222222-2222-4222-8222-000000000001', '{}', 5, true) ->> 'code')$$), 'not_permitted / not_permitted', 'or assignment rules');
select is(pg_temp.both($$select (api.publish_nba_rules('[]'::jsonb, '{}'::jsonb) ->> 'code')$$), 'not_permitted / not_permitted', 'or the next best action rules');
select is(pg_temp.both($$select (api.onboarding_status() ->> 'code')$$), 'not_permitted / not_permitted', 'the setup checklist is closed');
select is(pg_temp.both($$select api.document_settings()::text$$), 'error:42501 / error:42501', 'so are the document settings');
select is(pg_temp.both($$select api.parent_path_settings()::text$$), 'error:42501 / error:42501', 'and the parent path settings');
select is(pg_temp.both($$select (api.list_application_forms() ->> 'code')$$), 'not_permitted / not_permitted', 'and the application forms');
select is(pg_temp.both($$select (api.nba_dismissal_counts(30) is null)::text$$), 'true / true', 'and dismissal counts');
-- Users
select is(pg_temp.both($$select count(*)::text from api.list_staff()$$), 'error:42501 / error:42501', 'the staff list is closed');
select is(pg_temp.both($$select api.staff_mfa_summary()::text$$), 'error:42501 / error:42501', 'and the authenticator summary');
select is(pg_temp.both($$select count(*)::text from api.list_membership_grants()$$), 'error:42501 / error:42501', 'and the role requests');
select is(pg_temp.both($$select api.invite_staff('a@mk.invalid', 'A', 'CNS')::text$$), 'error:42501 / error:42501', 'nobody is invited');
select is(pg_temp.both($$select api.grant_membership('44444444-4444-4444-8444-000000000003', 'MKM')::text$$), 'error:42501 / error:42501', 'or given a role');
-- Privacy, breach, audit
select is(pg_temp.both($$select count(*)::text from api.list_privacy_requests()$$), '0 / 0', 'no privacy request is listed');
select is(pg_temp.both($$select (api.create_privacy_request('77777777-7777-4777-8777-000000000001', 'erasure') ->> 'code')$$), 'no_access / no_access', 'or opened');
select is(pg_temp.both($$select (api.privacy_export('77777777-7777-4777-8777-000000000001', null) ->> 'code')$$), 'no_access / no_access', 'nothing is exported for one');
select is(pg_temp.both($$select (api.privacy_kpis(now() - interval '1 day', now()) ->> 'code')$$), 'not_permitted / not_permitted', 'the privacy figures are closed');
select is(pg_temp.both($$select (api.list_retention_policies() ->> 'code')$$), 'not_permitted / not_permitted', 'and the retention periods');
select is(pg_temp.both($$select (api.set_legal_hold('77777777-7777-4777-8777-000000000001', true) ->> 'code')$$), 'not_permitted / not_permitted', 'no legal hold is set');
select is(pg_temp.both($$select (api.list_erasure_approvals() ->> 'code')$$), 'not_permitted / not_permitted', 'no erasure is approved');
select is(pg_temp.both($$select (api.list_breaches() ->> 'code')$$), 'not_permitted / not_permitted', 'the breach register is closed');
select is(pg_temp.both($$select (api.open_breach(now(), 'x', array['name'], 1, 0, 'x', true) ->> 'code')$$), 'not_permitted / not_permitted', 'and no breach is opened');
select is(pg_temp.both($$select (api.audit_search('{}'::jsonb) ->> 'code') || ':' || (api.audit_kpis() ->> 'code')$$), 'not_permitted:not_permitted / not_permitted:not_permitted', 'the audit log is closed');
select is(pg_temp.both($$select count(*)::text from api.list_audit()$$), '0 / 0', 'in its older list too');

select * from finish();
rollback;
