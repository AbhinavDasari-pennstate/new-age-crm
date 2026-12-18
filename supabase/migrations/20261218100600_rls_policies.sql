-- R1-M3: row level security policies for every table of the access model (blueprint 4.5 items 3 to 5).
--
-- The policies are written by hand and checked against rbac.yaml by the generated matrix
-- (supabase/tests/database/rls_matrix_r1.test.sql). A command with no policy is denied, so every
-- "none" in rbac.yaml is the absence of a policy here.
--
-- Every policy starts from the tenant check. Staff need aal2 (app.mfa_ok) wherever rbac.yaml says
-- "+ mfa": the lead list stays readable at aal1 (masked copies only), everything behind it does not.

-- Institution structure (P0): readable by every caller of the tenant, changed by setup.manage.
create policy tenants_select on app.tenants for select
  using (id = app.tenant_id());
create policy tenants_update on app.tenants for update
  using (id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'))
  with check (id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));

create policy campuses_select on app.campuses for select
  using (tenant_id = app.tenant_id());
create policy campuses_insert on app.campuses for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy campuses_update on app.campuses for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy campuses_delete on app.campuses for delete
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));

create policy departments_select on app.departments for select
  using (tenant_id = app.tenant_id());
create policy departments_insert on app.departments for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy departments_update on app.departments for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy departments_delete on app.departments for delete
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));

create policy programmes_select on app.programmes for select
  using (tenant_id = app.tenant_id());
create policy programmes_insert on app.programmes for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy programmes_update on app.programmes for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy programmes_delete on app.programmes for delete
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));

create policy intakes_select on app.intakes for select
  using (tenant_id = app.tenant_id());
create policy intakes_insert on app.intakes for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy intakes_update on app.intakes for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy intakes_delete on app.intakes for delete
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));

-- Teams: staff read them, user.manage changes them.
create policy teams_select on app.teams for select
  using (tenant_id = app.tenant_id() and app.is_staff());
create policy teams_insert on app.teams for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'));
create policy teams_update on app.teams for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'));
create policy teams_delete on app.teams for delete
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'));

-- Role definitions: readable by any signed-in identity, written only by the generated seed
-- (the migration role bypasses RLS), so there is no write policy.
create policy roles_select on app.roles for select
  using (app.is_staff() or app.is_holder());
create policy permissions_select on app.permissions for select
  using (app.is_staff() or app.is_holder());
create policy role_permissions_select on app.role_permissions for select
  using (app.is_staff() or app.is_holder());

-- Staff and who holds which role.
create policy staff_users_select on app.staff_users for select
  using (tenant_id = app.tenant_id() and (id = app.uid() or app.can_wide('user.manage')));
create policy staff_users_insert on app.staff_users for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'));
create policy staff_users_update on app.staff_users for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'));
create policy staff_users_delete on app.staff_users for delete
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'));

create policy memberships_select on app.memberships for select
  using (tenant_id = app.tenant_id() and (staff_user_id = app.uid() or app.can_wide('user.manage')));
create policy memberships_insert on app.memberships for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'));
create policy memberships_update on app.memberships for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'));
create policy memberships_delete on app.memberships for delete
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('user.manage'));

-- Account holders and their links. An account holder sees its own row and links; the DPO sees
-- holders for privacy requests; staff see a link when they can see the lead it points at.
-- Writes arrive with the sign-up and linking milestones, each with its own policy and tests.
create policy account_holders_select on app.account_holders for select
  using (tenant_id = app.tenant_id() and (id = app.uid() or (app.mfa_ok() and app.can_wide('privacy.requests'))));

create policy account_profile_links_select on app.account_profile_links for select
  using (
    tenant_id = app.tenant_id()
    and (
      account_holder_id = app.uid()
      or exists (select 1 from app.leads l where l.id = account_profile_links.lead_id)
    )
  );

-- Leads. The list is readable at aal1 (it holds masked copies only); changes need aal2.
create policy leads_select on app.leads for select
  using (
    tenant_id = app.tenant_id()
    and app.can('lead.read', app.lead_row_scope(id, owner_id, team_id, stage, interested_programme_ids))
  );
create policy leads_insert on app.leads for insert
  with check (
    tenant_id = app.tenant_id()
    and app.mfa_ok()
    and app.can('lead.create', app.lead_row_scope(id, owner_id, team_id, stage, interested_programme_ids))
  );
create policy leads_update on app.leads for update
  using (
    tenant_id = app.tenant_id()
    and app.mfa_ok()
    and app.can('lead.edit', app.lead_row_scope(id, owner_id, team_id, stage, interested_programme_ids))
  )
  with check (
    tenant_id = app.tenant_id()
    and app.mfa_ok()
    and app.can('lead.edit', app.lead_row_scope(id, owner_id, team_id, stage, interested_programme_ids))
  );

-- Contact ciphertext and the P3 facts: aal2 for every operation, scope taken from the parent lead.
-- Writing needs lead.edit on the lead; reading needs the pii permission, so a role can add contact
-- data it may not read back.
create policy lead_contact_select on app.lead_contact for select
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can('pii.contact.full', app.lead_scope(lead_id)));
create policy lead_contact_insert on app.lead_contact for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can('lead.edit', app.lead_scope(lead_id)));
create policy lead_contact_update on app.lead_contact for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can('lead.edit', app.lead_scope(lead_id)))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can('lead.edit', app.lead_scope(lead_id)));

create policy lead_sensitive_select on app.lead_sensitive for select
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can('pii.sensitive.view', app.lead_scope(lead_id)));
create policy lead_sensitive_insert on app.lead_sensitive for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can('lead.edit', app.lead_scope(lead_id)));
create policy lead_sensitive_update on app.lead_sensitive for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can('lead.edit', app.lead_scope(lead_id)))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can('lead.edit', app.lead_scope(lead_id)));
