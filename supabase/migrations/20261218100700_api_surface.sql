-- R1-M3: the exposed surface (blueprint 4.5 item 8). Only the `api` schema is reachable through
-- PostgREST, and it holds functions, never tables or views. Each function is security definer and
-- owned by app_owner, so its queries run under the caller's policies (RLS is forced on the tables).
-- Feature milestones add their own functions here; these two exist so the matrix can be probed
-- through PostgREST.

-- Who the database thinks the caller is. Used by the nav and by the probe.
create function api.whoami()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.uid();
  v_staff app.staff_users;
  v_holder app.account_holders;
begin
  if v_uid is null then
    return jsonb_build_object('kind', 'none', 'aal', app.jwt_aal());
  end if;

  select * into v_staff from app.staff_users su
  where su.id = v_uid and su.tenant_id = app.tenant_id() and su.status = 'active';
  if found then
    return jsonb_build_object(
      'kind', 'staff',
      'id', v_staff.id,
      'aal', app.jwt_aal(),
      'roles', coalesce((
        select jsonb_agg(distinct r.code order by r.code)
        from app.memberships m
        join app.roles r on r.id = m.role_id
        where m.staff_user_id = v_staff.id
          and m.revoked_at is null
          and m.valid_from <= now()
          and (m.valid_to is null or m.valid_to > now())
      ), '[]'::jsonb),
      'teams', to_jsonb(app.my_teams())
    );
  end if;

  select * into v_holder from app.account_holders ah
  where ah.id = v_uid and ah.tenant_id = app.tenant_id();
  if found then
    return jsonb_build_object(
      'kind', 'account_holder',
      'id', v_holder.id,
      'aal', app.jwt_aal(),
      'roles', jsonb_build_array(case v_holder.kind when 'self' then 'APL' else 'GRD' end)
    );
  end if;

  return jsonb_build_object('kind', 'none', 'id', v_uid, 'aal', app.jwt_aal());
end
$$;

-- The lead list: masked columns only, in the caller's scope. RLS decides which rows come back; a
-- caller with no lead.read scope gets an empty list, not an error.
create function api.list_leads(p_limit integer default 100, p_offset integer default 0)
returns table (
  id uuid,
  enquiry_ref text,
  first_name text,
  last_name text,
  phone_masked text,
  email_masked text,
  state text,
  city text,
  stage text,
  owner_id uuid,
  team_id uuid,
  interested_programme_ids uuid[],
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.enquiry_ref, l.first_name, l.last_name, l.phone_masked, l.email_masked, l.state, l.city,
         l.stage, l.owner_id, l.team_id, l.interested_programme_ids, l.created_at
  from app.leads l
  where l.deleted_at is null
  order by l.created_at, l.id
  limit least(greatest(coalesce(p_limit, 100), 0), 500)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

alter function api.whoami() owner to app_owner;
alter function api.list_leads(integer, integer) owner to app_owner;

revoke all on function api.whoami(), api.list_leads(integer, integer) from public;
grant execute on function api.whoami(), api.list_leads(integer, integer) to authenticated;
