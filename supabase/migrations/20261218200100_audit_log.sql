-- R1-M4: the audit log (blueprint 2.3 audit_log, 4.5 item 10).
--
-- One append-only table. Every row names the hash of the row before it (prev_hash) and carries its own
-- (hash = sha256(prev_hash || canonical text of the row)), so editing, deleting or reordering any row breaks
-- the chain from that row on. app.verify_audit_chain() recomputes it. A chain a skilled attacker rewrites
-- end to end still verifies on its own; that is what the daily copy in the Object Lock bucket is for: its
-- head (id and hash) is the anchor verify_audit_chain() can be given.
--
-- Rows hold names, never values: which columns changed, never what they held. No row is written by a client
-- role: only the security definer functions in this file and the next migration insert (they run as the
-- migration role, which bypasses RLS), and there is no insert, update or delete policy for anyone.

create table app.audit_log (
  -- Assigned by the chain trigger under a global lock, so ids are 1, 2, 3 in commit order with no gaps.
  id bigint primary key,
  -- The tenant of the record, else the tenant of the project. Null only before app.settings has a row.
  tenant_id uuid,
  at timestamptz not null,
  actor_kind text not null check (actor_kind in ('user', 'agent', 'system')),
  -- The signed-in user. For an agent it is the user the agent acts for.
  actor_id uuid,
  -- 'system:<job>' for a job with no user, 'agent:<name>' for an agent, 'anonymous' for a request with no session.
  actor_label text,
  action text not null check (action in (
    'insert', 'update', 'delete', 'truncate', 'reveal', 'access_denied', 'privileged_read', 'alert', 'audit_shipped'
  )),
  table_name text,
  row_id text,
  -- Column names, never values.
  fields text[] not null default '{}',
  -- The reason a person gave for a reveal.
  reason text,
  -- Small facts about the event: a refusal code, a row count. Never personal data.
  detail jsonb not null default '{}'::jsonb,
  ip text,
  user_agent text,
  request_id text,
  prev_hash bytea not null,
  hash bytea not null,
  check (
    (actor_kind = 'user' and (actor_id is not null or actor_label = 'anonymous'))
    or (actor_kind = 'agent' and actor_id is not null and actor_label like 'agent:%')
    or (actor_kind = 'system' and actor_id is null and actor_label like 'system:%')
  )
);

create index audit_log_at_idx on app.audit_log (at);
create index audit_log_actor_idx on app.audit_log (actor_id, action, at);
create index audit_log_row_idx on app.audit_log (table_name, row_id);

alter table app.audit_log owner to app_owner;
alter table app.audit_log enable row level security;
alter table app.audit_log force row level security;
revoke all on table app.audit_log from public, anon, authenticated, service_role;

-- Who may read the log (audit.view: DIR, ADM, DPO), and only with a second factor. Nothing else is
-- granted: no insert, update or delete policy exists, so a command with no policy is denied for every role.
create policy audit_log_select on app.audit_log for select
  using ((tenant_id = app.tenant_id() or tenant_id is null) and app.mfa_ok() and app.can_wide('audit.view'));

-- ---- the hash -----------------------------------------------------------------------------------------------------

create function app.audit_genesis()
returns bytea
language sql
immutable
set search_path = ''
as $$ select decode(repeat('00', 32), 'hex') $$;

