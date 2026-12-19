-- R1-M7: turning 18, the frozen profile and the switcher (blueprint 7.0 "Turning 18", C-2).
--
--   handover_cases        one per profile whose child has turned 18 while a parent owns it: the 30 day window, the claim,
--                          the staff-assisted recovery (method and document type from fixed lists: there is no free text and
--                          no column that could hold a document number)
--   handover_notices      the outbox of notices to the parent account and to the student's own number (delivery is R1-M10)
--   consent_supersessions  the ledger stays immutable: a consent that the handover retires gets a row here, never an edit
--   leads.frozen_at        a verified date of birth under 18 on a profile no parent owns: hidden from staff, erased in 15 days
--
-- The daily job (apps/worker, packages/core turning18) calls the svc_ functions with the service key and a date, so a test can
-- run any day with a fake clock. Ownership moves in ONE function (turning18_transfer_impl), so it commits whole or not at all.

-- ---- tables ----------------------------------------------------------------------------------------------------------

create table app.handover_cases (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  lead_id uuid not null unique references app.leads (id) on delete cascade,
  parent_account_id uuid not null references app.account_holders (id),
  opened_on date not null,
  window_ends_on date not null,
  last_reminder_on date,
  status text not null default 'open' check (status in ('open', 'recovery', 'claimed')),
  -- The student's own account: made by a one-time code on their own contact. It proves that contact and nothing else.
  student_account_id uuid references app.account_holders (id),
  student_contact_verified_at timestamptz,
  student_contact_masked text,
  -- The contact the student proved with the code, sealed the way a lead's contact is (a blind index, a mask and ciphertext bound to
  -- the lead). It waits here until the handover, which makes it the profile's contact and clears it from here.
  student_phone_bidx text,
  student_phone_masked text,
  student_phone_enc bytea,
  student_email_bidx text,
  student_email_masked text,
  student_email_enc bytea,
  claimed_via text check (claimed_via in ('digilocker', 'staff_recovery')),
  claimed_at timestamptz,
  recovery_requested_at timestamptz,
  recovery_method text check (recovery_method in ('in_person', 'video_call')),
  -- The type of the document that was looked at, from a list. Never its number.
  recovery_document_type text check (recovery_document_type in ('aadhaar_card', 'passport', 'driving_licence', 'voter_id', 'pan_card', 'school_id', 'other_government_id')),
  recovery_recorded_by uuid references app.staff_users (id),
  recovery_recorded_at timestamptz,
  recovery_approved_by uuid references app.staff_users (id),
  recovery_approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (window_ends_on = opened_on + 30),
  -- Two people: the one who looked at the document is not the one who approves.
  check (recovery_approved_by is null or recovery_approved_by is distinct from recovery_recorded_by),
  check (recovery_approved_by is null or recovery_recorded_by is not null),
  check ((recovery_method is null) = (recovery_document_type is null) and (recovery_method is null) = (recovery_recorded_by is null)),
  check (status <> 'claimed' or (claimed_via is not null and claimed_at is not null and student_account_id is not null)),
  -- One code, one contact.
  check (num_nonnulls(student_phone_enc, student_email_enc) <= 1)
);
create index handover_cases_tenant_idx on app.handover_cases (tenant_id, status);

create table app.handover_notices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  case_id uuid not null references app.handover_cases (id) on delete cascade,
  audience text not null check (audience in ('parent', 'student')),
  kind text not null check (kind in ('first', 'reminder', 'recovery_started', 'recovery_approved', 'recovery_rejected', 'claimed')),
  due_on date not null,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (case_id, audience, kind, due_on)
);
create index handover_notices_unsent_idx on app.handover_notices (tenant_id) where sent_at is null;

create table app.consent_supersessions (
  -- No foreign key to the ledger on purpose: a key would make TRUNCATE of consents fail before the ledger guard can refuse it.
  -- Rows are written only by turning18_transfer_impl, from rows of the ledger.
  consent_id uuid primary key,
  tenant_id uuid not null references app.tenants (id),
  lead_id uuid not null,
  superseded_at timestamptz not null default now(),
  superseded_by uuid,
  created_at timestamptz not null default now()
);
create trigger ledger_guard_rows before update or delete on app.consent_supersessions for each row execute function app.ledger_guard();
create trigger ledger_guard_truncate before truncate on app.consent_supersessions for each statement execute function app.ledger_guard();
alter table app.consent_supersessions enable always trigger ledger_guard_rows;
alter table app.consent_supersessions enable always trigger ledger_guard_truncate;

alter table app.leads add column frozen_at timestamptz;

-- ---- ownership, policies, audit ---------------------------------------------------------------------------------------

alter table app.handover_cases owner to app_owner;
alter table app.handover_notices owner to app_owner;
alter table app.consent_supersessions owner to app_owner;
alter table app.handover_cases enable row level security;
alter table app.handover_cases force row level security;
alter table app.handover_notices enable row level security;
alter table app.handover_notices force row level security;
alter table app.consent_supersessions enable row level security;
alter table app.consent_supersessions force row level security;
revoke all on table app.handover_cases, app.handover_notices, app.consent_supersessions from public, anon, authenticated, service_role;

