-- R1-M12: erasure (blueprint 2.4, 7.30, C-6). Two people, restricted at once, hard-deleted at the one-year floor.
--
--   1. A restricted profile is invisible: every policy and every helper that reads a profile treats it as absent, so every api function
--      (they all run under the caller's policies) returns nothing for it. One filter, in the places a profile is looked up by id or row:
--      restricted_at is null. A profile frozen under 18 (R1-M7) is restricted too, with frozen_at and no restricted_at: it stays hidden
--      from staff by R1-M7's own rule (frozen_hidden, and the staff test in lead_scope) and stays on its owner's account page.
--   2. The workflow: the DPO takes an erasure request forward (api.submit_erasure), a different person who holds privacy.erase_approve
--      approves or refuses it (api.decide_erasure). Approval restricts the whole person at once: the profile and every profile merged
--      into it, their blind indexes and masked copies are cleared, their open follow-ups are cancelled, every consent still given
--      is withdrawn in the ledger (channel erasure). The profile is deleted for good by the purge (20261219700500), not before
--      erase_after = last processing + one year, and never while a legal hold is set.
--   3. A legal hold keeps a profile out of every deletion. It is set by the DPO (api.set_legal_hold).
--
-- Audit rows and the consent ledger are never touched by an erasure: audit rows name ids and columns, never values, and the ledger
-- is the proof that consent was given and withdrawn. Whether the one-year floor binds the college's own logs is lawyer item 7.

-- ---- 1. a restricted profile is not there ---------------------------------------------------------------------------------

create or replace function app.lead_scope(p_lead_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids)
  from app.leads l
  where l.id = p_lead_id and l.tenant_id = app.tenant_id() and l.restricted_at is null and not (l.frozen_at is not null and app.is_staff())
$$;

create or replace function app.lead_grants_allow(g app.lead_grants, p_lead_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.grants_allow(g, s.id, s.owner_id, s.team_id, s.stage, s.interested_programme_ids)
  from app.leads s
  where s.tenant_id = app.tenant_id() and s.restricted_at is null
    and s.id = (select coalesce(l.duplicate_of, l.id) from app.leads l where l.id = p_lead_id and l.tenant_id = app.tenant_id())
$$;

create or replace function app.survivor_live(p_lead_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.leads s
    where s.tenant_id = app.tenant_id() and s.deleted_at is null and s.restricted_at is null
      and s.id = (select coalesce(l.duplicate_of, l.id) from app.leads l where l.id = p_lead_id and l.tenant_id = app.tenant_id())
  )
$$;

alter policy leads_select on app.leads
  using (
    tenant_id = app.tenant_id()
    and restricted_at is null
    and app.grants_allow((select app.lead_grants_for('lead.read')), id, owner_id, team_id, stage, interested_programme_ids)
  );

alter policy leads_update on app.leads
  using (
    tenant_id = app.tenant_id()
    and erasure_state = 'none'
    and app.mfa_ok()
    and app.can('lead.edit', app.lead_row_scope(id, owner_id, team_id, stage, interested_programme_ids))
  );

-- The assignment job does not hand a restricted profile an owner, and a stage change on one is refused.
create or replace function app.set_lead_stage(p_id uuid, p_stage text, p_sub_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  l app.leads;
begin
  select * into l from app.leads x
  where x.id = p_id and x.tenant_id = app.tenant_id() and x.deleted_at is null and x.duplicate_of is null and x.erasure_state = 'none' for update;
  if not found or app.mfa_ok() is not true
     or not app.can('lead.edit', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids)) then
    return false;
  end if;
  update app.leads set stage = p_stage, sub_reason = p_sub_reason, last_activity_at = now(), updated_at = now() where id = p_id;
  return true;
end
$$;

-- The withdrawal by a signed-in account holder (R1-M6) now answers a restricted profile as it answers one that is not theirs.
create or replace function app.withdraw_consent_impl(p_lead_id uuid, p_purpose text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.uid();
  v_link app.account_profile_links;
  v_last app.consents;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select k.* into v_link from app.account_profile_links k
  where k.account_holder_id = v_uid and k.lead_id = p_lead_id and k.tenant_id = app.tenant_id() and k.consent_giver and k.can_view;
  if not found or app.lead_scope(p_lead_id) is null then
    perform app.audit_denied('consent_withdraw', 'not_permitted', 'consents', p_lead_id::text);
    return jsonb_build_object('status', 'denied');
  end if;
  -- Only a consent in force can be withdrawn. One the handover at 18 retired (R1-M7) was the parent's word and is no longer in force: the
  -- adult has nothing to withdraw until they give their own.
  if not app.consent_in_force(p_lead_id, p_purpose) then
    return jsonb_build_object('status', 'not_given');
  end if;
  select c.* into v_last from app.consents c
  where c.lead_id = p_lead_id and c.purpose = p_purpose and c.tenant_id = app.tenant_id()
  order by c.seq desc limit 1;
  insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel, given_by, given_by_relation, created_by)
  values (v_last.tenant_id, p_lead_id, p_purpose, now(), v_last.notice_id, 'portal', v_uid, v_link.relation, v_uid);
  return jsonb_build_object('status', 'withdrawn', 'purpose', p_purpose);
end
$$;

-- app.assign_unassigned (20261219200400) with one added condition: a restricted profile is not given an owner.
create or replace function app.assign_unassigned(p_ids uuid[] default null, p_limit integer default 5000)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_members uuid[];
  v_n integer;
  v_done integer;
  v_total integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('newage.assign', 0));
  perform set_config('app.assigning', 'on', true);
  for r in
    select ar.* from app.assignment_rules ar
    where ar.tenant_id = app.tenant_id() and ar.active
    order by ar.priority, ar.created_at, ar.id
  loop
    exit when v_total >= p_limit;
    select coalesce(array_agg(x.id order by x.id), '{}') into v_members
    from (
      select distinct su.id
      from app.staff_users su
      join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
      join app.role_permissions rp on rp.role_id = m.role_id
      join app.permissions p on p.id = rp.permission_id and p.code = 'lead.read'
      where su.tenant_id = r.tenant_id and su.status = 'active' and su.deleted_at is null
        and m.team_id = r.team_id and rp.scope = 'O' and not rp.limited
        and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
    ) x;
    v_n := cardinality(v_members);
    continue when v_n = 0;
    with c as (
      select l.id, row_number() over (order by l.created_at, l.id) as rn
      from app.leads l
      where l.tenant_id = r.tenant_id and l.owner_id is null and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none'
        and (p_ids is null or l.id = any (p_ids))
        and (cardinality(r.programme_ids) = 0 or r.programme_ids && l.interested_programme_ids)
      order by l.created_at, l.id
      limit p_limit - v_total
    ), u as (
      update app.leads l
      set owner_id = v_members[1 + ((r.next_index + c.rn - 1) % v_n)::integer], team_id = r.team_id, updated_at = now()
      from c
      where l.id = c.id and l.owner_id is null
      returning l.id, l.tenant_id, l.owner_id
    ), i as (
      insert into app.interactions (tenant_id, lead_id, kind, detail, actor_kind)
      select u.tenant_id, u.id, 'assignment', jsonb_build_object('to', u.owner_id, 'rule', r.id), 'system' from u
    )
    select count(*)::integer into v_done from u;
    if v_done > 0 then
      update app.assignment_rules set next_index = next_index + v_done, updated_at = now() where id = r.id;
      v_total := v_total + v_done;
    end if;
  end loop;
  perform set_config('app.assigning', 'off', true);
  return v_total;
end
$$;

-- What a signed-in caller may not change on a profile except through the functions below: whether it is restricted, since when and
-- why, whether a legal hold is set, and when it is to be deleted. They are switched on for the length of one statement.
create or replace function app.leads_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refuse constant text := 'new row violates row-level security policy for table "leads"';
begin
  if new.tenant_id is distinct from old.tenant_id or new.enquiry_ref is distinct from old.enquiry_ref or new.created_at is distinct from old.created_at then
    raise exception using errcode = '42501', message = v_refuse;
  end if;
  if app.uid() is null then
    return new;
  end if;
  if (new.erasure_state is distinct from old.erasure_state or new.restricted_at is distinct from old.restricted_at
      or new.erasure_request_id is distinct from old.erasure_request_id or new.legal_hold is distinct from old.legal_hold
      or new.erase_after is distinct from old.erase_after)
     and current_setting('app.erasure', true) is distinct from 'on' then
    raise exception using errcode = '42501', message = v_refuse;
  end if;
  -- The assignment job (app.assign_unassigned) gives an unassigned lead its first owner; nothing else passes this way.
  if (new.owner_id is distinct from old.owner_id or new.team_id is distinct from old.team_id)
     and not (current_setting('app.assigning', true) = 'on' and old.owner_id is null and new.owner_id is not null) then
    if not (
      app.can('lead.assign', app.lead_row_scope(old.id, old.owner_id, old.team_id, old.stage, old.interested_programme_ids))
      and app.can('lead.assign', app.lead_row_scope_moved(new.id, new.owner_id, new.team_id, new.stage, new.interested_programme_ids))
    ) then
      raise exception using errcode = '42501', message = v_refuse;
    end if;
  end if;
  if new.duplicate_of is distinct from old.duplicate_of or new.merged_at is distinct from old.merged_at
     or new.merged_by is distinct from old.merged_by or new.not_duplicates is distinct from old.not_duplicates then
    if not app.can('lead.merge', app.lead_row_scope(old.id, old.owner_id, old.team_id, old.stage, old.interested_programme_ids)) then
      raise exception using errcode = '42501', message = v_refuse;
    end if;
  end if;
  return new;
end
$$;

-- ---- the parent path and the handover at 18 (R1-M7), as an erasure leaves them -----------------------------------------------------------
-- Three of R1-M7's functions are redefined with one added condition each (three more follow below): the daily scan opens no handover case for a restricted profile, the
-- list of a person's own profiles (api.my_profiles) does not show one, and the adult gives no new consent on one. restrict_family below
-- closes the case a restricted profile already had, with the contact the student had sealed on it.

create or replace function app.svc_turning18_scan_impl(p_on date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  r record;
  v_case uuid;
  v_opened integer := 0;
  v_reminded integer := 0;
begin
  perform set_config('app.job', 'turning18', true);
  if v_tenant is null or p_on is null then
    raise exception 'the scan needs a college and a date' using errcode = '22023';
  end if;
  for r in
    select l.id as lead_id, k.account_holder_id as parent_id
    from app.leads l join app.account_profile_links k on k.lead_id = l.id and k.owner and k.relation in ('parent', 'legal_guardian')
    where l.tenant_id = v_tenant and l.deleted_at is null and l.restricted_at is null and app.is_adult(l.dob_declared, l.dob_verified, p_on)
      and not exists (select 1 from app.handover_cases c where c.lead_id = l.id)
    order by l.created_at, l.id
  loop
    insert into app.handover_cases (tenant_id, lead_id, parent_account_id, opened_on, window_ends_on)
    values (v_tenant, r.lead_id, r.parent_id, p_on, p_on + 30) returning id into v_case;
    insert into app.handover_notices (tenant_id, case_id, audience, kind, due_on) values (v_tenant, v_case, 'parent', 'first', p_on);
    if app.student_reachable(r.lead_id) then
      insert into app.handover_notices (tenant_id, case_id, audience, kind, due_on) values (v_tenant, v_case, 'student', 'first', p_on);
    end if;
    v_opened := v_opened + 1;
  end loop;
  for r in
    select c.id, c.lead_id from app.handover_cases c
    where c.tenant_id = v_tenant and c.status in ('open', 'recovery') and p_on > c.window_ends_on
      and coalesce(c.last_reminder_on, c.window_ends_on) + 7 <= p_on
  loop
    update app.handover_cases set last_reminder_on = p_on, updated_at = now() where id = r.id;
    insert into app.handover_notices (tenant_id, case_id, audience, kind, due_on) values (v_tenant, r.id, 'parent', 'reminder', p_on) on conflict do nothing;
    if app.student_reachable(r.lead_id) then
      insert into app.handover_notices (tenant_id, case_id, audience, kind, due_on) values (v_tenant, r.id, 'student', 'reminder', p_on) on conflict do nothing;
    end if;
    v_reminded := v_reminded + 1;
  end loop;
  return jsonb_build_object('cases_opened', v_opened, 'reminders', v_reminded);
end
$$;

create or replace function app.my_profiles_impl()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.uid();
  v_holder app.account_holders;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_holder from app.account_holders h where h.id = v_uid and h.tenant_id = app.tenant_id() and h.deleted_at is null;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'kind', v_holder.kind,
    'verified', case when v_holder.kind = 'parent' then app.is_verified_parent(v_uid) else true end,
    'claim', (
      select jsonb_build_object('status', c.status, 'window_ends_on', c.window_ends_on, 'recovery_requested', c.recovery_requested_at is not null,
                                'rejected', false, 'enquiry_ref', l.enquiry_ref)
      from app.handover_cases c join app.leads l on l.id = c.lead_id
      where c.student_account_id = v_uid and c.status <> 'claimed' and not exists (select 1 from app.account_profile_links k where k.account_holder_id = v_uid)
      limit 1
    ),
    'profiles', coalesce((
      select jsonb_agg(
        case when k.owner then jsonb_build_object(
          'lead_id', l.id, 'enquiry_ref', l.enquiry_ref, 'first_name', l.first_name, 'last_name', l.last_name, 'relation', k.relation, 'role', 'owner', 'can_pay', k.can_pay,
          'contact_masked', coalesce(l.phone_masked, l.email_masked), 'is_adult', app.is_adult(l.dob_declared, l.dob_verified),
          'programmes', coalesce((select jsonb_agg(jsonb_build_object('slug', p.slug, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name))) order by p.name)
                                  from app.programmes p where p.id = any (l.interested_programme_ids)), '[]'::jsonb),
          'consents', coalesce((
            select jsonb_agg(jsonb_build_object(
              'purpose', c.purpose,
              'state', case when c.withdrawn_at is not null then 'withdrawn' when exists (select 1 from app.consent_supersessions s where s.consent_id = c.id) then 'superseded' else 'given' end,
              'since', coalesce(c.given_at, c.withdrawn_at), 'given_by', c.given_by_relation, 'label', app.consent_labels(c.notice_id, c.purpose, c.given_by_relation),
              'superseded_at', (select s.superseded_at from app.consent_supersessions s where s.consent_id = c.id)) order by c.purpose)
            from (select distinct on (c2.purpose) c2.* from app.consents c2 where c2.lead_id = l.id order by c2.purpose, c2.seq desc) c
          ), '[]'::jsonb),
          'turning18', (select jsonb_build_object('status', t.status, 'window_ends_on', t.window_ends_on, 'recovery_requested', t.recovery_requested_at is not null) from app.handover_cases t where t.lead_id = l.id and t.status <> 'claimed'),
          'frozen', case when l.frozen_at is null then null else jsonb_build_object('erase_on', l.erase_after) end
        ) else jsonb_build_object('lead_id', l.id, 'enquiry_ref', l.enquiry_ref, 'first_name', l.first_name, 'last_name', l.last_name, 'relation', k.relation, 'role', 'adult_linked', 'can_pay', k.can_pay,
          'handed_over_at', (select t.claimed_at from app.handover_cases t where t.lead_id = l.id and t.status = 'claimed'))
        end order by k.linked_at, l.id)
      from app.account_profile_links k join app.leads l on l.id = k.lead_id
      where k.account_holder_id = v_uid and k.tenant_id = app.tenant_id() and l.deleted_at is null and l.restricted_at is null
    ), '[]'::jsonb)
  );
