-- R2-M2: the purge clock counts the application. app.family_last_processing read only the lead's own dates, so a lead made
-- two years ago with an application changed yesterday was due to be deleted. Both paths of the purge now see it: the
-- retention path reads the family clock (app.last_processing(l) there is only a first filter, never later than the family
-- clock), and the erasure path reads erase_after, which app.restrict_family sets from the family clock.

-- The other R2 tables are found by their primary key or by an index that exists; applications had only a partial index on
-- the live rows, and a removed application counts too.
create index applications_lead_idx on app.applications (lead_id);

-- The latest write of anything the R2 tables hold about one profile, removed rows included. Null when there is nothing. A
-- table added later that holds something about a person belongs in this list.
create function app.application_last_processing(p_lead uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  with apps as (
    select a.id, a.created_at, a.updated_at from app.applications a where a.lead_id = p_lead and a.tenant_id = app.tenant_id()
  ),
  ids as (select array(select id from apps) as a)
  select max(greatest(r.created_at, r.updated_at))
  from (
    select created_at, updated_at from app.applicants where lead_id = p_lead and tenant_id = app.tenant_id()
    union all select created_at, updated_at from app.applicant_sensitive where lead_id = p_lead and tenant_id = app.tenant_id()
    union all select created_at, updated_at from app.guardians where lead_id = p_lead and tenant_id = app.tenant_id()
    union all select created_at, updated_at from app.academic_records where lead_id = p_lead and tenant_id = app.tenant_id()
    union all select created_at, updated_at from apps
    union all select created_at, updated_at from app.application_status_history where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.documents where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.offers where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.payments where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.refunds where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.merit_list_entries where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.waitlist_entries where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.seat_allocations where application_id = any ((select a from ids)::uuid[])
  ) r
$$;
revoke all on function app.application_last_processing(uuid) from public;
grant execute on function app.application_last_processing(uuid) to app_owner;

-- One person, one clock: the latest thing done on any of their profiles, the application included. Same signature, owner
-- and grants as before.
create or replace function app.family_last_processing(p_lead uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select max(greatest(app.last_processing(l), app.application_last_processing(l.id)))
  from app.leads l where l.id = any (app.privacy_family(p_lead)) and l.tenant_id = app.tenant_id()
$$;
