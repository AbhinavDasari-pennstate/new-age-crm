-- R2-M5: manual document scrutiny (blueprint 7.13). An officer (documents.verify, staff, second factor, the sensitive grant)
-- works the applications of their programmes that are fee paid or under scrutiny: verify or reject each file, ask the
-- applicant for what is missing, and finish. app.* functions belong to the migration role and state their whole scope; api.*
-- wrappers belong to app_owner.

-- ---- the file's decision ------------------------------------------------------------------------------------------------

-- verified_by holds who decided, either way; rejection_reason holds the officer's own words.
alter table app.documents
  add column rejection_code text check (rejection_code in ('cut_off', 'unclear', 'wrong_document', 'wrong_person', 'pages_missing', 'out_of_date', 'other')),
  add column decided_at timestamptz;

-- ---- what the applicant is asked for ------------------------------------------------------------------------------------

create table app.deficiencies (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  application_id uuid not null references app.applications (id) on delete cascade,
  doc_type text not null check (doc_type in (
    'class_10', 'class_12', 'cuet_scorecard', 'category_certificate', 'income_certificate', 'pwd_certificate', 'transfer_certificate',
    'migration', 'photo', 'signature', 'passport', 'oci_card')),
  reason_code text not null check (reason_code in ('cut_off', 'unclear', 'wrong_document', 'wrong_person', 'pages_missing', 'out_of_date', 'other', 'missing')),
  note text check (length(note) between 1 and 200),
  raised_by uuid,
  raised_at timestamptz not null default now(),
  send_id uuid references app.message_sends (id) on delete set null,
  send_code text,
  resolved_at timestamptz,
  resolution text check (resolution in ('sent', 'dropped')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  check ((resolved_at is null) = (resolution is null))
);
alter table app.deficiencies owner to app_owner;
create unique index deficiencies_one_open on app.deficiencies (application_id, doc_type) where resolved_at is null;
create index deficiencies_application_idx on app.deficiencies (application_id);
create index deficiencies_send_idx on app.deficiencies (send_id) where send_id is not null;
alter table app.deficiencies enable row level security;
alter table app.deficiencies force row level security;
-- The same people as the files (documents_select, word for word). No write rule: the functions below write.
create policy deficiencies_select on app.deficiencies for select using (
  tenant_id = (select app.tenant_id()) and (select app.mfa_ok())
  and app.can('documents.view', app.application_scope(application_id))
  and (doc_type not in ('category_certificate', 'income_certificate', 'pwd_certificate', 'passport', 'transfer_certificate', 'oci_card')
    or app.can('pii.sensitive.view', app.application_scope(application_id))));
revoke all on table app.deficiencies from public, anon, authenticated, service_role;
create trigger audit_write after insert or update or delete on app.deficiencies for each row execute function app.audit_write('id');
create trigger audit_truncate after truncate on app.deficiencies for each statement execute function app.audit_truncate();
alter table app.deficiencies enable always trigger audit_write;
alter table app.deficiencies enable always trigger audit_truncate;

-- A file that becomes clean, or is verified, answers what was asked for that type.
create function app.documents_answer_deficiency()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.deleted_at is null and (
    (new.scan_status = 'clean' and (tg_op = 'INSERT' or old.scan_status <> 'clean'))
    or (new.verification_status = 'verified' and (tg_op = 'INSERT' or old.verification_status <> 'verified'))
  ) then
    update app.deficiencies set resolved_at = now(), resolution = 'sent', updated_at = now()
    where application_id = new.application_id and doc_type = new.doc_type and resolved_at is null;
  end if;
  return null;
end
$$;
revoke all on function app.documents_answer_deficiency() from public;
create trigger documents_answer_deficiency after insert or update of scan_status, verification_status on app.documents
  for each row execute function app.documents_answer_deficiency();
alter table app.documents enable always trigger documents_answer_deficiency;

-- The college writes and registers its own message. It names no document, so it has no variable.
alter table app.templates drop constraint templates_system_use_check;
alter table app.templates add constraint templates_system_use_check
  check (system_use is null or system_use in ('unknown_sender_reply', 'otp_fallback', 'breach_notice', 'draft_reminder', 'document_deficiency'));
alter table app.templates drop constraint templates_system_use;
-- The link slot is filled only for the reminder the job queues (20261224100000), so no other text may carry it.
alter table app.templates add constraint templates_system_use check (
  (position('{{resume}}' in body) > 0) = (system_use is not distinct from 'draft_reminder')
  and case system_use
    when 'unknown_sender_reply' then category = 'utility' and channel in ('whatsapp', 'sms') and variable_count = 0
    when 'otp_fallback' then category = 'authentication' and channel = 'whatsapp' and variable_count = 1
    when 'breach_notice' then category = 'utility' and channel in ('sms', 'email') and variable_count = 5
    when 'draft_reminder' then category = 'utility' and consent_purpose = 'application_processing' and variable_count = 0
    when 'document_deficiency' then category = 'utility' and consent_purpose = 'application_processing' and variable_count = 0
    else true
  end
);

-- ---- what an application waits for --------------------------------------------------------------------------------------

-- The mandatory types of these applications, over all programmes chosen: asked of everyone; asked of NRI and foreign
-- applicants (an Indian citizen abroad holds no OCI card, so that one is the officer's call); asked "if it applies" only where
-- the person's own answer says it does.
create function app.mandatory_for(p_ids uuid[])
returns table (application_id uuid, doc_type text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct a.id, r.item ->> 'type'
  from app.applications a
  join app.programmes p on p.id = any (a.programme_ids) and p.tenant_id = a.tenant_id
  cross join lateral jsonb_array_elements(p.required_documents) r(item)
  left join app.applicant_sensitive s on s.lead_id = a.lead_id and s.tenant_id = a.tenant_id
  where a.id = any (p_ids) and a.tenant_id = app.tenant_id() and (
    r.item ->> 'for' = 'all'
    or (r.item ->> 'for' = 'nri_foreign' and a.quota in ('nri', 'foreign') and r.item ->> 'type' <> 'oci_card')
    or (r.item ->> 'for' = 'if_applies' and (
      (r.item ->> 'type' = 'category_certificate' and s.category in ('ews', 'obc_ncl', 'sc', 'st'))
      or (r.item ->> 'type' = 'pwd_certificate' and s.pwd_type_enc is not null))))
$$;

create function app.mandatory_documents(p_application_id uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(m.doc_type order by m.doc_type), '{}') from app.mandatory_for(array[p_application_id]) m
$$;

-- Each application's state, worked out for all of them at once. check: a clean file has no decision. ask: a mandatory type
-- has no good file, none is coming and nothing is asked. finish: every mandatory type verified, nothing undecided or being
-- scanned, nothing asked. wait: the rest.
create function app.scrutiny_states(p_ids uuid[])
returns table (application_id uuid, state text, to_check integer, to_ask integer)
language sql
stable
security definer
set search_path = ''
as $$
  with f as materialized (
    select d.application_id, d.doc_type,
      bool_or(d.scan_status = 'clean' and d.verification_status = 'pending') as undecided,
      bool_or(d.scan_status = 'clean' and d.verification_status = 'verified') as verified,
      bool_or(d.scan_status = 'pending' and d.uploaded_at is not null) as scanning
    from app.documents d
    where d.application_id = any (p_ids) and d.tenant_id = app.tenant_id() and d.deleted_at is null
    group by d.application_id, d.doc_type
  ),
  asked as materialized (
    select d.application_id, d.doc_type from app.deficiencies d
    where d.application_id = any (p_ids) and d.tenant_id = app.tenant_id() and d.resolved_at is null
  ),
  need as (
    select m.application_id,
      count(*) filter (where f.verified is not true) as unverified,
      count(*) filter (where f.verified is not true and f.undecided is not true and f.scanning is not true and q.doc_type is null) as to_ask
    from app.mandatory_for(p_ids) m
    left join f on f.application_id = m.application_id and f.doc_type = m.doc_type
    left join asked q on q.application_id = m.application_id and q.doc_type = m.doc_type
    group by m.application_id
  ),
  files as (
    select f.application_id, count(*) filter (where f.undecided) as to_check, bool_or(f.scanning and not f.verified) as scanning
    from f group by f.application_id
  )
  select i.id,
    case
      when coalesce(files.to_check, 0) > 0 then 'check'
      when coalesce(need.to_ask, 0) > 0 then 'ask'
      when coalesce(need.unverified, 0) = 0 and files.scanning is not true and not exists (select 1 from asked q where q.application_id = i.id) then 'finish'
      else 'wait'
    end,
    coalesce(files.to_check, 0)::integer, coalesce(need.to_ask, 0)::integer
  from unnest(p_ids) i(id)
  left join need on need.application_id = i.id
  left join files on files.application_id = i.id
$$;

-- Since when each waits: since it was last reopened, else the first moment it could be scrutinised (when it was paid, else
-- when it went to scrutiny). Rows written in one transaction share a time, so no order between them is assumed.
create function app.scrutiny_since(p_ids uuid[])
returns table (application_id uuid, since timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select h.application_id, coalesce(max(h.created_at) filter (where h.from_status = 'docs_verified' and h.to_status = 'under_scrutiny'),
    min(h.created_at) filter (where h.to_status = 'fee_paid'), min(h.created_at) filter (where h.to_status = 'under_scrutiny'))
  from app.application_status_history h
  where h.application_id = any (p_ids) and h.tenant_id = app.tenant_id() and h.to_status in ('fee_paid', 'under_scrutiny')
  group by h.application_id
$$;

-- ---- who ---------------------------------------------------------------------------------------------------------------

-- The queue: the applications both grants reach, waiting for scrutiny. Neither grant reaches a restricted, frozen or removed
-- profile (app.applications_scope_impl); a merged one is left out here.
create function app.scrutiny_queue_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(a.id), '{}')
  from app.applications a
  join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
  where a.id in (select app.applications_scope_impl('documents.verify'))
    and a.id in (select app.applications_scope_impl('pii.sensitive.view'))
    and a.status in ('fee_paid', 'under_scrutiny') and l.duplicate_of is null
$$;

-- The programmes of the caller's memberships that may verify, whatever their scope. For the figures about finished work.
create function app.scrutiny_programmes()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct x.id), '{}'::uuid[])
  from app.staff_users su
  join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
  join app.role_permissions rp on rp.role_id = m.role_id
  join app.permissions p on p.id = rp.permission_id
  cross join lateral unnest(m.programme_ids) as x(id)
  where su.id = app.uid() and su.status = 'active' and su.deleted_at is null and su.tenant_id = app.tenant_id()
    and p.code = 'documents.verify' and not rp.limited
    and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
$$;

-- Why a list or the figures are refused, or null.
create function app.scrutiny_refusal()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not app.is_staff() or not app.staff_holds(app.uid(), 'documents.verify') then 'no_access'
    when not app.mfa_ok() then 'mfa_required'
  end
$$;

-- One application: 'ok' when the caller may scrutinise it now; 'closed' when it is one of their programmes' applications that
-- has moved past their queue; else 'no_access'.
create function app.scrutiny_gate(p_application_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
      when app.can('documents.verify', app.application_scope(a.id)) and app.can('pii.sensitive.view', app.application_scope(a.id)) then 'ok'
      when a.status not in ('draft', 'submitted', 'fee_paid', 'under_scrutiny') and a.programme_ids && app.scrutiny_programmes()
        and app.application_scope(a.id) is not null then 'closed'
      else 'no_access'
    end
    from app.applications a
    join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
    where a.id = p_application_id and a.tenant_id = app.tenant_id() and a.deleted_at is null
      and l.deleted_at is null and l.duplicate_of is null and app.is_staff() and app.mfa_ok()
  ), 'no_access')
