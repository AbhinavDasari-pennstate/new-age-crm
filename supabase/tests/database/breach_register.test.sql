-- R1-M13: the Breach Register (blueprint 7.31, C-5, DPDP Rules r.7).
--   A. who may use it: the DPO with a second factor, nobody else, and every refusal is in the audit log.
--   B. opening an incident: what is refused, the reference, the alert row the on-call watcher reads, a rehearsal marked as one.
--   C. the five clocks from noticed_at: the college 2 hours (the agreement's hours when it promises fewer), CERT-In 6, the Board's 72, and the two "without
--      delay" ones shown as time elapsed; sent on time, sent late, open, overdue.
--   D. the five items, the notices to the offices, the changes to an incident.
--   E. the people affected: only live profiles, never one held for erasure, merged, deleted or frozen, and never named in an answer that says why.
--   F. the incident pack: what it holds, and that every export is a privileged_read row.
--   G. the table rules: the shapes the tables refuse whoever writes them.
begin;
select plan(106);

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
-- The DPO with a second factor.
create function pg_temp.dpo(p_stmt text) returns text language sql as $$ select pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', p_stmt) $$;
create function pg_temp.l(n int) returns text language sql as $$ select '77777777-7777-4777-8777-00000000000' || n $$;
create temp table ids (k text primary key, v text not null);
create function pg_temp.id(p_k text) returns text language sql as $$ select v from ids where k = p_k $$;

-- Staff: 01 director, 02 administrator, 03 DPO, 05 counsellor. Holders: 55..01 holds profile 1 (and so sees its banner), 55..02 holds profile 4.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@br.invalid'), ('44444444-4444-4444-8444-000000000002', 'adm@br.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'dpo@br.invalid'), ('44444444-4444-4444-8444-000000000005', 'cns@br.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'one@br.invalid'), ('55555555-5555-4555-8555-000000000002', 'two@br.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null), ('44444444-4444-4444-8444-000000000002', 'ADM', null),
  ('44444444-4444-4444-8444-000000000003', 'DPO', null), ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001')
) as v(sid, role, team);
insert into app.account_holders (id, tenant_id, kind, name) values
  ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self', 'One'),
  ('55555555-5555-4555-8555-000000000002', '11111111-1111-4111-8111-000000000001', 'self', 'Two');
-- 1 adult with a phone and an email, 2 a minor with a phone, 3 an adult with no contact, 4 held for erasure, 5 merged into 1, 6 deleted, 7 frozen, 8 an adult with both.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, email_bidx, email_masked, owner_id, team_id, stage, dob_declared) values
  (pg_temp.l(1)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0001', 'Asha', 'p-1', '98xxxxxx01', 'e-1', 'a***@g***.com', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01'),
  (pg_temp.l(2)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0002', 'Bala', 'p-2', '98xxxxxx02', null, null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', (current_date - interval '15 years')::date),
  (pg_temp.l(3)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0003', 'Chitra', null, null, null, null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-03-03'),
  (pg_temp.l(4)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0004', 'Dev', 'p-4', '98xxxxxx04', 'e-4', 'd***@g***.com', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-04-04'),
  (pg_temp.l(5)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0005', 'Asha', 'p-5', '98xxxxxx05', null, null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01'),
  (pg_temp.l(6)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0006', 'Fay', 'p-6', '98xxxxxx06', null, null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-06-06'),
  (pg_temp.l(7)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0007', 'Gita', 'p-7', '98xxxxxx07', null, null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', (current_date - interval '14 years')::date),
  (pg_temp.l(8)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-BR0008', 'Hari', 'p-8', '98xxxxxx08', 'e-8', 'h***@g***.com', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-08-08');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.l(4)::uuid;
