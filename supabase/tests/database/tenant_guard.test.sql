-- The tenant guard (blueprint 2.1, 4.5 item 1). A row carrying another tenant_id is invisible to every
-- role, even when everything else about it matches the caller: same owner, same team, same programme,
-- linked to the caller's own account. The tenant comes from the settings row, never from the token.
begin;
select plan(19);

-- Rows of every table that carries a tenant_id, as seen by one caller, that are not in the home tenant.
-- Returns 'none' or a list such as 'leads:1,lead_contact:1'.
create function pg_temp.leaks(p_sub uuid, p_extra jsonb default '{}') returns text
language plpgsql as $fn$
declare v_tables text[]; v_t text; v_n bigint; v_out text[] := '{}'; v_msg text;
begin
  select array_agg(c.relname::text order by c.relname) into v_tables
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
  where n.nspname = 'app' and c.relkind = 'r';
  perform set_config('request.jwt.claims', (jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', 'aal2') || p_extra)::text, true);
  begin
    set local role app_owner;
    foreach v_t in array v_tables loop
      execute format('select count(*) from app.%I where tenant_id <> %L', v_t, '11111111-1111-4111-8111-000000000001') into v_n;
      if v_n > 0 then v_out := v_out || (v_t || ':' || v_n); end if;
    end loop;
    select count(*) into v_n from app.tenants where id <> '11111111-1111-4111-8111-000000000001';
    if v_n > 0 then v_out := v_out || ('tenants:' || v_n); end if;
    raise exception '__undo__';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg is distinct from '__undo__' then
      perform set_config('request.jwt.claims', '', true);
      return 'error:' || v_msg;
    end if;
  end;
  perform set_config('request.jwt.claims', '', true);
  return coalesce(nullif(array_to_string(v_out, ','), ''), 'none');
end
$fn$;

-- Run one statement as app_owner as p_sub (aal2). A select returns its row count, a write the rows it touched.
create function pg_temp.run(p_sub uuid, p_stmt text) returns text
language plpgsql as $fn$
declare v_n bigint; v_state text; v_msg text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', 'aal2')::text, true);
  begin
    set local role app_owner;
    if p_stmt ilike 'select%' then
      execute 'select count(*) from (' || p_stmt || ') s' into v_n;
    else
      execute p_stmt;
      get diagnostics v_n = row_count;
    end if;
    raise exception '__undo__';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_msg is distinct from '__undo__' then
      perform set_config('request.jwt.claims', '', true);
      return 'error:' || v_state;
    end if;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_n::text;
end
$fn$;

-- The home college (T1) and a second one (T2). Every T2 row is built to look as reachable as possible:
-- it is owned by a T1 counsellor, sits in a T1 team, wants a T1 programme and is linked to a T1 applicant.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@guard.invalid'),
  ('44444444-4444-4444-8444-000000000002', 'adm@guard.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'dpo@guard.invalid'),
  ('44444444-4444-4444-8444-000000000004', 'ldr@guard.invalid'),
  ('44444444-4444-4444-8444-000000000005', 'tl@guard.invalid'),
  ('44444444-4444-4444-8444-000000000006', 'cns@guard.invalid'),
  ('44444444-4444-4444-8444-000000000007', 'tc@guard.invalid'),
  ('44444444-4444-4444-8444-000000000008', 'other-dir@guard.invalid'),
  ('44444444-4444-4444-8444-000000000009', 'scr@guard.invalid'),
  ('44444444-4444-4444-8444-000000000010', 'mof@guard.invalid'),
  ('44444444-4444-4444-8444-000000000011', 'acc@guard.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'apl@guard.invalid'),
  ('55555555-5555-4555-8555-000000000002', 'other-apl@guard.invalid');
insert into app.tenants (id, name) values
  ('11111111-1111-4111-8111-000000000001', 'College One'),
  ('11111111-1111-4111-8111-000000000002', 'College Two');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.campuses (id, tenant_id, name) values
  ('cccccccc-cccc-4ccc-8ccc-000000000001', '11111111-1111-4111-8111-000000000001', 'Main'),
  ('cccccccc-cccc-4ccc-8ccc-000000000002', '11111111-1111-4111-8111-000000000002', 'Other');
insert into app.sub_processors (id, tenant_id, sort_order, vendor, purpose, data_classes, processing_location, country, residency) values
  ('ffffffff-ffff-4fff-8fff-000000000011', '11111111-1111-4111-8111-000000000001', 1, 'Provider', 'Mail', array['email_address'], 'India', 'India', 'india'),
  ('ffffffff-ffff-4fff-8fff-000000000012', '11111111-1111-4111-8111-000000000002', 1, 'Other Provider', 'Mail', array['email_address'], 'India', 'India', 'india');
insert into app.departments (id, tenant_id, name) values
  ('dddddddd-dddd-4ddd-8ddd-000000000001', '11111111-1111-4111-8111-000000000001', 'Computing'),
  ('dddddddd-dddd-4ddd-8ddd-000000000002', '11111111-1111-4111-8111-000000000002', 'Other');
insert into app.programmes (id, tenant_id, name, level) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG'),
  ('33333333-3333-4333-8333-000000000002', '11111111-1111-4111-8111-000000000002', 'Other BSc', 'UG');
insert into app.intakes (id, tenant_id, academic_year) values
  ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28'),
  ('eeeeeeee-eeee-4eee-8eee-000000000002', '11111111-1111-4111-8111-000000000002', '2027-28');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000002', 'Team Two');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Ldr'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Tl'),
  ('44444444-4444-4444-8444-000000000006', '11111111-1111-4111-8111-000000000001', 'Cns'),
  ('44444444-4444-4444-8444-000000000007', '11111111-1111-4111-8111-000000000001', 'Tc'),
  ('44444444-4444-4444-8444-000000000008', '11111111-1111-4111-8111-000000000002', 'Other Dir'),
  ('44444444-4444-4444-8444-000000000009', '11111111-1111-4111-8111-000000000001', 'Scr'),
  ('44444444-4444-4444-8444-000000000010', '11111111-1111-4111-8111-000000000001', 'Mof'),
  ('44444444-4444-4444-8444-000000000011', '11111111-1111-4111-8111-000000000001', 'Acc');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid, v.progs, v.stages
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null, '{}'::uuid[], '{}'::text[]),
  ('44444444-4444-4444-8444-000000000002', 'ADM', null, '{}', '{}'),
  ('44444444-4444-4444-8444-000000000003', 'DPO', null, '{}', '{}'),
  ('44444444-4444-4444-8444-000000000004', 'LDR', null, '{}', '{}'),
  ('44444444-4444-4444-8444-000000000005', 'TL', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000006', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000007', 'TC', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], array['new']),
  ('44444444-4444-4444-8444-000000000009', 'SCR', null, array['33333333-3333-4333-8333-000000000001']::uuid[], array['under_scrutiny']),
  ('44444444-4444-4444-8444-000000000010', 'MOF', null, array['33333333-3333-4333-8333-000000000001']::uuid[], '{}'),
  ('44444444-4444-4444-8444-000000000011', 'ACC', null, array['33333333-3333-4333-8333-000000000001']::uuid[], array['under_scrutiny'])
) as v(sid, role, team, progs, stages);
insert into app.memberships (tenant_id, staff_user_id, role_id)
  values ('11111111-1111-4111-8111-000000000002', '44444444-4444-4444-8444-000000000008', (select id from app.roles where code = 'DIR'));
insert into app.membership_grants (tenant_id, target_email, role_id, requested_by, status) values
  ('11111111-1111-4111-8111-000000000001', 'hire@guard.invalid', (select id from app.roles where code = 'CNS'), '44444444-4444-4444-8444-000000000002', 'approved'),
  ('11111111-1111-4111-8111-000000000002', 'hire@other.invalid', (select id from app.roles where code = 'CNS'), '44444444-4444-4444-8444-000000000008', 'approved');
insert into app.account_holders (id, tenant_id, kind) values
  ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self'),
  ('55555555-5555-4555-8555-000000000002', '11111111-1111-4111-8111-000000000002', 'self');
insert into app.leads (id, tenant_id, enquiry_ref, owner_id, team_id, stage, interested_programme_ids) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-GUARD1', '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[]),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000002', 'NA-27-GUARD2', '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[]);
insert into app.lead_contact (lead_id, tenant_id, phone_enc) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', decode('0102', 'hex')),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000002', decode('0304', 'hex'));
insert into app.lead_sensitive (lead_id, tenant_id, category_declared) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'general'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000002', 'general');
-- R1-M8: every new tenant table holds a row of the other college that looks as reachable as it can be (the home college's
-- team, programme, lead owner and staff id), next to the home college's own row.
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open'),
  ('11111111-1111-4111-8111-000000000002', 'new', 'New', 'New', 10, 'open');
