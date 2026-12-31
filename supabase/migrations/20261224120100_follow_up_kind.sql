-- R2-M3 T4: the Follow-ups page names the task the reminder job made, so the list also says which kind each follow-up is. A new column
-- cannot be added to a function's result, so it is made again: the latest definition (20261220300100) with t.kind, and the same owner and grants.
drop function api.list_follow_ups(text, timestamptz, timestamptz, integer);
create function api.list_follow_ups(p_scope text default 'open', p_from timestamptz default null, p_to timestamptz default null, p_limit integer default 200)
returns table (id uuid, subject_id uuid, lead_id uuid, lead_name text, enquiry_ref text, stage text, phone_masked text, due_at timestamptz, status text, assignee_id uuid, assignee_name text, note_enc bytea, completed_at timestamptz, kind text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
begin
  if not app.is_staff() then
    return;
  end if;
  -- A task of a lead that was merged shows under the lead it was merged into.
  return query
  select t.id, t.lead_id, l.id, btrim(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')), l.enquiry_ref, l.stage, l.phone_masked,
         t.due_at, t.status, t.assignee_id, app.staff_display_name(t.assignee_id), t.note_enc, t.completed_at, t.kind
  from app.tasks t
  left join app.editable_history(false, true) h on h.subject_id = t.lead_id
  join app.leads l on l.id = coalesce(h.survivor_id, t.lead_id) and l.deleted_at is null
  where case coalesce(p_scope, 'open')
          when 'overdue' then t.status = 'open' and t.due_at < now()
          when 'today' then t.status = 'open' and t.due_at >= v_day_start and t.due_at < v_day_start + interval '1 day'
          when 'upcoming' then t.status = 'open' and t.due_at >= v_day_start + interval '1 day' and t.due_at < v_day_start + interval '8 days'
          when 'done_today' then t.status = 'done' and t.completed_at >= v_day_start and t.completed_at < v_day_start + interval '1 day'
          when 'range' then t.status <> 'cancelled' and t.due_at >= p_from and t.due_at < p_to
          else t.status = 'open'
        end
  order by t.due_at, t.id
  limit least(greatest(coalesce(p_limit, 200), 0), 1000);
end
$$;
alter function api.list_follow_ups(text, timestamptz, timestamptz, integer) owner to app_owner;
revoke all on function api.list_follow_ups(text, timestamptz, timestamptz, integer) from public;
grant execute on function api.list_follow_ups(text, timestamptz, timestamptz, integer) to authenticated;
