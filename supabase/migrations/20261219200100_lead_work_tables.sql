-- R1-M8: the tables the lead work needs (blueprint 2.3, 7.6 to 7.9) and the lead columns that go with them.
--   stages            Setup "Stages": the college's own stage list, with the sub-reasons a stage may carry.
--   assignment_rules  Setup "Rules": which team and programmes an enquiry goes to, round robin inside the team.
--   interactions      Calls, messages, visits, notes and the changes of state (stage, owner, merge): the lead's timeline.
--   tasks             Follow-ups.
--   saved_views       A person's saved filter, optionally shared with the person's team.
-- Every table is owned by app_owner, RLS forced, closed to the client roles; policies come in the next migration.

-- Columns the lead list and the record page need. sub_reason closes the R1-M3 note that leads had none.
alter table app.leads
  add column sub_reason text,
  add column last_activity_at timestamptz,
  add column merged_at timestamptz,
  add column merged_by uuid references app.staff_users (id),
  -- Leads a person told us are NOT the same as this one (the "Not a duplicate" answer), on both sides of the pair.
  add column not_duplicates uuid[] not null default '{}';

-- The masked copies are the only contact data a list may hold (R1-M4 follow-up 7). The application writes them from the
-- value it just encrypted (packages/core/src/crypto: maskPhone, maskEmail); the database cannot see the value, so it pins
-- the shape: a masked phone always hides at least the middle, an email always its local part and domain name. A plaintext
-- number or address typed into either column is refused here, whichever code path wrote it.
alter table app.leads
  add constraint leads_phone_masked_shape check (phone_masked is null or phone_masked ~ '^\+?[0-9]{2}x+[0-9]{2}$' or phone_masked ~ '^x+$'),
  add constraint leads_email_masked_shape check (email_masked is null or email_masked ~ '^[^@[:space:]]\*\*\*@[^@[:space:]]\*\*\*(\.[^@[:space:]]+)?$' or email_masked = '***');

-- Duplicate search and the list sort run on these.
create index leads_tenant_phone_bidx_idx on app.leads (tenant_id, phone_bidx) where phone_bidx is not null and duplicate_of is null;
create index leads_tenant_email_bidx_idx on app.leads (tenant_id, email_bidx) where email_bidx is not null and duplicate_of is null;
create index leads_tenant_created_idx on app.leads (tenant_id, created_at desc, id) where duplicate_of is null and deleted_at is null;
create index leads_tenant_activity_idx on app.leads (tenant_id, last_activity_at) where duplicate_of is null and deleted_at is null;
create index leads_tenant_first_name_idx on app.leads (tenant_id, lower(first_name) text_pattern_ops);
create index leads_tenant_last_name_idx on app.leads (tenant_id, lower(last_name) text_pattern_ops);
create index leads_tenant_ref_idx on app.leads (tenant_id, lower(enquiry_ref) text_pattern_ops);

create sequence app.lead_ref_seq;

create table app.stages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  code text not null check (code ~ '^[a-z][a-z0-9_]{0,30}$'),
  name_en text not null check (char_length(name_en) between 1 and 60),
  name_hi text not null check (char_length(name_hi) between 1 and 60),
  position integer not null,
  -- open: being worked; qualified: the funnel's end in R1 (blueprint 7 definitions); closed: lost or not pursued.
  kind text not null check (kind in ('open', 'qualified', 'closed')),
  -- [{ "code": "chose_other", "name_en": "...", "name_hi": "..." }]. When a stage lists any, a move into it must name one.
  sub_reasons jsonb not null default '[]'::jsonb check (jsonb_typeof(sub_reasons) = 'array'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (tenant_id, code)
);

create table app.assignment_rules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  name text not null check (char_length(name) between 1 and 80),
  team_id uuid not null references app.teams (id),
  -- Programmes this rule takes. Empty means every programme (the catch-all).
  programme_ids uuid[] not null default '{}',
  -- Lowest first. The first active rule that matches an enquiry takes it.
  priority integer not null default 100,
  active boolean not null default true,
  -- Round robin: the number of enquiries this rule has handed out, so the next one goes to member (next_index mod members).
  next_index bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);

create table app.interactions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  lead_id uuid not null references app.leads (id) on delete cascade,
  kind text not null check (kind in ('created', 'call', 'whatsapp', 'sms', 'email', 'visit', 'note', 'stage_change', 'assignment', 'follow_up', 'merge')),
  direction text check (direction in ('outbound', 'inbound')),
  outcome text check (outcome in ('connected', 'no_answer', 'wrong_number', 'call_back', 'not_interested')),
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  -- The text of a note, encrypted by the application with the lead's id bound in (a note can hold a number or a name).
  body_enc bytea,
  -- Small facts only: a stage code, a sub-reason code, a staff id, a task id. Never a name, number or address.
  detail jsonb not null default '{}'::jsonb,
  actor_id uuid references app.staff_users (id),
  actor_kind text not null default 'staff' check (actor_kind in ('staff', 'system', 'agent')),
  -- clock_timestamp, not now(): two lines written in one transaction keep the order they were written in.
  occurred_at timestamptz not null default clock_timestamp(),
  created_at timestamptz not null default now(),
  created_by uuid
);
create index interactions_lead_idx on app.interactions (lead_id, occurred_at desc);
create index interactions_tenant_idx on app.interactions (tenant_id);

create table app.tasks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  lead_id uuid not null references app.leads (id) on delete cascade,
  kind text not null default 'follow_up' check (kind in ('follow_up')),
  due_at timestamptz not null,
  assignee_id uuid references app.staff_users (id),
  status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  completed_at timestamptz,
  -- What to do and why, encrypted by the application like an interaction note.
  note_enc bytea,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create index tasks_lead_idx on app.tasks (lead_id, status, due_at);
create index tasks_open_due_idx on app.tasks (tenant_id, due_at) where status = 'open';
create index tasks_assignee_idx on app.tasks (tenant_id, assignee_id, due_at) where status = 'open';

create table app.saved_views (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  owner_id uuid not null references app.staff_users (id),
  -- Null: private to the owner. Set: every member of that team can use it.
  team_id uuid references app.teams (id),
  name text not null check (char_length(name) between 1 and 60),
  filters jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create index saved_views_owner_idx on app.saved_views (tenant_id, owner_id);
create index saved_views_team_idx on app.saved_views (tenant_id, team_id) where team_id is not null;
create index stages_tenant_idx on app.stages (tenant_id, position);
create index assignment_rules_tenant_idx on app.assignment_rules (tenant_id, priority);

do
$$
declare
  t text;
begin
  foreach t in array array['stages', 'assignment_rules', 'interactions', 'tasks', 'saved_views']
  loop
    execute format('alter table app.%I owner to app_owner', t);
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('revoke all on table app.%I from public, anon, authenticated, service_role', t);
  end loop;
end
$$;
alter sequence app.lead_ref_seq owner to app_owner;
revoke all on sequence app.lead_ref_seq from public, anon, authenticated, service_role;
