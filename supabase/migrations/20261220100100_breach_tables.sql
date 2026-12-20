-- R1-M13: the Breach Register, the signed processor agreement and the onboarding gate (blueprint 2.1, 2.3, 7.31, C-1, C-5).
--
--   processing_agreements  one row per signed version of the agreement between the college (Data Fiduciary) and New Age (Data Processor). Onboarding
--                          cannot finish without one. The wording of the agreement is the lawyer's (lawyer item 5): the product records that a signed
--                          copy exists, who signed, the breach notice hours it promises and where the copy is filed. It holds no clause.
--   breach_register        an incident. noticed_at starts the clocks: college 2 hours (the contract), CERT-In 6 hours, Board initial intimation
--                          without delay, Board detailed report 72 hours, the people affected without delay.
--   breach_notifications   the notices sent for an incident, one row each (the college, CERT-In, the Board, and a batch to the people affected).
--   breach_affected        the profiles an incident touched, and when each was told.
--   settings               the onboarding checklist: DLT, WhatsApp billing in INR, the CERT-In contact, the sub-processor register, and the date the
--                          college finished. Finishing is refused by a trigger unless every item is done and an agreement row exists.
--
-- Rows arrive and change only through definer functions owned by the migration role (20261220100200), never through a policy: insert, update and delete
-- are none for every role. The audit trigger writes the column names of every change, never a value.

-- ---- what an incident is made of --------------------------------------------------------------------------------------------

-- The classes of data an incident can touch, as short codes the CERT-In and Board reports are written from. Never data.
create function app.breach_data_classes()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['names_and_ids', 'contact', 'academic', 'sensitive', 'government_id', 'messages', 'consents', 'sign_in', 'other'] $$;

-- The five items every affected person is told (DPDP Rules r.7(1), D7): what happened, the likely consequences, what the college did, what the person
-- can do, and who to contact. An English version is required; Hindi is optional and a draft for a native reader. Each item is one short paragraph of at
-- most 200 characters, so that the same five values fit an email, an SMS and a banner.
create function app.breach_notice_items_ok(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p is null or (
    jsonb_typeof(p) = 'object'
    and p ? 'en'
    and not exists (select 1 from jsonb_object_keys(p) k where k not in ('en', 'hi'))
    and not exists (
      select 1 from jsonb_each(p) l
      where jsonb_typeof(l.value) <> 'object'
         or (select count(*) from jsonb_object_keys(l.value)) <> 5
         or exists (
           select 1 from unnest(array['what_happened', 'consequences', 'what_we_did', 'what_to_do', 'contact']) k
           where jsonb_typeof(l.value -> k) is distinct from 'string' or char_length(btrim(l.value ->> k)) not between 1 and 200
         )
    )
  )
$$;

revoke all on function app.breach_data_classes(), app.breach_notice_items_ok(jsonb) from public;
grant execute on function app.breach_data_classes(), app.breach_notice_items_ok(jsonb) to app_owner;

-- ---- the signed agreement ---------------------------------------------------------------------------------------------------

create table app.processing_agreements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  version text not null check (btrim(version) <> '' and char_length(version) <= 40),
  signed_on date not null,
  -- The people who signed, by name and office. Not contact details.
  college_signatory text not null check (btrim(college_signatory) <> '' and char_length(college_signatory) <= 120),
  processor_signatory text not null check (btrim(processor_signatory) <> '' and char_length(processor_signatory) <= 120),
  -- The hours within which New Age tells the college of a breach it has become aware of. The contract promises 2 so that the college can meet
  -- CERT-In's 6 hours; a stricter promise is allowed, a slacker one is not.
  breach_notice_hours integer not null default 2 check (breach_notice_hours between 1 and 2),
  -- Where the signed copy is filed (a document reference or a storage key). Required: an agreement nobody can find is not one.
  file_key text not null check (btrim(file_key) <> '' and char_length(file_key) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (tenant_id, version)
);

-- ---- the incident -----------------------------------------------------------------------------------------------------------

create table app.breach_register (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  -- BR-26-0001: the year of noticing in India, then a running number for that year.
  reference text not null check (reference ~ '^BR-[0-9]{2}-[0-9]{4,}$'),
  -- When the college or New Age first became aware. Every clock runs from here.
  noticed_at timestamptz not null,
  -- A rehearsal: it runs every clock and every alert, and is marked so that nobody mistakes it for the real thing.
  is_drill boolean not null default false,
  nature text not null check (btrim(nature) <> '' and char_length(nature) <= 2000),
  data_classes text[] not null check (cardinality(data_classes) between 1 and 9 and data_classes <@ app.breach_data_classes()),
  affected_count integer not null default 0 check (affected_count >= 0),
  minors_affected integer not null default 0 check (minors_affected >= 0 and minors_affected <= affected_count),
  containment text check (containment is null or char_length(containment) <= 2000),
  status text not null default 'open' check (status in ('open', 'contained', 'closed')),
  -- The five items, per language. Null until the DPO has written them; the bulk notice needs them.
  notice_items jsonb check (app.breach_notice_items_ok(notice_items)),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  unique (tenant_id, reference),
  check ((status = 'closed') = (closed_at is not null))
);
create index breach_register_tenant_idx on app.breach_register (tenant_id, noticed_at desc);

create table app.breach_notifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  breach_id uuid not null references app.breach_register (id),
  -- principals: the people affected (and the parents of minors, whose profiles carry a parent's contact).
  recipient text not null check (recipient in ('college', 'cert_in', 'board_initial', 'board_report', 'principals')),
  sent_at timestamptz not null,
  via text not null check (via in ('email', 'phone', 'filing', 'bulk')),
  -- How many people a batch to the people affected reached. Zero for a single notice to an office.
  count integer not null default 0 check (count >= 0),
  -- A short note by the DPO (a filing number, who was spoken to). Never a personal value.
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create index breach_notifications_breach_idx on app.breach_notifications (breach_id, recipient, sent_at);

create table app.breach_affected (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  breach_id uuid not null references app.breach_register (id),
  -- Deleted with the profile when a retention purge or an erasure removes it for good.
  lead_id uuid not null references app.leads (id) on delete cascade,
  -- When the notice was queued for this person: the portal banner shows from here, and the email and SMS leave in the next job cycle.
  notified_at timestamptz,
  -- Where it was sent: portal always, email and sms when the profile has the contact and the template is registered.
  channels text[] not null default '{}' check (channels <@ array['portal', 'email', 'sms']),
  -- What this person was told, as it stood when they were: the incident's reference and date, the language, and the five items. The portal banner reads
  -- it from here, so a later edit of the incident never changes what a person was shown. Not personal data: it is the same text for everyone.
  told jsonb check (told is null or jsonb_typeof(told) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (breach_id, lead_id),
  check ((notified_at is null) = (cardinality(channels) = 0) and (notified_at is null) = (told is null))
);
create index breach_affected_lead_idx on app.breach_affected (lead_id);

-- ---- ownership, policies, audit ---------------------------------------------------------------------------------------------

do
$$
declare
  t text;
begin
  foreach t in array array['processing_agreements', 'breach_register', 'breach_notifications', 'breach_affected']
  loop
    execute format('alter table app.%I owner to app_owner', t);
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('revoke all on table app.%I from public, anon, authenticated, service_role', t);
    execute format('create trigger audit_write after insert or update or delete on app.%I for each row execute function app.audit_write(%L)', t, 'id');
    execute format('create trigger audit_truncate after truncate on app.%I for each statement execute function app.audit_truncate()', t);
    execute format('alter table app.%I enable always trigger audit_write', t);
    execute format('alter table app.%I enable always trigger audit_truncate', t);
  end loop;
end
$$;

-- The agreement: the administrator records it and the DPO needs the hours it promises. Nobody else reads it.
create policy processing_agreements_select on app.processing_agreements for select
  using (tenant_id = app.tenant_id() and app.mfa_ok() and (app.can_wide('setup.manage') or app.can_wide('breach.register')));
-- The Breach Register is the DPO's, with a second factor.
create policy breach_register_select on app.breach_register for select
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('breach.register'));
create policy breach_notifications_select on app.breach_notifications for select
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('breach.register'));
create policy breach_affected_select on app.breach_affected for select
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('breach.register'));