-- One field of the canonical text: null is '-', anything else is its UTF-8 byte length, a colon and the text,
-- so a value that contains the separator cannot be mistaken for two fields.
create function app.audit_field(p_value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_value is null then '-' else octet_length(convert_to(p_value, 'UTF8'))::text || ':' || p_value end
$$;

-- The text a row hashes as. The hash and prev_hash columns are not part of it. packages/core/src/audit/hash.ts
-- builds the same text, and both are pinned to one golden vector.
create function app.audit_canonical(r app.audit_log)
returns text
language sql
immutable
set search_path = ''
as $$
  select concat_ws('|',
    app.audit_field(r.id::text),
    app.audit_field(r.tenant_id::text),
    app.audit_field((extract(epoch from r.at) * 1000000)::bigint::text),
    app.audit_field(r.actor_kind),
    app.audit_field(r.actor_id::text),
    app.audit_field(r.actor_label),
    app.audit_field(r.action),
    app.audit_field(r.table_name),
    app.audit_field(r.row_id),
    app.audit_field(array_to_string(r.fields, ',')),
    app.audit_field(r.reason),
    app.audit_field(r.detail::text),
    app.audit_field(r.ip),
    app.audit_field(r.user_agent),
    app.audit_field(r.request_id)
  )
$$;

create function app.audit_hash(p_prev bytea, r app.audit_log)
returns bytea
language sql
immutable
set search_path = ''
as $$ select sha256(p_prev || convert_to(app.audit_canonical(r), 'UTF8')) $$;

-- ---- the chain ---------------------------------------------------------------------------------------------------

-- Runs before every insert. One global lock (held to the end of the writer's transaction) puts the writers in a
-- line, so each row reads the real last row: the id, the time and prev_hash are decided here, not by the caller.
-- Security definer so it sees the whole log whoever inserts. Cost: two writers to audited tables serialise from
-- their first audited write to commit, which is fine for one college and is the price of a single chain.
create function app.audit_log_chain()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_hash bytea;
begin
  perform pg_advisory_xact_lock(hashtextextended('newage.audit_chain', 0));
  select a.id, a.hash into v_id, v_hash from app.audit_log a order by a.id desc limit 1;
  new.id := coalesce(v_id, 0) + 1;
  new.at := clock_timestamp();
  new.prev_hash := coalesce(v_hash, app.audit_genesis());
  new.hash := app.audit_hash(new.prev_hash, new);
  return new;
end
$$;

create trigger audit_log_chain before insert on app.audit_log
  for each row execute function app.audit_log_chain();

-- No role changes history, not even the ones that bypass RLS. An attacker with DDL rights can drop these
-- triggers; the chain and the shipped anchor are what make that visible.
create function app.audit_log_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_log is append-only: % is not allowed', tg_op using errcode = '42501';
end
$$;

create trigger audit_log_no_change before update or delete on app.audit_log
  for each row execute function app.audit_log_immutable();
create trigger audit_log_no_truncate before truncate on app.audit_log
  for each statement execute function app.audit_log_immutable();

-- Always, not only for ordinary sessions: a session in replica mode (pg_restore, some admin tools) skips plain triggers.
alter table app.audit_log enable always trigger audit_log_chain;
alter table app.audit_log enable always trigger audit_log_no_change;
alter table app.audit_log enable always trigger audit_log_no_truncate;

-- ---- verification ------------------------------------------------------------------------------------------------

-- Recompute the whole chain. first_bad_id is the first row that does not follow from the one before it (a
-- gap in the ids, a prev_hash that is not the previous hash, or a hash that is not the hash of the row).
-- With an anchor (the id and hash of a row shipped earlier) it also fails when that row is missing or different,
-- which catches a deleted tail and a chain rewritten from some point on.
create function app.verify_audit_chain(p_anchor_id bigint default null, p_anchor_hash bytea default null)
returns table (ok boolean, rows_checked bigint, first_bad_id bigint, problem text, head_id bigint, head_hash bytea)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_n bigint;
  v_head_id bigint;
  v_head_hash bytea;
  v_bad bigint;
  v_problem text;
  v_anchor bytea;
begin
  select count(*) into v_n from app.audit_log;
  select a.id, a.hash into v_head_id, v_head_hash from app.audit_log a order by a.id desc limit 1;

  select c.id, c.problem into v_bad, v_problem
  from (
    select
      l.id,
      case
        when l.id is distinct from coalesce(l.prev_row_id, 0) + 1 then 'id is not the next id after row ' || coalesce(l.prev_row_id, 0)
        when l.prev_hash is distinct from coalesce(l.prev_row_hash, app.audit_genesis()) then 'prev_hash is not the hash of row ' || coalesce(l.prev_row_id, 0)
        when l.hash is distinct from app.audit_hash(l.prev_hash, l.r) then 'hash is not the hash of the row content'
      end as problem
    from (
      select a.id, a.prev_hash, a.hash, a as r,
             lag(a.id) over (order by a.id) as prev_row_id,
             lag(a.hash) over (order by a.id) as prev_row_hash
      from app.audit_log a
    ) l
  ) c
  where c.problem is not null
  order by c.id
  limit 1;

  if v_bad is null and p_anchor_id is not null then
    select a.hash into v_anchor from app.audit_log a where a.id = p_anchor_id;
    if v_anchor is null then
      v_bad := p_anchor_id;
      v_problem := 'the anchor row is missing';
    elsif v_anchor is distinct from p_anchor_hash then
      v_bad := p_anchor_id;
      v_problem := 'the anchor row has a different hash than when it was shipped';
    end if;
  end if;

  return query select v_bad is null, v_n, v_bad, v_problem, v_head_id, v_head_hash;
end
$$;

-- Internal: no client role can call these. app_owner (api functions) may call the verifier.
revoke all on function
  app.audit_genesis(), app.audit_field(text), app.audit_canonical(app.audit_log), app.audit_hash(bytea, app.audit_log),
  app.audit_log_chain(), app.audit_log_immutable(), app.verify_audit_chain(bigint, bytea)
from public;
grant execute on function
  app.audit_genesis(), app.audit_field(text), app.audit_canonical(app.audit_log), app.audit_hash(bytea, app.audit_log),
  app.verify_audit_chain(bigint, bytea)
to app_owner;