$$;

-- Every action starts here: the scope, then the lock the upload functions take (application first), then the scope and the
-- status again, as nobody can change them now. Returns null, or the refusal after its audit row.
create function app.scrutiny_lock(p_application_id uuid, p_statuses text[])
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.scrutiny_gate(p_application_id);
begin
  if v_code = 'ok' then
    perform 1 from app.applications a where a.id = p_application_id for update;
    v_code := app.scrutiny_gate(p_application_id);
    if v_code = 'ok' and not exists (select 1 from app.applications a where a.id = p_application_id and a.status = any (p_statuses)) then
      v_code := 'closed';
    end if;
  end if;
  if v_code = 'ok' then
    return null;
  end if;
  perform app.audit_denied('scrutiny', v_code, 'applications', p_application_id::text);
  return v_code;
end
$$;

create function app.scrutiny_move(p_application_id uuid, p_to text, p_reason text)
returns void
language sql
security definer
set search_path = ''
as $$
  with was as (select a.id, a.tenant_id, a.status from app.applications a where a.id = p_application_id and a.status <> p_to),
  moved as (update app.applications a set status = p_to, updated_at = now() from was where a.id = was.id returning a.id)
  insert into app.application_status_history (tenant_id, application_id, from_status, to_status, actor_id, reason, created_by)
  select was.tenant_id, was.id, was.status, p_to, app.uid(), p_reason, app.uid() from was join moved on moved.id = was.id
