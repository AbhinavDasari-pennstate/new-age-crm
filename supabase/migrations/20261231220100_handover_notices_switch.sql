-- Gate item 5: handover notices stay off until the written clearance is recorded.
--   handover_notices_ref   the reference of that written clearance. It is recorded only when the college's approved service templates
--                          exist too. Empty by default. No screen and no api function sets or shows it: it is set by hand in the database.
-- The daily job reads `cleared` with each notice and gives nothing to a sender while it is false. The list itself is as it was.
alter table app.settings add column handover_notices_ref text;
alter table app.settings add constraint settings_handover_notices_ref check
  (handover_notices_ref is null or (btrim(handover_notices_ref) <> '' and length(handover_notices_ref) <= 200));

-- Owner and grants stay as they are.
create or replace function app.svc_turning18_pending_impl(p_limit integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'case_id', n.case_id, 'lead_id', c.lead_id, 'audience', n.audience, 'kind', n.kind, 'due_on', n.due_on,
           'cleared', exists (select 1 from app.settings s where s.tenant_id = n.tenant_id and s.handover_notices_ref is not null)) order by n.due_on, n.created_at, n.id), '[]'::jsonb)
  from (select * from app.handover_notices x where x.sent_at is null and x.tenant_id = app.tenant_id() order by x.due_on, x.created_at, x.id limit greatest(least(coalesce(p_limit, 100), 500), 1)) n
  join app.handover_cases c on c.id = n.case_id
$$;
