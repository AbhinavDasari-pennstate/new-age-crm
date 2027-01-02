-- R2-M3 T2, the acceptance test of the milestone: a parent linked by an adult learns nothing but the payments and the offer, by any
-- function or table (blueprint 4.4). The link is made by a real turning-18 handover, as turning18.test.sql makes it.
--   A. the fixture: a parent, two children (Asha turns 18 in 10 days, Bram is 12), Asha's applications, money and documents; the handover.
--   B. linked_profile gives exactly the allowed keys and rows; a restricted, frozen, merged or deleted profile gives nothing.
--   C. every other api function a signed-in person may call, listed from the catalog, gives the parent nothing and changes nothing.
--   D. no app table gives the parent a row of that lead.
--   E. what the adult reads of their own (the control: the same calls do answer for them), and only messages since the claim.
--   F. the adult removes the link: it ends everything, and the parent's other child is as it was.
begin;
select plan(35);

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
create function pg_temp.parent(p_stmt text) returns text language sql as $fn$ select pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', p_stmt) $fn$;
create function pg_temp.student(p_stmt text) returns text language sql as $fn$ select pg_temp.call('authenticated', '66666666-6666-4666-8666-000000000001', p_stmt) $fn$;
create function pg_temp.svc(p_stmt text) returns text language sql as $fn$ select pg_temp.call('service_role', null, p_stmt) $fn$;
create function pg_temp.keys(p jsonb) returns text language sql as $fn$ select string_agg(k, ',' order by k) from jsonb_object_keys(p) k $fn$;
create function pg_temp.body(p_label text, p_purposes text[]) returns jsonb language sql as $fn$
  select jsonb_build_object(
    'title', p_label, 'intro', 'Why we ask', 'withdrawal', 'Withdraw any time on your account page',
    'fields', jsonb_build_array(jsonb_build_object('key', 'name', 'label', 'Name')),
    'purposes', (select jsonb_agg(jsonb_build_object('purpose', p, 'label', p_label || ' ' || p, 'detail', 'Detail of ' || p, 'required', p = 'counselling_contact')) from unnest(p_purposes) p))
$fn$;
grant execute on function pg_temp.keys(jsonb) to public;

-- ---- A. the fixture ----------------------------------------------------------------------------------------------------------
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'cns@college.example'), ('55555555-5555-4555-8555-000000000001', 'parent@x.example'),
  ('66666666-6666-4666-8666-000000000001', 's1@x.example');
insert into app.staff_users (id, tenant_id, name, work_email) values ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Counsellor', 'cns@college.example');
insert into app.memberships (tenant_id, staff_user_id, role_id) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'CNS'));
insert into app.programmes (id, tenant_id, name, name_hi, slug, level, summary, listed) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc One', 'BSc One Hi', 'prog-one', 'UG', '{"en":"About","hi":"About hi"}', true);
insert into app.fee_schedules (id, tenant_id, name) values ('f5f5f5f5-0000-4000-8000-000000000001', '11111111-1111-4111-8111-000000000001', '2027');
insert into app.fee_items (tenant_id, fee_schedule_id, kind, amount_paise) values
  ('11111111-1111-4111-8111-000000000001', 'f5f5f5f5-0000-4000-8000-000000000001', 'application_fee', 50000),
  ('11111111-1111-4111-8111-000000000001', 'f5f5f5f5-0000-4000-8000-000000000001', 'admission_fee', 4000000);
insert into app.intakes (id, tenant_id, academic_year, opens_on, fee_schedule_id) values
  ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28', current_date - 30, 'f5f5f5f5-0000-4000-8000-000000000001'),
  ('eeeeeeee-eeee-4eee-8eee-000000000002', '11111111-1111-4111-8111-000000000001', '2028-29', current_date - 30, 'f5f5f5f5-0000-4000-8000-000000000001');
