-- R1-M4: the writer of audit rows and the triggers that record every write (blueprint 4.5 item 10).
--
-- app.audit_event() is the only way a row gets into audit_log. It decides the actor and the request context
-- itself from the JWT and the request headers PostgREST sets, so a caller cannot choose who it was. The
-- functions here are security definer and owned by the migration role, which bypasses RLS: a client role
-- never writes the table, whatever its policies say.
--
-- Convention for everything that follows (reveal, P3 reads, exports, transitions): a refusal is recorded by
-- RETURNING a refusal after writing its audit row, never by raising, because an exception rolls the audit row
-- back with the rest of the transaction. The HTTP layer turns a refusal into a 403.

-- A request header PostgREST put in request.headers, or null. Never raises.
create function app.request_header(p_name text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v text := nullif(current_setting('request.headers', true), '');
begin
  if v is null then
    return null;
  end if;
  -- X-Forwarded-For keeps its right end: proxies append there, so a long forged prefix cannot push their entries out.
  return nullif(case when lower(p_name) = 'x-forwarded-for' then right((v::jsonb) ->> lower(p_name), 256)
                     else left((v::jsonb) ->> lower(p_name), 256) end, '');
exception when others then
  return null;
end
$$;

-- Who is acting. A signed-in user; a request with no session (the anon role); else a job or a person on a direct
-- connection, named system:<job> (the job sets app.job for its transaction) or system:<database user>.
create function app.audit_actor(out o_kind text, out o_id uuid, out o_label text)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_uid uuid := app.uid();
begin
  if v_uid is not null then
    o_kind := 'user';
    o_id := v_uid;
  elsif app.jwt() ->> 'role' = 'anon' then
    o_kind := 'user';
    o_label := 'anonymous';
  else
    o_kind := 'system';
    o_label := 'system:' || coalesce(nullif(current_setting('app.job', true), ''), session_user::text);
  end if;
end
$$;

-- Write one audit row. p_detail holds small facts (a refusal code, a count), never personal data, never a field value.
create function app.audit_event(
  p_action text,
  p_table text default null,
  p_row_id text default null,
  p_fields text[] default '{}',
  p_reason text default null,
  p_detail jsonb default '{}'::jsonb,
  p_tenant uuid default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor record;
  v_id bigint;
begin
  select * into v_actor from app.audit_actor();
  insert into app.audit_log (
    tenant_id, actor_kind, actor_id, actor_label, action, table_name, row_id, fields, reason, detail,
    ip, user_agent, request_id, prev_hash, hash
  ) values (
    coalesce(p_tenant, app.tenant_id()), v_actor.o_kind, v_actor.o_id, v_actor.o_label, p_action, p_table, p_row_id,
    coalesce(p_fields, '{}'), p_reason, coalesce(p_detail, '{}'::jsonb),
    -- The whole chain as received, capped. Proxies append to the right, so the left of it is what the caller wrote: no part
    -- of it is trusted here, and the leftmost entry is never taken alone as the caller's address. The cap keeps the right
    -- end, where the platform's own entries are.
    nullif(right(btrim(coalesce(app.request_header('x-forwarded-for'), app.request_header('x-real-ip'), '')), 200), ''),
    app.request_header('user-agent'),
    coalesce(app.request_header('x-request-id'), app.request_header('x-amzn-trace-id')),
    app.audit_genesis(), app.audit_genesis()
  )
  returning id into v_id;
  return v_id;
end
$$;

-- The row trigger: one audit row per inserted, updated or deleted row. tg_argv names the primary key columns.
-- It records column names only: for an insert the columns that hold a value, for an update the ones that changed.
create function app.audit_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_old jsonb;
  v_fields text[];
  v_row_id text;
  v_tenant uuid;
begin
  if tg_op = 'DELETE' then
    v_row := to_jsonb(old);
    v_fields := '{}';
  elsif tg_op = 'INSERT' then
    v_row := to_jsonb(new);
    select coalesce(array_agg(e.key order by e.key collate "C"), '{}') into v_fields
    from jsonb_each(v_row) e where e.value <> 'null'::jsonb;
  else
    v_row := to_jsonb(new);
    v_old := to_jsonb(old);
    select coalesce(array_agg(e.key order by e.key collate "C"), '{}') into v_fields
    from jsonb_each(v_row) e where e.value is distinct from (v_old -> e.key);
  end if;

  select string_agg(v_row ->> k, ':' order by n) into v_row_id from unnest(tg_argv) with ordinality as u(k, n);
  v_tenant := case when tg_table_name = 'tenants' then (v_row ->> 'id')::uuid else (v_row ->> 'tenant_id')::uuid end;

  perform app.audit_event(lower(tg_op), tg_table_name, v_row_id, v_fields, null, '{}'::jsonb, v_tenant);
  return null;
end
$$;

create function app.audit_truncate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.audit_event('truncate', tg_table_name);
  return null;
end
$$;

revoke all on function
  app.request_header(text), app.audit_actor(), app.audit_event(text, text, text, text[], text, jsonb, uuid),
  app.audit_write(), app.audit_truncate()
from public;
grant execute on function
  app.request_header(text), app.audit_actor(), app.audit_event(text, text, text, text[], text, jsonb, uuid)
to app_owner;

-- Every table of the access model (not the log itself). A table added later must add its own triggers here;
-- the pgTAP guard in audit_chain.test.sql fails until it does.
do
$$
declare
  t record;
begin
  for t in
    select * from (values
      ('tenants', array['id']), ('settings', array['singleton']), ('campuses', array['id']), ('departments', array['id']),
      ('programmes', array['id']), ('intakes', array['id']), ('roles', array['id']), ('permissions', array['id']),
      ('role_permissions', array['role_id', 'permission_id']), ('staff_users', array['id']), ('account_holders', array['id']),
      ('teams', array['id']), ('memberships', array['id']), ('leads', array['id']), ('lead_contact', array['lead_id']),
      ('lead_sensitive', array['lead_id']), ('account_profile_links', array['id'])
    ) v(name, pk)
  loop
    execute format(
      'create trigger audit_write after insert or update or delete on app.%I for each row execute function app.audit_write(%s)',
      t.name, (select string_agg(quote_literal(k), ', ') from unnest(t.pk) k)
    );
    execute format('create trigger audit_truncate after truncate on app.%I for each statement execute function app.audit_truncate()', t.name);
    -- Always, so a session in replica mode cannot write a row that is not audited.
    execute format('alter table app.%I enable always trigger audit_write', t.name);
    execute format('alter table app.%I enable always trigger audit_truncate', t.name);
  end loop;
end
$$;
