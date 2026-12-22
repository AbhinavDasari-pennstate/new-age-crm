-- R2-M2: filling in and sending an application (blueprint 7.6, 7.33). Aadhaar numbers are taken out of every plain value
-- before it is stored (C-4). The joined form of an application (app.application_form) and what each field of it is now
-- (app.application_state) are what both reading and submitting use. Only the profile's owner (app.owns_profile) reads or
-- writes, through the api functions below.

-- The facts of the person this application was sent with, by field key: the fixed fields, other than the application's own,
-- that showed and had a value. A later draft cannot change them (app.sent_keys).
alter table app.applications add column sent_keys text[] not null default '{}';

-- ---- Aadhaar ----------------------------------------------------------------------------------------------------------------

-- The Verhoeff checksum, check digit last: the tables of packages/core/src/aadhaar/aadhaar.ts.
create function app.verhoeff_valid(p_digits text)
returns boolean
language plpgsql
immutable
strict
set search_path = ''
as $$
declare
  d constant integer[] := '{{0,1,2,3,4,5,6,7,8,9},{1,2,3,4,0,6,7,8,9,5},{2,3,4,0,1,7,8,9,5,6},{3,4,0,1,2,8,9,5,6,7},{4,0,1,2,3,9,5,6,7,8},{5,9,8,7,6,0,4,3,2,1},{6,5,9,8,7,1,0,4,3,2},{7,6,5,9,8,2,1,0,4,3},{8,7,6,5,9,3,2,1,0,4},{9,8,7,6,5,4,3,2,1,0}}';
  p constant integer[] := '{{0,1,2,3,4,5,6,7,8,9},{1,5,7,6,2,8,3,0,9,4},{5,8,0,3,7,9,6,1,4,2},{8,9,1,6,0,4,3,5,2,7},{9,4,5,3,1,2,6,8,7,0},{4,2,8,6,5,7,3,9,0,1},{2,7,9,3,8,0,6,4,1,5},{7,0,4,6,9,1,3,2,5,8}}';
  c integer := 0;
  i integer;
  n integer := length(p_digits);
begin
  for i in 0 .. n - 1 loop
    c := d[c + 1][p[i % 8 + 1][substr(p_digits, n - i, 1)::integer + 1] + 1];
  end loop;
  return c = 0;
end
$$;

-- redactAadhaar of the TypeScript detector: digits of the Devanagari, Arabic-Indic and fullwidth scripts, the same
-- separators, four-four-four, six-six or one run; a run with a plus in front that starts 91 is a phone; a rejected
-- candidate is tried again one character on. The two are held together by aadhaar_redaction.test.sql.
create function app.redact_aadhaar(p_text text)
returns text
language plpgsql
immutable
strict
set search_path = ''
as $$
declare
  v_sep constant text := '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2010-\u2015\u2028\u2029\u202f\u205f\u3000\ufeff._-]{1,3}';
  v_re text;
  v_norm text;
  v_match text;
  v_digits text;
  v_out text := '';
  v_from integer := 1;
  v_done integer := 1;
  v_start integer;
  v_end integer;
begin
  v_norm := translate(p_text,
    U&'\0966\0967\0968\0969\096A\096B\096C\096D\096E\096F\0660\0661\0662\0663\0664\0665\0666\0667\0668\0669\06F0\06F1\06F2\06F3\06F4\06F5\06F6\06F7\06F8\06F9\FF10\FF11\FF12\FF13\FF14\FF15\FF16\FF17\FF18\FF19',
    '0123456789012345678901234567890123456789');
  -- Every Aadhaar has twelve digits; most texts have none.
  if v_norm !~ '[0-9]{4}' then
    return p_text;
  end if;
  v_re := '(?<![0-9])(?:[2-9][0-9]{11}|[2-9][0-9]{3}' || v_sep || '[0-9]{4}' || v_sep || '[0-9]{4}|[2-9][0-9]{5}' || v_sep || '[0-9]{6})(?![0-9])';
  loop
    v_start := regexp_instr(v_norm, v_re, v_from);
    exit when v_start = 0;
    v_end := regexp_instr(v_norm, v_re, v_from, 1, 1);
    v_match := substr(v_norm, v_start, v_end - v_start);
    v_digits := regexp_replace(v_match, '[^0-9]', '', 'g');
    if (not (length(v_match) = 12 and v_start > 1 and substr(v_norm, v_start - 1, 1) = '+' and v_digits like '91%') and app.verhoeff_valid(v_digits))
       or substr(v_match, 5, 1) !~ '[0-9]' then
      v_out := v_out || substr(p_text, v_done, v_start - v_done) || '[Aadhaar removed]';
      v_done := v_end;
      v_from := v_end;
    else
      v_from := v_start + 1;
    end if;
  end loop;
  return v_out || substr(p_text, v_done);
end
$$;

create function app.contains_aadhaar(p_text text)
returns boolean
language sql
immutable
strict
set search_path = ''
as $$ select app.redact_aadhaar(p_text) <> p_text $$;

-- ---- one value ----------------------------------------------------------------------------------------------------------------

