-- R2-M8: merit rules, entrance scores and what a merit list keeps (blueprint 7.17, 7.18). The functions that write these are
-- in 20261231100200; the list functions come after. Rules and scores are new tables; the list tables of R2-M1 gain what a
-- published list must remember.

-- Each save of a programme and intake's rules is a new version. A saved version is never changed.
create table app.merit_rules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  programme_id uuid not null references app.programmes (id),
  intake_id uuid not null references app.intakes (id),
  version integer not null check (version >= 1),
  rules jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (programme_id, intake_id, version)
);

-- One score file that was taken in. It names no person, and never the file.
create table app.score_imports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  intake_id uuid not null references app.intakes (id),
  programme_ids uuid[] not null,
  label text not null check (length(label) between 1 and 80),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  heading text not null check (length(heading) between 1 and 120),
  rows_total integer not null check (rows_total >= 0),
  matched integer not null check (matched >= 0),
  counts jsonb not null default '{}',
  errors jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);

create table app.entrance_scores (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  application_id uuid not null references app.applications (id) on delete cascade,
  programme_id uuid not null references app.programmes (id),
  score numeric not null check (score between 0 and 100000 and score = round(score, 4)),
  import_id uuid not null references app.score_imports (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (application_id, programme_id)
);

-- ---- the lists of R2-M1 -------------------------------------------------------------------------------------------------

alter table app.merit_lists
  add column quota text not null default 'general' check (quota in ('general', 'management', 'nri', 'foreign', 'supernumerary')),
  add column run_id uuid not null default gen_random_uuid(),
  add column generated_at timestamptz not null default now(),
  add column published_by uuid,
  drop constraint merit_lists_intake_id_programme_id_round_category_key,
  add constraint merit_lists_one unique (intake_id, programme_id, quota, round, category),
  add constraint merit_lists_rule_fk foreign key (programme_id, intake_id, rule_version) references app.merit_rules (programme_id, intake_id, version);

alter table app.merit_list_entries
  add column seat_matrix_id uuid references app.seat_matrix (id),
  add column parts jsonb not null default '{}',
  add column tied_by text check (tied_by in ('class_10', 'class_12', 'degree', 'entrance', 'older', 'applied_first', 'application_number')),
  add column input_hash text,
  add column left_out text check (left_out in ('no_class_10', 'no_class_12', 'no_degree', 'no_entrance', 'entrance_above_max')),
  alter column rank_overall drop not null,
  alter column score drop not null,
  -- Ranked with a rank, a category rank and a score, or left out with none of them and no seat.
  add constraint merit_list_entries_ranked_or_left_out check (
    (left_out is null and rank_overall is not null and rank_category is not null and score is not null)
    or (left_out is not null and rank_overall is null and rank_category is null and score is null and seat_matrix_id is null));
-- The seats taken of a cell are counted from here.
create index merit_list_entries_seat_idx on app.merit_list_entries (seat_matrix_id) where seat_matrix_id is not null;

alter table app.waitlist_entries
  add column quota text not null default 'general' check (quota in ('general', 'management', 'nri', 'foreign', 'supernumerary')),
  add constraint waitlist_entries_one unique (application_id, intake_id, programme_id, quota, round, category);

-- Owned by app_owner with row level security forced, no client privilege, and every write in the audit log.
do $$
declare
  t text;
begin
  foreach t in array array['merit_rules', 'score_imports', 'entrance_scores'] loop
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

-- Rules are setup and name no person. The import log is read by the merit officer through api.score_imports; direct reading
-- is the director's. A score is read as the academic record is.
create policy merit_rules_select on app.merit_rules for select using (tenant_id = (select app.tenant_id()) and app.is_staff());
create policy score_imports_select on app.score_imports for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok()) and app.can_wide('merit.publish'));
create policy entrance_scores_select on app.entrance_scores for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok()) and app.can('academics.view', app.application_scope(application_id)));
