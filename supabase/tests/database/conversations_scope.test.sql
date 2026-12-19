-- R1-M11 acceptance (the database half of inbox.spec.ts): each role sees only the threads in scope.
-- A thread belongs to the account holder, so it is in scope for a person who may send on at least one live profile that holds its
-- number (comm.send, with the profile's scope: all, team, own, queue); a number no profile holds is an unknown sender, and while its
-- text is on hold only the roles that can turn an enquiry into a lead (comm.send and lead.create) see it. A thread whose profiles are
-- all restricted or deleted, and is not on hold, is in nobody's scope. conversations, interactions and
-- message_sends say no to every role, so the only way in is api.list_conversations, api.conversation_thread and api.inbox_summary.
--   A. who sees which thread (every R1 role, a session without the second factor, an applicant, a visitor)
--   B. the same set from app.staff_in_conversation_scope, which the assignment check uses: it must never disagree with the lists
--   C. one thread: only what the caller may open; a profile outside the caller's scope is never named
--   D. the four filters and the three numbers
--   E. who may call, and what the tables say
begin;
select plan(65);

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

-- The threads one caller gets back, by the last digit of the id, or 'none'.
create function pg_temp.convs(p_sub uuid, p_aal text, p_filter text default 'all') returns text
language sql as $fn$
  select pg_temp.val(p_sub, p_aal, format($$select coalesce(string_agg('c' || right(id::text, 1), ',' order by id), 'none') from api.list_conversations(%L, 100)$$, p_filter))
$fn$;

-- 01 director, 02 administrator, 03 DPO, 04 team A leader, 05 and 06 team A counsellors, 07 team A tele-caller (queue: stage new,
-- programme 1), 08 leadership viewer, 09 team B leader, 10 team B counsellor.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@cs.invalid'), ('44444444-4444-4444-8444-000000000002', 'adm@cs.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'dpo@cs.invalid'), ('44444444-4444-4444-8444-000000000004', 'tla@cs.invalid'),
  ('44444444-4444-4444-8444-000000000005', 'cns1@cs.invalid'), ('44444444-4444-4444-8444-000000000006', 'cns2@cs.invalid'),
  ('44444444-4444-4444-8444-000000000007', 'tc@cs.invalid'), ('44444444-4444-4444-8444-000000000008', 'ldr@cs.invalid'),
  ('44444444-4444-4444-8444-000000000009', 'tlb@cs.invalid'), ('44444444-4444-4444-8444-000000000010', 'cnsb@cs.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'apl@cs.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into app.programmes (id, tenant_id, name, level) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc Computing', 'UG'),
  ('33333333-3333-4333-8333-000000000002', '11111111-1111-4111-8111-000000000001', 'MSc Data', 'PG');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000001', 'Team B');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Tl A'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns One'),
  ('44444444-4444-4444-8444-000000000006', '11111111-1111-4111-8111-000000000001', 'Cns Two'),
  ('44444444-4444-4444-8444-000000000007', '11111111-1111-4111-8111-000000000001', 'Tc'),
  ('44444444-4444-4444-8444-000000000008', '11111111-1111-4111-8111-000000000001', 'Ldr'),
  ('44444444-4444-4444-8444-000000000009', '11111111-1111-4111-8111-000000000001', 'Tl B'),
  ('44444444-4444-4444-8444-000000000010', '11111111-1111-4111-8111-000000000001', 'Cns B');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid, v.progs, v.stages
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null, '{}'::uuid[], '{}'::text[]),
  ('44444444-4444-4444-8444-000000000002', 'ADM', null, '{}', '{}'),
  ('44444444-4444-4444-8444-000000000003', 'DPO', null, '{}', '{}'),
  ('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000006', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000007', 'TC', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], array['new']),
  ('44444444-4444-4444-8444-000000000008', 'LDR', null, '{}', '{}'),
  ('44444444-4444-4444-8444-000000000009', 'TL', '22222222-2222-4222-8222-000000000002', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000010', 'CNS', '22222222-2222-4222-8222-000000000002', '{}', '{}')
) as v(sid, role, team, progs, stages);
insert into app.account_holders (id, tenant_id, kind, interim_ref, interim_verified_at) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'parent', 'INT-1', now());

