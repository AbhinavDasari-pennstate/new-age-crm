-- A run of assignment is the system's work: it must never cost a person what they typed. The run takes the assignment lock and
-- then, at its first change, a lead's row and the audit chain lock. A person adding an enquiry takes the audit chain lock and
-- then the assignment lock, and a person assigning by hand takes the lead's row first, so a run and a person can end up waiting
-- on each other. The run is the one that gives way: after half a second of waiting for any lock it stops, and the worker tries
-- again a minute later. Half a second is under deadlock_timeout (one second), so PostgreSQL never has to choose whom to abort.
create or replace function api.svc_run_assignment(p_limit integer default 5000, p_lead_ids uuid[] default null)
returns integer
language sql
security definer
set search_path = ''
set lock_timeout = '500ms'
as $$
  select app.assign_unassigned(p_lead_ids, least(greatest(coalesce(p_limit, 5000), 1), 20000))
$$;