-- ---- the onboarding checklist -----------------------------------------------------------------------------------------------

-- One college, one row (app.settings). Each item is a fact the college confirms in Setup; the sixth, the signed agreement, is the row above.
alter table app.settings
  -- The DLT principal entity registration the college holds for SMS, as the reference on its DLT portal account.
  add column onboarding_dlt_ref text,
  -- The WhatsApp Business account is billed in INR (the provider's own page says so; the college confirms it).
  add column onboarding_waba_inr_at timestamptz,
  -- The person the college names as its CERT-In point of contact: one of its own staff, so no contact detail is stored here.
  add column onboarding_cert_in_contact uuid references app.staff_users (id),
  -- The college read the sub-processor register (it must hold at least one row).
  add column onboarding_sub_processors_at timestamptz,
  add column onboarding_finished_at timestamptz,
  add column onboarding_finished_by uuid;
alter table app.settings add constraint settings_onboarding_dlt_ref check (onboarding_dlt_ref is null or (btrim(onboarding_dlt_ref) <> '' and char_length(onboarding_dlt_ref) <= 200));

-- Onboarding cannot finish until a signed processing agreement is recorded and the four confirmations are in. The function api.finish_onboarding says
-- which is missing; this trigger is the rule itself, so no other way of writing the column can skip it.
create function app.onboarding_gate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.onboarding_finished_at is not null and (tg_op = 'INSERT' or new.onboarding_finished_at is distinct from old.onboarding_finished_at) then
    if not exists (select 1 from app.processing_agreements a where a.tenant_id = new.tenant_id) then
      raise exception 'onboarding cannot finish before a signed processing agreement is recorded' using errcode = '23514';
    end if;
    if new.onboarding_dlt_ref is null or new.onboarding_waba_inr_at is null or new.onboarding_cert_in_contact is null or new.onboarding_sub_processors_at is null then
      raise exception 'onboarding cannot finish before every checklist item is confirmed' using errcode = '23514';
    end if;
  end if;
  return new;
end
$$;

revoke all on function app.onboarding_gate() from public;
grant execute on function app.onboarding_gate() to app_owner;
create trigger onboarding_gate before insert or update on app.settings for each row execute function app.onboarding_gate();
