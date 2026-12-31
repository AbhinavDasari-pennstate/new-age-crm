-- R1-M9, My Day (blueprint 7.1): the ranked queue, the four numbers, the team leader's strip and the dismissal of a suggestion.
--   A. the queue: overdue first, then due today, then no contact for 3 days; inside each group by follow-up due time, then enquiry age;
--      closed stages, merged and deleted leads, other people's leads and a second factor missing all keep a lead out.
--   B. who sees what: a counsellor their own, a tele-caller the unowned leads of the queue, the director none of the team's.
--   C. the numbers over the page, and the team leader's strip (team only, counsellors of the team).
--   D. a dismissal stores its reason and the rule version; a bad rule or reason, a lead the caller cannot work, and aal1 are refused.
begin;
select plan(43);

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

-- Staff: 01 director, 04 team A leader, 05 and 06 team A counsellors, 07 team A tele-caller (queue: stage new, programme 1), 09 team B leader.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@day.invalid'), ('44444444-4444-4444-8444-000000000004', 'tla@day.invalid'),
  ('44444444-4444-4444-8444-000000000005', 'cns1@day.invalid'), ('44444444-4444-4444-8444-000000000006', 'cns2@day.invalid'),
  ('44444444-4444-4444-8444-000000000007', 'tc@day.invalid'), ('44444444-4444-4444-8444-000000000009', 'tlb@day.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.programmes (id, tenant_id, name, level) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc Computing', 'UG'),
  ('33333333-3333-4333-8333-000000000002', '11111111-1111-4111-8111-000000000001', 'MSc Data', 'PG');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000001', 'Team B');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Tl A'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns One'),
  ('44444444-4444-4444-8444-000000000006', '11111111-1111-4111-8111-000000000001', 'Cns Two'),
  ('44444444-4444-4444-8444-000000000007', '11111111-1111-4111-8111-000000000001', 'Tc'),
  ('44444444-4444-4444-8444-000000000009', '11111111-1111-4111-8111-000000000001', 'Tl B');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid, v.progs, v.stages
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null, '{}'::uuid[], '{}'::text[]),
  ('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000006', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000007', 'TC', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], array['new']),
  ('44444444-4444-4444-8444-000000000009', 'TL', '22222222-2222-4222-8222-000000000002', '{}', '{}')
) as v(sid, role, team, progs, stages);
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open'),
  ('11111111-1111-4111-8111-000000000001', 'contacted', 'Contacted', 'Contacted', 20, 'open'),
  ('11111111-1111-4111-8111-000000000001', 'lost', 'Lost', 'Lost', 30, 'closed');

