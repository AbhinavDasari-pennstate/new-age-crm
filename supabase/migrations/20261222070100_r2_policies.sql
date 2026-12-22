-- R2-M1: who may read each R2 row (blueprint 4.1, 4.3, 4.4; rbac.yaml). No R2 table has a write policy yet: each later
-- milestone adds its own write rule together with the function that writes. The matrix (rls_matrix_r2) checks both.
--
-- A row that belongs to an application is read with the scope of that application: the lead's owner, team and linked
-- account, the application's status (what a queue grant works) and its programmes (what a programme grant holds).
-- A row that describes the applicant is read by whoever may see the lead by owner, team or link, or by whoever works one
-- of that person's applications. A restricted profile, and a frozen one for staff, has no scope at all (app.lead_scope).

-- ponytail: one function call per row; the lists R2 builds over these tables will need the set-wise form of R1-M16.
-- The 'application' key is what a programme grant (scope G) asks for in app.can: no lead's scope carries it.
create function app.application_row_scope(p_lead_id uuid, p_status text, p_programme_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select app.lead_scope(p_lead_id) || jsonb_build_object('application', true, 'stage', p_status, 'programme_ids', to_jsonb(coalesce(p_programme_ids, '{}'::uuid[])))
$$;

create function app.application_scope(p_application_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select app.application_row_scope(a.lead_id, a.status, a.programme_ids)
  from app.applications a
  where a.id = p_application_id and a.tenant_id = app.tenant_id()
$$;

-- The lead's own stage and interests are dropped, so a queue or programme grant reaches an applicant only through an application.
create function app.applicant_can(p_perm text, p_lead_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.can(p_perm, app.lead_scope(p_lead_id) - 'stage' - 'programme_ids')
    or exists (
      select 1 from app.applications a
      where a.lead_id = p_lead_id and a.tenant_id = app.tenant_id() and a.deleted_at is null
        and app.can(p_perm, app.application_row_scope(a.lead_id, a.status, a.programme_ids))
    )
$$;

revoke all on function app.application_row_scope(uuid, text, uuid[]) from public;
revoke all on function app.application_scope(uuid) from public;
revoke all on function app.applicant_can(text, uuid) from public;
grant execute on function app.application_row_scope(uuid, text, uuid[]) to app_owner;
grant execute on function app.application_scope(uuid) to app_owner;
grant execute on function app.applicant_can(text, uuid) to app_owner;

-- Setup: fees are public, the seat matrix and the merit lists name no person.
create policy fee_schedules_select on app.fee_schedules for select using (tenant_id = (select app.tenant_id()));
create policy fee_items_select on app.fee_items for select using (tenant_id = (select app.tenant_id()));
create policy refund_policies_select on app.refund_policies for select using (tenant_id = (select app.tenant_id()));
create policy seat_matrix_select on app.seat_matrix for select using (tenant_id = (select app.tenant_id()) and app.is_staff());
create policy merit_lists_select on app.merit_lists for select using (tenant_id = (select app.tenant_id()) and app.is_staff());

create policy applicants_select on app.applicants for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok())
  and (app.applicant_can('application.manage', lead_id) or app.applicant_can('documents.view', lead_id)));
create policy applicant_sensitive_select on app.applicant_sensitive for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok()) and app.applicant_can('pii.sensitive.view', lead_id));
-- Guardian contact follows the contact rule; the guardian's income is a column no function returns yet.
create policy guardians_select on app.guardians for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok()) and app.applicant_can('pii.contact.full', lead_id));
create policy academic_records_select on app.academic_records for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok()) and app.applicant_can('academics.view', lead_id));

create policy applications_select on app.applications for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok())
  and (app.can('application.manage', app.application_row_scope(lead_id, status, programme_ids))
    or app.can('documents.view', app.application_row_scope(lead_id, status, programme_ids))));
create policy application_status_history_select on app.application_status_history for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok())
  and (app.can('application.manage', app.application_scope(application_id))
    or app.can('documents.view', app.application_scope(application_id))));
-- A category, income or disability certificate says what the category or income is, so it asks for that permission too. So do a
-- transfer certificate, which often states the caste, and a passport, which blueprint 4.4 hides from team leaders and counsellors.
create policy documents_select on app.documents for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok())
  and app.can('documents.view', app.application_scope(application_id))
  and (doc_type not in ('category_certificate', 'income_certificate', 'pwd_certificate', 'passport', 'transfer_certificate')
    or app.can('pii.sensitive.view', app.application_scope(application_id))));
-- The offer names the category seat, so a counsellor does not read the row.
create policy offers_select on app.offers for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok())
  and (app.can('offer.issue', app.application_scope(application_id)) or app.can('payment.pay', app.application_scope(application_id))));
create policy payments_select on app.payments for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok()) and app.can('payment.view', app.application_scope(application_id)));
create policy refunds_select on app.refunds for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok()) and app.can('payment.view', app.application_scope(application_id)));
create policy merit_list_entries_select on app.merit_list_entries for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok())
  and (app.can('merit.generate', app.application_scope(application_id)) or app.can('merit.publish', app.application_scope(application_id))));
create policy waitlist_entries_select on app.waitlist_entries for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok())
  and (app.can('merit.generate', app.application_scope(application_id)) or app.can('merit.publish', app.application_scope(application_id))
    or app.can('offer.issue', app.application_scope(application_id))));
create policy seat_allocations_select on app.seat_allocations for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok())
  and (app.can('merit.generate', app.application_scope(application_id)) or app.can('offer.issue', app.application_scope(application_id))));
-- The admitted-list files: whoever may export with personal data (the director, the DPO, the merit and offers officer).
create policy erp_handovers_select on app.erp_handovers for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok()) and app.can_wide('lead.export_pii'));