end
$$;

create or replace function app.give_consent_impl(p_lead uuid, p_notice uuid, p_purposes text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.uid();
  v_notice app.consent_notices;
  v_purposes text[];
  v_purpose text;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not exists (select 1 from app.account_profile_links k where k.account_holder_id = v_uid and k.lead_id = p_lead and k.tenant_id = app.tenant_id()
                 and k.relation = 'self' and k.owner and k.consent_giver and k.can_view) then
    perform app.audit_denied('consent_give', 'not_permitted', 'consents', p_lead::text);
    return jsonb_build_object('status', 'denied');
  end if;
  -- A profile an approved erasure restricted takes no new consent: it is out of use, and a consent on it would revive the processing.
  if exists (select 1 from app.leads l where l.id = p_lead and l.restricted_at is not null) then
    perform app.audit_denied('consent_give', 'not_permitted', 'consents', p_lead::text);
    return jsonb_build_object('status', 'denied');
  end if;
  if not app.is_adult(p_lead) then
    return jsonb_build_object('status', 'not_adult');
  end if;
  select * into v_notice from app.consent_notices n where n.id = p_notice and n.tenant_id = app.tenant_id();
  if not found then
    raise exception 'unknown notice' using errcode = '22023';
  end if;
  if exists (select 1 from app.consent_notices n where n.tenant_id = v_notice.tenant_id and n.language = v_notice.language and n.version > v_notice.version) then
    return jsonb_build_object('status', 'notice_changed');
  end if;
  select coalesce(array_agg(distinct x order by x), '{}') into v_purposes from unnest(coalesce(p_purposes, '{}')) x;
  if cardinality(v_purposes) = 0 then
    return jsonb_build_object('status', 'nothing_chosen');
  end if;
  foreach v_purpose in array v_purposes loop
    if not exists (select 1 from jsonb_array_elements(v_notice.body -> 'purposes') p where p ->> 'purpose' = v_purpose) then
      raise exception 'purpose is not listed in the notice' using errcode = '22023';
    end if;
  end loop;
  foreach v_purpose in array v_purposes loop
    insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel, given_by, given_by_relation, created_by)
    values (v_notice.tenant_id, p_lead, v_purpose, now(), v_notice.id, 'portal', v_uid, 'self', v_uid);
  end loop;
  return jsonb_build_object('status', 'given', 'purposes', to_jsonb(v_purposes));