-- The moments the fixture is built around (all relative, so the test holds whatever time it runs).
create temp table t as select
  now() - interval '5 hours' as t0,
  (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata') as day_start,
  (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata') + interval '1 day' as day_end;

-- Counsellor 05's leads. MD01 overdue 2h, MD02 overdue 5h (2 days old), MD03 overdue 5h too but 20 days old (so older enquiry first),
-- MD04 and MD05 due later today, MD06 no follow-up and last contact 4 days ago, MD07 follow-up tomorrow and last contact 4 days ago,
-- MD08 never contacted, 5 days old, MD09 contacted an hour ago (not in the queue), MD10 follow-up in 2 days and contacted yesterday (not in
-- the queue), MD11 in a closed stage with an open follow-up, MD12 merged into MD01, MD13 deleted. MD14 is counsellor 06's. MD15 is unowned
-- in the tele-caller's queue and 4 days old, MD16 unowned in team B's programme (not the tele-caller's queue).
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, owner_id, team_id, stage, interested_programme_ids, dob_declared, created_at, duplicate_of, deleted_at, verified_at) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0001', 'Asha', 'Rao', '98xxxxxx01', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2000-01-01', now() - interval '10 days', null, null, now() - interval '10 days'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0002', 'Bhavna', 'Iyer', '98xxxxxx02', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-01-01', now() - interval '2 days', null, null, null),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0003', 'Chirag', 'Shah', '98xxxxxx03', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-01-01', now() - interval '20 days', null, null, null),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0004', 'Deepa', 'Nair', '98xxxxxx04', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-01-01', now() - interval '3 hours', null, null, null),
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0005', 'Esha', 'Gupta', '98xxxxxx05', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-01-01', now() - interval '9 days', null, null, null),
  ('77777777-7777-4777-8777-000000000006', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0006', 'Farah', 'Khan', '98xxxxxx06', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-01-01', now() - interval '30 days', null, null, null),
  ('77777777-7777-4777-8777-000000000007', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0007', 'Gita', 'Menon', '98xxxxxx07', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-01-01', now() - interval '40 days', null, null, null),
  ('77777777-7777-4777-8777-000000000008', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0008', 'Hari', 'Das', '98xxxxxx08', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-01-01', now() - interval '5 days', null, null, null),
  ('77777777-7777-4777-8777-000000000009', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0009', 'Indu', 'Pillai', '98xxxxxx09', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-01-01', now() - interval '12 days', null, null, null),
  ('77777777-7777-4777-8777-000000000010', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0010', 'Jay', 'Verma', '98xxxxxx10', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-01-01', now() - interval '12 days', null, null, null),
  ('77777777-7777-4777-8777-000000000011', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0011', 'Kavya', 'Reddy', '98xxxxxx11', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'lost', '{}', '2000-01-01', now() - interval '12 days', null, null, null),
  ('77777777-7777-4777-8777-000000000012', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0012', 'Asha', 'Rao', '98xxxxxx01', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-01-01', now() - interval '12 days', '77777777-7777-4777-8777-000000000001', null, null),
  ('77777777-7777-4777-8777-000000000013', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0013', 'Lata', 'Joshi', '98xxxxxx13', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-01-01', now() - interval '12 days', null, now(), null),
  ('77777777-7777-4777-8777-000000000014', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0014', 'Manu', 'Bose', '98xxxxxx14', '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-01-01', now() - interval '12 days', null, null, null),
  ('77777777-7777-4777-8777-000000000015', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0015', 'Nila', 'Sen', '98xxxxxx15', null, '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2000-01-01', now() - interval '4 days', null, null, null),
  ('77777777-7777-4777-8777-000000000016', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0016', 'Om', 'Lal', '98xxxxxx16', null, '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000002']::uuid[], '2000-01-01', now() - interval '4 days', null, null, null);

-- Follow-ups. 05's: MD01 2h ago, MD02 and MD03 both 5h ago (the same moment), MD04 and MD05 later today (two minutes and one minute before midnight),
-- MD07 tomorrow, MD10 in two days, MD11 on a closed lead (cancelled, as closing the lead does). 06's: MD14 5h ago. One more of 05's on 06's lead MD14.
insert into app.tasks (tenant_id, lead_id, due_at, assignee_id, status)
select '11111111-1111-4111-8111-000000000001', v.lead::uuid, v.due, v.who::uuid, v.status
from t, lateral (values
  ('77777777-7777-4777-8777-000000000001', now() - interval '2 hours', '44444444-4444-4444-8444-000000000005', 'open'),
  ('77777777-7777-4777-8777-000000000002', t.t0, '44444444-4444-4444-8444-000000000005', 'open'),
  ('77777777-7777-4777-8777-000000000003', t.t0, '44444444-4444-4444-8444-000000000005', 'open'),
  ('77777777-7777-4777-8777-000000000004', t.day_end - interval '2 minutes', '44444444-4444-4444-8444-000000000005', 'open'),
  ('77777777-7777-4777-8777-000000000005', t.day_end - interval '1 minute', '44444444-4444-4444-8444-000000000005', 'open'),
  ('77777777-7777-4777-8777-000000000007', t.day_end + interval '1 hour', '44444444-4444-4444-8444-000000000005', 'open'),
  ('77777777-7777-4777-8777-000000000010', t.day_end + interval '1 day', '44444444-4444-4444-8444-000000000005', 'open'),
  ('77777777-7777-4777-8777-000000000011', now() - interval '3 hours', '44444444-4444-4444-8444-000000000005', 'cancelled'),
  ('77777777-7777-4777-8777-000000000014', t.t0, '44444444-4444-4444-8444-000000000006', 'open'),
  ('77777777-7777-4777-8777-000000000014', t.t0, '44444444-4444-4444-8444-000000000005', 'open')
) as v(lead, due, who, status);

-- Contact: calls and messages. MD06 and MD07 last had one 4 days ago, MD09 an hour ago, MD10 yesterday. A note is not contact:
-- MD08 has one yesterday and is still "never contacted".
insert into app.interactions (tenant_id, lead_id, kind, direction, occurred_at, actor_id)
select '11111111-1111-4111-8111-000000000001', v.lead::uuid, v.kind, v.dir, v.at, '44444444-4444-4444-8444-000000000005'
from (values
  ('77777777-7777-4777-8777-000000000006', 'call', 'outbound', now() - interval '4 days'),
  ('77777777-7777-4777-8777-000000000007', 'whatsapp', 'outbound', now() - interval '4 days'),
  ('77777777-7777-4777-8777-000000000009', 'call', 'outbound', now() - interval '1 hour'),
  ('77777777-7777-4777-8777-000000000010', 'call', 'outbound', now() - interval '1 day'),
  ('77777777-7777-4777-8777-000000000008', 'note', null, now() - interval '1 day')
) as v(lead, kind, dir, at);

-- ---- A. the queue ------------------------------------------------------------------------------------------------------------
select is(
  pg_temp.queue('44444444-4444-4444-8444-000000000005', 'aal2'),
  'NA-27-MD0003,NA-27-MD0002,NA-27-MD0001,NA-27-MD0004,NA-27-MD0005,NA-27-MD0007,NA-27-MD0006,NA-27-MD0008',
  'overdue first (same due time: the older enquiry first), then due today by time, then no contact for 3 days (a follow-up first, then the older enquiry); a follow-up on another counsellor''s lead, which they cannot read, is not in it'
);
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.my_day() -> 'counts' ->> 'overdue') || ',' || (api.my_day() -> 'counts' ->> 'today') || ',' || (api.my_day() -> 'counts' ->> 'quiet')$$), '3,2,3', 'the three group sizes: overdue, due today, no contact');
select is(
  pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select string_agg(r ->> 'g', ',' order by ord) from jsonb_array_elements(api.my_day() -> 'rows') with ordinality as t(r, ord)$$),
  '1,1,1,2,2,4,4,4',
  'each row carries its group (4 is quiet; 3 is drafts and fees, in my_day_drafts.test.sql)'
);
select is(pg_temp.queue('44444444-4444-4444-8444-000000000005', 'aal2') like '%MD0009%' or pg_temp.queue('44444444-4444-4444-8444-000000000005', 'aal2') like '%MD0010%', false, 'a lead contacted an hour ago, or yesterday with its follow-up days away, is not in the queue');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000005', 'aal2') like '%MD0011%', false, 'a lead in a closed stage is not in the queue, whatever its follow-up');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000005', 'aal2') like '%MD0012%' or pg_temp.queue('44444444-4444-4444-8444-000000000005', 'aal2') like '%MD0013%', false, 'a merged lead and a deleted lead are not in the queue');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000005', 'aal2') like '%MD0006%', true, 'a lead with no contact for 4 days is');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000005', 'aal2') like '%MD0008%', true, 'and so is one that was only ever written a note on (a note is not contact)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.my_day() -> 'rows' -> 0 -> 'dismissed')::text$$), '[]', 'a row starts with no dismissals');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select jsonb_array_length(api.my_day(2) -> 'rows')::text$$), '2', 'the limit cuts the list');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.my_day(2) -> 'counts' ->> 'overdue')$$), '3', 'and never the counts');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.my_day() -> 'rules' ->> 'version')$$), '0', 'with no published rules the code default (version 0) is in force');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal1', $$select (api.my_day() is null)::text$$), 'true', 'without the second factor the queue is not built (its follow-ups and timeline are not readable, and it would look empty)');
select is(pg_temp.val(null, null, $$select api.my_day()::text$$), 'error:42501', 'a signed-out caller may not call it');

