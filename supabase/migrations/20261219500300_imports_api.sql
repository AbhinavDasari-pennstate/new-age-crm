-- R1-M9: Imports (blueprint 7.10). The file itself never comes here: the application reads the sheet in memory, drops every row with no
-- adult date of birth, and passes the adult rows to api.create_lead one by one, so an imported lead is made the way any lead is
-- (the duplicate pairs, the enquiry reference, the assignment rules). These functions keep the run: its state, its counts, its error rows.
--   api.import_start       A run is opened for an uploaded file.   uploaded
--   api.import_checked     The dry run is done; counts and error rows are stored.   uploaded -> checked
--   api.import_begin       The go. One caller wins; a second click is refused.   checked -> importing
--   api.import_finish      The import is over; the final counts.   importing -> done
--   api.import_fail, api.import_cancel                          the other ends
--   api.existing_contacts  Which blind indexes already belong to a lead, for the duplicate count. Indexes in, indexes out, no value.
--   api.list_imports, api.get_import                            the page
--   api.svc_expire_imports A run left open for too long is closed and its id returned, so the worker can delete the file.
-- Everything here needs lead.import (the director and the administrator in R1) and a second factor.

create function app.import_gate(p_kind text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() or not app.can_wide('lead.import') then
    perform app.audit_denied(p_kind, 'not_permitted', 'import_runs');
    return 'not_permitted';
  end if;
  if app.mfa_ok() is not true then
    perform app.audit_denied(p_kind, 'mfa_required', 'import_runs');
    return 'mfa_required';
  end if;
  return null;
end
$$;

create function api.import_start(p_id uuid, p_source text, p_consent_basis text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.import_gate('import_start');
  v_id uuid := coalesce(p_id, gen_random_uuid());
begin
  if v_code is not null then
    return jsonb_build_object('started', false, 'code', v_code);
  end if;
  if nullif(btrim(p_source), '') is null or char_length(btrim(p_source)) > 80 or p_consent_basis is null or p_consent_basis not in ('none', 'column', 'signed') then
    return jsonb_build_object('started', false, 'code', 'invalid');
  end if;
  insert into app.import_runs (id, tenant_id, source, consent_basis, created_by)
  values (v_id, app.tenant_id(), btrim(p_source), p_consent_basis, app.uid());
  return jsonb_build_object('started', true, 'id', v_id);
end
$$;

-- p_counts: the six numbers of the dry run (rows, to_create, dropped_dob, duplicates, errors, without_consent). p_errors: row numbers and
-- reason codes (the table's guard refuses anything else).
create function api.import_checked(p_id uuid, p_counts jsonb, p_errors jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.import_gate('import_check');
  k text;
  v_n integer;
begin
  if v_code is not null then
    return jsonb_build_object('checked', false, 'code', v_code);
  end if;
  if p_counts is null or jsonb_typeof(p_counts) <> 'object' or p_errors is null or jsonb_typeof(p_errors) <> 'array' then
    return jsonb_build_object('checked', false, 'code', 'invalid');
  end if;
  foreach k in array array['rows', 'to_create', 'dropped_dob', 'duplicates', 'errors', 'without_consent']
  loop
    if jsonb_typeof(p_counts -> k) is distinct from 'number' or (p_counts ->> k)::numeric < 0 or (p_counts ->> k)::numeric <> trunc((p_counts ->> k)::numeric) then
      return jsonb_build_object('checked', false, 'code', 'invalid');
    end if;
  end loop;
  begin
    update app.import_runs r
    set status = 'checked', rows_total = (p_counts ->> 'rows')::integer, to_create = (p_counts ->> 'to_create')::integer,
        dropped_dob = (p_counts ->> 'dropped_dob')::integer, duplicates = (p_counts ->> 'duplicates')::integer,
        error_count = (p_counts ->> 'errors')::integer, without_consent = (p_counts ->> 'without_consent')::integer,
        errors = p_errors, updated_at = now()
    where r.id = p_id and r.status = 'uploaded';
    get diagnostics v_n = row_count;
  exception when check_violation or invalid_parameter_value then
    return jsonb_build_object('checked', false, 'code', 'invalid');
  end;
  if v_n = 0 then
    return jsonb_build_object('checked', false, 'code', 'not_ready');
  end if;
  return jsonb_build_object('checked', true);
end
$$;

-- The one atomic step between the report and the writes: only a run that is checked becomes importing, and only once.
create function api.import_begin(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.import_gate('import_begin');
  v_n integer;
begin
  if v_code is not null then
    return jsonb_build_object('begun', false, 'code', v_code);
  end if;
  update app.import_runs r set status = 'importing', updated_at = now() where r.id = p_id and r.status = 'checked';
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('begun', false, 'code', 'not_ready');
  end if;
  return jsonb_build_object('begun', true);
end
$$;

-- The import is over. p_created leads were written; p_dropped rows the database itself refused as under 18 (counted with the rows dropped at the
-- gate); p_errors the rows that could not be saved. Row numbers and reason codes only.
create function api.import_finish(p_id uuid, p_created integer, p_dropped integer, p_without_consent integer, p_errors jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.import_gate('import_finish');
  v_n integer;
  v_failed integer;
begin
  if v_code is not null then
    return jsonb_build_object('finished', false, 'code', v_code);
  end if;
  if p_errors is null or jsonb_typeof(p_errors) <> 'array' or coalesce(p_created, -1) < 0 or coalesce(p_dropped, -1) < 0 or coalesce(p_without_consent, -1) < 0 then
    return jsonb_build_object('finished', false, 'code', 'invalid');
  end if;
  select count(*) into v_failed from jsonb_array_elements(p_errors) e where e ->> 'reason' = 'create_failed';
  begin
    update app.import_runs r
    set status = 'done', created_count = p_created, dropped_dob = r.dropped_dob + p_dropped, without_consent = p_without_consent,
        error_count = r.error_count + v_failed,
        errors = coalesce((select jsonb_agg(x order by (x ->> 'row')::integer) from jsonb_array_elements(r.errors || p_errors) x), '[]'::jsonb),
        finished_at = now(), updated_at = now()
    where r.id = p_id and r.status = 'importing';
    get diagnostics v_n = row_count;
  exception when check_violation or invalid_parameter_value then
    return jsonb_build_object('finished', false, 'code', 'invalid');
  end;
  if v_n = 0 then
    return jsonb_build_object('finished', false, 'code', 'not_ready');
  end if;
  return jsonb_build_object('finished', true);
end
$$;

create function api.import_fail(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.import_gate('import_fail');
  v_n integer;
begin
  if v_code is not null then
    return jsonb_build_object('failed', false, 'code', v_code);
  end if;
  update app.import_runs r set status = 'failed', finished_at = now(), updated_at = now() where r.id = p_id and r.status in ('uploaded', 'checked', 'importing');
  get diagnostics v_n = row_count;
  return jsonb_build_object('failed', v_n > 0);
end
$$;

create function api.import_cancel(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.import_gate('import_cancel');
  v_n integer;
begin
  if v_code is not null then
    return jsonb_build_object('cancelled', false, 'code', v_code);
  end if;
  update app.import_runs r set status = 'cancelled', finished_at = now(), updated_at = now() where r.id = p_id and r.status in ('uploaded', 'checked');
  get diagnostics v_n = row_count;
  return jsonb_build_object('cancelled', v_n > 0);
end
$$;

-- Of these blind indexes, the ones that already belong to a live lead. The caller can read every lead (director, administrator), so
-- this is no wider than the lead list; it takes and returns indexes only, never a number or an address.
create function api.existing_contacts(p_phone_indexes text[], p_email_indexes text[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() or not app.can_wide('lead.import') or app.mfa_ok() is not true then
    return null;
  end if;
  if cardinality(coalesce(p_phone_indexes, '{}')) > 5000 or cardinality(coalesce(p_email_indexes, '{}')) > 5000 then
    return null;
  end if;
  return jsonb_build_object(
    'phone', coalesce((select jsonb_agg(distinct l.phone_bidx) from app.leads l where l.phone_bidx = any (coalesce(p_phone_indexes, '{}')) and l.deleted_at is null), '[]'::jsonb),
    'email', coalesce((select jsonb_agg(distinct l.email_bidx) from app.leads l where l.email_bidx = any (coalesce(p_email_indexes, '{}')) and l.deleted_at is null), '[]'::jsonb)
  );
end
$$;

create function api.list_imports(p_limit integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() or not app.can_wide('lead.import') or app.mfa_ok() is not true then
    return null;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'source', r.source, 'consent_basis', r.consent_basis, 'status', r.status, 'rows', r.rows_total, 'to_create', r.to_create,
      'created', r.created_count, 'dropped_dob', r.dropped_dob, 'duplicates', r.duplicates, 'errors', r.error_count, 'without_consent', r.without_consent,
      'created_at', r.created_at, 'finished_at', r.finished_at, 'by', app.staff_display_name(r.created_by)) order by r.created_at desc, r.id)
    from (select * from app.import_runs x order by x.created_at desc, x.id limit least(greatest(coalesce(p_limit, 30), 1), 100)) r), '[]'::jsonb);
end
$$;

create function api.get_import(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if not app.is_staff() or not app.can_wide('lead.import') or app.mfa_ok() is not true then
    return null;
  end if;
  select jsonb_build_object(
      'id', r.id, 'source', r.source, 'consent_basis', r.consent_basis, 'status', r.status, 'rows', r.rows_total, 'to_create', r.to_create,
      'created', r.created_count, 'dropped_dob', r.dropped_dob, 'duplicates', r.duplicates, 'errors', r.error_count, 'without_consent', r.without_consent,
      'created_at', r.created_at, 'finished_at', r.finished_at, 'by', app.staff_display_name(r.created_by), 'error_rows', r.errors)
  into v_out from app.import_runs r where r.id = p_id;
  return v_out;
end
$$;

-- The job that keeps files from outliving their run: a run still open after p_hours is closed (failed if it was writing, cancelled if
-- it was waiting) and its id comes back, so the worker deletes whatever the import store still holds for it. The migration role does it:
-- the job has no signed-in caller.
create function app.expire_imports(p_hours integer)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  with x as (
    update app.import_runs r
    set status = case when r.status = 'importing' then 'failed' else 'cancelled' end, finished_at = now(), updated_at = now()
    where r.tenant_id = app.tenant_id() and r.status in ('uploaded', 'checked', 'importing')
      and r.updated_at < now() - make_interval(hours => least(greatest(coalesce(p_hours, 24), 1), 720))
    returning r.id
  )
  select coalesce(array_agg(x.id order by x.id), '{}') into v_ids from x;
  return v_ids;
end
$$;

create function api.svc_expire_imports(p_hours integer default 24)
returns uuid[]
language sql
security definer
set search_path = ''
as $$ select app.expire_imports(p_hours) $$;

do
$$
declare
  f text;
begin
  foreach f in array array[
    'api.import_start(uuid, text, text)', 'api.import_checked(uuid, jsonb, jsonb)', 'api.import_begin(uuid)',
    'api.import_finish(uuid, integer, integer, integer, jsonb)', 'api.import_fail(uuid)', 'api.import_cancel(uuid)',
    'api.existing_contacts(text[], text[])', 'api.list_imports(integer)', 'api.get_import(uuid)', 'api.svc_expire_imports(integer)'
  ]
  loop
    execute format('alter function %s owner to app_owner', f);
    execute format('revoke all on function %s from public', f);
    if f like 'api.svc\_%' then
      execute format('grant execute on function %s to service_role', f);
    else
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
end
$$;

revoke all on function app.import_gate(text), app.expire_imports(integer) from public;
grant execute on function app.import_gate(text), app.expire_imports(integer) to app_owner;