insert into app.assignment_rules (tenant_id, name, team_id, programme_ids) values
  ('11111111-1111-4111-8111-000000000001', 'Home rule', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[]),
  ('11111111-1111-4111-8111-000000000002', 'Other rule', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[]);
insert into app.interactions (tenant_id, lead_id, kind, actor_id) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'note', '44444444-4444-4444-8444-000000000006'),
  ('11111111-1111-4111-8111-000000000002', '77777777-7777-4777-8777-000000000002', 'note', '44444444-4444-4444-8444-000000000006');
insert into app.tasks (tenant_id, lead_id, due_at, assignee_id) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', now() + interval '1 day', '44444444-4444-4444-8444-000000000006'),
  ('11111111-1111-4111-8111-000000000002', '77777777-7777-4777-8777-000000000002', now() + interval '1 day', '44444444-4444-4444-8444-000000000006');
insert into app.saved_views (tenant_id, owner_id, team_id, name) values
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', 'Home view'),
  ('11111111-1111-4111-8111-000000000002', '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', 'Other view');
insert into app.import_runs (tenant_id, source) values
  ('11111111-1111-4111-8111-000000000001', 'Home fair'),
  ('11111111-1111-4111-8111-000000000002', 'Other fair');
insert into app.nba_rule_sets (tenant_id, version, rules, params) values
  ('11111111-1111-4111-8111-000000000001', 1, '[{"code":"follow_up_overdue","enabled":true},{"code":"follow_up_today","enabled":true},{"code":"chase_fee","enabled":true},{"code":"remind_draft","enabled":true},{"code":"call_new","enabled":true},{"code":"quiet","enabled":true}]', '{"call_after_hours":2,"quiet_days":3,"dismiss_days":3,"remind_days":3}'),
  ('11111111-1111-4111-8111-000000000002', 1, '[{"code":"follow_up_overdue","enabled":true},{"code":"follow_up_today","enabled":true},{"code":"chase_fee","enabled":true},{"code":"remind_draft","enabled":true},{"code":"call_new","enabled":true},{"code":"quiet","enabled":true}]', '{"call_after_hours":2,"quiet_days":3,"dismiss_days":3,"remind_days":3}');
