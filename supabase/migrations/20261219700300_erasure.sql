-- R1-M12: erasure (blueprint 2.4, 7.30, C-6). Two people, restricted at once, hard-deleted at the one-year floor.
--
--   1. A restricted profile is invisible: every policy and every helper that reads a profile treats it as absent, so every api function
--      (they all run under the caller's policies) returns nothing for it. One filter, in the places a profile is looked up by id or row.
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
  where l.id = p_lead_id and l.tenant_id = app.tenant_id() and l.erasure_state = 'none'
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
  where s.tenant_id = app.tenant_id() and s.erasure_state = 'none'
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
    where s.tenant_id = app.tenant_id() and s.deleted_at is null and s.erasure_state = 'none'
      and s.id = (select coalesce(l.duplicate_of, l.id) from app.leads l where l.id = p_lead_id and l.tenant_id = app.tenant_id())
  )
$$;

alter policy leads_select on app.leads
  using (
    tenant_id = app.tenant_id()
    and erasure_state = 'none'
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
  select c.* into v_last from app.consents c
  where c.lead_id = p_lead_id and c.purpose = p_purpose and c.tenant_id = app.tenant_id()
  order by c.seq desc limit 1;
  if not found or v_last.withdrawn_at is not null then
    return jsonb_build_object('status', 'not_given');
  end if;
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
  r record;
begin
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

  -- Every consent still given is withdrawn, on the profile it was given on. The ledger keeps both rows: the proof of consent stays.
  v_n := 0;
  for r in
    select distinct on (c.lead_id, c.purpose) c.* from app.consents c
    where c.lead_id = any (v_ids) and c.tenant_id = app.tenant_id()
    order by c.lead_id, c.purpose, c.seq desc
  loop
    continue when r.withdrawn_at is not null;
    insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel, created_by)
    values (r.tenant_id, r.lead_id, r.purpose, now(), r.notice_id, 'erasure', p_actor);
    v_n := v_n + 1;
  end loop;
  if v_n > 0 then v_done := array_append(v_done, 'consents_withdrawn'::text); end if;

  update app.tasks set status = 'cancelled', updated_at = now() where lead_id = any (v_ids) and tenant_id = app.tenant_id() and status = 'open';
  get diagnostics v_n = row_count;
  if v_n > 0 then v_done := array_append(v_done, 'follow_ups_cancelled'::text); end if;
  return v_done;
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