-- ---- B. who sees what --------------------------------------------------------------------------------------------------------
select is(pg_temp.queue('44444444-4444-4444-8444-000000000006', 'aal2'), 'NA-27-MD0014', 'the other counsellor has their own lead only');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000007', 'aal2'), 'NA-27-MD0015', 'a tele-caller has the unowned leads of their queue (programme 1), not another programme and not the counsellors'' leads');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000001', 'aal2'), 'none', 'the director owns no lead and holds no follow-up: an empty list, not every lead of the college');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000004', 'aal2'), 'none', 'a team leader sees their own queue, not the team''s (the strip is for that)');

-- ---- C. the numbers and the team strip ---------------------------------------------------------------------------------------
-- First response: two leads of 05 were created at midnight today and first called 30 and 90 minutes later.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, owner_id, team_id, stage, dob_declared, created_at) values
  ('77777777-7777-4777-8777-000000000021', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0021', 'Pia', 'Roy', '98xxxxxx21', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', (select day_start from t)),
  ('77777777-7777-4777-8777-000000000022', '11111111-1111-4111-8111-000000000001', 'NA-27-MD0022', 'Raj', 'Roy', '98xxxxxx22', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', (select day_start from t));
insert into app.interactions (tenant_id, lead_id, kind, direction, occurred_at, actor_id) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000021', 'call', 'outbound', (select day_start from t) + interval '30 minutes', '44444444-4444-4444-8444-000000000005'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000022', 'whatsapp', 'outbound', (select day_start from t) + interval '90 minutes', '44444444-4444-4444-8444-000000000005'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000022', 'call', 'outbound', (select day_start from t) + interval '5 hours', '44444444-4444-4444-8444-000000000005');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.my_day_summary() ->> 'overdue')$$), '3', 'overdue follow-ups: the open ones assigned to them that are past their time');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select ((api.my_day_summary() ->> 'due_today')::integer >= 2)::text$$), 'true', 'due today counts the two follow-ups left for this evening (and any that fell earlier today)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.my_day_summary() ->> 'new_waiting')$$), '6', 'new leads waiting: their leads with no outbound contact yet (a note is not contact; closed, merged and deleted leads are not counted)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.my_day_summary() ->> 'first_response_minutes')$$), '60', 'first response: the median of 30 and 90 minutes over today''s enquiries, counting each lead''s first outbound contact only');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select (api.my_day_summary() ->> 'first_response_minutes') is null$$), 'true', 'no number when nothing was answered today');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal1', $$select (api.my_day_summary() is null)::text$$), 'true', 'no numbers without the second factor');

