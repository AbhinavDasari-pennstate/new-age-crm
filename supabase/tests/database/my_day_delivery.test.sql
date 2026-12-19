-- R1-M10 follow-up 13: My Day counts a contact only when staff reached, or tried to reach, the lead.
--   A call counts, and so does an outbound message that was sent or delivered or read. An outbound message whose delivery failed does not,
--   and neither does anything the system recorded (a message the lead sent, or the system's own auto-reply, which a later enquiry from the
--   same number adopts onto the lead's timeline); a message staff logged by hand does.
--   So a lead whose only WhatsApp bounced stays "new, not yet called" (in the quiet group, waiting, no first response), and the first
--   response time is the first send that went out.
begin;
select plan(6);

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
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;

-- The refs the queue holds for one caller, in order, or 'none'.
create function pg_temp.queue(p_sub uuid, p_aal text) returns text
language sql as $fn$
  select pg_temp.val(p_sub, p_aal, $$select coalesce((select string_agg(r ->> 'enquiry_ref', ',' order by ord) from jsonb_array_elements(api.my_day() -> 'rows') with ordinality as t(r, ord)), 'none')$$)
$fn$;

insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000004', 'tla@day.invalid'), ('44444444-4444-4444-8444-000000000005', 'cns1@day.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Tl A'), ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns One');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), '22222222-2222-4222-8222-000000000001', '{}'::uuid[], '{}'::text[]
from (values ('44444444-4444-4444-8444-000000000004', 'TL'), ('44444444-4444-4444-8444-000000000005', 'CNS')) as v(sid, role);
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open'), ('11111111-1111-4111-8111-000000000001', 'lost', 'Lost', 'Lost', 30, 'closed');

create temp table t as select (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata') as day_start;

-- DL01 bounced only (9 days old), DL02 enquired today: a failed send, then a delivered one, DL03 read, DL04 sent, DL05 only wrote to us,
-- DL06 called, DL07 an inbound email staff logged by hand, DL08 enquired today after the system auto-replied to its number (the reply was
-- adopted onto its timeline, 89 minutes before the enquiry). All are the counsellor's, all one hour from contact except DL01, DL05 and DL08.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, owner_id, team_id, stage, dob_declared, created_at) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-DL0001', 'Bounced', 'Test', '98xxxxxx01', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '9 days'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-DL0002', 'Answered', 'Test', '98xxxxxx02', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', (select day_start from t)),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-DL0003', 'Read', 'Test', '98xxxxxx03', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '7 days'),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-DL0004', 'Sent', 'Test', '98xxxxxx04', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '7 days'),
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-DL0005', 'Inbound', 'Test', '98xxxxxx05', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '8 days'),
  ('77777777-7777-4777-8777-000000000006', '11111111-1111-4111-8111-000000000001', 'NA-27-DL0006', 'Called', 'Test', '98xxxxxx06', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '6 days'),
  ('77777777-7777-4777-8777-000000000007', '11111111-1111-4111-8111-000000000001', 'NA-27-DL0007', 'Logged', 'Test', '98xxxxxx07', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '6 days'),
  ('77777777-7777-4777-8777-000000000008', '11111111-1111-4111-8111-000000000001', 'NA-27-DL0008', 'Adopted', 'Test', '98xxxxxx08', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', (select day_start from t));
insert into app.interactions (tenant_id, lead_id, kind, direction, delivery_status, actor_id, actor_kind, occurred_at) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'whatsapp', 'outbound', 'failed', '44444444-4444-4444-8444-000000000005', 'staff', now() - interval '1 hour'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'whatsapp', 'outbound', 'failed', '44444444-4444-4444-8444-000000000005', 'staff', (select day_start from t) + interval '30 minutes'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'whatsapp', 'outbound', 'delivered', '44444444-4444-4444-8444-000000000005', 'staff', (select day_start from t) + interval '90 minutes'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000003', 'whatsapp', 'outbound', 'read', '44444444-4444-4444-8444-000000000005', 'staff', now() - interval '1 hour'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000004', 'sms', 'outbound', 'sent', '44444444-4444-4444-8444-000000000005', 'staff', now() - interval '1 hour'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000005', 'whatsapp', 'inbound', null, null, 'system', now() - interval '1 hour'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000006', 'call', 'outbound', null, '44444444-4444-4444-8444-000000000005', 'staff', now() - interval '1 hour'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000007', 'email', 'inbound', null, '44444444-4444-4444-8444-000000000005', 'staff', now() - interval '1 hour'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000008', 'whatsapp', 'outbound', 'sent', null, 'system', (select day_start from t) - interval '89 minutes');

select is(pg_temp.queue('44444444-4444-4444-8444-000000000005', 'aal2'), 'NA-27-DL0001,NA-27-DL0005',
  'a bounced send and a message from the lead are not contact, so those two leads are in the quiet group; delivered, read, sent, a call and a hand-logged message are contact');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select string_agg(r ->> 'enquiry_ref' || ':' || coalesce(r ->> 'last_contact_at', 'none'), ',' order by ord) from jsonb_array_elements(api.my_day() -> 'rows') with ordinality as t(r, ord)$$),
  'NA-27-DL0001:none,NA-27-DL0005:none', 'neither the bounced lead nor the one who only wrote to us has a last contact');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.my_day_summary() ->> 'new_waiting')$$), '4',
  'new leads waiting: the bounced one, the one who wrote to us, the one with an inbound email, and the one whose only line is the system''s auto-reply (no outbound contact by staff yet)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.my_day_summary() ->> 'first_response_minutes')$$), '90',
  'first response: the delivered send 90 minutes in, not the failed one at 30');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (select string_agg(s ->> 'name' || ':' || coalesce(s ->> 'first_response_minutes', '-'), ',') from jsonb_array_elements(api.team_strip()) s)$$), 'Cns One:90',
  'the team strip counts the same first send');
select is(app.counts_as_contact('whatsapp', 'outbound', 'sent', 'system'), false,
  'the system''s own outbound message is not contact by staff, so an auto-reply adopted onto a lead cannot count as its first response');

select * from finish();
rollback;