-- A value sent for a field of this type: {"v": what to store} (null clears), with "redacted" when an Aadhaar number was taken
-- out, or {"code": why not}. A sealed value is the ciphertext of the web tier, as bytea text; the database cannot read it.
create function app.field_value(p_type text, p_sealed boolean, p_options text[], p_value jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_kind text := jsonb_typeof(p_value);
  v_text text;
  v_clean text;
  v_item jsonb;
  v_list jsonb := '[]';
  v_redacted boolean := false;
  v_part text;
begin
  if v_kind is null or v_kind = 'null' or p_value in ('""'::jsonb, '[]'::jsonb) then
    return '{"v": null}';
  end if;
  if p_sealed then
    if v_kind <> 'string' or length(p_value #>> '{}') > 2 + 2 * 4096 or (p_value #>> '{}') !~ '^\\x([0-9a-fA-F]{2})+$' then
      return '{"code": "bad_value"}';
    end if;
    return jsonb_build_object('v', p_value);
  end if;
  if p_type = 'subjects' then
    if v_kind <> 'array' or jsonb_array_length(p_value) > 12 then
      return '{"code": "bad_value"}';
    end if;
    for v_item in select * from jsonb_array_elements(p_value) loop
      if jsonb_typeof(v_item) <> 'object' or v_item - array['name', 'marks', 'out_of'] <> '{}'::jsonb
         or jsonb_typeof(v_item -> 'name') is distinct from 'string' or btrim(v_item ->> 'name') = '' or length(v_item ->> 'name') > 100 then
        return '{"code": "bad_value"}';
      end if;
      foreach v_part in array array['marks', 'out_of'] loop
        if coalesce(v_item ->> v_part, '') <> '' and (v_item ->> v_part) !~ '^[0-9]{1,10}(\.[0-9]{1,4})?$' then
          return '{"code": "bad_value"}';
        end if;
      end loop;
      v_clean := app.redact_aadhaar(btrim(v_item ->> 'name'));
      v_redacted := v_redacted or v_clean <> btrim(v_item ->> 'name');
      v_list := v_list || jsonb_build_array(jsonb_build_object('name', v_clean,
        'marks', nullif(v_item ->> 'marks', '')::numeric, 'out_of', nullif(v_item ->> 'out_of', '')::numeric));
    end loop;
    return jsonb_build_object('v', v_list) || case when v_redacted then '{"redacted": true}'::jsonb else '{}'::jsonb end;
  end if;
  if v_kind <> 'string' and not (v_kind = 'number' and p_type in ('number', 'percent', 'year')) then
    return '{"code": "bad_value"}';
  end if;
  v_text := btrim(p_value #>> '{}', E' \t\r\n');
  if v_text = '' then
    return '{"v": null}';
  end if;
  if p_type in ('text', 'long_text', 'state') then
    if length(v_text) > (case p_type when 'long_text' then 4000 when 'state' then 100 else 500 end) then
      return '{"code": "too_long"}';
    end if;
    if p_type = 'state' and v_text ~ '[\n\r]' then
      return '{"code": "bad_value"}';
    end if;
    v_clean := app.redact_aadhaar(v_text);
    return jsonb_build_object('v', v_clean) || case when v_clean <> v_text then '{"redacted": true}'::jsonb else '{}'::jsonb end;
  end if;
  if p_type = 'choice' then
    if v_text = any (p_options) is not true then
      return '{"code": "bad_value"}';
    end if;
  elsif p_type = 'yesno' then
    -- A yes or no of the college's own lists no options in its form.
    if v_text not in ('yes', 'no') then
      return '{"code": "bad_value"}';
    end if;
  elsif p_type = 'number' then
    if v_text !~ '^[0-9]{1,10}(\.[0-9]{1,4})?$' then
      return '{"code": "bad_value"}';
    end if;
  elsif p_type = 'percent' then
    if v_text !~ '^[0-9]{1,3}(\.[0-9]{1,2})?$' then
      return '{"code": "bad_value"}';
    end if;
    if v_text::numeric > 100 then
      return '{"code": "bad_value"}';
    end if;
  elsif p_type = 'year' then
    if v_text !~ '^[0-9]{4}$' then
      return '{"code": "bad_value"}';
    end if;
    if v_text::integer not between 1950 and extract(year from now() at time zone 'Asia/Kolkata')::integer + 1 then
      return '{"code": "bad_value"}';
    end if;
  elsif p_type = 'date' then
    begin
      if v_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or to_char(v_text::date, 'YYYY-MM-DD') <> v_text then
        return '{"code": "bad_value"}';
      end if;
    exception when others then
      return '{"code": "bad_value"}';
    end;
  else
    -- amount, phone, email and apaar are only ever sealed.
    return '{"code": "bad_value"}';
  end if;
  return jsonb_build_object('v', v_text);
end
$$;

-- ---- the joined form -----------------------------------------------------------------------------------------------------------

-- The forms of an application: the newest published version of each programme while a draft, the versions it was sent with
-- afterwards. In the order of preference.
create function app.application_form_ids(p_application_id uuid)
returns uuid[]
language sql
stable
set search_path = ''
as $$
  select case when a.status = 'draft' then coalesce((
    select array_agg(f.id order by c.n)
    from unnest(a.programme_ids) with ordinality c(programme_id, n)
    cross join lateral (select x.id from app.application_forms x where x.programme_id = c.programme_id and x.status = 'published'
                        order by x.version desc limit 1) f
  ), '{}') else a.form_ids end
  from app.applications a where a.id = p_application_id
$$;

-- The forms one after another. A fixed field asked twice is asked once, in its first place; `uses` keeps when each form shows
-- it and whether that form requires it. A section left with no field is dropped.
create function app.application_form(p_application_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  -- One query, not a loop that grows a document field by field: a form of a few hundred fields is read on every save.
  with asked as (
    select c.n as form_n, s.n as section_n, f.n as field_n, s.v as section, f.v as field, f.v ->> 'key' as key
    from unnest(app.application_form_ids(p_application_id)) with ordinality c(id, n)
    join app.application_forms x on x.id = c.id
    cross join lateral jsonb_array_elements(x.definition -> 'sections') with ordinality s(v, n)
    cross join lateral jsonb_array_elements(s.v -> 'fields') with ordinality f(v, n)
  ),
  first_asked as (select distinct on (a.key) a.* from asked a order by a.key, a.form_n, a.section_n, a.field_n),
  uses as (
    select a.key, jsonb_agg(jsonb_build_object('when', a.field -> 'show_if', 'required', a.field -> 'required') order by a.form_n, a.section_n, a.field_n) as u
    from asked a group by a.key
  ),
  defs as (
    select a.key, (a.field - array['required', 'show_if']) || case when x.key is null then '{"sealed": false}'::jsonb else jsonb_strip_nulls(jsonb_build_object(
        'type', x.type, 'sealed', x.sealed, 'options', (select jsonb_agg(jsonb_build_object('value', o.v) order by o.n) from unnest(x.options) with ordinality o(v, n)))) end as def
    from first_asked a left join app.form_fields() x on x.key = a.key
  ),
  -- A section whose every field was asked earlier has no row here, so it is dropped.
  kept as (
    select a.form_n, a.section_n, a.section ->> 'id' as id, a.section -> 'title' as title, jsonb_agg(a.key order by a.field_n) as keys
    from first_asked a group by a.form_n, a.section_n, a.section
  ),
  named as (
    select k.*, row_number() over (partition by k.id order by k.form_n, k.section_n) as nth from kept k
  )
  select jsonb_build_object(
    'sections', coalesce((select jsonb_agg(jsonb_build_object('id', case when n.nth = 1 then n.id else n.id || '_' || n.form_n end, 'title', n.title, 'keys', n.keys)
                                           order by n.form_n, n.section_n) from named n), '[]'),
    'fields', coalesce((select jsonb_object_agg(d.key, d.def) from defs d), '{}'),
    'uses', coalesce((select jsonb_object_agg(u.key, u.u) from uses u), '{}'))
$$;

-- ---- what is stored ------------------------------------------------------------------------------------------------------------

-- Every stored value of an application and its profile, by field key; a field with nothing stored has no key. Ciphertext comes
-- as bytea text.
create function app.application_values(p_application_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with a as (select * from app.applications x where x.id = p_application_id),
  t as (
    select
      (select to_jsonb(p) from app.applicants p, a where p.lead_id = a.lead_id) as applicants,
      (select to_jsonb(s) from app.applicant_sensitive s, a where s.lead_id = a.lead_id) as applicant_sensitive,
      (select to_jsonb(a) from a) as applications,
      (select coalesce(jsonb_object_agg(g.relation, to_jsonb(g)), '{}') from app.guardians g, a where g.lead_id = a.lead_id) as guardians,
      (select coalesce(jsonb_object_agg(r.kind, to_jsonb(r)), '{}') from app.academic_records r, a where r.lead_id = a.lead_id and r.deleted_at is null) as academic_records
  ),
  v as (
    select f.key,
      case f.target
        when 'applicants' then t.applicants -> f.col
        when 'applicant_sensitive' then t.applicant_sensitive -> f.col
        when 'applications' then t.applications -> f.col
        when 'guardians' then t.guardians -> f.relation -> f.col
        else t.academic_records -> f.relation -> f.col
      end as value
    from app.form_fields() f, t
    union all
    select e.key, e.value from a, jsonb_each(a.form_answers) e
  )
  select coalesce(jsonb_object_agg(v.key, case v.value when 'true'::jsonb then '"yes"'::jsonb when 'false'::jsonb then '"no"'::jsonb
                                                       else case when jsonb_typeof(v.value) = 'number' then to_jsonb(v.value #>> '{}') else v.value end end), '{}')
  from v where v.value is not null and v.value not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb)
$$;

-- The facts of the person that another of their applications was sent with.
create function app.sent_keys(p_application_id uuid)
returns text[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(distinct k), '{}')
  from app.applications a join app.applications o on o.lead_id = a.lead_id and o.id <> a.id
  cross join unnest(o.sent_keys) k
  where a.id = p_application_id and o.submitted_at is not null and o.deleted_at is null
$$;

-- The joined form with, for each field, whether it shows, whether it is required, its stored value and whether it is locked.
-- A field with a condition shows only if the field it points at shows and holds that value; this is repeated until nothing
-- more shows, so the order of the joined sections does not matter. A stored choice or yes or no that is not among the
-- field's options (a newer form dropped it) counts as empty. Locked: another application of the person was sent with this
-- fact; a fact being typed for the first time stays open.
create function app.application_state(p_application_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_form jsonb := app.application_form(p_application_id);
  v_values jsonb := app.application_values(p_application_id);
  v_shown text[] := '{}';
  v_more text[];
  v_sent text[] := app.sent_keys(p_application_id);
  v_fields jsonb;
begin
  select v_values - coalesce(array_agg(d.key), '{}') into v_values
  from jsonb_each(v_form -> 'fields') d
  where (d.value ->> 'type' = 'choice' and not exists (select 1 from jsonb_array_elements(d.value -> 'options') o where o ->> 'value' = v_values ->> d.key))
     or (d.value ->> 'type' = 'yesno' and v_values ->> d.key not in ('yes', 'no'));
  loop
    select array_agg(u.key) into v_more
    from jsonb_each(v_form -> 'uses') u
    where u.key <> all (v_shown) and exists (
      select 1 from jsonb_array_elements(u.value) x
      where x -> 'when' = 'null'::jsonb
         or ((x -> 'when' ->> 'field') = any (v_shown) and v_values ->> (x -> 'when' ->> 'field') = x -> 'when' ->> 'value'));
    exit when v_more is null;
    v_shown := v_shown || v_more;
  end loop;
  select coalesce(jsonb_object_agg(d.key, d.value || jsonb_build_object(
    'shown', d.key = any (v_shown),
    'required', coalesce((
      select bool_or((x ->> 'required')::boolean) from jsonb_array_elements(v_form -> 'uses' -> d.key) x
      where d.key <> all (v_shown) or x -> 'when' = 'null'::jsonb
         or ((x -> 'when' ->> 'field') = any (v_shown) and v_values ->> (x -> 'when' ->> 'field') = x -> 'when' ->> 'value')), false),
    'show_if', case when exists (select 1 from jsonb_array_elements(v_form -> 'uses' -> d.key) x where x -> 'when' = 'null'::jsonb) then '[]'::jsonb
                    else (select jsonb_agg(x -> 'when') from jsonb_array_elements(v_form -> 'uses' -> d.key) x) end,
    'value', v_values -> d.key,
    'locked', d.key = any (v_sent))), '{}')
  into v_fields
  from jsonb_each(v_form -> 'fields') d;
  return jsonb_build_object('sections', v_form -> 'sections', 'fields', v_fields);
end
$$;

-- The required fields that show and are empty, in form order.
create function app.application_missing(p_state jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('section', s.v ->> 'id', 'key', k.v) order by s.n, k.n), '[]')
  from jsonb_array_elements(p_state -> 'sections') with ordinality s(v, n)
  cross join jsonb_array_elements_text(s.v -> 'keys') with ordinality k(v, n)
  cross join lateral (select p_state -> 'fields' -> k.v as f) x
  where (x.f ->> 'shown')::boolean and (x.f ->> 'required')::boolean and x.f -> 'value' = 'null'::jsonb
$$;

-- ---- writing --------------------------------------------------------------------------------------------------------------------

-- Stores checked values: {key: value}, null to clear. One update per table (and per relation or kind), none when nothing
-- differs; a row is made only for a value. Answers whether anything changed, and then moves the application's date.
create function app.write_application_fields(p_application_id uuid, p_patch jsonb)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_app app.applications;
  v_group record;
  v_patch jsonb;
  v_rows integer;
  v_changed boolean := false;
  v_answers jsonb;
begin
  select * into v_app from app.applications a where a.id = p_application_id;
  for v_group in
    select f.target, f.relation, jsonb_object_agg(f.col, e.value) as patch
    from jsonb_each(p_patch) e join app.form_fields() f on f.key = e.key
    group by f.target, f.relation
  loop
    v_patch := v_group.patch;
    v_rows := 0;
    if v_group.target = 'applicants' then
      if jsonb_strip_nulls(v_patch) <> '{}' then
        insert into app.applicants (lead_id, tenant_id, created_by) values (v_app.lead_id, v_app.tenant_id, app.uid()) on conflict do nothing;
      end if;
      update app.applicants t set (legal_name, gender, nationality, domicile_state, updated_at) =
        (select r.legal_name, r.gender, r.nationality, r.domicile_state, now() from jsonb_populate_record(t, v_patch) r)
        where t.lead_id = v_app.lead_id and jsonb_populate_record(t, v_patch) is distinct from t;
      get diagnostics v_rows = row_count;
    elsif v_group.target = 'applicant_sensitive' then
      if jsonb_strip_nulls(v_patch) <> '{}' then
        insert into app.applicant_sensitive (lead_id, tenant_id, created_by) values (v_app.lead_id, v_app.tenant_id, app.uid()) on conflict do nothing;
      end if;
      update app.applicant_sensitive t set (category, category_certificate_no_enc, needs_support, pwd_type_enc, pwd_percentage_enc,
          minority_status, religion, family_income_enc, passport_no_enc, apaar_id_enc, updated_at) =
        (select r.category, r.category_certificate_no_enc, r.needs_support, r.pwd_type_enc, r.pwd_percentage_enc,
           r.minority_status, r.religion, r.family_income_enc, r.passport_no_enc, r.apaar_id_enc, now() from jsonb_populate_record(t, v_patch) r)
        where t.lead_id = v_app.lead_id and jsonb_populate_record(t, v_patch) is distinct from t;
      get diagnostics v_rows = row_count;
    elsif v_group.target = 'guardians' then
      if jsonb_strip_nulls(v_patch) <> '{}' then
        insert into app.guardians (tenant_id, lead_id, relation, created_by) values (v_app.tenant_id, v_app.lead_id, v_group.relation, app.uid()) on conflict do nothing;
      end if;
      update app.guardians t set (name, occupation, phone_enc, email_enc, annual_income_enc, updated_at) =
        (select r.name, r.occupation, r.phone_enc, r.email_enc, r.annual_income_enc, now() from jsonb_populate_record(t, v_patch) r)
        where t.lead_id = v_app.lead_id and t.relation = v_group.relation and jsonb_populate_record(t, v_patch) is distinct from t;
      get diagnostics v_rows = row_count;
    elsif v_group.target = 'academic_records' then
      if v_patch -> 'subjects' = 'null'::jsonb then
        v_patch := v_patch || '{"subjects": []}';
      end if;
      if jsonb_strip_nulls(v_patch) - 'subjects' <> '{}' or coalesce(v_patch -> 'subjects', '[]') <> '[]' then
        insert into app.academic_records (tenant_id, lead_id, kind, verification_source, created_by)
        values (v_app.tenant_id, v_app.lead_id, v_group.relation, 'manual', app.uid())
        on conflict (lead_id, kind) where deleted_at is null do nothing;
      end if;
      update app.academic_records t set (board, school, exam_year, subjects, percentage, qualification, test_name, roll_number_enc, test_score, verification_source, updated_at) =
        (select r.board, r.school, r.exam_year, r.subjects, r.percentage, r.qualification, r.test_name, r.roll_number_enc, r.test_score, 'manual', now()
         from jsonb_populate_record(t, v_patch) r)
        where t.lead_id = v_app.lead_id and t.kind = v_group.relation and t.deleted_at is null and jsonb_populate_record(t, v_patch) is distinct from t;
      get diagnostics v_rows = row_count;
    elsif v_group.target = 'applications' then
      update app.applications t set quota = coalesce(v_patch ->> 'quota', 'general')
        where t.id = p_application_id and t.quota <> coalesce(v_patch ->> 'quota', 'general');
      get diagnostics v_rows = row_count;
    end if;
    v_changed := v_changed or v_rows > 0;
  end loop;
  -- The college's own questions.
  select coalesce(jsonb_object_agg(k.key, k.value) filter (where k.value <> 'null'::jsonb), '{}') into v_answers
  from (
    select e.key, e.value from jsonb_each((select a.form_answers from app.applications a where a.id = p_application_id)) e where not p_patch ? e.key
    union all
    select e.key, e.value from jsonb_each(p_patch) e where e.key like 'q\_%'
  ) k;
  update app.applications a set form_answers = v_answers where a.id = p_application_id and a.form_answers <> v_answers;
  get diagnostics v_rows = row_count;
  v_changed := v_changed or v_rows > 0;
  if v_changed then
    update app.applications a set updated_at = now() where a.id = p_application_id;
  end if;
  return v_changed;
end
$$;

-- ---- what the api functions share --------------------------------------------------------------------------------------------

-- The lead row, locked for the rest of the transaction: merge_leads locks the same row, and so does the consent function.
-- Account holders have no update policy on leads, so this runs as the migration role.
create function app.lock_profile(p_lead_id uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$ select 1 from app.leads l where l.id = p_lead_id and l.tenant_id = app.tenant_id() for update $$;

create function app.intake_open(p_intake_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from app.intakes i, (select (now() at time zone 'Asia/Kolkata')::date as day) t
    where i.id = p_intake_id and i.deleted_at is null and i.opens_on <= t.day and (i.closes_on is null or i.closes_on >= t.day))
$$;

-- Listed, not removed, and with a published form: a programme an application may name.
create function app.programme_takes_applications(p_programme_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from app.programmes p where p.id = p_programme_id and p.deleted_at is null and p.listed)
     and exists (select 1 from app.application_forms f where f.programme_id = p_programme_id and f.status = 'published')
$$;

-- Why these programmes cannot be chosen, or null: one to three, none twice, each taking applications.
create function app.programme_choice_problem(p_programme_ids uuid[])
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when coalesce(cardinality(p_programme_ids), 0) not between 1 and 3
      or (select count(distinct x) from unnest(p_programme_ids) x) <> cardinality(p_programme_ids) then 'bad_choice'
    when exists (select 1 from unnest(p_programme_ids) x where app.programme_takes_applications(x) is not true) then 'programme_closed'
  end
$$;

-- Locks the lead and then the application, and answers why the owner may not change this draft, or null.
create function app.lock_draft(p_application_id uuid)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_app app.applications;
begin
  select * into v_app from app.applications a where a.id = p_application_id and a.deleted_at is null;
  if not found then
    return 'no_access';
  end if;
  perform app.lock_profile(v_app.lead_id);
  if app.owns_profile(v_app.lead_id) is not true then
    return 'no_access';
  end if;
  select * into v_app from app.applications a where a.id = p_application_id and a.deleted_at is null for update;
  return case
    when not found then 'no_access'
    when v_app.status <> 'draft' then 'already_submitted'
    when app.consent_in_force(v_app.lead_id, 'application_processing') is not true then 'consent_needed'
    when app.intake_open(v_app.intake_id) is not true then 'closed'
  end;
end
$$;

-- ---- the api ------------------------------------------------------------------------------------------------------------------

create function api.application_options(p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.owns_profile(p_lead_id) is not true then
    perform app.audit_denied('application', 'no_access', 'leads', p_lead_id::text);
    return jsonb_build_object('granted', false, 'code', 'no_access');
  end if;
  return jsonb_build_object(
    'granted', true,
    'consent', app.consent_in_force(p_lead_id, 'application_processing'),
    'intakes', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'academic_year', i.academic_year, 'closes_on', i.closes_on) order by i.academic_year, i.id)
      from app.intakes i where app.intake_open(i.id)), '[]'),
    'programmes', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name)), 'level', p.level) order by p.name, p.id)
      from app.programmes p where app.programme_takes_applications(p.id)), '[]'));
