-- R1-M8 duplicates: exact blind-index matches only (a phone typed three ways is one blind index, so one pair), a merge sets
-- duplicate_of and takes the merged lead out of every list, count, export and follow-up figure, its history follows it to the
-- survivor, and the people who may merge are the people who hold lead.merge on both leads.
begin;
select plan(61);

-- Call a statement that returns one value as an authenticated user. Nothing is undone: a later check may read what an earlier one wrote.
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

-- The refs one caller gets back from the list, sorted, or 'none'.
create function pg_temp.refs(p_sub uuid, p_aal text, p_filters text default '{}') returns text
language sql as $fn$
  select pg_temp.val(p_sub, p_aal, format($$select coalesce(string_agg(enquiry_ref, ',' order by enquiry_ref), 'none') from api.search_leads(%L::jsonb, 100, 0)$$, p_filters))
$fn$;

-- One college. Staff: 01 director, 02 administrator, 03 DPO, 04 team A leader, 05 and 06 team A counsellors, 07 team A
-- tele-caller (queue: stage new, programme 1), 08 leadership viewer, 09 team B leader, 10 team B counsellor.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@scope.invalid'), ('44444444-4444-4444-8444-000000000002', 'adm@scope.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'dpo@scope.invalid'), ('44444444-4444-4444-8444-000000000004', 'tla@scope.invalid'),
  ('44444444-4444-4444-8444-000000000005', 'cns1@scope.invalid'), ('44444444-4444-4444-8444-000000000006', 'cns2@scope.invalid'),
  ('44444444-4444-4444-8444-000000000007', 'tc@scope.invalid'), ('44444444-4444-4444-8444-000000000008', 'ldr@scope.invalid'),
  ('44444444-4444-4444-8444-000000000009', 'tlb@scope.invalid'), ('44444444-4444-4444-8444-000000000010', 'cnsb@scope.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'apl@scope.invalid');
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
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self');

-- A statement as one signed-in user on the table itself (the role api functions run as), undone. Returns the rows it touched, or its SQLSTATE.
create function pg_temp.raw(p_sub uuid, p_aal text, p_stmt text) returns text
language plpgsql as $fn$
declare v_n bigint; v_state text; v_msg text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    set local role app_owner;
    execute p_stmt;
    get diagnostics v_n = row_count;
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

-- Five leads. 1 and 2 share a phone (in the app they were typed as "98765 43210" and "+91 9876543210": one blind index), 3 of the other
-- team shares it too, 4 shares an email with 1, 5 is unique. Lead 2 has a call, a note and an open follow-up of its own.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, phone_bidx, email_bidx, owner_id, team_id, stage, interested_programme_ids, dob_declared, state, source) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-DD0001', 'Asha', 'Rao', '98xxxxxx10', 'ph-same', 'em-a', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', 'Karnataka', 'website'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-DD0002', 'Ashaa', 'R', '98xxxxxx10', 'ph-same', 'em-b', '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000002']::uuid[], '2001-01-01', 'Kerala', 'walk-in'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-DD0003', 'Asha', 'Rao', '98xxxxxx10', 'ph-same', null, '44444444-4444-4444-8444-000000000010', '22222222-2222-4222-8222-000000000002', 'new', array['33333333-3333-4333-8333-000000000002']::uuid[], '2001-01-01', 'Karnataka', 'website'),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-DD0004', 'Farah', 'Khan', '97xxxxxx44', 'ph-4', 'em-a', null, '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2002-02-02', 'Delhi', 'website'),
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-DD0005', 'Gita', 'Menon', '96xxxxxx55', 'ph-5', 'em-5', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2003-03-03', 'Kerala', 'website');
insert into app.lead_contact (lead_id, tenant_id, phone_enc) values
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', decode('a2a2a2a2', 'hex'));
insert into app.interactions (tenant_id, lead_id, kind, outcome, actor_id) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'call', 'connected', '44444444-4444-4444-8444-000000000006'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'note', null, '44444444-4444-4444-8444-000000000006');
insert into app.tasks (tenant_id, lead_id, due_at, assignee_id) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', now() + interval '1 day', '44444444-4444-4444-8444-000000000006');

create function pg_temp.pairs(p_sub uuid) returns text
language sql as $fn$
  select pg_temp.val(p_sub, 'aal2', $$select coalesce(string_agg(right(a_ref, 2) || '-' || right(b_ref, 2) || ':' || array_to_string(reasons, '+'), ',' order by a_ref, b_ref), 'none') from api.list_duplicate_pairs(100)$$)
