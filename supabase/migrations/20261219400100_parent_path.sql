-- R1-M7: the parent path (blueprint 7.0 steps 5 to 8, 2.3 parent_starts and account_profile_links, C-2).
--
-- A child under 18 gets a profile only through a parent who has been verified and has consented, and the parent path is
-- CLOSED until a lawyer's written sign-off reference is recorded in Setup (roadmap R1-M7: items 10 and 11 of the legal list
-- do not exist yet). This file holds the gate, the tables, the notice wording and the rules the database itself enforces;
-- the functions the web server calls are in 20261219400200_parent_start.sql.
--
--   1. the gate: three columns on app.settings, app.parent_path_open(), and the one Setup function that records them
--   2. the parent's account: how a parent was verified
--   3. the parent's notice: an optional "parent" section in the consent notice, one version series with the adult notice
--   4. parent_starts: the share link's random id, nothing about the child (P1)
--   5. the rules for who may link to a profile (profile_ownership) and the guard that no child exists without its consent

-- ---- 1. the gate -------------------------------------------------------------------------------------------------------

-- parent_path_signoff_ref  the reference of the lawyer's written sign-off (roadmap items 10 and 11). Without it nothing opens.
-- digilocker_approval_ref  the reference of the DigiLocker partner approval. With it, DigiLocker is the method; without it,
--                          the interim declaration is (blueprint 7.0 step 6: the interim method shows only with a sign-off).
-- Both are references to documents kept elsewhere: not personal data, and never written to the audit log.
alter table app.settings
  add column parent_path_signoff_ref text,
  add column digilocker_approval_ref text,
  add column parent_path_set_by uuid,
  add column parent_path_set_at timestamptz;
alter table app.settings add constraint settings_parent_path_refs check (
  (parent_path_signoff_ref is null or (btrim(parent_path_signoff_ref) <> '' and length(parent_path_signoff_ref) <= 200))
  and (digilocker_approval_ref is null or (btrim(digilocker_approval_ref) <> '' and length(digilocker_approval_ref) <= 200))
  and (digilocker_approval_ref is null or parent_path_signoff_ref is not null)
);

create function app.parent_path_state_impl()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when s.parent_path_signoff_ref is null then jsonb_build_object('open', false, 'method', null)
    else jsonb_build_object('open', true, 'method', case when s.digilocker_approval_ref is null then 'interim_declaration' else 'digilocker' end)
  end
  from app.settings s
$$;

-- The one question every parent function and the link rules below ask.
create function app.parent_path_open()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select coalesce((app.parent_path_state_impl() ->> 'open')::boolean, false) $$;

-- The reference the interim declaration is recorded under: read here, never taken from a caller.
create function app.parent_path_signoff()
returns text
language sql
stable
security definer
set search_path = ''
as $$ select s.parent_path_signoff_ref from app.settings s $$;

create function api.parent_path_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$ select app.parent_path_state_impl() $$;