insert into app.nba_dismissals (tenant_id, lead_id, staff_id, rule_code, rule_version, reason) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', '44444444-4444-4444-8444-000000000006', 'quiet', 0, 'other'),
  ('11111111-1111-4111-8111-000000000002', '77777777-7777-4777-8777-000000000002', '44444444-4444-4444-8444-000000000006', 'quiet', 0, 'other');
insert into app.push_subscriptions (tenant_id, staff_id, endpoint, p256dh, auth) values
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000006', 'https://push.example/home', 'AAAAAAAAAAAAAAAAAAAAAAAA', 'BBBBBBBBBBBBBBBBBBBBBBBB'),
  ('11111111-1111-4111-8111-000000000002', '44444444-4444-4444-8444-000000000006', 'https://push.example/other', 'AAAAAAAAAAAAAAAAAAAAAAAA', 'BBBBBBBBBBBBBBBBBBBBBBBB');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'self', true, true),
  ('11111111-1111-4111-8111-000000000002', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000002', 'self', true, true);
insert into app.parent_starts (tenant_id, link_ref) values
  ('11111111-1111-4111-8111-000000000001', '0000000000000001'),
  ('11111111-1111-4111-8111-000000000002', '0000000000000002');
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000002', '11111111-1111-4111-8111-000000000002', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true}]}');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values
  ('11111111-1111-4111-8111-000000000002', '77777777-7777-4777-8777-000000000002', 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', 'staff');
insert into app.handover_cases (tenant_id, lead_id, parent_account_id, opened_on, window_ends_on) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', '55555555-5555-4555-8555-000000000001', date '2027-01-01', date '2027-01-31'),
  ('11111111-1111-4111-8111-000000000002', '77777777-7777-4777-8777-000000000002', '55555555-5555-4555-8555-000000000001', date '2027-01-01', date '2027-01-31');
insert into app.handover_notices (tenant_id, case_id, audience, kind, due_on) select tenant_id, id, 'parent', 'first', date '2027-01-01' from app.handover_cases;
insert into app.consent_supersessions (consent_id, tenant_id, lead_id) select id, tenant_id, lead_id from app.consents where tenant_id = '11111111-1111-4111-8111-000000000002';

-- R1-M10: messaging. Each college has its own template, a number that wrote to it, a send waiting and a raw event, and the other
-- college's rows reuse the home college's lead and template as far as the foreign keys allow.
insert into app.templates (id, tenant_id, code, name, channel, language, category, body, variable_count, consent_purpose, wa_template_name, wa_approval_status) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000061', '11111111-1111-4111-8111-000000000001', 'update', 'Update', 'whatsapp', 'en', 'utility', 'Hi {{1}}', 1, 'counselling_contact', 'update', 'approved'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000062', '11111111-1111-4111-8111-000000000002', 'update', 'Update', 'whatsapp', 'en', 'utility', 'Hi {{1}}', 1, 'counselling_contact', 'update', 'approved');
insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, first_inbound_at, last_inbound_at, hold_until) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000071', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'guard-bidx-1', '98xxxxxx01', decode('0506', 'hex'), now(), now(), now() + interval '7 days'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000072', '11111111-1111-4111-8111-000000000002', 'whatsapp', 'guard-bidx-1', '98xxxxxx01', decode('0506', 'hex'), now(), now(), now() + interval '7 days');
insert into app.message_sends (tenant_id, lead_id, channel, template_id, purpose, dest_bidx) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'whatsapp', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000061', 'counselling_contact', 'guard-dest'),
  ('11111111-1111-4111-8111-000000000002', '77777777-7777-4777-8777-000000000002', 'whatsapp', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000062', 'counselling_contact', 'guard-dest');
insert into app.inbound_events (tenant_id, provider, event_id, kind, payload_enc) values
  ('11111111-1111-4111-8111-000000000001', 'whatsapp', 'guard-event', 'message', decode('0708', 'hex')),
  ('11111111-1111-4111-8111-000000000002', 'whatsapp', 'guard-event', 'message', decode('0708', 'hex'));

-- R3-M4: a draft campaign in each college.
insert into app.campaigns (tenant_id, name, view_name, filters, template_id) values
  ('11111111-1111-4111-8111-000000000001', 'Open day', 'Everyone', '{}', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000061'),
  ('11111111-1111-4111-8111-000000000002', 'Open day', 'Everyone', '{}', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000062');

-- R1-M12: a request, a retention rule and a queued notice in each college.
insert into app.privacy_requests (tenant_id, kind, lead_id, enquiry_ref, requester_id, raised_by, verification_method, due_at) values
  ('11111111-1111-4111-8111-000000000001', 'access', '77777777-7777-4777-8777-000000000001', 'NA-27-GUARD1', '55555555-5555-4555-8555-000000000001', 'portal', 'portal_session', now() + interval '90 days'),
  ('11111111-1111-4111-8111-000000000002', 'access', '77777777-7777-4777-8777-000000000002', 'NA-27-GUARD2', '55555555-5555-4555-8555-000000000001', 'portal', 'portal_session', now() + interval '90 days');
insert into app.retention_policies (tenant_id, rule_key) values
  ('11111111-1111-4111-8111-000000000001', 'non_converted_lead'),
  ('11111111-1111-4111-8111-000000000002', 'non_converted_lead');
insert into app.privacy_notices (tenant_id, lead_id, enquiry_ref, erase_on, queued_at) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'NA-27-GUARD1', current_date + 2, now()),
  ('11111111-1111-4111-8111-000000000002', '77777777-7777-4777-8777-000000000002', 'NA-27-GUARD2', current_date + 2, now());
insert into app.processing_agreements (tenant_id, version, signed_on, college_signatory, processor_signatory, file_key) values
  ('11111111-1111-4111-8111-000000000001', 'v1', current_date, 'A', 'B', 'filed/guard1'),
  ('11111111-1111-4111-8111-000000000002', 'v1', current_date, 'A', 'B', 'filed/guard2');
insert into app.breach_register (id, tenant_id, reference, noticed_at, nature, data_classes) values
  ('c1111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000001', 'BR-27-0001', now(), 'Fixture incident', array['contact']),
  ('c1111111-1111-4111-8111-000000000002', '11111111-1111-4111-8111-000000000002', 'BR-27-0001', now(), 'Fixture incident', array['contact']);
insert into app.breach_notifications (tenant_id, breach_id, recipient, sent_at, via) values
  ('11111111-1111-4111-8111-000000000001', 'c1111111-1111-4111-8111-000000000001', 'college', now(), 'email'),
  ('11111111-1111-4111-8111-000000000002', 'c1111111-1111-4111-8111-000000000002', 'college', now(), 'email');
insert into app.breach_affected (tenant_id, breach_id, lead_id) values
  ('11111111-1111-4111-8111-000000000001', 'c1111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001'),
  ('11111111-1111-4111-8111-000000000002', 'c1111111-1111-4111-8111-000000000002', '77777777-7777-4777-8777-000000000002');

-- R2-M1: one row of each college in every R2 table. The other college's application wants the home programme, is in the
-- status the home scrutiny officer works, and belongs to the lead the home applicant is linked to.
do $r2$
declare
  v_n integer;
  v_t uuid; v_lead uuid; v_prog uuid := '33333333-3333-4333-8333-000000000001'; v_intake uuid;
  v_fs uuid; v_cell uuid; v_app uuid; v_pay uuid; v_list uuid; v_import uuid;
begin
  for v_n in 1..2 loop
    v_t := ('11111111-1111-4111-8111-00000000000' || v_n)::uuid;
    v_lead := ('77777777-7777-4777-8777-00000000000' || v_n)::uuid;
    v_intake := ('eeeeeeee-eeee-4eee-8eee-00000000000' || v_n)::uuid;
    insert into app.fee_schedules (tenant_id, name) values (v_t, 'Fees') returning id into v_fs;
    insert into app.fee_items (tenant_id, fee_schedule_id, kind, amount_paise) values (v_t, v_fs, 'application_fee', 1);
    insert into app.refund_policies (tenant_id, academic_year) values (v_t, '2027-28');
    insert into app.seat_matrix (tenant_id, programme_id, intake_id, category, sanctioned) values (v_t, v_prog, v_intake, 'gen', 1) returning id into v_cell;
    insert into app.applicants (lead_id, tenant_id) values (v_lead, v_t);
    insert into app.applicant_sensitive (lead_id, tenant_id) values (v_lead, v_t);
    insert into app.guardians (tenant_id, lead_id, relation) values (v_t, v_lead, 'father');
    insert into app.academic_records (tenant_id, lead_id, kind) values (v_t, v_lead, 'class_12');
    insert into app.applications (tenant_id, lead_id, intake_id, programme_ids, status) values (v_t, v_lead, v_intake, array[v_prog], 'under_scrutiny') returning id into v_app;
    insert into app.application_status_history (tenant_id, application_id, to_status) values (v_t, v_app, 'under_scrutiny');
    insert into app.abandoned_drafts (application_id, tenant_id, lead_id, abandoned_at) values (v_app, v_t, v_lead, now());
    insert into app.documents (tenant_id, application_id, doc_type, s3_key) values (v_t, v_app, 'class_10', 'guard');
    insert into app.deficiencies (tenant_id, application_id, doc_type, reason_code) values (v_t, v_app, 'class_10', 'missing');
    insert into app.offers (tenant_id, application_id, programme_id) values (v_t, v_app, v_prog);
    insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise) values (v_t, v_app, 'applicant', 'application_fee', 1) returning id into v_pay;
    insert into app.refunds (tenant_id, application_id, payment_id, reason, amount_paise) values (v_t, v_app, v_pay, 'guard', 1);
    insert into app.payment_checks (tenant_id, day) values (v_t, '2027-03-01');
    insert into app.payment_gaps (tenant_id, kind, payment_id) values (v_t, 'not_at_gateway', v_pay);
    insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules) values (v_t, v_prog, v_intake, 1, '{}');
    insert into app.score_imports (tenant_id, intake_id, programme_ids, label, sha256, heading, rows_total, matched) values (v_t, v_intake, array[v_prog], 'guard', repeat('0', 64), 'Score', 1, 1) returning id into v_import;
    insert into app.entrance_scores (tenant_id, application_id, programme_id, score, import_id) values (v_t, v_app, v_prog, 1, v_import);
    insert into app.merit_lists (tenant_id, programme_id, intake_id, round, category) values (v_t, v_prog, v_intake, 1, 'gen') returning id into v_list;
    insert into app.merit_list_entries (tenant_id, merit_list_id, application_id, rank_overall, rank_category, score) values (v_t, v_list, v_app, 1, 1, 1);
    insert into app.waitlist_entries (tenant_id, programme_id, intake_id, round, category, application_id, position) values (v_t, v_prog, v_intake, 1, 'gen', v_app, 1);
    insert into app.seat_allocations (tenant_id, seat_matrix_id, application_id, lead_id, intake_id, status) values (v_t, v_cell, v_app, v_lead, v_intake, 'held');
    insert into app.erp_handovers (tenant_id, batch_id) values (v_t, 'guard');
    insert into app.file_deletions (tenant_id, s3_key) values (v_t, 'quarantine/guard-' || v_n);
    insert into app.application_forms (tenant_id, programme_id, definition)
      values (v_t, ('33333333-3333-4333-8333-00000000000' || v_n)::uuid, '{"sections":[]}');
  end loop;
