-- R2-M2: the columns the application form fills, and who may write it (rbac.yaml: owns_profile). Staff write nothing here in
-- this milestone, and no row is deleted through a policy. The functions that write come next.

-- An academic record says which examination it is; one live record of each kind. No default: nothing writes the table yet.
alter table app.academic_records
  add column kind text not null check (kind in ('class_10', 'class_12', 'degree', 'test')),
  add column qualification text;
create unique index academic_records_one_per_kind on app.academic_records (lead_id, kind) where deleted_at is null;

alter table app.guardians add constraint guardians_one_per_relation unique (lead_id, relation);

-- "Needs accessibility support". A counsellor will read this flag alone, through a function of its own.
alter table app.applicant_sensitive add column needs_support boolean;

-- Where the draft was left, the form versions it was sent with, and the source of application numbers.
alter table app.applications
  add column resume_key text,
  add column form_ids uuid[] not null default '{}';
create sequence app.application_number_seq;
alter sequence app.application_number_seq owner to app_owner;
revoke all on sequence app.application_number_seq from public, anon, authenticated, service_role;

-- The caller writes for this profile: a live account of this college whose link to it is owner, consent giver and may view,
-- and the profile is here, not removed, not merged away, and neither restricted nor frozen (both set erasure_state). A parent
-- linked by an adult is none of owner or consent giver, and staff hold no account.
create function app.owns_profile(p_lead_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from app.account_holders h
    join app.account_profile_links k on k.account_holder_id = h.id and k.tenant_id = h.tenant_id
    join app.leads l on l.id = k.lead_id and l.tenant_id = k.tenant_id
    where h.id = app.uid() and h.tenant_id = app.tenant_id() and h.deleted_at is null
      and k.lead_id = p_lead_id and k.owner and k.consent_giver and k.can_view
      and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none'
  )
$$;
revoke all on function app.owns_profile(uuid) from public;
grant execute on function app.owns_profile(uuid) to app_owner;

create policy applicants_insert on app.applicants for insert with check (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id));
create policy applicants_update on app.applicants for update
  using (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id))
  with check (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id));
create policy applicant_sensitive_insert on app.applicant_sensitive for insert with check (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id));
create policy applicant_sensitive_update on app.applicant_sensitive for update
  using (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id))
  with check (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id));
create policy guardians_insert on app.guardians for insert with check (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id));
create policy guardians_update on app.guardians for update
  using (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id))
  with check (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id));
create policy academic_records_insert on app.academic_records for insert with check (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id));
create policy academic_records_update on app.academic_records for update
  using (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id))
  with check (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id));
create policy applications_insert on app.applications for insert with check (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id));
create policy applications_update on app.applications for update
  using (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id))
  with check (tenant_id = (select app.tenant_id()) and app.owns_profile(lead_id));
-- History is only ever added to, through the application's lead.
create policy application_status_history_insert on app.application_status_history for insert with check (
  tenant_id = (select app.tenant_id()) and app.owns_profile((app.application_scope(application_id) ->> 'lead_id')::uuid));
