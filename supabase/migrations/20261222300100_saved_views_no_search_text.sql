-- R1 security review, findings 2 and 3. The text of a Leads search is a name or a phone number, and a saved view can be shared with the
-- owner's team, who would read it in full where the list shows a masked number. A saved view keeps the filters and never the search text:
-- api.save_view drops it, and the views already saved lose it.
create or replace function api.save_view(p_name text, p_filters jsonb, p_share boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_team uuid;
  v_id uuid;
begin
  if nullif(btrim(p_name), '') is null or jsonb_typeof(coalesce(p_filters, '{}'::jsonb)) <> 'object' then
    return jsonb_build_object('saved', false, 'code', 'bad_input');
  end if;
  if coalesce(p_share, false) then
    select t into v_team from unnest(app.my_teams()) t order by t limit 1;
    if v_team is null then
      return jsonb_build_object('saved', false, 'code', 'no_team');
    end if;
  end if;
  insert into app.saved_views (tenant_id, owner_id, team_id, name, filters, created_by)
  values (app.tenant_id(), app.uid(), v_team, left(btrim(p_name), 60), coalesce(p_filters, '{}'::jsonb) - 'q', app.uid())
  returning id into v_id;
  return jsonb_build_object('saved', true, 'id', v_id);
end
$$;

update app.saved_views set filters = filters - 'q', updated_at = now() where filters ? 'q';
