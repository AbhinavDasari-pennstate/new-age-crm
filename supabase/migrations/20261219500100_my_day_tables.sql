-- R1-M9: the tables behind Imports, My Day and Next best action (blueprint 7.10, 7.1, section 5 Push).
--   import_runs        One row per upload: who, which source label, which consent basis, the counts and the error rows. It holds
--                      a row number and a reason code per error and nothing else: never a name, a number or a date of birth.
--                      The uploaded file is not here; it lives in the import store and is deleted when the run ends.
--   nba_rule_sets      The Next best action rules, versioned. Each publish is a new row; a version is never changed or deleted.
--   nba_dismissals     A counsellor turning a suggestion down, with the reason from a fixed list (no free text).
--   push_subscriptions A staff device that asked for reminders. The payload sent to it carries a count only.
-- Every table is owned by app_owner, RLS forced, closed to the client roles; the api functions of the next migrations are the way in.

-- ---- import runs -----------------------------------------------------------------------------------------------------------

create table app.import_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  -- What the importer called it ("Kochi fair, Dec 2026"); it is also the source stamped on the leads. Never the file name.
  source text not null check (char_length(btrim(source)) between 1 and 80),
  -- none: the sheet gives no evidence of consent. column: the sheet has a consent column and a row counts when it says yes.
  -- signed: the importer states every row came from a signed sign-up sheet.
  consent_basis text not null default 'none' check (consent_basis in ('none', 'column', 'signed')),
  status text not null default 'uploaded' check (status in ('uploaded', 'checked', 'importing', 'done', 'failed', 'cancelled')),
  rows_total integer not null default 0 check (rows_total >= 0),
  to_create integer not null default 0 check (to_create >= 0),
  -- Rows with no adult date of birth, dropped and never written (audit H1). Counted by row number only.
  dropped_dob integer not null default 0 check (dropped_dob >= 0),
  duplicates integer not null default 0 check (duplicates >= 0),
  error_count integer not null default 0 check (error_count >= 0),
  -- Rows written without evidence of consent. Every imported lead is marketing_blocked; these have no evidence at all.
  without_consent integer not null default 0 check (without_consent >= 0),
  created_count integer not null default 0 check (created_count >= 0),
  -- [{"row": 12, "reason": "no_adult_dob"}]: the row number as the spreadsheet shows it and a reason code. The guard below keeps it so.
  errors jsonb not null default '[]'::jsonb check (jsonb_typeof(errors) = 'array' and jsonb_array_length(errors) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  finished_at timestamptz
);
create index import_runs_tenant_idx on app.import_runs (tenant_id, created_at desc);

create function app.import_runs_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  e jsonb;
begin
  -- The error list is a row number and a reason code. Anything else is refused, so a name or a number cannot be put here by mistake.
  for e in select x from jsonb_array_elements(new.errors) as x
  loop
    if jsonb_typeof(e) <> 'object' or (select count(*) from jsonb_object_keys(e)) <> 2
       or jsonb_typeof(e -> 'row') is distinct from 'number' or jsonb_typeof(e -> 'reason') is distinct from 'string' then
      raise exception 'import errors hold a row number and a reason code only' using errcode = '23514';
    end if;
    if (e ->> 'row')::numeric <> trunc((e ->> 'row')::numeric) or (e ->> 'row')::numeric < 2 or (e ->> 'row')::numeric > 100000
       or (e ->> 'reason') <> all (array['no_adult_dob', 'name_missing', 'contact_missing', 'phone_invalid', 'email_invalid', 'duplicate_in_file', 'already_a_lead', 'create_failed']) then
      raise exception 'import errors hold a row number and a reason code only' using errcode = '23514';
    end if;
  end loop;
  if tg_op = 'INSERT' then
    if new.status <> 'uploaded' then
      raise exception 'an import run starts as uploaded' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.tenant_id is distinct from old.tenant_id or new.created_at is distinct from old.created_at or new.created_by is distinct from old.created_by
     or new.source is distinct from old.source or new.consent_basis is distinct from old.consent_basis then
    raise exception 'new row violates row-level security policy for table "import_runs"' using errcode = '42501';
  end if;
  if old.status in ('done', 'failed', 'cancelled') then
    raise exception 'a finished import run is not changed' using errcode = '23001';
  end if;
  if new.status <> old.status and (old.status, new.status) not in (
       ('uploaded', 'checked'), ('uploaded', 'cancelled'), ('uploaded', 'failed'),
       ('checked', 'importing'), ('checked', 'cancelled'), ('checked', 'failed'),
       ('importing', 'done'), ('importing', 'failed')) then
    raise exception 'an import run cannot go from % to %', old.status, new.status using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger import_runs_guard before insert or update on app.import_runs for each row execute function app.import_runs_guard();

