-- R2-M3 T2: what the portal reads. An applicant is told their status, the dates of their steps, their messages and, in the access
-- export, their own application facts. A parent linked by an adult (blueprint 4.4) reads one function that names every field it
-- gives, and the adult can end that link.

-- A decision is not published by a status leaking out before the college says it: all four read as Review.
create function app.applicant_status(p_status text)
returns text
language sql
immutable
set search_path = ''
as $$ select case when p_status in ('under_review', 'shortlisted', 'waitlisted', 'rejected') then 'under_review' else p_status end $$;

-- The application fee of an intake's schedule, in paise; 0 when it has none.
create function app.application_fee(p_intake_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(f.amount_paise), 0)::bigint
  from app.intakes i
  join app.fee_schedules s on s.id = i.fee_schedule_id and s.deleted_at is null
  join app.fee_items f on f.fee_schedule_id = s.id and f.deleted_at is null and f.kind = 'application_fee'
  where i.id = p_intake_id and i.tenant_id = app.tenant_id()
$$;

-- The dates of an application's steps. Reads past the policies: whoever calls it has checked that the application is the caller's own.
create function app.application_dates(p_application_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'enquired_at', l.created_at, 'verified_at', l.verified_at, 'submitted_at', a.submitted_at,
    'fee_paid_at', (select min(m.captured_at) from app.payments m where m.application_id = a.id and m.purpose = 'application_fee' and m.status = 'captured'),
    'documents_at', (select min(h.created_at) from app.application_status_history h where h.application_id = a.id and h.to_status = 'docs_verified'),
    'offer_at', a.offer_issued_at, 'accepted_at', a.accepted_at, 'fee_received_at', a.fee_received_at, 'checks_at', a.checks_complete_at,
    'confirmed_at', a.admission_confirmed_at, 'withdrawn_at', a.withdrawn_at,
    'offer_expires_at', (select o.expires_at from app.offers o where o.application_id = a.id and o.deleted_at is null and o.status in ('issued', 'accepted') order by o.created_at desc, o.id limit 1))
  from app.applications a join app.leads l on l.id = a.lead_id
  where a.id = p_application_id and a.tenant_id = app.tenant_id()
$$;

create or replace function api.my_applications()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'lead_id', a.lead_id, 'status', app.applicant_status(a.status), 'application_number', a.application_number, 'academic_year', i.academic_year,
    'programmes', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name)), 'level', p.level) order by c.n)
                   from unnest(a.programme_ids) with ordinality c(id, n) join app.programmes p on p.id = c.id),
    'submitted_at', a.submitted_at, 'updated_at', a.updated_at, 'resume_key', a.resume_key,
    'resume_section', (select s ->> 'id' from jsonb_array_elements(app.application_form(a.id) -> 'sections') s where s -> 'keys' ? a.resume_key limit 1),
    'fee_charged', app.application_fee(a.intake_id) > 0, 'dates', app.application_dates(a.id)
  ) order by a.updated_at desc, a.id), '[]')
  from app.applications a join app.intakes i on i.id = a.intake_id
  where a.deleted_at is null and app.owns_profile(a.lead_id)
$$;