end
$$;


-- ---- the lookups by reference (R1-M7), as an erasure leaves them ------------------------------------------------------------------
-- Three more of R1-M7's functions are redefined with one added condition each, so an erased or frozen profile is found by none of them and
-- every one answers as it does for a reference that does not exist (no hint that the profile exists, nothing written): the claim of a
-- staff-made profile by its reference (svc_bind_lead_impl), the start of the claim at 18 (svc_turning18_claim_start_impl, which would
-- otherwise start on a case a direct restriction left behind), and the parent adding a child (svc_parent_create_child_impl, whose
-- "already added" answer named an erased profile and its id: the same child added again is a new profile).

create or replace function app.svc_bind_lead_impl(p_user_id uuid, p_enquiry_ref text, p_phone_bidx text, p_email_bidx text, p_dob date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_has_phone boolean := p_phone_bidx is not null;
  v_has_email boolean := p_email_bidx is not null;
  v_lead app.leads;
begin
  perform set_config('app.job', 'bind', true);
  if v_tenant is null or p_user_id is null or v_has_phone = v_has_email then
    raise exception 'a bind needs a user and exactly one verified contact' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'unknown user' using errcode = '22023';
  end if;
  if p_dob is null or p_dob < date '1900-01-01' or p_dob > current_date then
    raise exception 'date of birth is out of range' using errcode = '22023';
  end if;
  select * into v_lead from app.leads l
  where l.tenant_id = v_tenant and l.enquiry_ref = upper(btrim(coalesce(p_enquiry_ref, ''))) and l.deleted_at is null
    and l.restricted_at is null and l.frozen_at is null
    and ((v_has_phone and l.phone_bidx = p_phone_bidx) or (v_has_email and l.email_bidx = p_email_bidx));
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if exists (select 1 from app.account_holders h where h.id = p_user_id)
     or exists (select 1 from app.staff_users s where s.id = p_user_id)
     or exists (select 1 from app.account_profile_links k where k.lead_id = v_lead.id)
     or exists (
       select 1 from app.leads l join app.account_profile_links k on k.lead_id = l.id
       where l.tenant_id = v_tenant and l.deleted_at is null
         and ((v_has_phone and l.phone_bidx = p_phone_bidx) or (v_has_email and l.email_bidx = p_email_bidx))
     ) then
    return jsonb_build_object('status', 'taken');
  end if;
  -- A profile of a child is the parent path's alone.
  if not app.is_adult(p_dob, null::date) or (v_lead.dob_declared is not null and not app.is_adult(v_lead.dob_declared, v_lead.dob_verified)) then
    return jsonb_build_object('status', 'not_adult');
  end if;
  begin
    insert into app.account_holders (id, tenant_id, name, kind, created_by)
    values (p_user_id, v_tenant, btrim(coalesce(v_lead.first_name, '') || ' ' || coalesce(v_lead.last_name, '')), 'self', p_user_id);
    insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver, created_by)
    values (v_tenant, p_user_id, v_lead.id, 'self', true, true, true, true, p_user_id);
  exception when unique_violation then
    return jsonb_build_object('status', 'taken');
  end;
  update app.leads set dob_declared = coalesce(dob_declared, p_dob), verified_at = coalesce(verified_at, now()), updated_at = now() where id = v_lead.id;
  return jsonb_build_object('status', 'bound', 'lead_id', v_lead.id, 'enquiry_ref', v_lead.enquiry_ref);