$$;

-- ---- the queue and the figures ----------------------------------------------------------------------------------------

create function app.scrutiny_queue_impl(p_filters jsonb, p_limit int, p_offset int)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with ids as materialized (select app.scrutiny_queue_ids() as v),
  found as materialized (
    select s.application_id, s.state, s.to_check, s.to_ask, coalesce(w.since, a.submitted_at, a.created_at) as since
    from app.scrutiny_states((select v from ids)) s
    join app.applications a on a.id = s.application_id
    left join app.scrutiny_since((select v from ids)) w on w.application_id = s.application_id
    where (s.state = 'wait') = (coalesce(p_filters ->> 'show', '') = 'waiting')
      and (coalesce(btrim(p_filters ->> 'programme_id'), '') = '' or btrim(p_filters ->> 'programme_id') = any (a.programme_ids::text[]))
  ),
  page as (
    select * from found order by since, application_id
    limit least(greatest(coalesce(p_limit, 50), 0), 200) offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from found),
    'rows', coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'application_number', a.application_number, 'first_name', l.first_name, 'last_name', l.last_name,
      'programmes', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name))) order by c.n)
                     from unnest(a.programme_ids) with ordinality c(id, n) join app.programmes p on p.id = c.id and p.tenant_id = a.tenant_id),
      'academic_year', i.academic_year, 'quota', a.quota, 'status', a.status, 'since', q.since, 'state', q.state,
      'to_check', q.to_check, 'to_ask', q.to_ask, 'minor', not app.is_adult(l.dob_declared, l.dob_verified)
    ) order by q.since, a.id), '[]'::jsonb))
  from page q
  join app.applications a on a.id = q.application_id
  join app.leads l on l.id = a.lead_id
  join app.intakes i on i.id = a.intake_id
