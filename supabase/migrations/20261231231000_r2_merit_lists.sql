-- R2-M8: merit lists (blueprint 7.17, one round): what the engine is given, the draft it makes, what the merit officer and the
-- director read of it, and publishing it with its waitlists. The web server runs the engine and saves the ranks with the service
-- key, so a person cannot hand in ranks of their own. A draft is published only while everything it was made from is still true.
-- app.* functions belong to the migration role and state their whole scope; api.* wrappers belong to app_owner. Nothing here
-- changes an application, its history, a seat allocation or an offer.

-- ---- what the engine is given ------------------------------------------------------------------------------------------

-- The one answer to "who is on this list and what is known of them": the inputs, the save, the stale check and the counts all
-- ask it. Documents verified, this intake and quota, this programme among the choices, a live profile; one application a
-- person, the one sent first. A category counts only with its certificate verified, pwd only with a verified disability
-- certificate, women from the gender given, defence nobody (no form field says it).
-- hash: the seats of this programme, intake and quota, then the person's facts. A change in either shows.
create function app.merit_applicants(p_programme_id uuid, p_intake_id uuid, p_quota text)
returns table (
  application_id uuid, lead_id uuid, application_number text, category text, horizontals text[], class_10 text, class_12 text,
  degree text, entrance text, born date, sent_at timestamptz, hash text
)
language sql
stable
security definer
set search_path = ''
as $$
  with seats as (
    select encode(sha256(convert_to(coalesce(string_agg(s.id::text || ':' || s.category || ':' || s.horizontal || ':' || s.sanctioned, ',' order by s.id), ''), 'utf8')), 'hex') as h
    from app.seat_matrix s
    where s.tenant_id = app.tenant_id() and s.programme_id = p_programme_id and s.intake_id = p_intake_id and s.quota = p_quota and s.deleted_at is null
  ),
  one as materialized (
    select distinct on (a.lead_id) a.id, a.lead_id, a.application_number, a.submitted_at, coalesce(l.dob_verified, l.dob_declared) as born
    from app.applications a
    join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
    where a.tenant_id = app.tenant_id() and a.intake_id = p_intake_id and a.quota = p_quota and a.deleted_at is null
      and a.status = 'docs_verified' and p_programme_id = any (a.programme_ids)
      and l.deleted_at is null and l.restricted_at is null and l.frozen_at is null and l.duplicate_of is null
    order by a.lead_id, a.submitted_at nulls last, a.application_number, a.id
  ),
  proof as (
    select d.application_id, bool_or(d.doc_type = 'category_certificate') as category, bool_or(d.doc_type = 'pwd_certificate') as pwd
    from app.documents d
    where d.tenant_id = app.tenant_id() and d.application_id in (select o.id from one o) and d.deleted_at is null
      and d.scan_status = 'clean' and d.verification_status = 'verified' and d.doc_type in ('category_certificate', 'pwd_certificate')
    group by d.application_id
  ),
  marks as (
    select r.lead_id,
      max(r.percentage::text) filter (where r.kind = 'class_10') as class_10,
      max(r.percentage::text) filter (where r.kind = 'class_12') as class_12,
      max(r.percentage::text) filter (where r.kind = 'degree') as degree
    from app.academic_records r
    where r.tenant_id = app.tenant_id() and r.lead_id in (select o.lead_id from one o) and r.deleted_at is null
    group by r.lead_id
  ),
  facts as (
    select o.id, o.lead_id, o.application_number,
      case when s.category <> 'gen' and coalesce(p.category, false) then s.category else 'gen' end as category,
      array_remove(array[case when p.pwd then 'pwd' end, case when ap.gender = 'female' then 'women' end], null) as horizontals,
      m.class_10, m.class_12, m.degree, e.score::text as entrance, o.born, o.submitted_at
    from one o
    left join proof p on p.application_id = o.id
    left join marks m on m.lead_id = o.lead_id
    left join app.applicant_sensitive s on s.lead_id = o.lead_id and s.tenant_id = app.tenant_id()
    left join app.applicants ap on ap.lead_id = o.lead_id and ap.tenant_id = app.tenant_id()
    left join app.entrance_scores e on e.application_id = o.id and e.programme_id = p_programme_id and e.tenant_id = app.tenant_id()
  )
  select f.id, f.lead_id, f.application_number, f.category, f.horizontals, f.class_10, f.class_12, f.degree, f.entrance, f.born, f.submitted_at,
    (select h from seats) || ':' || encode(sha256(convert_to(jsonb_build_array(
      f.application_number, f.category, f.horizontals, f.class_10, f.class_12, f.degree, f.entrance, f.born, extract(epoch from f.submitted_at))::text, 'utf8')), 'hex')
  from facts f
