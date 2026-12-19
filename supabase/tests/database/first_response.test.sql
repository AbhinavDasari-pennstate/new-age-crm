-- R1-M11 acceptance: the first response metric. The first response to a profile is its first outbound call or message by staff that
-- reached, or tried to reach, the person: a call, or a WhatsApp, SMS or email that was sent, delivered, read or logged by hand. A
-- message that failed, a message the person sent, and anything the system wrote (its own automatic reply) are not a response, and
-- neither is a visit or a note. app.counts_as_response is the one place that says so, on top of app.counts_as_contact of R1-M10
-- (20261219600700), and app.first_response_at is what R1-M15 reads. My Day computes the same minutes in its own query, so a case
-- here keeps the two from drifting apart.
--   A. the predicate, line by line
--   B. the first response of a profile
--   C. the same number as My Day shows
--   D. who can call
begin;
select plan(31);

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

insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000005', 'cns@fr.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns One');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000005', (select id from app.roles where code = 'CNS'), '22222222-2222-4222-8222-000000000001');
create temp table day as select date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' as t0;
-- Lead 1 is made at the start of today; lead 2 too, and nobody has answered it.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, phone_bidx, owner_id, team_id, stage, dob_declared, created_at) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-FR0001', 'Asha', '98xxxxxx01', 'ph-1', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', (select t0 from day)),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-FR0002', 'Bala', '98xxxxxx02', 'ph-2', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-02-02', (select t0 from day));

-- ---- A. the predicate -----------------------------------------------------------------------------------------------------------------

select is(app.counts_as_response('call', 'outbound', null, 'staff'), true, 'an outbound call counts');
select is(app.counts_as_response('call', 'inbound', null, 'staff'), false, 'a call the person made does not');
select is(app.counts_as_response('whatsapp', 'outbound', 'sent', 'staff'), true, 'a WhatsApp that was sent counts');
select is(app.counts_as_response('sms', 'outbound', 'delivered', 'staff'), true, 'an SMS that was delivered counts');
select is(app.counts_as_response('email', 'outbound', 'read', 'staff'), true, 'an email that was read counts');
select is(app.counts_as_response('whatsapp', 'outbound', null, 'staff'), true, 'a message staff logged by hand (no delivery state) counts');
select is(app.counts_as_response('whatsapp', 'outbound', 'failed', 'staff'), false, 'a message that failed does not');
select is(app.counts_as_response('whatsapp', 'outbound', 'queued', 'staff'), false, 'nor one still waiting');
select is(app.counts_as_response('whatsapp', 'inbound', null, 'system'), false, 'a message the person sent does not');
select is(app.counts_as_response('whatsapp', 'outbound', 'sent', 'system'), false, 'nor the system''s own automatic reply');
select is(app.counts_as_response('whatsapp', 'outbound', 'sent', 'agent'), true, 'a message an agent sent for a person counts as the person''s');
select is(app.counts_as_response('visit', 'outbound', null, 'staff'), false, 'a visit is not an outbound call or message');
select is(app.counts_as_response('note', null, null, 'staff'), false, 'nor is a note');
select is(app.counts_as_response('follow_up', null, null, 'staff'), false, 'nor a follow-up');
select is((select count(*) from (values ('call', 'outbound', null, 'staff'), ('call', 'inbound', null, 'staff'), ('whatsapp', 'outbound', 'sent', 'staff'), ('whatsapp', 'outbound', 'failed', 'staff'), ('sms', 'outbound', 'delivered', 'agent'),
           ('email', 'inbound', null, 'system'), ('visit', 'outbound', null, 'staff'), ('whatsapp', 'outbound', null, 'staff'), ('note', null, null, 'staff')) v(k, d, s, a)
           where app.counts_as_response(k, d, s, a) and not app.counts_as_contact(k, d, s, a)), 0::bigint, 'wherever it says yes, R1-M10''s contact check says yes too: a response is a contact, never the other way round');

-- ---- B. the first response of a profile -------------------------------------------------------------------------------------------------

