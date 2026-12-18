-- R1-M4: the two kinds of access that are not writes (blueprint 4.5 item 10).
--   access_denied   a refused reveal (20261218200300), a refused read or export here, a permission error from an
--                   api function, and a 401 or 403 at the HTTP layer (api.log_access_denied).
--   privileged_read a single-record P3 read, an export, a break-glass read and a service-role job.
-- Same convention as reveal: a refusal is returned after its audit row is written, never raised.

-- Does the caller hold `p_perm` at any scope? app.can_wide only counts scopes A and Y; this is for the gate in front
-- of a function that then filters rows by scope (an export for a team leader holds lead.export_masked at T).
create function app.holds_perm(p_perm text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from app.staff_users su
    join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
    join app.role_permissions rp on rp.role_id = m.role_id
    join app.permissions p on p.id = rp.permission_id
    where su.id = app.uid()
      and su.status = 'active'
      and su.tenant_id = app.tenant_id()
      and p.code = p_perm
      and not rp.limited
      and m.revoked_at is null
      and m.valid_from <= now()
      and (m.valid_to is null or m.valid_to > now())
  )
$$;

-- ---- P3 single-record read -------------------------------------------------------------------------------------------

-- The only api function that reads lead_sensitive (the pgTAP guard in mfa_gate.test.sql keeps it that way). It runs
-- under the caller's policy: a caller who may not read the row, or a row that does not exist, both get no_access.
create function api.get_lead_sensitive(p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row app.lead_sensitive;
begin
  select * into v_row from app.lead_sensitive s where s.lead_id = p_lead_id;
  if not found then
    perform app.audit_denied('sensitive_read', 'no_access', 'lead_sensitive', p_lead_id::text);
    return jsonb_build_object('granted', false, 'code', 'no_access');
  end if;
  perform app.audit_event(
    'privileged_read', 'lead_sensitive', p_lead_id::text, array['category_declared', 'family_income_band', 'pwd_flag'],
    null, jsonb_build_object('kind', 'single_record')
  );
  return jsonb_build_object(
    'granted', true, 'code', 'ok',
    'data', jsonb_build_object('category_declared', v_row.category_declared, 'pwd_flag', v_row.pwd_flag, 'family_income_band', v_row.family_income_band)
  );
end
$$;

-- ---- export ---------------------------------------------------------------------------------------------------------

-- Masked leads for a file. Needs lead.export_masked and a second factor; each row also has to be one the caller may
-- read (RLS) and export (scope of the permission), so a team leader exports their team. One privileged_read row
-- records how many rows left.
create function api.export_leads_masked(p_limit integer default 1000)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows jsonb;
  v_n integer;
begin
  if not app.holds_perm('lead.export_masked') then
    perform app.audit_denied('export', 'not_permitted', 'leads');
    return jsonb_build_object('granted', false, 'code', 'not_permitted');
  end if;
  if app.mfa_ok() is not true then
    perform app.audit_denied('export', 'mfa_required', 'leads');
    return jsonb_build_object('granted', false, 'code', 'mfa_required');
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at, x.id), '[]'::jsonb), count(*)::integer into v_rows, v_n
  from (
    select l.id, l.enquiry_ref, l.first_name, l.last_name, l.phone_masked, l.email_masked, l.state, l.city, l.stage,
           l.owner_id, l.team_id, l.created_at
    from app.leads l
    where l.deleted_at is null
      and app.can('lead.export_masked', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids))
    order by l.created_at, l.id
    limit least(greatest(coalesce(p_limit, 1000), 0), 5000)
  ) x;

  perform app.audit_event(
    'privileged_read', 'leads', null,
    array['created_at', 'city', 'email_masked', 'enquiry_ref', 'first_name', 'id', 'last_name', 'owner_id', 'phone_masked', 'stage', 'state', 'team_id'],
    null, jsonb_build_object('kind', 'export', 'rows', v_n)
  );
  return jsonb_build_object('granted', true, 'code', 'ok', 'rows', v_rows);
