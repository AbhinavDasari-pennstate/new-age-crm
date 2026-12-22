-- R2-M1: the R2 tables of blueprint 2.3 (applicants through erp_handovers). Rows arrive with the later milestones; nothing
-- writes them yet. Concessions are R4-B and are not here.
--
-- PII classes (blueprint 2.2): applicant_sensitive, guardians (guardian income), documents (certificates) and the merit,
-- waitlist and seat rows (they carry a person's category) are P3. The policies are in 20261222070100_r2_policies.sql.

create table app.fee_schedules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz
);
alter table app.intakes add constraint intakes_fee_schedule_fk foreign key (fee_schedule_id) references app.fee_schedules (id);

create table app.fee_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  fee_schedule_id uuid not null references app.fee_schedules (id) on delete cascade,
  kind text not null check (kind in ('application_fee', 'admission_fee', 'tuition_first_instalment', 'caution_deposit')),
  amount_paise bigint not null check (amount_paise >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz
);

create table app.refund_policies (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  academic_year text not null,
  -- The dates, flat caps and percentage slabs of one academic session (blueprint 2.3); the refund milestone reads them.
  rules jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz
);

create table app.seat_matrix (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  programme_id uuid not null references app.programmes (id),
  intake_id uuid not null references app.intakes (id),
  category text not null check (category in ('gen', 'ews', 'obc_ncl', 'sc', 'st')),
  horizontal text not null default 'none' check (horizontal in ('none', 'pwd', 'women', 'defence')),
  quota text not null default 'general' check (quota in ('general', 'management', 'nri', 'foreign', 'supernumerary')),
  sanctioned integer not null check (sanctioned >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz,
  unique (intake_id, programme_id, category, horizontal, quota)
);

-- Application-stage details of a profile, one to one with a lead (not with an auth user).
create table app.applicants (
  lead_id uuid primary key references app.leads (id) on delete cascade,
  tenant_id uuid not null references app.tenants (id),
  legal_name text,
  photo_key text,
  gender text,
  nationality text,
  domicile_state text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);

-- P3 and P4 facts of an applicant. Erased hard, so no soft delete.
create table app.applicant_sensitive (
  lead_id uuid primary key references app.leads (id) on delete cascade,
  tenant_id uuid not null references app.tenants (id),
  category text check (category in ('gen', 'ews', 'obc_ncl', 'sc', 'st')),
  category_certificate_no_enc bytea,
  pwd_type_enc bytea,
  pwd_percentage_enc bytea,
  minority_status text,
  religion text,
  family_income_enc bytea,
  passport_no_enc bytea,
  apaar_id_enc bytea,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);

create table app.guardians (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  lead_id uuid not null references app.leads (id) on delete cascade,
  relation text not null check (relation in ('father', 'mother', 'guardian')),
  name text,
  phone_enc bytea,
  email_enc bytea,
  occupation text,
  annual_income_enc bytea,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create index guardians_lead_idx on app.guardians (lead_id);

create table app.academic_records (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  lead_id uuid not null references app.leads (id) on delete cascade,
  board text,
  school text,
  exam_year integer,
  subjects jsonb not null default '[]'::jsonb,
  percentage numeric(5, 2) check (percentage between 0 and 100),
  test_name text,
  roll_number_enc bytea,
  test_score numeric,
  verification_source text check (verification_source in ('digilocker', 'manual')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz
);
create index academic_records_lead_idx on app.academic_records (lead_id);

create table app.applications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  lead_id uuid not null references app.leads (id) on delete cascade,
  intake_id uuid not null references app.intakes (id),
  application_number text,
  -- In order of preference.
  programme_ids uuid[] not null default '{}',
  status text not null default 'draft' check (status in (
    'draft', 'submitted', 'fee_paid', 'under_scrutiny', 'docs_verified', 'under_review', 'shortlisted', 'offer_issued', 'accepted',
    'fee_received', 'checks_complete', 'admission_confirmed', 'erp_handover_acknowledged', 'withdrawn', 'rejected', 'waitlisted')),
  -- One timestamp per admission state (blueprint 7.17b).
  offer_issued_at timestamptz,
  accepted_at timestamptz,
  fee_received_at timestamptz,
  checks_complete_at timestamptz,
  admission_confirmed_at timestamptz,
  erp_handover_acknowledged_at timestamptz,
  quota text not null default 'general' check (quota in ('general', 'management', 'nri', 'foreign', 'supernumerary')),
  -- Form answers never hold category, disability or income: those are applicant_sensitive (C-3).
  form_answers jsonb not null default '{}'::jsonb,
  antiragging_student_ref text,
  antiragging_parent_ref text,
  submitted_at timestamptz,
  withdrawn_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz,
  unique (tenant_id, application_number),
  unique (id, lead_id, intake_id)
);
create unique index applications_one_per_choice on app.applications (lead_id, intake_id, programme_ids) where deleted_at is null;

create table app.application_status_history (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  application_id uuid not null references app.applications (id) on delete cascade,
  from_status text,
  to_status text not null,
  actor_id uuid,
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create index application_status_history_application_idx on app.application_status_history (application_id);

create table app.documents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  application_id uuid not null references app.applications (id) on delete cascade,
  doc_type text not null check (doc_type in (
    'class_10', 'class_12', 'cuet_scorecard', 'category_certificate', 'income_certificate', 'pwd_certificate', 'transfer_certificate',
    'migration', 'photo', 'signature', 'passport', 'oci_card')),
  s3_key text not null,
  sha256 text,
  scan_status text not null default 'pending' check (scan_status in ('pending', 'clean', 'infected', 'error')),
  verification_status text not null default 'pending' check (verification_status in ('pending', 'verified', 'rejected')),
  verified_by uuid,
  rejection_reason text,
  source text not null default 'upload' check (source in ('upload', 'digilocker')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz
);
create index documents_application_idx on app.documents (application_id);

create table app.offers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  application_id uuid not null references app.applications (id) on delete cascade,
  programme_id uuid not null references app.programmes (id),
  quota text not null default 'general' check (quota in ('general', 'management', 'nri', 'foreign', 'supernumerary')),
  category_seat text check (category_seat in ('gen', 'ews', 'obc_ncl', 'sc', 'st')),
  fee_due_paise bigint not null default 0 check (fee_due_paise >= 0),
  expires_at timestamptz,
  status text not null default 'issued' check (status in ('issued', 'accepted', 'declined', 'lapsed', 'withdrawn')),
  letter_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz
);
create index offers_application_idx on app.offers (application_id);

-- Never card data: the gateway ids, the method type and the event ids seen.
create table app.payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  application_id uuid not null references app.applications (id) on delete cascade,
  payer text not null check (payer in ('applicant', 'guardian')),
  razorpay_order_id text,
  razorpay_payment_id text unique,
  purpose text not null check (purpose in ('application_fee', 'admission_fee')),
  method text check (method in ('upi', 'card', 'netbanking', 'offline', 'waiver')),
  amount_paise bigint not null check (amount_paise >= 0),
  status text not null default 'created' check (status in ('created', 'authorized', 'failed', 'captured', 'captured_no_seat', 'duplicate', 'refunded')),
  captured_at timestamptz,
  gateway_event_ids text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create index payments_application_idx on app.payments (application_id);

create table app.refunds (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  application_id uuid not null references app.applications (id) on delete cascade,
  payment_id uuid not null references app.payments (id) on delete cascade,
  reason text not null,
  amount_paise bigint not null check (amount_paise >= 0),
  requested_by uuid,
  approved_by uuid,
  policy_rule text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create index refunds_application_idx on app.refunds (application_id);

create table app.merit_lists (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  programme_id uuid not null references app.programmes (id),
  intake_id uuid not null references app.intakes (id),
  round integer not null check (round >= 1),
  category text not null check (category in ('gen', 'ews', 'obc_ncl', 'sc', 'st')),
  rule_version integer not null default 1,
  generated_by uuid,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  deleted_at timestamptz,
  unique (intake_id, programme_id, round, category)
);

create table app.merit_list_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  merit_list_id uuid not null references app.merit_lists (id) on delete cascade,
  application_id uuid not null references app.applications (id) on delete cascade,
  rank_overall integer not null,
  rank_category integer,
  score numeric not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (merit_list_id, application_id)
);
create index merit_list_entries_application_idx on app.merit_list_entries (application_id);

-- The only record of seat availability (blueprint 7.17a). The application, the lead and the intake of a row must belong
-- together, so the two partial indexes below cannot be walked round with another person's lead id.
create table app.seat_allocations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  seat_matrix_id uuid not null references app.seat_matrix (id),
  application_id uuid not null,
  lead_id uuid not null references app.leads (id) on delete cascade,
  intake_id uuid not null references app.intakes (id),
  status text not null check (status in ('held', 'allocated', 'released')),
  held_at timestamptz,
  expires_at timestamptz,
  allocated_at timestamptz,
  payment_id uuid references app.payments (id) on delete set null,
  released_at timestamptz,
  released_reason text check (released_reason in ('expired', 'declined', 'withdrawn', 'lapsed', 'cancelled', 'upgraded')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  foreign key (application_id, lead_id, intake_id) references app.applications (id, lead_id, intake_id) on delete cascade
);
create index seat_allocations_application_idx on app.seat_allocations (application_id);
-- One held and one allocated seat per applicant per intake. The college policy that turns this off is not a setting yet.
create unique index seat_allocations_one_held on app.seat_allocations (lead_id, intake_id) where status = 'held';
create unique index seat_allocations_one_allocated on app.seat_allocations (lead_id, intake_id) where status = 'allocated';

create table app.waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  programme_id uuid not null references app.programmes (id),
  intake_id uuid not null references app.intakes (id),
  round integer not null check (round >= 1),
  category text not null check (category in ('gen', 'ews', 'obc_ncl', 'sc', 'st')),
  application_id uuid not null references app.applications (id) on delete cascade,
  position integer not null check (position >= 1),
  reason text not null default 'merit' check (reason in ('merit', 'lost_last_seat')),
  promoted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create index waitlist_entries_application_idx on app.waitlist_entries (application_id);

create table app.erp_handovers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  batch_id text not null,
  application_ids uuid[] not null default '{}',
  file_sha256 text,
  exported_at timestamptz,
  acknowledged_at timestamptz,
  acknowledged_by uuid,
  method text check (method in ('erp_file', 'api', 'staff_confirmation')),
  mismatches jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);

-- Owned by app_owner with row level security forced, no client privilege, and every write in the audit log.
do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('fee_schedules', 'id'), ('fee_items', 'id'), ('refund_policies', 'id'), ('seat_matrix', 'id'), ('applicants', 'lead_id'),
      ('applicant_sensitive', 'lead_id'), ('guardians', 'id'), ('academic_records', 'id'), ('applications', 'id'),
      ('application_status_history', 'id'), ('documents', 'id'), ('offers', 'id'), ('payments', 'id'), ('refunds', 'id'),
      ('merit_lists', 'id'), ('merit_list_entries', 'id'), ('seat_allocations', 'id'), ('waitlist_entries', 'id'), ('erp_handovers', 'id')
    ) as v(name, pk)
  loop
    execute format('alter table app.%I owner to app_owner', t.name);
    execute format('alter table app.%I enable row level security', t.name);
    execute format('alter table app.%I force row level security', t.name);
    execute format('revoke all on table app.%I from public, anon, authenticated, service_role', t.name);
    execute format('create trigger audit_write after insert or update or delete on app.%I for each row execute function app.audit_write(%L)', t.name, t.pk);
    execute format('create trigger audit_truncate after truncate on app.%I for each statement execute function app.audit_truncate()', t.name);
    execute format('alter table app.%I enable always trigger audit_write', t.name);
    execute format('alter table app.%I enable always trigger audit_truncate', t.name);
  end loop;
end
$$;