end
$$;

create or replace function app.svc_turning18_claim_start_impl(p_user_id uuid, p_enquiry_ref text, p_dob date, p_contact_masked text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_case app.handover_cases;
  v_holder app.account_holders;
begin
  perform set_config('app.job', 'turning18', true);
  if v_tenant is null or p_user_id is null or p_dob is null or p_dob < date '1900-01-01' or p_dob > current_date then
    raise exception 'a claim needs a user and a date of birth' using errcode = '22023';
  end if;
  if p_contact_masked is null or btrim(p_contact_masked) = '' or length(p_contact_masked) > 100 then
    raise exception 'a claim needs the masked copy of the contact the code went to' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'unknown user' using errcode = '22023';
  end if;
  if (select count(*) from app.audit_log a where a.action = 'access_denied' and a.detail ->> 'kind' = 'turning18_claim'
        and a.detail ->> 'user' = p_user_id::text and a.at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  if exists (select 1 from app.staff_users s where s.id = p_user_id) then
    return jsonb_build_object('status', 'taken');
  end if;
  select * into v_holder from app.account_holders h where h.id = p_user_id;
  if found and (v_holder.kind <> 'self' or v_holder.deleted_at is not null) then
    return jsonb_build_object('status', 'taken');
  end if;
  if found and exists (select 1 from app.account_profile_links k where k.account_holder_id = p_user_id) then
    return jsonb_build_object('status', 'has_profile');
  end if;
  select c.* into v_case from app.handover_cases c join app.leads l on l.id = c.lead_id
  where c.tenant_id = v_tenant and c.status in ('open', 'recovery') and l.deleted_at is null and l.restricted_at is null and l.frozen_at is null
    and l.enquiry_ref = upper(btrim(coalesce(p_enquiry_ref, ''))) and (l.dob_declared = p_dob or l.dob_verified = p_dob);
  if not found then
    perform app.audit_denied('turning18_claim', 'no_match', 'handover_cases', null, '{}', jsonb_build_object('user', p_user_id));
    return jsonb_build_object('status', 'not_found');
  end if;
  -- A check that staff already recorded is for the account that asked for it: nobody else attaches meanwhile.
  if v_case.status = 'recovery' and v_case.student_account_id is distinct from p_user_id then
    return jsonb_build_object('status', 'taken');
  end if;
  if not found or v_holder.id is null then
    insert into app.account_holders (id, tenant_id, kind, created_by) values (p_user_id, v_tenant, 'self', p_user_id);
  end if;
  -- A new code means a new contact: whatever was sealed for an earlier one goes, and the caller seals this one next.
  update app.handover_cases set student_account_id = p_user_id, student_contact_verified_at = now(), student_contact_masked = btrim(p_contact_masked),
    student_phone_bidx = null, student_phone_masked = null, student_phone_enc = null, student_email_bidx = null, student_email_masked = null, student_email_enc = null, updated_at = now()
  where id = v_case.id;
  return jsonb_build_object('status', 'started', 'claim_status', v_case.status, 'lead_id', v_case.lead_id);
end
$$;

create or replace function app.svc_parent_create_child_impl(
  p_user_id uuid,
  p_lead_id uuid,
  p_link_ref text,
  p_first_name text,
  p_last_name text,
  p_state text,
  p_programme_ids uuid[],
  p_child_dob date,
  p_relation text,
  p_notice_id uuid,
  p_purposes text[],
  p_phone_bidx text,
  p_phone_masked text,
  p_phone_enc bytea,
  p_email_bidx text,
  p_email_masked text,
  p_email_enc bytea,
  p_alt_phone_enc bytea
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_first text := btrim(coalesce(p_first_name, ''));
  v_last text := nullif(btrim(coalesce(p_last_name, '')), '');
  v_has_phone boolean := p_phone_bidx is not null;
  v_has_email boolean := p_email_bidx is not null;
  v_holder app.account_holders;
  v_notice app.consent_notices;
  v_purposes text[];
  v_purpose text;
  v_ref text;
  v_method text;
  v_vref text;
  v_dup uuid;
begin
  perform set_config('app.job', 'parent_start', true);
  if v_tenant is null or p_user_id is null or p_lead_id is null then
    raise exception 'a parent start needs a college, a parent and a profile id' using errcode = '22023';
  end if;
  if p_relation is null or p_relation not in ('parent', 'legal_guardian') then
    raise exception 'the relation is a parent or a legal guardian' using errcode = '22023';
  end if;
  if p_link_ref is not null and p_link_ref !~ '^[0-9a-f]{16}$' then
    raise exception 'a parent link has a reference of 16 hexadecimal characters' using errcode = '22023';
  end if;
  if v_has_phone = v_has_email then
    raise exception 'a parent start needs exactly one family contact' using errcode = '22023';
  end if;
  if (v_has_phone and (p_phone_masked is null or p_phone_enc is null)) or (v_has_email and (p_email_masked is null or p_email_enc is null)) then
    raise exception 'contact is missing its masked copy or ciphertext' using errcode = '22023';
  end if;
  if v_first = '' or length(v_first) > 100 or length(coalesce(v_last, '')) > 100 or length(coalesce(p_state, '')) > 100 then
    raise exception 'name or state is missing or too long' using errcode = '22023';
  end if;
  if p_child_dob is null or p_child_dob < date '1900-01-01' or p_child_dob > current_date then
    raise exception 'the child''s date of birth is out of range' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct x order by x), '{}') into v_purposes from unnest(coalesce(p_purposes, '{}')) x;
  -- The child's own number is kept only under the purpose that lets the college use it, and that purpose needs the number.
  if ('contact_child_directly' = any (v_purposes)) <> (p_alt_phone_enc is not null) then
    raise exception 'the child''s own number goes with the consent to contact the child directly, and the other way round' using errcode = '22023';
  end if;

  if not app.parent_path_open() then
    return jsonb_build_object('status', 'closed');
  end if;
  select * into v_holder from app.account_holders h where h.id = p_user_id and h.tenant_id = v_tenant and h.kind = 'parent' and h.deleted_at is null;
  if not found or not app.is_verified_parent(p_user_id) then
    return jsonb_build_object('status', 'not_verified');
  end if;
  if app.is_adult(p_child_dob, null::date) then
    return jsonb_build_object('status', 'child_is_adult');
  end if;

  select * into v_notice from app.consent_notices n where n.id = p_notice_id and n.tenant_id = v_tenant;
  if not found then
    raise exception 'unknown notice' using errcode = '22023';
  end if;
  if exists (select 1 from app.consent_notices n where n.tenant_id = v_tenant and n.language = v_notice.language and n.version > v_notice.version) then
    return jsonb_build_object('status', 'notice_changed');
  end if;
  if not (v_notice.body ? 'parent') then
    return jsonb_build_object('status', 'closed');
  end if;
  foreach v_purpose in array v_purposes loop
    if not exists (select 1 from jsonb_array_elements(v_notice.body -> 'parent' -> 'purposes') p where p ->> 'purpose' = v_purpose) then
      raise exception 'purpose is not listed in the notice to parents' using errcode = '22023';
    end if;
  end loop;
  if not ('counselling_contact' = any (v_purposes)) then
    return jsonb_build_object('status', 'counselling_required');
  end if;
  if exists (
    select 1 from unnest(coalesce(p_programme_ids, '{}')) pid
    where not exists (select 1 from app.programmes p where p.id = pid and p.tenant_id = v_tenant and p.listed and p.deleted_at is null)
  ) or cardinality(coalesce(p_programme_ids, '{}')) > 3 then
    return jsonb_build_object('status', 'programme_unavailable');
  end if;

  -- The same child added twice by the same parent is one profile.
  select l.id into v_dup from app.leads l join app.account_profile_links k on k.lead_id = l.id
  where k.account_holder_id = p_user_id and k.owner and l.deleted_at is null and l.restricted_at is null and l.frozen_at is null and l.dob_declared = p_child_dob and lower(l.first_name) = lower(v_first)
  limit 1;
  if v_dup is not null then
    return jsonb_build_object('status', 'already_added', 'lead_id', v_dup);
  end if;
  if (select count(*) from app.account_profile_links k where k.account_holder_id = p_user_id and k.owner) >= 10 then
    return jsonb_build_object('status', 'too_many');
  end if;

  if v_holder.digilocker_verified_at is not null then
    v_method := 'digilocker';
    v_vref := v_holder.digilocker_ref;
  else
    v_method := 'interim_declaration';
    v_vref := v_holder.interim_ref;
  end if;

  -- One transaction: profile, contact, owner link and the parent's consent exist together or not at all. The family contact
  -- is the parent's verified contact; the child's own number, when the parent allows it, is separate ciphertext.
  insert into app.leads (id, tenant_id, first_name, last_name, phone_bidx, phone_masked, email_bidx, email_masked, state,
                         interested_programme_ids, source, dob_declared, marketing_blocked, verified_at, created_by)
  values (p_lead_id, v_tenant, v_first, v_last, p_phone_bidx, p_phone_masked, p_email_bidx, p_email_masked, nullif(btrim(p_state), ''),
          coalesce(p_programme_ids, '{}'), 'parent_start', p_child_dob, true, now(), p_user_id)
  returning enquiry_ref into v_ref;
  insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc, alt_phone_enc, created_by)
  values (p_lead_id, v_tenant, p_phone_enc, p_email_enc, p_alt_phone_enc, p_user_id);
  insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver, created_by)
  values (v_tenant, p_user_id, p_lead_id, p_relation, true, true, true, true, p_user_id);
  foreach v_purpose in array v_purposes loop
    insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel, given_by, given_by_relation,
                              verification_method, verification_ref, verified_at, created_by)
    values (v_tenant, p_lead_id, v_purpose, now(), v_notice.id, 'parent_start', p_user_id, p_relation, v_method, v_vref, now(), p_user_id);
  end loop;
  if p_link_ref is not null then
    update app.parent_starts set completed_at = now(), updated_at = now()
    where tenant_id = v_tenant and link_ref = p_link_ref and completed_at is null;
  end if;
  return jsonb_build_object('status', 'created', 'enquiry_ref', v_ref, 'lead_id', p_lead_id);