-- A case is seen by the parent account and the student account it concerns, and by staff who may record or approve the check.
create policy handover_cases_select on app.handover_cases for select
  using (
    tenant_id = app.tenant_id() and app.mfa_ok()
    and (parent_account_id = app.uid() or student_account_id = app.uid()
         or app.can('identity.record', app.lead_scope(lead_id)) or app.can('identity.approve', app.lead_scope(lead_id)))
  );
-- The outbox is read and written by the job's service functions only: its one policy lets nobody in.
create policy handover_notices_none on app.handover_notices for select using (false);
create policy consent_supersessions_select on app.consent_supersessions for select
  using (tenant_id = app.tenant_id() and app.can('lead.read', app.lead_scope(lead_id)));

create trigger audit_write after insert or update or delete on app.handover_cases for each row execute function app.audit_write('id');
create trigger audit_truncate after truncate on app.handover_cases for each statement execute function app.audit_truncate();
create trigger audit_write after insert or update or delete on app.handover_notices for each row execute function app.audit_write('id');
create trigger audit_truncate after truncate on app.handover_notices for each statement execute function app.audit_truncate();
create trigger audit_write after insert or update or delete on app.consent_supersessions for each row execute function app.audit_write('consent_id');
create trigger audit_truncate after truncate on app.consent_supersessions for each statement execute function app.audit_truncate();
alter table app.handover_cases enable always trigger audit_write;
alter table app.handover_cases enable always trigger audit_truncate;
alter table app.handover_notices enable always trigger audit_write;
alter table app.handover_notices enable always trigger audit_truncate;
alter table app.consent_supersessions enable always trigger audit_write;
alter table app.consent_supersessions enable always trigger audit_truncate;

-- ---- the frozen profile is hidden from staff, everywhere ---------------------------------------------------------------
-- A frozen profile has no scope for anyone on staff: app.lead_scope (the row scope of every table that hangs off a profile, and
-- of reveal) answers null, which app.can treats as no. A restrictive policy does the same for the profile row itself. So the
-- queues, the lists, the exports, the reveal and the agent tools, which all read through these, never see it, and neither
-- does any table a later milestone adds under the lead scope. The owner of the account still sees it (the account page says
-- to bring a parent).

create or replace function app.lead_scope(p_lead_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids)
  from app.leads l
  where l.id = p_lead_id and l.tenant_id = app.tenant_id() and not (l.frozen_at is not null and app.is_staff())
$$;

create policy frozen_hidden on app.leads as restrictive for all using (not (frozen_at is not null and app.is_staff()));

-- ---- what may be sent to a profile ------------------------------------------------------------------------------------

-- Is the latest consent of this purpose on this profile a given one that nothing has retired?
create function app.consent_in_force(p_lead uuid, p_purpose text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select c.given_at is not null and not exists (select 1 from app.consent_supersessions s where s.consent_id = c.id)
    from app.consents c where c.lead_id = p_lead and c.purpose = p_purpose order by c.seq desc limit 1
  ), false)
$$;

-- The one question every campaign, send, export and agent tool asks before it touches a person (C-2): may this purpose be used
-- on this profile today? No for a frozen or erased profile, no without a consent in force, no marketing or sharing for a
-- minor, and no optional purpose while a turning-18 claim is open (the counselling contact continues).
create function app.outreach_allowed(p_lead uuid, p_purpose text, p_on date default current_date)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_lead app.leads;
begin
  select * into v_lead from app.leads l where l.id = p_lead and l.tenant_id = app.tenant_id();
  if not found or v_lead.deleted_at is not null or v_lead.frozen_at is not null or v_lead.erasure_state <> 'none' then
    return false;
  end if;
  if not app.consent_in_force(p_lead, p_purpose) then
    return false;
  end if;
  if not app.is_adult(v_lead.dob_declared, v_lead.dob_verified, p_on) and p_purpose not in ('counselling_contact', 'contact_child_directly') then
    return false;
  end if;
  if v_lead.marketing_blocked and p_purpose in ('marketing_whatsapp', 'marketing_email', 'marketing_sms', 'sharing_with_partner') then
    return false;
  end if;
  if p_purpose <> 'counselling_contact'
     and exists (select 1 from app.handover_cases c where c.lead_id = p_lead and c.status in ('open', 'recovery')) then
    return false;
  end if;
  return true;
end
$$;

-- ---- the daily job ----------------------------------------------------------------------------------------------------

-- Can the student be reached on their own number? Only if the parent consented to it and gave one.
create function app.student_reachable(p_lead uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.lead_contact lc where lc.lead_id = p_lead and lc.alt_phone_enc is not null)
         and app.consent_in_force(p_lead, 'contact_child_directly')
$$;