select pg_temp.svc(format($$ select api.svc_publish_consent_notice(%L::jsonb, %L::jsonb) ->> 'version' $$,
  pg_temp.body('EN', array['counselling_contact', 'application_processing']) || jsonb_build_object('parent', pg_temp.body('PEN', array['counselling_contact', 'contact_child_directly'])),
  pg_temp.body('HI', array['counselling_contact', 'application_processing']) || jsonb_build_object('parent', pg_temp.body('PHI', array['counselling_contact', 'contact_child_directly']))));
create temp table notices as select id, language from app.consent_notices;
grant select on notices to public;
select pg_temp.svc($$ select api.svc_parent_begin('55555555-5555-4555-8555-000000000001') ->> 'status' $$);
select pg_temp.svc($$ select api.svc_parent_verify('55555555-5555-4555-8555-000000000001', 'interim_declaration', null, 'Meera Rao', (current_date - interval '40 years')::date) ->> 'status' $$);
create function pg_temp.child(p_lead uuid, p_first text, p_dob date) returns text language sql as $fn$
  select pg_temp.svc(format(
    $$ select api.svc_parent_create_child('55555555-5555-4555-8555-000000000001'::uuid, %L::uuid, null, %L, 'Rao', 'Telangana', array['33333333-3333-4333-8333-000000000001']::uuid[], %L::date, 'parent',
         (select id from notices where language = 'en' limit 1), '{counselling_contact}'::text[], %L, '98xxxxxx01', decode('0a0b', 'hex'), null, null, null, null) ->> 'status' $$,
    p_lead, p_first, p_dob, 'bidx-' || p_first))
$fn$;
select is(pg_temp.child('77777777-7777-4777-8777-000000000001', 'Asha', (current_date - interval '18 years' + interval '10 days')::date), 'created', 'Asha, who turns 18 in 10 days');
select is(pg_temp.child('77777777-7777-4777-8777-000000000002', 'Bram', (current_date - interval '12 years')::date), 'created', 'Bram, who is 12');

-- Asha's applications (one with an offer, one sent and unpaid), her category, a document and her payments, by each payer.
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number, submitted_at, offer_issued_at) values
  ('abababab-abab-4bab-8bab-000000000001', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001',
   array['33333333-3333-4333-8333-000000000001']::uuid[], 'offer_issued', 'NA-A27-000001', now() - interval '20 days', now() - interval '2 days'),
  ('abababab-abab-4bab-8bab-000000000002', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000002',
   array['33333333-3333-4333-8333-000000000001']::uuid[], 'submitted', 'NA-A27-000002', now() - interval '1 day', null);
insert into app.applicants (lead_id, tenant_id, legal_name) values ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'Asha Legalname');
insert into app.applicant_sensitive (lead_id, tenant_id, category) values ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'obc_ncl');
insert into app.documents (id, tenant_id, application_id, doc_type, s3_key) values
  ('abababab-abab-4bab-8bab-0000000000d1', '11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000001', 'category_certificate', 'secret/key');
insert into app.payments (tenant_id, application_id, payer, purpose, method, amount_paise, status, captured_at, razorpay_payment_id) values
  ('11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000001', 'guardian', 'application_fee', 'upi', 50000, 'captured', now() - interval '19 days', 'pay_g1'),
  ('11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000001', 'applicant', 'application_fee', 'card', 50000, 'refunded', now() - interval '18 days', 'pay_a1'),
  ('11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000001', 'applicant', 'admission_fee', 'card', 4200000, 'failed', null, 'pay_a2'),
  ('11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000001', 'applicant', 'admission_fee', 'card', 4200000, 'created', null, null);
insert into app.offers (tenant_id, application_id, programme_id, quota, category_seat, fee_due_paise, expires_at, status, letter_key) values
  ('11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000001', '33333333-3333-4333-8333-000000000001', 'management', 'obc_ncl', 4200000, now() + interval '5 days', 'issued', 'letters/secret');
