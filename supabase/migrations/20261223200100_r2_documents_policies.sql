-- R2-M4: the read and write rules of app.documents (rbac.yaml; the matrix checks both).

-- An OCI card says as much about a person as a passport, so it asks for the sensitive permission too.
alter policy documents_select on app.documents using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok())
  and app.can('documents.view', app.application_scope(application_id))
  and (doc_type not in ('category_certificate', 'income_certificate', 'pwd_certificate', 'passport', 'transfer_certificate', 'oci_card')
    or app.can('pii.sensitive.view', app.application_scope(application_id))));

-- app.owns_profile (R2-M2) for the account it is given, because the DigiLocker job runs with the service key: the link is owner,
-- consent giver and may view, and the profile is not removed, merged away, restricted or frozen. The application is live too.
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
    join app.account_profile_links k on k.lead_id = l.id and k.tenant_id = l.tenant_id and k.owner and k.consent_giver and k.can_view
    join app.account_holders h on h.id = k.account_holder_id and h.tenant_id = k.tenant_id and h.deleted_at is null
    where a.id = p_application_id and a.tenant_id = app.tenant_id() and a.deleted_at is null
      and k.account_holder_id = p_holder
      and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none'
  )
$$;
revoke all on function app.holder_owns_application(uuid, uuid) from public;
grant execute on function app.holder_owns_application(uuid, uuid) to app_owner;

-- Only the owning account adds or changes a file (rbac.yaml: owns_profile). Staff never write here; nothing deletes a row.
create policy documents_insert on app.documents for insert with check (
  tenant_id = (select app.tenant_id())
  and app.holder_owns_application((select app.uid()), application_id)
  and source = 'upload' and scan_status = 'pending' and verification_status = 'pending');
create policy documents_update on app.documents for update
  using (
    tenant_id = (select app.tenant_id())
    and app.holder_owns_application((select app.uid()), application_id)
    and verification_status <> 'verified')
  with check (
    tenant_id = (select app.tenant_id())
    and app.holder_owns_application((select app.uid()), application_id)
    and verification_status = 'pending' and scan_status <> 'clean');
