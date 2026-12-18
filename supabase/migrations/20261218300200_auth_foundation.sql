-- R1-M5: the tables behind sign-in and the Users and Roles page.
--
--   app.roles.second_approval       granting this role needs a second approver (seeded from rbac.yaml)
--   app.settings.staff_email_domains  the email domains of the college that staff may sign in with
--   app.membership_grants           every request to give someone a role: pending, approved, applied
--   app.otp_requests, app.otp_lockouts  OTP abuse counters (hashes only), reached by definer functions only
--
-- The same follow-up that asked for soft-delete handling (R1-M3 review, item 2) asked that no one grants
-- themselves a role and that granting the director role needs a second approver. The memberships
-- policies below enforce both at the table, so no function written later can forget them.

alter table app.roles add column second_approval boolean not null default false;

alter table app.settings add column staff_email_domains text[] not null default '{}';
-- Lower case, no spaces: the sign-in check compares the part after the @ of a lower-cased address.
alter table app.settings add constraint settings_staff_email_domains_clean
  check (staff_email_domains::text = lower(staff_email_domains::text) and staff_email_domains::text !~ '\s');

-- A request to give a person a role. A person who has signed in is named by target_staff_user_id; one
-- who has not signed in yet is named by target_email and gets their staff row and membership when they
-- sign in with their college account (api.claim_staff_access). Roles that need a second approver start
-- as 'pending'; the rest start as 'approved'.
create table app.membership_grants (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  target_staff_user_id uuid references app.staff_users (id),
  target_email text,
  target_name text,
  role_id uuid not null references app.roles (id),
  team_id uuid references app.teams (id),
  programme_ids uuid[] not null default '{}',
  queue_stages text[] not null default '{}',
  valid_to timestamptz,
  second_approval_required boolean not null default false,
  requested_by uuid not null references app.staff_users (id),
  approved_by uuid references app.staff_users (id),
  status text not null default 'pending' check (status in ('pending', 'approved', 'applied', 'rejected', 'cancelled')),
  applied_membership_id uuid references app.memberships (id),
  expires_at timestamptz not null default now() + interval '14 days',
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  constraint membership_grants_has_target check (target_staff_user_id is not null or target_email is not null),
  constraint membership_grants_email_clean check (target_email is null or target_email = lower(btrim(target_email))),
  -- no one asks for a role for themselves
  constraint membership_grants_not_self check (target_staff_user_id is distinct from requested_by),
  -- the approver is a third person: not the requester and not the person who receives the role
  constraint membership_grants_third_approver check (not second_approval_required or approved_by is null or (approved_by <> requested_by and approved_by is distinct from target_staff_user_id)),
  -- a grant that needs a second approver is not approved or applied without one
  constraint membership_grants_approver_present check (not second_approval_required or status not in ('approved', 'applied') or approved_by is not null)
);

create index membership_grants_tenant_idx on app.membership_grants (tenant_id);
create index membership_grants_email_idx on app.membership_grants (target_email) where status = 'approved';
create index membership_grants_target_idx on app.membership_grants (target_staff_user_id);

-- A grant keeps what it was asked for, and only moves forward: pending to approved, rejected or
-- cancelled; approved to applied or cancelled. Nothing leaves applied, rejected or cancelled. When a
-- signed-in person writes the row, an approval is recorded in the approver's own name: nobody
-- attributes an approval to someone else.
create function app.membership_grants_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := app.uid();
begin
  if v_uid is not null and new.approved_by is not null and new.approved_by <> v_uid
     and (tg_op = 'INSERT' or new.approved_by is distinct from old.approved_by) then
    raise exception 'an approval is recorded in the approver''s own name' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    return new;
  end if;
  if new.tenant_id is distinct from old.tenant_id
     or (new.target_staff_user_id is distinct from old.target_staff_user_id and old.target_staff_user_id is not null)
     or new.target_email is distinct from old.target_email
     or new.role_id is distinct from old.role_id
     or new.requested_by is distinct from old.requested_by
     or new.second_approval_required is distinct from old.second_approval_required then
    raise exception 'a grant keeps what it was asked for' using errcode = '42501';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'pending' and new.status in ('approved', 'rejected', 'cancelled'))
    or (old.status = 'approved' and new.status in ('applied', 'cancelled'))
  ) then
    raise exception 'a grant cannot move from % to %', old.status, new.status using errcode = '42501';
  end if;
  return new;