update app.leads set duplicate_of = pg_temp.l(1)::uuid where id = pg_temp.l(5)::uuid;
update app.leads set deleted_at = now() where id = pg_temp.l(6)::uuid;
update app.leads set erasure_state = 'restricted', frozen_at = now() where id = pg_temp.l(7)::uuid;
insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc) values
  (pg_temp.l(1)::uuid, '11111111-1111-4111-8111-000000000001', decode('aa01', 'hex'), decode('ee01', 'hex')),
  (pg_temp.l(2)::uuid, '11111111-1111-4111-8111-000000000001', decode('aa02', 'hex'), null),
  (pg_temp.l(8)::uuid, '11111111-1111-4111-8111-000000000001', decode('aa08', 'hex'), decode('ee08', 'hex'));
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true}]}'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000002', '11111111-1111-4111-8111-000000000001', 1, 'hi',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true}]}');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values
  ('11111111-1111-4111-8111-000000000001', pg_temp.l(1)::uuid, 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff'),
  ('11111111-1111-4111-8111-000000000001', pg_temp.l(2)::uuid, 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', 'staff');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', pg_temp.l(1)::uuid, 'self', true, true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000002', pg_temp.l(4)::uuid, 'self', true, true, true);
select app.seed_breach_templates('11111111-1111-4111-8111-000000000001');

-- ---- A. who ----------------------------------------------------------------------------------------------------------------------
select is(pg_temp.dpo($$select (api.list_breaches())->>'granted'$$), 'true', 'the DPO with a second factor opens the register');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal1', $$select (api.list_breaches())->>'code'$$), 'mfa_required', 'the DPO needs a second factor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.list_breaches())->>'code'$$), 'not_permitted', 'the Director does not');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.list_breaches())->>'code'$$), 'not_permitted', 'nor the administrator');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.open_breach(now(), 'x', array['contact'], 1, 0))->>'code'$$), 'not_permitted', 'a counsellor cannot open an incident');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.list_breaches())->>'code'$$), 'not_permitted', 'an account holder cannot read it');
select is(pg_temp.val(null, null, $$select (api.list_breaches())->>'code'$$), 'error:42501', 'a call with no sign-in is refused before it starts');
select is((select count(*) from app.audit_log where action = 'access_denied' and table_name = 'breach_register'), 5::bigint, 'the five refusals are in the audit log');
select is((select count(*) from app.breach_register), 0::bigint, 'and nothing was opened');

-- ---- B. opening --------------------------------------------------------------------------------------------------------------------
select is(pg_temp.dpo($$select (api.open_breach(now() + interval '1 hour', 'x', array['contact'], 1, 0))->>'code'$$), 'bad_time', 'an incident noticed in the future is a typing mistake');
select is(pg_temp.dpo($$select (api.open_breach(now() - interval '366 days', 'x', array['contact'], 1, 0))->>'code'$$), 'bad_time', 'so is one noticed more than a year ago');
select is(pg_temp.dpo($$select (api.open_breach(now(), '   ', array['contact'], 1, 0))->>'code'$$), 'bad_nature', 'it needs a description');
select is(pg_temp.dpo($$select (api.open_breach(now(), 'x', array['contact', 'telepathy'], 1, 0))->>'code'$$), 'bad_classes', 'the data classes are the closed list');
select is(pg_temp.dpo($$select (api.open_breach(now(), 'x', '{}', 1, 0))->>'code'$$), 'bad_classes', 'and at least one');
select is(pg_temp.dpo($$select (api.open_breach(now(), 'x', array['contact'], 1, 2))->>'code'$$), 'bad_counts', 'more minors than people affected is refused');
select is(pg_temp.dpo($$select (api.open_breach(now(), 'x', array['contact'], -1, 0))->>'code'$$), 'bad_counts', 'and a negative count');
select is((select count(*) from app.breach_register), 0::bigint, 'none of the refused ones was stored');
-- B1 is the clock test: noticed ten days ago, so notices can be dated across its three days.
insert into ids select 'b1', pg_temp.dpo($$select (api.open_breach(now() - interval '10 days', 'Staff laptop with an export of enquiries lost', array['contact', 'names_and_ids'], 120, 14, 'Access revoked, laptop wiped remotely'))->>'id'$$);
select is((select reference from app.breach_register where id = pg_temp.id('b1')::uuid) ~ '^BR-[0-9]{2}-0001$', true, 'the reference is BR, the year in India, a running number');
select is((select is_drill from app.breach_register where id = pg_temp.id('b1')::uuid), false, 'it is not a rehearsal unless said');
select is((select count(*) from app.audit_log where action = 'alert' and detail ->> 'kind' = 'breach_opened' and row_id = pg_temp.id('b1')), 1::bigint, 'opening it writes the alert row the on-call watcher reads');
select is((select (detail ->> 'drill')::boolean from app.audit_log where action = 'alert' and row_id = pg_temp.id('b1')), false, 'and says it is no drill');
insert into ids select 'b2', pg_temp.dpo($$select (api.open_breach(now(), 'Tabletop drill', array['contact'], 0, 0, null, true))->>'id'$$);
select is((select is_drill from app.breach_register where id = pg_temp.id('b2')::uuid), true, 'a rehearsal is marked as one');
select is((select (detail ->> 'drill')::boolean from app.audit_log where action = 'alert' and row_id = pg_temp.id('b2')), true, 'and so is its alert, so the alert path is exercised without a panic');
select is(pg_temp.dpo($$select (select b ->> 'reference' from jsonb_array_elements((api.list_breaches())->'breaches') b where b ->> 'is_drill' = 'true')$$), (select reference from app.breach_register where id = pg_temp.id('b2')::uuid), 'the list shows it');
-- A second incident with the same noticed_at year gets the next number.
insert into ids select 'b3', pg_temp.dpo(format($$select (api.open_breach(%L::timestamptz, 'Second', array['contact'], 0, 0))->>'id'$$, (select noticed_at from app.breach_register where id = pg_temp.id('b2')::uuid)));
select is((select substr(reference, 7)::int from app.breach_register where id = pg_temp.id('b3')::uuid) - (select substr(reference, 7)::int from app.breach_register where id = pg_temp.id('b2')::uuid), 1, 'the next incident of the year is the next number');