-- One day's work, for a date the job names (a fake clock in a test). Opens a case for every parent-owned profile whose child
-- is now 18, queues the first notice to the parent account (and to the student's own number when there is one), and queues a
-- reminder every 7 days once the 30 day window has passed. Safe to run twice on the same day.
create function app.svc_turning18_scan_impl(p_on date)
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
    where l.tenant_id = v_tenant and l.deleted_at is null and app.is_adult(l.dob_declared, l.dob_verified, p_on)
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

-- What is waiting to be delivered. A notice names the case, the audience and the kind: no contact and no name. The delivery
-- channel (R1-M10) looks the recipient up itself.
create function app.svc_turning18_pending_impl(p_limit integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'case_id', n.case_id, 'lead_id', c.lead_id, 'audience', n.audience, 'kind', n.kind, 'due_on', n.due_on) order by n.due_on, n.created_at, n.id), '[]'::jsonb)
  from (select * from app.handover_notices x where x.sent_at is null and x.tenant_id = app.tenant_id() order by x.due_on, x.created_at, x.id limit greatest(least(coalesce(p_limit, 100), 500), 1)) n
  join app.handover_cases c on c.id = n.case_id
$$;

create function app.svc_turning18_sent_impl(p_notice uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('app.job', 'turning18', true);
  update app.handover_notices set sent_at = coalesce(sent_at, now()), updated_at = now() where id = p_notice and tenant_id = app.tenant_id();
  return jsonb_build_object('status', case when found then 'sent' else 'not_found' end);
end
$$;

-- ---- the claim --------------------------------------------------------------------------------------------------------

-- The tokens of a name, lower case, split on spaces and punctuation: the profile's names must all appear in the verified name.
create function app.name_tokens(p_name text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(distinct t order by t), '{}')
  from regexp_split_to_table(lower(coalesce(p_name, '')), '[\s.,''"_-]+') t where t <> ''
$$;

-- Step one of the student's claim, after a one-time code on their OWN contact: they give the enquiry reference and the date of
-- birth on the profile. That makes their account the claimant of the case. It moves nothing: ownership moves only with a
-- DigiLocker match or a staff approval. A wrong pair is audited and counts against five tries an hour for the account.
create function app.svc_turning18_claim_start_impl(p_user_id uuid, p_enquiry_ref text, p_dob date, p_contact_masked text)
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
  where c.tenant_id = v_tenant and c.status in ('open', 'recovery') and l.deleted_at is null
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

-- Step one and a half: the contact the code went to is sealed against the profile (the caller got the lead's id from the start, because the
-- ciphertext is bound to it). Exactly one contact, with its three parts, in the shapes the profile's own columns accept.
create function app.svc_turning18_claim_seal_impl(p_user_id uuid, p_phone_bidx text, p_phone_masked text, p_phone_enc bytea, p_email_bidx text, p_email_masked text, p_email_enc bytea)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case app.handover_cases;
begin
  perform set_config('app.job', 'turning18', true);
  if p_user_id is null or (p_phone_enc is null) = (p_email_enc is null)
     or (p_phone_enc is null) <> (p_phone_bidx is null) or (p_phone_enc is null) <> (p_phone_masked is null)
     or (p_email_enc is null) <> (p_email_bidx is null) or (p_email_enc is null) <> (p_email_masked is null) then
    raise exception 'a claim seals one contact, with its blind index, mask and ciphertext together' using errcode = '22023';
  end if;
  if p_phone_masked is not null and p_phone_masked !~ '^\+?[0-9]{2}x+[0-9]{2}$' and p_phone_masked !~ '^x+$' then
    raise exception 'that is not a masked phone' using errcode = '22023';
  end if;
  if p_email_masked is not null and p_email_masked !~ '^[^@[:space:]]\*\*\*@[^@[:space:]]\*\*\*(\.[^@[:space:]]+)?$' and p_email_masked <> '***' then
    raise exception 'that is not a masked email' using errcode = '22023';
  end if;
  select * into v_case from app.handover_cases c where c.student_account_id = p_user_id and c.status in ('open', 'recovery') and c.tenant_id = app.tenant_id();
  if not found then
    return jsonb_build_object('status', 'not_started');
  end if;
  update app.handover_cases set student_phone_bidx = p_phone_bidx, student_phone_masked = p_phone_masked, student_phone_enc = p_phone_enc,
    student_email_bidx = p_email_bidx, student_email_masked = p_email_masked, student_email_enc = p_email_enc, updated_at = now()
  where id = v_case.id;
  return jsonb_build_object('status', 'sealed');
end
$$;

-- The one transaction that hands a profile to the student. A failure anywhere (for example the student already owns another
-- profile) undoes all of it, so the parent's link is never taken without the student's being made.
create function app.turning18_transfer_impl(p_case uuid, p_via text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c app.handover_cases;
begin
  select * into c from app.handover_cases x where x.id = p_case for update;
  if not found or c.status = 'claimed' or c.student_account_id is null then
    raise exception 'there is no open claim to complete' using errcode = '22023';
  end if;
  if c.student_phone_enc is null and c.student_email_enc is null then
    raise exception 'the student''s own contact is not sealed' using errcode = '22023';
  end if;
  -- The profile's contact becomes the student's own, and the parent's (and the number the parent gave for the child) leaves it: an adult's
  -- profile does not reach them through someone else. The other channel is cleared, not kept.
  update app.leads set phone_bidx = c.student_phone_bidx, phone_masked = c.student_phone_masked, email_bidx = c.student_email_bidx, email_masked = c.student_email_masked, updated_at = now()
  where id = c.lead_id;
  insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc, alt_phone_enc, created_by)
  values (c.lead_id, c.tenant_id, c.student_phone_enc, c.student_email_enc, null, c.student_account_id)
  on conflict (lead_id) do update set phone_enc = excluded.phone_enc, email_enc = excluded.email_enc, alt_phone_enc = null, updated_at = now();
  -- The parent's link becomes the adult-linked view (blueprint 4.4): it can pay, and nothing else.
  update app.account_profile_links set owner = false, can_view = false, consent_giver = false, can_pay = true, updated_at = now()
  where lead_id = c.lead_id and account_holder_id = c.parent_account_id;
  insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver, created_by)
  values (c.tenant_id, c.student_account_id, c.lead_id, 'self', true, true, true, true, c.student_account_id);
  -- What the parent consented to for a child is retired, not deleted: the ledger keeps both facts.
  insert into app.consent_supersessions (consent_id, tenant_id, lead_id, superseded_by)
  select k.id, k.tenant_id, k.lead_id, c.student_account_id from app.consents k
  where k.lead_id = c.lead_id and k.given_at is not null and not exists (select 1 from app.consent_supersessions s where s.consent_id = k.id);
  update app.leads set marketing_blocked = false, updated_at = now() where id = c.lead_id;
  update app.handover_cases set status = 'claimed', claimed_via = p_via, claimed_at = now(), student_contact_masked = coalesce(c.student_phone_masked, c.student_email_masked),
    student_phone_bidx = null, student_phone_masked = null, student_phone_enc = null, student_email_bidx = null, student_email_masked = null, student_email_enc = null, updated_at = now()
  where id = c.id;
  insert into app.handover_notices (tenant_id, case_id, audience, kind, due_on) values (c.tenant_id, c.id, 'parent', 'claimed', current_date) on conflict do nothing;