-- Leads 1 to 6 are the ones of leads_scope. 7 and 8 share one number (a parent with two children, one on each team). 9 is deleted.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, phone_bidx, owner_id, team_id, stage, interested_programme_ids, dob_declared, deleted_at) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-CS0001', 'Asha', 'Rao', '98xxxxxx01', 'ph-1', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', null),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-CS0002', 'Bhavna', 'Iyer', '98xxxxxx02', 'ph-2', '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2002-02-02', null),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-CS0003', 'Chirag', 'Shah', '99xxxxxx03', 'ph-3', '44444444-4444-4444-8444-000000000010', '22222222-2222-4222-8222-000000000002', 'new', array['33333333-3333-4333-8333-000000000002']::uuid[], '2003-03-03', null),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-CS0004', 'Deepa', 'Nair', '97xxxxxx04', 'ph-4', null, '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2004-04-04', null),
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-CS0005', 'Esha', 'Gupta', '96xxxxxx05', 'ph-5', '44444444-4444-4444-8444-000000000004', '22222222-2222-4222-8222-000000000001', 'contacted', array['33333333-3333-4333-8333-000000000001', '33333333-3333-4333-8333-000000000002']::uuid[], '2000-05-05', null),
  ('77777777-7777-4777-8777-000000000006', '11111111-1111-4111-8111-000000000001', 'NA-27-CS0006', 'Farhan', 'Khan', '95xxxxxx06', 'ph-6', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'lost', array['33333333-3333-4333-8333-000000000002']::uuid[], '1999-06-06', null),
  ('77777777-7777-4777-8777-000000000007', '11111111-1111-4111-8111-000000000001', 'NA-27-CS0007', 'Gita', 'Menon', '94xxxxxx07', 'ph-sh', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2011-07-07', null),
  ('77777777-7777-4777-8777-000000000008', '11111111-1111-4111-8111-000000000001', 'NA-27-CS0008', 'Hari', 'Menon', '94xxxxxx07', 'ph-sh', '44444444-4444-4444-8444-000000000010', '22222222-2222-4222-8222-000000000002', 'new', array['33333333-3333-4333-8333-000000000002']::uuid[], '2012-08-08', null),
  ('77777777-7777-4777-8777-000000000009', '11111111-1111-4111-8111-000000000001', 'NA-27-CS0009', 'Indu', 'Pillai', '93xxxxxx09', 'ph-del', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-09-09', now() - interval '1 day');
-- 10 and 11 are held under 18 (restricted): the profile of a self-registered minor nobody has vouched for.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, phone_bidx, owner_id, team_id, stage, interested_programme_ids, dob_declared, erasure_state, frozen_at) values
  ('77777777-7777-4777-8777-000000000010', '11111111-1111-4111-8111-000000000001', 'NA-27-CS0010', 'Jaya', 'Rao', '92xxxxxx10', 'ph-res', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2012-10-10', 'restricted', now()),
  ('77777777-7777-4777-8777-000000000011', '11111111-1111-4111-8111-000000000001', 'NA-27-CS0011', 'Kiran', 'Rao', '92xxxxxx11', 'ph-res2', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2012-11-11', 'restricted', now());
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000007', 'parent', true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000008', 'parent', true, true);

-- Eleven threads. 1 is lead 1's, 2 lead 2's (answer due in an hour), 3 lead 3's (the window is shut), 4 lead 5's on SMS, 5 is the
-- parent's number that lead 7 and 8 share, 6 is an unknown sender on hold, 7 a number whose only profile was deleted (no hold), 8 an
-- unknown sender whose text was purged, 9 the number of a restricted profile (no hold), a an unknown sender on hold whose window
-- shuts within two hours, b a number on hold that a restricted profile now holds.
insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, account_holder_id, first_inbound_at, last_inbound_at, unread_count, hold_until, text_purged_at) values
  ('cccccccc-cccc-4ccc-8ccc-000000000001', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ph-1', '98xxxxxx01', decode('aa01', 'hex'), null, now() - interval '2 days', now() - interval '1 hour', 2, null, null),
  ('cccccccc-cccc-4ccc-8ccc-000000000002', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ph-2', '98xxxxxx02', decode('aa02', 'hex'), null, now() - interval '2 days', now() - interval '23 hours', 1, null, null),
  ('cccccccc-cccc-4ccc-8ccc-000000000003', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ph-3', '99xxxxxx03', decode('aa03', 'hex'), null, now() - interval '3 days', now() - interval '30 hours', 0, null, null),
  ('cccccccc-cccc-4ccc-8ccc-000000000004', '11111111-1111-4111-8111-000000000001', 'sms', 'ph-5', '96xxxxxx05', decode('aa05', 'hex'), null, now() - interval '2 days', now() - interval '2 hours', 1, null, null),
  ('cccccccc-cccc-4ccc-8ccc-000000000005', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ph-sh', '94xxxxxx07', decode('aa07', 'hex'), '55555555-5555-4555-8555-000000000001', now() - interval '2 days', now() - interval '3 hours', 3, null, null),
  ('cccccccc-cccc-4ccc-8ccc-000000000006', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ph-unk', '90xxxxxx00', decode('aa00', 'hex'), null, now() - interval '30 minutes', now() - interval '30 minutes', 1, now() + interval '6 days', null),
  ('cccccccc-cccc-4ccc-8ccc-000000000007', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ph-del', '93xxxxxx09', decode('aa09', 'hex'), null, now() - interval '1 day', now() - interval '5 hours', 0, null, null),
  ('cccccccc-cccc-4ccc-8ccc-000000000008', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ph-gone', 'xxxx', ''::bytea, null, now() - interval '9 days', now() - interval '8 days', 0, now() - interval '1 day', now() - interval '1 day'),
  ('cccccccc-cccc-4ccc-8ccc-000000000009', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ph-res', '92xxxxxx10', decode('aa10', 'hex'), null, now() - interval '2 days', now() - interval '4 hours', 2, null, null),
  ('cccccccc-cccc-4ccc-8ccc-00000000000a', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ph-unk2', '90xxxxxx02', decode('aa12', 'hex'), null, now() - interval '23 hours', now() - interval '23 hours', 0, now() + interval '6 days', null),
  ('cccccccc-cccc-4ccc-8ccc-00000000000b', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ph-res2', '92xxxxxx11', decode('aa11', 'hex'), null, now() - interval '5 hours', now() - interval '5 hours', 1, now() + interval '2 days', null);
insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, body_enc, actor_kind, occurred_at)
select '11111111-1111-4111-8111-000000000001', case c.phone_bidx when 'ph-1' then '77777777-7777-4777-8777-000000000001'::uuid when 'ph-2' then '77777777-7777-4777-8777-000000000002'::uuid
         when 'ph-3' then '77777777-7777-4777-8777-000000000003'::uuid when 'ph-5' then '77777777-7777-4777-8777-000000000005'::uuid end,
       c.id, c.channel, 'inbound', decode('0102', 'hex'), 'system', c.last_inbound_at
from app.conversations c where c.phone_bidx <> 'ph-gone';

-- ---- A. who sees which thread -------------------------------------------------------------------------------------------------

select is(pg_temp.convs('44444444-4444-4444-8444-000000000001', 'aal2'), 'c1,c2,c3,c4,c5,c6,ca', 'the director sees every thread, the unknown senders on hold too, and not a purged one, nor one whose profile was deleted or restricted');
select is(pg_temp.convs('44444444-4444-4444-8444-000000000003', 'aal2'), 'c1,c2,c3,c4,c5', 'the DPO sees the threads of profiles, and not the text of a stranger');
select is(pg_temp.convs('44444444-4444-4444-8444-000000000004', 'aal2'), 'c1,c2,c4,c5,c6,ca', 'a team leader sees the threads of the team''s profiles and the strangers, not another team''s');
select is(pg_temp.convs('44444444-4444-4444-8444-000000000005', 'aal2'), 'c1,c5,c6,ca', 'a counsellor sees the threads of their own profiles (one of two on a shared number is enough) and the strangers on hold, not the thread of their own profile that is restricted (c9)');
select is(pg_temp.convs('44444444-4444-4444-8444-000000000006', 'aal2'), 'c2,c6,ca', 'another counsellor sees theirs');
select is(pg_temp.convs('44444444-4444-4444-8444-000000000007', 'aal2'), 'c1,c2,c5,c6,ca', 'a tele-caller sees the threads of profiles in the queue: stage new, programme 1');
select is(pg_temp.convs('44444444-4444-4444-8444-000000000009', 'aal2'), 'c3,c5,c6,ca', 'the other team''s leader sees the shared number through the child on their team');
select is(pg_temp.convs('44444444-4444-4444-8444-000000000010', 'aal2'), 'c3,c5,c6,ca', 'and so does the other team''s counsellor');
select is(pg_temp.convs('44444444-4444-4444-8444-000000000002', 'aal2'), 'none', 'the administrator sees no thread: nobody there is theirs to answer');
select is(pg_temp.convs('44444444-4444-4444-8444-000000000008', 'aal2'), 'none', 'the leadership viewer sees none');
select is(pg_temp.convs('55555555-5555-4555-8555-000000000001', 'aal1'), 'none', 'a parent signed in to the portal sees no staff inbox, though their own number wrote');
select is(pg_temp.convs('44444444-4444-4444-8444-000000000005', 'aal1'), 'none', 'a counsellor without the second factor sees none');
select is(pg_temp.convs(null, null), 'error:42501', 'a visitor cannot call it');
select is(pg_temp.convs('44444444-4444-4444-8444-000000000005', 'aal2', 'bogus'), 'c1,c5,c6,ca', 'an unknown filter is the whole list, never a wider one');
-- The page is cut by the latest activity among the threads the caller may open: a thread they may not open never takes a place in it.
create function pg_temp.page(p_sub uuid, p_limit int) returns text
language sql as $fn$
  select pg_temp.val(p_sub, 'aal2', format($$select coalesce(string_agg('c' || right(t.id::text, 1), ',' order by t.ordinality), 'none') from api.list_conversations('all', %s) with ordinality as t$$, p_limit))
$fn$;
select is(pg_temp.page('44444444-4444-4444-8444-000000000001', 2), 'c6,c1', 'the director''s first two are the latest two: the stranger who wrote half an hour ago, then c1');
select is(pg_temp.page('44444444-4444-4444-8444-000000000005', 3), 'c6,c1,c5', 'a counsellor''s first three skip c4 (two hours ago, not theirs) and take c5 (three hours ago, theirs): a thread they cannot open takes no place');
select is(pg_temp.page('44444444-4444-4444-8444-000000000005', 100), 'c6,c1,c5,ca', 'and a page of a hundred is every thread they may open, newest activity first');

-- ---- B. the assignment check agrees with the lists ------------------------------------------------------------------------------

create temp table agree as
select s.sid, c.n, app.staff_in_conversation_scope(s.sid, c.id) as mirror,
       position('c' || c.n in pg_temp.convs(s.sid, 'aal2')) > 0 as listed
from (values ('44444444-4444-4444-8444-000000000001'::uuid), ('44444444-4444-4444-8444-000000000002'), ('44444444-4444-4444-8444-000000000003'), ('44444444-4444-4444-8444-000000000004'),
             ('44444444-4444-4444-8444-000000000005'), ('44444444-4444-4444-8444-000000000006'), ('44444444-4444-4444-8444-000000000007'), ('44444444-4444-4444-8444-000000000008'),
             ('44444444-4444-4444-8444-000000000009'), ('44444444-4444-4444-8444-000000000010')) s(sid)
cross join (select id, right(id::text, 1) as n from app.conversations) c;
select is((select count(*) from agree), 110::bigint, 'ten people against eleven threads');
select is((select count(*) from agree where mirror is distinct from listed), 0::bigint, 'the check that decides who a thread may be given to says yes for exactly the people who see it in their list');
select is((select count(*) from agree where mirror), (select count(*) from agree where listed), 'and the same number of times');
select is(app.staff_in_conversation_scope('44444444-4444-4444-8444-000000000005', 'cccccccc-cccc-4ccc-8ccc-000000000008'), false, 'a purged thread is in nobody''s scope');
select is(app.staff_in_conversation_scope('44444444-4444-4444-8444-000000000005', gen_random_uuid()), false, 'nor is a thread that does not exist');

-- ---- C. one thread --------------------------------------------------------------------------------------------------------------

select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000001'))::jsonb -> 'conversation' ->> 'id'$$), 'cccccccc-cccc-4ccc-8ccc-000000000001', 'the counsellor opens the thread of their own profile');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000002'))::text$$), null, 'and gets nothing for a thread that is another counsellor''s');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000008'))::text$$), null, 'nor for a thread whose text was purged');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal1', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000001'))::text$$), null, 'nor without the second factor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000001'))::text$$), null, 'the administrator gets nothing either');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select jsonb_array_length((api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000001'))::jsonb -> 'messages')::text$$), '1', 'a thread carries its messages');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000005'))::jsonb -> 'conversation' ->> 'unknown'$$), 'false', 'a number a profile holds is not an unknown sender');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000006'))::jsonb -> 'conversation' ->> 'unknown'$$), 'true', 'a number no profile holds is');
-- The shared number: the counsellor of lead 7 is told the names of the profiles they may work on, and only that there is one more.
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000005'))::jsonb -> 'candidates' -> 0 ->> 'name'$$), 'Gita Menon', 'the counsellor sees the child they work on, by name');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select jsonb_array_length((api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000005'))::jsonb -> 'candidates')::text$$), '1', 'and only that one');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000005'))::jsonb -> 'conversation' ->> 'other_profiles'$$), '1', 'with a count of the profiles that are not theirs');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000005'))::text like '%Hari%'$$), 'false', 'the other child is not named anywhere in what they get');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select jsonb_array_length((api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000005'))::jsonb -> 'candidates')::text$$), '2', 'the director sees both');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000006'))::jsonb -> 'conversation' ->> 'free_text_block'$$), 'no_profile', 'a stranger''s thread cannot be answered by staff: the one automatic reply is all it gets');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000003'))::text$$), null, 'a counsellor does not get the thread of a profile on another team');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000009'))::text$$), null, 'nor the thread of their own profile that is held under 18: a thread with no live profile and no hold is nobody''s, not a stranger''s');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000007'))::text$$), null, 'the director gets nothing for the thread whose only profile was deleted');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-00000000000b'))::text$$), null, 'nor for one still on hold that a restricted profile holds: the person is on file, so it is no stranger''s');