end
$$;

create trigger membership_grants_guard before insert or update on app.membership_grants
  for each row execute function app.membership_grants_guard();

-- OTP abuse counters. Only hashes are stored (keyed HMAC of the normalised phone or email, and of the
-- caller's address), never the phone, the email or the address itself. No role has a policy on them: the
-- definer functions of 20261218300400_otp_gate.sql are the only way in.
create table app.otp_requests (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('sms', 'email', 'whatsapp')),
  identifier_hash text not null check (identifier_hash <> ''),
  ip_hash text not null check (ip_hash <> ''),
  requested_at timestamptz not null default now(),
  consumed_at timestamptz
);
create index otp_requests_identifier_idx on app.otp_requests (identifier_hash, requested_at desc);
create index otp_requests_ip_idx on app.otp_requests (ip_hash, requested_at desc);
create index otp_requests_channel_idx on app.otp_requests (channel, requested_at desc);

create table app.otp_lockouts (
  id uuid primary key default gen_random_uuid(),
  identifier_hash text not null unique check (identifier_hash <> ''),
  failed_count integer not null default 0 check (failed_count >= 0),
  window_started_at timestamptz not null default now(),
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

do
$$
declare
  t text;
begin
  foreach t in array array['membership_grants', 'otp_requests', 'otp_lockouts']
  loop
    execute format('alter table app.%I owner to app_owner', t);
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('revoke all on table app.%I from public, anon, authenticated, service_role', t);
  end loop;
end
$$;

-- Grants: the administrator at aal2 reads and writes them (blueprint 7.33, Users and Roles). Nobody deletes one.
create policy membership_grants_select on app.membership_grants for select
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'));
create policy membership_grants_insert on app.membership_grants for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage') and requested_by = app.uid());
create policy membership_grants_update on app.membership_grants for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'));

-- The OTP tables answer to nobody directly.
create policy otp_requests_none on app.otp_requests for all using (false) with check (false);
create policy otp_lockouts_none on app.otp_lockouts for all using (false) with check (false);

-- Does a role need a second approver, and has someone else approved this grant? Used by the memberships
-- policies. A grant counts when it names this person and role, has an approver, and either has not been
-- applied yet or was applied to this very membership. That the approver is a third person (not the
-- requester, not the person who receives the role) is a check constraint of the table, not repeated here.
create function app.second_approval_ok(p_membership_id uuid, p_role_id uuid, p_staff_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (select 1 from app.roles r where r.id = p_role_id and r.second_approval)
    or exists (
      select 1 from app.membership_grants g
      where g.tenant_id = app.tenant_id()
        and g.role_id = p_role_id
        and g.target_staff_user_id = p_staff_user_id
        and g.status in ('approved', 'applied')
        and g.approved_by is not null
        and (g.applied_membership_id is null or g.applied_membership_id = p_membership_id)
    )
$$;

revoke all on function app.second_approval_ok(uuid, uuid, uuid), app.membership_grants_guard() from public;
grant execute on function app.second_approval_ok(uuid, uuid, uuid) to app_owner;

-- No one grants or changes their own membership, and the director role needs a second approver, on
-- insert and on update (so a role cannot be switched to director behind the approver's back).
alter policy memberships_insert on app.memberships
  with check (
    tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage')
    and staff_user_id <> app.uid()
    and app.second_approval_ok(id, role_id, staff_user_id)
  );
-- Ending a membership never needs an approver, so a director who leaves can be revoked by one administrator.
alter policy memberships_update on app.memberships
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage') and staff_user_id <> app.uid())
  with check (
    tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage')
    and staff_user_id <> app.uid()
    and (revoked_at is not null or app.second_approval_ok(id, role_id, staff_user_id))
  );