end
$$;

-- Step two, the DigiLocker match: every name on the profile appears in the verified name, and the verified date of birth is the
-- one on the profile. A match moves ownership in one transaction and records the verified date of birth. A miss is audited,
-- counts against the hourly tries, and leaves the staff-assisted recovery as the way on.
create function app.svc_turning18_claim_digilocker_impl(p_user_id uuid, p_digilocker_ref text, p_name text, p_dob date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case app.handover_cases;
  v_lead app.leads;
  v_ref text := nullif(btrim(coalesce(p_digilocker_ref, '')), '');
begin
  perform set_config('app.job', 'turning18', true);
  if p_user_id is null or v_ref is null or length(v_ref) > 200 or p_dob is null or btrim(coalesce(p_name, '')) = '' or length(p_name) > 200 then
    raise exception 'a DigiLocker claim needs the token id, the verified name and the verified date of birth' using errcode = '22023';
  end if;
  select * into v_case from app.handover_cases c where c.student_account_id = p_user_id and c.status in ('open', 'recovery') and c.tenant_id = app.tenant_id()
    and (c.student_phone_enc is not null or c.student_email_enc is not null);
  if not found then
    return jsonb_build_object('status', 'not_started');
  end if;
  if (select count(*) from app.audit_log a where a.action = 'access_denied' and a.detail ->> 'kind' = 'turning18_claim'
        and a.detail ->> 'user' = p_user_id::text and a.at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  select * into v_lead from app.leads l where l.id = v_case.lead_id;
  if p_dob is distinct from coalesce(v_lead.dob_verified, v_lead.dob_declared)
     or cardinality(app.name_tokens(coalesce(v_lead.first_name, '') || ' ' || coalesce(v_lead.last_name, ''))) = 0
     or not (app.name_tokens(coalesce(v_lead.first_name, '') || ' ' || coalesce(v_lead.last_name, '')) <@ app.name_tokens(p_name)) then
    perform app.audit_denied('turning18_claim', 'no_match', 'handover_cases', null, '{}', jsonb_build_object('user', p_user_id));
    return jsonb_build_object('status', 'no_match');
  end if;
  update app.account_holders set name = btrim(p_name), digilocker_ref = v_ref, digilocker_verified_at = now(), updated_at = now() where id = p_user_id;
  update app.leads set dob_verified = p_dob, updated_at = now() where id = v_lead.id;
  perform app.turning18_transfer_impl(v_case.id, 'digilocker');
  return jsonb_build_object('status', 'claimed');
end
$$;

-- The student asks for the staff-assisted way: a counsellor looks at their identity and a team lead approves.
create function app.svc_turning18_request_recovery_impl(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case app.handover_cases;
begin
  perform set_config('app.job', 'turning18', true);
  select * into v_case from app.handover_cases c where c.student_account_id = p_user_id and c.status in ('open', 'recovery') and c.tenant_id = app.tenant_id()
    and (c.student_phone_enc is not null or c.student_email_enc is not null);
  if not found then
    return jsonb_build_object('status', 'not_started');
  end if;
  if v_case.status = 'recovery' then
    return jsonb_build_object('status', 'requested');
  end if;
  update app.handover_cases set status = 'recovery', recovery_requested_at = now(), updated_at = now() where id = v_case.id;
  insert into app.handover_notices (tenant_id, case_id, audience, kind, due_on) values (v_case.tenant_id, v_case.id, 'parent', 'recovery_started', current_date) on conflict do nothing;
  return jsonb_build_object('status', 'requested');
end
$$;

-- ---- the staff-assisted recovery ---------------------------------------------------------------------------------------

-- The counsellor who looked at the identity records how (in person or on video) and which type of document. Never a number.
create function app.record_identity_check_impl(p_case uuid, p_method text, p_document_type text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case app.handover_cases;
begin
  select * into v_case from app.handover_cases c where c.id = p_case and c.tenant_id = app.tenant_id();
  if app.uid() is null or not found or not app.is_staff() or app.mfa_ok() is not true or not app.can('identity.record', app.lead_scope(v_case.lead_id)) then
    perform app.audit_denied('turning18_record', 'not_permitted', 'handover_cases', p_case::text);
    return jsonb_build_object('status', 'denied');
  end if;
  if p_method is null or p_method not in ('in_person', 'video_call')
     or p_document_type is null or p_document_type not in ('aadhaar_card', 'passport', 'driving_licence', 'voter_id', 'pan_card', 'school_id', 'other_government_id') then
    raise exception 'the method and the document type come from the lists' using errcode = '22023';
  end if;
  if v_case.status <> 'recovery' then
    return jsonb_build_object('status', 'not_in_recovery');
  end if;
  if v_case.recovery_recorded_by is not null then
    return jsonb_build_object('status', 'already_recorded');
  end if;
  update app.handover_cases set recovery_method = p_method, recovery_document_type = p_document_type, recovery_recorded_by = app.uid(), recovery_recorded_at = now(), updated_at = now()
  where id = p_case;
  return jsonb_build_object('status', 'recorded');
end
$$;

-- A team lead approves what a counsellor recorded. Not the same person; not without a record. Approval hands the profile over.
create function app.approve_identity_check_impl(p_case uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case app.handover_cases;
begin
  select * into v_case from app.handover_cases c where c.id = p_case and c.tenant_id = app.tenant_id();
  if app.uid() is null or not found or not app.is_staff() or app.mfa_ok() is not true or not app.can('identity.approve', app.lead_scope(v_case.lead_id)) then
    perform app.audit_denied('turning18_approve', 'not_permitted', 'handover_cases', p_case::text);
    return jsonb_build_object('status', 'denied');
  end if;
  if v_case.status <> 'recovery' or v_case.recovery_recorded_by is null then
    return jsonb_build_object('status', 'nothing_to_approve');
  end if;
  if v_case.recovery_recorded_by = app.uid() then
    perform app.audit_denied('turning18_approve', 'same_person', 'handover_cases', p_case::text);
    return jsonb_build_object('status', 'same_person');
  end if;
  update app.handover_cases set recovery_approved_by = app.uid(), recovery_approved_at = now(), updated_at = now() where id = p_case;
  perform app.turning18_transfer_impl(p_case, 'staff_recovery');
  insert into app.handover_notices (tenant_id, case_id, audience, kind, due_on) values (v_case.tenant_id, v_case.id, 'parent', 'recovery_approved', current_date) on conflict do nothing;
  return jsonb_build_object('status', 'approved');
end
$$;

-- A team lead declines: the record is cleared and the claim goes back to open (the student may try again or use DigiLocker).
create function app.reject_identity_check_impl(p_case uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case app.handover_cases;
begin
  select * into v_case from app.handover_cases c where c.id = p_case and c.tenant_id = app.tenant_id();
  if app.uid() is null or not found or not app.is_staff() or app.mfa_ok() is not true or not app.can('identity.approve', app.lead_scope(v_case.lead_id)) then
    perform app.audit_denied('turning18_reject', 'not_permitted', 'handover_cases', p_case::text);
    return jsonb_build_object('status', 'denied');
  end if;
  if v_case.status <> 'recovery' then
    return jsonb_build_object('status', 'nothing_to_reject');
  end if;
  update app.handover_cases set status = 'open', recovery_method = null, recovery_document_type = null, recovery_recorded_by = null, recovery_recorded_at = null,
                                 recovery_approved_by = null, recovery_approved_at = null, recovery_requested_at = null, updated_at = now()
  where id = p_case;
  insert into app.handover_notices (tenant_id, case_id, audience, kind, due_on) values (v_case.tenant_id, v_case.id, 'parent', 'recovery_rejected', current_date) on conflict do nothing;
  return jsonb_build_object('status', 'rejected');
end
$$;

-- The queue of identity checks, for staff who may record or approve. It shows what the counsellor needs to compare with the
-- document: the profile's name and date of birth, and the masked contact the student's account was made with.
create function app.list_identity_checks_impl()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.uid() is null or not app.is_staff() or app.mfa_ok() is not true then
    raise exception 'a staff session at aal2 is required' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'case_id', c.id, 'enquiry_ref', l.enquiry_ref, 'first_name', l.first_name, 'last_name', l.last_name, 'dob', coalesce(l.dob_verified, l.dob_declared),
      'claimant_contact', c.student_contact_masked, 'requested_at', c.recovery_requested_at,
      'recorded', case when c.recovery_recorded_by is null then null else jsonb_build_object('method', c.recovery_method, 'document_type', c.recovery_document_type, 'at', c.recovery_recorded_at, 'by_me', c.recovery_recorded_by = app.uid()) end,
      'can_record', c.recovery_recorded_by is null and app.can('identity.record', app.lead_scope(c.lead_id)),
      'can_approve', c.recovery_recorded_by is not null and c.recovery_recorded_by <> app.uid() and app.can('identity.approve', app.lead_scope(c.lead_id))
    ) order by c.recovery_requested_at, c.id)
    from app.handover_cases c join app.leads l on l.id = c.lead_id
    where c.tenant_id = app.tenant_id() and c.status = 'recovery'
      and (app.can('identity.record', app.lead_scope(c.lead_id)) or app.can('identity.approve', app.lead_scope(c.lead_id)))
  ), '[]'::jsonb);
end
$$;

-- ---- the frozen profile -----------------------------------------------------------------------------------------------

-- A verified date of birth arrives (DigiLocker, or a document check, in a later milestone). On a profile no parent owns, under
-- 18 on that day: the profile freezes and its erasure is set 15 days out (blueprint 7.0). Over 18: the date is recorded.
create function app.svc_record_verified_dob_impl(p_lead uuid, p_dob date, p_on date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lead app.leads;
begin
  perform set_config('app.job', 'verified_dob', true);
  if p_lead is null or p_dob is null or p_on is null or p_dob < date '1900-01-01' or p_dob > p_on then
    raise exception 'a verified date of birth needs a profile, a date of birth and the day' using errcode = '22023';
  end if;
  select * into v_lead from app.leads l where l.id = p_lead and l.tenant_id = app.tenant_id() and l.deleted_at is null;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  update app.leads set dob_verified = p_dob, updated_at = now() where id = p_lead;
  if app.is_adult(p_dob, null::date, p_on) then
    return jsonb_build_object('status', 'recorded');
  end if;
  if exists (select 1 from app.account_profile_links k where k.lead_id = p_lead and k.owner and k.relation in ('parent', 'legal_guardian')) then
    return jsonb_build_object('status', 'recorded');
  end if;
  update app.leads set frozen_at = coalesce(frozen_at, now()), erasure_state = 'restricted', erase_after = coalesce(erase_after, p_on + 15), updated_at = now()
  where id = p_lead;
  return jsonb_build_object('status', 'frozen', 'erase_after', (select erase_after from app.leads where id = p_lead));
end
$$;

-- The daily erasure of frozen profiles whose 15 days have passed without a parent. The profile and what hangs off it go; the
-- consent ledger keeps its evidence (it has no foreign key to the profile); the account that made it is closed.
create function app.svc_erase_frozen_impl(p_on date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_n integer := 0;
begin
  perform set_config('app.job', 'erase_frozen', true);
  if p_on is null then
    raise exception 'the erasure needs the day' using errcode = '22023';
  end if;
  for r in
    select l.id from app.leads l
    where l.tenant_id = app.tenant_id() and l.frozen_at is not null and l.erase_after <= p_on and not l.legal_hold
      and not exists (select 1 from app.account_profile_links k where k.lead_id = l.id and k.owner and k.relation in ('parent', 'legal_guardian'))
    order by l.id
  loop
    update app.account_holders h set deleted_at = coalesce(h.deleted_at, now()), updated_at = now()
    where h.id in (select k.account_holder_id from app.account_profile_links k where k.lead_id = r.id and k.relation = 'self');
    delete from app.leads where id = r.id;
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('erased', v_n);
end
$$;

-- ---- the account: the switcher, and giving a consent of one's own ---------------------------------------------------------

-- The label of a purpose in both languages, from the notice version a consent was given under. The parent section's wording ("your child") is
-- used only for a consent a parent gave through a parent link; a person's own consent reads as their own (the notice's main section).
create function app.consent_labels(p_notice uuid, p_purpose text, p_given_by text default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_object_agg(x.language, coalesce(
    case when p_given_by is not null and p_given_by <> 'self'
         then (select q ->> 'label' from jsonb_array_elements(x.body -> 'parent' -> 'purposes') q where q ->> 'purpose' = p_purpose) end,
    (select q ->> 'label' from jsonb_array_elements(x.body -> 'purposes') q where q ->> 'purpose' = p_purpose)))
  from app.consent_notices n join app.consent_notices x on x.tenant_id = n.tenant_id and x.version = n.version
  where n.id = p_notice
$$;

-- Everything an account holder sees of their own: the profiles they own (a parent's children, an applicant's own) and the
-- adult-linked views a former parent keeps. Scoped by the caller's id, not by a policy, because an adult-linked view must show
-- the name and nothing else of a profile the caller can no longer read.
create function app.my_profiles_impl()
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
      where k.account_holder_id = v_uid and k.tenant_id = app.tenant_id() and l.deleted_at is null
    ), '[]'::jsonb)
  );
end
$$;

-- The student, now an adult, gives consent of their own to a profile whose consents the handover retired (or never had any).
create function app.give_consent_impl(p_lead uuid, p_notice uuid, p_purposes text[])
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

-- my_enquiry gains the state "superseded": the parent's consent that the handover retired, shown as such.
create or replace function api.my_enquiry()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_lead app.leads;
begin
  select l.* into v_lead
  from app.leads l
  join app.account_profile_links k on k.lead_id = l.id and k.account_holder_id = app.uid() and k.relation = 'self'
  order by l.created_at
  limit 1;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'lead_id', v_lead.id, 'enquiry_ref', v_lead.enquiry_ref, 'first_name', v_lead.first_name,
    'contact_masked', coalesce(v_lead.phone_masked, v_lead.email_masked),
    'programmes', coalesce((
      select jsonb_agg(jsonb_build_object('slug', p.slug, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name))) order by p.name)
      from app.programmes p where p.id = any (v_lead.interested_programme_ids)
    ), '[]'::jsonb),
    'frozen', case when v_lead.frozen_at is null then null else jsonb_build_object('erase_on', v_lead.erase_after) end,
    -- A parent who handed the profile over keeps the name, the reference and the right to pay fees; the page says so.
    'parent_linked', exists (select 1 from app.account_profile_links k where k.lead_id = v_lead.id and not k.owner and k.relation <> 'self'),
    'consents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'purpose', c.purpose,
        'state', case when c.withdrawn_at is not null then 'withdrawn' when exists (select 1 from app.consent_supersessions s where s.consent_id = c.id) then 'superseded' else 'given' end,
        'since', coalesce(c.given_at, c.withdrawn_at), 'notice_version', n.version,
        'superseded_at', (select s.superseded_at from app.consent_supersessions s where s.consent_id = c.id),
        'label', app.consent_labels(c.notice_id, c.purpose, c.given_by_relation)
      ) order by c.purpose)
      from (select distinct on (c2.purpose) c2.* from app.consents c2 where c2.lead_id = v_lead.id order by c2.purpose, c2.seq desc) c
      join app.consent_notices n on n.id = c.notice_id
    ), '[]'::jsonb)
  );