end
$$;

-- ---- a job or a person with a service key ----------------------------------------------------------------------------

-- A service-role job (the nightly audit shipper, a report) or a break-glass read records itself here. Break-glass
-- needs a reason. p_job becomes the actor: system:<job>. Callable with the service key only.
create function api.record_privileged_read(p_kind text, p_job text, p_table text, p_rows integer, p_note text default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_kind not in ('service_job', 'break_glass') then
    raise exception 'unknown privileged read kind' using errcode = '22023';
  end if;
  if p_job is null or p_job !~ '^[a-z0-9][a-z0-9_-]{0,39}$' then
    raise exception 'job name must be lowercase letters, digits, - and _' using errcode = '22023';
  end if;
  if p_kind = 'break_glass' and char_length(btrim(coalesce(p_note, ''))) < 8 then
    raise exception 'break-glass needs a reason of at least 8 characters' using errcode = '22023';
  end if;
  perform set_config('app.job', p_job, true);
  return app.audit_event(
    'privileged_read', p_table, null, '{}', nullif(btrim(p_note), ''),
    jsonb_build_object('kind', p_kind, 'rows', coalesce(p_rows, 0))
  );
end
$$;

-- ---- 401 and 403 at the HTTP layer ---------------------------------------------------------------------------------

-- Called by the layer in front of PostgREST when it answers 401 or 403, with the caller's own token (an invalid
-- token calls it as anon). The route is a pattern such as /rpc/audit_ship_batch: no ids, no query string, nothing a
-- person typed. A person or the anonymous role gets a small allowance per minute; past it nothing is written for
-- the excess but one alert per hour says it is happening, so the call cannot be used to fill the log.
create function app.log_access_denied(p_route text, p_status integer, p_method text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.uid();
  v_limit integer := case when app.uid() is null then 20 else 60 end;
  v_recent integer;
begin
  if p_status not in (401, 403) or p_route is null or p_route !~ '^/[A-Za-z0-9_./{}:-]{0,119}$'
     or upper(coalesce(p_method, 'GET')) not in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD') then
    return false;
  end if;

  select count(*) into v_recent
  from app.audit_log a
  where a.action = 'access_denied' and a.detail ->> 'kind' = 'http'
    and a.at > clock_timestamp() - interval '1 minute'
    and case when v_uid is null then a.actor_label = 'anonymous' else a.actor_id = v_uid end;
  if v_recent >= v_limit then
    if not exists (
      select 1 from app.audit_log a
      where a.action = 'alert' and a.detail ->> 'kind' = 'access_denied_flood'
        and a.at > clock_timestamp() - interval '1 hour'
        and case when v_uid is null then a.actor_label = 'anonymous' else a.actor_id = v_uid end
    ) then
      perform app.audit_event('alert', null, null, '{}', null, jsonb_build_object('kind', 'access_denied_flood', 'per_minute', v_limit));
    end if;
    return false;
  end if;

  perform app.audit_event(
    'access_denied', null, null, '{}', null,
    jsonb_build_object('kind', 'http', 'code', p_status::text, 'route', p_route, 'method', upper(coalesce(p_method, 'GET')))
  );
  return true;
end
$$;

-- ---- reading the log ------------------------------------------------------------------------------------------------

-- Newest first. RLS decides who sees anything: audit.view at aal2 (the policy on audit_log).
create function api.list_audit(p_limit integer default 100, p_before_id bigint default null, p_action text default null)
returns table (
  id bigint, at timestamptz, actor_kind text, actor_id uuid, actor_label text, action text, table_name text, row_id text,
  fields text[], reason text, detail jsonb, ip text, request_id text
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.at, a.actor_kind, a.actor_id, a.actor_label, a.action, a.table_name, a.row_id,
         a.fields, a.reason, a.detail, a.ip, a.request_id
  from app.audit_log a
  where (p_before_id is null or a.id < p_before_id) and (p_action is null or a.action = p_action)
  order by a.id desc
  limit least(greatest(coalesce(p_limit, 100), 0), 500)
$$;

-- ---- the daily copy to the Object Lock bucket ---------------------------------------------------------------------

-- The row as the TypeScript hash (packages/core/src/audit/hash.ts) wants it, so a shipped file can be checked
-- without the database.
create function app.audit_row_json(r app.audit_log)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', r.id, 'tenantId', r.tenant_id, 'atMicros', (extract(epoch from r.at) * 1000000)::bigint::text,
    'actorKind', r.actor_kind, 'actorId', r.actor_id, 'actorLabel', r.actor_label, 'action', r.action,
    'tableName', r.table_name, 'rowId', r.row_id, 'fields', to_jsonb(r.fields), 'reason', r.reason,
    'detailText', r.detail::text, 'ip', r.ip, 'userAgent', r.user_agent, 'requestId', r.request_id,
    'prevHash', encode(r.prev_hash, 'hex'), 'hash', encode(r.hash, 'hex')
  )
$$;

-- Step 1 of the daily job. Verifies the whole chain against the last shipped tip, then returns the rows since it.
-- The tip is what the bucket says it holds (the job passes p_tip_id and p_tip_hash from its newest object): an attacker
-- with database rights can delete audit_shipped rows, never the locked objects. Without it the newest audit_shipped row
-- in the log is used, which only guards the first run and a job that cannot reach the bucket's listing.
-- When the chain does not verify nothing is returned: an alert row says so and the job fails.
-- Callable with the service key only.
create function app.audit_ship_batch(p_limit integer default 5000, p_tip_id bigint default null, p_tip_hash text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last jsonb;
  v_from bigint;
  v_prev_hash bytea;
  v_check record;
  v_rows jsonb;
begin
  perform set_config('app.job', 'audit-ship', true);
  if p_tip_id is not null then
    if p_tip_hash is null or p_tip_hash !~ '^[0-9a-f]{64}$' then
      raise exception 'bad tip hash' using errcode = '22023';
    end if;
    v_last := jsonb_build_object('to_id', p_tip_id, 'last_hash', p_tip_hash);
  else
    select a.detail into v_last from app.audit_log a where a.action = 'audit_shipped' order by a.id desc limit 1;
  end if;
  v_from := coalesce((v_last ->> 'to_id')::bigint, 0) + 1;
  v_prev_hash := case when v_last is null then app.audit_genesis() else decode(v_last ->> 'last_hash', 'hex') end;

  select * into v_check from app.verify_audit_chain((v_last ->> 'to_id')::bigint, case when v_last is null then null else v_prev_hash end);
  if not v_check.ok then
    perform app.audit_event('alert', null, null, '{}', null, jsonb_build_object('kind', 'chain_broken', 'first_bad_id', v_check.first_bad_id, 'problem', v_check.problem));
    return jsonb_build_object('ok', false, 'problem', v_check.problem, 'first_bad_id', v_check.first_bad_id);
  end if;

  select coalesce(jsonb_agg(app.audit_row_json(a) order by a.id), '[]'::jsonb) into v_rows
  from (select * from app.audit_log where id >= v_from order by id limit least(greatest(coalesce(p_limit, 5000), 1), 50000)) a;

  return jsonb_build_object(
    'ok', true, 'fromId', v_from, 'prevId', v_from - 1, 'prevHash', encode(v_prev_hash, 'hex'),
    'toId', case when jsonb_array_length(v_rows) = 0 then v_from - 1 else (v_rows -> -1 ->> 'id')::bigint end,
    'rows', v_rows
  );
end
$$;

-- Step 2: the object is in the bucket with its retention lock; record it. The row is itself in the chain and goes out
-- in the next batch. A repeat of the same commit (a job retried after a crash) writes nothing new.
create function app.audit_ship_commit(p_from_id bigint, p_to_id bigint, p_last_hash text, p_object_key text, p_version_id text, p_sha256 text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing bigint;
begin
  perform set_config('app.job', 'audit-ship', true);
  if p_to_id < p_from_id or p_last_hash !~ '^[0-9a-f]{64}$' or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'bad audit_shipped arguments' using errcode = '22023';
  end if;
  if not exists (select 1 from app.audit_log a where a.id = p_to_id and a.hash = decode(p_last_hash, 'hex')) then
    raise exception 'the shipped tip is not a row of the log' using errcode = '22023';
  end if;
  select a.id into v_existing from app.audit_log a
  where a.action = 'audit_shipped' and (a.detail ->> 'from_id')::bigint = p_from_id and (a.detail ->> 'to_id')::bigint = p_to_id;
  if v_existing is not null then
    return v_existing;
  end if;
  return app.audit_event(
    'audit_shipped', null, null, '{}', null,
    jsonb_build_object('from_id', p_from_id, 'to_id', p_to_id, 'last_hash', p_last_hash, 'object_key', p_object_key, 'version_id', p_version_id, 'sha256', p_sha256)
  );
end
$$;

-- ---- the exposed surface ------------------------------------------------------------------------------------------------

-- The three functions above that count or read the log itself are postgres-owned in `app`: audit_log has a read policy
-- for audit.view only, so as app_owner under the caller's policy a service job or an anonymous caller would see an
-- empty log. These api functions are thin wrappers.
create function api.log_access_denied(p_route text, p_status integer, p_method text default null)
returns boolean language sql security definer set search_path = ''
as $$ select app.log_access_denied(p_route, p_status, p_method) $$;

create function api.audit_ship_batch(p_limit integer default 5000, p_tip_id bigint default null, p_tip_hash text default null)
returns jsonb language sql security definer set search_path = ''
as $$ select app.audit_ship_batch(p_limit, p_tip_id, p_tip_hash) $$;

create function api.audit_ship_commit(p_from_id bigint, p_to_id bigint, p_last_hash text, p_object_key text, p_version_id text, p_sha256 text)
returns bigint language sql security definer set search_path = ''
as $$ select app.audit_ship_commit(p_from_id, p_to_id, p_last_hash, p_object_key, p_version_id, p_sha256) $$;

-- ---- who may call what -------------------------------------------------------------------------------------------------

alter function api.get_lead_sensitive(uuid) owner to app_owner;
alter function api.export_leads_masked(integer) owner to app_owner;
alter function api.record_privileged_read(text, text, text, integer, text) owner to app_owner;
alter function api.log_access_denied(text, integer, text) owner to app_owner;
alter function api.list_audit(integer, bigint, text) owner to app_owner;
alter function api.audit_ship_batch(integer, bigint, text) owner to app_owner;
alter function api.audit_ship_commit(bigint, bigint, text, text, text, text) owner to app_owner;

revoke all on function
  app.holds_perm(text), app.audit_row_json(app.audit_log), app.log_access_denied(text, integer, text), app.audit_ship_batch(integer, bigint, text),
  app.audit_ship_commit(bigint, bigint, text, text, text, text),
  api.get_lead_sensitive(uuid), api.export_leads_masked(integer), api.record_privileged_read(text, text, text, integer, text),
  api.log_access_denied(text, integer, text), api.list_audit(integer, bigint, text),
  api.audit_ship_batch(integer, bigint, text), api.audit_ship_commit(bigint, bigint, text, text, text, text)
from public;
grant execute on function app.holds_perm(text), app.audit_row_json(app.audit_log), app.log_access_denied(text, integer, text),
  app.audit_ship_batch(integer, bigint, text), app.audit_ship_commit(bigint, bigint, text, text, text, text) to app_owner;
grant execute on function api.get_lead_sensitive(uuid), api.export_leads_masked(integer), api.list_audit(integer, bigint, text) to authenticated;
grant execute on function api.log_access_denied(text, integer, text) to anon, authenticated;
grant execute on function api.record_privileged_read(text, text, text, integer, text), api.audit_ship_batch(integer, bigint, text),
  api.audit_ship_commit(bigint, bigint, text, text, text, text) to service_role;
