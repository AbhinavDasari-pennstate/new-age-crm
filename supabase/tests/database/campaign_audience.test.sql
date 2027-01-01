-- R3-M4, the roadmap's acceptance file: who a marketing campaign can reach. Each case is one profile, named; the count
-- the manager sees (api.campaign) is beside it; and the same cases happen again after the campaign has been queued, where
-- each is cancelled before it leaves and never claimed.
begin;
select plan(70);

create function pg_temp.val(p_sub uuid, p_stmt text, p_aal text default 'aal2') returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal)::text, true);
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
create function pg_temp.uid(p_kind text, p_n int) returns uuid language sql immutable as $fn$
  select (p_kind || '0000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid
$fn$;
create function pg_temp.lid(p_n int) returns uuid language sql immutable as $fn$ select pg_temp.uid('7', p_n) $fn$;

insert into app.tenants (id, name) values (pg_temp.uid('1', 1), 'College One');
insert into app.settings (singleton, tenant_id) values (true, pg_temp.uid('1', 1));
insert into app.programmes (id, tenant_id, name, level) values
  (pg_temp.uid('3', 1), pg_temp.uid('1', 1), 'BSc', 'UG'), (pg_temp.uid('3', 2), pg_temp.uid('1', 1), 'BCom', 'UG');
-- Staff: 1 director, 3 DPO, 5 marketing manager.
insert into auth.users (id, email) select pg_temp.uid('4', n), 's' || n || '@camp.invalid' from unnest(array[1, 3, 5]) n;
insert into app.staff_users (id, tenant_id, name) select pg_temp.uid('4', n), pg_temp.uid('1', 1), 'Staff ' || n from unnest(array[1, 3, 5]) n;
insert into app.memberships (tenant_id, staff_user_id, role_id)
select pg_temp.uid('1', 1), pg_temp.uid('4', v.n), (select id from app.roles where code = v.role)
from (values (1, 'DIR'), (3, 'DPO'), (5, 'MKM')) v(n, role);
insert into auth.users (id, email) values (pg_temp.uid('5', 1), 'parent@camp.invalid');
insert into app.account_holders (id, tenant_id, kind) values (pg_temp.uid('5', 1), pg_temp.uid('1', 1), 'parent');
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  (pg_temp.uid('1', 1), 'new', 'New', 'New', 10, 'open'), (pg_temp.uid('1', 1), 'contacted', 'Contacted', 'Contacted', 20, 'open');
insert into app.consent_notices (id, tenant_id, version, language, body) values (pg_temp.uid('a', 1), pg_temp.uid('1', 1), 1, 'en',
  '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"application_processing","label":"l","detail":"d","required":false},{"purpose":"marketing_whatsapp","label":"l","detail":"d","required":false},{"purpose":"marketing_sms","label":"l","detail":"d","required":false},{"purpose":"marketing_email","label":"l","detail":"d","required":false}]}');
insert into app.templates (id, tenant_id, code, name, channel, language, category, body, variable_count, consent_purpose, wa_template_name, wa_approval_status) values
  (pg_temp.uid('b', 1), pg_temp.uid('1', 1), 'open_day', 'Open day', 'whatsapp', 'en', 'marketing', 'Visit us. {{ref}} {{withdraw}}', 0, 'marketing_whatsapp', 'open_day', 'approved');

-- A minor's date of birth on any day the test runs: twelve years ago today, in India.
create function pg_temp.twelve() returns date language sql stable as $fn$ select ((now() at time zone 'Asia/Kolkata')::date - interval '12 years')::date $fn$;
-- A profile: adult, number 'p-n' (or the one given), city Pune, programme 1.
create function pg_temp.lead(p_n int, p_phone text default null, p_city text default 'Pune', p_prog int default 1, p_stage text default 'new', p_dob date default '2000-01-01') returns void language sql as $fn$
  insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, city, interested_programme_ids, stage, dob_declared)
  values (pg_temp.lid(p_n), pg_temp.uid('1', 1), 'NA-27-CA' || lpad(p_n::text, 4, '0'), 'Zzyname' || p_n, coalesce(p_phone, 'p-' || p_n), '98xxxxxx' || lpad((p_n % 100)::text, 2, '0'),
          p_city, array[pg_temp.uid('3', p_prog)], p_stage, p_dob)