-- Setup: record or clear the references. Administrator (setup.manage) at aal2 only; every other caller is refused and the
-- refusal is audited. Blank clears. A DigiLocker approval without a sign-off opens nothing.
create function app.set_parent_path_impl(p_signoff text, p_digilocker text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sign text := nullif(btrim(coalesce(p_signoff, '')), '');
  v_dl text := nullif(btrim(coalesce(p_digilocker, '')), '');
  v_state jsonb;
begin
  if app.uid() is null or not app.is_staff() or app.mfa_ok() is not true or not app.can_wide('setup.manage') then
    perform app.audit_denied('parent_path', 'not_permitted', 'settings', null);
    return jsonb_build_object('status', 'denied');
  end if;
  if length(coalesce(v_sign, '')) > 200 or length(coalesce(v_dl, '')) > 200 then
    raise exception 'a reference is longer than 200 characters' using errcode = '22023';
  end if;
  if v_dl is not null and v_sign is null then
    return jsonb_build_object('status', 'sign_off_required');
  end if;
  update app.settings set parent_path_signoff_ref = v_sign, digilocker_approval_ref = v_dl,
                          parent_path_set_by = app.uid(), parent_path_set_at = now(), updated_at = now()
  where singleton;
  v_state := app.parent_path_state_impl();
  -- The audit trigger of app.settings writes the row: it names the columns that changed and who changed them, never the references.
  return jsonb_build_object('status', 'saved') || v_state;
end
$$;

create function api.set_parent_path(p_signoff_ref text, p_digilocker_ref text)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.set_parent_path_impl(p_signoff_ref, p_digilocker_ref) $$;

-- What Setup shows the administrator.
create function app.parent_path_settings_impl()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.uid() is null or not app.is_staff() or app.mfa_ok() is not true or not app.can_wide('setup.manage') then
    raise exception 'setup.manage required' using errcode = '42501';
  end if;
  return (select jsonb_build_object('signoff_ref', s.parent_path_signoff_ref, 'digilocker_ref', s.digilocker_approval_ref, 'set_at', s.parent_path_set_at) from app.settings s)
         || app.parent_path_state_impl();
end
$$;

create function api.parent_path_settings()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$ select app.parent_path_settings_impl() $$;

-- ---- 2. the parent's account -------------------------------------------------------------------------------------------

-- How a parent was verified. DigiLocker uses the columns the table already has (digilocker_ref is the token's id, never a
-- document); the interim declaration records the sign-off reference it ran under.
alter table app.account_holders add column interim_ref text, add column interim_verified_at timestamptz;
alter table app.account_holders add constraint account_holders_verified_pair check (
  (digilocker_verified_at is null) = (digilocker_ref is null) and (interim_verified_at is null) = (interim_ref is null)
);

create function app.is_verified_parent(p_holder uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.account_holders h
    where h.id = p_holder and h.kind = 'parent' and h.deleted_at is null
      and (h.digilocker_verified_at is not null or h.interim_verified_at is not null)
  )
$$;

-- ---- 3. the parent's notice --------------------------------------------------------------------------------------------

-- A purpose for the child's own number. Offered to a parent only; marketing and partner sharing are never offered for a child.
create or replace function app.consent_purposes()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['counselling_contact', 'application_processing', 'scholarship_assessment', 'marketing_whatsapp',
               'marketing_email', 'marketing_sms', 'sharing_with_partner', 'contact_child_directly']
$$;

-- A notice may carry a "parent" section: what a parent is asked, in the same shape as the notice itself. One version series,
-- so the adult wording and the parent wording are never out of step. The parent section is checked the same way, and may not
-- offer marketing or sharing, nor hold another section.
create or replace function app.consent_notice_problem(p_body jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key text;
  v_item jsonb;
  v_seen text[] := '{}';
begin
  if p_body is null or jsonb_typeof(p_body) <> 'object' then
    return 'body must be an object';
  end if;
  foreach v_key in array array['title', 'intro', 'withdrawal'] loop
    if jsonb_typeof(p_body -> v_key) is distinct from 'string' or btrim(p_body ->> v_key) = '' then
      return v_key || ' must be text';
    end if;
  end loop;
  if jsonb_typeof(p_body -> 'fields') is distinct from 'array' or jsonb_array_length(p_body -> 'fields') = 0 then
    return 'fields must list the data collected';
  end if;
  for v_item in select * from jsonb_array_elements(p_body -> 'fields') loop
    if jsonb_typeof(v_item -> 'key') is distinct from 'string' or jsonb_typeof(v_item -> 'label') is distinct from 'string' or btrim(v_item ->> 'label') = '' then
      return 'each field needs a key and a label';
    end if;
  end loop;
  if jsonb_typeof(p_body -> 'purposes') is distinct from 'array' or jsonb_array_length(p_body -> 'purposes') = 0 then
    return 'purposes must list at least one purpose';
  end if;
  for v_item in select * from jsonb_array_elements(p_body -> 'purposes') loop
    if not (v_item ->> 'purpose' = any (app.consent_purposes())) then
      return 'unknown purpose';
    end if;
    if v_item ->> 'purpose' = any (v_seen) then
      return 'a purpose is listed twice';
    end if;
    v_seen := v_seen || (v_item ->> 'purpose');
    if jsonb_typeof(v_item -> 'label') is distinct from 'string' or btrim(v_item ->> 'label') = ''
       or jsonb_typeof(v_item -> 'detail') is distinct from 'string' or btrim(v_item ->> 'detail') = ''
       or jsonb_typeof(v_item -> 'required') is distinct from 'boolean' then
      return 'each purpose needs a label, a detail and a required flag';
    end if;
  end loop;
  if not exists (
    select 1 from jsonb_array_elements(p_body -> 'purposes') p
    where p ->> 'purpose' = 'counselling_contact' and (p -> 'required') = 'true'::jsonb
  ) then
    return 'the counselling contact must be listed as a required purpose';
  end if;
  if p_body ? 'parent' then
    if jsonb_typeof(p_body -> 'parent') is distinct from 'object' or (p_body -> 'parent') ? 'parent' then
      return 'the parent section is one notice and holds no section of its own';
    end if;
    v_key := app.consent_notice_problem(p_body -> 'parent');
    if v_key is not null then
      return 'parent section: ' || v_key;
    end if;
    if exists (
      select 1 from jsonb_array_elements(p_body -> 'parent' -> 'purposes') p
      where p ->> 'purpose' like 'marketing\_%' or p ->> 'purpose' = 'sharing_with_partner'
    ) then
      return 'parent section: a notice to a parent offers no marketing and no sharing';
    end if;
  end if;
  return null;
end
$$;

-- A row may say: a lead and a notice of this college, a purpose the notice lists. A parent's consent (channel parent_start)
-- is given under the parent section; a withdrawal later (channel portal) may name a purpose of either section.
create or replace function app.consents_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_body jsonb;
begin
  -- Null columns are the NOT NULL constraints' to refuse, after this trigger.
  if new.notice_id is null or new.lead_id is null or new.tenant_id is null then
    return new;
  end if;
  if not exists (select 1 from app.leads l where l.id = new.lead_id and l.tenant_id = new.tenant_id) then
    raise exception 'consent lead is not in this college' using errcode = '23514';
  end if;
  select n.body into v_body from app.consent_notices n where n.id = new.notice_id and n.tenant_id = new.tenant_id;
  if not found then
    raise exception 'consent notice is not in this college' using errcode = '23514';
  end if;
  if new.channel = 'parent_start' then
    if not exists (select 1 from jsonb_array_elements(coalesce(v_body -> 'parent' -> 'purposes', '[]'::jsonb)) p where p ->> 'purpose' = new.purpose) then
      raise exception 'consent purpose is not listed in the parent section of its notice' using errcode = '23514';
    end if;
  elsif not exists (
    select 1 from jsonb_array_elements(v_body -> 'purposes' || coalesce(v_body -> 'parent' -> 'purposes', '[]'::jsonb)) p where p ->> 'purpose' = new.purpose
  ) then
    raise exception 'consent purpose is not listed in its notice' using errcode = '23514';
  end if;
  return new;
end
$$;

-- Publish the next version, both languages at once. The two languages list the same purposes, in the adult section and in
-- the parent section, and have a parent section together or not at all.
create or replace function app.publish_consent_notice_impl(p_en jsonb, p_hi jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_problem text;
  v_version integer;
  v_en uuid;
  v_hi uuid;
begin
  v_problem := coalesce(app.consent_notice_problem(p_en), app.consent_notice_problem(p_hi));
  if v_problem is not null then
    raise exception 'notice not valid: %', v_problem using errcode = '22023';
  end if;
  if (select array_agg(p ->> 'purpose' order by p ->> 'purpose') from jsonb_array_elements(p_en -> 'purposes') p)
     is distinct from (select array_agg(p ->> 'purpose' order by p ->> 'purpose') from jsonb_array_elements(p_hi -> 'purposes') p) then
    raise exception 'notice not valid: English and Hindi list different purposes' using errcode = '22023';
  end if;
  if (p_en ? 'parent') <> (p_hi ? 'parent') then
    raise exception 'notice not valid: English and Hindi must both have a parent section or neither' using errcode = '22023';
  end if;
  if p_en ? 'parent' and (select array_agg(p ->> 'purpose' order by p ->> 'purpose') from jsonb_array_elements(p_en -> 'parent' -> 'purposes') p)
     is distinct from (select array_agg(p ->> 'purpose' order by p ->> 'purpose') from jsonb_array_elements(p_hi -> 'parent' -> 'purposes') p) then
    raise exception 'notice not valid: English and Hindi list different purposes in the parent section' using errcode = '22023';
  end if;
  perform set_config('app.job', 'notice', true);
  select coalesce(max(n.version), 0) + 1 into v_version from app.consent_notices n where n.tenant_id = v_tenant;
  insert into app.consent_notices (tenant_id, version, language, body) values (v_tenant, v_version, 'en', p_en) returning id into v_en;
  insert into app.consent_notices (tenant_id, version, language, body) values (v_tenant, v_version, 'hi', p_hi) returning id into v_hi;
  return jsonb_build_object('version', v_version, 'en', v_en, 'hi', v_hi);
end
$$;

-- The wording a parent is shown: the parent section of the newest notice, null when the newest has none.
create function api.public_parent_notice(p_lang text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', n.id, 'version', n.version, 'language', n.language, 'body', n.body -> 'parent')
  from (
    select * from app.consent_notices x where x.tenant_id = app.tenant_id() and x.language = p_lang order by x.version desc limit 1
  ) n
  where n.body ? 'parent'
$$;

-- A consent a parent gives is given by a verified parent, under a method, and says so (blueprint 7.0 step 7).
alter table app.consents add constraint consents_parent_start_check check (
  channel <> 'parent_start' or (
    given_at is not null and given_by is not null and given_by_relation in ('parent', 'legal_guardian')
    and verification_method in ('digilocker', 'interim_declaration') and verification_ref is not null and verified_at is not null
    and purpose in ('counselling_contact', 'contact_child_directly')
  )
);

-- ---- 4. parent_starts --------------------------------------------------------------------------------------------------

-- One row per share link that was used. The random id is all there is: no name, no contact, no profile id (P1).
-- A row is written when a parent asks for a code on a page the link opened, so a crawler or a link preview does not count.
create table app.parent_starts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  link_ref text not null check (link_ref ~ '^[0-9a-f]{16}$'),
  programme_hint text check (programme_hint ~ '^[a-z0-9-]{1,80}$'),
  opened_at timestamptz not null default now(),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, link_ref)
);

alter table app.parent_starts owner to app_owner;
alter table app.parent_starts enable row level security;
alter table app.parent_starts force row level security;
revoke all on table app.parent_starts from public, anon, authenticated, service_role;
create policy parent_starts_select on app.parent_starts for select
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('report.aggregate'));
create trigger audit_write after insert or update or delete on app.parent_starts for each row execute function app.audit_write('id');
create trigger audit_truncate after truncate on app.parent_starts for each statement execute function app.audit_truncate();
alter table app.parent_starts enable always trigger audit_write;
alter table app.parent_starts enable always trigger audit_truncate;

-- ---- 5. who may link to a profile, and the guard ----------------------------------------------------------------------

-- Rules every link obeys, whichever function wrote it:
--   * a self account holds the self link, a parent account the parent and guardian links;
--   * no parent or guardian link can be made while the parent path is closed;
--   * only a verified parent account owns, sees or consents for a profile of a child (and a profile of an adult is never owned by one);
--   * a parent link on an adult profile can pay and nothing more (followups R1-M3 item 4). Rows that exist already are
--     not re-judged: the check fires when a right is newly given.
create function app.links_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_lead app.leads;
begin
  select h.kind into v_kind from app.account_holders h where h.id = new.account_holder_id;
  if tg_op = 'INSERT' or new.relation is distinct from old.relation or new.account_holder_id is distinct from old.account_holder_id then
    if (new.relation = 'self') is distinct from (v_kind = 'self') then
      raise exception 'a self account holds the self link, a parent account the parent and guardian links' using errcode = '23514';
    end if;
    if new.relation <> 'self' and (tg_op = 'INSERT' or old.relation = 'self') and not app.parent_path_open() then
      raise exception 'the parent path is closed' using errcode = '23514';
    end if;
  end if;
  if new.relation <> 'self' then
    select * into v_lead from app.leads l where l.id = new.lead_id;
    if app.is_adult(v_lead.dob_declared, v_lead.dob_verified)
       and ((new.owner and (tg_op = 'INSERT' or not old.owner))
            or (new.can_view and (tg_op = 'INSERT' or not old.can_view))
            or (new.consent_giver and (tg_op = 'INSERT' or not old.consent_giver))) then
      raise exception 'a parent link on an adult profile can pay and nothing more' using errcode = '23514';
    end if;
    if ((new.owner and (tg_op = 'INSERT' or not old.owner)) or (new.can_view and (tg_op = 'INSERT' or not old.can_view))
        or (new.consent_giver and (tg_op = 'INSERT' or not old.consent_giver))) and not app.is_verified_parent(new.account_holder_id) then
      raise exception 'only a verified parent account owns, sees or consents for a child profile' using errcode = '23514';
    end if;
  end if;
  return new;
end
$$;
create trigger links_rules before insert or update on app.account_profile_links for each row execute function app.links_rules();

-- A profile that has links has exactly one owner (the unique index says at most one; this says at least one), checked when
-- the transaction ends so a handover can change the owner inside one transaction.
create function app.links_one_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lead uuid := coalesce(new.lead_id, old.lead_id);
begin
  if exists (select 1 from app.account_profile_links k where k.lead_id = v_lead)
     and not exists (select 1 from app.account_profile_links k where k.lead_id = v_lead and k.owner) then
    raise exception 'a profile that has links has exactly one owner' using errcode = '23514';
  end if;
  return null;
end
$$;
create constraint trigger links_one_owner after insert or update or delete on app.account_profile_links
  deferrable initially deferred for each row execute function app.links_one_owner();

-- Nothing about a child exists before the parent's verified consent: a profile of the parent path cannot be committed
-- without an owner link held by a verified parent, a parent consent row for the counselling contact under a verification
-- method, and a date of birth under 18. Checked at commit, so the rows may be written in any order inside the transaction.
create function app.parent_lead_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_holder uuid;
begin
  if not exists (select 1 from app.leads l where l.id = new.id) then
    return null;
  end if;
  if new.dob_declared is null or app.is_adult(new.dob_declared, new.dob_verified) then
    raise exception 'a parent start is for a child under 18' using errcode = '23514';
  end if;
  select k.account_holder_id into v_holder from app.account_profile_links k
  where k.lead_id = new.id and k.owner and k.consent_giver and k.can_view and k.relation in ('parent', 'legal_guardian');
  if v_holder is null or not app.is_verified_parent(v_holder) then
    raise exception 'a parent start profile needs a verified parent as its owner' using errcode = '23514';
  end if;
  if not exists (
    select 1 from app.consents c
    where c.lead_id = new.id and c.channel = 'parent_start' and c.purpose = 'counselling_contact' and c.given_at is not null
      and c.given_by = v_holder and c.given_by_relation in ('parent', 'legal_guardian') and c.verified_at is not null
  ) then
    raise exception 'a parent start profile needs the parent''s verified consent' using errcode = '23514';
  end if;
  return null;
end
$$;
create constraint trigger parent_lead_guard after insert or update of source on app.leads
  deferrable initially deferred for each row when (new.source = 'parent_start') execute function app.parent_lead_guard();

-- ---- who may call what -------------------------------------------------------------------------------------------------

alter function api.parent_path_status() owner to app_owner;
alter function api.set_parent_path(text, text) owner to app_owner;
alter function api.parent_path_settings() owner to app_owner;
alter function api.public_parent_notice(text) owner to app_owner;

revoke all on function
  app.parent_path_state_impl(), app.parent_path_open(), app.parent_path_signoff(), app.set_parent_path_impl(text, text), app.parent_path_settings_impl(),
  app.is_verified_parent(uuid), app.links_rules(), app.links_one_owner(), app.parent_lead_guard(),
  api.parent_path_status(), api.set_parent_path(text, text), api.parent_path_settings(), api.public_parent_notice(text)
  from public;
grant execute on function
  app.parent_path_state_impl(), app.parent_path_open(), app.parent_path_signoff(), app.set_parent_path_impl(text, text), app.parent_path_settings_impl(),
  app.is_verified_parent(uuid)
  to app_owner;
grant execute on function api.parent_path_status(), api.public_parent_notice(text) to anon, authenticated, service_role;
grant execute on function api.set_parent_path(text, text), api.parent_path_settings() to authenticated;