-- ---- C. the clocks -----------------------------------------------------------------------------------------------------------------
create function pg_temp.clock(p_breach text, p_to text, p_hours numeric, p_field text) returns text language sql as $$
  select pg_temp.dpo(format($f$select (select c ->> %L from jsonb_array_elements((api.get_breach(%L, %L::timestamptz))->'breach'->'clocks') c where c ->> 'to' = %L)$f$,
    p_field, pg_temp.id(p_breach), (select noticed_at + make_interval(secs => p_hours * 3600) from app.breach_register where id = pg_temp.id(p_breach)::uuid), p_to))
$$;
select is(pg_temp.dpo(format($$select jsonb_array_length((api.get_breach(%L))->'breach'->'clocks')::text$$, pg_temp.id('b1'))), '5', 'an incident has five clocks');
select is(pg_temp.dpo(format($$select string_agg(c ->> 'to', ',') from jsonb_array_elements((api.get_breach(%L))->'breach'->'clocks') c$$, pg_temp.id('b1'))), 'college,cert_in,board_initial,board_report,principals', 'in the order the page shows them');
select is((select (app.breach_clocks(pg_temp.id('b1')::uuid, now()) -> 0 ->> 'due_at')::timestamptz - noticed_at from app.breach_register where id = pg_temp.id('b1')::uuid), interval '2 hours', 'the college is told within 2 hours of noticing (the contract)');
select is((select (app.breach_clocks(pg_temp.id('b1')::uuid, now()) -> 1 ->> 'due_at')::timestamptz - noticed_at from app.breach_register where id = pg_temp.id('b1')::uuid), interval '6 hours', 'CERT-In within 6');
select is((select (app.breach_clocks(pg_temp.id('b1')::uuid, now()) -> 3 ->> 'due_at')::timestamptz - noticed_at from app.breach_register where id = pg_temp.id('b1')::uuid), interval '72 hours', 'the Board''s detailed report within 72');
select is((select (app.breach_clocks(pg_temp.id('b1')::uuid, now()) -> 2 -> 'due_at') from app.breach_register where id = pg_temp.id('b1')::uuid), 'null'::jsonb, 'the Board''s first intimation has no number: without delay');
select is((select (app.breach_clocks(pg_temp.id('b1')::uuid, now()) -> 4 -> 'due_at') from app.breach_register where id = pg_temp.id('b1')::uuid), 'null'::jsonb, 'nor have the people affected');
select is((select app.breach_clocks(pg_temp.id('b1')::uuid, now()) -> 2 ->> 'rule' || ',' || (app.breach_clocks(pg_temp.id('b1')::uuid, now()) -> 4 ->> 'rule')), 'without_delay,without_delay', 'both say so');
select is(pg_temp.clock('b1', 'college', 1, 'state'), 'open', 'after an hour the college clock is open');
select is(pg_temp.clock('b1', 'college', 2.01, 'state'), 'overdue', 'after two hours and a minute it is overdue');
select is(pg_temp.clock('b1', 'cert_in', 2.01, 'state'), 'open', 'while CERT-In still has time');
select is(pg_temp.clock('b1', 'cert_in', 6.01, 'state'), 'overdue', 'and then it does not');
select is(pg_temp.clock('b1', 'board_report', 71, 'state'), 'open', 'the Board''s report is open at 71 hours');
select is(pg_temp.clock('b1', 'board_report', 72.5, 'state'), 'overdue', 'overdue after 72');
select is(pg_temp.clock('b1', 'board_initial', 80, 'state'), 'open_no_deadline', 'the first intimation never turns overdue: no number was invented');
select is(pg_temp.clock('b1', 'board_initial', 80, 'elapsed_minutes'), '4800', 'it shows the minutes since noticed instead');
select is(pg_temp.clock('b1', 'principals', 1, 'state'), 'open_no_deadline', 'and so do the people affected');
-- With the signed agreement promising one hour, the college clock is one hour.
insert into app.processing_agreements (tenant_id, version, signed_on, college_signatory, processor_signatory, breach_notice_hours, file_key)
values ('11111111-1111-4111-8111-000000000001', 'v1', current_date, 'A', 'B', 1, 'filed/x');
select is((select (app.breach_clocks(pg_temp.id('b1')::uuid, now()) -> 0 ->> 'due_at')::timestamptz - noticed_at from app.breach_register where id = pg_temp.id('b1')::uuid), interval '1 hour', 'a stricter agreement shortens the college clock');
select is(pg_temp.clock('b1', 'college', 1.5, 'state'), 'overdue', 'so 90 minutes is late');
delete from app.processing_agreements;
-- Notices: the college on time, CERT-In late, the Board's report in time.
select is(pg_temp.dpo(format($$select (api.record_breach_notification(%L, 'college', %L::timestamptz, 'phone', 'Spoke to the registrar'))->>'recorded'$$, pg_temp.id('b1'), (select noticed_at + interval '90 minutes' from app.breach_register where id = pg_temp.id('b1')::uuid))), 'true', 'the DPO records that the college was told after 90 minutes');
select is(pg_temp.clock('b1', 'college', 100, 'state'), 'sent_on_time', 'on time, however late we look');
select is(pg_temp.clock('b1', 'college', 100, 'minutes_to_send'), '90', 'in 90 minutes');
select is(pg_temp.dpo(format($$select (api.record_breach_notification(%L, 'cert_in', %L::timestamptz, 'filing', 'Portal reference 123'))->>'recorded'$$, pg_temp.id('b1'), (select noticed_at + interval '7 hours' from app.breach_register where id = pg_temp.id('b1')::uuid))), 'true', 'CERT-In is told after 7 hours');
select is(pg_temp.clock('b1', 'cert_in', 100, 'state'), 'sent_late', 'which is late');
select is(pg_temp.dpo(format($$select (api.record_breach_notification(%L, 'board_initial', %L::timestamptz, 'filing'))->>'recorded'$$, pg_temp.id('b1'), (select noticed_at + interval '20 hours' from app.breach_register where id = pg_temp.id('b1')::uuid))), 'true', 'the Board is told after 20 hours');
select is(pg_temp.clock('b1', 'board_initial', 100, 'state'), 'sent', 'sent, with no deadline to be on time against');
select is(pg_temp.clock('b1', 'board_report', 100, 'state'), 'overdue', 'the 72 hour report has not been sent and is overdue');