$fn$;
create function pg_temp.given(p_n int, p_purpose text default 'marketing_whatsapp') returns void language sql as $fn$
  insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
  values (pg_temp.uid('1', 1), pg_temp.lid(p_n), p_purpose, now(), pg_temp.uid('a', 1), 'staff')
$fn$;
create function pg_temp.withdrawn(p_n int, p_how text default 'portal') returns void language sql as $fn$
  insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel)
  values (pg_temp.uid('1', 1), pg_temp.lid(p_n), 'marketing_whatsapp', now(), pg_temp.uid('a', 1), p_how)
$fn$;
-- A STOP from the number, as the worker applies it.
create function pg_temp.stop_from(p_bidx text, p_n int) returns void language plpgsql as $fn$
begin
  insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc)
  values (pg_temp.uid('e', p_n), pg_temp.uid('1', 1), 'whatsapp', 'stop-' || p_n, 'message', p_bidx, decode('00', 'hex'));
  perform app.apply_inbound_message_impl(pg_temp.uid('e', p_n), pg_temp.uid('c', p_n), 'whatsapp', 'pm-' || p_n, p_bidx, '98xxxxxx99', decode('00', 'hex'), decode('00', 'hex'), now(), now(), true);
end
$fn$;
create function pg_temp.erase(p_n int) returns text language sql as $fn$
  insert into app.privacy_requests (id, tenant_id, kind, lead_id, enquiry_ref, raised_by, verification_method, due_at, created_by)
  values (pg_temp.uid('8', p_n), pg_temp.uid('1', 1), 'erasure', pg_temp.lid(p_n), 'NA-27-CA' || lpad(p_n::text, 4, '0'), 'dpo', 'enquiry_ref_otp', now() + interval '90 days', pg_temp.uid('4', 3));
  select pg_temp.val(pg_temp.uid('4', 3), format('select (api.submit_erasure(%L))::text', pg_temp.uid('8', p_n)));
  select pg_temp.val(pg_temp.uid('4', 1), format('select (api.decide_erasure(%L, true))::text', pg_temp.uid('8', p_n)));