end
$r2$;

-- The check is not vacuous: there are tenant tables, and a new one added later fails here until the fixture covers it.
select ok((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' where n.nspname = 'app' and c.relkind = 'r') >= 12, 'at least 12 app tables carry a tenant_id');
select is(
  (select string_agg(c.relname::text, ',' order by c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' where n.nspname = 'app' and c.relkind = 'r'
   and c.relname not in ('campuses', 'sub_processors', 'departments', 'programmes', 'intakes', 'teams', 'staff_users', 'memberships', 'membership_grants', 'account_holders', 'leads', 'lead_contact', 'lead_sensitive', 'account_profile_links', 'consents', 'parent_starts', 'handover_cases', 'handover_notices', 'consent_supersessions', 'templates', 'campaigns', 'conversations', 'message_sends', 'inbound_events', 'consent_notices', 'settings', 'audit_log', 'stages', 'assignment_rules', 'interactions', 'tasks', 'saved_views', 'import_runs', 'nba_rule_sets', 'nba_dismissals', 'push_subscriptions', 'privacy_requests', 'retention_policies', 'privacy_notices', 'processing_agreements', 'breach_register', 'breach_notifications', 'breach_affected', 'fee_schedules', 'fee_items', 'refund_policies', 'seat_matrix', 'applicants', 'applicant_sensitive', 'guardians', 'academic_records', 'applications', 'application_status_history', 'documents', 'deficiencies', 'offers', 'payments', 'refunds', 'merit_rules', 'score_imports', 'entrance_scores', 'merit_lists', 'merit_list_entries', 'waitlist_entries', 'seat_allocations', 'erp_handovers', 'application_forms', 'abandoned_drafts', 'file_deletions', 'payment_checks', 'payment_gaps')),
  null, 'every tenant table is covered by the fixture above'
);

-- The audit log carries a tenant_id too. The fixture's writes to the other college's rows wrote audit rows for it,
-- so the leak check below has something to find if the policy were wrong.
select ok((select count(*) from app.audit_log where tenant_id = '11111111-1111-4111-8111-000000000002') > 10, 'the audit log holds rows of the other tenant for the checks below to miss');

-- Every role, one assertion each: nothing of the other tenant is visible anywhere.
select is(pg_temp.leaks('44444444-4444-4444-8444-000000000001'), 'none', 'DIR sees no row of another tenant');
select is(pg_temp.leaks('44444444-4444-4444-8444-000000000002'), 'none', 'ADM sees no row of another tenant');
select is(pg_temp.leaks('44444444-4444-4444-8444-000000000003'), 'none', 'DPO sees no row of another tenant');
select is(pg_temp.leaks('44444444-4444-4444-8444-000000000004'), 'none', 'LDR sees no row of another tenant');
select is(pg_temp.leaks('44444444-4444-4444-8444-000000000005'), 'none', 'TL sees no row of another tenant');
select is(pg_temp.leaks('44444444-4444-4444-8444-000000000006'), 'none', 'CNS sees no row of another tenant, even one they own');
select is(pg_temp.leaks('44444444-4444-4444-8444-000000000007'), 'none', 'TC sees no row of another tenant');
select is(pg_temp.leaks('44444444-4444-4444-8444-000000000009'), 'none', 'SCR sees no row of another tenant');
select is(pg_temp.leaks('44444444-4444-4444-8444-000000000010'), 'none', 'MOF sees no row of another tenant');
select is(pg_temp.leaks('44444444-4444-4444-8444-000000000011'), 'none', 'ACC sees no row of another tenant');
select is(pg_temp.leaks('55555555-5555-4555-8555-000000000001'), 'none', 'an applicant sees no row of another tenant, even one linked to them');

-- A token that names another tenant changes nothing: the tenant is the settings row.
select is(pg_temp.leaks('44444444-4444-4444-8444-000000000001', '{"tenant_id": "11111111-1111-4111-8111-000000000002", "app_metadata": {"tenant_id": "11111111-1111-4111-8111-000000000002"}}'), 'none', 'a tenant_id claim is ignored');

-- Staff of the other college hold a valid token and a DIR membership, and see none of this college.
select is(pg_temp.run('44444444-4444-4444-8444-000000000008', 'select id from app.leads'), '0', 'the other college''s director sees no lead');
select is(pg_temp.run('44444444-4444-4444-8444-000000000008', 'select id from app.staff_users'), '0', 'the other college''s director sees no staff member');

-- Writes cannot reach the other tenant either.
select is(pg_temp.run('44444444-4444-4444-8444-000000000001', $$insert into app.leads (tenant_id, enquiry_ref) values ('11111111-1111-4111-8111-000000000002', 'NA-27-GUARD9')$$), 'error:42501', 'DIR cannot insert a lead into another tenant');
select is(pg_temp.run('44444444-4444-4444-8444-000000000001', $$update app.leads set updated_at = now() where tenant_id = '11111111-1111-4111-8111-000000000002'$$), '0', 'DIR cannot update a lead of another tenant');

select * from finish();
rollback;