create or replace function api.get_my_application(p_application_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app app.applications;
  v_state jsonb;
  v_sections jsonb;
  v_protected text[];
begin
  select * into v_app from app.applications a where a.id = p_application_id and a.deleted_at is null;
  if not found or app.owns_profile(v_app.lead_id) is not true then
    perform app.audit_denied('application', 'no_access', 'applications', p_application_id::text);
    return jsonb_build_object('granted', false, 'code', 'no_access');
  end if;
  v_state := app.application_state(p_application_id);
  select coalesce(jsonb_agg(jsonb_build_object('id', s.v -> 'id', 'title', s.v -> 'title', 'fields', (
    select jsonb_agg((x.f - array['shown', 'value', 'sealed'])
                     || case when x.f -> 'value' = 'null'::jsonb then '{}'::jsonb
                             when (x.f ->> 'sealed')::boolean then jsonb_build_object('sealed', x.f -> 'value')
                             else jsonb_build_object('value', x.f -> 'value') end order by k.n)
    from jsonb_array_elements_text(s.v -> 'keys') with ordinality k(v, n)
    cross join lateral (select v_state -> 'fields' -> k.v as f) x)) order by s.n), '[]')
  into v_sections
  from jsonb_array_elements(v_state -> 'sections') with ordinality s(v, n);
  -- One audit row when a value of a protected table goes out.
  select array_agg(f.key order by f.key) into v_protected from app.form_fields() f
    where f.target in ('applicant_sensitive', 'guardians') and v_state -> 'fields' -> f.key -> 'value' <> 'null'::jsonb;
  if v_protected is not null then
    perform app.audit_event('privileged_read', 'applications', p_application_id::text, v_protected, null, '{"kind": "own_application"}');
  end if;
  return jsonb_build_object(
    'granted', true,
    'application', jsonb_build_object(
      'id', v_app.id, 'lead_id', v_app.lead_id, 'status', app.applicant_status(v_app.status), 'application_number', v_app.application_number,
      'intake_id', v_app.intake_id, 'academic_year', (select i.academic_year from app.intakes i where i.id = v_app.intake_id),
      'programmes', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name)), 'level', p.level) order by c.n)
                     from unnest(v_app.programme_ids) with ordinality c(id, n) join app.programmes p on p.id = c.id),
      'submitted_at', v_app.submitted_at, 'updated_at', v_app.updated_at),
    'consent', app.consent_in_force(v_app.lead_id, 'application_processing'),
    'open', app.intake_open(v_app.intake_id),
    'sections', v_sections,
    'missing', app.application_missing(v_state),
    'resume_key', v_app.resume_key);
end
$$;

-- The view of a parent linked by an adult: the name, the reference, what is due, what was paid and the offer. Every key is written
-- out, so a new column never reaches it by itself. Who may: a link on that profile that is not the owner's, not a self link and may
-- pay, on an adult's profile that is here.
create function app.linked_profile_impl(p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l app.leads;
begin
  select x.* into l
  from app.account_holders h
  join app.account_profile_links k on k.account_holder_id = h.id and k.tenant_id = h.tenant_id
  join app.leads x on x.id = k.lead_id and x.tenant_id = k.tenant_id
  where h.id = app.uid() and h.tenant_id = app.tenant_id() and h.deleted_at is null
    and k.lead_id = p_lead_id and not k.owner and k.relation <> 'self' and k.can_pay
    and x.deleted_at is null and x.duplicate_of is null and x.restricted_at is null and x.frozen_at is null and x.erasure_state = 'none'
    and app.is_adult(x.dob_declared, x.dob_verified);
  if not found then
    perform app.audit_denied('linked_profile', 'no_access', 'leads', p_lead_id::text);
    return jsonb_build_object('granted', false, 'code', 'no_access');
  end if;
  return jsonb_build_object(
    'granted', true, 'first_name', l.first_name, 'last_name', l.last_name, 'enquiry_ref', l.enquiry_ref,
    'fees_due', coalesce((
      select jsonb_agg(jsonb_build_object('purpose', d.purpose, 'amount_paise', d.amount_paise, 'due_at', d.due_at) order by d.due_at, d.purpose, d.sort)
      from (
        select 'application_fee' as purpose, app.application_fee(a.intake_id) as amount_paise, null::timestamptz as due_at, a.submitted_at as sort
        from app.applications a
        where a.lead_id = l.id and a.tenant_id = l.tenant_id and a.deleted_at is null and a.status not in ('draft', 'withdrawn') and app.application_fee(a.intake_id) > 0
          and not exists (select 1 from app.payments m where m.application_id = a.id and m.purpose = 'application_fee' and m.status = 'captured')
        union all
        select 'admission_fee', o.fee_due_paise, o.expires_at, o.created_at
        from app.offers o join app.applications a on a.id = o.application_id
        where a.lead_id = l.id and a.tenant_id = l.tenant_id and a.deleted_at is null and a.status <> 'withdrawn'
          and o.deleted_at is null and o.status in ('issued', 'accepted') and o.fee_due_paise > 0
          and not exists (select 1 from app.payments m where m.application_id = a.id and m.purpose = 'admission_fee' and m.status = 'captured')
      ) d), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('purpose', m.purpose, 'amount_paise', m.amount_paise, 'status', m.status, 'paid_at', m.captured_at) order by m.captured_at, m.id)
      from app.payments m join app.applications a on a.id = m.application_id
      where a.lead_id = l.id and a.tenant_id = l.tenant_id and m.status in ('captured', 'refunded')), '[]'::jsonb),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'programme', (select jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name)) from app.programmes p where p.id = o.programme_id),
        'status', o.status, 'issued_at', o.created_at, 'expires_at', o.expires_at, 'has_letter', o.letter_key is not null) order by o.created_at, o.id)
      from app.offers o join app.applications a on a.id = o.application_id
      where a.lead_id = l.id and a.tenant_id = l.tenant_id and a.deleted_at is null and o.deleted_at is null), '[]'::jsonb));
