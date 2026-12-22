-- R2-M2: the staff list of applications with its counts, and the one part of an applicant's sensitive record a counsellor
-- may see (does this person need accessibility support). The owner decided on 2026-12-22 that a counsellor never sees a
-- category, so no answer here carries one and the category filter is for the full sensitive grant only.

-- The programmes of the caller's memberships whose grant of p_perm covers their programmes (scope G).
-- app.lead_grants_for leaves these out: scope G answers for applications, not for leads.
create function app.grant_programmes(p_perm text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct x.id), '{}'::uuid[])
  from app.staff_users su
  join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
  join app.role_permissions rp on rp.role_id = m.role_id
  join app.permissions p on p.id = rp.permission_id
  cross join lateral unnest(m.programme_ids) as x(id)
  where su.id = app.uid() and su.status = 'active' and su.deleted_at is null and su.tenant_id = app.tenant_id()
    and p.code = p_perm and rp.scope = 'G' and not rp.limited
    and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
$$;

-- The applications the caller's full grants of p_perm reach, worked out once and not asked row by row. It runs past row
-- security, so it states the whole scope itself: this college, not removed, the profile neither restricted nor frozen.
-- supabase/tests/database/applications_list.test.sql holds it equal to the table policies for every role.
create function app.applications_scope_impl(p_perm text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with g as materialized (select app.lead_grants_for(p_perm) as g, app.grant_programmes(p_perm) as programmes)
  select a.id
  from g, app.applications a
  join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
  where (select app.is_staff()) and a.tenant_id = (select app.tenant_id()) and a.deleted_at is null
    and l.deleted_at is null and l.restricted_at is null and l.frozen_at is null
    and (
      (g.g).every_row
      or l.owner_id = (g.g).owner_id
      or l.team_id = any ((g.g).team_ids)
      or a.programme_ids && g.programmes
      or exists (select 1 from unnest((g.g).queues) q where a.status = any (q.stages) and q.programme_ids && a.programme_ids)
    )
$$;

-- Why the caller gets no list for these filters, or null. A limited grant (the counsellor's, the accounts officer's) is
-- no grant for the category filter: a count by category would tell them what they may not read.
create function app.application_list_refusal(p_filters jsonb)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not app.is_staff() or not app.staff_holds(app.uid(), 'application.manage') then 'no_access'
    when not app.mfa_ok() then 'mfa_required'
    when coalesce(btrim(p_filters ->> 'category'), '') <> '' and not app.staff_holds(app.uid(), 'pii.sensitive.view') then 'not_permitted'
  end
$$;

-- The caller's applications under every filter but the status (the counts are per status). Only for a caller
-- app.application_list_refusal has let through: it does not check the category grant again, it narrows by it.
create function app.applications_impl(p_filters jsonb)
returns setof app.applications
language sql
stable
security definer
set search_path = ''
as $$
  with f as (
    select nullif(btrim(p_filters ->> 'programme_id'), '') as programme_id,
      nullif(btrim(p_filters ->> 'intake_id'), '') as intake_id,
      nullif(btrim(p_filters ->> 'quota'), '') as quota,
      nullif(btrim(p_filters ->> 'minor'), '') as minor,
      nullif(btrim(p_filters ->> 'category'), '') as category,
      lower(nullif(left(btrim(p_filters ->> 'q'), 80), '')) as q
  )
  select a.*
  from f, app.applications a
  join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
  where a.id in (select app.applications_scope_impl('application.manage'))
    and (f.programme_id is null or f.programme_id = any (a.programme_ids::text[]))
    and (f.intake_id is null or a.intake_id::text = f.intake_id)
    and (f.quota is null or a.quota = f.quota)
    and (f.minor is null or f.minor = (not app.is_adult(l.dob_declared, l.dob_verified))::text)
    -- The start of an application number or an enquiry reference; no character is a wildcard.
    and (f.q is null or starts_with(lower(a.application_number), f.q) or starts_with(lower(l.enquiry_ref), f.q))
    -- Category: only the applicants whose record the caller's own sensitive grant reaches, which for someone with two
    -- roles is narrower than their list.
    and (f.category is null or a.lead_id in (
      select s.lead_id from app.applicant_sensitive s
      join app.applications x on x.lead_id = s.lead_id and x.tenant_id = s.tenant_id
      where s.tenant_id = app.tenant_id() and s.category = f.category and x.id in (select app.applications_scope_impl('pii.sensitive.view'))
    ))
$$;

-- One page of the list, newest change first, with the total. No contact and no category; lead_id only for a lead the
-- caller can open (as api.get_lead would).
create function app.applications_page_impl(p_filters jsonb, p_limit int, p_offset int)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with found as materialized (
    select a.* from app.applications_impl(p_filters) a
    where coalesce(btrim(p_filters ->> 'status'), '') = '' or a.status = btrim(p_filters ->> 'status')
  ), page as (
    select * from found order by updated_at desc, id
    limit least(greatest(coalesce(p_limit, 50), 0), 200) offset greatest(coalesce(p_offset, 0), 0)
  ), may as materialized (select app.lead_grants_for('lead.read') as g)
  select jsonb_build_object(
    'total', (select count(*) from found),
    'rows', coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'application_number', a.application_number, 'first_name', l.first_name, 'last_name', l.last_name,
      'lead_id', case when app.grants_allow(may.g, l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids) then l.id end,
      'programmes', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name))) order by c.n)
                     from unnest(a.programme_ids) with ordinality c(id, n) join app.programmes p on p.id = c.id and p.tenant_id = a.tenant_id),
      'academic_year', i.academic_year, 'quota', a.quota, 'status', a.status, 'submitted_at', a.submitted_at, 'updated_at', a.updated_at,
      'owner_name', app.staff_display_name(l.owner_id), 'minor', not app.is_adult(l.dob_declared, l.dob_verified)
    ) order by a.updated_at desc, a.id), '[]'::jsonb))
  from page a
  join app.leads l on l.id = a.lead_id
  join app.intakes i on i.id = a.intake_id
  cross join may
