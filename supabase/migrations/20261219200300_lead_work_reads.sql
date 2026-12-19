-- R1-M8: what the Leads, Lead record, Follow-ups and Duplicates pages read (blueprint 7.6 to 7.9).
--
-- Every function is security definer and owned by app_owner, so each query runs under the caller's policies: a counsellor's
-- list holds the counsellor's leads, a team leader's the team's, and a role with no lead.read scope gets an empty list.
-- Only masked contact data is returned. Ciphertext of a note comes back as bytea for the application to open; it is
-- ciphertext the caller already has the right to read (interactions_select).

-- The leader of a lead is a colleague: their name is shown on the list and the record. staff_users itself is readable only by
-- people who manage users, so the name travels through this one function, which gives a name and nothing else.
create function app.staff_display_name(p_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select su.name
  from app.staff_users su
  where su.id = p_id and su.tenant_id = app.tenant_id() and app.is_staff()
$$;

-- The where clause of a lead filter, built from a json object. Every value is quoted as a literal (format %L) and every key is
-- one of the fixed names below, so nothing a caller sends is ever part of the SQL text. An unknown key is ignored.
-- Keys: q (name start or enquiry reference), phone_bidx, email_bidx, stage (text[]), sub_reason, source, campaign, programme_id,
-- owner_id (a uuid or 'none'), team_id, state, city, verified, minor, created_from, created_to, active_from, active_to,
-- quick ('untouched', 'overdue', 'unassigned', 'mine').
create function app.lead_where(p_f jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  f jsonb := coalesce(p_f, '{}'::jsonb);
  w text[] := array['l.deleted_at is null', 'l.duplicate_of is null'];
  v text;
  toks text[];
  esc text;
begin
  v := nullif(btrim(f ->> 'q'), '');
  if v is not null then
    v := left(v, 80);
    if v ~* '^na-' then
      w := w || format('lower(l.enquiry_ref) like %L', replace(replace(replace(lower(v), '\', '\\'), '%', '\%'), '_', '\_') || '%');
    else
      toks := regexp_split_to_array(lower(v), '\s+');
      esc := replace(replace(replace(toks[1], '\', '\\'), '%', '\%'), '_', '\_') || '%';
      if cardinality(toks) >= 2 then
        w := w || format('(lower(l.first_name) like %L and lower(l.last_name) like %L)', esc, replace(replace(replace(toks[2], '\', '\\'), '%', '\%'), '_', '\_') || '%');
      else
        w := w || format('(lower(l.first_name) like %L or lower(l.last_name) like %L)', esc, esc);
      end if;
    end if;
  end if;
  if nullif(f ->> 'phone_bidx', '') is not null then w := w || format('l.phone_bidx = %L', f ->> 'phone_bidx'); end if;
  if nullif(f ->> 'email_bidx', '') is not null then w := w || format('l.email_bidx = %L', f ->> 'email_bidx'); end if;
  if jsonb_typeof(f -> 'stage') = 'array' and jsonb_array_length(f -> 'stage') > 0 then
    w := w || format('l.stage = any (%L::text[])', array(select jsonb_array_elements_text(f -> 'stage')));
  elsif jsonb_typeof(f -> 'stage') = 'string' and nullif(f ->> 'stage', '') is not null then
    w := w || format('l.stage = %L', f ->> 'stage');
  end if;
  if nullif(f ->> 'sub_reason', '') is not null then w := w || format('l.sub_reason = %L', f ->> 'sub_reason'); end if;
  if nullif(f ->> 'source', '') is not null then w := w || format('l.source = %L', f ->> 'source'); end if;
  if nullif(f ->> 'campaign', '') is not null then w := w || format('l.campaign = %L', f ->> 'campaign'); end if;
  if nullif(f ->> 'programme_id', '') is not null then w := w || format('%L::uuid = any (l.interested_programme_ids)', f ->> 'programme_id'); end if;
  if f ->> 'owner_id' = 'none' then
    w := w || 'l.owner_id is null'::text;
  elsif nullif(f ->> 'owner_id', '') is not null then
    w := w || format('l.owner_id = %L::uuid', f ->> 'owner_id');
  end if;
  if nullif(f ->> 'team_id', '') is not null then w := w || format('l.team_id = %L::uuid', f ->> 'team_id'); end if;
  if nullif(f ->> 'state', '') is not null then w := w || format('lower(l.state) = lower(%L)', f ->> 'state'); end if;
  if nullif(f ->> 'city', '') is not null then w := w || format('lower(l.city) = lower(%L)', f ->> 'city'); end if;
  if f ->> 'verified' = 'true' then w := w || 'l.verified_at is not null'::text; elsif f ->> 'verified' = 'false' then w := w || 'l.verified_at is null'::text; end if;
  if f ->> 'minor' = 'true' then w := w || 'not app.is_adult(l.dob_declared, l.dob_verified)'::text; elsif f ->> 'minor' = 'false' then w := w || 'app.is_adult(l.dob_declared, l.dob_verified)'::text; end if;
  if nullif(f ->> 'created_from', '') is not null then w := w || format('l.created_at >= %L::timestamptz', f ->> 'created_from'); end if;
  if nullif(f ->> 'created_to', '') is not null then w := w || format('l.created_at < %L::timestamptz', f ->> 'created_to'); end if;
  if nullif(f ->> 'active_from', '') is not null then w := w || format('l.last_activity_at >= %L::timestamptz', f ->> 'active_from'); end if;
  if nullif(f ->> 'active_to', '') is not null then w := w || format('l.last_activity_at < %L::timestamptz', f ->> 'active_to'); end if;
  case f ->> 'quick'
    when 'untouched' then
      w := w || 'coalesce(l.last_activity_at, l.created_at) < now() - interval ''24 hours'''::text;
      w := w || 'not exists (select 1 from app.stages sc where sc.tenant_id = l.tenant_id and sc.code = l.stage and sc.kind = ''closed'')'::text;
    when 'overdue' then
      w := w || 'exists (select 1 from app.tasks tq where tq.lead_id = l.id and tq.status = ''open'' and tq.due_at < now())'::text;
    when 'unassigned' then
      w := w || 'l.owner_id is null'::text;
    when 'mine' then
      w := w || 'l.owner_id = app.uid()'::text;
    else null;
  end case;
  return array_to_string(w, ' and ');
end
$$;

-- One page of the lead list, with the total the filter matches. The total is counted on ids only; the page is then joined to
-- what it shows, so the follow-up lookup runs for the rows on screen and not for every match.
create function api.search_leads(p_filters jsonb default '{}'::jsonb, p_limit integer default 50, p_offset integer default 0, p_sort text default 'recent', p_total boolean default true)
returns table (
  id uuid, enquiry_ref text, first_name text, last_name text, phone_masked text, email_masked text, state text, city text,
  source text, campaign text, stage text, sub_reason text, owner_id uuid, owner_name text, team_id uuid,
  programme_ids uuid[], verified boolean, adult boolean, created_at timestamptz, last_activity_at timestamptz,
  next_follow_up_at timestamptz, total bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_order text := case p_sort
    when 'oldest' then 'l.created_at asc, l.id'
    when 'quiet' then 'coalesce(l.last_activity_at, l.created_at) asc, l.id'
    when 'name' then 'lower(l.first_name) asc nulls last, lower(l.last_name) asc nulls last, l.id'
    else 'l.created_at desc, l.id' end;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 0), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  -- Staff only: an applicant reads their own lead through the same policy, but never through the staff list.
  if not app.is_staff() then
    return;
  end if;
  return query execute format($q$
    select l.id, l.enquiry_ref, l.first_name, l.last_name, l.phone_masked, l.email_masked, l.state, l.city,
           l.source, l.campaign, l.stage, l.sub_reason, l.owner_id, app.staff_display_name(l.owner_id), l.team_id,
           l.interested_programme_ids, l.verified_at is not null, app.is_adult(l.dob_declared, l.dob_verified),
           l.created_at, l.last_activity_at,
           (select min(t.due_at) from app.tasks t where t.lead_id = l.id and t.status = 'open'),
           pg.total
    from (
      select l.id, %s as total, row_number() over (order by %s) as rn
      from app.leads l
      where %s
      order by %s
      limit %s offset %s
    ) pg
    join app.leads l on l.id = pg.id
    order by pg.rn
  $q$, case when p_total then 'count(*) over ()' else '-1::bigint' end, v_order, app.lead_where(p_filters), v_order, v_limit, v_offset);
end
$$;

-- The four counts over the page header: what the filter matches, and of those the ones untouched for 24 hours, with an
-- overdue follow-up, and with no owner. "Hot" arrives with lead scoring in R5 (blueprint 7.1: no score before then).
-- The closed stages are read once and the leads with an overdue follow-up once, each as one set, not once per lead: at 50,000
-- leads the per-lead sub-selects cost more than the scan (supabase/tests/database/lead_grants.test.sql keeps the answers).
create function api.lead_counts(p_filters jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if not app.is_staff() then
    return null;
  end if;
  execute format($q$
    select jsonb_build_object(
      'in_view', count(*),
      'untouched', count(*) filter (where coalesce(l.last_activity_at, l.created_at) < now() - interval '24 hours'
                      and not (l.stage = any (array(select sc.code from app.stages sc where sc.tenant_id = app.tenant_id() and sc.kind = 'closed')))),
      'overdue', count(*) filter (where l.id in (select tq.lead_id from app.tasks tq where tq.status = 'open' and tq.due_at < now())),
      'unassigned', count(*) filter (where l.owner_id is null)
    )
    from app.leads l
    where %s
  $q$, app.lead_where(p_filters)) into v_out;
  return v_out;
end
$$;

-- One lead for the record page. Null when the caller may not read it (or it does not exist): the same answer for both.
create function api.get_lead(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l app.leads;
  v_scope jsonb;
begin
  if not app.is_staff() then
    return null;
  end if;
  select * into l from app.leads x where x.id = p_id and x.deleted_at is null;
  if not found then
    return null;
  end if;
  v_scope := app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids);
  return jsonb_build_object(
    'id', l.id, 'enquiry_ref', l.enquiry_ref, 'first_name', l.first_name, 'last_name', l.last_name,
    'phone_masked', l.phone_masked, 'email_masked', l.email_masked, 'state', l.state, 'city', l.city,
    'source', l.source, 'campaign', l.campaign, 'stage', l.stage, 'sub_reason', l.sub_reason,
    'owner_id', l.owner_id, 'owner_name', app.staff_display_name(l.owner_id), 'team_id', l.team_id,
    'team_name', (select tm.name from app.teams tm where tm.id = l.team_id),
    'programmes', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name) from app.programmes p where p.id = any (l.interested_programme_ids)), '[]'::jsonb),
    'verified', l.verified_at is not null, 'adult', app.is_adult(l.dob_declared, l.dob_verified),
    'created_at', l.created_at, 'last_activity_at', l.last_activity_at,
    'duplicate_of', l.duplicate_of, 'merged_at', l.merged_at,
    -- What this caller may do with the lead. The database enforces each one again when it is attempted.
    'can_edit', app.can('lead.edit', v_scope) and app.mfa_ok() is true,
    'can_assign', app.can('lead.assign', v_scope) and app.mfa_ok() is true,
    'can_merge', app.can('lead.merge', v_scope) and app.mfa_ok() is true,
    'can_see_contact', app.can('pii.contact.full', app.history_scope(l.id), true) and app.mfa_ok() is true,
    'can_reveal', app.can_wide('pii.reveal_with_reason') and app.mfa_ok() is true
  );
end
$$;

-- The timeline, newest first, with the history of every lead merged into this one. subject_id is the lead a row was written
-- under: a note is encrypted with that lead's id bound in, so the application opens it with subject_id, not with p_lead_id.
-- Notes come back as ciphertext (body_enc) for the application to open.
create function api.lead_timeline(p_lead_id uuid, p_limit integer default 100)
returns table (id uuid, subject_id uuid, kind text, direction text, outcome text, duration_seconds integer, body_enc bytea, detail jsonb, actor_id uuid, actor_name text, actor_kind text, occurred_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id, i.lead_id, i.kind, i.direction, i.outcome, i.duration_seconds, i.body_enc, i.detail, i.actor_id, app.staff_display_name(i.actor_id), i.actor_kind, i.occurred_at
  from app.interactions i
  where i.lead_id = p_lead_id or i.lead_id = any (app.merged_ids(p_lead_id))
  order by i.occurred_at desc, i.id
  limit least(greatest(coalesce(p_limit, 100), 0), 500)
$$;

create function api.lead_follow_ups(p_lead_id uuid)
returns table (id uuid, subject_id uuid, due_at timestamptz, status text, assignee_id uuid, assignee_name text, note_enc bytea, completed_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.lead_id, t.due_at, t.status, t.assignee_id, app.staff_display_name(t.assignee_id), t.note_enc, t.completed_at
  from app.tasks t
  where (t.lead_id = p_lead_id or t.lead_id = any (app.merged_ids(p_lead_id))) and t.status in ('open', 'done')
  order by (t.status = 'open') desc, case when t.status = 'open' then t.due_at end asc, t.completed_at desc nulls last
  limit 50
$$;

-- Follow-ups for the Follow-ups page, in the caller's scope. p_scope: open (all open), overdue, today (IST), upcoming (next 7 days
-- after today), done_today, or range (p_from to p_to, any status but cancelled, for the week view). A counsellor sees their own
-- leads' tasks, a team leader the team's, the director every task.
create function api.list_follow_ups(p_scope text default 'open', p_from timestamptz default null, p_to timestamptz default null, p_limit integer default 200)
returns table (id uuid, subject_id uuid, lead_id uuid, lead_name text, enquiry_ref text, stage text, phone_masked text, due_at timestamptz, status text, assignee_id uuid, assignee_name text, note_enc bytea, completed_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
begin
  if not app.is_staff() then
    return;
  end if;
  -- A task of a lead that was merged shows under the lead it was merged into.
  return query
  select t.id, t.lead_id, l.id, btrim(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')), l.enquiry_ref, l.stage, l.phone_masked,
         t.due_at, t.status, t.assignee_id, app.staff_display_name(t.assignee_id), t.note_enc, t.completed_at
  from app.tasks t
  join app.leads l on l.id = app.survivor_of(t.lead_id) and l.deleted_at is null
  where case coalesce(p_scope, 'open')
          when 'overdue' then t.status = 'open' and t.due_at < now()
          when 'today' then t.status = 'open' and t.due_at >= v_day_start and t.due_at < v_day_start + interval '1 day'
          when 'upcoming' then t.status = 'open' and t.due_at >= v_day_start + interval '1 day' and t.due_at < v_day_start + interval '8 days'
          when 'done_today' then t.status = 'done' and t.completed_at >= v_day_start and t.completed_at < v_day_start + interval '1 day'
          when 'range' then t.status <> 'cancelled' and t.due_at >= p_from and t.due_at < p_to
          else t.status = 'open'
        end
  order by t.due_at, t.id
  limit least(greatest(coalesce(p_limit, 200), 0), 1000);
end
$$;

-- The five numbers over the Follow-ups page. discipline is follow-ups completed on or before their due time over follow-ups
-- due in the last 30 days (blueprint 7.8); null when none were due.
create function api.follow_up_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_out jsonb;
begin
  if not app.is_staff() then
    return null;
  end if;
  select jsonb_build_object(
    'overdue', count(*) filter (where t.status = 'open' and t.due_at < now()),
    'today', count(*) filter (where t.status = 'open' and t.due_at >= v_day_start and t.due_at < v_day_start + interval '1 day'),
    'upcoming', count(*) filter (where t.status = 'open' and t.due_at >= v_day_start + interval '1 day' and t.due_at < v_day_start + interval '8 days'),
    'done_today', count(*) filter (where t.status = 'done' and t.completed_at >= v_day_start and t.completed_at < v_day_start + interval '1 day'),
    'due_30d', count(*) filter (where t.status <> 'cancelled' and t.due_at >= now() - interval '30 days' and (t.due_at < now() or t.status = 'done')),
    'on_time_30d', count(*) filter (where t.status = 'done' and t.due_at >= now() - interval '30 days' and t.completed_at <= t.due_at)
  ) into v_out
  from app.tasks t
  join app.leads l on l.id = app.survivor_of(t.lead_id) and l.deleted_at is null;
  return v_out;
end
$$;

-- People the caller can assign a lead to: active staff whose role works leads of their own (a counsellor role: lead.read scoped to
-- the owner), in a team the caller may assign into (a team leader: their own team; the director: any). Anyone else gets nothing.
-- The helper belongs to the migration role: a team leader may not read staff_users, but may be told whom they can assign to.
create function app.list_assignees()
returns table (id uuid, name text, team_id uuid, team_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select su.id, su.name, m.team_id, tm.name
  from app.staff_users su
  join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
  join app.role_permissions rp on rp.role_id = m.role_id
  join app.permissions p on p.id = rp.permission_id and p.code = 'lead.read'
  left join app.teams tm on tm.id = m.team_id
  where su.tenant_id = app.tenant_id() and su.status = 'active' and su.deleted_at is null
    and rp.scope = 'O' and not rp.limited
    and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
    and app.is_staff() and app.mfa_ok() is true
    and app.can('lead.assign', app.lead_row_scope_moved(null::uuid, su.id, m.team_id, 'new', '{}'::uuid[]))
  group by su.id, su.name, m.team_id, tm.name
  order by su.name, su.id
$$;

create function api.list_assignees()
returns table (id uuid, name text, team_id uuid, team_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.name, a.team_id, a.team_name from app.list_assignees() a
$$;

create function api.list_teams()
returns table (id uuid, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.name from app.teams t order by t.name, t.id
$$;

create function api.list_programmes()
returns table (id uuid, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.name from app.programmes p order by p.name, p.id
$$;

create function api.list_stages()
returns table (id uuid, code text, name_en text, name_hi text, "position" integer, kind text, sub_reasons jsonb, active boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.code, s.name_en, s.name_hi, s.position, s.kind, s.sub_reasons, s.active
  from app.stages s
  order by s.position, s.code
$$;

create function api.list_saved_views()
returns table (id uuid, name text, filters jsonb, team_id uuid, owner_id uuid, mine boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id, v.name, v.filters, v.team_id, v.owner_id, v.owner_id = app.uid()
  from app.saved_views v
  order by (v.owner_id = app.uid()) desc, lower(v.name), v.id
$$;

-- ---- what was merged leaves the older lists ----------------------------------------------------------------------------------
-- A lead that was merged into another (duplicate_of is set) is no longer a lead of its own: it is in no list, count or file.
-- Two functions from earlier milestones list leads; both gain the same condition (owner and grants are kept).

create or replace function api.list_leads(p_limit integer default 100, p_offset integer default 0)
returns table (
  id uuid,
  enquiry_ref text,
  first_name text,
  last_name text,
  phone_masked text,
  email_masked text,
  state text,
  city text,
  stage text,
  owner_id uuid,
  team_id uuid,
  interested_programme_ids uuid[],
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.enquiry_ref, l.first_name, l.last_name, l.phone_masked, l.email_masked, l.state, l.city,
         l.stage, l.owner_id, l.team_id, l.interested_programme_ids, l.created_at
  from app.leads l
  where l.deleted_at is null and l.duplicate_of is null
  order by l.created_at, l.id
  limit least(greatest(coalesce(p_limit, 100), 0), 500)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

-- The masked file: the leads the caller may export (the right, a second factor, the scope of the permission), narrowed by the
-- filters of the page it was asked from. A view with more rows than p_limit (never more than 5,000) is refused whole, with the
-- code too_many: a file that stops at the limit looks like the full list. It replaces the one-argument version of R1-M2.
drop function api.export_leads_masked(integer);
create function api.export_leads_masked(p_limit integer default 1000, p_filters jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap integer := least(greatest(coalesce(p_limit, 1000), 0), 5000);
  v_rows jsonb;
  v_n integer;
begin
  if not app.holds_perm('lead.export_masked') then
    perform app.audit_denied('export', 'not_permitted', 'leads');
    return jsonb_build_object('granted', false, 'code', 'not_permitted');
  end if;
  if app.mfa_ok() is not true then
    perform app.audit_denied('export', 'mfa_required', 'leads');
    return jsonb_build_object('granted', false, 'code', 'mfa_required');
  end if;

  -- One row more than the limit is read, to tell a view that fits from one that does not.
  execute format($q$
    select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at, x.id), '[]'::jsonb), count(*)::integer
    from (
      select l.id, l.enquiry_ref, l.first_name, l.last_name, l.phone_masked, l.email_masked, l.state, l.city, l.stage,
             l.owner_id, l.team_id, l.created_at
      from app.leads l
      where %s
        and app.can('lead.export_masked', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids))
      order by l.created_at, l.id
      limit %s
    ) x
  $q$, app.lead_where(p_filters), v_cap + 1) into v_rows, v_n;
  if v_n > v_cap then
    perform app.audit_denied('export', 'too_many', 'leads');
    return jsonb_build_object('granted', false, 'code', 'too_many');
  end if;

  perform app.audit_event(
    'privileged_read', 'leads', null,
    array['created_at', 'city', 'email_masked', 'enquiry_ref', 'first_name', 'id', 'last_name', 'owner_id', 'phone_masked', 'stage', 'state', 'team_id'],
    null, jsonb_build_object('kind', 'export', 'rows', v_n)
  );
  return jsonb_build_object('granted', true, 'code', 'ok', 'rows', v_rows);
end
$$;
alter function api.export_leads_masked(integer, jsonb) owner to app_owner;
revoke all on function api.export_leads_masked(integer, jsonb) from public;
grant execute on function api.export_leads_masked(integer, jsonb) to authenticated;

do
$$
declare
  f text;
begin
  foreach f in array array[
    'api.search_leads(jsonb, integer, integer, text, boolean)', 'api.lead_counts(jsonb)', 'api.get_lead(uuid)',
    'api.lead_timeline(uuid, integer)', 'api.lead_follow_ups(uuid)', 'api.list_follow_ups(text, timestamptz, timestamptz, integer)',
    'api.follow_up_summary()', 'api.list_assignees()', 'api.list_teams()', 'api.list_programmes()', 'api.list_stages()', 'api.list_saved_views()'
  ]
  loop
    execute format('alter function %s owner to app_owner', f);
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;

revoke all on function app.staff_display_name(uuid), app.lead_where(jsonb), app.list_assignees() from public;
grant execute on function app.staff_display_name(uuid), app.lead_where(jsonb), app.list_assignees() to app_owner;