end
$$;

create function api.my_applications()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'lead_id', a.lead_id, 'status', a.status, 'application_number', a.application_number, 'academic_year', i.academic_year,
    'programmes', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name)), 'level', p.level) order by c.n)
                   from unnest(a.programme_ids) with ordinality c(id, n) join app.programmes p on p.id = c.id),
    'submitted_at', a.submitted_at, 'updated_at', a.updated_at, 'resume_key', a.resume_key,
    'resume_section', (select s ->> 'id' from jsonb_array_elements(app.application_form(a.id) -> 'sections') s where s -> 'keys' ? a.resume_key limit 1)
  ) order by a.updated_at desc, a.id), '[]')
  from app.applications a join app.intakes i on i.id = a.intake_id
  where a.deleted_at is null and app.owns_profile(a.lead_id)
$$;

create function api.start_application(p_lead_id uuid, p_intake_id uuid, p_programme_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_id uuid;
begin
  perform app.lock_profile(p_lead_id);
  v_code := case
    when app.owns_profile(p_lead_id) is not true then 'no_access'
    when app.consent_in_force(p_lead_id, 'application_processing') is not true then 'consent_needed'
    when app.intake_open(p_intake_id) is not true then 'closed'
  end;
  if v_code is null then
    select a.id into v_id from app.applications a
      where a.lead_id = p_lead_id and a.intake_id = p_intake_id and a.status = 'draft' and a.deleted_at is null order by a.created_at limit 1;
    v_code := app.programme_choice_problem(p_programme_ids);
    if v_id is not null and v_code is null then
      return jsonb_build_object('started', true, 'id', v_id);
    end if;
  end if;
  if v_code is null then
    begin
      insert into app.applications (tenant_id, lead_id, intake_id, programme_ids, created_by)
      values (app.tenant_id(), p_lead_id, p_intake_id, p_programme_ids, app.uid()) returning id into v_id;
      return jsonb_build_object('started', true, 'id', v_id);
    exception when unique_violation then
      -- An application for these programmes in this intake was already sent.
      v_code := 'duplicate';
    end;
  end if;
  perform app.audit_denied('application', v_code, 'leads', p_lead_id::text);
  return jsonb_build_object('started', false, 'code', v_code);
end
$$;

create function api.set_programme_choices(p_application_id uuid, p_programme_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.lock_draft(p_application_id);
begin
  if v_code is null then
    v_code := app.programme_choice_problem(p_programme_ids);
  end if;
  if v_code is null then
    begin
      update app.applications a set programme_ids = p_programme_ids, updated_at = now()
        where a.id = p_application_id and a.programme_ids <> p_programme_ids;
      return jsonb_build_object('saved', true, 'code', 'ok');
    exception when unique_violation then
      v_code := 'duplicate';
    end;
  end if;
  perform app.audit_denied('application', v_code, 'applications', p_application_id::text);
  return jsonb_build_object('saved', false, 'code', v_code);
end
$$;

create function api.get_my_application(p_application_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app app.applications;
  v_state jsonb;
  v_sections jsonb;
  v_protected text[];
begin
  select * into v_app from app.applications a where a.id = p_application_id and a.deleted_at is null;
  if not found or app.owns_profile(v_app.lead_id) is not true then
    perform app.audit_denied('application', 'no_access', 'applications', p_application_id::text);
    return jsonb_build_object('granted', false, 'code', 'no_access');
  end if;
  v_state := app.application_state(p_application_id);
  select coalesce(jsonb_agg(jsonb_build_object('id', s.v -> 'id', 'title', s.v -> 'title', 'fields', (
    select jsonb_agg((x.f - array['shown', 'value', 'sealed'])
                     || case when x.f -> 'value' = 'null'::jsonb then '{}'::jsonb
                             when (x.f ->> 'sealed')::boolean then jsonb_build_object('sealed', x.f -> 'value')
                             else jsonb_build_object('value', x.f -> 'value') end order by k.n)
    from jsonb_array_elements_text(s.v -> 'keys') with ordinality k(v, n)
    cross join lateral (select v_state -> 'fields' -> k.v as f) x)) order by s.n), '[]')
  into v_sections
  from jsonb_array_elements(v_state -> 'sections') with ordinality s(v, n);
  -- One audit row when a value of a protected table goes out.
  select array_agg(f.key order by f.key) into v_protected from app.form_fields() f
    where f.target in ('applicant_sensitive', 'guardians') and v_state -> 'fields' -> f.key -> 'value' <> 'null'::jsonb;
  if v_protected is not null then
    perform app.audit_event('privileged_read', 'applications', p_application_id::text, v_protected, null, '{"kind": "own_application"}');
  end if;
  return jsonb_build_object(
    'granted', true,
    'application', jsonb_build_object(
      'id', v_app.id, 'lead_id', v_app.lead_id, 'status', v_app.status, 'application_number', v_app.application_number,
      'intake_id', v_app.intake_id, 'academic_year', (select i.academic_year from app.intakes i where i.id = v_app.intake_id),
      'programmes', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name)), 'level', p.level) order by c.n)
                     from unnest(v_app.programme_ids) with ordinality c(id, n) join app.programmes p on p.id = c.id),
      'submitted_at', v_app.submitted_at, 'updated_at', v_app.updated_at),
    'consent', app.consent_in_force(v_app.lead_id, 'application_processing'),
    'open', app.intake_open(v_app.intake_id),
    'sections', v_sections,
    'missing', app.application_missing(v_state),
    'resume_key', v_app.resume_key);