end
$$;

-- ---- 2. the person, whole -------------------------------------------------------------------------------------------------

-- Every profile of one person: the survivor of a merge and every profile merged into it, at any depth. Includes restricted ones.
create function app.privacy_family(p_lead uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  with recursive up as (
    select l.id, l.duplicate_of from app.leads l where l.id = p_lead and l.tenant_id = app.tenant_id()
    union all
    select p.id, p.duplicate_of from app.leads p join up on up.duplicate_of = p.id where p.tenant_id = app.tenant_id()
  ),
  root as (select id from up where duplicate_of is null limit 1),
  down as (
    select r.id from root r
    union all
    select c.id from app.leads c join down d on c.duplicate_of = d.id where c.tenant_id = app.tenant_id()
  )
  select coalesce(array_agg(distinct id), '{}'::uuid[]) from down
$$;

-- Does a legal hold stand on any profile of the person? One answer for the whole family, for the screens that show it.
create function app.privacy_family_held(p_lead uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from app.leads l where l.id = any (app.privacy_family(p_lead)) and l.tenant_id = app.tenant_id() and l.legal_hold) $$;

-- When a profile last had anything done to it: the later of its creation, its last activity and its last change.
create function app.last_processing(p_lead app.leads)
returns timestamptz
language sql
immutable
set search_path = ''
as $$ select greatest(p_lead.created_at, coalesce(p_lead.last_activity_at, p_lead.created_at), p_lead.updated_at) $$;

-- When anything was last done on any profile of the person: the later of every member's last processing. One person has one clock, so a
-- profile merged in later does not get deleted before the year after the last thing done on the person.
create function app.family_last_processing(p_lead uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$ select max(app.last_processing(l)) from app.leads l where l.id = any (app.privacy_family(p_lead)) and l.tenant_id = app.tenant_id() $$;

-- Restrict the person at once. Called only by the approval below and the purge test; no client role can execute it.
create function app.restrict_family(p_lead uuid, p_request uuid, p_actor uuid)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[] := app.privacy_family(p_lead);
  v_last timestamptz := app.family_last_processing(p_lead);
  v_done text[] := '{}';
  v_n integer;
  v_bidx text[];
  v_conv uuid[];
  v_msg boolean := false;
  v_late text[] := '{}';
  r record;
begin
  -- The numbers that belong to this person alone: a number no live profile outside the family also holds (a sibling on a parent's number
  -- does hold it, so that thread is not the erased person's to take). What messaging keyed by those numbers goes with the person (R1-M10
  -- followup 11). Read before the update below clears the indexes.
  select coalesce(array_agg(distinct x.phone_bidx), '{}') into v_bidx
  from app.leads x
  where x.id = any (v_ids) and x.tenant_id = app.tenant_id() and x.erasure_state = 'none' and x.phone_bidx is not null
    and not exists (
      select 1 from app.leads o
      where o.tenant_id = x.tenant_id and o.phone_bidx = x.phone_bidx and not (o.id = any (v_ids))
        and o.deleted_at is null and o.duplicate_of is null and o.erasure_state = 'none'
    );
  perform set_config('app.erasure', 'on', true);
  -- One floor date for the whole person: a year after the latest thing done on any of their profiles.
  update app.leads
     set erasure_state = 'restricted', restricted_at = now(), erasure_request_id = p_request,
         phone_bidx = null, phone_masked = null, email_bidx = null, email_masked = null,
         erase_after = (v_last + make_interval(days => app.erasure_floor_days()))::date,
         updated_at = now()
   where id = any (v_ids) and tenant_id = app.tenant_id() and erasure_state = 'none';
  get diagnostics v_n = row_count;
  perform set_config('app.erasure', 'off', true);
  if v_n > 0 then v_done := array_append(v_done, 'restricted'::text); end if;

  -- The contact ciphertext goes at once: nothing needs it while the person is restricted, and it is the part that can reach them.
  delete from app.lead_contact where lead_id = any (v_ids) and tenant_id = app.tenant_id();
  get diagnostics v_n = row_count;
  if v_n > 0 then v_done := array_append(v_done, 'contact_deleted'::text); end if;

  -- Messaging. A thread that selected one of these profiles stops pointing at it (the purge could not delete the profile otherwise).
  -- The threads of the person's own numbers lose the number and the words that belong to no profile, the raw events of those numbers are
  -- emptied and lose the index, and what is queued for the person or in those threads is cancelled. The rows stay, so a provider that
  -- retries is still recognised and the purge has nothing left to trip on.
  -- A turning-18 case that is still open holds the contact the student sealed on it, and the daily scan would carry it to the handover: it
  -- goes with the person (its notices with it), and the scan no longer opens one. A case already claimed holds no contact and stays as history.
  delete from app.handover_cases where lead_id = any (v_ids) and tenant_id = app.tenant_id() and status <> 'claimed';
  get diagnostics v_n = row_count;
  if v_n > 0 then v_late := array_append(v_late, 'handover_closed'::text); end if;

  update app.conversations set selected_lead_id = null, updated_at = now() where selected_lead_id = any (v_ids) and tenant_id = app.tenant_id();
  with cleared as (
    update app.conversations
       set phone_enc = ''::bytea, phone_bidx = 'erased-' || id::text, phone_masked = 'xxxx', text_purged_at = coalesce(text_purged_at, now()),
           unread_count = 0, hold_until = null, account_holder_id = null, selected_lead_id = null, updated_at = now()
     where tenant_id = app.tenant_id() and phone_bidx = any (v_bidx)
    returning id
  )
  select coalesce(array_agg(id), '{}') into v_conv from cleared;
  if cardinality(v_conv) > 0 then
    v_msg := true;
    update app.interactions set body_enc = null where tenant_id = app.tenant_id() and conversation_id = any (v_conv) and lead_id is null and body_enc is not null;
  end if;
  update app.inbound_events set payload_enc = ''::bytea, phone_bidx = null
   where tenant_id = app.tenant_id() and phone_bidx = any (v_bidx);
  get diagnostics v_n = row_count;
  if v_n > 0 then v_msg := true; end if;
  update app.message_sends set status = 'cancelled', cancel_code = 'lead_unavailable', updated_at = now()
   where tenant_id = app.tenant_id() and status = 'queued' and (lead_id = any (v_ids) or conversation_id = any (v_conv));
  get diagnostics v_n = row_count;
  if v_n > 0 then v_late := array_append(v_late, 'sends_cancelled'::text); end if;
  update app.message_sends
     set dest_bidx = 'erased', vars_enc = null, free_text_enc = case when free_text_enc is null then null else ''::bytea end, updated_at = now()
   where tenant_id = app.tenant_id() and (lead_id = any (v_ids) or conversation_id = any (v_conv)) and (dest_bidx <> 'erased' or vars_enc is not null or octet_length(free_text_enc) > 0);
  get diagnostics v_n = row_count;
  if v_n > 0 then v_msg := true; end if;
  if v_msg then v_late := array_append(v_late, 'messaging_cleared'::text); end if;

  -- Every consent still in force is withdrawn, on the profile it was given on. The ledger keeps both rows: the proof of consent stays.
  -- A consent the handover at 18 retired (R1-M7) is not in force, so nothing is written for it: the parent's word is not the adult's.
  v_n := 0;
  for r in
    select distinct on (c.lead_id, c.purpose) c.* from app.consents c
    where c.lead_id = any (v_ids) and c.tenant_id = app.tenant_id()
    order by c.lead_id, c.purpose, c.seq desc
  loop
    continue when not app.consent_in_force(r.lead_id, r.purpose);
    insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel, created_by)
    values (r.tenant_id, r.lead_id, r.purpose, now(), r.notice_id, 'erasure', p_actor);
    v_n := v_n + 1;
  end loop;
  if v_n > 0 then v_done := array_append(v_done, 'consents_withdrawn'::text); end if;

  update app.tasks set status = 'cancelled', updated_at = now() where lead_id = any (v_ids) and tenant_id = app.tenant_id() and status = 'open';
  get diagnostics v_n = row_count;
  if v_n > 0 then v_done := array_append(v_done, 'follow_ups_cancelled'::text); end if;
  return v_done || v_late;
end
$$;

-- ---- 3. the workflow ------------------------------------------------------------------------------------------------------

-- Takes an erasure request forward: the first person (the DPO) checks it and passes it to a second. A legal hold on any profile of
-- the person stops it here.
create function app.erasure_submit_impl(p_request uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v app.privacy_requests;
begin
  select * into v from app.privacy_requests where id = p_request and tenant_id = app.tenant_id() for update;
  if not found or v.kind <> 'erasure' then
    return jsonb_build_object('submitted', false, 'code', 'unknown_request');
  end if;
  if v.status <> 'open' then
    return jsonb_build_object('submitted', false, 'code', 'not_open');
  end if;
  if cardinality(app.privacy_family(v.lead_id)) = 0 then
    return jsonb_build_object('submitted', false, 'code', 'unknown_profile');
  end if;
  if exists (select 1 from app.leads l where l.id = any (app.privacy_family(v.lead_id)) and l.legal_hold) then
    return jsonb_build_object('submitted', false, 'code', 'legal_hold');
  end if;
  update app.privacy_requests
     set first_approver_id = app.uid(), first_approved_at = now(), status = 'awaiting_second', updated_at = now()
   where id = p_request;
  return jsonb_build_object('submitted', true, 'request_id', p_request, 'status', 'awaiting_second');
end
$$;

-- The second person approves or refuses. Never the first approver, never the person who raised it.
create function app.erasure_decide_impl(p_request uuid, p_approve boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v app.privacy_requests;
  v_done text[];
begin
  select * into v from app.privacy_requests where id = p_request and tenant_id = app.tenant_id() and kind = 'erasure' for update;
  if not found or v.status <> 'awaiting_second' then
    return jsonb_build_object('decided', false, 'code', 'not_awaiting');
  end if;
  if app.uid() is not distinct from v.first_approver_id or app.uid() is not distinct from v.created_by then
    perform app.audit_denied('erasure_decide', 'same_person', 'privacy_requests', p_request::text);
    return jsonb_build_object('decided', false, 'code', 'same_person');
  end if;
  -- A refusal by the second person does not close the request and tells the person nothing: it goes back to the DPO as open, with the
  -- first approval taken off, and the DPO answers the person the usual way (api.respond_privacy_request, with the DPO's contact in it).
  if not coalesce(p_approve, false) then
    update app.privacy_requests
       set status = 'open', first_approver_id = null, first_approved_at = null, actions_taken = actions_taken || '"returned_by_director"'::jsonb, updated_at = now()
     where id = p_request;
    return jsonb_build_object('decided', true, 'request_id', p_request, 'status', 'open');
  end if;
  -- A hold placed after the request was sent stops the approval, as it stops the sending: nothing is restricted and no contact is deleted.
  if app.privacy_family_held(v.lead_id) then
    return jsonb_build_object('decided', false, 'code', 'legal_hold');
  end if;
  v_done := app.restrict_family(v.lead_id, p_request, app.uid());
  -- What was done is added to what is already there, so an earlier return to the DPO stays on the record.
  update app.privacy_requests
     set second_approver_id = app.uid(), second_approved_at = now(), status = 'approved',
         actions_taken = actions_taken || to_jsonb(v_done), updated_at = now()
   where id = p_request;
  return jsonb_build_object('decided', true, 'request_id', p_request, 'status', 'approved', 'actions', to_jsonb(v_done));
end
$$;

create function app.erasure_approvals_impl()
returns table (request_id uuid, enquiry_ref text, raised_by text, received_at timestamptz, due_at timestamptz, first_approved_at timestamptz,
               first_approver_name text, profiles integer, legal_hold boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.enquiry_ref, r.raised_by, r.received_at, r.due_at, r.first_approved_at, s.name,
         cardinality(app.privacy_family(r.lead_id)),
         app.privacy_family_held(r.lead_id)
  from app.privacy_requests r
  left join app.staff_users s on s.id = r.first_approver_id
  where r.tenant_id = app.tenant_id() and r.kind = 'erasure' and r.status = 'awaiting_second'
  order by r.due_at, r.id
$$;

create function app.set_legal_hold_impl(p_lead uuid, p_hold boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  perform set_config('app.erasure', 'on', true);
  update app.leads set legal_hold = p_hold, updated_at = now()
   where id = any (app.privacy_family(p_lead)) and tenant_id = app.tenant_id() and legal_hold is distinct from p_hold;
  get diagnostics v_n = row_count;
  perform set_config('app.erasure', 'off', true);
  return v_n;
end
$$;

create function api.submit_erasure(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.mfa_ok() is not true or not app.can_wide('lead.erase') then
    perform app.audit_denied('erasure_submit', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'privacy_requests', p_request_id::text);
    return jsonb_build_object('submitted', false, 'code', 'not_permitted');
  end if;
  return app.erasure_submit_impl(p_request_id);
end
$$;

create function api.decide_erasure(p_request_id uuid, p_approve boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.mfa_ok() is not true or not app.can_wide('privacy.erase_approve') then
    perform app.audit_denied('erasure_decide', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'privacy_requests', p_request_id::text);
    return jsonb_build_object('decided', false, 'code', 'not_permitted');
  end if;
  return app.erasure_decide_impl(p_request_id, p_approve);
end
$$;

create function api.list_erasure_approvals()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.mfa_ok() is not true or not app.can_wide('privacy.erase_approve') then
    perform app.audit_denied('erasure_decide', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'privacy_requests');
    return jsonb_build_object('granted', false, 'code', 'not_permitted');
  end if;
  return jsonb_build_object('granted', true, 'approvals', coalesce((select jsonb_agg(to_jsonb(a)) from app.erasure_approvals_impl() a), '[]'::jsonb));
end
$$;

create function api.set_legal_hold(p_lead_id uuid, p_hold boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if app.mfa_ok() is not true or not app.can_wide('privacy.requests') then
    perform app.audit_denied('legal_hold', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'leads', p_lead_id::text);
    return jsonb_build_object('set', false, 'code', 'not_permitted');
  end if;
  if cardinality(app.privacy_family(p_lead_id)) = 0 then
    return jsonb_build_object('set', false, 'code', 'unknown_profile');
  end if;
  v_n := app.set_legal_hold_impl(p_lead_id, coalesce(p_hold, false));
  return jsonb_build_object('set', true, 'profiles_changed', v_n, 'legal_hold', coalesce(p_hold, false));
end
$$;

-- ---- ownership and grants ---------------------------------------------------------------------------------------------------

alter function api.submit_erasure(uuid) owner to app_owner;
alter function api.decide_erasure(uuid, boolean) owner to app_owner;
alter function api.list_erasure_approvals() owner to app_owner;
alter function api.set_legal_hold(uuid, boolean) owner to app_owner;
revoke all on function api.submit_erasure(uuid), api.decide_erasure(uuid, boolean), api.list_erasure_approvals(), api.set_legal_hold(uuid, boolean) from public, anon;
grant execute on function api.submit_erasure(uuid), api.decide_erasure(uuid, boolean), api.list_erasure_approvals(), api.set_legal_hold(uuid, boolean) to authenticated;

revoke all on function app.privacy_family(uuid), app.privacy_family_held(uuid), app.last_processing(app.leads), app.family_last_processing(uuid), app.restrict_family(uuid, uuid, uuid), app.erasure_submit_impl(uuid), app.erasure_decide_impl(uuid, boolean),
  app.erasure_approvals_impl(), app.set_legal_hold_impl(uuid, boolean) from public;
grant execute on function app.privacy_family(uuid), app.privacy_family_held(uuid), app.last_processing(app.leads), app.family_last_processing(uuid), app.restrict_family(uuid, uuid, uuid), app.erasure_submit_impl(uuid), app.erasure_decide_impl(uuid, boolean),
  app.erasure_approvals_impl(), app.set_legal_hold_impl(uuid, boolean) to app_owner;
