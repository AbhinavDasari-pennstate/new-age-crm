-- R1-M6: the consent ledger and its notices (blueprint 2.3, C-1), and the enquiry reference on every profile.
--
--   consent_notices  the notice text, per language, versioned. A published notice is never edited.
--   consents         append-only ledger: one row per purpose per profile per change. A withdrawal is a new row. Every
--                    row names the notice version it was given under. There is no foreign key to leads, so an erasure
--                    of the profile leaves the evidence that consent was given and withdrawn (retention is R1-M12's call).
--
-- Both tables refuse UPDATE, DELETE and TRUNCATE for every role, the migration role included, and the guard is enabled
-- always, so a session in replica mode cannot switch it off. Rows arrive only through definer functions owned by the
-- migration role (the enquiry in 20261219100300, the withdrawal there too, the notice publisher below).

-- ---- notices ---------------------------------------------------------------------------------------------------------

-- The purposes a notice may list, one place. The ledger's check below uses the same list.
create function app.consent_purposes()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['counselling_contact', 'application_processing', 'scholarship_assessment', 'marketing_whatsapp',
               'marketing_email', 'marketing_sms', 'sharing_with_partner']
$$;

-- What is wrong with a notice body, or null. A notice lists its fields and purposes, says how to withdraw, and offers
-- the counselling contact as a required purpose of its own (D3: never bundled with marketing).
create function app.consent_notice_problem(p_body jsonb)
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
  return null;
end
$$;

create table app.consent_notices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  version integer not null check (version > 0),
  language text not null check (language in ('en', 'hi')),
  body jsonb not null,
  published_at timestamptz not null default now(),
  created_by uuid,
  unique (tenant_id, version, language),
  check (app.consent_notice_problem(body) is null)
);

-- ---- the ledger ------------------------------------------------------------------------------------------------------

create table app.consents (
  id uuid primary key default gen_random_uuid(),
  -- The order of events. now() ties inside one transaction; this does not.
  seq bigint generated always as identity,
  tenant_id uuid not null references app.tenants (id),
  -- No foreign key on purpose: the evidence outlives the profile.
  lead_id uuid not null,
  purpose text not null check (purpose = any (app.consent_purposes())),
  given_at timestamptz,
  withdrawn_at timestamptz,
  notice_id uuid not null references app.consent_notices (id),
  channel text not null check (channel in ('web_enquiry', 'widget', 'parent_start', 'staff', 'import', 'portal')),
  -- Who gave it: an account holder, by relation. Null when staff recorded it from a signed paper or a call.
  given_by uuid,
  given_by_relation text check (given_by_relation in ('self', 'parent', 'legal_guardian')),
  -- Minors only (R1-M7): how the parent was verified and the token's id, never the identity document.
  verification_method text,
  verification_ref text,
  verified_at timestamptz,
  -- A future Consent Manager's id for the same consent (D5).
  consent_artefact_id text,
  created_at timestamptz not null default now(),
  created_by uuid,
  check ((given_at is null) <> (withdrawn_at is null))
);
create index consents_lead_purpose_idx on app.consents (tenant_id, lead_id, purpose, seq desc);

-- What a row may say: a lead and a notice of this college, a purpose the notice lists.
create function app.consents_check()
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
  if not exists (select 1 from jsonb_array_elements(v_body -> 'purposes') p where p ->> 'purpose' = new.purpose) then
    raise exception 'consent purpose is not listed in its notice' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger consents_check before insert on app.consents for each row execute function app.consents_check();

-- The append-only guard, for both tables.
create function app.ledger_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception '% is append-only: % is not allowed', tg_table_name, lower(tg_op) using errcode = '23001';
end
$$;
create trigger ledger_guard_rows before update or delete on app.consents for each row execute function app.ledger_guard();
create trigger ledger_guard_truncate before truncate on app.consents for each statement execute function app.ledger_guard();
create trigger ledger_guard_rows before update or delete on app.consent_notices for each row execute function app.ledger_guard();
create trigger ledger_guard_truncate before truncate on app.consent_notices for each statement execute function app.ledger_guard();
alter table app.consents enable always trigger ledger_guard_rows;
alter table app.consents enable always trigger ledger_guard_truncate;
alter table app.consent_notices enable always trigger ledger_guard_rows;
alter table app.consent_notices enable always trigger ledger_guard_truncate;