end
$$;

-- ---- the api ----------------------------------------------------------------------------------------------------------

create function api.svc_turning18_scan(p_on date) returns jsonb language sql security definer set search_path = '' as $$ select app.svc_turning18_scan_impl(p_on) $$;
create function api.svc_turning18_pending(p_limit integer) returns jsonb language sql stable security definer set search_path = '' as $$ select app.svc_turning18_pending_impl(p_limit) $$;
create function api.svc_turning18_sent(p_notice uuid) returns jsonb language sql security definer set search_path = '' as $$ select app.svc_turning18_sent_impl(p_notice) $$;
create function api.svc_turning18_claim_start(p_user_id uuid, p_enquiry_ref text, p_dob date, p_contact_masked text) returns jsonb language sql security definer set search_path = ''
  as $$ select app.svc_turning18_claim_start_impl(p_user_id, p_enquiry_ref, p_dob, p_contact_masked) $$;
create function api.svc_turning18_claim_seal(p_user_id uuid, p_phone_bidx text, p_phone_masked text, p_phone_enc bytea, p_email_bidx text, p_email_masked text, p_email_enc bytea) returns jsonb language sql security definer set search_path = ''
  as $$ select app.svc_turning18_claim_seal_impl(p_user_id, p_phone_bidx, p_phone_masked, p_phone_enc, p_email_bidx, p_email_masked, p_email_enc) $$;