$fn$;

-- ---- candidate pairs: exact blind-index matches only ----------------------------------------------------------------------------
select is(pg_temp.pairs('44444444-4444-4444-8444-000000000001'), '01-02:phone,01-03:phone,01-04:email,02-03:phone', 'the director sees every pair: three leads on one phone make three pairs, a shared email one more');
select is(pg_temp.pairs('44444444-4444-4444-8444-000000000004'), '01-02:phone,01-04:email', 'a team leader sees the pairs whose both leads are in their team');
select is(pg_temp.pairs('44444444-4444-4444-8444-000000000005'), 'none', 'a counsellor sees none: merging is not theirs');
select is(pg_temp.pairs('44444444-4444-4444-8444-000000000008'), 'none', 'nor a leadership viewer');
select is(pg_temp.pairs('44444444-4444-4444-8444-000000000009'), 'none', 'the other team''s leader sees a pair only when both leads are theirs');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal1', $$select count(*) from api.list_duplicate_pairs(100)$$), '0', 'and nobody without a second factor sees any');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.duplicate_summary())::text$$), '{"open_pairs": 4, "merged_this_week": 0}', 'the page header counts four open pairs and none merged');
select is(
  pg_get_function_result('api.list_duplicate_pairs(integer)'::regprocedure) !~* '(_enc|_bidx|phone_masked|email_masked)',
  true, 'a pair carries names and references, no contact value, mask or index'
);

-- ---- not a duplicate -------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.dismiss_duplicate('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000004'))->>'code'$$), 'no_access', 'a counsellor cannot dismiss a pair');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.dismiss_duplicate('77777777-7777-4777-8777-000000000004', '77777777-7777-4777-8777-000000000001'))->>'dismissed'$$), 'true', 'a team leader says the shared email is a family, not a duplicate (either order)');
select is(pg_temp.pairs('44444444-4444-4444-8444-000000000001'), '01-02:phone,01-03:phone,02-03:phone', 'the pair is gone for everyone');
select is((select (77777777 > 0 and not_duplicates = array['77777777-7777-4777-8777-000000000004']::uuid[])::text from app.leads where id = '77777777-7777-4777-8777-000000000001'), 'true', 'each lead remembers the other');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.dismiss_duplicate('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000003'))->>'code'$$), 'no_access', 'a team leader cannot dismiss a pair that has a lead of another team');

select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.seed_default_stages())->>'seeded'$$), 'true', 'the administrator seeds the default stages');

-- ---- merge --------------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002', '{}'::jsonb))->>'code'$$), 'no_access', 'a counsellor cannot merge their own two leads');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000003', '{}'::jsonb))->>'code'$$), 'no_access', 'a team leader cannot merge a lead of another team');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000001', '{}'::jsonb))->>'code'$$), 'bad_selection', 'a lead cannot be merged into itself');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal1', $$select (api.merge_leads('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002', '{}'::jsonb))->>'code'$$), 'mfa_required', 'nor without a second factor');
select is((select count(*) from app.leads where duplicate_of is not null), 0::bigint, 'so far nothing is merged');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.lead_counts('{}'::jsonb))->>'in_view'$$), '5', 'the director''s list holds five leads');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002', '{"first_name":"duplicate","state":"duplicate","last_name":"survivor"}'::jsonb))->>'merged'$$), 'true', 'a team leader merges lead 2 into lead 1, taking the first name and the state of the duplicate');
select is((select duplicate_of::text || '|' || (merged_at is not null)::text || '|' || merged_by::text from app.leads where id = '77777777-7777-4777-8777-000000000002'), '77777777-7777-4777-8777-000000000001|true|44444444-4444-4444-8444-000000000004', 'the duplicate points at the survivor, with when and by whom');
select is((select first_name || '|' || last_name || '|' || state || '|' || source || '|' || owner_id::text from app.leads where id = '77777777-7777-4777-8777-000000000001'), 'Ashaa|Rao|Kerala|website|44444444-4444-4444-8444-000000000005', 'the survivor took the fields that were chosen and kept the others, its owner included');
select is((select array_to_string(interested_programme_ids, ',') from app.leads where id = '77777777-7777-4777-8777-000000000001'), '33333333-3333-4333-8333-000000000001,33333333-3333-4333-8333-000000000002', 'programme interest is the union of both');
select is((select count(*) from app.lead_contact where lead_id = '77777777-7777-4777-8777-000000000002'), 1::bigint, 'the duplicate keeps its own contact row, for audit and erasure');
select is((select count(*) from app.audit_log where table_name = 'leads' and action = 'update' and row_id = '77777777-7777-4777-8777-000000000002' and 'duplicate_of' = any (fields)), 1::bigint, 'the audit log has the merge');

