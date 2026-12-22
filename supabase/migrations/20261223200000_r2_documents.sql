-- R2-M4: documents and DigiLocker fetch. The columns of a stored file, the Setup values, and the queue through which every
-- file is deleted from the store. A file is usable only when it is clean, and the key says so: the worker writes the checked
-- bytes under documents/ and everything else stays under quarantine/.

alter table app.documents
  add column upload_id text,
  add column size_bytes bigint check (size_bytes between 1 and 10485760),
  add column content_type text check (content_type in ('application/pdf', 'image/jpeg')),
  add column uploaded_at timestamptz,
  add column scanned_at timestamptz,
  add column scan_note text check (scan_note in ('aadhaar', 'locked', 'wrong_type', 'unreadable', 'changed', 'missing', 'unscannable')),
  add column issuer text,
  add column issuer_ref text;
alter table app.documents drop constraint documents_scan_status_check;
alter table app.documents add constraint documents_scan_status_check check (scan_status in ('pending', 'clean', 'infected', 'refused', 'error'));
alter table app.documents add constraint documents_clean_key check ((scan_status = 'clean') = (s3_key like 'documents/%'));
alter table app.documents add constraint documents_issuer check (source = 'digilocker' or (issuer is null and issuer_ref is null));

-- Per application and type: the file that is good, and at most one newer attempt.
create unique index documents_one_clean on app.documents (application_id, doc_type) where deleted_at is null and scan_status = 'clean';
create unique index documents_one_unclean on app.documents (application_id, doc_type) where deleted_at is null and scan_status <> 'clean';

-- The approval reference for pulling documents (separate from the parent path's), and what each programme asks for.
alter table app.settings add column digilocker_documents_ref text
  check (digilocker_documents_ref is null or (btrim(digilocker_documents_ref) <> '' and length(digilocker_documents_ref) <= 200));
alter table app.programmes add column required_documents jsonb not null default '[]'::jsonb check (jsonb_typeof(required_documents) = 'array');

-- Keys waiting to be removed from the store. A row names a random key and nothing about a person.
create table app.file_deletions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  s3_key text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
alter table app.file_deletions owner to app_owner;
alter table app.file_deletions enable row level security;
alter table app.file_deletions force row level security;
-- No token reads or writes the queue: the trigger below fills it and the service functions empty it.
create policy file_deletions_nobody on app.file_deletions for select using (false);
revoke all on table app.file_deletions from public, anon, authenticated, service_role;
create trigger audit_write after insert or update or delete on app.file_deletions for each row execute function app.audit_write('id');
create trigger audit_truncate after truncate on app.file_deletions for each statement execute function app.audit_truncate();
alter table app.file_deletions enable always trigger audit_write;
alter table app.file_deletions enable always trigger audit_truncate;

-- Every way a file stops being wanted goes through here, so a purge, an erasure, a replacement and a refusal all remove it.
-- Both folders are queued when the row goes or the file is turned away: the worker may have copied it to documents/ in a pass
-- whose verdict was never saved.
create function app.documents_queue_files()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_keys text[] := '{}';
  v_name text := regexp_replace(old.s3_key, '^(quarantine|documents)/', '');
begin
  if tg_op = 'DELETE' then
    v_keys := array['quarantine/' || v_name, 'documents/' || v_name];
  else
    if old.deleted_at is null and new.deleted_at is not null then
      v_keys := array['quarantine/' || v_name, 'documents/' || v_name];
    end if;
    if new.s3_key <> old.s3_key then
      v_keys := v_keys || old.s3_key;
    end if;
    if new.scan_status in ('infected', 'refused', 'error') and new.scan_status <> old.scan_status then
      v_keys := v_keys || array['quarantine/' || v_name, 'documents/' || v_name];
    end if;
  end if;
  insert into app.file_deletions (tenant_id, s3_key, created_by)
  select old.tenant_id, k, app.uid() from unnest(v_keys) k where k ~ '^(quarantine|documents)/.'
  on conflict (s3_key) do nothing;
  return null;
end
$$;
revoke all on function app.documents_queue_files() from public;
create trigger documents_queue_files after update or delete on app.documents for each row execute function app.documents_queue_files();
alter table app.documents enable always trigger documents_queue_files;

-- Where a file came from is fixed when its row is made, so no later write can call an upload a DigiLocker file.
create function app.documents_source_fixed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'the source of a document never changes' using errcode = '23514';
end
$$;
revoke all on function app.documents_source_fixed() from public;
create trigger documents_source_fixed before update of source on app.documents
  for each row when (new.source is distinct from old.source) execute function app.documents_source_fixed();
alter table app.documents enable always trigger documents_source_fixed;