create function api.svc_turning18_claim_digilocker(p_user_id uuid, p_digilocker_ref text, p_name text, p_dob date) returns jsonb language sql security definer set search_path = ''
  as $$ select app.svc_turning18_claim_digilocker_impl(p_user_id, p_digilocker_ref, p_name, p_dob) $$;
create function api.svc_turning18_request_recovery(p_user_id uuid) returns jsonb language sql security definer set search_path = '' as $$ select app.svc_turning18_request_recovery_impl(p_user_id) $$;
create function api.svc_record_verified_dob(p_lead_id uuid, p_dob date, p_on date) returns jsonb language sql security definer set search_path = '' as $$ select app.svc_record_verified_dob_impl(p_lead_id, p_dob, p_on) $$;
create function api.svc_erase_frozen(p_on date) returns jsonb language sql security definer set search_path = '' as $$ select app.svc_erase_frozen_impl(p_on) $$;
create function api.record_identity_check(p_case_id uuid, p_method text, p_document_type text) returns jsonb language sql security definer set search_path = ''
  as $$ select app.record_identity_check_impl(p_case_id, p_method, p_document_type) $$;
create function api.approve_identity_check(p_case_id uuid) returns jsonb language sql security definer set search_path = '' as $$ select app.approve_identity_check_impl(p_case_id) $$;
create function api.reject_identity_check(p_case_id uuid) returns jsonb language sql security definer set search_path = '' as $$ select app.reject_identity_check_impl(p_case_id) $$;
create function api.list_identity_checks() returns jsonb language sql stable security definer set search_path = '' as $$ select app.list_identity_checks_impl() $$;
create function api.my_profiles() returns jsonb language sql stable security definer set search_path = '' as $$ select app.my_profiles_impl() $$;
create function api.give_consent(p_lead_id uuid, p_notice_id uuid, p_purposes text[]) returns jsonb language sql security definer set search_path = '' as $$ select app.give_consent_impl(p_lead_id, p_notice_id, p_purposes) $$;