-- ---- Next best action rule sets --------------------------------------------------------------------------------------------

create table app.nba_rule_sets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  version integer not null check (version >= 1),
  -- The rules in the order they are tried, each once: [{"code": "follow_up_overdue", "enabled": true}, ...]
  rules jsonb not null check (jsonb_typeof(rules) = 'array'),
  -- {"call_after_hours": 2, "quiet_days": 3, "dismiss_days": 3}
  params jsonb not null check (jsonb_typeof(params) = 'object'),
  note text check (note is null or char_length(note) <= 200),
  published_by uuid references app.staff_users (id),
  published_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid,
  unique (tenant_id, version)
);

-- What a version may hold, and that versions count up by one. The list of rule codes is the one in packages/core/src/nba
-- (nba-rules.test.ts reads this file to keep the two the same).
create function app.nba_rule_sets_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next integer;
  r jsonb;
  v_seen text[] := '{}';
  k text;
  v_lo integer;
  v_hi integer;
begin
  select coalesce(max(s.version), 0) + 1 into v_next from app.nba_rule_sets s where s.tenant_id = new.tenant_id;
  if new.version <> v_next then
    raise exception 'the next rule set is version %', v_next using errcode = '23514';
  end if;
  if jsonb_array_length(new.rules) <> 4 then
    raise exception 'a rule set lists each of the four rules once' using errcode = '23514';
  end if;
  for r in select x from jsonb_array_elements(new.rules) as x
  loop
    if jsonb_typeof(r) <> 'object' or (select count(*) from jsonb_object_keys(r)) <> 2
       or jsonb_typeof(r -> 'code') is distinct from 'string' or jsonb_typeof(r -> 'enabled') is distinct from 'boolean' then
      raise exception 'a rule is a code and an enabled flag' using errcode = '23514';
    end if;
    if (r ->> 'code') <> all (array['follow_up_overdue', 'follow_up_today', 'call_new', 'quiet']) or (r ->> 'code') = any (v_seen) then
      raise exception 'an unknown or repeated rule' using errcode = '23514';
    end if;
    v_seen := v_seen || (r ->> 'code');
  end loop;
  if (select count(*) from jsonb_object_keys(new.params)) <> 3 then
    raise exception 'a rule set has three settings' using errcode = '23514';
  end if;
  foreach k in array array['call_after_hours', 'quiet_days', 'dismiss_days']
  loop
    v_lo := 1;
    v_hi := case k when 'call_after_hours' then 72 else 30 end;
    if jsonb_typeof(new.params -> k) is distinct from 'number' then
      raise exception 'setting % is a number', k using errcode = '23514';
    end if;
    if (new.params ->> k)::numeric <> trunc((new.params ->> k)::numeric) or (new.params ->> k)::numeric < v_lo or (new.params ->> k)::numeric > v_hi then
      raise exception 'setting % is a whole number from % to %', k, v_lo, v_hi using errcode = '23514';
    end if;
  end loop;
  return new;
end
$$;
create trigger nba_rule_sets_guard before insert on app.nba_rule_sets for each row execute function app.nba_rule_sets_guard();
-- A published version is a record of what was in force when a suggestion was made: never changed, never deleted.
create trigger ledger_guard_rows before update or delete on app.nba_rule_sets for each row execute function app.ledger_guard();
create trigger ledger_guard_truncate before truncate on app.nba_rule_sets for each statement execute function app.ledger_guard();
alter table app.nba_rule_sets enable always trigger ledger_guard_rows;
alter table app.nba_rule_sets enable always trigger ledger_guard_truncate;

