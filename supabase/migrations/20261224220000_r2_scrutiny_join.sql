-- R2-M5 joined with R2-M3: a message that asks for documents is checked again as it leaves, and the access export says what was
-- asked for and what was decided on each file.

-- Why a queued request for documents may no longer go, or null. The ordinary checks run too (contact, consent).
create function app.deficiency_send_block_reason(s app.message_sends)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- By its template, not by whether a request points at it: one that failed and went back to the queue after the college asked
  -- again has none pointing at it, and is still a request for documents.
  if not exists (select 1 from app.templates t where t.id = s.template_id and t.system_use = 'document_deficiency') then
    return null;
  end if;
  if not exists (
    select 1 from app.deficiencies q join app.applications a on a.id = q.application_id
    where q.send_id = s.id and q.tenant_id = s.tenant_id and q.resolved_at is null and a.deleted_at is null and a.status in ('fee_paid', 'under_scrutiny')
  ) then
    return 'nothing_asked';
  end if;
  -- app.send_block_reason does not look at a restriction or a freeze.
  if exists (select 1 from app.leads l where l.id = s.lead_id and (l.restricted_at is not null or l.frozen_at is not null)) then
    return 'lead_unavailable';
  end if;
  return null;
end
$$;
revoke all on function app.deficiency_send_block_reason(app.message_sends) from public;
grant execute on function app.deficiency_send_block_reason(app.message_sends) to app_owner;

-- The latest definition (20261224100200) with that one branch added.
create or replace function app.queued_send_block_reason(s app.message_sends, p_now timestamptz)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_now_bidx text;
begin
  if s.purpose = 'breach_notice' then
    return app.breach_send_block_reason(s);
  end if;
  -- R2-M3: a reminder for an unfinished application has reasons of its own, before the ordinary ones.
  v_code := app.draft_send_block_reason(s, p_now);
  if v_code is not null then
    return v_code;
  end if;
  -- R2-M5: a message that asks for documents has reasons of its own too.
  v_code := app.deficiency_send_block_reason(s);
  if v_code is not null then
    return v_code;
  end if;
  if s.conversation_id is not null then
    v_code := app.reply_block_reason(s.conversation_id, s.template_id, p_now);
    if v_code is not null or s.lead_id is null then
      return v_code;
    end if;
    if s.template_id is null then
      -- Free text has no consent to ask for, but the profile it is about must still be there: one restricted, frozen, deleted or merged since
      -- the reply was queued is not written to (R1-M12: a restricted profile is not there).
      if not exists (
        select 1 from app.leads l
        where l.id = s.lead_id and l.tenant_id = s.tenant_id and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none'
          and l.restricted_at is null and l.frozen_at is null
      ) then
        return 'lead_unavailable';
      end if;
      return null;
    end if;
  end if;
  v_code := app.send_block_reason(s.lead_id, s.template_id, p_now);
  if v_code is not null then
    return v_code;
  end if;
  select case when s.channel = 'email' then l.email_bidx else l.phone_bidx end into v_now_bidx from app.leads l where l.id = s.lead_id;
  -- The consent covers the number the profile holds now. A send queued for another number is not that number's.
  if v_now_bidx is distinct from s.dest_bidx then
    return 'contact_changed';
  end if;
  return null;
end
$$;

-- The latest definition (20261224110000) with document_requests and documents added.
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
    -- R2-M5: what the college asked the person for. Their own file, so a sensitive type is named too.
    'document_requests', coalesce((
      select jsonb_agg(jsonb_build_object('type', q.doc_type, 'reason_code', q.reason_code, 'note', q.note, 'asked_at', q.raised_at, 'closed_at', q.resolved_at) order by q.raised_at, q.doc_type)
      from app.deficiencies q join app.applications a on a.id = q.application_id
      where a.lead_id in (select id from fam) and q.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    -- What the college decided on each file it holds, as the person's Documents page shows it. Never the file, its key, its name
    -- or who decided.
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object('type', d.doc_type, 'source', d.source, 'uploaded_at', d.uploaded_at, 'verification_status', d.verification_status,
        'rejection_code', d.rejection_code, 'rejection_reason', d.rejection_reason, 'decided_at', d.decided_at) order by d.doc_type, d.created_at, d.id)
      from app.documents d join app.applications a on a.id = d.application_id
      where a.lead_id in (select id from fam) and d.tenant_id = app.tenant_id() and d.deleted_at is null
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