-- ---- D. the notices to the offices, the items, the changes -----------------------------------------------------------------------
select is(pg_temp.dpo(format($$select (api.record_breach_notification(%L, 'nobody', now(), 'email'))->>'code'$$, pg_temp.id('b1'))), 'bad_recipient', 'a notice goes to one of the five');
select is(pg_temp.dpo(format($$select (api.record_breach_notification(%L, 'college', now(), 'carrier pigeon'))->>'code'$$, pg_temp.id('b1'))), 'bad_via', 'by one of three ways');
select is(pg_temp.dpo(format($$select (api.record_breach_notification(%L, 'college', %L::timestamptz, 'email'))->>'code'$$, pg_temp.id('b1'), (select noticed_at - interval '1 hour' from app.breach_register where id = pg_temp.id('b1')::uuid))), 'bad_time', 'it cannot be dated before the incident was noticed');
select is(pg_temp.dpo(format($$select (api.record_breach_notification(%L, 'college', now() + interval '1 day', 'email'))->>'code'$$, pg_temp.id('b1'))), 'bad_time', 'or tomorrow');
select is(pg_temp.dpo(format($$select (api.record_breach_notification(%L, 'college', now(), 'email', %L))->>'code'$$, pg_temp.id('b1'), repeat('x', 501))), 'bad_note', 'a note is short');
select is(pg_temp.dpo(format($$select jsonb_array_length((api.get_breach(%L))->'notifications')::text$$, pg_temp.id('b1'))), '3', 'three notices are on the log');
select is(pg_temp.dpo(format($$select (api.update_breach(%L, '{"affected_count": 150, "minors_affected": 20, "status": "contained"}'::jsonb))->>'updated'$$, pg_temp.id('b1'))), 'true', 'the DPO updates the counts and the status');
select is((select affected_count || '/' || minors_affected || '/' || status from app.breach_register where id = pg_temp.id('b1')::uuid), '150/20/contained', 'as asked');
select is(pg_temp.dpo(format($$select (api.update_breach(%L, '{"minors_affected": 500}'::jsonb))->>'code'$$, pg_temp.id('b1'))), 'bad_counts', 'more minors than people is refused');
select is(pg_temp.dpo(format($$select (api.update_breach(%L, '{"status": "forgotten"}'::jsonb))->>'code'$$, pg_temp.id('b1'))), 'bad_status', 'an unknown status is refused');
select is(pg_temp.dpo(format($$select (api.update_breach(%L, '{"affected_count": "many"}'::jsonb))->>'code'$$, pg_temp.id('b1'))), 'bad_request', 'a count that is not a number is refused');
select is(pg_temp.dpo(format($$select (api.update_breach(%L, '{"status": "closed"}'::jsonb))->>'updated'$$, pg_temp.id('b3'))), 'true', 'an incident is closed');
select isnt((select closed_at from app.breach_register where id = pg_temp.id('b3')::uuid), null::timestamptz, 'with the time it was');
select is(pg_temp.dpo(format($$select (api.add_breach_affected(%L, array['NA-27-BR0001']))->>'code'$$, pg_temp.id('b3'))), 'closed', 'and people cannot be added to it');
select is(pg_temp.dpo(format($$select (api.set_breach_notice(%L, '{"en": {"what_happened": "x"}}'::jsonb))->>'code'$$, pg_temp.id('b1'))), 'bad_items', 'the five items are all five');
select is(pg_temp.dpo(format($$select (api.set_breach_notice(%L, %L::jsonb))->>'code'$$, pg_temp.id('b1'),
  jsonb_build_object('en', jsonb_build_object('what_happened', repeat('x', 201), 'consequences', 'c', 'what_we_did', 'd', 'what_to_do', 'e', 'contact', 'f')))), 'bad_items', 'each is at most 200 characters');