-- The merged lead leaves every count, list and file.
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.lead_counts('{}'::jsonb))->>'in_view'$$), '4', 'the count of leads fell by one');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2'), 'NA-27-DD0001,NA-27-DD0003,NA-27-DD0004,NA-27-DD0005', 'the list no longer has it');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000006', 'aal2'), 'none', 'and its former owner no longer has it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select jsonb_array_length(api.export_leads_masked() -> 'rows')::text$$), '4', 'nor does the export');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.export_leads_masked(3))->>'code'$$), 'too_many', 'an export of more rows than its limit is refused whole, not cut off at the limit');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select jsonb_array_length(api.export_leads_masked(4) -> 'rows')::text$$), '4', 'one that fits the limit exactly is given');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select jsonb_array_length(api.export_leads_masked(1, '{"q":"farah"}'::jsonb) -> 'rows')::text$$), '1', 'the filters of the page narrow the view before the limit counts it');
select is(pg_temp.pairs('44444444-4444-4444-8444-000000000001'), '01-03:phone', 'nor is it in any pair');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.duplicate_summary())::text$$), '{"open_pairs": 1, "merged_this_week": 1}', 'the page header says one open pair and one merge this week');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000002', '77777777-7777-4777-8777-000000000001', '{}'::jsonb))->>'code'$$), 'already_merged', 'a lead that was merged cannot be merged again, nor take a lead');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.change_stage(array['77777777-7777-4777-8777-000000000002']::uuid[], 'contacted', 'comparing'))->>'code'$$), 'no_access', 'nor have its stage changed');

-- Its history moves with it: the survivor's timeline and follow-ups show the duplicate's.
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select string_agg(kind, ',' order by occurred_at, id) from api.lead_timeline('77777777-7777-4777-8777-000000000001')$$), 'call,note,merge', 'the survivor''s timeline holds the duplicate''s call and note, and the merge line');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(distinct subject_id) from api.lead_timeline('77777777-7777-4777-8777-000000000001')$$), '2', 'each line says which lead it was written under, so its note can be opened');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*) from api.lead_follow_ups('77777777-7777-4777-8777-000000000001')$$), '1', 'the duplicate''s open follow-up shows on the survivor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (lead_id = '77777777-7777-4777-8777-000000000001')::text from api.list_follow_ups('open')$$), 'true', 'and on the Follow-ups page under the survivor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select ((api.follow_up_summary())->>'today')::int + ((api.follow_up_summary())->>'upcoming')::int$$), '1', 'the follow-up counts once in the figures over the Follow-ups page (it is due tomorrow)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.get_lead('77777777-7777-4777-8777-000000000002'))->>'duplicate_of'$$), '77777777-7777-4777-8777-000000000001', 'the record of the merged lead says where it went');

-- The write rule underneath: an update that touches duplicate_of needs lead.merge, whoever sends it.
select is(pg_temp.raw('44444444-4444-4444-8444-000000000005', 'aal2', $$update app.leads set duplicate_of = '77777777-7777-4777-8777-000000000005' where id = '77777777-7777-4777-8777-000000000001'$$), 'error:42501', 'a counsellor cannot mark their own lead a duplicate by writing the table');
select is(pg_temp.raw('44444444-4444-4444-8444-000000000005', 'aal2', $$update app.leads set not_duplicates = array['77777777-7777-4777-8777-000000000005']::uuid[] where id = '77777777-7777-4777-8777-000000000001'$$), 'error:42501', 'nor edit what has been dismissed');
select is(pg_temp.raw('44444444-4444-4444-8444-000000000004', 'aal2', $$update app.leads set duplicate_of = '77777777-7777-4777-8777-000000000005' where id = '77777777-7777-4777-8777-000000000004'$$), '1', 'a team leader can, on a lead of their team');
select is(pg_temp.raw('44444444-4444-4444-8444-000000000004', 'aal2', $$update app.leads set merged_by = '44444444-4444-4444-8444-000000000004' where id = '77777777-7777-4777-8777-000000000003'$$), '0', 'but not on a lead of another team (they cannot see it)');