-- ---- D. filters and the three numbers ---------------------------------------------------------------------------------------------

select is(pg_temp.convs('44444444-4444-4444-8444-000000000001', 'aal2', 'unread'), 'c1,c2,c4,c5,c6', 'unread: the threads with something nobody opened');
select is(pg_temp.convs('44444444-4444-4444-8444-000000000001', 'aal2', 'closing'), 'c2', 'closing: a WhatsApp window open for less than two more hours with the last word the person''s (c2: 23 hours ago)');
select is(pg_temp.convs('44444444-4444-4444-8444-000000000001', 'aal2', 'unknown'), 'c6,ca', 'unknown: the strangers whose text is on hold (a number whose profile was deleted or restricted is not one: nobody may open it)');
select is(pg_temp.convs('44444444-4444-4444-8444-000000000001', 'aal2', 'mine'), 'none', 'mine: nothing is assigned to the director');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.inbox_summary())::jsonb ->> 'unread'$$), '5', 'the director has five unread threads');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.inbox_summary())::jsonb ->> 'closing'$$), '1', 'one window closing');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.inbox_summary())::jsonb ->> 'unread'$$), '3', 'a counsellor counts only their own threads: c1, c5, c6');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select (api.inbox_summary())::jsonb ->> 'closing'$$), '1', 'the counsellor whose thread is closing is told');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.inbox_summary())::jsonb ->> 'closing'$$), '0', 'the other is not');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.inbox_summary())::text$$), null, 'the administrator has no numbers');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.inbox_summary())::jsonb ->> 'first_reply_minutes'$$), null, 'nobody has answered yet today, so there is no median');
-- The navigation asks for the count alone, on every page: the same number as the summary's unread, without the rest, and no more than 100.
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select api.inbox_unread_count()::text$$), '5', 'the count alone: the director''s five');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select api.inbox_unread_count()::text$$), '3', 'a counsellor''s three');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select api.inbox_unread_count()::text$$), null, 'none for a person who answers nothing');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal1', $$select api.inbox_unread_count()::text$$), null, 'none without the second factor');
select is(pg_temp.val(null, null, $$select api.inbox_unread_count()::text$$), 'error:42501', 'and a visitor cannot ask');
insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, first_inbound_at, last_inbound_at, unread_count, hold_until)
select ('dddddddd-dddd-4ddd-8ddd-' || lpad(n::text, 12, '0'))::uuid, '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ph-bulk-' || n, '91xxxxxx00', decode('bb01', 'hex'),
       now() - interval '20 minutes', now() - interval '20 minutes', 1, now() + interval '6 days'
