-- Every path that assigns takes the audit chain lock before the assignment lock. api.create_lead already does: it writes its
-- audited rows, then assigns. A run started by the worker or the application took the assignment lock first, so a run and a new
-- enquiry could wait on each other and PostgreSQL would abort one of them, losing the enquiry or the run.
create or replace function api.svc_run_assignment(p_limit integer default 5000, p_lead_ids uuid[] default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('newage.audit_chain', 0));
  return app.assign_unassigned(p_lead_ids, least(greatest(coalesce(p_limit, 5000), 1), 20000));
end
$$;
