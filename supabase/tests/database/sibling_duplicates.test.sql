-- R1-M7 fix round: two children of one parent share the parent's contact, so R1-M8's duplicate search pairs them. They are two
-- people. The pair is left out of the list and the count, and a merge of it is refused (a merge has no undo). A pair that is NOT
-- owned by one account holder is still listed and still merges.
begin;
select plan(9);

create function pg_temp.val(p_sub uuid, p_aal text, p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal))::text, true);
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

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000001', 'dir@x.example'), ('55555555-5555-4555-8555-000000000001', 'p@x.example');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir');
insert into app.memberships (tenant_id, staff_user_id, role_id) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'DIR'));
insert into app.account_holders (id, tenant_id, kind, name, interim_ref, interim_verified_at) values
  ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'parent', 'Meera Rao', 'LAW-1', now());

-- Two children of one parent (1 and 2) and a third lead on the same phone that no parent owns (3). A fourth, 4, is a child of the
-- same parent on a phone of its own, and 5 shares 4's phone but is the staff's own record, so 4 and 5 are a real pair.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, phone_bidx, dob_declared, source) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-SB0001', 'Asha', 'Rao', '98xxxxxx10', 'ph-family', (current_date - interval '12 years')::date, 'parent_start'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-SB0002', 'Bram', 'Rao', '98xxxxxx10', 'ph-family', (current_date - interval '10 years')::date, 'parent_start'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-SB0003', 'Asha', 'Rao', '98xxxxxx10', 'ph-family', (current_date - interval '25 years')::date, 'web_enquiry'),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-SB0004', 'Chitra', 'Rao', '97xxxxxx44', 'ph-4', (current_date - interval '9 years')::date, 'parent_start'),
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-SB0005', 'Chitra', 'R', '97xxxxxx44', 'ph-4', (current_date - interval '25 years')::date, 'website');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver)
select '11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', ('77777777-7777-4777-8777-00000000000' || n)::uuid, 'parent', true, true, true, true from generate_series(1, 2) n;
-- Lead 4 is also this parent's child, so 4 and 5 are not a family pair (5 has no parent), and 4 is a sibling of 1 and 2 in no listing.
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver)
values ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000004', 'parent', true, true, true, true);

create function pg_temp.pairs() returns text language sql as $fn$
  select pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2',
    $$select coalesce(string_agg(right(a_ref, 2) || '-' || right(b_ref, 2), ',' order by a_ref, b_ref), 'none') from api.list_duplicate_pairs(100)$$)
$fn$;

-- The helper is read as the director would reach it: through the tenant that director belongs to.
select set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', '44444444-4444-4444-8444-000000000001', 'aal', 'aal2')::text, true);
select is(app.same_family('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002'), true, 'two profiles owned by one account holder are one family');
select is(app.same_family('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000003'), false, 'a profile no parent owns is not');
select is(app.same_family('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000001'), true, 'a profile is its own family (nobody asks it of one lead)');

select set_config('request.jwt.claims', '', true);

select is(pg_temp.pairs(), '01-03,02-03,04-05', 'the list leaves out the pair of brothers and sisters and keeps every other pair');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.duplicate_summary())::text$$), '{"open_pairs": 3, "merged_this_week": 0}', 'and the count agrees with the list');

select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002'))->>'code'$$), 'siblings', 'a merge of two children of one parent is refused');
select is((select count(*) from app.leads where duplicate_of is not null), 0::bigint, 'and nothing was merged');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000003', '77777777-7777-4777-8777-000000000001'))->>'merged'$$), 'true', 'a child and a stranger on the same phone still merge');
select is((select duplicate_of from app.leads where id = '77777777-7777-4777-8777-000000000001'), '77777777-7777-4777-8777-000000000003'::uuid, 'the merge was recorded');

select * from finish();
rollback;
