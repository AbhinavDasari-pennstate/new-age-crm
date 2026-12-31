-- R2-M5: the scrutiny page opens sealed values (the category certificate number, the passport number and the like) on the web
-- tier, and each is bound to the profile it was sealed for. The page's header therefore says which profile that is. The rest of
-- the function is the one of 20261224210100, unchanged; create or replace keeps its owner and its grants.

-- The page of one application, for a caller app.scrutiny_gate has let through. A file is shown only once it is clean; a newer
-- one still being scanned is only said to be coming.
create or replace function app.scrutiny_page_impl(p_application_id uuid)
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
      'id', a.id, 'lead_id', a.lead_id, 'application_number', a.application_number, 'first_name', l.first_name, 'last_name', l.last_name,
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