-- ---- a lead that others were merged into is not merged away ---------------------------------------------------------------------
-- Lead 2 was merged into lead 1 above (counsellor 05's). Say the director now picks lead 1 as the duplicate of lead 3, the other team's
-- (counsellor 10's). What was written under lead 2 reaches its survivor by one hop, and a second hop would leave the call, the note and
-- the follow-up with lead 1's team after the person moved to lead 3's. So the merge is refused; the other way round is allowed.
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000003', '77777777-7777-4777-8777-000000000001', '{}'::jsonb))->>'code'$$), 'has_merged', 'lead 1, which has lead 2 merged into it, cannot be merged into lead 3');
select is((select count(*) from app.leads where duplicate_of is not null), 1::bigint, 'nothing moved: only lead 2 is merged');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*) from api.lead_timeline('77777777-7777-4777-8777-000000000001') where subject_id = '77777777-7777-4777-8777-000000000002'$$), '2', 'lead 1''s owner still has the call and the note written under lead 2');
select is(pg_temp.val('44444444-4444-4444-8444-000000000010', 'aal2', $$select count(*) from api.lead_timeline('77777777-7777-4777-8777-000000000003') where subject_id = '77777777-7777-4777-8777-000000000002'$$), '0', 'and lead 3''s owner has not got them');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select a_has_merged::text || ',' || b_has_merged::text from api.list_duplicate_pairs(100) where a_ref = 'NA-27-DD0001' and b_ref = 'NA-27-DD0003'$$), 'true,false', 'the pair says lead 1 has had others merged into it, so the page can offer the one merge that works');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000003', '{}'::jsonb))->>'merged'$$), 'true', 'lead 3, which has nothing merged into it, can be merged into lead 1');
select is((select count(*) from app.leads c join app.leads p on p.id = c.duplicate_of where p.duplicate_of is not null), 0::bigint, 'no lead is two hops from its survivor');

-- A lead that holds one the caller cannot see is still refused: the team A leader may merge leads 4 and 5, but lead 5 took in lead 6 of team B.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, phone_bidx, owner_id, team_id, stage, dob_declared) values
  ('77777777-7777-4777-8777-000000000006', '11111111-1111-4111-8111-000000000001', 'NA-27-DD0006', 'Hari', 'Das', '95xxxxxx66', 'ph-6', '44444444-4444-4444-8444-000000000010', '22222222-2222-4222-8222-000000000002', 'new', '2004-04-04');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000005', '77777777-7777-4777-8777-000000000006', '{}'::jsonb))->>'merged'$$), 'true', 'the director merges lead 6 of team B into lead 5 of team A');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select count(*) from api.search_leads('{"q":"hari"}'::jsonb, 5, 0)$$), '0', 'the team A leader cannot see lead 6');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000004', '77777777-7777-4777-8777-000000000005', '{}'::jsonb))->>'code'$$), 'has_merged', 'and still cannot merge lead 5 away, though both leads are their own');

-- ---- a profile with an application is not merged away (R2-M2) ------------------------------------------------------------------
-- What hangs off a duplicate stays on it, so an application would be lost to its owner and to staff. Lead 8 has one, lead 10 had one
-- that was removed. The other way round, the profile with the application is the one that stays.
insert into app.intakes (id, tenant_id, academic_year) values ('33333333-3333-4333-8333-0000000000f1', '11111111-1111-4111-8111-000000000001', '2028-29');
insert into app.leads (id, tenant_id, enquiry_ref, first_name, stage, dob_declared)
  select ('77777777-7777-4777-8777-0000000000' || n)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-DD00' || n, 'App' || n, 'new', '2004-04-04'
  from unnest(array['07', '08', '09', '10']) n;
insert into app.applications (tenant_id, lead_id, intake_id, deleted_at) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000008', '33333333-3333-4333-8333-0000000000f1', null),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000010', '33333333-3333-4333-8333-0000000000f1', now());
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000007', '77777777-7777-4777-8777-000000000008', '{}'::jsonb))->>'code'$$), 'has_application', 'a profile with an application cannot be merged into another');
select is((select duplicate_of from app.leads where id = '77777777-7777-4777-8777-000000000008'), null::uuid, 'and nothing moved');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000008', '77777777-7777-4777-8777-000000000007', '{}'::jsonb))->>'merged'$$), 'true', 'the other way round works: the profile with the application stays');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000009', '77777777-7777-4777-8777-000000000010', '{}'::jsonb))->>'merged'$$), 'true', 'a removed application does not stand in the way');

select * from finish();
rollback;
