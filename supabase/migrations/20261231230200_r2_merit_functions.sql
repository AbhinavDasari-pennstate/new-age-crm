-- R2-M8: seats, merit rules and entrance scores (blueprint 7.17, 7.18). app.* functions belong to the migration role and state
-- their whole scope; api.* wrappers belong to app_owner. A refusal returns a code and writes an access_denied row. Seats and
-- rules: seat_matrix.manage. Score files: merit.generate, through the web server only. How many seats of a category are taken
-- is told to the merit officer and the director and to nobody else.

-- ---- shared ------------------------------------------------------------------------------------------------------------

-- The live programmes this staff member reaches with a permission: all of them with a wide grant, the membership's with G.
-- Takes the person, so the service functions can ask about the one who is acting.
create function app.merit_programmes(p_staff uuid, p_perm text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct p.id), '{}'::uuid[])
  from app.staff_users su
  join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
  join app.role_permissions rp on rp.role_id = m.role_id
  join app.permissions x on x.id = rp.permission_id
  join app.programmes p on p.tenant_id = su.tenant_id and p.deleted_at is null
    and (rp.scope in ('A', 'Y') or (rp.scope = 'G' and p.id = any (m.programme_ids)))
  where su.id = p_staff and su.status = 'active' and su.deleted_at is null and su.tenant_id = app.tenant_id()
    and x.code = p_perm and not rp.limited
    and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
$$;

-- Saving seats or rules, importing scores, and (T3) saving and publishing a list of one programme and intake take this lock.
create function app.merit_lock(p_programme_id uuid, p_intake_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$ select pg_advisory_xact_lock(hashtextextended('merit:' || p_programme_id::text || ':' || p_intake_id::text, 0)) $$;

create function app.merit_intakes()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'academic_year', i.academic_year, 'opens_on', i.opens_on, 'closes_on', i.closes_on)
    order by i.opens_on desc nulls last, i.id), '[]'::jsonb)
  from app.intakes i where i.tenant_id = app.tenant_id() and i.deleted_at is null
$$;

-- The one asked for, if it is there; with none asked for, the one that opened last.
create function app.merit_intake(p_intake_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select i.id from app.intakes i
  where i.tenant_id = app.tenant_id() and i.deleted_at is null and (p_intake_id is null or i.id = p_intake_id)
  order by (i.opens_on <= current_date) desc nulls last, i.opens_on desc nulls last, i.id
  limit 1
$$;

-- Seats a published list has given from one cell of the seat matrix.
create function app.merit_filled(p_cell uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from app.merit_list_entries e
  join app.merit_lists l on l.id = e.merit_list_id and l.tenant_id = e.tenant_id
  where e.seat_matrix_id = p_cell and e.tenant_id = app.tenant_id() and l.published_at is not null and l.deleted_at is null
$$;

-- Why the caller may not read, or null. p_allowed is what their permissions already say.
create function app.merit_refusal(p_allowed boolean)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when not app.is_staff() or p_allowed is not true then 'no_access' when not app.mfa_ok() then 'mfa_required' end
$$;

-- ---- seats -------------------------------------------------------------------------------------------------------------

-- The director and the merit officer read filled and remaining for each cell; somebody who only keeps seats reads the cells
-- as entered and one total a programme; a college-wide aggregate reader reads the totals and no cell at all.
create function app.seat_matrix_impl(p_intake uuid, p_manage uuid[], p_generate uuid[], p_publish boolean, p_aggregate boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with cells as materialized (
    select s.*, app.merit_filled(s.id) as filled
    from app.seat_matrix s
    where s.tenant_id = app.tenant_id() and s.intake_id = p_intake and s.deleted_at is null
  ),
  progs as (
    select p.id, p.name, p.name_hi, p.id = any (p_manage) as can_manage, p_publish or p.id = any (p_generate) as detail
    from app.programmes p
    where p.tenant_id = app.tenant_id() and p.deleted_at is null and (p_aggregate or p.id = any (p_manage) or p.id = any (p_generate) or p_publish)
  )
  select jsonb_build_object('programmes', coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name)), 'can_manage', p.can_manage, 'detail', p.detail,
      'total', t.total, 'filled', t.filled, 'remaining', t.total - t.filled)
    || case when p.can_manage or p.detail then jsonb_build_object('quotas', coalesce((
         select jsonb_agg(jsonb_build_object(
           'quota', q.quota,
           'published_at', (select max(l.published_at) from app.merit_lists l
                            where l.tenant_id = app.tenant_id() and l.programme_id = p.id and l.intake_id = p_intake and l.quota = q.quota and l.deleted_at is null),
           'cells', (select jsonb_agg(
                       jsonb_build_object('id', c.id, 'category', c.category, 'horizontal', c.horizontal, 'sanctioned', c.sanctioned)
                       || case when p.detail then jsonb_build_object('filled', c.filled, 'remaining', c.sanctioned - c.filled) else '{}'::jsonb end
                       order by array_position(array['gen', 'ews', 'obc_ncl', 'sc', 'st'], c.category), array_position(array['none', 'pwd', 'women', 'defence'], c.horizontal))
                     from cells c where c.programme_id = p.id and c.quota = q.quota))
           order by array_position(array['general', 'management', 'nri', 'foreign', 'supernumerary'], q.quota))
         from (select distinct c.quota from cells c where c.programme_id = p.id) q), '[]'::jsonb))
       else '{}'::jsonb end
    order by p.name, p.id), '[]'::jsonb))
  from progs p
  cross join lateral (
    select coalesce(sum(c.sanctioned), 0)::integer as total, coalesce(sum(c.filled), 0)::integer as filled from cells c where c.programme_id = p.id
  ) t
