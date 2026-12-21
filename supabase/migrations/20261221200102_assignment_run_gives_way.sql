-- A run of assignment is the system's work: it must never cost a person what they typed. A run and a person take their locks in
-- different orders (a run: the assignment lock, a lead's row, the audit chain lock, a rule's row; a person adding an enquiry: the
-- audit chain lock, then the assignment lock; a person assigning by hand or editing a rule: the row, then the audit chain lock),
-- so they can end up waiting on each other, and no single order suits every path. The run is the one that gives way. It stops
-- after a fifth of a second of waiting for any lock, and the worker asks for a hundred leads at a time, a few hundredths of a
-- second of work (1,000 leads took 346 ms). So a run that someone is waiting on has finished or given up well inside
-- deadlock_timeout (one second), PostgreSQL never has to choose whom to abort, and the worker tries again a minute later.
create or replace function api.svc_run_assignment(p_limit integer default 5000, p_lead_ids uuid[] default null)
returns integer
language sql
security definer
set search_path = ''
set lock_timeout = '200ms'
as $$
  select app.assign_unassigned(p_lead_ids, least(greatest(coalesce(p_limit, 5000), 1), 20000))
$$;
