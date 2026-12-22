-- R2-M4: the read and write rules of app.documents (rbac.yaml; the matrix checks both).

-- An OCI card says as much about a person as a passport, so it asks for the sensitive permission too.
alter policy documents_select on app.documents using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok())
  and app.can('documents.view', app.application_scope(application_id))
  and (doc_type not in ('category_certificate', 'income_certificate', 'pwd_certificate', 'passport', 'transfer_certificate', 'oci_card')
    or app.can('pii.sensitive.view', app.application_scope(application_id))));

-- Does this account own the profile of this application, and may it act on it? A linked parent who is not the owner does not
-- count. A restricted or a frozen profile takes nothing, not even from its own account.
create function app.holder_owns_application(p_holder uuid, p_application_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from app.applications a
    join app.leads l on l.id = a.lead_id
    join app.account_profile_links k on k.lead_id = l.id and k.owner
    join app.account_holders h on h.id = k.account_holder_id and h.deleted_at is null
    where a.id = p_application_id and a.tenant_id = app.tenant_id() and a.deleted_at is null
      and k.account_holder_id = p_holder
      and l.deleted_at is null and l.restricted_at is null and l.frozen_at is null
  )
$$;
revoke all on function app.holder_owns_application(uuid, uuid) from public;
grant execute on function app.holder_owns_application(uuid, uuid) to app_owner;

-- Only the owning account adds or changes a file. The limited grant counts: a parent's "on behalf" grant is qualified by the
-- link (blueprint 4.3), and owning the child's profile is that link. Staff never write here; nothing deletes a row.
create policy documents_insert on app.documents for insert with check (
  tenant_id = (select app.tenant_id())
  and app.holder_owns_application((select app.uid()), application_id)
  and app.can('application.manage', app.application_scope(application_id), true)
  and source = 'upload' and scan_status = 'pending' and verification_status = 'pending');
create policy documents_update on app.documents for update
  using (
    tenant_id = (select app.tenant_id())
    and app.holder_owns_application((select app.uid()), application_id)
    and app.can('application.manage', app.application_scope(application_id), true)
    and verification_status <> 'verified')
  with check (
    tenant_id = (select app.tenant_id())
    and app.holder_owns_application((select app.uid()), application_id)
    and app.can('application.manage', app.application_scope(application_id), true)
    and verification_status = 'pending' and scan_status <> 'clean');