select is(pg_temp.dpo(format($$select (api.set_breach_notice(%L, %L::jsonb))->>'code'$$, pg_temp.id('b1'),
  jsonb_build_object('hi', jsonb_build_object('what_happened', 'a', 'consequences', 'c', 'what_we_did', 'd', 'what_to_do', 'e', 'contact', 'f')))), 'bad_items', 'English is required');
select is(pg_temp.dpo(format($$select (api.set_breach_notice(%L, %L::jsonb))->>'code'$$, pg_temp.id('b1'),
  jsonb_build_object('en', jsonb_build_object('what_happened', 'a', 'consequences', 'c', 'what_we_did', 'd', 'what_to_do', 'e', 'contact', 'f'), 'fr', '{}'::jsonb))), 'bad_items', 'and only English and Hindi');
select is(pg_temp.dpo(format($$select (api.set_breach_notice(%L, %L::jsonb))->>'saved'$$, pg_temp.id('b1'),
  jsonb_build_object(
    'en', jsonb_build_object('what_happened', 'A laptop holding enquiry names and contacts was lost.', 'consequences', 'You may get calls or messages from people who should not have your details.',
      'what_we_did', 'We locked the account and wiped the laptop.', 'what_to_do', 'Do not share codes you did not ask for.', 'contact', 'The DPO, dpo@college.example'),
    'hi', jsonb_build_object('what_happened', 'a', 'consequences', 'b', 'what_we_did', 'c', 'what_to_do', 'd', 'contact', 'e')))), 'true', 'the five items are saved, in English and in Hindi');