$$;

-- Counts, and the caller's programmes for the queue's filter. Today is the day in India. The last three counts go by the
-- caller's programmes whatever the status, because a finished application has left the queue. The median: minutes from the
-- first moment it could be scrutinised to the first "documents verified", for those finished in the last 7 days.
create function app.scrutiny_summary_impl()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with ids as materialized (select app.scrutiny_queue_ids() as v),
  q as materialized (
    select s.application_id, s.state, coalesce(w.since, a.submitted_at, a.created_at) as since
    from app.scrutiny_states((select v from ids)) s
    join app.applications a on a.id = s.application_id
    left join app.scrutiny_since((select v from ids)) w on w.application_id = s.application_id
  ),
  oldest as (select q.application_id, q.since from q where q.state <> 'wait' order by q.since, q.application_id limit 1),
  mine as materialized (
    select a.id from app.applications a
    join app.leads l on l.id = a.lead_id and l.tenant_id = a.tenant_id
    where a.tenant_id = app.tenant_id() and a.deleted_at is null and a.programme_ids && app.scrutiny_programmes()
      and l.deleted_at is null and l.duplicate_of is null and l.restricted_at is null and l.frozen_at is null
  ),
  done as (
    select h.application_id, min(h.created_at) as at from app.application_status_history h
    where h.tenant_id = app.tenant_id() and h.to_status = 'docs_verified' and h.application_id in (select id from mine)
    group by h.application_id
    having min(h.created_at) >= now() - interval '7 days'
  ),
  took as (
    -- From the first moment, whatever was reopened since (app.scrutiny_since answers for the queue).
    select extract(epoch from d.at - coalesce(min(h.created_at) filter (where h.to_status = 'fee_paid'), min(h.created_at) filter (where h.to_status = 'under_scrutiny'))) / 60 as minutes
    from done d join app.application_status_history h on h.application_id = d.application_id and h.tenant_id = app.tenant_id()
    group by d.application_id, d.at
  ),
  today as (select date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' as at)
  select jsonb_build_object(
    'in_queue', (select count(*) from q where state <> 'wait'),
    'waiting', (select count(*) from q where state = 'wait'),
    'oldest_hours', (select floor(extract(epoch from now() - since) / 3600) from oldest),
    'oldest_id', (select application_id from oldest),
    'verified_today', (select count(*) from app.documents d, today t where d.application_id in (select id from mine) and d.deleted_at is null
                        and d.verification_status = 'verified' and d.decided_at >= t.at),
    'deficiencies_today', (select count(*) from app.deficiencies d, today t where d.application_id in (select id from mine) and d.raised_at >= t.at),
    'median_minutes', (select round(percentile_cont(0.5) within group (order by minutes)::numeric) from took),
    'programmes', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name))) order by p.name, p.id), '[]')
                   from app.programmes p where p.tenant_id = app.tenant_id() and p.id = any (app.scrutiny_programmes())))
$$;

-- ---- one application ----------------------------------------------------------------------------------------------------

