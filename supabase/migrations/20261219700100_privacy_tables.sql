-- R1-M12: consent, rights and retention (blueprint 2.3 privacy_requests and retention_policies, 2.4 erasure, 7.30, C-1, C-6).
--
--   privacy_requests   access, correction, erasure, grievance and nomination, each on a 90 day clock. It has no foreign key to the
--                      profile: the record that a request was made and answered outlives the profile (erasure keeps the proof).
--   retention_policies one row per rule, the period blank until the college sets it, never under the one-year floor (C-6).
--   privacy_notices    the 48 hour notice before a retention purge. A queue: the messaging milestone sends and marks it.
--   leads              restricted_at and erasure_request_id say when and why a profile was restricted.
--
-- Rows arrive and change only through definer functions owned by the migration role (supabase/migrations/20261219700300 and
-- 20261219700400), never through a policy: insert, update and delete are none for every role. The audit log is never touched by
-- an erasure: its rows hold ids and column names, no personal values (lawyer item 7 decides whether the log floor binds the college).

-- The floor of C-6 and Rule 8(3): personal data, traffic data and logs stay at least one year from the last processing.
-- Whether it binds a college at all is lawyer item 7; until the lawyer says otherwise the product keeps to it.
create function app.erasure_floor_days()
returns integer
language sql
immutable
set search_path = ''
as $$ select 365 $$;

-- ---- the profile: when it was restricted and by which request -----------------------------------------------------------

alter table app.leads
  add column restricted_at timestamptz,
  add column erasure_request_id uuid;
-- A profile is restricted by an approved erasure (restricted_at) or by the freeze of a profile under 18 that no parent owns (R1-M7,
-- frozen_at, erased by its own job after 15 days). Nothing else sets the state.
alter table app.leads
  add constraint leads_restricted_shape check (
    (restricted_at is null or erasure_state = 'restricted') and (erasure_state <> 'restricted' or restricted_at is not null or frozen_at is not null)
  );

-- The ledger now also records a withdrawal that arrived by a link in a message footer, and the withdrawals an approved erasure
-- writes for every purpose still given (the ledger keeps the proof of consent: lawyer item 7).
alter table app.consents drop constraint consents_channel_check;
alter table app.consents add constraint consents_channel_check
  check (channel in ('web_enquiry', 'widget', 'parent_start', 'staff', 'import', 'portal', 'link', 'erasure'));

-- ---- requests -----------------------------------------------------------------------------------------------------------

create table app.privacy_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  kind text not null check (kind in ('access', 'correction', 'erasure', 'grievance', 'nomination')),
  -- No foreign key on purpose: the request outlives the profile it names.
  lead_id uuid not null,
  -- The reference the person quotes (P1). Kept when the profile is erased, so the request can still be found by it.
  enquiry_ref text not null,
  -- The account holder who asked in the portal; null when the DPO raised it for a person who identified themselves.
  requester_id uuid,
  raised_by text not null check (raised_by in ('portal', 'dpo')),
  -- How the person was identified: signed in to a linked account, or an enquiry reference plus a code sent to a contact on the profile.
  verification_method text not null check (verification_method in ('portal_session', 'enquiry_ref_otp')),
  verified_at timestamptz not null default now(),
  received_at timestamptz not null default now(),
  -- 90 days from receipt (Rule 14(3)); the college may set a shorter target later.
  due_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'awaiting_second', 'approved', 'completed', 'rejected')),
  -- Erasure only: the DPO first, then the Director. Never the same person, never the one who raised it.
  first_approver_id uuid,
  first_approved_at timestamptz,
  second_approver_id uuid,
  second_approved_at timestamptz,
  -- What the person wrote and what the college answered, encrypted by the application with the profile's id bound in. Emptied
  -- when the profile is hard-deleted.
  details_enc bytea,
  response_enc bytea,
  -- A short code for how it ended; the words are in response_enc.
  outcome text check (outcome in ('fulfilled', 'corrected', 'not_corrected', 'recorded', 'resolved', 'erased', 'refused')),
  -- What was done, by name: 'restricted', 'consents_withdrawn', 'contact_deleted', 'messaging_cleared', 'sends_cancelled', 'handover_closed', 'returned_by_director',
  -- 'export_generated', 'hard_deleted'. Never a value.
  actions_taken jsonb not null default '[]'::jsonb check (jsonb_typeof(actions_taken) = 'array'),
  closed_at timestamptz,
  closed_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  check (due_at > received_at),
  -- The second approver is a different person from the first and from the one who raised it: the table says so as well as the function.
  check (second_approver_id is null or (second_approver_id is distinct from first_approver_id and second_approver_id is distinct from created_by)),
  check (kind = 'erasure' or (first_approver_id is null and second_approver_id is null)),
  check (status not in ('approved') or second_approver_id is not null),
  check ((status in ('completed', 'rejected')) = (closed_at is not null))
);
create index privacy_requests_tenant_status_idx on app.privacy_requests (tenant_id, status, due_at);
create index privacy_requests_lead_idx on app.privacy_requests (tenant_id, lead_id);
create index privacy_requests_requester_idx on app.privacy_requests (requester_id) where requester_id is not null;