-- ---- E. the people affected ----------------------------------------------------------------------------------------------------------
select is(pg_temp.dpo(format($$select (api.add_breach_affected(%L, '{}', false))->>'code'$$, pg_temp.id('b1'))), 'nothing_selected', 'nothing selected is refused');
select is(pg_temp.dpo(format($$select (api.add_breach_affected(%L, array['NA-27-BR0001', 'na-27-br0002 ', 'NA-27-BR0003', 'NA-27-BR0004', 'NA-27-BR0005', 'NA-27-BR0006', 'NA-27-BR0007', 'NA-27-NOPE']))->>'new'$$, pg_temp.id('b1'))), '3', 'of eight references three are live profiles');
select is(pg_temp.dpo(format($$select (api.add_breach_affected(%L, array['NA-27-BR0001', 'NA-27-NOPE']))->>'already'$$, pg_temp.id('b1'))), '1', 'the same one again is counted as already there');
select is(pg_temp.dpo(format($$select (api.add_breach_affected(%L, array['NA-27-BR0004', 'NA-27-BR0007', 'NA-27-NOPE']))->>'not_found'$$, pg_temp.id('b1'))), '3', 'one held for erasure, one frozen and one that does not exist read the same: not found');
select is((select count(*) from app.breach_affected where breach_id = pg_temp.id('b1')::uuid), 3::bigint, 'only the three live profiles are on the list');
select is(pg_temp.dpo(format($$select (api.add_breach_affected(%L, '{}', true))->>'new'$$, pg_temp.id('b1'))), '1', '"every live profile" adds the one that was not there (profile 8): never a held, merged, deleted or frozen one');
select is(pg_temp.dpo(format($$select (api.add_breach_affected(%L, '{}', true))->>'code'$$, pg_temp.id('b2'))), 'drill_list_only', 'a drill takes a list of test enquiries, never every live profile: its notice goes for real (R1-M13 review)');
select is((select count(*) from app.breach_affected where breach_id = pg_temp.id('b2')::uuid), 0::bigint, 'and the refusal added nobody to the drill');
select is(pg_temp.dpo(format($$select (api.get_breach(%L))->'affected'->>'selected'$$, pg_temp.id('b1'))), '4', 'four are selected');
select is(pg_temp.dpo(format($$select (api.get_breach(%L))->'affected'->>'minors'$$, pg_temp.id('b1'))), '1', 'one of them is a minor');
-- Profile 8 is held for erasure after it was selected: it drops out of every figure and every list.
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.l(8)::uuid;
select is(pg_temp.dpo(format($$select (api.get_breach(%L))->'affected'->>'selected'$$, pg_temp.id('b1'))), '3', 'a profile held for erasure since it was selected is no longer counted');
select is(pg_temp.dpo(format($$select jsonb_array_length((api.breach_recipients(%L))->'recipients')::text$$, pg_temp.id('b1'))), '3', 'nor offered as a recipient');
select is(pg_temp.dpo(format($$select (select string_agg(r ->> 'language', ',' order by r ->> 'lead_id') from jsonb_array_elements((api.breach_recipients(%L))->'recipients') r)$$, pg_temp.id('b1'))), 'en,hi,en', 'each with the language of the notice they last agreed to, English when there is none');
select is(pg_temp.dpo(format($$select jsonb_array_length((api.breach_recipients(%L, 2))->'recipients')::text$$, pg_temp.id('b1'))), '2', 'a batch is as large as asked');
select is(pg_temp.dpo(format($$select (api.breach_recipients(%L))::text ~ 'NA-27-BR|Asha|Bala|98xxxxxx'$$, pg_temp.id('b1'))), 'false', 'and names nothing about them: an id and a language');