-- What the applicant wrote that belongs to this one type, and the form fields read for it. Sealed values leave as the
-- ciphertext the web tier opens. The passport number goes to a scrutiny officer only.
create function app.scrutiny_typed(p_application_id uuid, p_type text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_pairs text[];
  v_values jsonb;
  v_typed jsonb := '{}';
  v_fields text[] := '{}';
  v_scr boolean;
  i integer;
begin
  -- Output key, form field key, and so on.
  v_pairs := case p_type
    when 'class_10' then array['board', 'class10_board', 'school', 'class10_school', 'year', 'class10_year', 'percentage', 'class10_percentage', 'subjects', 'class10_subjects']
    when 'class_12' then array['board', 'class12_board', 'school', 'class12_school', 'year', 'class12_year', 'percentage', 'class12_percentage', 'subjects', 'class12_subjects']
    when 'cuet_scorecard' then array['test_name', 'test_name', 'test_year', 'test_year', 'test_roll_number', 'test_roll_number', 'test_score', 'test_score']
    when 'category_certificate' then array['category', 'category', 'category_certificate_no', 'category_certificate_no']
    when 'income_certificate' then array['family_income', 'family_income']
    when 'pwd_certificate' then array['pwd_type', 'pwd_type', 'pwd_percentage', 'pwd_percentage']
    when 'transfer_certificate' then array['class12_school', 'class12_school', 'class12_year', 'class12_year']
    when 'migration' then array['class12_board', 'class12_board']
    when 'passport' then array['nationality', 'nationality', 'passport_no', 'passport_no']
    when 'oci_card' then array['nationality', 'nationality', 'passport_no', 'passport_no']
    else '{}'::text[]
  end;
  select exists (
    select 1 from app.memberships m join app.roles r on r.id = m.role_id join app.applications a on a.id = p_application_id
    where m.staff_user_id = app.uid() and m.tenant_id = app.tenant_id() and r.code = 'SCR' and m.programme_ids && a.programme_ids
      and a.status = any (m.queue_stages) and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
  ) into v_scr;
  v_values := app.application_values(p_application_id);
  for i in 1 .. coalesce(array_length(v_pairs, 1), 0) / 2 loop
    if v_pairs[i * 2] = 'passport_no' and not v_scr then
      v_typed := v_typed || jsonb_build_object(v_pairs[i * 2 - 1], 'hidden');
    else
      v_typed := v_typed || jsonb_build_object(v_pairs[i * 2 - 1], coalesce(v_values -> v_pairs[i * 2], case when v_pairs[i * 2 - 1] = 'subjects' then '[]'::jsonb else 'null'::jsonb end));
      v_fields := v_fields || v_pairs[i * 2];
    end if;
  end loop;
  return jsonb_build_object('typed', v_typed, 'fields', to_jsonb(v_fields));
end
$$;

-- The page of one application, for a caller app.scrutiny_gate has let through. A file is shown only once it is clean; a newer
-- one still being scanned is only said to be coming.
create function app.scrutiny_page_impl(p_application_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with a as (select * from app.applications x where x.id = p_application_id),
  listed as (
    select distinct on (r.item ->> 'type') r.item ->> 'type' as type, r.item ->> 'for' as whom
    from a join app.programmes p on p.id = any (a.programme_ids)
    cross join lateral jsonb_array_elements(p.required_documents) r(item)
    order by r.item ->> 'type', array_position(array['all', 'nri_foreign', 'if_applies'], r.item ->> 'for')
  ),
  files as (select d.* from app.documents d where d.application_id = p_application_id and d.deleted_at is null),
  asked as (select d.* from app.deficiencies d where d.application_id = p_application_id and d.resolved_at is null),
  types as (
    select t.type, t.n from unnest(app.document_types()) with ordinality t(type, n)
    where t.type in (select type from listed union select doc_type from files union select doc_type from asked)
  )
  select jsonb_build_object(
    'header', (select jsonb_build_object(
      'id', a.id, 'application_number', a.application_number, 'first_name', l.first_name, 'last_name', l.last_name,
      'date_of_birth', coalesce(l.dob_verified, l.dob_declared),
      'programmes', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name))) order by c.n)
                     from unnest(a.programme_ids) with ordinality c(id, n) join app.programmes p on p.id = c.id and p.tenant_id = a.tenant_id),
      'academic_year', i.academic_year, 'quota', a.quota, 'status', a.status, 'minor', not app.is_adult(l.dob_declared, l.dob_verified))
      from a join app.leads l on l.id = a.lead_id join app.intakes i on i.id = a.intake_id),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'type', t.type,
        'for', li.whom,
        'mandatory', t.type = any (app.mandatory_documents(p_application_id)),
        'document', case when f.id is not null then jsonb_build_object(
          'id', f.id, 'content_type', f.content_type, 'source', f.source, 'issuer', f.issuer, 'uploaded_at', f.uploaded_at,
          'verification_status', f.verification_status, 'rejection_code', f.rejection_code, 'rejection_reason', f.rejection_reason,
          'decided_at', f.decided_at, 'decided_by_name', app.staff_display_name(f.verified_by)) end,
        'newer', case when exists (select 1 from files n where n.doc_type = t.type and n.scan_status = 'pending' and n.uploaded_at is not null) then 'checking' end,
        'deficiency', case when q.id is not null then jsonb_build_object(
          'reason_code', q.reason_code, 'note', q.note, 'raised_at', q.raised_at,
          'message', case when s.id is null then 'none' when s.status in ('queued', 'sending') then 'queued' when s.status = 'sent' then 'sent' else 'failed' end,
          'code', case when s.id is null then q.send_code else s.cancel_code end) end
      ) order by t.n)
      from types t
      left join listed li on li.type = t.type
      left join files f on f.doc_type = t.type and f.scan_status = 'clean'
      left join asked q on q.doc_type = t.type
      left join app.message_sends s on s.id = q.send_id), '[]'::jsonb),
    'can_finish', (select s.state = 'finish' from app.scrutiny_states(array[p_application_id]) s)
      and (select status in ('fee_paid', 'under_scrutiny') from a))
$$;

-- ---- the actions ---------------------------------------------------------------------------------------------------------

