-- R1-M3: leads and the tables split out of them (blueprint 2.2, 2.3, 4.5 item 5).
-- leads holds the P2 list data and only masked copies of contact data. lead_contact holds the
-- contact ciphertext and lead_sensitive the P3 facts, each under stricter policies.

create table app.leads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  enquiry_ref text not null,
  first_name text,
  last_name text,
  phone_bidx text,
  phone_masked text,
  email_bidx text,
  email_masked text,
  state text,
  city text,
  interested_programme_ids uuid[] not null default '{}',
  source text,
  campaign text,
  utm jsonb not null default '{}'::jsonb,
  stage text not null default 'new',
  owner_id uuid references app.staff_users (id),
  team_id uuid references app.teams (id),
  dob_declared date,
  dob_verified date,
  marketing_blocked boolean not null default false,
  verified_at timestamptz,
  erasure_state text not null default 'none' check (erasure_state in ('none', 'restricted')),
  legal_hold boolean not null default false,
  erase_after date,
  duplicate_of uuid references app.leads (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz,
  unique (tenant_id, enquiry_ref)
);

create table app.lead_contact (
  lead_id uuid primary key references app.leads (id) on delete cascade,
  tenant_id uuid not null references app.tenants (id),
  phone_enc bytea,
  email_enc bytea,
  alt_phone_enc bytea,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);

create table app.lead_sensitive (
  lead_id uuid primary key references app.leads (id) on delete cascade,
  tenant_id uuid not null references app.tenants (id),
  category_declared text,
  pwd_flag boolean not null default false,
  family_income_band text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);

-- Which profiles an account holder owns or may see. A profile has exactly one owner.
create table app.account_profile_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  account_holder_id uuid not null references app.account_holders (id),
  lead_id uuid not null references app.leads (id) on delete cascade,
  relation text not null check (relation in ('self', 'parent', 'legal_guardian')),
  owner boolean not null default false,
  can_view boolean not null default false,
  can_pay boolean not null default false,
  consent_giver boolean not null default false,
  linked_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (account_holder_id, lead_id)
);
create unique index account_profile_links_one_owner on app.account_profile_links (lead_id) where owner;

create index leads_tenant_team_idx on app.leads (tenant_id, team_id);
create index leads_tenant_owner_idx on app.leads (tenant_id, owner_id);
create index leads_tenant_stage_idx on app.leads (tenant_id, stage);
create index lead_contact_tenant_idx on app.lead_contact (tenant_id);
create index lead_sensitive_tenant_idx on app.lead_sensitive (tenant_id);
create index account_profile_links_holder_idx on app.account_profile_links (account_holder_id);

-- Every table of the R1 access model: owned by app_owner, RLS enabled and forced, closed to the
-- client roles. A policy is the only way in (20261218100600_rls_policies.sql).
do
$$
declare
  t text;
begin
  foreach t in array array[
    'tenants', 'settings', 'campuses', 'departments', 'programmes', 'intakes',
    'roles', 'permissions', 'role_permissions', 'staff_users', 'account_holders', 'teams', 'memberships',
    'leads', 'lead_contact', 'lead_sensitive', 'account_profile_links'
  ]
  loop
    execute format('alter table app.%I owner to app_owner', t);
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('revoke all on table app.%I from public, anon, authenticated, service_role', t);
  end loop;
end
$$;