end
$$;

create function api.save_application_fields(p_application_id uuid, p_values jsonb default '{}', p_sealed jsonb default '{}')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.lock_draft(p_application_id);
  v_state jsonb;
  v_field jsonb;
  v_entry record;
  v_result jsonb;
  v_patch jsonb := '{}';
  v_answers jsonb := '{}';
  v_last text;
begin
  if v_code is null and (jsonb_typeof(p_values) is distinct from 'object' or jsonb_typeof(p_sealed) is distinct from 'object') then
    v_code := 'unknown_field';
  end if;
  if v_code is null then
    v_state := app.application_state(p_application_id);
    -- Every key must be a field of this form, sent the way it is kept; otherwise nothing is stored.
    if exists (
      select 1 from (select k, false as sealed from jsonb_object_keys(p_values) k union all select k, true from jsonb_object_keys(p_sealed) k) s
      where (v_state -> 'fields' -> s.k ->> 'sealed')::boolean is distinct from s.sealed
    ) then
      v_code := 'unknown_field';
    end if;
  end if;
  if v_code is not null then
    perform app.audit_denied('application', v_code, 'applications', p_application_id::text);
    return jsonb_build_object('saved', false, 'code', v_code);
  end if;
  for v_entry in
    select e.key, e.value, k.n
    from (select * from jsonb_each(p_values) union all select * from jsonb_each(p_sealed)) e
    left join (select k.v, row_number() over (order by s.n, k.n) as n
               from jsonb_array_elements(v_state -> 'sections') with ordinality s(x, n)
               cross join jsonb_array_elements_text(s.x -> 'keys') with ordinality k(v, n)) k on k.v = e.key
    order by k.n
  loop
    v_field := v_state -> 'fields' -> v_entry.key;
    v_result := app.field_value(v_field ->> 'type', (v_field ->> 'sealed')::boolean,
      array(select o ->> 'value' from jsonb_array_elements(v_field -> 'options') o), v_entry.value);
    if v_result ? 'code' then
      v_answers := v_answers || jsonb_build_object(v_entry.key, jsonb_build_object('ok', false, 'code', v_result ->> 'code'));
    elsif (v_field ->> 'locked')::boolean and (v_result -> 'v' = 'null'::jsonb
          or (case when jsonb_typeof(v_field -> 'value') = 'string' and jsonb_typeof(v_result -> 'v') = 'string'
                   then v_field ->> 'value' <> v_result ->> 'v' else v_field -> 'value' <> v_result -> 'v' end)) then
      v_answers := v_answers || jsonb_build_object(v_entry.key, jsonb_build_object('ok', false, 'code', 'locked'));
    else
      v_answers := v_answers || jsonb_build_object(v_entry.key, jsonb_build_object('ok', true)
        || case when v_result ? 'redacted' then jsonb_build_object('value', v_result -> 'v') else '{}'::jsonb end);
      v_last := v_entry.key;
      if (v_field ->> 'locked')::boolean is not true then
        v_patch := v_patch || jsonb_build_object(v_entry.key,
          case when v_field ->> 'type' = 'yesno' and v_entry.key not like 'q\_%' and v_result -> 'v' <> 'null'::jsonb
               then to_jsonb(v_result ->> 'v' = 'yes') else v_result -> 'v' end);
      end if;
    end if;
  end loop;
  perform app.write_application_fields(p_application_id, v_patch);
  if v_last is not null then
    update app.applications a set resume_key = v_last where a.id = p_application_id and a.resume_key is distinct from v_last;
  end if;
  return jsonb_build_object('saved', true, 'fields', v_answers);