-- ---- F. the pack --------------------------------------------------------------------------------------------------------------------
create temp table mark as select count(*) as n from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'breach_pack';
select is(pg_temp.dpo(format($$select (api.breach_pack(%L))->>'granted'$$, pg_temp.id('b1'))), 'true', 'the DPO exports the incident pack');
select is((select count(*) from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'breach_pack') - (select n from mark), 1::bigint, 'and the export is a privileged_read row');
select is(pg_temp.dpo(format($$select (api.breach_pack(%L))->'breach'->>'affected_count'$$, pg_temp.id('b1'))), '150', 'the pack carries the count');
select is(pg_temp.dpo(format($$select (api.breach_pack(%L))->'breach'->>'data_classes'$$, pg_temp.id('b1'))), '["contact", "names_and_ids"]', 'the data categories');
select is(pg_temp.dpo(format($$select jsonb_array_length((api.breach_pack(%L))->'breach'->'clocks')::text$$, pg_temp.id('b1'))), '5', 'the timeline of the five clocks');
select is(pg_temp.dpo(format($$select jsonb_array_length((api.breach_pack(%L))->'notifications')::text$$, pg_temp.id('b1'))), '3', 'and the notice log');
create temp table mark2 as select count(*) as n from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'breach_pack';
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', format($$select (api.breach_pack(%L))->>'code'$$, pg_temp.id('b1'))), 'not_permitted', 'nobody else can export it');
select is((select count(*) from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'breach_pack') - (select n from mark2), 0::bigint, 'and a refusal writes no export row');
select is(pg_temp.dpo(format($$select (api.breach_pack(%L))::text ~ 'NA-27-BR|Asha|Bala|98xxxxxx'$$, pg_temp.id('b1'))), 'false', 'the pack names no person');
select is(pg_temp.dpo($$select (api.breach_pack('99999999-9999-4999-8999-999999999999'))->>'code'$$), 'not_found', 'an incident that does not exist is not found');

-- ---- G. the table rules ---------------------------------------------------------------------------------------------------------------
select throws_ok(format($$ update app.breach_register set minors_affected = 999 where id = %L $$, pg_temp.id('b1')), '23514', null, 'the table refuses more minors than people');
select throws_ok(format($$ update app.breach_register set data_classes = array['telepathy'] where id = %L $$, pg_temp.id('b1')), '23514', null, 'and an unknown data class');
select throws_ok(format($$ update app.breach_register set notice_items = '{"en": {}}'::jsonb where id = %L $$, pg_temp.id('b1')), '23514', null, 'and notice items that are not the five');
select throws_ok(format($$ update app.breach_register set status = 'closed' where id = %L $$, pg_temp.id('b1')), '23514', null, 'and a closed incident with no closing time');
select throws_ok(format($$ insert into app.breach_notifications (tenant_id, breach_id, recipient, sent_at, via) values ('11111111-1111-4111-8111-000000000001', %L, 'parents', now(), 'email') $$, pg_temp.id('b1')), '23514', null, 'and a notice to someone who is not one of the five');
select throws_ok(format($$ update app.breach_affected set notified_at = now() where breach_id = %L $$, pg_temp.id('b1')), '23514', null, 'a person cannot be marked told without saying where and what');
select throws_ok(format($$ insert into app.message_sends (tenant_id, lead_id, channel, template_id, purpose, dest_bidx) select '11111111-1111-4111-8111-000000000001', %L, 'email', id, 'breach_notice', 'x' from app.templates where system_use = 'breach_notice' and channel = 'email' and language = 'en' $$, pg_temp.l(1)), '23514', null, 'a breach notice with no incident is refused');
select throws_ok(format($$ insert into app.message_sends (tenant_id, lead_id, channel, template_id, purpose, dest_bidx, breach_id) select '11111111-1111-4111-8111-000000000001', %L, 'email', id, 'counselling_contact', 'x', %L from app.templates where system_use = 'breach_notice' and channel = 'email' and language = 'en' $$, pg_temp.l(1), pg_temp.id('b1')), '23514', null, 'and another purpose that names an incident');
select throws_ok($$ insert into app.processing_agreements (tenant_id, version, signed_on, college_signatory, processor_signatory, breach_notice_hours, file_key) values ('11111111-1111-4111-8111-000000000001', 'v9', current_date, 'A', 'B', 3, 'f') $$, '23514', null, 'the agreement cannot promise a slower notice than 2 hours');
select throws_ok($$ update app.templates set variable_count = 2, body = 'a {#var#} b {#var#}' where system_use = 'breach_notice' and channel = 'sms' and language = 'en' $$, '23514', null, 'a breach notice template carries exactly the five items');

select * from finish();
rollback;
