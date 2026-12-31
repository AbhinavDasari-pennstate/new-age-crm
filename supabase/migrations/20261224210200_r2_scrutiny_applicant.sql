-- R2-M5: the applicant's side of scrutiny, and sending without a fee. Each replaced function is its latest definition with
-- only the change named here; owners and grants stay.

-- ---- files ----------------------------------------------------------------------------------------------------------------

-- From 20261223200200. Files are taken while a draft (open intake), sent, paid or in scrutiny. From "documents verified" on,
-- nobody would look at a new one.
create or replace function app.documents_shut(p_application_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when a.id is null or a.status not in ('draft', 'submitted', 'fee_paid', 'under_scrutiny')
      or (a.status = 'draft' and app.intake_open(a.intake_id) is not true) then 'closed'
    when not app.consent_in_force(a.lead_id, 'application_processing') then 'consent_needed'
  end
  from (values (p_application_id)) q(id)
  left join app.applications a on a.id = q.id and a.tenant_id = app.tenant_id() and a.deleted_at is null
$$;

-- From 20261223200200: a file says its reason code, and an application what the college asked for and whether a file of it
-- was ever decided.
create or replace function app.my_documents_impl()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'digilocker', coalesce((select s.digilocker_documents_ref is not null from app.settings s), false),
    'applications', coalesce((
      select jsonb_agg(jsonb_build_object(
        'application_id', a.id,
        'application_number', a.application_number,
        'child', case when k.relation <> 'self' then l.first_name end,
        'programmes', coalesce((
          select jsonb_agg(jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name)) order by u.n)
          from unnest(a.programme_ids) with ordinality u(id, n) join app.programmes p on p.id = u.id), '[]'::jsonb),
        'open', app.documents_shut(a.id) is null,
        'consent_needed', coalesce(app.documents_shut(a.id) = 'consent_needed', false),
        -- As app.remove_document_impl asks it: a row that was replaced counts, and the list below does not have it.
        'decided', exists (select 1 from app.documents d where d.application_id = a.id and d.verification_status <> 'pending'),
        -- One entry per type across the programmes chosen; "all" wins over the conditional ones.
        'required', coalesce((
          select jsonb_agg(jsonb_build_object('type', q.type, 'for', q.whom) order by q.n, q.type)
          from (
            select distinct on (r.item ->> 'type') r.item ->> 'type' as type, r.item ->> 'for' as whom, r.n
            from app.programmes p cross join lateral jsonb_array_elements(p.required_documents) with ordinality r(item, n)
            where p.id = any (a.programme_ids)
            order by r.item ->> 'type', array_position(array['all', 'nri_foreign', 'if_applies'], r.item ->> 'for'), r.n
          ) q), '[]'::jsonb),
        'documents', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', d.id, 'type', d.doc_type, 'source', d.source, 'issuer', d.issuer, 'scan_status', d.scan_status, 'scan_note', d.scan_note,
            'verification_status', d.verification_status, 'rejection_reason', d.rejection_reason, 'rejection_code', d.rejection_code, 'uploaded_at', d.uploaded_at, 'scanned_at', d.scanned_at
          ) order by d.doc_type, d.created_at, d.id)
          from app.documents d where d.application_id = a.id and d.deleted_at is null), '[]'::jsonb),
        'asked', coalesce((
          select jsonb_agg(jsonb_build_object('type', q.doc_type, 'reason_code', q.reason_code, 'note', q.note, 'raised_at', q.raised_at) order by q.doc_type)
          from app.deficiencies q where q.application_id = a.id and q.resolved_at is null), '[]'::jsonb)
      ) order by a.created_at, a.id)
      from app.account_profile_links k
      join app.leads l on l.id = k.lead_id
      join app.applications a on a.lead_id = l.id
      where k.account_holder_id = app.uid() and k.tenant_id = app.tenant_id() and k.owner
        and app.holder_owns_application(k.account_holder_id, a.id)
    ), '[]'::jsonb)
  )
$$;