end
$$;

-- The adult ends every link on their own profile that is not theirs. Running it again changes nothing.
create function app.remove_parent_link_impl(p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  perform app.lock_profile(p_lead_id);
  if app.owns_profile(p_lead_id) is not true or not exists (
    select 1 from app.account_profile_links k where k.lead_id = p_lead_id and k.account_holder_id = app.uid() and k.relation = 'self'
  ) then
    perform app.audit_denied('parent_link', 'no_access', 'leads', p_lead_id::text);
    return jsonb_build_object('removed', false, 'code', 'no_access');
  end if;
  delete from app.account_profile_links k where k.lead_id = p_lead_id and k.tenant_id = app.tenant_id() and k.account_holder_id <> app.uid();
  get diagnostics v_n = row_count;
  return jsonb_build_object('removed', v_n > 0, 'code', case when v_n > 0 then 'ok' else 'none' end);
end
$$;

-- The messages of a person's own profile (and those merged into it), and of the unfiled lines in their own conversation: what was
-- sent to them and what they wrote. Never a note, a call, a message logged by hand, or one that did not go. After a turning-18
-- handover, only what came since. The words stay sealed; subject_id is what each line's words are bound to (the conversation, or
-- else the profile), as the staff timeline opens them.
create function app.my_messages_impl(p_lead_id uuid, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fam uuid[];
  v_since timestamptz;
begin
  if app.owns_profile(p_lead_id) is not true then
    perform app.audit_denied('my_messages', 'no_access', 'leads', p_lead_id::text);
    return jsonb_build_object('granted', false, 'code', 'no_access');
  end if;
  v_fam := app.privacy_family(p_lead_id);
  select max(c.claimed_at) into v_since from app.handover_cases c where c.lead_id = any (v_fam) and c.status = 'claimed';
  return jsonb_build_object('granted', true, 'messages', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'direction', x.direction, 'kind', x.kind, 'body_enc', x.body_enc, 'subject_id', x.subject_id,
      'delivery_status', x.delivery_status, 'occurred_at', x.occurred_at) order by x.occurred_at, x.id)
    from (
      select i.id, i.direction, i.kind, i.delivery_status, i.occurred_at, coalesce(i.conversation_id, i.lead_id) as subject_id,
        case when i.body_enc is null or exists (select 1 from app.leads r where r.id = i.lead_id and r.erasure_state <> 'none') then null
             else '\x' || encode(i.body_enc, 'hex') end as body_enc
      from app.interactions i
      left join app.conversations c on c.id = i.conversation_id
      where i.tenant_id = app.tenant_id() and i.kind in ('whatsapp', 'sms', 'email')
        and (i.lead_id = any (v_fam) or (i.lead_id is null and c.account_holder_id = app.uid()))
        and ((i.direction = 'outbound' and i.delivery_status in ('sent', 'delivered', 'read')) or (i.direction = 'inbound' and i.actor_kind = 'system'))
        and (v_since is null or i.occurred_at >= v_since)
      order by i.occurred_at desc, i.id desc
      limit least(greatest(coalesce(p_limit, 100), 1), 200)
    ) x), '[]'::jsonb));
end
$$;

