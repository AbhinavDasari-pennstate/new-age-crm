-- R1-M13 review fix 3: a row of an import that holds an Aadhaar number in a name or a place is left out whole (blueprint C-4), and the error file
-- says so with one more reason code. The rest of the guard is the one of R1-M9, unchanged; the list of reasons in the code is
-- packages/core/src/imports/check.ts and the test packages/core/src/nba/sql-lists.test.ts keeps the two the same.
create or replace function app.import_runs_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  e jsonb;
begin
  -- The error list is a row number and a reason code. Anything else is refused, so a name or a number cannot be put here by mistake.
  for e in select x from jsonb_array_elements(new.errors) as x
  loop
    if jsonb_typeof(e) <> 'object' or (select count(*) from jsonb_object_keys(e)) <> 2
       or jsonb_typeof(e -> 'row') is distinct from 'number' or jsonb_typeof(e -> 'reason') is distinct from 'string' then
      raise exception 'import errors hold a row number and a reason code only' using errcode = '23514';
    end if;
    if (e ->> 'row')::numeric <> trunc((e ->> 'row')::numeric) or (e ->> 'row')::numeric < 2 or (e ->> 'row')::numeric > 100000
       or (e ->> 'reason') <> all (array['no_adult_dob', 'name_missing', 'contact_missing', 'phone_invalid', 'email_invalid', 'duplicate_in_file', 'already_a_lead', 'create_failed', 'has_aadhaar']) then
      raise exception 'import errors hold a row number and a reason code only' using errcode = '23514';
    end if;
  end loop;
  if tg_op = 'INSERT' then
    if new.status <> 'uploaded' then
      raise exception 'an import run starts as uploaded' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.tenant_id is distinct from old.tenant_id or new.created_at is distinct from old.created_at or new.created_by is distinct from old.created_by
     or new.source is distinct from old.source or new.consent_basis is distinct from old.consent_basis then
    raise exception 'new row violates row-level security policy for table "import_runs"' using errcode = '42501';
  end if;
  if old.status in ('done', 'failed', 'cancelled') then
    raise exception 'a finished import run is not changed' using errcode = '23001';
  end if;
  if new.status <> old.status and (old.status, new.status) not in (
       ('uploaded', 'checked'), ('uploaded', 'cancelled'), ('uploaded', 'failed'),
       ('checked', 'importing'), ('checked', 'cancelled'), ('checked', 'failed'),
       ('importing', 'done'), ('importing', 'failed')) then
    raise exception 'an import run cannot go from % to %', old.status, new.status using errcode = '23514';
  end if;
  return new;
end
$$;