$fn$;
create function pg_temp.handover(p_n int) returns void language sql as $fn$
  insert into app.handover_cases (tenant_id, lead_id, parent_account_id, opened_on, window_ends_on)
  values (pg_temp.uid('1', 1), pg_temp.lid(p_n), pg_temp.uid('5', 1), (now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date + 30)
$fn$;

-- ---- the cases --------------------------------------------------------------------------------------------------------
select pg_temp.lead(1);                                     -- may be sent
select pg_temp.lead(2, p_city => 'Nagpur');                 -- may be sent
select pg_temp.lead(3, p_dob => pg_temp.twelve());              -- a minor by declared date
select pg_temp.lead(4);                                     -- a minor by verified date, although the declared one says adult
update app.leads set dob_verified = pg_temp.twelve() where id = pg_temp.lid(4);
select pg_temp.lead(5, p_dob => null);                      -- no date of birth
select pg_temp.lead(6);                                     -- no marketing consent at all
select pg_temp.lead(7);                                     -- a consent for another channel only
select pg_temp.lead(8);                                     -- the consent was given for another number
select pg_temp.lead(n) from generate_series(9, 20) n;
select pg_temp.lead(21, 'p-two', p_prog => 2);              -- two profiles on one number
select pg_temp.lead(22, 'p-two', p_prog => 2);
select pg_temp.lead(23, 'p-sib');                           -- one of them withdrew by its link
select pg_temp.lead(24, 'p-sib');
select pg_temp.lead(25, 'p-back');                          -- withdrew, and later the other gave a consent again
select pg_temp.lead(26, 'p-back', p_stage => 'contacted');

select pg_temp.given(n, 'counselling_contact') from generate_series(1, 26) n;
select pg_temp.given(n) from unnest(array[1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]) n;
select pg_temp.given(7, 'marketing_sms');
update app.leads set phone_bidx = 'p-8-new' where id = pg_temp.lid(8);
select pg_temp.withdrawn(9);
select pg_temp.withdrawn(10, 'link');
select pg_temp.stop_from('p-11', 11);
select pg_temp.withdrawn(13);
update app.leads set duplicate_of = pg_temp.lid(12), merged_at = now() where id = pg_temp.lid(13);
update app.leads set marketing_blocked = true where id = pg_temp.lid(14);
select pg_temp.erase(15);
update app.leads set frozen_at = now() where id = pg_temp.lid(16);
update app.leads set deleted_at = now() where id = pg_temp.lid(17);
update app.leads set duplicate_of = pg_temp.lid(1), merged_at = now() where id = pg_temp.lid(18);
select pg_temp.handover(19);
update app.leads set phone_bidx = null where id = pg_temp.lid(20);
select pg_temp.withdrawn(24, 'link');
select pg_temp.withdrawn(25);
select pg_temp.given(26);

-- What the audience says of one profile, for the marketing manager: 'not_in_view' when the row policies hide it.
create function pg_temp.why(p_n int) returns text language plpgsql as $fn$
declare v text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', pg_temp.uid('4', 5), 'aal', 'aal2')::text, true);
  select coalesce(a.code, 'allowed') into v from app.campaign_audience('{}'::jsonb, pg_temp.uid('b', 1), now()) a where a.lead_id = pg_temp.lid(p_n);
  perform set_config('request.jwt.claims', '', true);
  return coalesce(v, 'not_in_view');
end
$fn$;

select is(pg_temp.why(1), 'allowed', 'a profile with the consent may be sent');
select is(pg_temp.why(2), 'allowed', 'and another');
select is(pg_temp.why(3), 'minor_marketing', 'a minor by declared date is left out');
select is(pg_temp.why(4), 'minor_marketing', 'a minor by verified date is left out, whatever the declared date says');
select is(pg_temp.why(5), 'minor_marketing', 'no date of birth is treated as a minor');
select is(pg_temp.why(6), 'no_opt_in', 'no marketing consent at all');
select is(pg_temp.why(7), 'no_opt_in', 'a consent for another channel is not this one');
select is(pg_temp.why(8), 'no_opt_in_for_number', 'a consent given for another number does not cover this one');
select is(pg_temp.why(9), 'withdrawn', 'withdrawn on the privacy page');
select is(pg_temp.why(10), 'withdrawn', 'withdrawn by the link');
select is(pg_temp.why(11), 'withdrawn', 'a STOP from the number');
select is(pg_temp.why(12), 'withdrawn', 'withdrawn on a merged duplicate');
select is(pg_temp.why(13), 'not_in_view', 'the merged duplicate itself is not a lead any more');
select is(pg_temp.why(14), 'marketing_blocked', 'an import without consent blocks marketing');
select is(pg_temp.why(15), 'not_in_view', 'restricted by an approved erasure: not even counted');
select is(pg_temp.why(16), 'not_in_view', 'frozen: not even counted');
select is(pg_temp.why(17), 'not_in_view', 'deleted');
select is(pg_temp.why(18), 'not_in_view', 'merged away');
select is(pg_temp.why(19), 'handover_open', 'an open handover at 18');
select is(pg_temp.why(20), 'no_contact', 'no number');
select is(pg_temp.why(21), 'allowed', 'two profiles on one number: the first is sent');
select is(pg_temp.why(22), 'same_contact', 'and the second is not');
select is(pg_temp.why(23), 'withdrawn', 'a number whose last answer was a withdrawal, on another profile: not sent');
select is(pg_temp.why(24), 'withdrawn', 'nor the profile that withdrew');
select is(pg_temp.why(25), 'withdrawn', 'the profile that withdrew stays withdrawn');
select is(pg_temp.why(26), 'allowed', 'a newer consent on another profile of the number opens the number again');

-- ---- the numbers the manager sees -------------------------------------------------------------------------------------
create function pg_temp.view(p_n int, p_filters jsonb) returns void language sql as $fn$
  insert into app.saved_views (id, tenant_id, owner_id, name, filters) values (pg_temp.uid('9', p_n), pg_temp.uid('1', 1), pg_temp.uid('4', 5), 'View ' || p_n, p_filters)
$fn$;
create temp table camp (n int primary key, id uuid, out jsonb);
create function pg_temp.campaign(p_n int, p_filters jsonb) returns void language plpgsql as $fn$
declare v_id uuid;
begin
  perform pg_temp.view(p_n, p_filters);
  v_id := (pg_temp.val(pg_temp.uid('4', 5), format($$select api.save_campaign(null, null, jsonb_build_object('name', 'Campaign %s', 'view_id', %L, 'template_id', %L))::text$$, p_n, pg_temp.uid('9', p_n), pg_temp.uid('b', 1))))::jsonb ->> 'id';
  insert into camp values (p_n, v_id, pg_temp.val(pg_temp.uid('4', 5), format('select api.campaign(%L)::text', v_id))::jsonb);
end
$fn$;
select pg_temp.campaign(1, '{}');
select pg_temp.campaign(2, '{"stage": ["new"]}');
select pg_temp.campaign(3, '{"stage": ["new"], "city": "Pune"}');
select pg_temp.campaign(4, format('{"stage": ["new"], "city": "Pune", "programme_id": "%s"}', pg_temp.uid('3', 1))::jsonb);
select pg_temp.campaign(5, '{"minor": "true"}');

create function pg_temp.draft(p_n int) returns text language sql as $fn$
  select format('%s/%s', out #>> '{draft,in_view}', out #>> '{draft,audience}') from camp where n = p_n
$fn$;
select is(pg_temp.draft(1), '21/4', 'in view 21 profiles, 4 of them are the audience (restricted, frozen, deleted, merged: not in view)');
select is(
  (select string_agg((x ->> 'code') || ':' || (x ->> 'n'), ',' order by o) from camp c, jsonb_array_elements(c.out #> '{draft,left_out}') with ordinality t(x, o) where c.n = 1),
  'minor_marketing:3,no_opt_in:2,no_opt_in_for_number:1,withdrawn:7,marketing_blocked:1,no_contact:1,handover_open:1,same_contact:1',
  'and each code with its number, in the order the page lists them');
select is(
  (select count(*) from camp c where (c.out #>> '{draft,in_view}')::int <> (c.out #>> '{draft,audience}')::int + coalesce((select sum((x ->> 'n')::int) from jsonb_array_elements(c.out #> '{draft,left_out}') x), 0)),
  0::bigint, 'in view is always the audience plus everything left out');
select is(pg_temp.draft(2), '20/3', 'a stage filter: fewer in view, fewer in the audience');
select is(pg_temp.draft(3), '19/2', 'a city filter added: fewer again');
select is(pg_temp.draft(4), '17/1', 'a programme filter added: fewer again');
select is(pg_temp.draft(5), '3/0', 'a view that asks for minors only gives an audience of 0');

create function pg_temp.try(p_n int) returns text language sql as $fn$
  select pg_temp.val(pg_temp.uid('4', 5), format('select api.test_campaign(%L, %L, %L)::text', (select id from camp where n = 1), (select out ->> 'seen' from camp where n = 1), 'NA-27-CA' || lpad(p_n::text, 4, '0')))::jsonb ->> 'code'
$fn$;
select is(pg_temp.try(15), 'no_profile', 'a test to a restricted profile finds nobody');
select is(pg_temp.try(16), 'no_profile', 'nor to a frozen one');
select is((select count(*) from app.message_sends where lead_id in (pg_temp.lid(15), pg_temp.lid(16))), 0::bigint, 'and nothing is queued for either');

-- ---- the same people, after the campaign was queued -------------------------------------------------------------------
select pg_temp.lead(n, p_city => 'Queue') from generate_series(31, 48) n;
select pg_temp.lead(60, p_city => null);
select pg_temp.lead(61, 'p-48', p_city => null);
select pg_temp.given(n, 'counselling_contact') from generate_series(31, 48) n;
select pg_temp.given(n) from generate_series(31, 48) n;
select pg_temp.given(60);
select pg_temp.given(61);
insert into app.lead_contact (lead_id, tenant_id, phone_enc) select pg_temp.lid(n), pg_temp.uid('1', 1), decode('0a', 'hex') from generate_series(31, 48) n;
select pg_temp.campaign(6, '{"city": "Queue"}');
select is(pg_temp.draft(6), '18/18', 'eighteen profiles may be sent');
select is(
  (pg_temp.val(pg_temp.uid('4', 5), format('select api.send_campaign(%L, %L, null)::text', (select id from camp where n = 6), (select out ->> 'seen' from camp where n = 6)))::jsonb) ->> 'audience',
  '18', 'the campaign is sent to all eighteen');
select is((select count(*) from app.message_sends where campaign_id = (select id from camp where n = 6) and status = 'queued'), 18::bigint, 'eighteen messages wait');

select pg_temp.withdrawn(33);
select pg_temp.withdrawn(34, 'link');
select pg_temp.stop_from('p-35', 35);
select pg_temp.withdrawn(60);
update app.leads set duplicate_of = pg_temp.lid(36), merged_at = now() where id = pg_temp.lid(60);
update app.leads set marketing_blocked = true where id = pg_temp.lid(37);
select pg_temp.erase(38);
update app.leads set frozen_at = now() where id = pg_temp.lid(39);
update app.leads set deleted_at = now() where id = pg_temp.lid(40);
update app.leads set duplicate_of = pg_temp.lid(31), merged_at = now() where id = pg_temp.lid(41);
select pg_temp.handover(42);
update app.leads set phone_bidx = null where id = pg_temp.lid(43);
update app.leads set phone_bidx = 'p-44-new' where id = pg_temp.lid(44);
update app.leads set dob_declared = pg_temp.twelve() where id = pg_temp.lid(45);
update app.leads set dob_verified = pg_temp.twelve() where id = pg_temp.lid(46);
update app.leads set dob_declared = null where id = pg_temp.lid(47);
select pg_temp.withdrawn(61, 'link');

select is((app.cancel_blocked_sends_impl(now()) ->> 'cancelled')::int, 15, 'the cancel step stops fifteen; erasure had stopped the restricted one already');

create function pg_temp.sent(p_n int) returns text language sql as $fn$
  select s.status || coalesce(':' || s.cancel_code, '') || case when s.claimed_at is null then '' else ' claimed' end
  from app.message_sends s where s.campaign_id = (select id from camp where n = 6) and s.lead_id = pg_temp.lid(p_n)
$fn$;
select is(pg_temp.sent(33), 'cancelled:withdrawn', 'queued, then withdrawn on the page: cancelled');
select is(pg_temp.sent(34), 'cancelled:withdrawn', 'withdrawn by the link');
select is(pg_temp.sent(35), 'cancelled:withdrawn', 'STOP');
select is(pg_temp.sent(36), 'cancelled:withdrawn', 'withdrawn on a duplicate merged in since');
select is(pg_temp.sent(37), 'cancelled:marketing_blocked', 'marketing blocked');
select is(pg_temp.sent(38), 'cancelled:lead_unavailable', 'restricted by an approved erasure');
select is(pg_temp.sent(39), 'cancelled:lead_unavailable', 'frozen');
select is(pg_temp.sent(40), 'cancelled:lead_unavailable', 'deleted');
select is(pg_temp.sent(41), 'cancelled:lead_unavailable', 'merged away');
select is(pg_temp.sent(42), 'cancelled:handover_open', 'a handover opened');
select is(pg_temp.sent(43), 'cancelled:no_contact', 'the number was taken off');
select is(pg_temp.sent(44), 'cancelled:no_opt_in_for_number', 'the number was changed');
select is(pg_temp.sent(45), 'cancelled:minor_marketing', 'a declared date of birth now says minor');
select is(pg_temp.sent(46), 'cancelled:minor_marketing', 'a verified date of birth says minor');
select is(pg_temp.sent(47), 'cancelled:minor_marketing', 'the date of birth was removed');
select is(pg_temp.sent(48), 'cancelled:withdrawn', 'another profile on the number withdrew');
select is(pg_temp.sent(31), 'queued', 'the profile nothing happened to is still waiting');
select is(pg_temp.sent(32), 'queued', 'and the other one');

create temp table claimed as
  select pg_temp.val(pg_temp.uid('4', 5), 'select 1') as ignored, app.claim_sends_impl(20, (((now() at time zone 'Asia/Kolkata')::date + 1) + time '12:00') at time zone 'Asia/Kolkata') as out;
select is((select jsonb_array_length(out) from claimed), 2, 'only the two are claimed');
select is(pg_temp.sent(31), 'sending claimed', 'one');
select is(pg_temp.sent(32), 'sending claimed', 'and the other');
select is((select count(*) from app.message_sends where campaign_id = (select id from camp where n = 6) and claimed_at is not null), 2::bigint, 'nothing else was ever claimed');

-- ---- at the moment of sending, whatever the audience said ----------------------------------------------------------------
-- Rows put in the queue by hand, as if the audience had let these people in, and claimed with no cancel step before: what stops
-- them is app.queued_send_block_reason alone. Whoever replaces that function keeps the campaign's branch, or this goes red. The
-- do-not-disturb register is asked by the sender, after the claim: campaign-send.int.test.ts and sms-send.test.ts.
select pg_temp.lead(71, p_city => null, p_dob => pg_temp.twelve());  -- a minor
select pg_temp.lead(n, p_city => null) from generate_series(72, 77) n;
select pg_temp.lead(78, 'p-74', p_city => null);
select pg_temp.given(n) from unnest(array[71, 73, 74, 75, 76, 77, 78]) n;  -- 72 never agreed
select pg_temp.withdrawn(73);
select pg_temp.withdrawn(78, 'link');                                -- the other profile on 74's number
select pg_temp.handover(75);
select pg_temp.erase(76);
insert into app.lead_contact (lead_id, tenant_id, phone_enc) select pg_temp.lid(n), pg_temp.uid('1', 1), decode('0a', 'hex') from generate_series(71, 77) n;
insert into app.message_sends (tenant_id, lead_id, channel, template_id, purpose, dest_bidx, campaign_id)
select pg_temp.uid('1', 1), pg_temp.lid(n), 'whatsapp', pg_temp.uid('b', 1), 'marketing_whatsapp', 'p-' || n, (select id from camp where n = 6) from generate_series(71, 77) n;
create temp table claimed2 as
  select app.claim_sends_impl(20, (((now() at time zone 'Asia/Kolkata')::date + 1) + time '12:01') at time zone 'Asia/Kolkata') as out;
select is((select string_agg(x ->> 'lead_id', ',') from claimed2, jsonb_array_elements(out) x), pg_temp.lid(77)::text, 'claimed without a cancel step: only the person who may be sent');
select is(pg_temp.sent(71), 'cancelled:minor_marketing', 'a minor is stopped at the claim');
select is(pg_temp.sent(72), 'cancelled:no_opt_in', 'a person without the consent');
select is(pg_temp.sent(73), 'cancelled:withdrawn', 'a person who withdrew');
select is(pg_temp.sent(74), 'cancelled:withdrawn', 'a number whose last answer was a withdrawal');
select is(pg_temp.sent(75), 'cancelled:handover_open', 'an open handover at 18');
select is(pg_temp.sent(76), 'cancelled:lead_unavailable', 'a restricted profile');

-- ---- one campaign, one message per profile ----------------------------------------------------------------------------
select throws_ok(
  format('insert into app.message_sends (tenant_id, lead_id, channel, template_id, purpose, dest_bidx, campaign_id) values (%L, %L, ''whatsapp'', %L, ''marketing_whatsapp'', ''p-31'', %L)',
    pg_temp.uid('1', 1), pg_temp.lid(31), pg_temp.uid('b', 1), (select id from camp where n = 6)),
  '23505', null, 'a campaign reaches a profile once');

select * from finish();
rollback;