-- R2-M9: every open offer holds a seat, as app.offer_seat writes it (an offer with none cannot be paid); the hold ends with the offer.
create function pg_temp.hold_offers() returns void language sql as $fn$
  insert into app.seat_matrix (tenant_id, programme_id, intake_id, category, horizontal, quota, sanctioned)
  select distinct o.tenant_id, o.programme_id, a.intake_id, 'gen', 'none', 'general', 100 from app.offers o join app.applications a on a.id = o.application_id
  on conflict do nothing;
  with h as (
    insert into app.seat_allocations (tenant_id, seat_matrix_id, application_id, lead_id, intake_id, status, held_at, expires_at)
    select o.tenant_id, s.id, a.id, a.lead_id, a.intake_id, 'held', least(now(), o.expires_at) - interval '1 day', o.expires_at
    from app.offers o join app.applications a on a.id = o.application_id
    join app.seat_matrix s on s.programme_id = o.programme_id and s.intake_id = a.intake_id and s.category = 'gen' and s.horizontal = 'none' and s.quota = 'general'
    where o.seat_allocation_id is null and o.status in ('issued', 'accepted')
    returning id, application_id)
  update app.offers o set seat_allocation_id = h.id from h where o.application_id = h.application_id and o.seat_allocation_id is null;
  update app.seat_allocations r set expires_at = o.expires_at from app.offers o where o.seat_allocation_id = r.id and r.status = 'held';
$fn$;
select pg_temp.hold_offers();

-- The handover: the job opens the case, the student proves their contact and DigiLocker, and the parent's link becomes the adult-linked one.
create temp table asha as select id as lead_id, enquiry_ref, dob_declared as dob from app.leads where first_name = 'Asha';
grant select on asha to public;
select pg_temp.svc($$ select api.svc_turning18_scan(current_date + 10) ->> 'cases_opened' $$);
select pg_temp.svc(format($$ select api.svc_turning18_claim_start('66666666-6666-4666-8666-000000000001', %L, %L::date, 's***@x.example') ->> 'status' $$, (select enquiry_ref from asha), (select dob from asha)));
select pg_temp.svc($$ select api.svc_turning18_claim_seal('66666666-6666-4666-8666-000000000001', null, null, null, 'bidx-s1', 's***@x***.example', decode('5e5e', 'hex')) ->> 'status' $$);
select is(pg_temp.svc(format($$ select api.svc_turning18_claim_digilocker('66666666-6666-4666-8666-000000000001', 'tok-1', 'Asha Rao', %L::date) ->> 'status' $$, (select dob from asha))), 'claimed', 'Asha takes her profile over');
update app.leads set dob_declared = dob_declared - 10, dob_verified = dob_verified - 10 where first_name = 'Asha';
select is((select owner::text || can_view::text || consent_giver::text || can_pay::text from app.account_profile_links where account_holder_id = '55555555-5555-4555-8555-000000000001' and lead_id = (select lead_id from asha)),
  'falsefalsefalsetrue', 'the parent''s link can pay and nothing more');

-- Messages: the parent's own thread, and a line before and after the claim on Asha.
insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, account_holder_id, first_inbound_at, last_inbound_at) values
  ('c0c0c0c0-0000-4000-8000-000000000001', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'bidx-parent', '98xxxxxx01', decode('0a', 'hex'), '55555555-5555-4555-8555-000000000001', now(), now());
insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, body_enc, delivery_status, actor_kind, occurred_at) values
  ('11111111-1111-4111-8111-000000000001', (select lead_id from asha), 'c0c0c0c0-0000-4000-8000-000000000001', 'whatsapp', 'inbound', decode('0101', 'hex'), null, 'system', now() - interval '1 day'),
  ('11111111-1111-4111-8111-000000000001', (select lead_id from asha), null, 'email', 'outbound', decode('0202', 'hex'), 'sent', 'system', now() - interval '1 day'),
  ('11111111-1111-4111-8111-000000000001', (select lead_id from asha), null, 'email', 'outbound', decode('0303', 'hex'), 'sent', 'system', now() + interval '1 minute');

