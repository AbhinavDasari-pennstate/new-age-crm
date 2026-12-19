-- R1-M2: the sub-processor register (blueprint 1.4, 2.3, D20). Every provider that handles data on its own platform, or
-- whose location is not yet confirmed, with what it receives and where it processes. The college's processor agreement
-- and its privacy notice are written from this table, so it is the one place a change is made.
--
-- A college starts with the nine providers of blueprint 1.4 (app.seed_sub_processors). The agreement date stays empty
-- until the college records one: nothing here claims an agreement exists.

create table app.sub_processors (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  -- The order of blueprint 1.4, and of the privacy notice.
  sort_order integer not null,
  vendor text not null check (btrim(vendor) <> ''),
  purpose text not null check (btrim(purpose) <> ''),
  -- Classes of data it receives, as short codes (phone_number, message_text, ip_address). Never data.
  data_classes text[] not null check (cardinality(data_classes) > 0),
  processing_location text not null check (btrim(processing_location) <> ''),
  country text not null check (btrim(country) <> ''),
  -- india: processes in India. exception: a provider on its own platform, or not yet confirmed.
  residency text not null check (residency in ('india', 'exception')),
  -- Why an exception is accepted and what is still open. An exception without one is refused.
  status_note text,
  -- When the college signed the data processing agreement with this provider (D20). Empty until it did.
  dpa_signed_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (tenant_id, vendor),
  check (residency <> 'exception' or nullif(btrim(status_note), '') is not null)
);
create index sub_processors_tenant_idx on app.sub_processors (tenant_id, sort_order);

-- ---- ownership, policies, audit --------------------------------------------------------------------------------------

alter table app.sub_processors owner to app_owner;
alter table app.sub_processors enable row level security;
alter table app.sub_processors force row level security;
revoke all on table app.sub_processors from public, anon, authenticated, service_role;

-- P0, like the institution structure: every caller of the college reads it, setup.manage changes it, with a second factor.
create policy sub_processors_select on app.sub_processors for select
  using (tenant_id = app.tenant_id());
create policy sub_processors_insert on app.sub_processors for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy sub_processors_update on app.sub_processors for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy sub_processors_delete on app.sub_processors for delete
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));

create trigger audit_write after insert or update or delete on app.sub_processors for each row execute function app.audit_write('id');
create trigger audit_truncate after truncate on app.sub_processors for each statement execute function app.audit_truncate();
alter table app.sub_processors enable always trigger audit_write;
alter table app.sub_processors enable always trigger audit_truncate;

-- ---- the nine providers of blueprint 1.4 -------------------------------------------------------------------------------

-- Adds the providers a college does not have yet and touches nothing it has: an edited row, a recorded agreement date
-- and a row the college added all stay. Returns how many rows it added.
create function app.seed_sub_processors(p_tenant uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  insert into app.sub_processors (tenant_id, sort_order, vendor, purpose, data_classes, processing_location, country, residency, status_note)
  select p_tenant, v.sort_order, v.vendor, v.purpose, v.data_classes, v.processing_location, v.country, v.residency, v.status_note
  from (values
    (1, 'WhatsApp Business Platform (Meta) and the chosen BSP',
        'Main channel for applicants and parents: template sends and messages in both directions',
        array['phone_number', 'message_text', 'media'],
        'Meta''s platform, not limited to India', 'Not limited to India', 'exception',
        'Exception, named: WhatsApp is the main channel for applicants and parents and there is no India-only option'),
    (2, 'SMS gateway (DLT-registered Indian provider) and telecom operators',
        'One-time codes and DLT-registered template messages',
        array['phone_number', 'message_text'],
        'Indian gateway and operators; the gateway''s own hosting to confirm per provider', 'India, to be confirmed per gateway', 'exception',
        'Exception until the chosen gateway confirms India hosting'),
    (3, 'Email delivery',
        'One-time code fallback and receipts',
        array['email_address', 'email_body'],
        'Sent from Amazon SES ap-south-1; delivered to the recipients'' own mail providers (Gmail, Outlook and others), which are outside our control', 'India for sending; recipients'' providers vary', 'exception',
        'Exception for delivery only: email is required for the code fallback and receipts'),
    (4, 'Supabase platform logs (Auth, API gateway, Postgres)',
        'Needed to run Supabase Auth; the log drain keeps our own copy in India',
        array['phone_number', 'ip_address', 'query_metadata'],
        'Supabase''s log store, before the log drain copies the lines to India', 'Not confirmed', 'exception',
        'Exception until verified: Supabase has not confirmed where its log store is'),
    (5, 'Cloudflare Turnstile',
        'Stops one-time code and form abuse; no form contents are sent',
        array['ip_address', 'browser_signals'],
        'Cloudflare''s network', 'Global network', 'exception',
        'Exception, named: it stops code and form abuse and receives no form contents'),
    (6, 'Razorpay',
        'Hosted checkout for fees, which keeps card data off our systems',
        array['payer_name', 'contact_details', 'payment_details'],
        'India (RBI-regulated payment aggregator)', 'India', 'india',
        'The aggregator''s RBI authorisation is still to be verified'),
    (7, 'DigiLocker',
        'Named route for parental verification (identity or age token) and document pulls',
        array['identity_token', 'documents'],
        'India (Government of India service)', 'India', 'india',
        null),
    (8, 'AWS (ECS, S3, key management, SES, CloudWatch, Bedrock India profile)',
        'Our hosting: web and worker, files, keys, mail, logs and AI prompts',
        array['application_data', 'ai_prompts'],
        'ap-south-1, and ap-south-2 for Bedrock routing', 'India', 'india',
        null),
    (9, 'Supabase (database and auth)',
        'Our database and sign-in',
        array['application_data'],
        'ap-south-1', 'India', 'india',
        null)
  ) as v(sort_order, vendor, purpose, data_classes, processing_location, country, residency, status_note)
  on conflict (tenant_id, vendor) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

-- Service role only, for the college this project belongs to: the setup run and the runbook call it.
create function api.svc_seed_sub_processors()
returns integer
language sql
security definer
set search_path = ''
as $$ select app.seed_sub_processors(app.tenant_id()) $$;

revoke all on function app.seed_sub_processors(uuid) from public;
grant execute on function app.seed_sub_processors(uuid) to app_owner;
alter function api.svc_seed_sub_processors() owner to app_owner;
revoke all on function api.svc_seed_sub_processors() from public, anon, authenticated;
grant execute on function api.svc_seed_sub_processors() to service_role;

-- A project that already has its college row gets the register now. A new project has no settings row yet: its setup
-- run calls api.svc_seed_sub_processors after the college is created.
select app.seed_sub_processors(tenant_id) from app.settings;
