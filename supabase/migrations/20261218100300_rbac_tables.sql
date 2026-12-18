-- R1-M3: roles, permissions, who holds them and where (blueprint 2.3 and 4.5).
-- roles, permissions and role_permissions are generated from rbac.yaml (see the rbac_seed migration).
-- They are definitions shared by the whole project, so they carry no tenant_id.

create table app.roles (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  kind text not null check (kind in ('staff', 'account_holder')),
  holder_kind text check (holder_kind in ('self', 'parent')),
  created_at timestamptz not null default now(),
  check ((kind = 'account_holder') = (holder_kind is not null))
);

create table app.permissions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  note text,
  created_at timestamptz not null default now()
);

-- scope is one of the codes of blueprint 4.2. limited marks a grant that carries a qualifier RLS
-- cannot express (an asterisk, a degree sign, a section sign, a hash in 4.3); app.can() skips
-- limited grants unless the caller opts in.
create table app.role_permissions (
  role_id uuid not null references app.roles (id),
  permission_id uuid not null references app.permissions (id),
  scope text not null check (scope in ('A', 'T', 'O', 'S', 'G', 'Q', 'R', 'L', 'Y', 'Agg')),
  qualifier text,
  limited boolean not null default false,
  primary key (role_id, permission_id),
  check (limited = (qualifier is not null))
);

-- A staff profile. Its id is the auth user id, so owner_id = auth.uid() style checks need no join.
create table app.staff_users (
  id uuid primary key references auth.users (id) on delete restrict,
  tenant_id uuid not null references app.tenants (id),
  name text not null,
  work_email text,
  status text not null default 'active' check (status in ('invited', 'active', 'suspended', 'left')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz
);

-- The person who signs in on the applicant side. kind = self is the applicant (role APL);
-- kind = parent is the parent or guardian of a minor (role GRD).
create table app.account_holders (
  id uuid primary key references auth.users (id) on delete restrict,
  tenant_id uuid not null references app.tenants (id),
  name text,
  kind text not null check (kind in ('self', 'parent')),
  digilocker_ref text,
  digilocker_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz
);

create table app.teams (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  name text not null,
  programme_ids uuid[] not null default '{}',
  region text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz
);

-- A user holds a role with parameters. The role says what kind of scope applies (rbac.yaml);
-- the membership says which team, programmes and queue stages. Empty means none, never all.
-- A revoked membership (revoked_at) or one past valid_to stops counting on the next query.
create table app.memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  staff_user_id uuid not null references app.staff_users (id),
  role_id uuid not null references app.roles (id),
  team_id uuid references app.teams (id),
  programme_ids uuid[] not null default '{}',
  queue_stages text[] not null default '{}',
  valid_from timestamptz not null default now(),
  valid_to timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  check (valid_to is null or valid_to > valid_from)
);

create index staff_users_tenant_idx on app.staff_users (tenant_id);
create index account_holders_tenant_idx on app.account_holders (tenant_id);
create index teams_tenant_idx on app.teams (tenant_id);
create index memberships_staff_idx on app.memberships (staff_user_id);
create index memberships_tenant_idx on app.memberships (tenant_id);