$$;

-- People of this programme, intake and quota who sent an application that is not verified yet.
create function app.merit_not_ready(p_programme_id uuid, p_intake_id uuid, p_quota text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(distinct a.lead_id)::integer
  from app.applications a
  join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
  where a.tenant_id = app.tenant_id() and a.intake_id = p_intake_id and a.quota = p_quota and a.deleted_at is null
    and a.status in ('submitted', 'fee_paid', 'under_scrutiny') and p_programme_id = any (a.programme_ids)
    and l.deleted_at is null and l.restricted_at is null and l.frozen_at is null and l.duplicate_of is null
    and not exists (select 1 from app.merit_applicants(p_programme_id, p_intake_id, p_quota) m where m.lead_id = a.lead_id)
$$;

create function app.merit_latest_rules(p_programme_id uuid, p_intake_id uuid)
returns app.merit_rules
language sql
stable
security definer
set search_path = ''
as $$
  select r.* from app.merit_rules r
  where r.tenant_id = app.tenant_id() and r.programme_id = p_programme_id and r.intake_id = p_intake_id
  order by r.version desc limit 1
$$;

-- The cells of a quota, as the engine and the list page read them.
create function app.merit_cells(p_programme_id uuid, p_intake_id uuid, p_quota text)
returns setof app.seat_matrix
language sql
stable
security definer
set search_path = ''
as $$
  select s.* from app.seat_matrix s
  where s.tenant_id = app.tenant_id() and s.programme_id = p_programme_id and s.intake_id = p_intake_id and s.quota = p_quota and s.deleted_at is null
  order by array_position(array['gen', 'ews', 'obc_ncl', 'sc', 'st'], s.category), array_position(array['none', 'pwd', 'women', 'defence'], s.horizontal)
$$;

create function app.merit_inputs_impl(p_programme_id uuid, p_intake_id uuid, p_quota text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with r as (select * from app.merit_latest_rules(p_programme_id, p_intake_id)),
  cells as (select * from app.merit_cells(p_programme_id, p_intake_id, p_quota)),
  code as (
    select case when (select version from r) is null then 'no_rules' when not exists (select 1 from cells where sanctioned > 0) then 'no_seats' else 'ok' end as c
  )
  select case when c <> 'ok' then jsonb_build_object('code', c) else jsonb_build_object(
    'code', c,
    'rule_version', (select version from r),
    'rules', (select rules from r),
    'cells', (select jsonb_agg(jsonb_build_object('id', x.id, 'category', x.category, 'horizontal', x.horizontal, 'sanctioned', x.sanctioned)
                order by array_position(array['gen', 'ews', 'obc_ncl', 'sc', 'st'], x.category), array_position(array['none', 'pwd', 'women', 'defence'], x.horizontal)) from cells x),
    'applicants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'application_id', a.application_id, 'application_number', a.application_number, 'category', a.category, 'horizontals', to_jsonb(a.horizontals),
        'class_10', a.class_10, 'class_12', a.class_12, 'degree', a.degree, 'entrance', a.entrance, 'born', a.born, 'sent_at', a.sent_at, 'hash', a.hash
      ) order by a.application_number, a.application_id)
      from app.merit_applicants(p_programme_id, p_intake_id, p_quota) a), '[]'::jsonb)) end
  from code
$$;

-- ---- the draft ----------------------------------------------------------------------------------------------------------