-- The owner takes back a file nobody has decided on, while no file of that application has a decision. A row that was
-- replaced counts: it was decided. The trigger on the table queues the bytes for deletion. A request that the file had
-- answered is open again when no clean file of its type is left; one the college dropped stays dropped.
create function app.remove_document_impl(p_document_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_application uuid;
  v_type text;
begin
  select d.application_id, d.doc_type into v_application, v_type from app.documents d
  where d.id = p_document_id and d.tenant_id = app.tenant_id() and app.holder_owns_application(app.uid(), d.application_id);
  if not found then
    perform app.audit_denied('document_write', 'not_owner', 'documents', p_document_id::text);
    return 'denied';
  end if;
  perform 1 from app.applications a where a.id = v_application for update;
  if app.documents_shut(v_application) = 'closed' then
    return 'closed';
  end if;
  if exists (select 1 from app.documents d where d.application_id = v_application and d.verification_status <> 'pending') then
    return 'too_late';
  end if;
  update app.documents set deleted_at = now(), updated_at = now() where id = p_document_id and deleted_at is null;
  update app.deficiencies q set resolved_at = null, resolution = null, updated_at = now()
  where q.id = (select x.id from app.deficiencies x where x.application_id = v_application and x.doc_type = v_type order by x.raised_at desc limit 1)
    and q.resolution = 'sent'
    and not exists (select 1 from app.documents d where d.application_id = v_application and d.doc_type = v_type and d.deleted_at is null and d.scan_status = 'clean');
  return 'removed';
end
$$;
revoke all on function app.remove_document_impl(uuid) from public;
grant execute on function app.remove_document_impl(uuid) to app_owner;

create function api.remove_document(p_document_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select jsonb_build_object('status', app.remove_document_impl(p_document_id)) $$;
alter function api.remove_document(uuid) owner to app_owner;
revoke all on function api.remove_document(uuid) from public, anon;
grant execute on function api.remove_document(uuid) to authenticated;

-- ---- sending without a fee ------------------------------------------------------------------------------------------------

-- The ones already sent with no fee to wait for. "submitted" now always means waiting for the fee.
with moved as (
  update app.applications a set status = 'under_scrutiny', updated_at = now()
  where a.status = 'submitted' and a.deleted_at is null and app.application_fee(a.intake_id) = 0
  returning a.id, a.tenant_id
)
insert into app.application_status_history (tenant_id, application_id, from_status, to_status, reason)
select tenant_id, id, 'submitted', 'under_scrutiny', 'no_application_fee' from moved;

-- From 20261223110200: an application with no fee moves on to scrutiny as it is sent.
create or replace function api.submit_application(p_application_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.lock_draft(p_application_id);
  v_app app.applications;
  v_state jsonb;
  v_missing jsonb;
  v_hidden jsonb;
  v_form_ids uuid[];
  v_sent text[];
  v_keys text[];
  v_number text;
  v_seq text;
begin
  if v_code is distinct from 'no_access' then
    select * into v_app from app.applications a where a.id = p_application_id;
  end if;
  if v_code is null and exists (select 1 from unnest(v_app.programme_ids) x where app.programme_takes_applications(x) is not true) then
    v_code := 'programme_closed';
  end if;
  if v_code is null then
    -- The versions kept are the versions checked: a form published while the state was computed sends it round again
    -- (versions only rise, so the same ids before and after mean the same forms in between).
    loop
      v_form_ids := app.application_form_ids(p_application_id);
      v_state := app.application_state(p_application_id);
      exit when v_form_ids = app.application_form_ids(p_application_id);
    end loop;
    v_missing := app.application_missing(v_state);
    if v_missing <> '[]'::jsonb then
      v_code := 'incomplete';
    end if;
  end if;
  if v_code is not null then
    perform app.audit_denied('application', v_code, 'applications', p_application_id::text);
    return jsonb_build_object('submitted', false, 'code', v_code)
      || case v_code when 'already_submitted' then jsonb_build_object('application_number', v_app.application_number)
                     when 'incomplete' then jsonb_build_object('missing', v_missing) else '{}'::jsonb end;
  end if;

  -- Answers to questions that do not show are removed. A fact of the person stays when another application was sent with it,
  -- and while another draft is open, which may still ask for it.
  v_sent := app.sent_keys(p_application_id);
  select coalesce(jsonb_object_agg(d.key, null), '{}') into v_hidden
  from jsonb_each(v_state -> 'fields') d left join app.form_fields() f on f.key = d.key
  where not (d.value ->> 'shown')::boolean and d.key <> all (v_sent)
    and (coalesce(f.target, 'applications') = 'applications' or not exists (
      select 1 from app.applications o where o.lead_id = v_app.lead_id and o.id <> v_app.id and o.status = 'draft' and o.deleted_at is null));
  -- And answers to own questions these forms no longer ask, or whose option they dropped.
  select v_hidden || coalesce(jsonb_object_agg(k, null), '{}') into v_hidden
  from jsonb_object_keys(v_app.form_answers) k where coalesce(v_state -> 'fields' -> k -> 'value', 'null') = 'null';
  -- The facts of the person it is sent with.
  select coalesce(array_agg(d.key order by d.key), '{}') into v_keys
  from jsonb_each(v_state -> 'fields') d join app.form_fields() f on f.key = d.key
  where f.target <> 'applications' and (d.value ->> 'shown')::boolean and d.value -> 'value' <> 'null';
  perform app.write_application_fields(p_application_id, v_hidden);

  v_seq := nextval('app.application_number_seq')::text;
  v_number := 'NA-A' || to_char(now() at time zone 'Asia/Kolkata', 'YY') || '-' || lpad(v_seq, greatest(6, length(v_seq)), '0');
  update app.applications a set status = 'submitted', submitted_at = now(), updated_at = now(), application_number = v_number,
    form_ids = v_form_ids, sent_keys = v_keys where a.id = p_application_id;
  insert into app.application_status_history (tenant_id, application_id, from_status, to_status, actor_id, created_by)
  values (v_app.tenant_id, p_application_id, 'draft', 'submitted', app.uid(), app.uid());
  if app.application_fee(v_app.intake_id) = 0 then
    update app.applications a set status = 'under_scrutiny', updated_at = now() where a.id = p_application_id;
    insert into app.application_status_history (tenant_id, application_id, from_status, to_status, actor_id, reason, created_by)
    values (v_app.tenant_id, p_application_id, 'submitted', 'under_scrutiny', app.uid(), 'no_application_fee', app.uid());
  end if;
  return jsonb_build_object('submitted', true, 'code', 'ok', 'application_number', v_number);
end
$$;

-- ---- the retention clock ------------------------------------------------------------------------------------------------

-- From 20261223100000: the applicant's tasks hold something about a person, so they count.
create or replace function app.application_last_processing(p_lead uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  with apps as (
    select a.id, a.created_at, a.updated_at from app.applications a where a.lead_id = p_lead and a.tenant_id = app.tenant_id()
  ),
  ids as (select array(select id from apps) as a)
  select max(greatest(r.created_at, r.updated_at))
  from (
    select created_at, updated_at from app.applicants where lead_id = p_lead and tenant_id = app.tenant_id()
    union all select created_at, updated_at from app.applicant_sensitive where lead_id = p_lead and tenant_id = app.tenant_id()
    union all select created_at, updated_at from app.guardians where lead_id = p_lead and tenant_id = app.tenant_id()
    union all select created_at, updated_at from app.academic_records where lead_id = p_lead and tenant_id = app.tenant_id()
    union all select created_at, updated_at from apps
    union all select created_at, updated_at from app.application_status_history where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.documents where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.deficiencies where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.offers where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.payments where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.refunds where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.merit_list_entries where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.waitlist_entries where application_id = any ((select a from ids)::uuid[])
    union all select created_at, updated_at from app.seat_allocations where application_id = any ((select a from ids)::uuid[])
  ) r
$$;