-- ---- B. linked_profile --------------------------------------------------------------------------------------------------------
create temp table linked as select pg_temp.parent(format($$ select api.linked_profile(%L)::text $$, (select lead_id from asha)))::jsonb as j;
select is(pg_temp.keys((select j from linked)), 'enquiry_ref,fees_due,first_name,granted,last_name,offers,payments', 'exactly these keys');
select is((select j ->> 'first_name' || ' ' || (j ->> 'last_name') || ':' || (j ->> 'granted') || ':' || (j ->> 'enquiry_ref' = (select enquiry_ref from asha))::text from linked), 'Asha Rao:true:true', 'the name and the reference');
select is((select string_agg(distinct pg_temp.keys(e), ';') from linked, jsonb_array_elements(j -> 'fees_due') e), 'amount_paise,due_at,purpose', 'a fee due has these keys');
select is((select string_agg((e ->> 'purpose') || ':' || (e ->> 'amount_paise') || ':' || (e ->> 'due_at' is not null)::text, ',' order by e ->> 'purpose') from linked, jsonb_array_elements(j -> 'fees_due') e),
  'admission_fee:4200000:true,application_fee:50000:false', 'the admission fee of the open offer, and the application fee of the sent and unpaid application');
select is((select string_agg(distinct pg_temp.keys(e), ';') from linked, jsonb_array_elements(j -> 'payments') e), 'amount_paise,paid_at,purpose,status', 'a payment has these keys');
select is((select string_agg((e ->> 'purpose') || ':' || (e ->> 'status') || ':' || (e ->> 'amount_paise'), ',' order by e ->> 'status') from linked, jsonb_array_elements(j -> 'payments') e),
  'application_fee:captured:50000,application_fee:refunded:50000', 'captured and refunded only, of either payer');
select is((select string_agg(distinct pg_temp.keys(e) || '/' || pg_temp.keys(e -> 'programme'), ';') from linked, jsonb_array_elements(j -> 'offers') e), 'expires_at,has_letter,issued_at,programme,status/en,hi', 'an offer has these keys');
select is((select (e ->> 'status') || ':' || (e ->> 'has_letter') || ':' || (e -> 'programme' ->> 'hi') from linked, jsonb_array_elements(j -> 'offers') e), 'issued:true:BSc One Hi', 'the offer');
select is((select j::text ~* 'obc|management|secret|NA-A27|pay_|bidx|98xx|category|quota|Legalname|abababab' from linked), false, 'no category, quota, number, key, id or contact anywhere in it');
select is(pg_temp.parent($$ select api.linked_profile('77777777-7777-4777-8777-000000000002') ->> 'code' $$), 'no_access', 'not for a child of their own');
select is(pg_temp.student(format($$ select api.linked_profile(%L) ->> 'code' $$, (select lead_id from asha))), 'no_access', 'nor for the adult who owns the profile');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', format($$ select api.linked_profile(%L) ->> 'code' $$, (select lead_id from asha)), 'aal2'), 'no_access', 'nor for staff');
select is((select count(*) from app.audit_log where action = 'access_denied' and row_id = (select lead_id::text from asha) and detail ->> 'kind' = 'linked_profile'), 2::bigint, 'each refusal is in the audit log');

-- A restricted, frozen, merged or deleted profile is not there.
create function pg_temp.gone(p_set text) returns text language plpgsql as $fn$
declare v text;
begin
  begin
    execute format('update app.leads set %s where first_name = ''Asha''', p_set);
    v := pg_temp.parent(format($$ select api.linked_profile(%L) ->> 'code' $$, (select lead_id from asha)));
    raise exception using errcode = 'P0001', message = v;
  exception when raise_exception then
    return sqlerrm;
  end;
end $fn$;
select is(pg_temp.gone($$erasure_state = 'restricted', restricted_at = now()$$), 'no_access', 'restricted: nothing');
select is(pg_temp.gone($$frozen_at = now()$$), 'no_access', 'frozen: nothing');
select is(pg_temp.gone($$duplicate_of = '77777777-7777-4777-8777-000000000002'$$), 'no_access', 'merged away: nothing');
select is(pg_temp.gone($$deleted_at = now()$$), 'no_access', 'deleted: nothing');