alter function api.svc_turning18_scan(date) owner to app_owner;
alter function api.svc_turning18_pending(integer) owner to app_owner;
alter function api.svc_turning18_sent(uuid) owner to app_owner;
alter function api.svc_turning18_claim_start(uuid, text, date, text) owner to app_owner;
alter function api.svc_turning18_claim_seal(uuid, text, text, bytea, text, text, bytea) owner to app_owner;
alter function api.svc_turning18_claim_digilocker(uuid, text, text, date) owner to app_owner;
alter function api.svc_turning18_request_recovery(uuid) owner to app_owner;
alter function api.svc_record_verified_dob(uuid, date, date) owner to app_owner;
alter function api.svc_erase_frozen(date) owner to app_owner;
alter function api.record_identity_check(uuid, text, text) owner to app_owner;
alter function api.approve_identity_check(uuid) owner to app_owner;
alter function api.reject_identity_check(uuid) owner to app_owner;
alter function api.list_identity_checks() owner to app_owner;
alter function api.my_profiles() owner to app_owner;
alter function api.give_consent(uuid, uuid, text[]) owner to app_owner;

revoke all on function
  app.consent_in_force(uuid, text), app.outreach_allowed(uuid, text, date), app.student_reachable(uuid), app.name_tokens(text),
  app.svc_turning18_scan_impl(date), app.svc_turning18_pending_impl(integer), app.svc_turning18_sent_impl(uuid),
  app.svc_turning18_claim_start_impl(uuid, text, date, text), app.svc_turning18_claim_seal_impl(uuid, text, text, bytea, text, text, bytea), app.turning18_transfer_impl(uuid, text), app.svc_turning18_claim_digilocker_impl(uuid, text, text, date),
  app.svc_turning18_request_recovery_impl(uuid), app.record_identity_check_impl(uuid, text, text), app.approve_identity_check_impl(uuid), app.reject_identity_check_impl(uuid),
  app.list_identity_checks_impl(), app.svc_record_verified_dob_impl(uuid, date, date), app.svc_erase_frozen_impl(date), app.consent_labels(uuid, text, text),
  app.my_profiles_impl(), app.give_consent_impl(uuid, uuid, text[]),
  api.svc_turning18_scan(date), api.svc_turning18_pending(integer), api.svc_turning18_sent(uuid), api.svc_turning18_claim_start(uuid, text, date, text),
  api.svc_turning18_claim_seal(uuid, text, text, bytea, text, text, bytea), api.svc_turning18_claim_digilocker(uuid, text, text, date), api.svc_turning18_request_recovery(uuid), api.svc_record_verified_dob(uuid, date, date), api.svc_erase_frozen(date),
  api.record_identity_check(uuid, text, text), api.approve_identity_check(uuid), api.reject_identity_check(uuid), api.list_identity_checks(), api.my_profiles(), api.give_consent(uuid, uuid, text[])
  from public;