create function api.linked_profile(p_lead_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.linked_profile_impl(p_lead_id) $$;

create function api.remove_parent_link(p_lead_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.remove_parent_link_impl(p_lead_id) $$;

create function api.my_messages(p_lead_id uuid, p_limit integer default 100)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.my_messages_impl(p_lead_id, p_limit) $$;

create or replace function app.privacy_export_rows(p_lead uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with fam as (select unnest(app.privacy_family(p_lead)) as id)
  select jsonb_build_object(
    'enquiry_ref', (select l.enquiry_ref from app.leads l where l.id = p_lead and l.tenant_id = app.tenant_id()),
    'profiles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'enquiry_ref', l.enquiry_ref, 'first_name', l.first_name, 'last_name', l.last_name, 'dob_declared', l.dob_declared,
        'state', l.state, 'city', l.city, 'source', l.source, 'campaign', l.campaign, 'stage', l.stage, 'created_at', l.created_at,
        'phone_masked', l.phone_masked, 'email_masked', l.email_masked,
        'programmes', coalesce((select jsonb_agg(p.name order by p.name) from app.programmes p where p.id = any (l.interested_programme_ids)), '[]'::jsonb)
      ) order by l.created_at, l.id)
      from app.leads l where l.id in (select id from fam) and l.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'consents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'enquiry_ref', (select l.enquiry_ref from app.leads l where l.id = c.lead_id), 'purpose', c.purpose,
        'state', case when c.withdrawn_at is not null then 'withdrawn' when s.consent_id is not null then 'retired' else 'given' end,
        'at', coalesce(c.given_at, c.withdrawn_at), 'channel', c.channel, 'notice_version', n.version,
        -- Who gave it, as a relation, never the account; and when the handover at 18 retired it (it is the parent's word, not the adult's).
        'given_by', c.given_by_relation, 'retired_at', s.superseded_at
      ) order by c.seq)
      from app.consents c join app.consent_notices n on n.id = c.notice_id
      left join app.consent_supersessions s on s.consent_id = c.id
      where c.lead_id in (select id from fam) and c.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'timeline', coalesce((
      select jsonb_agg(jsonb_build_object(
        'subject_id', i.lead_id, 'kind', i.kind, 'direction', i.direction, 'outcome', i.outcome, 'duration_seconds', i.duration_seconds,
        'occurred_at', i.occurred_at, 'body_enc', encode(i.body_enc, 'base64')
      ) order by i.occurred_at, i.id)
      from app.interactions i where i.lead_id in (select id from fam) and i.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'follow_ups', coalesce((
      select jsonb_agg(jsonb_build_object('subject_id', t.lead_id, 'due_at', t.due_at, 'status', t.status, 'completed_at', t.completed_at, 'note_enc', encode(t.note_enc, 'base64')) order by t.due_at, t.id)
      from app.tasks t where t.lead_id in (select id from fam) and t.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object('kind', r.kind, 'status', r.status, 'received_at', r.received_at, 'due_at', r.due_at, 'outcome', r.outcome, 'closed_at', r.closed_at) order by r.received_at, r.id)
      from app.privacy_requests r where r.lead_id in (select id from fam) and r.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    -- R2: the person's own P2 facts. An offer names no quota and no category seat; the fields of class P3 and P4 are named below and
    -- never opened (R1-M12).
    'applications', coalesce((
      select jsonb_agg(jsonb_build_object(
        'academic_year', (select i.academic_year from app.intakes i where i.id = a.intake_id),
        'programmes', coalesce((select jsonb_agg(p.name order by c.n) from unnest(a.programme_ids) with ordinality c(id, n) join app.programmes p on p.id = c.id), '[]'::jsonb),
        'status', app.applicant_status(a.status), 'application_number', a.application_number, 'created_at', a.created_at, 'submitted_at', a.submitted_at,
        'withdrawn_at', a.withdrawn_at, 'offer_issued_at', a.offer_issued_at, 'accepted_at', a.accepted_at, 'fee_received_at', a.fee_received_at,
        'checks_complete_at', a.checks_complete_at, 'admission_confirmed_at', a.admission_confirmed_at,
        -- The answers to the college's own questions, under the words they were asked in.
        'answers', coalesce((
          select jsonb_agg(jsonb_build_object('question', coalesce(app.application_form(a.id) -> 'fields' -> e.key -> 'label' ->> 'en', e.key), 'answer', e.value) order by e.key)
          from jsonb_each(a.form_answers) e), '[]'::jsonb)
      ) order by a.created_at, a.id)
      from app.applications a where a.lead_id in (select id from fam) and a.tenant_id = app.tenant_id() and a.deleted_at is null
    ), '[]'::jsonb),
    'applicants', coalesce((
      select jsonb_agg(jsonb_build_object('legal_name', p.legal_name, 'gender', p.gender, 'nationality', p.nationality, 'domicile_state', p.domicile_state))
      from app.applicants p where p.lead_id in (select id from fam) and p.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'academic_records', coalesce((
      select jsonb_agg(jsonb_build_object('kind', r.kind, 'qualification', r.qualification, 'board', r.board, 'school', r.school, 'exam_year', r.exam_year,
        'subjects', r.subjects, 'percentage', r.percentage, 'test_name', r.test_name, 'test_score', r.test_score, 'verification_source', r.verification_source) order by r.kind, r.created_at, r.id)
      from app.academic_records r where r.lead_id in (select id from fam) and r.tenant_id = app.tenant_id() and r.deleted_at is null
    ), '[]'::jsonb),
    'guardians', coalesce((
      select jsonb_agg(jsonb_build_object('relation', g.relation, 'name', g.name, 'occupation', g.occupation) order by g.relation)
      from app.guardians g where g.lead_id in (select id from fam) and g.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('purpose', m.purpose, 'payer', m.payer, 'method', m.method, 'amount_paise', m.amount_paise, 'status', m.status,
        'created_at', m.created_at, 'paid_at', m.captured_at) order by m.created_at, m.id)
      from app.payments m join app.applications a on a.id = m.application_id where a.lead_id in (select id from fam) and m.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object('programme', (select p.name from app.programmes p where p.id = o.programme_id), 'status', o.status,
        'fee_due_paise', o.fee_due_paise, 'issued_at', o.created_at, 'expires_at', o.expires_at, 'has_letter', o.letter_key is not null) order by o.created_at, o.id)
      from app.offers o join app.applications a on a.id = o.application_id where a.lead_id in (select id from fam) and o.tenant_id = app.tenant_id() and o.deleted_at is null
    ), '[]'::jsonb),
    -- What is held and is not in the file: the names only, never a value. Contacts and roll numbers are sealed and are not opened for it.
    'held_not_included', coalesce((
      select jsonb_agg(distinct h.name order by h.name)
      from (
        select f.name from app.applicant_sensitive s cross join lateral (values
          ('category', s.category is not null), ('category_certificate_no', s.category_certificate_no_enc is not null), ('accessibility_support', s.needs_support is not null),
          ('pwd_type', s.pwd_type_enc is not null), ('pwd_percentage', s.pwd_percentage_enc is not null), ('minority_status', s.minority_status is not null),
          ('religion', s.religion is not null), ('family_income', s.family_income_enc is not null), ('passport_no', s.passport_no_enc is not null),
          ('apaar_id', s.apaar_id_enc is not null)) f(name, held)
        where s.lead_id in (select id from fam) and s.tenant_id = app.tenant_id() and f.held
        union all
        select f.name from app.lead_sensitive s cross join lateral (values
          ('category', s.category_declared is not null), ('disability', s.pwd_flag), ('family_income', s.family_income_band is not null)) f(name, held)
        where s.lead_id in (select id from fam) and s.tenant_id = app.tenant_id() and f.held
        union all
        select g.relation || '_' || f.name from app.guardians g cross join lateral (values
          ('phone', g.phone_enc is not null), ('email', g.email_enc is not null), ('income', g.annual_income_enc is not null)) f(name, held)
        where g.lead_id in (select id from fam) and g.tenant_id = app.tenant_id() and f.held
        union all
        select 'test_roll_number' from app.academic_records r where r.lead_id in (select id from fam) and r.tenant_id = app.tenant_id() and r.deleted_at is null and r.roll_number_enc is not null
        union all
        select 'document_' || d.doc_type from app.documents d join app.applications a on a.id = d.application_id
        where a.lead_id in (select id from fam) and d.tenant_id = app.tenant_id() and d.deleted_at is null
      ) h
    ), '[]'::jsonb)
  )
$$;

alter function api.linked_profile(uuid) owner to app_owner;
alter function api.remove_parent_link(uuid) owner to app_owner;
alter function api.my_messages(uuid, integer) owner to app_owner;
revoke all on function api.linked_profile(uuid), api.remove_parent_link(uuid), api.my_messages(uuid, integer) from public, anon;
grant execute on function api.linked_profile(uuid), api.remove_parent_link(uuid), api.my_messages(uuid, integer) to authenticated;
revoke all on function app.applicant_status(text), app.application_fee(uuid), app.application_dates(uuid), app.linked_profile_impl(uuid),
  app.remove_parent_link_impl(uuid), app.my_messages_impl(uuid, integer) from public;
grant execute on function app.applicant_status(text), app.application_fee(uuid), app.application_dates(uuid), app.linked_profile_impl(uuid),
  app.remove_parent_link_impl(uuid), app.my_messages_impl(uuid, integer) to app_owner;