-- ---- C. every other function --------------------------------------------------------------------------------------------------
-- A value for every argument name a signed-in person's function takes, aimed at Asha. A new argument name fails here until it is given one.
create function pg_temp.arg(p_name text, p_type text) returns text language plpgsql as $fn$
declare
  v_lead uuid := (select lead_id from asha);
  v text;
begin
  v := case
    when p_name in ('p_application_id') then 'abababab-abab-4bab-8bab-000000000001'
    when p_name = 'p_application_number' then 'NA-A27-000001'
    when p_name = 'p_enquiry_ref' then (select enquiry_ref from asha)
    when p_name = 'p_received_on' then current_date::text
    when p_name = 'p_document_id' then 'abababab-abab-4bab-8bab-0000000000d1'
    when p_name in ('p_conversation_id') then 'c0c0c0c0-0000-4000-8000-000000000001'
    when p_name = 'p_intake_id' then 'eeeeeeee-eeee-4eee-8eee-000000000001'
    when p_name in ('p_programme_id') then '33333333-3333-4333-8333-000000000001'
    when p_name in ('p_case_id') then (select id::text from app.handover_cases limit 1)
    when p_name = 'p_notice_id' then (select id::text from notices where language = 'en' limit 1)
    when p_type = 'uuid' then v_lead::text
    when p_type = 'uuid[]' and p_name = 'p_programme_ids' then '{33333333-3333-4333-8333-000000000001}'
    when p_type = 'uuid[]' then '{' || v_lead || '}'
    when p_name = 'p_field' then 'phone'
    when p_name = 'p_purpose' then 'counselling_contact'
    when p_name = 'p_purposes' then '{application_processing}'
    when p_name = 'p_refs' then '{' || (select enquiry_ref from asha) || '}'
    when p_name = 'p_doc_type' then 'class_12'
    when p_name = 'p_types' then '{class_12}'
    when p_name = 'p_decision' then 'verified'
    when p_name = 'p_reason_code' then 'unclear'
    when p_name = 'p_expected' then 'pending'
    when p_name = 'p_content_type' then 'application/pdf'
    when p_name = 'p_sha256' then repeat('ab', 32)
    when p_name in ('p_reason', 'p_note') then 'the caller asked for it'
    when p_name = 'p_kind' then 'access'
    when p_name = 'p_status' and p_type = 'integer' then '403'
    when p_name in ('p_dob', 'p_from', 'p_to', 'p_signed_on') and p_type = 'date' then current_date::text
    when p_type = 'jsonb' then '{}'
    when p_type = 'bytea' then '\x0a'
    when p_type = 'boolean' then 'true'
    when p_type in ('integer', 'bigint', 'numeric') then '10'
    when p_type = 'timestamp with time zone' then now()::text
    when p_type = 'text[]' then '{}'
    when p_type = 'text' and p_name in (
      'p_action', 'p_auth', 'p_city', 'p_code', 'p_college_signatory', 'p_consent_basis', 'p_containment', 'p_digilocker_ref', 'p_direction', 'p_document_type',
      'p_email', 'p_email_bidx', 'p_email_masked', 'p_endpoint', 'p_file_key', 'p_filter', 'p_first_name', 'p_item', 'p_lang', 'p_last_name', 'p_method',
      'p_name', 'p_name_en', 'p_name_hi', 'p_nature', 'p_outcome', 'p_p256dh', 'p_phone_bidx', 'p_phone_masked', 'p_processor_signatory', 'p_quota', 'p_recipient',
      'p_ref', 'p_reference', 'p_bank', 'p_role_code', 'p_route', 'p_rule', 'p_show', 'p_rule_key', 'p_scope', 'p_signoff_ref', 'p_sort', 'p_source', 'p_stage', 'p_state', 'p_status', 'p_sub_reason', 'p_upload_id',
      'p_value', 'p_version', 'p_via') then 'x'
  end;
  if v is null then
    raise exception 'no value for the argument % %', p_name, p_type;
  end if;
  return format('%L::%s', v, p_type);