$$;

create function app.applicant_needs_support(p_lead_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.needs_support from app.applicant_sensitive s where s.lead_id = p_lead_id and s.tenant_id = app.tenant_id()), false)
$$;

create function api.list_applications(p_filters jsonb default '{}', p_limit int default 50, p_offset int default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.application_list_refusal(p_filters);
  v_page jsonb;
begin
  if v_code is not null then
    perform app.audit_denied('application_list', v_code, 'applications');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  v_page := app.applications_page_impl(p_filters, p_limit, p_offset);
  if coalesce(btrim(p_filters ->> 'category'), '') <> '' then
    perform app.audit_event('privileged_read', 'applicant_sensitive', null, array['category'], null,
      jsonb_build_object('kind', 'application_list_filter', 'rows', v_page -> 'total'));
  end if;
  return jsonb_build_object('granted', true, 'code', 'ok') || v_page;
end
$$;

create function api.application_counts(p_filters jsonb default '{}')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.application_list_refusal(p_filters);
  v_counts jsonb;
  v_rows bigint;
begin
  if v_code is not null then
    perform app.audit_denied('application_list', v_code, 'applications');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  select coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb), coalesce(sum(x.n), 0) into v_counts, v_rows
  from (select a.status, count(*) as n from app.applications_impl(p_filters) a group by a.status) x;
  if coalesce(btrim(p_filters ->> 'category'), '') <> '' then
    perform app.audit_event('privileged_read', 'applicant_sensitive', null, array['category'], null,
      jsonb_build_object('kind', 'application_count_filter', 'rows', v_rows));
  end if;
  return jsonb_build_object('granted', true, 'code', 'ok', 'counts', v_counts);
end
$$;

-- Yes or no, never the type, the percentage or the category. For the full sensitive grant on this person (the person
-- themselves included), and for the counsellor who owns the lead: their grant is limited and of scope O, so only the
-- owner is offered to it, which no other limited grant can match.
create function api.accessibility_support(p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scope jsonb := app.lead_scope(p_lead_id);
begin
  if v_scope is null or not app.mfa_ok() or not (
    app.applicant_can('pii.sensitive.view', p_lead_id)
    or app.can('pii.sensitive.view', jsonb_build_object('owner_id', v_scope -> 'owner_id'), true)
  ) then
    perform app.audit_denied('sensitive_read', 'no_access', 'applicant_sensitive', p_lead_id::text);
    return jsonb_build_object('granted', false, 'code', 'no_access');
  end if;
  perform app.audit_event('privileged_read', 'applicant_sensitive', p_lead_id::text, array['needs_support'], null,
    jsonb_build_object('kind', 'accessibility_flag'));
  return jsonb_build_object('granted', true, 'code', 'ok', 'needs_support', app.applicant_needs_support(p_lead_id));
end
$$;

revoke all on function app.grant_programmes(text), app.applications_scope_impl(text), app.application_list_refusal(jsonb),
  app.applications_impl(jsonb), app.applications_page_impl(jsonb, int, int), app.applicant_needs_support(uuid) from public;
grant execute on function app.application_list_refusal(jsonb), app.applications_impl(jsonb), app.applications_page_impl(jsonb, int, int),
  app.applicant_needs_support(uuid) to app_owner;

alter function api.list_applications(jsonb, int, int) owner to app_owner;
alter function api.application_counts(jsonb) owner to app_owner;
alter function api.accessibility_support(uuid) owner to app_owner;
revoke all on function api.list_applications(jsonb, int, int), api.application_counts(jsonb), api.accessibility_support(uuid) from public, anon;
grant execute on function api.list_applications(jsonb, int, int), api.application_counts(jsonb), api.accessibility_support(uuid) to authenticated;