grant execute on function
  app.consent_in_force(uuid, text), app.outreach_allowed(uuid, text, date), app.student_reachable(uuid), app.name_tokens(text),
  app.svc_turning18_scan_impl(date), app.svc_turning18_pending_impl(integer), app.svc_turning18_sent_impl(uuid),
  app.svc_turning18_claim_start_impl(uuid, text, date, text), app.svc_turning18_claim_seal_impl(uuid, text, text, bytea, text, text, bytea), app.turning18_transfer_impl(uuid, text), app.svc_turning18_claim_digilocker_impl(uuid, text, text, date),
  app.svc_turning18_request_recovery_impl(uuid), app.record_identity_check_impl(uuid, text, text), app.approve_identity_check_impl(uuid), app.reject_identity_check_impl(uuid),
  app.list_identity_checks_impl(), app.svc_record_verified_dob_impl(uuid, date, date), app.svc_erase_frozen_impl(date), app.consent_labels(uuid, text, text),
  app.my_profiles_impl(), app.give_consent_impl(uuid, uuid, text[])
  to app_owner;
grant execute on function
  api.svc_turning18_scan(date), api.svc_turning18_pending(integer), api.svc_turning18_sent(uuid), api.svc_turning18_claim_start(uuid, text, date, text),
  api.svc_turning18_claim_seal(uuid, text, text, bytea, text, text, bytea), api.svc_turning18_claim_digilocker(uuid, text, text, date), api.svc_turning18_request_recovery(uuid), api.svc_record_verified_dob(uuid, date, date), api.svc_erase_frozen(date)
  to service_role;
grant execute on function
  api.record_identity_check(uuid, text, text), api.approve_identity_check(uuid), api.reject_identity_check(uuid), api.list_identity_checks(), api.my_profiles(), api.give_consent(uuid, uuid, text[])
  to authenticated;