create function app.save_merit_draft_impl(p_actor uuid, p_programme_id uuid, p_intake_id uuid, p_quota text, p_rule_version integer, p_entries jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_code text;
  v_run uuid := gen_random_uuid();
begin
  perform set_config('app.job', 'merit_draft', true);
  if p_actor is null or p_programme_id is null
     or not (p_programme_id = any (app.merit_programmes(p_actor, 'merit.generate'))) then
    v_code := 'no_access';
  elsif p_intake_id is null or app.merit_intake(p_intake_id) is distinct from p_intake_id
     or p_quota is null or p_quota not in ('general', 'management', 'nri', 'foreign', 'supernumerary')
     or jsonb_typeof(p_entries) is distinct from 'array' then
    v_code := 'bad_input';
  elsif jsonb_array_length(p_entries) > 20000
     or exists (
       select 1 from jsonb_array_elements(p_entries) e
       where not coalesce(case when jsonb_typeof(e) = 'object' then
         e ->> 'application_id' ~* c_uuid
         and e ->> 'category' in ('gen', 'ews', 'obc_ncl', 'sc', 'st')
         and jsonb_typeof(e -> 'input_hash') = 'string'
         and case when jsonb_typeof(e -> 'parts') = 'object' then not exists (
           select 1 from jsonb_each(e -> 'parts') p
           where p.key not in ('class_10', 'class_12', 'degree', 'entrance') or jsonb_typeof(p.value) <> 'string' or (p.value #>> '{}') !~ '^[0-9]{1,6}(\.[0-9]{1,8})?$')
         end
         and (e ->> 'tied_by' is null or e ->> 'tied_by' in ('class_10', 'class_12', 'degree', 'entrance', 'older', 'applied_first', 'application_number'))
         and (e ->> 'seat_matrix_id' is null or e ->> 'seat_matrix_id' ~* c_uuid)
         and case when e ->> 'left_out' is null then
             e ->> 'rank_overall' ~ '^[1-9][0-9]{0,4}$' and e ->> 'rank_category' ~ '^[1-9][0-9]{0,4}$'
             and case when jsonb_typeof(e -> 'score') = 'number'
               then (e ->> 'score')::numeric between 0 and 100 and (e ->> 'score')::numeric = round((e ->> 'score')::numeric, 8) end
           else e ->> 'left_out' in ('no_class_10', 'no_class_12', 'no_degree', 'no_entrance', 'entrance_above_max')
             and e ->> 'rank_overall' is null and e ->> 'rank_category' is null and e ->> 'score' is null and e ->> 'seat_matrix_id' is null end
       end, false))
     or (select count(*) <> count(distinct (e ->> 'application_id')::uuid) from jsonb_array_elements(p_entries) e) then
    v_code := 'bad_input';
  end if;

  if v_code is null then
    perform app.merit_lock(p_programme_id, p_intake_id);
    if exists (select 1 from app.merit_lists l where l.tenant_id = app.tenant_id() and l.programme_id = p_programme_id and l.intake_id = p_intake_id
                 and l.quota = p_quota and l.round = 1 and l.published_at is not null) then
      v_code := 'published';
    elsif p_rule_version is distinct from (app.merit_latest_rules(p_programme_id, p_intake_id)).version
       or not exists (select 1 from app.merit_cells(p_programme_id, p_intake_id, p_quota) s where s.sanctioned > 0) then
      v_code := 'changed';
    -- The same people, each with the same hash.
    elsif exists (
      select 1
      from (select (e ->> 'application_id')::uuid as id, e ->> 'input_hash' as hash from jsonb_array_elements(p_entries) e) g
      full join app.merit_applicants(p_programme_id, p_intake_id, p_quota) a on a.application_id = g.id
      -- Somebody missing or extra has a hash on one side only.
      where g.hash is distinct from a.hash
    ) then
      v_code := 'changed';
    elsif jsonb_array_length(p_entries) = 0 then
      v_code := 'empty';
    -- Ranks 1 to n, and in each category 1 to k in the same order.
    elsif exists (
      select 1 from (
        select r.o, r.c, row_number() over (order by r.o) as n, row_number() over (partition by r.cat order by r.o) as m
        from (select (e ->> 'rank_overall')::integer as o, (e ->> 'rank_category')::integer as c, e ->> 'category' as cat
              from jsonb_array_elements(p_entries) e where e ->> 'left_out' is null) r
      ) x where x.o <> x.n or x.c <> x.m
    ) or exists (
      select 1 from jsonb_array_elements(p_entries) e
      join app.merit_applicants(p_programme_id, p_intake_id, p_quota) a on a.application_id = (e ->> 'application_id')::uuid
      where e ->> 'category' <> a.category
    ) or exists (
      -- Every seat is a cell of this list, and no cell gives more than it has.
      select 1 from (
        select (e ->> 'seat_matrix_id')::uuid as id, count(*) as taken from jsonb_array_elements(p_entries) e
        where e ->> 'seat_matrix_id' is not null group by 1
      ) t
      left join app.merit_cells(p_programme_id, p_intake_id, p_quota) s on s.id = t.id
      where s.id is null or t.taken > s.sanctioned
    ) then
      v_code := 'bad_input';
    end if;
  end if;

  if v_code is not null then
    perform app.audit_denied('merit_draft', v_code, 'merit_lists', p_programme_id::text, '{}', jsonb_build_object('by', p_actor));
    return v_code;
  end if;

  delete from app.merit_lists l
  where l.tenant_id = app.tenant_id() and l.programme_id = p_programme_id and l.intake_id = p_intake_id and l.quota = p_quota and l.round = 1
    and l.published_at is null;
  with lists as (
    insert into app.merit_lists (tenant_id, programme_id, intake_id, quota, round, category, rule_version, generated_by, run_id, created_by)
    select app.tenant_id(), p_programme_id, p_intake_id, p_quota, 1, c.category, p_rule_version, p_actor, v_run, p_actor
    from unnest(array['gen', 'ews', 'obc_ncl', 'sc', 'st']) c(category)
    returning id, category
  )
  insert into app.merit_list_entries (tenant_id, merit_list_id, application_id, rank_overall, rank_category, score, seat_matrix_id, parts, tied_by, input_hash, left_out, created_by)
  select app.tenant_id(), l.id, (e ->> 'application_id')::uuid, (e ->> 'rank_overall')::integer, (e ->> 'rank_category')::integer, (e ->> 'score')::numeric,
    (e ->> 'seat_matrix_id')::uuid, e -> 'parts', e ->> 'tied_by', e ->> 'input_hash', e ->> 'left_out', p_actor
  from jsonb_array_elements(p_entries) e
  join lists l on l.category = e ->> 'category';
  return 'saved';
end
$$;

-- Why the draft of this list cannot be published as it stands, or null: the rule, the seats, somebody who left it, a fact about
-- somebody on it, or nobody on it ranked. People who became ready since do not make it stale.
create function app.merit_stale(p_programme_id uuid, p_intake_id uuid, p_quota text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with l as (
    select x.id, x.rule_version from app.merit_lists x
    where x.tenant_id = app.tenant_id() and x.programme_id = p_programme_id and x.intake_id = p_intake_id and x.quota = p_quota and x.round = 1 and x.deleted_at is null
  ),
  diff as (
    select bool_or(a.application_id is null) as people,
      bool_or(split_part(e.input_hash, ':', 1) <> split_part(a.hash, ':', 1)) as seats,
      bool_or(e.input_hash is distinct from a.hash) as facts,
      -- Somebody deleted outright took their entry with them and left a hole in the ranks.
      count(e.rank_overall) <> coalesce(max(e.rank_overall), 0) as hole,
      count(e.rank_overall) as ranked
    from app.merit_list_entries e
    left join app.merit_applicants(p_programme_id, p_intake_id, p_quota) a on a.application_id = e.application_id
    where e.tenant_id = app.tenant_id() and e.merit_list_id in (select id from l)
  )
  select case
    when (select max(rule_version) from l) is distinct from (app.merit_latest_rules(p_programme_id, p_intake_id)).version then 'rules'
    when d.people or d.hole then 'people'
    when d.seats then 'seats'
    when d.facts then 'facts'
    -- A published list is fixed, so one with nobody ranked would close the programme's only round with no list at all.
    when d.ranked = 0 then 'unranked'
  end
  from diff d
$$;

-- ---- publish ------------------------------------------------------------------------------------------------------------

-- ponytail: a mark or a certificate changed by another transaction between the stale check and the commit is not seen; they
-- do not take the merit lock. The window is milliseconds.
create function app.publish_merit_impl(p_programme_id uuid, p_intake_id uuid, p_quota text, p_run_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_list app.merit_lists;
begin
  if not app.is_staff() or not coalesce(app.can_wide('merit.publish'), false) then
    v_code := 'no_access';
  elsif not app.mfa_ok() then
    v_code := 'mfa_required';
  end if;
  if v_code is not null then
    perform app.audit_denied('merit_publish', v_code, 'merit_lists', p_programme_id::text);
    return 'no_access';
  end if;

  perform app.merit_lock(p_programme_id, p_intake_id);
  select * into v_list from app.merit_lists l
  where l.tenant_id = app.tenant_id() and l.programme_id = p_programme_id and l.intake_id = p_intake_id and l.quota = p_quota and l.round = 1 and l.deleted_at is null
  order by l.published_at nulls last limit 1;
  v_code := case
    when v_list.id is null then 'no_draft'
    when v_list.published_at is not null then 'already'
    when v_list.run_id is distinct from p_run_id then 'changed'
    when v_list.generated_by = app.uid() then 'own_draft'
    when app.merit_stale(p_programme_id, p_intake_id, p_quota) is not null then 'stale'
  end;
  if v_code is not null then
    perform app.audit_denied('merit_publish', v_code, 'merit_lists', p_programme_id::text);
    return v_code;
  end if;

  update app.merit_lists l set published_at = now(), published_by = app.uid(), updated_at = now()
  where l.tenant_id = app.tenant_id() and l.programme_id = p_programme_id and l.intake_id = p_intake_id and l.quota = p_quota and l.round = 1 and l.deleted_at is null;

  -- General: everybody ranked without a seat, by overall rank. Each reserved category with seats: its own without one, by
  -- category rank. A person can stand on both.
  with left_over as (
    select l.category, e.application_id, e.rank_overall, e.rank_category
    from app.merit_lists l
    join app.merit_list_entries e on e.merit_list_id = l.id and e.tenant_id = l.tenant_id
    where l.tenant_id = app.tenant_id() and l.programme_id = p_programme_id and l.intake_id = p_intake_id and l.quota = p_quota and l.round = 1
      and e.left_out is null and e.seat_matrix_id is null
  ),
  waiting as (
    select 'gen' as category, w.application_id, row_number() over (order by w.rank_overall) as position from left_over w
    union all
    select w.category, w.application_id, row_number() over (partition by w.category order by w.rank_category)
    from left_over w
    where w.category <> 'gen' and exists (
      select 1 from app.merit_cells(p_programme_id, p_intake_id, p_quota) s where s.category = w.category and s.sanctioned > 0)
  )
  insert into app.waitlist_entries (tenant_id, programme_id, intake_id, quota, round, category, application_id, position, created_by)
  select app.tenant_id(), p_programme_id, p_intake_id, p_quota, 1, w.category, w.application_id, w.position, app.uid() from waiting w;
  return 'published';
end
$$;

-- ---- what the merit officer and the director read -----------------------------------------------------------------------

-- One row per programme and quota that has seats or applicants. Saving an empty quota stores cells of 0: those are no seats.
create function app.merit_home_impl(p_intake uuid, p_programmes uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with found as (
    select s.programme_id, s.quota from app.seat_matrix s
    where s.tenant_id = app.tenant_id() and s.intake_id = p_intake and s.deleted_at is null and s.sanctioned > 0 and s.programme_id = any (p_programmes)
    union
    select x.id, a.quota
    from app.applications a
    join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
    cross join lateral unnest(a.programme_ids) x(id)
    where a.tenant_id = app.tenant_id() and a.intake_id = p_intake and a.deleted_at is null and a.status in ('submitted', 'fee_paid', 'under_scrutiny', 'docs_verified')
      and x.id = any (p_programmes) and l.deleted_at is null and l.restricted_at is null and l.frozen_at is null and l.duplicate_of is null
  ),
  lists as (
    select distinct on (l.programme_id, l.quota) l.programme_id, l.quota, l.generated_at, l.generated_by, l.published_at, l.published_by
    from app.merit_lists l
    where l.tenant_id = app.tenant_id() and l.intake_id = p_intake and l.round = 1 and l.deleted_at is null
    order by l.programme_id, l.quota, l.published_at nulls last
  )
  select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
      'programme_id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name)), 'quota', f.quota,
      'seats', (select coalesce(sum(s.sanctioned), 0) from app.merit_cells(p.id, p_intake, f.quota) s),
      'ready', (select count(*) from app.merit_applicants(p.id, p_intake, f.quota)),
      'not_ready', app.merit_not_ready(p.id, p_intake, f.quota),
      'state', case when l.published_at is not null then 'published' when l.programme_id is not null then 'draft' else 'none' end,
      'generated_at', l.generated_at, 'generated_by_name', app.staff_display_name(l.generated_by),
      'published_at', l.published_at, 'published_by_name', app.staff_display_name(l.published_by),
      'rule_version', (app.merit_latest_rules(p.id, p_intake)).version,
      'ranked', n.ranked, 'seated', n.seated, 'waiting', n.ranked - n.seated
    ) order by p.name, p.id, array_position(array['general', 'management', 'nri', 'foreign', 'supernumerary'], f.quota)), '[]'::jsonb))
  from found f
  join app.programmes p on p.id = f.programme_id and p.tenant_id = app.tenant_id() and p.deleted_at is null
  left join lists l on l.programme_id = f.programme_id and l.quota = f.quota
  -- The people on its draft or published list, as the list page counts them: a profile restricted or removed since is not there.
  cross join lateral (
    select count(e.id) filter (where e.left_out is null)::integer as ranked, count(e.seat_matrix_id)::integer as seated
    from app.merit_lists m
    join app.merit_list_entries e on e.merit_list_id = m.id and e.tenant_id = m.tenant_id
    join app.applications a on a.id = e.application_id and a.tenant_id = e.tenant_id and a.deleted_at is null
    join app.leads x on x.id = a.lead_id and x.tenant_id = a.tenant_id
      and x.deleted_at is null and x.restricted_at is null and x.frozen_at is null and x.duplicate_of is null
    where m.tenant_id = app.tenant_id() and m.programme_id = f.programme_id and m.intake_id = p_intake and m.quota = f.quota and m.round = 1 and m.deleted_at is null
  ) n
$$;

-- The list page. A person whose profile is restricted, frozen, removed or merged since is not there, not even counted.
create function app.merit_list_impl(p_programme_id uuid, p_intake_id uuid, p_quota text, p_show text, p_limit integer, p_offset integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with lists as materialized (
    select l.* from app.merit_lists l
    where l.tenant_id = app.tenant_id() and l.programme_id = p_programme_id and l.intake_id = p_intake_id and l.quota = p_quota and l.round = 1 and l.deleted_at is null
  ),
  head as (select * from lists limit 1),
  entries as materialized (
    select e.*, l.category, a.application_number, a.lead_id, x.first_name, x.last_name
    from lists l
    join app.merit_list_entries e on e.merit_list_id = l.id and e.tenant_id = l.tenant_id
    join app.applications a on a.id = e.application_id and a.tenant_id = e.tenant_id and a.deleted_at is null
    join app.leads x on x.id = a.lead_id and x.tenant_id = a.tenant_id
      and x.deleted_at is null and x.restricted_at is null and x.frozen_at is null and x.duplicate_of is null
  ),
  ready as materialized (select m.application_id from app.merit_applicants(p_programme_id, p_intake_id, p_quota) m),
  shown as (
    select * from entries e
    where case p_show
      when 'all' then true
      when 'waiting' then e.left_out is null and e.seat_matrix_id is null
      when 'left_out' then e.left_out is not null
      else e.category = p_show end
  ),
  page as (
    select * from shown order by rank_overall nulls last, application_number, application_id
    limit least(greatest(coalesce(p_limit, 50), 0), 200) offset greatest(coalesce(p_offset, 0), 0)
  ),
  -- Says a category that no verified certificate proves: counted under general, and the officer is told.
  unproven as (
    select g.application_id, s.category as said from page g
    join app.applicant_sensitive s on s.lead_id = g.lead_id and s.tenant_id = app.tenant_id() and s.category <> 'gen'
    where not exists (select 1 from app.documents d where d.tenant_id = app.tenant_id() and d.application_id = g.application_id
      and d.doc_type = 'category_certificate' and d.deleted_at is null and d.scan_status = 'clean' and d.verification_status = 'verified')
  )
  select jsonb_build_object(
    'programme', (select jsonb_build_object('id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name))) from app.programmes p
                  where p.id = p_programme_id and p.tenant_id = app.tenant_id()),
    'academic_year', (select i.academic_year from app.intakes i where i.id = p_intake_id and i.tenant_id = app.tenant_id()),
    'quota', p_quota,
    'state', case when (select published_at from head) is not null then 'published' when exists (select 1 from head) then 'draft' else 'none' end,
    'run_id', (select run_id from head),
    'stale', case when exists (select 1 from head where published_at is null) then app.merit_stale(p_programme_id, p_intake_id, p_quota) end,
    'own_draft', coalesce((select generated_by = app.uid() from head), false),
    'rule_version', (select rule_version from head),
    'latest_rule_version', (app.merit_latest_rules(p_programme_id, p_intake_id)).version,
    'rules', (select r.rules from app.merit_rules r, head h
              where r.tenant_id = app.tenant_id() and r.programme_id = p_programme_id and r.intake_id = p_intake_id and r.version = h.rule_version),
    'generated_at', (select generated_at from head), 'generated_by_name', (select app.staff_display_name(generated_by) from head),
    'published_at', (select published_at from head), 'published_by_name', (select app.staff_display_name(published_by) from head),
    -- Seats of the cells as they are now, and how many this list gives from each.
    'cells', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'category', s.category, 'horizontal', s.horizontal, 'sanctioned', s.sanctioned,
        'given', (select count(*) from app.merit_list_entries e join lists l on l.id = e.merit_list_id where e.seat_matrix_id = s.id))
        order by array_position(array['gen', 'ews', 'obc_ncl', 'sc', 'st'], s.category), array_position(array['none', 'pwd', 'women', 'defence'], s.horizontal))
      from app.merit_cells(p_programme_id, p_intake_id, p_quota) s), '[]'::jsonb),
    'counts', jsonb_build_object(
      'ranked', (select count(*) from entries where left_out is null),
      'seated', (select count(*) from entries where seat_matrix_id is not null),
      'waiting', (select count(*) from entries where left_out is null and seat_matrix_id is null),
      'left_out', (select count(*) from entries where left_out is not null),
      'new_since', (select count(*) from ready r where not exists (select 1 from entries e where e.application_id = r.application_id)),
      'not_ready', app.merit_not_ready(p_programme_id, p_intake_id, p_quota)),
    'total', (select count(*) from shown),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'application_id', g.application_id, 'application_number', g.application_number, 'first_name', g.first_name, 'last_name', g.last_name,
        'category', g.category, 'rank_overall', g.rank_overall, 'rank_category', g.rank_category, 'score', g.score, 'parts', g.parts, 'tied_by', g.tied_by,
        'seat', (select jsonb_build_object('category', s.category, 'horizontal', s.horizontal) from app.seat_matrix s where s.id = g.seat_matrix_id and s.tenant_id = app.tenant_id()),
        'left_out', g.left_out, 'unproven', exists (select 1 from unproven u where u.application_id = g.application_id),
        'said', (select u.said from unproven u where u.application_id = g.application_id limit 1)
      ) order by g.rank_overall nulls last, g.application_number, g.application_id)
      from page g), '[]'::jsonb))