-- ---- dismissals ------------------------------------------------------------------------------------------------------------

create table app.nba_dismissals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  lead_id uuid not null references app.leads (id) on delete cascade,
  staff_id uuid not null references app.staff_users (id),
  rule_code text not null check (rule_code in ('follow_up_overdue', 'follow_up_today', 'call_new', 'quiet')),
  -- The version in force when the suggestion was turned down; 0 is the code default before a college publishes its own.
  rule_version integer not null check (rule_version >= 0),
  -- A fixed list so the answers can be counted for rule tuning. No free text: a typed reason could carry a name or a number.
  reason text not null check (reason in ('already_done', 'wrong_time', 'not_relevant', 'asked_not_to_contact', 'other')),
  created_at timestamptz not null default now(),
  created_by uuid
);
create index nba_dismissals_lookup_idx on app.nba_dismissals (tenant_id, staff_id, lead_id, created_at desc);

-- ---- push subscriptions ----------------------------------------------------------------------------------------------------

create table app.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  staff_id uuid not null references app.staff_users (id),
  -- What the browser gave back when asked for a subscription. Together they let the college send this device a push.
  endpoint text not null check (char_length(endpoint) <= 2048 and endpoint ~ '^https://[^[:space:]]+$'),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{16,200}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{16,200}$'),
  lang text not null default 'en' check (lang in ('en', 'hi')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (endpoint)
);
create index push_subscriptions_staff_idx on app.push_subscriptions (tenant_id, staff_id);

-- The queue looks up the leads merged into a lead.
create index leads_duplicate_of_idx on app.leads (duplicate_of) where duplicate_of is not null;

-- ---- ownership, policies, audit --------------------------------------------------------------------------------------------

do
$$
declare
  t text;
begin
  foreach t in array array['import_runs', 'nba_rule_sets', 'nba_dismissals', 'push_subscriptions']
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

-- Runs: whoever holds lead.import (the director and the administrator in R1) reads and works them, with a second factor. Never deleted.
create policy import_runs_select on app.import_runs for select
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('lead.import'));
create policy import_runs_insert on app.import_runs for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('lead.import'));
create policy import_runs_update on app.import_runs for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('lead.import'))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('lead.import'));

-- Rule sets: every staff member reads them (My Day applies them), setup.manage publishes a new version.
create policy nba_rule_sets_select on app.nba_rule_sets for select
  using (tenant_id = app.tenant_id() and app.is_staff());
create policy nba_rule_sets_insert on app.nba_rule_sets for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));

-- Dismissals and subscriptions are the signed-in person's own. Setup sees dismissals only as counts (api.nba_dismissal_counts).
create policy nba_dismissals_select on app.nba_dismissals for select
  using (tenant_id = app.tenant_id() and app.is_staff() and app.mfa_ok() and staff_id = app.uid());
create policy nba_dismissals_insert on app.nba_dismissals for insert
  with check (tenant_id = app.tenant_id() and app.is_staff() and app.mfa_ok() and staff_id = app.uid());

create policy push_subscriptions_select on app.push_subscriptions for select
  using (tenant_id = app.tenant_id() and app.is_staff() and app.mfa_ok() and staff_id = app.uid());
create policy push_subscriptions_insert on app.push_subscriptions for insert
  with check (tenant_id = app.tenant_id() and app.is_staff() and app.mfa_ok() and staff_id = app.uid());
create policy push_subscriptions_update on app.push_subscriptions for update
  using (tenant_id = app.tenant_id() and app.is_staff() and app.mfa_ok() and staff_id = app.uid())
  with check (tenant_id = app.tenant_id() and app.is_staff() and app.mfa_ok() and staff_id = app.uid());
create policy push_subscriptions_delete on app.push_subscriptions for delete
  using (tenant_id = app.tenant_id() and app.is_staff() and app.mfa_ok() and staff_id = app.uid());

revoke all on function app.import_runs_guard(), app.nba_rule_sets_guard() from public;
grant execute on function app.import_runs_guard(), app.nba_rule_sets_guard() to app_owner;