-- ---- retention ----------------------------------------------------------------------------------------------------------

create table app.retention_policies (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  -- non_converted_lead: a lead in a closed stage. rejected_application and admitted_record join with the admission milestones (R2).
  rule_key text not null check (rule_key in ('non_converted_lead', 'rejected_application', 'admitted_record')),
  -- Days from the last processing. Blank until the college sets it with its lawyer; a blank rule purges nothing.
  period_days integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  unique (tenant_id, rule_key),
  constraint retention_floor check (period_days is null or period_days >= app.erasure_floor_days())
);

-- ---- the 48 hour notice -------------------------------------------------------------------------------------------------

-- Queued by the nightly purge two days before a profile is hard-deleted by a retention rule. The sender (messaging, R1-M10)
-- reads api.svc_pending_privacy_notices and marks the row sent. A profile with no contact left to write to is marked
-- undeliverable at once. No foreign key: the row names the profile only by its reference.
create table app.privacy_notices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  kind text not null default 'pre_erasure' check (kind = 'pre_erasure'),
  lead_id uuid not null,
  enquiry_ref text not null,
  -- The day the purge will delete the profile, if nothing changes before then.
  erase_on date not null,
  queued_at timestamptz not null,
  sent_at timestamptz,
  undeliverable_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (tenant_id, lead_id, erase_on),
  check (sent_at is null or undeliverable_at is null)
);
create index privacy_notices_tenant_idx on app.privacy_notices (tenant_id, sent_at, undeliverable_at);

-- ---- ownership, policies, audit -----------------------------------------------------------------------------------------

do
$$
declare
  t text;
begin
  foreach t in array array['privacy_requests', 'retention_policies', 'privacy_notices']
  loop
    execute format('alter table app.%I owner to app_owner', t);
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('revoke all on table app.%I from public, anon, authenticated, service_role', t);
    execute format('create trigger audit_write after insert or update or delete on app.%I for each row execute function app.audit_write(%L)', t, 'id');
    execute format('create trigger audit_truncate after truncate on app.%I for each statement execute function app.audit_truncate()', t);
    execute format('alter table app.%I enable always trigger audit_write', t);
    execute format('alter table app.%I enable always trigger audit_truncate', t);
  end loop;
end
$$;

-- The requester reads their own requests; the DPO reads every request, with a second factor. The Director reads erasure requests
-- awaiting a second approval through api.list_erasure_approvals, not through this table.
create policy privacy_requests_select on app.privacy_requests for select
  using (tenant_id = app.tenant_id() and (requester_id = app.uid() or (app.mfa_ok() and app.can_wide('privacy.requests'))));

-- The retention rules are the DPO's to read, and the Director's: the Director approves erasures and should see the periods.
create policy retention_policies_select on app.retention_policies for select
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('privacy.requests'));

-- The notice queue is a job's table. The DPO may see that notices are queued.
create policy privacy_notices_select on app.privacy_notices for select
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('privacy.requests'));

-- ---- seeding the rules --------------------------------------------------------------------------------------------------

-- Adds the rules a college does not have and touches none it has. Every period stays blank.
create function app.seed_retention_policies(p_tenant uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  insert into app.retention_policies (tenant_id, rule_key)
  select p_tenant, k from unnest(array['non_converted_lead', 'rejected_application', 'admitted_record']) k
  on conflict (tenant_id, rule_key) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

create function api.svc_seed_retention_policies()
returns integer
language sql
security definer
set search_path = ''
as $$ select app.seed_retention_policies(app.tenant_id()) $$;

revoke all on function app.erasure_floor_days(), app.seed_retention_policies(uuid) from public;
grant execute on function app.erasure_floor_days(), app.seed_retention_policies(uuid) to app_owner;
alter function api.svc_seed_retention_policies() owner to app_owner;
revoke all on function api.svc_seed_retention_policies() from public, anon, authenticated;
grant execute on function api.svc_seed_retention_policies() to service_role;

-- A project that already has its college row gets the three rules now, all blank.
select app.seed_retention_policies(tenant_id) from app.settings;