$$;

revoke all on function app.merit_applicants(uuid, uuid, text), app.merit_not_ready(uuid, uuid, text), app.merit_latest_rules(uuid, uuid),
  app.merit_cells(uuid, uuid, text), app.merit_inputs_impl(uuid, uuid, text), app.save_merit_draft_impl(uuid, uuid, uuid, text, integer, jsonb),
  app.merit_stale(uuid, uuid, text), app.publish_merit_impl(uuid, uuid, text, uuid), app.merit_home_impl(uuid, uuid[]),
  app.merit_list_impl(uuid, uuid, text, text, integer, integer) from public;
grant execute on function app.merit_inputs_impl(uuid, uuid, text), app.save_merit_draft_impl(uuid, uuid, uuid, text, integer, jsonb),
  app.publish_merit_impl(uuid, uuid, text, uuid), app.merit_home_impl(uuid, uuid[]), app.merit_list_impl(uuid, uuid, text, text, integer, integer),
  app.merit_stale(uuid, uuid, text) to app_owner;

-- ---- the functions a person or the server calls --------------------------------------------------------------------------

create function api.merit_inputs(p_programme_id uuid, p_intake_id uuid, p_quota text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.merit_refusal(coalesce(p_programme_id = any (app.merit_programmes(app.uid(), 'merit.generate')), false));
  v jsonb;
begin
  if v_code is null and (p_intake_id is null or app.merit_intake(p_intake_id) is distinct from p_intake_id
       or coalesce(p_quota, '') not in ('general', 'management', 'nri', 'foreign', 'supernumerary')) then
    v_code := 'no_access';
  end if;
  if v_code is not null then
    perform app.audit_denied('merit_inputs', v_code, 'applications', p_programme_id::text);
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  v := app.merit_inputs_impl(p_programme_id, p_intake_id, p_quota);
  if v ? 'applicants' then
    perform app.audit_event('privileged_read', 'applications', null, array['application_number', 'category', 'gender', 'percentage', 'dob_verified', 'score'], null,
      jsonb_build_object('kind', 'merit_inputs', 'count', jsonb_array_length(v -> 'applicants')));
  end if;
  return jsonb_build_object('granted', true) || v;
end
$$;

create function api.svc_save_merit_draft(p_actor uuid, p_programme_id uuid, p_intake_id uuid, p_quota text, p_rule_version integer, p_entries jsonb)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select jsonb_build_object('status', app.save_merit_draft_impl(p_actor, p_programme_id, p_intake_id, p_quota, p_rule_version, p_entries)) $$;

create function api.merit_home(p_intake_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_publish boolean := app.can_wide('merit.publish');
  v_generate uuid[] := app.merit_programmes(app.uid(), 'merit.generate');
  v_intake uuid := app.merit_intake(p_intake_id);
  v_code text := app.merit_refusal(v_publish or cardinality(v_generate) > 0);
begin
  if v_code is null and p_intake_id is not null and v_intake is null then
    v_code := 'no_access';
  end if;
  if v_code is not null then
    perform app.audit_denied('merit_home', v_code, 'merit_lists');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  if v_publish then
    v_generate := array(select p.id from app.programmes p where p.tenant_id = app.tenant_id() and p.deleted_at is null);
  end if;
  return jsonb_build_object('granted', true, 'code', 'ok', 'intakes', app.merit_intakes(), 'intake_id', v_intake)
    || app.merit_home_impl(v_intake, v_generate);
end
$$;

-- For the number in the menu: drafts this person could publish. Anybody else reads 0, which says nothing.
create function api.merit_waiting()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case when app.merit_refusal(app.can_wide('merit.publish')) is null then (
    -- Once for each draft, not for each of its five rows.
    with d as materialized (
      select distinct l.programme_id, l.intake_id, l.quota from app.merit_lists l
      where l.tenant_id = app.tenant_id() and l.published_at is null and l.deleted_at is null and l.generated_by is distinct from app.uid()
    )
    select count(*)::integer from d where app.merit_stale(d.programme_id, d.intake_id, d.quota) is null) else 0 end
$$;

create function api.merit_list(p_programme_id uuid, p_intake_id uuid, p_quota text, p_show text default 'all', p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.merit_refusal(app.can_wide('merit.publish')
    or coalesce(p_programme_id = any (app.merit_programmes(app.uid(), 'merit.generate')), false));
  v jsonb;
begin
  if v_code is null and (p_intake_id is null or app.merit_intake(p_intake_id) is distinct from p_intake_id
       or coalesce(p_quota, '') not in ('general', 'management', 'nri', 'foreign', 'supernumerary')
       or coalesce(p_show, '') not in ('all', 'gen', 'ews', 'obc_ncl', 'sc', 'st', 'waiting', 'left_out')
       or not exists (select 1 from app.programmes p where p.id = p_programme_id and p.tenant_id = app.tenant_id() and p.deleted_at is null)) then
    v_code := 'no_access';
  end if;
  if v_code is not null then
    perform app.audit_denied('merit_list', v_code, 'merit_lists', p_programme_id::text);
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  v := app.merit_list_impl(p_programme_id, p_intake_id, p_quota, p_show, p_limit, p_offset);
  perform app.audit_event('privileged_read', 'merit_list_entries', null, array['application_number', 'first_name', 'last_name', 'category', 'score'], null,
    jsonb_build_object('kind', 'merit_list', 'count', jsonb_array_length(v -> 'rows')));
  return jsonb_build_object('granted', true, 'code', 'ok') || v;
end
$$;

create function api.publish_merit_list(p_programme_id uuid, p_intake_id uuid, p_quota text, p_run_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select jsonb_build_object('status', app.publish_merit_impl(p_programme_id, p_intake_id, p_quota, p_run_id)) $$;

alter function api.merit_inputs(uuid, uuid, text) owner to app_owner;
alter function api.svc_save_merit_draft(uuid, uuid, uuid, text, integer, jsonb) owner to app_owner;
alter function api.merit_home(uuid) owner to app_owner;
alter function api.merit_waiting() owner to app_owner;
alter function api.merit_list(uuid, uuid, text, text, integer, integer) owner to app_owner;
alter function api.publish_merit_list(uuid, uuid, text, uuid) owner to app_owner;
revoke all on function api.merit_inputs(uuid, uuid, text), api.svc_save_merit_draft(uuid, uuid, uuid, text, integer, jsonb), api.merit_home(uuid),
  api.merit_waiting(), api.merit_list(uuid, uuid, text, text, integer, integer), api.publish_merit_list(uuid, uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function api.merit_inputs(uuid, uuid, text), api.merit_home(uuid), api.merit_waiting(),
  api.merit_list(uuid, uuid, text, text, integer, integer), api.publish_merit_list(uuid, uuid, text, uuid) to authenticated;
grant execute on function api.svc_save_merit_draft(uuid, uuid, uuid, text, integer, jsonb) to service_role;