$$;

create function app.save_seats_impl(p_programme_id uuid, p_intake_id uuid, p_quota text, p_cells jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_detail boolean;
begin
  if not app.is_staff() or p_programme_id is null or not (p_programme_id = any (app.merit_programmes(app.uid(), 'seat_matrix.manage'))) then
    v_code := 'no_access';
  elsif not app.mfa_ok() then
    v_code := 'mfa_required';
  end if;
  if v_code is not null then
    perform app.audit_denied('seats', v_code, 'seat_matrix', p_programme_id::text);
    return 'no_access';
  end if;

  if p_quota is null or p_quota not in ('general', 'management', 'nri', 'foreign', 'supernumerary')
     or app.merit_intake(p_intake_id) is distinct from p_intake_id or p_intake_id is null
     or jsonb_typeof(p_cells) is distinct from 'array' then
    v_code := 'bad_input';
  elsif jsonb_array_length(p_cells) not between 1 and 20
     or exists (
       select 1 from jsonb_array_elements(p_cells) e
       where not coalesce(
         jsonb_typeof(e) = 'object'
         and e ->> 'category' in ('gen', 'ews', 'obc_ncl', 'sc', 'st')
         and e ->> 'horizontal' in ('none', 'pwd', 'women', 'defence')
         and case when jsonb_typeof(e -> 'sanctioned') = 'number'
               then (e ->> 'sanctioned')::numeric between 0 and 10000 and (e ->> 'sanctioned')::numeric = trunc((e ->> 'sanctioned')::numeric) end,
         false))
     or (select count(*) <> count(distinct (e ->> 'category', e ->> 'horizontal')) from jsonb_array_elements(p_cells) e) then
    v_code := 'bad_input';
  end if;

  if v_code is null then
    perform app.merit_lock(p_programme_id, p_intake_id);
    v_detail := app.can_wide('merit.publish') or p_programme_id = any (app.merit_programmes(app.uid(), 'merit.generate'));
    -- Fewer than a published list has given. Somebody who may not read what is taken could find it by trying smaller and
    -- smaller numbers, so once a list of this quota is published they may only add seats.
    if exists (
      select 1
      from jsonb_array_elements(p_cells) e
      join app.seat_matrix s on s.tenant_id = app.tenant_id() and s.programme_id = p_programme_id and s.intake_id = p_intake_id and s.quota = p_quota
        and s.category = e ->> 'category' and s.horizontal = e ->> 'horizontal' and s.deleted_at is null
      where (e ->> 'sanctioned')::numeric < app.merit_filled(s.id)
        or (not v_detail and (e ->> 'sanctioned')::numeric < s.sanctioned and exists (
          select 1 from app.merit_lists l where l.tenant_id = app.tenant_id() and l.programme_id = p_programme_id and l.intake_id = p_intake_id
            and l.quota = p_quota and l.published_at is not null and l.deleted_at is null))
    ) then
      v_code := 'below_filled';
    end if;
  end if;

  if v_code is not null then
    perform app.audit_denied('seats', v_code, 'seat_matrix', p_programme_id::text);
    return v_code;
  end if;

  insert into app.seat_matrix as s (tenant_id, programme_id, intake_id, category, horizontal, quota, sanctioned, created_by)
  select app.tenant_id(), p_programme_id, p_intake_id, e ->> 'category', e ->> 'horizontal', p_quota, (e ->> 'sanctioned')::integer, app.uid()
  from jsonb_array_elements(p_cells) e
  on conflict (intake_id, programme_id, category, horizontal, quota) do update
    set sanctioned = excluded.sanctioned, deleted_at = null, updated_at = now()
    where s.sanctioned is distinct from excluded.sanctioned or s.deleted_at is not null;
  return 'saved';
end
$$;

-- ---- rules -------------------------------------------------------------------------------------------------------------

-- One code for each fault in a rules document, or null. The TypeScript engine answers the same codes.
create function app.merit_rules_problem(p jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_parts constant text[] := array['class_10', 'class_12', 'degree', 'entrance'];
  v_cats constant text[] := array['gen', 'ews', 'obc_ncl', 'sc', 'st'];
  v_uses_entrance boolean;
begin
  if jsonb_typeof(p) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p) k where k not in ('weights', 'entrance_out_of', 'tie_breaks', 'conversions'))
     or jsonb_typeof(p -> 'weights') is distinct from 'object'
     or jsonb_typeof(p -> 'tie_breaks') is distinct from 'array'
     or jsonb_typeof(p -> 'conversions') is distinct from 'array' then
    return 'bad_shape';
  end if;
  if exists (
    select 1 from jsonb_each(p -> 'weights') w
    where w.key <> all (v_parts) or not coalesce(case when jsonb_typeof(w.value) = 'number'
      then (w.value)::numeric between 1 and 100 and (w.value)::numeric = trunc((w.value)::numeric) end, false)
  ) then
    return 'bad_weight';
  end if;
  if coalesce((select sum((w.value)::numeric) from jsonb_each(p -> 'weights') w), 0) <> 100 then
    return 'weights_sum';
  end if;
  if exists (select 1 from jsonb_array_elements(p -> 'tie_breaks') t
             where jsonb_typeof(t) <> 'string' or (t #>> '{}') not in ('class_10', 'class_12', 'degree', 'entrance', 'older', 'applied_first'))
     or (select count(*) <> count(distinct t) from jsonb_array_elements(p -> 'tie_breaks') t) then
    return 'tie_breaks';
  end if;
  v_uses_entrance := (p -> 'weights') ? 'entrance' or (p -> 'tie_breaks') ? 'entrance';
  if v_uses_entrance <> (p ? 'entrance_out_of') or (p ? 'entrance_out_of' and not coalesce(
       case when jsonb_typeof(p -> 'entrance_out_of') = 'number' then (p ->> 'entrance_out_of')::numeric > 0 and (p ->> 'entrance_out_of')::numeric <= 100000 end, false)) then
    return 'entrance_out_of';
  end if;
  if jsonb_array_length(p -> 'conversions') > 12
     or exists (
       select 1 from jsonb_array_elements(p -> 'conversions') c
       where not coalesce(case when jsonb_typeof(c) = 'object' then
         (select count(*) from jsonb_object_keys(c)) = 2
         and jsonb_typeof(c -> 'from') = 'string' and jsonb_typeof(c -> 'to') = 'string'
         and (((c ->> 'from') = any (v_cats) and c ->> 'from' <> 'gen' and (c ->> 'to') = any (v_cats) and c ->> 'to' <> c ->> 'from')
           or (c ->> 'from' in ('pwd', 'women', 'defence') and c ->> 'to' = 'same'))
       end, false))
     -- One row a category: a second row for it could never move a seat, as the first takes all that are left over.
     or (select count(*) <> count(distinct c ->> 'from') from jsonb_array_elements(p -> 'conversions') c) then
    return 'conversions';
  end if;
  return null;
end
$$;

create function app.merit_rules_impl(p_programme_id uuid, p_intake_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with v as (
    select r.version, jsonb_build_object('version', r.version, 'rules', r.rules, 'saved_at', r.created_at, 'saved_by_name', app.staff_display_name(r.created_by)) as j
    from app.merit_rules r
    where r.tenant_id = app.tenant_id() and r.programme_id = p_programme_id and r.intake_id = p_intake_id
  )
  select jsonb_build_object(
    'programme', (select jsonb_build_object('id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name))) from app.programmes p
                  where p.id = p_programme_id and p.tenant_id = app.tenant_id()),
    'academic_year', (select i.academic_year from app.intakes i where i.id = p_intake_id and i.tenant_id = app.tenant_id()),
    'latest', (select j from v order by version desc limit 1),
    'versions', coalesce((select jsonb_agg(j order by version desc) from v), '[]'::jsonb))
$$;

create function app.save_merit_rules_impl(p_programme_id uuid, p_intake_id uuid, p_rules jsonb, p_expected_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_problem text;
  v_latest app.merit_rules;
begin
  if not app.is_staff() or p_programme_id is null or not (p_programme_id = any (app.merit_programmes(app.uid(), 'seat_matrix.manage')))
     or p_intake_id is null or app.merit_intake(p_intake_id) is distinct from p_intake_id then
    v_code := 'no_access';
  elsif not app.mfa_ok() then
    v_code := 'mfa_required';
  end if;
  if v_code is not null then
    perform app.audit_denied('merit_rules', v_code, 'merit_rules', p_programme_id::text);
    return jsonb_build_object('status', 'no_access');
  end if;
  v_problem := app.merit_rules_problem(p_rules);
  if p_rules is null then
    v_problem := 'bad_shape';
  end if;
  if v_problem is not null then
    perform app.audit_denied('merit_rules', v_problem, 'merit_rules', p_programme_id::text);
    return jsonb_build_object('status', 'bad_rules', 'problem', v_problem);
  end if;
  perform app.merit_lock(p_programme_id, p_intake_id);
  select * into v_latest from app.merit_rules r
  where r.tenant_id = app.tenant_id() and r.programme_id = p_programme_id and r.intake_id = p_intake_id
  order by r.version desc limit 1;
  if v_latest.rules = p_rules then
    return jsonb_build_object('status', 'same', 'version', v_latest.version);
  end if;
  if coalesce(p_expected_version, 0) <> coalesce(v_latest.version, 0) then
    perform app.audit_denied('merit_rules', 'changed', 'merit_rules', p_programme_id::text);
    return jsonb_build_object('status', 'changed');
  end if;
  insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules, created_by)
  values (app.tenant_id(), p_programme_id, p_intake_id, coalesce(v_latest.version, 0) + 1, p_rules, app.uid());
  return jsonb_build_object('status', 'saved', 'version', coalesce(v_latest.version, 0) + 1);
end
$$;

-- ---- entrance scores ---------------------------------------------------------------------------------------------------

-- Who a score file may name: sent, not withdrawn or rejected, this intake, one of these programmes, a live profile.
create function app.merit_candidates(p_intake_id uuid, p_programme_ids uuid[])
returns table (application_id uuid, lead_id uuid, application_number text, programme_ids uuid[])
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.lead_id, a.application_number,
    array(select x.id from unnest(a.programme_ids) with ordinality x(id, n) where x.id = any (p_programme_ids) order by x.n)
  from app.applications a
  join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
  where a.tenant_id = app.tenant_id() and a.intake_id = p_intake_id and a.deleted_at is null
    and a.status not in ('draft', 'withdrawn', 'rejected') and a.programme_ids && p_programme_ids
    and l.deleted_at is null and l.restricted_at is null and l.frozen_at is null and l.duplicate_of is null
$$;

-- The roll number leaves as the ciphertext; the web server opens it. api.score_candidates writes the privileged_read row.
create function app.score_candidates_impl(p_intake_id uuid, p_programme_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('candidates', coalesce(jsonb_agg(jsonb_build_object(
      'application_id', c.application_id, 'lead_id', c.lead_id, 'application_number', c.application_number, 'programme_ids', to_jsonb(c.programme_ids),
      'roll_enc', (select to_jsonb(r.roll_number_enc) from app.academic_records r
                   where r.lead_id = c.lead_id and r.tenant_id = app.tenant_id() and r.kind = 'test' and r.deleted_at is null and r.roll_number_enc is not null
                   order by r.updated_at desc limit 1)
    ) order by c.application_id), '[]'::jsonb))
  from app.merit_candidates(p_intake_id, p_programme_ids) c;
$$;

create function app.import_scores_impl(
  p_actor uuid, p_intake_id uuid, p_programme_ids uuid[], p_label text, p_expected_sha256 text, p_sha256 text, p_heading text,
  p_rows_total integer, p_scores jsonb, p_counts jsonb, p_errors jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_prog uuid;
  v_import uuid;
  v_matched integer;
  v_label text := btrim(coalesce(p_label, ''), E' \t\r\n');
begin
  perform set_config('app.job', 'score_import', true);
  if p_actor is null or coalesce(cardinality(p_programme_ids), 0) = 0
     or not coalesce(p_programme_ids <@ app.merit_programmes(p_actor, 'merit.generate'), false) then
    v_code := 'no_access';
  elsif coalesce(p_expected_sha256, '') !~* '^[0-9a-f]{64}$' or coalesce(p_sha256, '') !~* '^[0-9a-f]{64}$' then
    v_code := 'bad_input';
  elsif lower(p_expected_sha256) <> lower(p_sha256) then
    v_code := 'checksum';
  elsif p_intake_id is null or app.merit_intake(p_intake_id) is distinct from p_intake_id
     or length(v_label) not between 1 and 80 or coalesce(length(p_heading), 0) not between 1 and 120
     or coalesce(p_rows_total, -1) not between 0 and 20000
     or jsonb_typeof(p_scores) is distinct from 'array' or jsonb_typeof(p_counts) is distinct from 'object'
     or jsonb_typeof(p_errors) is distinct from 'array' then
    v_code := 'bad_input';
  elsif jsonb_array_length(p_scores) > 20000 or jsonb_array_length(p_errors) > 500
     or exists (
       select 1 from jsonb_array_elements(p_scores) s
       where not coalesce(
         jsonb_typeof(s) = 'object' and s ->> 'application_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         and case when jsonb_typeof(s -> 'score') = 'number'
               then (s ->> 'score')::numeric between 0 and 100000 and (s ->> 'score')::numeric = round((s ->> 'score')::numeric, 8) end,
         false))
     -- Counts and row errors hold words and numbers only, so that nothing about a person can be kept in them.
     or exists (select 1 from jsonb_each(p_counts) c where c.key !~ '^[a-z_]{1,40}$' or jsonb_typeof(c.value) <> 'number')
     or exists (
       select 1 from jsonb_array_elements(p_errors) e
       where not coalesce(case when jsonb_typeof(e) = 'object' then
         (select count(*) from jsonb_object_keys(e)) = 2 and jsonb_typeof(e -> 'row') = 'number'
         and e ->> 'reason' in ('not_found', 'no_score', 'twice', 'ambiguous') end, false)) then
    v_code := 'bad_input';
  end if;

  if v_code is null then
    -- In one order, so two imports cannot lock each other out.
    for v_prog in select x from unnest(p_programme_ids) x order by x loop
      perform app.merit_lock(v_prog, p_intake_id);
    end loop;
    if exists (
      select 1 from jsonb_array_elements(p_scores) s
      left join app.merit_candidates(p_intake_id, p_programme_ids) c on c.application_id = (s ->> 'application_id')::uuid
      where c.application_id is null
    ) or (select count(*) <> count(distinct (s ->> 'application_id')::uuid) from jsonb_array_elements(p_scores) s) then
      v_code := 'bad_input';
    elsif jsonb_array_length(p_scores) = 0 then
      v_code := 'nothing_matched';
    end if;
  end if;

  if v_code is not null then
    perform app.audit_denied('score_import', v_code, 'score_imports', null, '{}', jsonb_build_object('by', p_actor));
    return jsonb_build_object('status', v_code);
  end if;

  v_matched := jsonb_array_length(p_scores);
  insert into app.score_imports (tenant_id, intake_id, programme_ids, label, sha256, heading, rows_total, matched, counts, errors, created_by)
  values (app.tenant_id(), p_intake_id, p_programme_ids, v_label, lower(p_sha256), p_heading, p_rows_total, v_matched, p_counts, p_errors, p_actor)
  returning id into v_import;
  insert into app.entrance_scores (tenant_id, application_id, programme_id, score, import_id, created_by)
  select app.tenant_id(), c.application_id, x.programme_id, (s ->> 'score')::numeric, v_import, p_actor
  from jsonb_array_elements(p_scores) s
  join app.merit_candidates(p_intake_id, p_programme_ids) c on c.application_id = (s ->> 'application_id')::uuid
  cross join lateral unnest(c.programme_ids) x(programme_id)
  on conflict (application_id, programme_id) do update set score = excluded.score, import_id = excluded.import_id, updated_at = now();
  return jsonb_build_object('status', 'imported', 'import_id', v_import, 'matched', v_matched);
end
$$;

create function app.score_imports_impl(p_intake uuid, p_generate uuid[], p_publish boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  -- ponytail: the newest 200 of an intake; page them when a college gets there.
  with found as (
    select i.* from app.score_imports i
    where i.tenant_id = app.tenant_id() and i.intake_id = p_intake and (p_publish or i.programme_ids && p_generate)
    order by i.created_at desc, i.id limit 200
  ),
  names as (
    select p.id, jsonb_build_object('id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name))) as j, p.name
    from app.programmes p where p.tenant_id = app.tenant_id() and p.deleted_at is null
  )
  select jsonb_build_object(
    'programmes', coalesce((select jsonb_agg(j order by name, id) from names where p_publish or id = any (p_generate)), '[]'::jsonb),
    'imports', coalesce((select jsonb_agg(jsonb_build_object(
        'id', f.id, 'label', f.label, 'sha256', f.sha256, 'heading', f.heading, 'rows_total', f.rows_total, 'matched', f.matched,
        'counts', f.counts, 'errors', f.errors, 'at', f.created_at, 'by_name', app.staff_display_name(f.created_by),
        'programmes', coalesce((select jsonb_agg(n.j order by n.name, n.id) from names n where n.id = any (f.programme_ids)), '[]'::jsonb)
      ) order by f.created_at desc, f.id) from found f), '[]'::jsonb))
$$;

revoke all on function app.merit_programmes(uuid, text), app.merit_lock(uuid, uuid), app.merit_intakes(), app.merit_intake(uuid), app.merit_filled(uuid),
  app.merit_refusal(boolean), app.seat_matrix_impl(uuid, uuid[], uuid[], boolean, boolean), app.save_seats_impl(uuid, uuid, text, jsonb),
  app.merit_rules_problem(jsonb), app.merit_rules_impl(uuid, uuid), app.save_merit_rules_impl(uuid, uuid, jsonb, integer), app.merit_candidates(uuid, uuid[]),
  app.score_candidates_impl(uuid, uuid[]), app.import_scores_impl(uuid, uuid, uuid[], text, text, text, text, integer, jsonb, jsonb, jsonb),
  app.score_imports_impl(uuid, uuid[], boolean) from public;
grant execute on function app.merit_programmes(uuid, text), app.merit_intakes(), app.merit_intake(uuid), app.merit_refusal(boolean),
  app.seat_matrix_impl(uuid, uuid[], uuid[], boolean, boolean), app.save_seats_impl(uuid, uuid, text, jsonb), app.merit_rules_impl(uuid, uuid),
  app.save_merit_rules_impl(uuid, uuid, jsonb, integer), app.score_candidates_impl(uuid, uuid[]),
  app.import_scores_impl(uuid, uuid, uuid[], text, text, text, text, integer, jsonb, jsonb, jsonb), app.score_imports_impl(uuid, uuid[], boolean) to app_owner;

-- ---- the functions a person or the server calls --------------------------------------------------------------------------

create function api.seat_matrix(p_intake_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_manage uuid[] := app.merit_programmes(app.uid(), 'seat_matrix.manage');
  v_generate uuid[] := app.merit_programmes(app.uid(), 'merit.generate');
  v_publish boolean := app.can_wide('merit.publish');
  v_aggregate boolean := app.can_wide('report.aggregate');
  v_intake uuid := app.merit_intake(p_intake_id);
  v_code text := app.merit_refusal(v_publish or v_aggregate or cardinality(v_manage) > 0 or cardinality(v_generate) > 0);
begin
  if v_code is null and p_intake_id is not null and v_intake is null then
    v_code := 'no_access';
  end if;
  if v_code is not null then
    perform app.audit_denied('seat_matrix', v_code, 'seat_matrix');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  return jsonb_build_object('granted', true, 'code', 'ok', 'intakes', app.merit_intakes(), 'intake_id', v_intake)
    || app.seat_matrix_impl(v_intake, v_manage, v_generate, v_publish, v_aggregate);
end
$$;

create function api.save_seats(p_programme_id uuid, p_intake_id uuid, p_quota text, p_cells jsonb)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select jsonb_build_object('status', app.save_seats_impl(p_programme_id, p_intake_id, p_quota, p_cells)) $$;

create function api.merit_rules(p_programme_id uuid, p_intake_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.merit_refusal(app.can_wide('merit.publish')
    or coalesce(p_programme_id = any (app.merit_programmes(app.uid(), 'seat_matrix.manage') || app.merit_programmes(app.uid(), 'merit.generate')), false));
begin
  if v_code is null and (p_intake_id is null or app.merit_intake(p_intake_id) is distinct from p_intake_id) then
    v_code := 'no_access';
  end if;
  if v_code is not null then
    perform app.audit_denied('merit_rules', v_code, 'merit_rules', p_programme_id::text);
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  return jsonb_build_object('granted', true, 'code', 'ok') || app.merit_rules_impl(p_programme_id, p_intake_id);
end
$$;

create function api.save_merit_rules(p_programme_id uuid, p_intake_id uuid, p_rules jsonb, p_expected_version integer)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.save_merit_rules_impl(p_programme_id, p_intake_id, p_rules, p_expected_version) $$;

create function api.score_candidates(p_intake_id uuid, p_programme_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.merit_refusal(coalesce(cardinality(p_programme_ids), 0) > 0
    and coalesce(p_programme_ids <@ app.merit_programmes(app.uid(), 'merit.generate'), false));
  v jsonb;
begin
  if v_code is null and (p_intake_id is null or app.merit_intake(p_intake_id) is distinct from p_intake_id) then
    v_code := 'no_access';
  end if;
  if v_code is not null then
    perform app.audit_denied('score_candidates', v_code, 'applications');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  v := app.score_candidates_impl(p_intake_id, p_programme_ids);
  perform app.audit_event('privileged_read', 'applications', null, array['application_number', 'roll_number_enc'], null,
    jsonb_build_object('kind', 'score_candidates', 'count', jsonb_array_length(v -> 'candidates')));
  return jsonb_build_object('granted', true, 'code', 'ok') || v;
end
$$;

create function api.svc_import_scores(
  p_actor uuid, p_intake_id uuid, p_programme_ids uuid[], p_label text, p_expected_sha256 text, p_sha256 text, p_heading text,
  p_rows_total integer, p_scores jsonb, p_counts jsonb, p_errors jsonb
)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.import_scores_impl(p_actor, p_intake_id, p_programme_ids, p_label, p_expected_sha256, p_sha256, p_heading, p_rows_total, p_scores, p_counts, p_errors) $$;

create function api.score_imports(p_intake_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_generate uuid[] := app.merit_programmes(app.uid(), 'merit.generate');
  v_publish boolean := app.can_wide('merit.publish');
  v_intake uuid := app.merit_intake(p_intake_id);
  v_code text := app.merit_refusal(v_publish or cardinality(v_generate) > 0);
begin
  if v_code is null and p_intake_id is not null and v_intake is null then
    v_code := 'no_access';
  end if;
  if v_code is not null then
    perform app.audit_denied('score_imports', v_code, 'score_imports');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  return jsonb_build_object('granted', true, 'code', 'ok', 'intakes', app.merit_intakes(), 'intake_id', v_intake)
    || app.score_imports_impl(v_intake, v_generate, v_publish);
end
$$;

alter function api.seat_matrix(uuid) owner to app_owner;
alter function api.save_seats(uuid, uuid, text, jsonb) owner to app_owner;
alter function api.merit_rules(uuid, uuid) owner to app_owner;
alter function api.save_merit_rules(uuid, uuid, jsonb, integer) owner to app_owner;
alter function api.score_candidates(uuid, uuid[]) owner to app_owner;
alter function api.svc_import_scores(uuid, uuid, uuid[], text, text, text, text, integer, jsonb, jsonb, jsonb) owner to app_owner;
alter function api.score_imports(uuid) owner to app_owner;
revoke all on function api.seat_matrix(uuid), api.save_seats(uuid, uuid, text, jsonb), api.merit_rules(uuid, uuid), api.save_merit_rules(uuid, uuid, jsonb, integer),
  api.score_candidates(uuid, uuid[]), api.svc_import_scores(uuid, uuid, uuid[], text, text, text, text, integer, jsonb, jsonb, jsonb), api.score_imports(uuid)
  from public, anon, authenticated;
grant execute on function api.seat_matrix(uuid), api.save_seats(uuid, uuid, text, jsonb), api.merit_rules(uuid, uuid), api.save_merit_rules(uuid, uuid, jsonb, integer),
  api.score_candidates(uuid, uuid[]), api.score_imports(uuid) to authenticated;
grant execute on function api.svc_import_scores(uuid, uuid, uuid[], text, text, text, text, integer, jsonb, jsonb, jsonb) to service_role;

-- ---- the retention clock and the person's own file -----------------------------------------------------------------------

-- The latest definition (20261224210200) with the entrance scores added: they are about a person too.
create or replace function app.application_last_processing(p_lead uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  with apps as (
    select a.id, a.created_at, a.updated_at from app.applications a where a.lead_id = p_lead and a.tenant_id = app.tenant_id()
  ),
  ids as (select array(select id from apps) as a)
  select max(greatest(r.created_at, r.updated_at))
  from (
    select created_at, updated_at from app.applicants where lead_id = p_lead and tenant_id = app.tenant_id()
    union all select created_at, updated_at from app.applicant_sensitive where lead_id = p_lead and tenant_id = app.tenant_id()
    union all select created_at, updated_at from app.guardians where lead_id = p_lead and tenant_id = app.tenant_id()
    union all select created_at, updated_at from app.academic_records where lead_id = p_lead and tenant_id = app.tenant_id()
    union all select created_at, updated_at from apps
    union all select created_at, updated_at from app.application_status_history where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.documents where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.deficiencies where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.offers where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.payments where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.refunds where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.merit_list_entries where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.waitlist_entries where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.seat_allocations where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.entrance_scores where application_id = any ((select a from ids)::uuid[])
  ) r
$$;

-- The latest definition (20261224220000) with entrance_scores and merit_places added.
create or replace function app.privacy_export_rows(p_lead uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with fam as (select unnest(app.privacy_family(p_lead)) as id)
  select jsonb_build_object(
    'enquiry_ref', (select l.enquiry_ref from app.leads l where l.id = p_lead and l.tenant_id = app.tenant_id()),
    'profiles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'enquiry_ref', l.enquiry_ref, 'first_name', l.first_name, 'last_name', l.last_name, 'dob_declared', l.dob_declared,
        'state', l.state, 'city', l.city, 'source', l.source, 'campaign', l.campaign, 'stage', l.stage, 'created_at', l.created_at,
        'phone_masked', l.phone_masked, 'email_masked', l.email_masked,
        'programmes', coalesce((select jsonb_agg(p.name order by p.name) from app.programmes p where p.id = any (l.interested_programme_ids)), '[]'::jsonb)
      ) order by l.created_at, l.id)
      from app.leads l where l.id in (select id from fam) and l.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'consents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'enquiry_ref', (select l.enquiry_ref from app.leads l where l.id = c.lead_id), 'purpose', c.purpose,
        'state', case when c.withdrawn_at is not null then 'withdrawn' when s.consent_id is not null then 'retired' else 'given' end,
        'at', coalesce(c.given_at, c.withdrawn_at), 'channel', c.channel, 'notice_version', n.version,
        -- Who gave it, as a relation, never the account; and when the handover at 18 retired it (it is the parent's word, not the adult's).
        'given_by', c.given_by_relation, 'retired_at', s.superseded_at
      ) order by c.seq)
      from app.consents c join app.consent_notices n on n.id = c.notice_id
      left join app.consent_supersessions s on s.consent_id = c.id
      where c.lead_id in (select id from fam) and c.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'timeline', coalesce((
      select jsonb_agg(jsonb_build_object(
        'subject_id', i.lead_id, 'kind', i.kind, 'direction', i.direction, 'outcome', i.outcome, 'duration_seconds', i.duration_seconds,
        'occurred_at', i.occurred_at, 'body_enc', encode(i.body_enc, 'base64')
      ) order by i.occurred_at, i.id)
      from app.interactions i where i.lead_id in (select id from fam) and i.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'follow_ups', coalesce((
      select jsonb_agg(jsonb_build_object('subject_id', t.lead_id, 'due_at', t.due_at, 'status', t.status, 'completed_at', t.completed_at, 'note_enc', encode(t.note_enc, 'base64')) order by t.due_at, t.id)
      from app.tasks t where t.lead_id in (select id from fam) and t.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object('kind', r.kind, 'status', r.status, 'received_at', r.received_at, 'due_at', r.due_at, 'outcome', r.outcome, 'closed_at', r.closed_at) order by r.received_at, r.id)
      from app.privacy_requests r where r.lead_id in (select id from fam) and r.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    -- R2: the person's own P2 facts. An offer names no quota and no category seat; the fields of class P3 and P4 are named below and
    -- never opened (R1-M12).
    'applications', coalesce((
      select jsonb_agg(jsonb_build_object(
        'academic_year', (select i.academic_year from app.intakes i where i.id = a.intake_id),
        'programmes', coalesce((select jsonb_agg(p.name order by c.n) from unnest(a.programme_ids) with ordinality c(id, n) join app.programmes p on p.id = c.id), '[]'::jsonb),
        'status', app.applicant_status(a.status), 'application_number', a.application_number, 'created_at', a.created_at, 'submitted_at', a.submitted_at,
        'withdrawn_at', a.withdrawn_at, 'offer_issued_at', a.offer_issued_at, 'accepted_at', a.accepted_at, 'fee_received_at', a.fee_received_at,
        'checks_complete_at', a.checks_complete_at, 'admission_confirmed_at', a.admission_confirmed_at,
        -- The answers to the college's own questions, under the words they were asked in.
        'answers', coalesce((
          select jsonb_agg(jsonb_build_object('question', coalesce(app.application_form(a.id) -> 'fields' -> e.key -> 'label' ->> 'en', e.key), 'answer', e.value) order by e.key)
          from jsonb_each(a.form_answers) e), '[]'::jsonb)
      ) order by a.created_at, a.id)
      from app.applications a where a.lead_id in (select id from fam) and a.tenant_id = app.tenant_id() and a.deleted_at is null
    ), '[]'::jsonb),
    'applicants', coalesce((
      select jsonb_agg(jsonb_build_object('legal_name', p.legal_name, 'gender', p.gender, 'nationality', p.nationality, 'domicile_state', p.domicile_state))
      from app.applicants p where p.lead_id in (select id from fam) and p.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'academic_records', coalesce((
      select jsonb_agg(jsonb_build_object('kind', r.kind, 'qualification', r.qualification, 'board', r.board, 'school', r.school, 'exam_year', r.exam_year,
        'subjects', r.subjects, 'percentage', r.percentage, 'test_name', r.test_name, 'test_score', r.test_score, 'verification_source', r.verification_source) order by r.kind, r.created_at, r.id)
      from app.academic_records r where r.lead_id in (select id from fam) and r.tenant_id = app.tenant_id() and r.deleted_at is null
    ), '[]'::jsonb),
    'guardians', coalesce((
      select jsonb_agg(jsonb_build_object('relation', g.relation, 'name', g.name, 'occupation', g.occupation) order by g.relation)
      from app.guardians g where g.lead_id in (select id from fam) and g.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('purpose', m.purpose, 'payer', m.payer, 'method', m.method, 'amount_paise', m.amount_paise, 'status', m.status,
        'created_at', m.created_at, 'paid_at', m.captured_at) order by m.created_at, m.id)
      from app.payments m join app.applications a on a.id = m.application_id where a.lead_id in (select id from fam) and m.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object('programme', (select p.name from app.programmes p where p.id = o.programme_id), 'status', o.status,
        'fee_due_paise', o.fee_due_paise, 'issued_at', o.created_at, 'expires_at', o.expires_at, 'has_letter', o.letter_key is not null) order by o.created_at, o.id)
      from app.offers o join app.applications a on a.id = o.application_id where a.lead_id in (select id from fam) and o.tenant_id = app.tenant_id() and o.deleted_at is null
    ), '[]'::jsonb),
    -- R2-M5: what the college asked the person for. Their own file, so a sensitive type is named too.
    'document_requests', coalesce((
      select jsonb_agg(jsonb_build_object('type', q.doc_type, 'reason_code', q.reason_code, 'note', q.note, 'asked_at', q.raised_at, 'closed_at', q.resolved_at) order by q.raised_at, q.doc_type)
      from app.deficiencies q join app.applications a on a.id = q.application_id
      where a.lead_id in (select id from fam) and q.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    -- What the college decided on each file it holds, as the person's Documents page shows it. Never the file, its key, its name
    -- or who decided.
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object('type', d.doc_type, 'source', d.source, 'uploaded_at', d.uploaded_at, 'verification_status', d.verification_status,
        'rejection_code', d.rejection_code, 'rejection_reason', d.rejection_reason, 'decided_at', d.decided_at) order by d.doc_type, d.created_at, d.id)
      from app.documents d join app.applications a on a.id = d.application_id
      where a.lead_id in (select id from fam) and d.tenant_id = app.tenant_id() and d.deleted_at is null
    ), '[]'::jsonb),
    -- R2-M8: their entrance scores, and their place on a merit list once it is published. A draft is never here, and neither is
    -- the category or the quota of the list, which are named below like every P3 field.
    'entrance_scores', coalesce((
      select jsonb_agg(jsonb_build_object('programme', (select p.name from app.programmes p where p.id = s.programme_id), 'score', s.score,
        'label', (select i.label from app.score_imports i where i.id = s.import_id), 'at', s.updated_at) order by s.updated_at, s.id)
      from app.entrance_scores s join app.applications a on a.id = s.application_id
      where a.lead_id in (select id from fam) and s.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'merit_places', coalesce((
      select jsonb_agg(jsonb_build_object('programme', (select p.name from app.programmes p where p.id = l.programme_id),
        'academic_year', (select i.academic_year from app.intakes i where i.id = l.intake_id),
        'rank_overall', e.rank_overall, 'score', e.score, 'left_out', e.left_out, 'published_at', l.published_at)
        order by l.published_at, e.id)
      from app.merit_list_entries e join app.merit_lists l on l.id = e.merit_list_id join app.applications a on a.id = e.application_id
      where a.lead_id in (select id from fam) and e.tenant_id = app.tenant_id() and l.published_at is not null and l.deleted_at is null
    ), '[]'::jsonb),
    -- What is held and is not in the file: the names only, never a value. Contacts and roll numbers are sealed and are not opened for it.
    'held_not_included', coalesce((
      select jsonb_agg(distinct h.name order by h.name)
      from (
        select f.name from app.applicant_sensitive s cross join lateral (values
          ('category', s.category is not null), ('category_certificate_no', s.category_certificate_no_enc is not null), ('accessibility_support', s.needs_support is not null),
          ('pwd_type', s.pwd_type_enc is not null), ('pwd_percentage', s.pwd_percentage_enc is not null), ('minority_status', s.minority_status is not null),
          ('religion', s.religion is not null), ('family_income', s.family_income_enc is not null), ('passport_no', s.passport_no_enc is not null),
          ('apaar_id', s.apaar_id_enc is not null)) f(name, held)
        where s.lead_id in (select id from fam) and s.tenant_id = app.tenant_id() and f.held
        union all
        select f.name from app.lead_sensitive s cross join lateral (values
          ('category', s.category_declared is not null), ('disability', s.pwd_flag), ('family_income', s.family_income_band is not null)) f(name, held)
        where s.lead_id in (select id from fam) and s.tenant_id = app.tenant_id() and f.held
        union all
        select g.relation || '_' || f.name from app.guardians g cross join lateral (values
          ('phone', g.phone_enc is not null), ('email', g.email_enc is not null), ('income', g.annual_income_enc is not null)) f(name, held)
        where g.lead_id in (select id from fam) and g.tenant_id = app.tenant_id() and f.held
        union all
        select 'test_roll_number' from app.academic_records r where r.lead_id in (select id from fam) and r.tenant_id = app.tenant_id() and r.deleted_at is null and r.roll_number_enc is not null
        union all
        select 'document_' || d.doc_type from app.documents d join app.applications a on a.id = d.application_id
        where a.lead_id in (select id from fam) and d.tenant_id = app.tenant_id() and d.deleted_at is null
      ) h
    ), '[]'::jsonb)
  )
$$;