select is(app.first_response_at('77777777-7777-4777-8777-000000000001'), null, 'a profile nobody has touched has none');
insert into app.interactions (tenant_id, lead_id, kind, direction, delivery_status, actor_id, actor_kind, occurred_at) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'whatsapp', 'inbound', null, null, 'system', (select t0 from day) + interval '1 minute'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'whatsapp', 'outbound', 'sent', null, 'system', (select t0 from day) + interval '2 minutes'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'whatsapp', 'outbound', 'failed', '44444444-4444-4444-8444-000000000005', 'staff', (select t0 from day) + interval '3 minutes'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'visit', 'outbound', null, '44444444-4444-4444-8444-000000000005', 'staff', (select t0 from day) + interval '4 minutes'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'note', null, null, '44444444-4444-4444-8444-000000000005', 'staff', (select t0 from day) + interval '5 minutes');
select is(app.first_response_at('77777777-7777-4777-8777-000000000001'), null, 'what the person sent, the system''s auto-reply, a failed send, a visit and a note do not make a response');
insert into app.interactions (tenant_id, lead_id, kind, direction, delivery_status, actor_id, actor_kind, occurred_at) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'email', 'outbound', 'delivered', '44444444-4444-4444-8444-000000000005', 'staff', (select t0 from day) + interval '20 minutes'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'call', 'outbound', null, '44444444-4444-4444-8444-000000000005', 'staff', (select t0 from day) + interval '12 minutes');
select is(app.first_response_at('77777777-7777-4777-8777-000000000001'), (select t0 from day) + interval '12 minutes', 'the first outbound call or message is the earliest of them: the call, not the later email');
select is((select extract(epoch from app.first_response_at('77777777-7777-4777-8777-000000000001') - created_at) / 60 from app.leads where id = '77777777-7777-4777-8777-000000000001'), 12::numeric, 'twelve minutes after the profile was made');
select is(app.first_response_at('77777777-7777-4777-8777-000000000002'), null, 'another profile is not touched by that');
select is(app.first_response_at(gen_random_uuid()), null, 'a profile that does not exist has none');

-- ---- C. the same number as My Day ---------------------------------------------------------------------------------------------------------

select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.my_day_summary())::jsonb ->> 'first_response_minutes'$$), '12', 'My Day shows twelve minutes for the same profile, the only one answered today');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.my_day_summary())::jsonb ->> 'new_waiting'$$), '1', 'and one profile still waiting for a first response');
insert into app.interactions (tenant_id, lead_id, kind, direction, delivery_status, actor_id, actor_kind, occurred_at) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'sms', 'outbound', 'sent', '44444444-4444-4444-8444-000000000005', 'staff', (select t0 from day) + interval '30 minutes');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.my_day_summary())::jsonb ->> 'first_response_minutes'$$), '21', 'with a second answered after 30 minutes the median of 12 and 30 is 21, as the helper gives');
select is((select round(percentile_cont(0.5) within group (order by extract(epoch from app.first_response_at(l.id) - l.created_at) / 60))::integer from app.leads l where app.first_response_at(l.id) is not null), 21, 'the median of the helper over the same profiles');

-- A profile merged into another: the call was logged on the duplicate before the merge, and it is the person's first response.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, phone_bidx, owner_id, team_id, stage, dob_declared, created_at, duplicate_of) values
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-FR0003', 'Bala', '98xxxxxx02', 'ph-2', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-02-02', (select t0 from day), '77777777-7777-4777-8777-000000000002');
insert into app.interactions (tenant_id, lead_id, kind, direction, delivery_status, actor_id, actor_kind, occurred_at) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000003', 'call', 'outbound', null, '44444444-4444-4444-8444-000000000005', 'staff', (select t0 from day) + interval '9 minutes');
select is(app.first_response_at('77777777-7777-4777-8777-000000000002'), (select t0 from day) + interval '9 minutes', 'the survivor''s first response includes the lines of a profile merged into it');

-- ---- D. who can call ----------------------------------------------------------------------------------------------------------------------

select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select app.first_response_at('77777777-7777-4777-8777-000000000001')::text$$), 'error:42501', 'a counsellor cannot call the helper: the schema app is closed to every client role');
select is((select count(*) from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname in ('first_response_at', 'counts_as_response')
           and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))), 0::bigint, 'no client role can execute either');
select is((select pg_get_userbyid(proowner)::text <> 'app_owner' from pg_proc where proname = 'counts_as_response' and pronamespace = 'app'::regnamespace), true, 'both are the migration role''s, like counts_as_contact');
select is((select provolatile::text from pg_proc where proname = 'counts_as_response' and pronamespace = 'app'::regnamespace), 'i', 'the predicate is immutable, so a query may use it in an index later');
select is((select provolatile::text from pg_proc where proname = 'first_response_at' and pronamespace = 'app'::regnamespace), 's', 'and the first response is stable');

select * from finish();
rollback;