from generate_series(1, 105) n;
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select api.inbox_unread_count()::text$$), '100', 'with more than a hundred unread it says 100 and stops counting: the navigation shows 99+, and a page never pays for every thread');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.inbox_summary())::jsonb ->> 'unread'$$), '110', 'the page itself counts them all');

-- ---- E. who may call ------------------------------------------------------------------------------------------------------------

select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000005'))::text$$), null, 'an account holder gets no thread, not even the one made by their own number');
select is(pg_temp.val(null, null, $$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000005'))::text$$), 'error:42501', 'a visitor cannot open one');
select is(pg_temp.val(null, null, $$select (api.inbox_summary())::text$$), 'error:42501', 'nor read the numbers');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from app.conversations$$), 'error:42501', 'a counsellor cannot read the table: the schema app is closed to every client role');
select is((select count(*) from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname in ('staff_in_conversation_scope', 'conversation_in_scope', 'list_conversations_impl', 'conversation_thread_impl', 'inbox_summary_impl', 'inbox_unread_count_impl')
           and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))), 0::bigint, 'no client role can execute the app functions behind the inbox');
select is((select count(*) from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('list_conversations', 'conversation_thread', 'inbox_summary', 'pick_conversation_profile', 'assign_conversation', 'conversation_assignees', 'mark_conversation_read', 'queue_reply', 'queue_reply_template', 'inbox_unread_count')
           and has_function_privilege('anon', p.oid, 'execute')), 0::bigint, 'a visitor can execute none of the api functions of the inbox');
select is((select count(*) from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('list_conversations', 'conversation_thread', 'inbox_summary', 'pick_conversation_profile', 'assign_conversation', 'conversation_assignees', 'mark_conversation_read', 'queue_reply', 'queue_reply_template', 'inbox_unread_count')
           and pg_get_userbyid(p.proowner) = 'app_owner' and p.prosecdef), 10::bigint, 'all ten are security definer functions owned by app_owner');

select * from finish();
rollback;