select is(
  pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (select string_agg(s ->> 'name' || ':' || (s ->> 'overdue') || ':' || coalesce(s ->> 'first_response_minutes', '-'), ',' order by ord) from jsonb_array_elements(api.team_strip()) with ordinality as t(s, ord))$$),
  'Cns One:4:60,Cns Two:1:-',
  'the team A leader''s strip: each counsellor of the team with overdue follow-ups and the median first response'
);
select is(pg_temp.val('44444444-4444-4444-8444-000000000009', 'aal2', $$select jsonb_array_length(api.team_strip())::text$$), '0', 'the team B leader has no counsellor in team A on their strip (and none of their own yet)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.team_strip() is null)::text$$), 'true', 'a counsellor gets no strip');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.team_strip() is null)::text$$), 'true', 'nor does the director (the strip is the team leader''s)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal1', $$select (api.team_strip() is null)::text$$), 'true', 'nor a team leader without the second factor');

-- ---- D. dismissals -----------------------------------------------------------------------------------------------------------
create temp table before_d as select count(*) as n from app.audit_log;
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.dismiss_suggestion('77777777-7777-4777-8777-000000000001', 'follow_up_overdue', 'already_done'))::text$$), '{"version": 0, "dismissed": true}', 'a counsellor dismisses a suggestion on their own lead with a reason');
select is((select staff_id::text || '|' || lead_id::text || '|' || rule_code || '|' || rule_version || '|' || reason from app.nba_dismissals), '44444444-4444-4444-8444-000000000005|77777777-7777-4777-8777-000000000001|follow_up_overdue|0|already_done', 'it stores who, which lead, which rule, which version and the reason');
select is((select count(*) from app.audit_log where table_name = 'nba_dismissals' and action = 'insert'), 1::bigint, 'and the write is in the audit log');
select is((select count(*) from app.audit_log a where a::text ~* 'already_done'), 0::bigint, 'which names columns, not the reason or anything typed');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.my_day() -> 'rows' -> 2 -> 'dismissed' -> 0 ->> 'rule')$$), 'follow_up_overdue', 'the queue hands the dismissal back with that row, so the page can pick the next rule');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select (api.my_day() -> 'rows' -> 0 -> 'dismissed')::text$$), '[]', 'and only to the person who made it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.dismiss_suggestion('77777777-7777-4777-8777-000000000001', 'ai_score', 'other') ->> 'code')$$), 'bad_rule', 'a rule that does not exist is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.dismiss_suggestion('77777777-7777-4777-8777-000000000001', 'quiet', 'because Priya asked') ->> 'code')$$), 'bad_reason', 'a reason that is not on the list (free text) is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select (api.dismiss_suggestion('77777777-7777-4777-8777-000000000001', 'quiet', 'other') ->> 'code')$$), 'no_access', 'another counsellor cannot dismiss on a lead that is not theirs');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal1', $$select (api.dismiss_suggestion('77777777-7777-4777-8777-000000000001', 'quiet', 'other') ->> 'code')$$), 'mfa_required', 'nor without the second factor');
select is((select count(*) from app.nba_dismissals), 1::bigint, 'the three refusals stored nothing');
select is((select count(*) from app.audit_log where action = 'access_denied' and table_name = 'nba_dismissals'), 2::bigint, 'but each of the two refusals of access is in the audit log');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from app.nba_dismissals$$), 'error:42501', 'a signed-in caller cannot read the table (only the api functions can)');
select is(pg_temp.val(null, null, $$select api.dismiss_suggestion('77777777-7777-4777-8777-000000000001', 'quiet', 'other')::text$$), 'error:42501', 'a signed-out caller may not call it');

select * from finish();
rollback;
