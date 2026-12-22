-- R2-M1: the one way to read an applicant's sensitive record, audited per record (blueprint 4.5 item 10, C-3). Who may read is
-- the table's own policy (app_owner is under forced RLS), so this function adds no rule of its own. It returns the category
-- only. Religion and minority status are behind a reveal with a reason for some readers (4.4), so they get a reader in the
-- milestone that builds that reveal. The encrypted columns are not returned either: nothing writes them yet, and the milestone
-- that does also decides how they are decrypted and revealed.
create function api.get_applicant_sensitive(p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row app.applicant_sensitive;
begin
  select * into v_row from app.applicant_sensitive s where s.lead_id = p_lead_id;
  if not found then
    perform app.audit_denied('sensitive_read', 'no_access', 'applicant_sensitive', p_lead_id::text);
    return jsonb_build_object('granted', false, 'code', 'no_access');
  end if;
  perform app.audit_event(
    'privileged_read', 'applicant_sensitive', p_lead_id::text, array['category'],
    null, jsonb_build_object('kind', 'single_record')
  );
  return jsonb_build_object(
    'granted', true, 'code', 'ok',
    'data', jsonb_build_object('category', v_row.category)
  );
end
$$;

alter function api.get_applicant_sensitive(uuid) owner to app_owner;
revoke all on function api.get_applicant_sensitive(uuid) from public, anon;
grant execute on function api.get_applicant_sensitive(uuid) to authenticated;