end $fn$;

-- One statement per function, asking for every argument; the answer as one text, whatever the function returns.
create temp table calls as
select p.proname::text as fn,
  format('select coalesce(jsonb_agg(to_jsonb(t))::text, '''') from api.%I(%s) t', p.proname,
    coalesce((select string_agg(a.name || ' => ' || pg_temp.arg(a.name, format_type(a.type, null)), ', ' order by a.n)
      from unnest(p.proargnames[1:p.pronargs], p.proargtypes::oid[]) with ordinality a(name, type, n)), '')) as stmt
from pg_proc p where p.pronamespace = 'api'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute')
  -- The three that are theirs: the adult-linked view above, the switcher (turning18.test.sql holds its keys) and, since a linked parent may
  -- pay, the fees and payments (R2-M6, payments_collect.test.sql holds its keys).
  and p.proname not in ('linked_profile', 'my_profiles', 'my_payments');

-- What would give Asha away: her name, her reference, her ids, her numbers, the words of a message, the money.
create temp table marks as
select concat_ws('|', 'Asha', enquiry_ref, lead_id::text, 'abababab', 'NA-A27', 'Legalname', 'obc_ncl', 'pay_g1', '4200000', 'secret/key', '\\\\x0[123]0[123]') as pattern from asha;
create function pg_temp.snapshot() returns text language sql as $fn$
  select concat_ws('~',
    (select string_agg(to_jsonb(l)::text, '' order by l.id) from app.leads l),
    (select string_agg(to_jsonb(k)::text, '' order by k.id) from app.account_profile_links k),
    (select string_agg(to_jsonb(a)::text, '' order by a.id) from app.applications a),
    (select string_agg(to_jsonb(s)::text, '' order by s.lead_id) from app.applicant_sensitive s),
    (select string_agg(to_jsonb(o)::text, '' order by o.id) from app.offers o),
    (select string_agg(to_jsonb(d)::text, '' order by d.id) from app.documents d), (select count(*) from app.deficiencies)::text, (select count(*) from app.payments)::text, (select count(*) from app.consents)::text,
    (select count(*) from app.interactions)::text, (select count(*) from app.tasks)::text, (select count(*) from app.privacy_requests)::text,
    (select count(*) from app.message_sends)::text, (select count(*) from app.application_status_history)::text)
$fn$;
create temp table snap as select pg_temp.snapshot() as s;

create temp table answers as select c.fn, pg_temp.parent(c.stmt) as answer from calls c;
select ok((select count(*) from calls) > 140, 'the list comes from the catalog');
select is((select string_agg(a.fn || ' ' || a.answer, '; ' order by a.fn) from answers a, marks m where a.answer ~ m.pattern), null, 'no function tells the linked parent anything of her');
select is(pg_temp.snapshot(), (select s from snap), 'and none of them changed anything of hers, started, saved or sent an application, or accepted an offer');
select is(pg_temp.parent($$ select (api.start_application('77777777-7777-4777-8777-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[])) ->> 'code' $$) || ',' ||
  pg_temp.parent($$ select (api.save_application_fields('abababab-abab-4bab-8bab-000000000002', '{"nationality":"Indian"}')) ->> 'code' $$) || ',' ||
  pg_temp.parent($$ select (api.submit_application('abababab-abab-4bab-8bab-000000000002')) ->> 'code' $$) || ',' ||
  pg_temp.parent($$ select (api.my_messages('77777777-7777-4777-8777-000000000001')) ->> 'code' $$) || ',' ||
  pg_temp.parent($$ select (api.remove_parent_link('77777777-7777-4777-8777-000000000001')) ->> 'code' $$), 'no_access,no_access,no_access,no_access,no_access', 'the doors say no');

-- ---- D. the tables ------------------------------------------------------------------------------------------------------------
-- The role the api functions read as, with the parent's claims: the policies decide. Every app table that names a profile or an application.
create function pg_temp.rows_of_asha() returns text language plpgsql as $fn$
declare
  t record;
  n bigint;
  v_out text := '';
begin
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"55555555-5555-4555-8555-000000000001"}', true);
  for t in
    select c.relname, (select string_agg(x, ' or ') from (
        select case a.attname
          when 'lead_id' then format('r.lead_id = %L', (select lead_id from asha))
          when 'application_id' then 'r.application_id in (''abababab-abab-4bab-8bab-000000000001'', ''abababab-abab-4bab-8bab-000000000002'')'
        end as x from pg_attribute a where a.attrelid = c.oid and a.attname in ('lead_id', 'application_id') and not a.attisdropped
        union all select format('r.id = %L', (select lead_id from asha)) where c.relname = 'leads') y) as cond
    from pg_class c where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
  loop
    continue when t.cond is null;
    begin
      set local role app_owner;
      execute format('select count(*) from app.%I r where %s', t.relname, t.cond) into n;
      reset role;
    exception when insufficient_privilege then
      reset role;
      n := 0;
    end;
    if n > 0 then
      v_out := v_out || t.relname || ':' || n || ' ';
    end if;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  return v_out;
end $fn$;
-- Two rows stay, neither of which a client can select (the next line) or any function returns: the parent's own link, and the case
-- of the handover they are part of (rbac.yaml: handover_cases is seen by the parent and the student it concerns, since R1-M7).
select is(pg_temp.rows_of_asha(), 'account_profile_links:1 handover_cases:1 ', 'no table gives a row of hers but the parent''s own link and handover case');
select is(pg_temp.parent($$ select count(*)::text from app.leads $$), 'error:42501', 'and the signed-in role reads no app table at all');

-- ---- E. the adult's own, and the control --------------------------------------------------------------------------------------
create temp table own as select c.fn, pg_temp.student(c.stmt) as answer from calls c where c.fn in ('my_applications', 'get_my_application', 'my_messages', 'privacy_export', 'my_enquiry');
select is((select string_agg(a.fn, ',' order by a.fn) from own a, marks m where a.answer ~ m.pattern), 'get_my_application,my_applications,my_enquiry,my_messages,privacy_export', 'the same calls do answer for her');
select is(pg_temp.student(format($$ select jsonb_path_query_array(api.my_messages(%L), '$.messages[*].body_enc') #>> '{}' $$, (select lead_id from asha))), '["\\x0303"]', 'and only the messages since she took over');

-- ---- F. removal -----------------------------------------------------------------------------------------------------------------
create temp table bram as select to_jsonb(k) as link from app.account_profile_links k where k.lead_id = '77777777-7777-4777-8777-000000000002';
select is(pg_temp.parent($$ select api.remove_parent_link('77777777-7777-4777-8777-000000000002') ->> 'code' $$), 'no_access', 'a parent cannot remove anything on a child''s profile');
select is(pg_temp.student(format($$ select (api.remove_parent_link(%L))::text $$, (select lead_id from asha))), '{"code": "ok", "removed": true}', 'the adult removes the parent''s access');
select is(pg_temp.student(format($$ select (api.remove_parent_link(%L))::text $$, (select lead_id from asha))), '{"code": "none", "removed": false}', 'again: nothing left to remove');
select is(pg_temp.parent(format($$ select (api.linked_profile(%L) ->> 'code') || ':' || (select string_agg(p ->> 'first_name' || '/' || (p ->> 'role'), ',') from jsonb_array_elements(api.my_profiles() -> 'profiles') p) $$, (select lead_id from asha))),
  'no_access:Bram/owner', 'from then on the parent has nothing of hers');
select is((select to_jsonb(k) from app.account_profile_links k where k.lead_id = '77777777-7777-4777-8777-000000000002'), (select link from bram), 'and the other child is as it was');
select is(pg_temp.student(format($$ select (api.my_profiles() -> 'profiles' -> 0 ->> 'role') $$)), 'owner', 'she still owns her profile');

select * from finish();
rollback;