-- Publish the next version of the notice, both languages at once, so a version is never half translated. The body of
-- each language must be valid and must list the same purposes. Service role only (the setup tool and the runbook).
create function app.publish_consent_notice_impl(p_en jsonb, p_hi jsonb)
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
  perform set_config('app.job', 'notice', true);
  select coalesce(max(n.version), 0) + 1 into v_version from app.consent_notices n where n.tenant_id = v_tenant;
  insert into app.consent_notices (tenant_id, version, language, body) values (v_tenant, v_version, 'en', p_en) returning id into v_en;
  insert into app.consent_notices (tenant_id, version, language, body) values (v_tenant, v_version, 'hi', p_hi) returning id into v_hi;
  return jsonb_build_object('version', v_version, 'en', v_en, 'hi', v_hi);
end
$$;

create function api.svc_publish_consent_notice(p_en jsonb, p_hi jsonb)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.publish_consent_notice_impl(p_en, p_hi) $$;

-- ---- the enquiry reference -------------------------------------------------------------------------------------------

-- NA-<year>-<number>, for example NA-27-004821. One counter for the whole database: a number is issued once and never
-- again, not after the profile is erased and not after a rolled-back insert, so it can stand for a person in a privacy
-- request without ever pointing at someone else.
create sequence app.enquiry_ref_seq;

create function app.issue_enquiry_ref()
returns text
language sql
volatile
security definer
set search_path = ''
as $$ select 'NA-' || to_char(now(), 'YY') || '-' || lpad(nextval('app.enquiry_ref_seq')::text, 6, '0') $$;

-- Every creation path (the adult enquiry, the parent start, staff Add lead, an import) leaves the column out and gets
-- one; a reference a caller does supply is kept.
create function app.leads_issue_ref()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.enquiry_ref is null or btrim(new.enquiry_ref) = '' then
    new.enquiry_ref := app.issue_enquiry_ref();
  end if;
  return new;
end
$$;
create trigger leads_enquiry_ref before insert on app.leads for each row execute function app.leads_issue_ref();

-- One self profile per account holder (an adult's account holds only their own profile, 4.4).
create unique index account_profile_links_one_self on app.account_profile_links (tenant_id, account_holder_id) where relation = 'self';

-- ---- ownership, policies, audit --------------------------------------------------------------------------------------

alter table app.consents owner to app_owner;
alter table app.consent_notices owner to app_owner;
alter table app.consents enable row level security;
alter table app.consents force row level security;
alter table app.consent_notices enable row level security;
alter table app.consent_notices force row level security;
revoke all on table app.consents, app.consent_notices from public, anon, authenticated, service_role;

-- Whoever may read the profile may read what was consented to on it; nobody writes through a policy.
create policy consents_select on app.consents for select
  using (tenant_id = app.tenant_id() and app.can('lead.read', app.lead_scope(lead_id)));
create policy consent_notices_select on app.consent_notices for select
  using (tenant_id = app.tenant_id());

create trigger audit_write after insert or update or delete on app.consents for each row execute function app.audit_write('id');
create trigger audit_truncate after truncate on app.consents for each statement execute function app.audit_truncate();
create trigger audit_write after insert or update or delete on app.consent_notices for each row execute function app.audit_write('id');
create trigger audit_truncate after truncate on app.consent_notices for each statement execute function app.audit_truncate();
alter table app.consents enable always trigger audit_write;
alter table app.consents enable always trigger audit_truncate;
alter table app.consent_notices enable always trigger audit_write;
alter table app.consent_notices enable always trigger audit_truncate;

revoke all on function
  app.consent_purposes(), app.consent_notice_problem(jsonb), app.consents_check(), app.ledger_guard(),
  app.publish_consent_notice_impl(jsonb, jsonb), app.issue_enquiry_ref(), app.leads_issue_ref()
  from public;
grant execute on function app.consent_purposes(), app.consent_notice_problem(jsonb), app.issue_enquiry_ref() to app_owner;

alter function api.svc_publish_consent_notice(jsonb, jsonb) owner to app_owner;
revoke all on function api.svc_publish_consent_notice(jsonb, jsonb) from public, anon, authenticated;
grant execute on function api.svc_publish_consent_notice(jsonb, jsonb) to service_role;
grant execute on function app.publish_consent_notice_impl(jsonb, jsonb) to app_owner;