create function app.decide_document_impl(p_document_id uuid, p_decision text, p_reason_code text, p_note text, p_expected text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_application uuid;
  v_row app.documents;
  v_status text;
  v_code text;
  v_note text := nullif(btrim(coalesce(p_note, ''), E' \t\r\n'), '');
begin
  select d.application_id into v_application from app.documents d where d.id = p_document_id and d.tenant_id = app.tenant_id();
  v_code := app.scrutiny_lock(v_application, array['fee_paid', 'under_scrutiny', 'docs_verified']);
  if v_code is not null then
    return v_code;
  end if;
  if p_decision is null or p_decision not in ('verified', 'rejected')
     or p_expected is null or p_expected not in ('pending', 'verified', 'rejected') then
    v_code := 'bad_input';
  elsif p_decision = 'rejected' then
    if p_reason_code is null or p_reason_code not in ('cut_off', 'unclear', 'wrong_document', 'wrong_person', 'pages_missing', 'out_of_date', 'other')
       or (p_reason_code = 'other' and v_note is null) or length(v_note) > 200 or v_note ~ '[[:cntrl:]]' then
      v_code := 'bad_input';
    elsif app.contains_aadhaar(v_note) then
      v_code := 'aadhaar';
    end if;
  end if;
  if v_code is null then
    select * into v_row from app.documents d where d.id = p_document_id for update;
    v_code := case
      when v_row.deleted_at is not null or v_row.verification_status <> p_expected then 'changed'
      when v_row.scan_status <> 'clean' then 'not_ready'
    end;
  end if;
  if v_code is not null then
    perform app.audit_denied('scrutiny', v_code, 'documents', p_document_id::text);
    return v_code;
  end if;
  update app.documents set verification_status = p_decision, verified_by = app.uid(), decided_at = now(), updated_at = now(),
    rejection_code = case when p_decision = 'rejected' then p_reason_code end,
    rejection_reason = case when p_decision = 'rejected' then v_note end
  where id = p_document_id;
  select a.status into v_status from app.applications a where a.id = v_application;
  if v_status = 'fee_paid' then
    perform app.scrutiny_move(v_application, 'under_scrutiny', 'scrutiny_started');
  elsif v_status = 'docs_verified' and p_decision = 'rejected' then
    perform app.scrutiny_move(v_application, 'under_scrutiny', 'document_rejected');
  end if;
  return p_decision;
end
$$;

-- One task for each document asked for, and at most one message waiting for the application. The message is the college's first template that may
-- go: the language of the person's application notice, then WhatsApp, SMS, email, then the other language.
create function app.raise_deficiency_impl(p_application_id uuid, p_types text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.scrutiny_lock(p_application_id, array['fee_paid', 'under_scrutiny']);
  v_app app.applications;
  v_type text;
  v_file app.documents;
  v_open app.deficiencies;
  v_reason text;
  v_note text;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_lang text;
  v_template uuid;
  v_why text := 'no_template';
  v_send uuid;
  v_waiting app.message_sends;
  v_blocked text;
begin
  if v_code is not null then
    return jsonb_build_object('status', v_code);
  end if;
  if coalesce(cardinality(p_types), 0) = 0 or cardinality(p_types) > 24
     or exists (select 1 from unnest(p_types) x(t) where x.t is null or not (x.t = any (app.document_types()))) then
    perform app.audit_denied('scrutiny', 'bad_input', 'applications', p_application_id::text);
    return jsonb_build_object('status', 'bad_input');
  end if;
  select * into v_app from app.applications a where a.id = p_application_id;
  -- One waiting message is enough: it names no document, so it is true of whatever is open when it leaves. One that would no
  -- longer leave is closed here with its reason, and does not stand for a new one.
  for v_waiting in
    select s.* from app.message_sends s
    where s.status = 'queued' and s.id in (select q.send_id from app.deficiencies q where q.application_id = p_application_id)
    for update
  loop
    v_blocked := app.queued_send_block_reason(v_waiting, now());
    if v_blocked is null then
      v_send := v_waiting.id;
    else
      update app.message_sends set status = 'cancelled', cancel_code = v_blocked, updated_at = now() where id = v_waiting.id;
    end if;
  end loop;
  for v_type in select distinct x.t from unnest(p_types) x(t) order by 1 loop
    -- Not for a file that is verified, undecided or being scanned.
    continue when exists (
      select 1 from app.documents d where d.application_id = p_application_id and d.doc_type = v_type and d.deleted_at is null
        and ((d.scan_status = 'clean' and d.verification_status <> 'rejected') or (d.scan_status = 'pending' and d.uploaded_at is not null)));
    select * into v_file from app.documents d
    where d.application_id = p_application_id and d.doc_type = v_type and d.deleted_at is null and d.scan_status = 'clean';
    v_reason := case when v_file.id is null then 'missing' else coalesce(v_file.rejection_code, 'other') end;
    v_note := v_file.rejection_reason;
    select * into v_open from app.deficiencies q where q.application_id = p_application_id and q.doc_type = v_type and q.resolved_at is null;
    if v_open.id is null then
      insert into app.deficiencies (tenant_id, application_id, doc_type, reason_code, note, raised_by, created_by)
      values (v_app.tenant_id, p_application_id, v_type, v_reason, v_note, app.uid(), app.uid())
      returning id into v_id;
    -- A request whose message never went is asked afresh, as one whose reason changed is.
    elsif v_open.reason_code <> v_reason or v_open.note is distinct from v_note
      or not exists (select 1 from app.message_sends s where s.id = v_open.send_id and s.status in ('queued', 'sending', 'sent')) then
      update app.deficiencies set reason_code = v_reason, note = v_note, raised_by = app.uid(), raised_at = now(), updated_at = now(),
        send_id = null, send_code = null
      where id = v_open.id returning id into v_id;
    else
      continue;
    end if;
    v_ids := v_ids || v_id;
  end loop;
  if cardinality(v_ids) = 0 then
    return jsonb_build_object('status', 'nothing_new', 'count', 0);
  end if;
  select n.language into v_lang from app.consents c join app.consent_notices n on n.id = c.notice_id
  where c.lead_id = v_app.lead_id and c.purpose = 'application_processing' order by c.seq desc limit 1;
  for v_template in
    select t.id from app.templates t
    where t.tenant_id = v_app.tenant_id and t.system_use = 'document_deficiency' and t.active and v_send is null
    order by t.language is distinct from v_lang, array_position(array['whatsapp', 'sms', 'email'], t.channel), t.id
  loop
    v_why := app.send_block_reason(v_app.lead_id, v_template);
    if v_why is null then
      v_send := app.queue_send_impl(v_app.lead_id, v_template, null, 0, null);
      exit;
    end if;
  end loop;
  -- The message names no document, so it stands for every open request that has none, ticked now or not.
  update app.deficiencies q set send_id = v_send, send_code = case when v_send is null then v_why end
  where q.application_id = p_application_id and q.resolved_at is null
    and not exists (select 1 from app.message_sends s where s.id = q.send_id and s.status in ('queued', 'sending', 'sent'));
  return jsonb_build_object('status', 'raised', 'count', cardinality(v_ids), 'message', case when v_send is null then v_why else 'queued' end);
end
$$;

create function app.drop_deficiency_impl(p_application_id uuid, p_doc_type text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.scrutiny_lock(p_application_id, array['fee_paid', 'under_scrutiny']);
begin
  if v_code is not null then
    return v_code;
  end if;
  update app.deficiencies set resolved_at = now(), resolution = 'dropped', updated_at = now()
  where application_id = p_application_id and doc_type = p_doc_type and resolved_at is null;
  return case when found then 'dropped' else 'not_found' end;
end
$$;

create function app.finish_scrutiny_impl(p_application_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.scrutiny_lock(p_application_id, array['fee_paid', 'under_scrutiny']);
  v_missing jsonb;
begin
  if v_code is not null then
    return jsonb_build_object('status', v_code, 'missing', '[]'::jsonb);
  end if;
  if (select s.state from app.scrutiny_states(array[p_application_id]) s) <> 'finish' then
    with files as (select d.* from app.documents d where d.application_id = p_application_id and d.deleted_at is null),
    verified as (select doc_type from files where scan_status = 'clean' and verification_status = 'verified')
    select coalesce(jsonb_agg(x.t order by x.t), '[]'::jsonb) into v_missing from (
      select m.doc_type as t from app.mandatory_for(array[p_application_id]) m where m.doc_type not in (select doc_type from verified)
      union select doc_type from files where scan_status = 'clean' and verification_status = 'pending'
      union select doc_type from files where scan_status = 'pending' and uploaded_at is not null and doc_type not in (select doc_type from verified)
      union select q.doc_type from app.deficiencies q where q.application_id = p_application_id and q.resolved_at is null
    ) x;
    perform app.audit_denied('scrutiny', 'incomplete', 'applications', p_application_id::text);
    return jsonb_build_object('status', 'incomplete', 'missing', v_missing);
  end if;
  perform app.scrutiny_move(p_application_id, 'docs_verified', 'documents_complete');
  return jsonb_build_object('status', 'finished', 'missing', '[]'::jsonb);
end
$$;

revoke all on function app.mandatory_for(uuid[]), app.mandatory_documents(uuid), app.scrutiny_states(uuid[]), app.scrutiny_since(uuid[]),
  app.scrutiny_queue_ids(), app.scrutiny_programmes(), app.scrutiny_refusal(), app.scrutiny_gate(uuid), app.scrutiny_lock(uuid, text[]),
  app.scrutiny_move(uuid, text, text), app.scrutiny_queue_impl(jsonb, int, int), app.scrutiny_summary_impl(), app.scrutiny_typed(uuid, text),
  app.scrutiny_page_impl(uuid), app.decide_document_impl(uuid, text, text, text, text), app.raise_deficiency_impl(uuid, text[]),
  app.drop_deficiency_impl(uuid, text), app.finish_scrutiny_impl(uuid) from public;
grant execute on function app.scrutiny_refusal(), app.scrutiny_gate(uuid), app.scrutiny_queue_impl(jsonb, int, int), app.scrutiny_summary_impl(),
  app.scrutiny_typed(uuid, text), app.scrutiny_page_impl(uuid), app.decide_document_impl(uuid, text, text, text, text),
  app.raise_deficiency_impl(uuid, text[]), app.drop_deficiency_impl(uuid, text), app.finish_scrutiny_impl(uuid) to app_owner;

-- ---- the officer's functions ----------------------------------------------------------------------------------------------

create function api.scrutiny_queue(p_filters jsonb default '{}', p_limit int default 50, p_offset int default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.scrutiny_refusal();
begin
  if v_code is not null then
    perform app.audit_denied('scrutiny', v_code, 'applications');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  return jsonb_build_object('granted', true, 'code', 'ok') || app.scrutiny_queue_impl(p_filters, p_limit, p_offset);
end
$$;

create function api.scrutiny_summary()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.scrutiny_refusal();
begin
  if v_code is not null then
    perform app.audit_denied('scrutiny', v_code, 'applications');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  return jsonb_build_object('granted', true, 'code', 'ok') || app.scrutiny_summary_impl();
end
$$;

-- One audit row for each call, with the field names read and the type. A sensitive type is not named.
create function api.scrutiny_application(p_application_id uuid, p_doc_type text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.scrutiny_gate(p_application_id);
  v_typed jsonb;
begin
  if v_code = 'ok' and not exists (select 1 from app.applications a where a.id = p_application_id and a.status in ('fee_paid', 'under_scrutiny', 'docs_verified')) then
    v_code := 'closed';
  end if;
  if v_code <> 'ok' then
    perform app.audit_denied('scrutiny', v_code, 'applications', p_application_id::text);
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  if p_doc_type = any (app.document_types()) then
    v_typed := app.scrutiny_typed(p_application_id, p_doc_type);
  end if;
  perform app.audit_event('privileged_read', 'applications', p_application_id::text,
    coalesce((select array_agg(x) from jsonb_array_elements_text(v_typed -> 'fields') x), '{}'), null,
    jsonb_build_object('kind', 'scrutiny', 'type', case
      when p_doc_type in ('category_certificate', 'income_certificate', 'pwd_certificate', 'passport', 'transfer_certificate', 'oci_card') then 'sensitive'
      when v_typed is not null then p_doc_type end));
  return jsonb_build_object('granted', true, 'code', 'ok', 'typed', v_typed -> 'typed') || app.scrutiny_page_impl(p_application_id);
end
$$;

create function api.decide_document(p_document_id uuid, p_decision text, p_reason_code text default null, p_note text default null, p_expected text default 'pending')
returns jsonb
language sql
security definer
set search_path = ''
as $$ select jsonb_build_object('status', app.decide_document_impl(p_document_id, p_decision, p_reason_code, p_note, p_expected)) $$;

create function api.raise_deficiency(p_application_id uuid, p_types text[])
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.raise_deficiency_impl(p_application_id, p_types) $$;

create function api.drop_deficiency(p_application_id uuid, p_doc_type text)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select jsonb_build_object('status', app.drop_deficiency_impl(p_application_id, p_doc_type)) $$;

create function api.finish_scrutiny(p_application_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.finish_scrutiny_impl(p_application_id) $$;

alter function api.scrutiny_queue(jsonb, int, int) owner to app_owner;
alter function api.scrutiny_summary() owner to app_owner;
alter function api.scrutiny_application(uuid, text) owner to app_owner;
alter function api.decide_document(uuid, text, text, text, text) owner to app_owner;
alter function api.raise_deficiency(uuid, text[]) owner to app_owner;
alter function api.drop_deficiency(uuid, text) owner to app_owner;
alter function api.finish_scrutiny(uuid) owner to app_owner;
revoke all on function api.scrutiny_queue(jsonb, int, int), api.scrutiny_summary(), api.scrutiny_application(uuid, text),
  api.decide_document(uuid, text, text, text, text), api.raise_deficiency(uuid, text[]), api.drop_deficiency(uuid, text), api.finish_scrutiny(uuid)
  from public, anon;
grant execute on function api.scrutiny_queue(jsonb, int, int), api.scrutiny_summary(), api.scrutiny_application(uuid, text),
  api.decide_document(uuid, text, text, text, text), api.raise_deficiency(uuid, text[]), api.drop_deficiency(uuid, text), api.finish_scrutiny(uuid)
  to authenticated;
