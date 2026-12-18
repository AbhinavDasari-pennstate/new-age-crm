-- R1-M3: tenant settings and the institution structure (blueprint 2.1, 2.3). All P0 or P1.

create table app.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  aishe_code text,
  state text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz
);

-- One project is one college (2.1). The single row names its tenant; app.tenant_id() reads it,
-- never a JWT claim. There is no custom access token hook.
create table app.settings (
  singleton boolean primary key default true check (singleton),
  tenant_id uuid not null references app.tenants (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table app.campuses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  name text not null,
  aishe_code text,
  city text,
  state text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz
);

create table app.departments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  campus_id uuid references app.campuses (id),
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz
);

create table app.programmes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  department_id uuid references app.departments (id),
  name text not null,
  level text not null check (level in ('UG', 'PG', 'PhD', 'Diploma')),
  duration_months integer check (duration_months > 0),
  eligibility_rule jsonb not null default '{}'::jsonb,
  entrance_basis text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz
);

create table app.intakes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  academic_year text not null,
  opens_on date,
  closes_on date,
  fee_schedule_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz,
  check (closes_on is null or opens_on is null or closes_on >= opens_on)
);

create index campuses_tenant_idx on app.campuses (tenant_id);
create index departments_tenant_idx on app.departments (tenant_id);
create index programmes_tenant_idx on app.programmes (tenant_id);
create index intakes_tenant_idx on app.intakes (tenant_id);