end
$$;

create function api.submit_application(p_application_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.lock_draft(p_application_id);
  v_app app.applications;
  v_state jsonb;
  v_missing jsonb;
  v_hidden jsonb;
  v_form_ids uuid[];
  v_sent text[];
  v_keys text[];
  v_number text;
  v_seq text;
begin
  if v_code is distinct from 'no_access' then
    select * into v_app from app.applications a where a.id = p_application_id;
  end if;
  if v_code is null and exists (select 1 from unnest(v_app.programme_ids) x where app.programme_takes_applications(x) is not true) then
    v_code := 'programme_closed';
  end if;
  if v_code is null then
    -- The versions kept are the versions checked: a form published while the state was computed sends it round again
    -- (versions only rise, so the same ids before and after mean the same forms in between).
    loop
      v_form_ids := app.application_form_ids(p_application_id);
      v_state := app.application_state(p_application_id);
      exit when v_form_ids = app.application_form_ids(p_application_id);
    end loop;
    v_missing := app.application_missing(v_state);
    if v_missing <> '[]'::jsonb then
      v_code := 'incomplete';
    end if;
  end if;
  if v_code is not null then
    perform app.audit_denied('application', v_code, 'applications', p_application_id::text);
    return jsonb_build_object('submitted', false, 'code', v_code)
      || case v_code when 'already_submitted' then jsonb_build_object('application_number', v_app.application_number)
                     when 'incomplete' then jsonb_build_object('missing', v_missing) else '{}'::jsonb end;
  end if;

  -- Answers to questions that do not show are removed. A fact of the person stays when another application was sent with it,
  -- and while another draft is open, which may still ask for it.
  v_sent := app.sent_keys(p_application_id);
  select coalesce(jsonb_object_agg(d.key, null), '{}') into v_hidden
  from jsonb_each(v_state -> 'fields') d left join app.form_fields() f on f.key = d.key
  where not (d.value ->> 'shown')::boolean and d.key <> all (v_sent)
    and (coalesce(f.target, 'applications') = 'applications' or not exists (
      select 1 from app.applications o where o.lead_id = v_app.lead_id and o.id <> v_app.id and o.status = 'draft' and o.deleted_at is null));
  -- And answers to own questions these forms no longer ask, or whose option they dropped.
  select v_hidden || coalesce(jsonb_object_agg(k, null), '{}') into v_hidden
  from jsonb_object_keys(v_app.form_answers) k where coalesce(v_state -> 'fields' -> k -> 'value', 'null') = 'null';
  -- The facts of the person it is sent with.
  select coalesce(array_agg(d.key order by d.key), '{}') into v_keys
  from jsonb_each(v_state -> 'fields') d join app.form_fields() f on f.key = d.key
  where f.target <> 'applications' and (d.value ->> 'shown')::boolean and d.value -> 'value' <> 'null';
  perform app.write_application_fields(p_application_id, v_hidden);

  v_seq := nextval('app.application_number_seq')::text;
  v_number := 'NA-A' || to_char(now() at time zone 'Asia/Kolkata', 'YY') || '-' || lpad(v_seq, greatest(6, length(v_seq)), '0');
  update app.applications a set status = 'submitted', submitted_at = now(), updated_at = now(), application_number = v_number,
    form_ids = v_form_ids, sent_keys = v_keys where a.id = p_application_id;
  insert into app.application_status_history (tenant_id, application_id, from_status, to_status, actor_id, created_by)
  values (v_app.tenant_id, p_application_id, 'draft', 'submitted', app.uid(), app.uid());
  return jsonb_build_object('submitted', true, 'code', 'ok', 'application_number', v_number);
end
$$;

revoke all on function app.verhoeff_valid(text), app.redact_aadhaar(text), app.contains_aadhaar(text), app.field_value(text, boolean, text[], jsonb),
  app.application_form_ids(uuid), app.application_form(uuid), app.application_values(uuid), app.sent_keys(uuid), app.application_state(uuid), app.application_missing(jsonb),
  app.write_application_fields(uuid, jsonb), app.lock_profile(uuid), app.intake_open(uuid), app.programme_takes_applications(uuid),
  app.programme_choice_problem(uuid[]), app.lock_draft(uuid) from public;
grant execute on function app.verhoeff_valid(text), app.redact_aadhaar(text), app.contains_aadhaar(text), app.field_value(text, boolean, text[], jsonb),
  app.application_form_ids(uuid), app.application_form(uuid), app.application_values(uuid), app.sent_keys(uuid), app.application_state(uuid), app.application_missing(jsonb),
  app.write_application_fields(uuid, jsonb), app.lock_profile(uuid), app.intake_open(uuid), app.programme_takes_applications(uuid),
  app.programme_choice_problem(uuid[]), app.lock_draft(uuid) to app_owner;

alter function api.application_options(uuid) owner to app_owner;
alter function api.my_applications() owner to app_owner;
alter function api.start_application(uuid, uuid, uuid[]) owner to app_owner;
alter function api.set_programme_choices(uuid, uuid[]) owner to app_owner;
alter function api.get_my_application(uuid) owner to app_owner;
alter function api.save_application_fields(uuid, jsonb, jsonb) owner to app_owner;
alter function api.submit_application(uuid) owner to app_owner;
revoke all on function api.application_options(uuid), api.my_applications(), api.start_application(uuid, uuid, uuid[]), api.set_programme_choices(uuid, uuid[]),
  api.get_my_application(uuid), api.save_application_fields(uuid, jsonb, jsonb), api.submit_application(uuid) from public, anon;
grant execute on function api.application_options(uuid), api.my_applications(), api.start_application(uuid, uuid, uuid[]), api.set_programme_choices(uuid, uuid[]),
  api.get_my_application(uuid), api.save_application_fields(uuid, jsonb, jsonb), api.submit_application(uuid) to authenticated;
