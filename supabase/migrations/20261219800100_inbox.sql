-- R1-M11: the inbox (blueprint 7.22): one list of the threads that WhatsApp and SMS replies make, each on the account holder (the
-- number that wrote), the profile picked by staff, the 24 hour window, assign, read, and the numbers on top of the page.
--
-- What R1-M10 left for this milestone (plan/followups.md, "From R1-M10 build", item 4):
--   * a number that several profiles hold stays with the conversation: staff pick the profile here. The pick is stored on the thread and
--     stamped on each message (interactions.picked_at, picked_by), so the page shows it on every message and a change can leave the
--     earlier messages where they were or take them along.
--   * api.queue_reply had no screen and no profile: it now needs the pick, writes the profile on the send (so the sent line lands on that
--     profile's timeline, counts as a contact and shows in api.lead_sends), and a template reply exists for outside the window.
-- Nothing of R1-M10's guards is loosened: reply_block_reason, the claim re-check and the cancel step are untouched; queued_send_block_reason
-- gains one more reason (a template reply to a profile needs its consent); three functions are replaced (apply_inbound_message_impl,
-- mark_sent_impl, queue_reply_impl) and each keeps its text but for the lines named below.
--
-- conversations, interactions with no profile and message_sends say no to every role, so every read and write below is an app function owned
-- by the migration role behind an api function owned by app_owner; each checks the caller (staff, second factor, scope) itself.
-- A thread is in the caller's scope when the caller may send (comm.send) on at least one live profile that holds its number, with that
-- profile's own scope (all, team, own, queue); a number no profile holds (an unknown sender) is, while its text is on hold, in the scope of
-- the people who can both send and turn an enquiry into a lead. A thread with no live profile and no hold (its profiles are all deleted or
-- restricted) and a purged thread are in nobody's.
-- A restricted profile (R1-M12 approved erasure, or the freeze of a profile under 18) is not there: it is not live (erasure_state is not 'none'), so it
-- holds no thread, cannot be picked, is not sent to (a reply that waits for it is cancelled), and its words are not shown in a thread that a
-- sibling's number keeps alive. inbox_restricted.test.sql runs every function of this file against one.

-- ---- what a line remembers about the pick ----------------------------------------------------------------------------------------------

alter table app.interactions
  -- Set when staff chose the profile for this line, or when the line arrived after a choice and followed it. A line that matched one
  -- profile by itself (R1-M10) has none: a later change of the pick never takes it away from that profile.
  add column picked_at timestamptz,
  add column picked_by uuid references app.staff_users (id),
  add constraint interactions_pick check ((picked_by is null or picked_at is not null) and (picked_at is null or lead_id is not null));

-- The pick is the first thing to write conversations.selected_lead_id, a reference with no action on delete. A profile that staff picked on a
-- shared number and that is then frozen would stop the nightly erasure of frozen profiles for the whole tenant (app.svc_erase_frozen_impl
-- deletes the profile). The thread outlives the profile it was picked on: the pick goes to null, as it is when nobody has picked.
alter table app.conversations
  drop constraint conversations_selected_lead_id_fkey,
  add constraint conversations_selected_lead_id_fkey foreign key (selected_lead_id) references app.leads (id) on delete set null;

create index conversations_inbox_idx on app.conversations (tenant_id, last_inbound_at desc) where text_purged_at is null;
-- What the numbers on the page and the count in the navigation look at: the threads with something unread, and the replies made today. The
-- navigation asks on every staff page, so each number is found from its own small set and never by walking every thread.
create index conversations_unread_idx on app.conversations (tenant_id) where unread_count > 0 and text_purged_at is null;
create index interactions_response_idx on app.interactions (tenant_id, occurred_at desc) where direction = 'outbound' and kind in ('call', 'whatsapp', 'sms', 'email');

-- ---- the first response ----------------------------------------------------------------------------------------------------------------------

-- A response to a person: an outbound call, or an outbound WhatsApp, SMS or email that went (sent, delivered, read) or that staff logged by
-- hand; never one that failed, one the person sent, or one the system wrote (R1-M10's app.counts_as_contact decides all of that). A visit or
-- a note is not a call or a message. The one place the first response metric (R1-M15) and the inbox's median first reply take it from.
create function app.counts_as_response(p_kind text, p_direction text, p_delivery_status text, p_actor_kind text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_direction = 'outbound' and p_kind in ('call', 'whatsapp', 'sms', 'email') and app.counts_as_contact(p_kind, p_direction, p_delivery_status, p_actor_kind)
$$;

-- When a profile was first responded to, or null. Reads the lines of the profiles merged into it too, as the timeline does.
create function app.first_response_at(p_lead_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select min(i.occurred_at)
  from app.interactions i
  where i.tenant_id = app.tenant_id() and (i.lead_id = p_lead_id or i.lead_id = any (app.merged_ids(p_lead_id)))
    and app.counts_as_response(i.kind, i.direction, i.delivery_status, i.actor_kind)
$$;

-- ---- the rules of who ---------------------------------------------------------------------------------------------------------------------

-- Does this person hold the permission on any active membership, at any scope? (A counsellor holds comm.send at O.)
create function app.staff_holds(p_staff uuid, p_perm text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from app.staff_users su
    join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
    join app.role_permissions rp on rp.role_id = m.role_id
    join app.permissions p on p.id = rp.permission_id
    where su.id = p_staff and su.status = 'active' and su.deleted_at is null and su.tenant_id = app.tenant_id()
      and p.code = p_perm and not rp.limited
      and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
  )
$$;

-- Could this person send on this profile? The same answer app.can('comm.send', ...) gives that person, worked out for someone other than
-- the caller: a thread is given only to someone who can open it. conversations_scope.test.sql keeps the two from drifting apart.
create function app.staff_can_send_lead(p_staff uuid, l app.leads)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from app.staff_users su
    join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
    join app.role_permissions rp on rp.role_id = m.role_id
    join app.permissions p on p.id = rp.permission_id
    where su.id = p_staff and su.status = 'active' and su.deleted_at is null and su.tenant_id = app.tenant_id() and l.tenant_id = su.tenant_id
      and p.code = 'comm.send' and not rp.limited
      and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
      and (
        rp.scope in ('A', 'Y')
        or (rp.scope = 'T' and m.team_id is not null and l.team_id = m.team_id)
        or (rp.scope = 'O' and l.owner_id = su.id)
        or (rp.scope = 'Q' and l.stage = any (m.queue_stages) and coalesce(l.interested_programme_ids, '{}'::uuid[]) && m.programme_ids)
        or (rp.scope = 'G' and coalesce(l.interested_programme_ids, '{}'::uuid[]) && m.programme_ids)
      )
  )
$$;

-- May the caller send on this profile (live, and in the caller's scope)? Live includes erasure_state 'none': a restricted or frozen profile is not
-- there (R1-M12), so a pick never lands on it and its lines are never moved.
create function app.can_send_on(p_lead_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.leads l
    where l.id = p_lead_id and l.tenant_id = app.tenant_id() and l.deleted_at is null and l.duplicate_of is null
      and l.erasure_state = 'none'
      and app.can('comm.send', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids))
  )
$$;

-- Is the thread in the caller's scope? Staff only, with the second factor, a thread whose text is still held. See the header. The profiles
-- that hold the number are read in one pass and each is asked app.staff_can_send_lead for the caller (the same answer as
-- app.can('comm.send', ...), kept equal by conversations_scope.test.sql, in a quarter of the time: the list asks it for every thread).
create function app.conversation_in_scope(c app.conversations)
returns boolean
language sql
stable
security definer
set search_path = ''
cost 500
as $$
  select app.is_staff() and app.mfa_ok() is true and c.tenant_id = app.tenant_id() and c.text_purged_at is null
    and (
      exists (
        select 1 from app.leads l
        where l.tenant_id = c.tenant_id and l.phone_bidx = c.phone_bidx and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none'
          and app.staff_can_send_lead(app.uid(), l)
      )
      or (
        -- A stranger: the text is held for the enquiry that may follow (R1-M10), and nobody, not even a restricted profile, holds the number. A
        -- number whose profiles are all restricted or deleted is not a stranger: its thread is nobody's.
        c.hold_until is not null
        and not exists (
          select 1 from app.leads l
          where l.tenant_id = c.tenant_id and l.phone_bidx = c.phone_bidx and l.deleted_at is null and l.duplicate_of is null
        )
        and app.staff_holds(app.uid(), 'comm.send') and app.staff_holds(app.uid(), 'lead.create')
      )
    )
$$;

-- The same question for any staff member, by thread id: may this person open it? What the assignment check asks of the person a thread is given to.
create function app.staff_in_conversation_scope(p_staff uuid, p_conversation_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c app.conversations;
  v_live uuid[];
begin
  select * into c from app.conversations x where x.id = p_conversation_id and x.tenant_id = app.tenant_id();
  if not found or c.text_purged_at is not null or not app.staff_holds(p_staff, 'comm.send') then
    return false;
  end if;
  v_live := app.live_leads_for_phone(c.phone_bidx);
  if cardinality(v_live) = 0 then
    return c.hold_until is not null and app.staff_holds(p_staff, 'lead.create')
      and not exists (select 1 from app.leads l where l.tenant_id = c.tenant_id and l.phone_bidx = c.phone_bidx and l.deleted_at is null and l.duplicate_of is null);
  end if;
  return exists (select 1 from app.leads l where l.id = any (v_live) and app.staff_can_send_lead(p_staff, l));
end
$$;

-- The profile a thread is about: the one staff picked while it is still live, else the only live profile that holds the number, else none.
-- The _ids forms ask the same of what the list already holds (the pick and the number), so a page of the list need not fetch each row again.
create function app.conversation_lead_ids(p_selected_lead_id uuid, p_phone_bidx text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_live uuid[] := app.live_leads_for_phone(p_phone_bidx);
begin
  if p_selected_lead_id is not null and p_selected_lead_id = any (v_live) then
    return p_selected_lead_id;
  end if;
  if cardinality(v_live) = 1 then
    return v_live[1];
  end if;
  return null;
end
$$;

create function app.conversation_lead(c app.conversations)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select app.conversation_lead_ids(c.selected_lead_id, c.phone_bidx)
$$;

-- Has the person had the last word? The last message they sent is later than our last response (a call or a message, on the thread or on any
-- profile that holds the number), so someone owes them an answer.
create function app.conversation_awaiting_ids(p_id uuid, p_tenant uuid, p_phone_bidx text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select max(i.occurred_at) from app.interactions i where i.conversation_id = p_id and i.direction = 'inbound'), '-infinity'::timestamptz)
       > coalesce((select max(o.occurred_at) from app.interactions o
                   where o.tenant_id = p_tenant and (o.conversation_id = p_id or o.lead_id = any (app.live_leads_for_phone(p_phone_bidx)))
                     and app.counts_as_response(o.kind, o.direction, o.delivery_status, o.actor_kind)), '-infinity'::timestamptz)
$$;

create function app.conversation_awaiting(c app.conversations)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.conversation_awaiting_ids(c.id, c.tenant_id, c.phone_bidx)
$$;

-- ---- the thread's reply rule ------------------------------------------------------------------------------------------------------------------

-- Who a reply is about, and whether the caller may send it. One row: code null with the profile, or the code that says why not.
--   no_access        the thread is not in the caller's scope
--   no_profile       a stranger's thread, or one still on hold: staff do not answer it (the one automatic reply is all it gets)
--   pick_profile     two or more live profiles hold the number and staff have not picked one
--   profile_not_yours  the profile on the thread is one the caller may not send on: pick one of theirs
create function app.reply_target(p_conversation_id uuid)
returns table (code text, lead_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c app.conversations;
  v_lead uuid;
begin
  select * into c from app.conversations x where x.id = p_conversation_id and x.tenant_id = app.tenant_id();
  if not found or not app.conversation_in_scope(c) then
    return query select 'no_access'::text, null::uuid;
    return;
  end if;
  -- A thread still on hold (R1-M10: a stranger's text kept 7 days) is read-only even once a profile holds the number, until the nightly
  -- job has attached it: app.conversation_phone said no to it, and so does this.
  if c.hold_until is not null or cardinality(app.live_leads_for_phone(c.phone_bidx)) = 0 then
    return query select 'no_profile'::text, null::uuid;
    return;
  end if;
  v_lead := app.conversation_lead(c);
  if v_lead is null then
    return query select 'pick_profile'::text, null::uuid;
    return;
  end if;
  if not app.can_send_on(v_lead) then
    return query select 'profile_not_yours'::text, null::uuid;
    return;
  end if;
  return query select null::text, v_lead;
end
$$;

-- ---- reads ------------------------------------------------------------------------------------------------------------------------------------

create function app.list_conversations_impl(p_filter text, p_limit integer)
returns table (
  id uuid, channel text, phone_masked text, unknown boolean, candidates integer, selected_lead_id uuid, selected_name text, selected_ref text,
  assigned_to uuid, assigned_name text, unread_count integer, last_inbound_at timestamptz, window_closes_at timestamptz, window_open boolean,
  awaiting_reply boolean, answerable boolean, last_at timestamptz, last_direction text, last_body_enc text, server_now timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
begin
  if not app.is_staff() or app.mfa_ok() is not true or not app.staff_holds(app.uid(), 'comm.send') then
    return;
  end if;
  -- The tenant's threads are put in order of their latest activity first (cheap), then handed over one at a time to the scope check (the costly
  -- part), which stops once the page is full: a page costs the checks it takes to find 100 threads the caller may open, not one per thread.
  -- The filters that narrow by a cheap fact (unread, mine, the two hour window) are applied before the order; the two that need more (closing,
  -- unknown) run next to the scope check, still before the cut. Only the page then gets the heavier columns.
  return query
  with keyed as materialized (
    select x as conv, li.occurred_at as last_at, li.direction as last_direction, li.body_enc as last_body, coalesce(li.occurred_at, x.last_inbound_at) as sort_at
    from app.conversations x
    -- The last line's words are not shown when it is filed on a restricted profile (a thread kept for a sibling who holds the same number).
    left join lateral (
      select i.occurred_at, i.direction,
             case when i.lead_id is not null and exists (select 1 from app.leads r where r.id = i.lead_id and r.erasure_state <> 'none') then null else i.body_enc end as body_enc
      from app.interactions i where i.conversation_id = x.id order by i.occurred_at desc, i.id limit 1
    ) li on true
    where x.tenant_id = app.tenant_id() and x.text_purged_at is null
      and (p_filter is distinct from 'unread' or x.unread_count > 0)
      and (p_filter is distinct from 'mine' or x.assigned_to = app.uid())
      and (p_filter is distinct from 'closing' or (x.channel = 'whatsapp' and x.last_inbound_at > v_now - interval '24 hours' and x.last_inbound_at < v_now - interval '22 hours'))
    order by coalesce(li.occurred_at, x.last_inbound_at) desc, x.id
  ), page as (
    select (k.conv).id, (k.conv).tenant_id, (k.conv).channel, (k.conv).phone_masked, (k.conv).phone_bidx, (k.conv).assigned_to, (k.conv).unread_count,
           (k.conv).last_inbound_at, (k.conv).selected_lead_id, (k.conv).hold_until, k.last_at, k.last_direction, k.last_body, k.sort_at
    from keyed k
    where case p_filter
            when 'unknown' then cardinality(app.live_leads_for_phone((k.conv).phone_bidx)) = 0
            -- A window that shuts is a reason to hurry only where staff can answer: not a stranger's thread, not one still on hold.
            when 'closing' then (k.conv).hold_until is null and cardinality(app.live_leads_for_phone((k.conv).phone_bidx)) > 0
                                and app.conversation_awaiting_ids((k.conv).id, (k.conv).tenant_id, (k.conv).phone_bidx)
            else true
          end
      and app.conversation_in_scope(k.conv)
    limit least(greatest(coalesce(p_limit, 100), 1), 200)
  ), shaped as (
    select m.id, m.channel, m.phone_masked,
           v.n = 0 as unknown,
           v.n as candidates,
           app.conversation_lead_ids(m.selected_lead_id, m.phone_bidx) as eff,
           m.assigned_to, m.unread_count, m.last_inbound_at,
           case when m.channel = 'whatsapp' then m.last_inbound_at + interval '24 hours' end as closes,
           app.conversation_awaiting_ids(m.id, m.tenant_id, m.phone_bidx) as awaiting,
           -- The test app.reply_target makes: a stranger's thread or one still on hold is read-only.
           (m.hold_until is null and v.n > 0) as answerable,
           m.last_at, m.last_direction, m.last_body, m.sort_at
    from page m
    cross join lateral (select cardinality(app.live_leads_for_phone(m.phone_bidx)) as n) v
  )
  select s.id, s.channel, s.phone_masked, s.unknown, s.candidates::integer,
         s.eff, case when s.eff is not null and app.can_send_on(s.eff) then (select trim(concat_ws(' ', l.first_name, l.last_name)) from app.leads l where l.id = s.eff) end,
         case when s.eff is not null and app.can_send_on(s.eff) then (select l.enquiry_ref from app.leads l where l.id = s.eff) end,
         s.assigned_to, app.staff_display_name(s.assigned_to), s.unread_count, s.last_inbound_at, s.closes, coalesce(v_now < s.closes, false),
         s.awaiting, s.answerable, s.sort_at, s.last_direction, case when s.last_body is null then null else '\x' || encode(s.last_body, 'hex') end, v_now
  from shaped s
  order by s.sort_at desc, s.id;
end
$$;

create function app.conversation_thread_impl(p_conversation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  c app.conversations;
  v_live uuid[];
  v_eff uuid;
  v_mine uuid[];
  v_unknown boolean;
  v_closes timestamptz;
  v_free text;
  v_tpl text;
  v_conv jsonb;
  v_candidates jsonb;
  v_messages jsonb;
  v_pending jsonb;
begin
  select * into c from app.conversations x where x.id = p_conversation_id and x.tenant_id = app.tenant_id();
  if not found or not app.conversation_in_scope(c) then
    return null;
  end if;
  v_live := app.live_leads_for_phone(c.phone_bidx);
  v_unknown := cardinality(v_live) = 0;
  v_eff := app.conversation_lead(c);
  v_mine := coalesce((select array_agg(u.id) from unnest(v_live) u (id) where app.can_send_on(u.id)), '{}'::uuid[]);
  v_closes := case when c.channel = 'whatsapp' then c.last_inbound_at + interval '24 hours' end;
  if v_unknown or c.hold_until is not null then
    v_free := 'no_profile';
    v_tpl := 'no_profile';
  elsif v_eff is null then
    v_free := 'pick_profile';
    v_tpl := 'pick_profile';
  elsif not (v_eff = any (v_mine)) then
    v_free := 'profile_not_yours';
    v_tpl := 'profile_not_yours';
  else
    v_free := app.reply_block_reason(c.id, null, v_now);
  end if;
  v_conv := jsonb_build_object(
    'id', c.id, 'channel', c.channel, 'phone_masked', c.phone_masked, 'unknown', v_unknown,
    'assigned_to', c.assigned_to, 'assigned_name', app.staff_display_name(c.assigned_to),
    'selected_lead_id', c.selected_lead_id, 'effective_lead_id', case when v_eff = any (v_mine) then v_eff end,
    'needs_pick', v_eff is null and cardinality(v_live) > 1,
    'other_profiles', cardinality(v_live) - cardinality(v_mine),
    'unread_count', c.unread_count, 'last_inbound_at', c.last_inbound_at, 'window_closes_at', v_closes,
    'window_open', coalesce(v_now < v_closes, false), 'free_text_block', v_free, 'template_block', v_tpl, 'awaiting_reply', app.conversation_awaiting(c)
  );
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', l.id, 'name', trim(concat_ws(' ', l.first_name, l.last_name)), 'enquiry_ref', l.enquiry_ref, 'stage', l.stage, 'selected', l.id = v_eff
         ) order by l.first_name, l.id), '[]'::jsonb)
    into v_candidates
    from app.leads l where l.id = any (v_mine);
  select coalesce(jsonb_agg(m order by (m ->> 'occurred_at'), m ->> 'id'), '[]'::jsonb) into v_messages from (
    select jsonb_build_object(
      'id', i.id, 'direction', i.direction, 'kind', i.kind,
      -- The words of a line filed on a restricted profile stay out of a thread that a sibling's number keeps alive.
      'body_enc', case when i.body_enc is null or (i.lead_id is not null and exists (select 1 from app.leads r where r.id = i.lead_id and r.erasure_state <> 'none')) then null
                       else '\x' || encode(i.body_enc, 'hex') end,
      'delivery_status', i.delivery_status, 'failure_code', i.failure_code, 'template_name', (select t.name from app.templates t where t.id = i.template_id),
      'occurred_at', i.occurred_at, 'actor_name', case when i.actor_kind = 'staff' then app.staff_display_name(i.actor_id) end,
      'lead_id', case when i.lead_id = any (v_mine) then i.lead_id end,
      'lead_name', case when i.lead_id = any (v_mine) then (select trim(concat_ws(' ', l.first_name, l.last_name)) from app.leads l where l.id = i.lead_id) end,
      'lead_ref', case when i.lead_id = any (v_mine) then (select l.enquiry_ref from app.leads l where l.id = i.lead_id) end,
      'lead_hidden', i.lead_id is not null and not (i.lead_id = any (v_mine)),
      'picked', i.picked_at is not null
    ) as m
    from app.interactions i
    where i.conversation_id = c.id and i.tenant_id = c.tenant_id
    order by i.occurred_at desc, i.id
    limit 200
  ) x;
  select coalesce(jsonb_agg(p order by (p ->> 'created_at'), p ->> 'id'), '[]'::jsonb) into v_pending from (
    select jsonb_build_object(
      'id', s.id, 'status', s.status, 'cancel_code', s.cancel_code, 'created_at', s.created_at,
      'template_name', (select t.name from app.templates t where t.id = s.template_id),
      'text_enc', case when s.free_text_enc is null then null else '\x' || encode(s.free_text_enc, 'hex') end,
      'queued_by_name', app.staff_display_name(s.queued_by)
    ) as p
    from app.message_sends s
    where s.conversation_id = c.id and s.tenant_id = c.tenant_id and s.status in ('queued', 'sending', 'failed', 'cancelled')
    order by s.created_at desc, s.id
    limit 20
  ) y;
  return jsonb_build_object('now', v_now, 'conversation', v_conv, 'candidates', v_candidates, 'messages', v_messages, 'pending', v_pending);
end
$$;

create function app.inbox_summary_impl()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_unread integer;
  v_closing integer;
  v_replied integer;
  v_median integer;
begin
  if not app.is_staff() or app.mfa_ok() is not true or not app.staff_holds(app.uid(), 'comm.send') then
    return null;
  end if;
  -- The navigation asks this on every staff page, so it never walks every thread. A number can only change on a thread with something unread,
  -- a window that shuts within two hours, or a reply made today: those are found from their own small sets (conversations_unread_idx,
  -- conversations_inbox_idx, interactions_response_idx) and only they get the scope check. A first reply is a response (a call or a message
  -- that went) that follows a message of the person's, the pair taken from the person's first message since the previous response; only
  -- replies made today (Indian time) count, and the minutes are the median of them.
  with cand as (
    select x.id from app.conversations x where x.tenant_id = app.tenant_id() and x.text_purged_at is null and x.unread_count > 0
    union
    select x.id from app.conversations x
    where x.tenant_id = app.tenant_id() and x.text_purged_at is null and x.channel = 'whatsapp'
      and x.last_inbound_at > v_now - interval '24 hours' and x.last_inbound_at < v_now - interval '22 hours'
    union
    select o.conversation_id from app.interactions o
    where o.tenant_id = app.tenant_id() and o.occurred_at >= v_day_start and o.direction = 'outbound' and o.kind in ('call', 'whatsapp', 'sms', 'email')
      and o.conversation_id is not null and app.counts_as_response(o.kind, o.direction, o.delivery_status, o.actor_kind)
    union
    select c.id from app.interactions o
    join app.leads l on l.id = o.lead_id and l.tenant_id = o.tenant_id and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none'
    join app.conversations c on c.tenant_id = l.tenant_id and c.phone_bidx = l.phone_bidx and c.text_purged_at is null
    where o.tenant_id = app.tenant_id() and o.occurred_at >= v_day_start and o.direction = 'outbound' and o.kind in ('call', 'whatsapp', 'sms', 'email')
      and app.counts_as_response(o.kind, o.direction, o.delivery_status, o.actor_kind)
  ), mine as (
    select x.id, x.tenant_id, x.phone_bidx, x.channel, x.unread_count, x.last_inbound_at, x.hold_until
    from app.conversations x
    where x.id in (select id from cand) and x.tenant_id = app.tenant_id() and x.text_purged_at is null and app.conversation_in_scope(x)
  ), counts as (
    select count(*) filter (where m.unread_count > 0)::integer as unread,
           -- Only where staff can answer (not a stranger's thread, not one still on hold): the same rule as the Closing soon filter.
           count(*) filter (where m.channel = 'whatsapp' and v_now < m.last_inbound_at + interval '24 hours'
                              and m.last_inbound_at + interval '24 hours' - v_now < interval '2 hours'
                              and m.hold_until is null and cardinality(app.live_leads_for_phone(m.phone_bidx)) > 0
                              and app.conversation_awaiting_ids(m.id, m.tenant_id, m.phone_bidx))::integer as closing
    from mine m
  ), resp as (
    select m.id as conv, o.occurred_at as at,
           lag(o.occurred_at) over (partition by m.id order by o.occurred_at, o.id) as prev_at
    from mine m
    join app.interactions o on o.tenant_id = m.tenant_id and (o.conversation_id = m.id or o.lead_id = any (app.live_leads_for_phone(m.phone_bidx)))
      and app.counts_as_response(o.kind, o.direction, o.delivery_status, o.actor_kind)
  ), pairs as (
    select r.at as replied_at,
           (select min(i.occurred_at) from app.interactions i
             where i.conversation_id = r.conv and i.direction = 'inbound' and i.occurred_at < r.at and (r.prev_at is null or i.occurred_at > r.prev_at)) as asked_at
    from resp r
  ), firsts as (
    select count(*)::integer as replied,
           round(percentile_cont(0.5) within group (order by extract(epoch from (p.replied_at - p.asked_at)) / 60))::integer as median
    from pairs p where p.asked_at is not null and p.replied_at >= v_day_start
  )
  select c.unread, c.closing, f.replied, f.median into v_unread, v_closing, v_replied, v_median from counts c, firsts f;
  return jsonb_build_object('now', v_now, 'unread', v_unread, 'closing', v_closing, 'first_reply_minutes', v_median, 'replied_today', v_replied);
end
$$;

-- The count beside Inbox in the navigation, which every staff page asks for: the threads with something unread that the caller may open,
-- and no more than 100 of them (the navigation shows 99+), so a page never pays for every thread. The number on the Inbox page is exact.
create function app.inbox_unread_count_impl()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() or app.mfa_ok() is not true or not app.staff_holds(app.uid(), 'comm.send') then
    return null;
  end if;
  return (
    select count(*)::integer from (
      select 1 from app.conversations x
      where x.tenant_id = app.tenant_id() and x.text_purged_at is null and x.unread_count > 0 and app.conversation_in_scope(x)
      limit 100
    ) q
  );
end
$$;

-- ---- writes -------------------------------------------------------------------------------------------------------------------------------------

create function app.pick_conversation_profile_impl(p_conversation_id uuid, p_lead_id uuid, p_move_earlier boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c app.conversations;
  v_now timestamptz := now();
begin
  select * into c from app.conversations x where x.id = p_conversation_id and x.tenant_id = app.tenant_id() for update;
  if not found or not app.conversation_in_scope(c) then
    return jsonb_build_object('picked', false, 'code', 'no_access');
  end if;
  if p_lead_id is null or not (p_lead_id = any (app.live_leads_for_phone(c.phone_bidx))) then
    return jsonb_build_object('picked', false, 'code', 'bad_profile');
  end if;
  if not app.can_send_on(p_lead_id) then
    return jsonb_build_object('picked', false, 'code', 'no_access');
  end if;
  if c.selected_lead_id is distinct from p_lead_id then
    update app.conversations set selected_lead_id = p_lead_id, updated_at = v_now where id = c.id;
  end if;
  -- Every message with no profile takes the pick. With p_move_earlier the messages an earlier pick put on a profile come along, and so do the
  -- replies still waiting; a message that matched one profile by itself (no picked_at) stays where it is. A line or a reply goes only if the
  -- caller may send on the profile it is on now: nobody takes another person's lines to their own profile.
  update app.interactions set lead_id = p_lead_id, picked_at = v_now, picked_by = app.uid()
  where conversation_id = c.id and tenant_id = c.tenant_id and lead_id is distinct from p_lead_id
    and (lead_id is null or (coalesce(p_move_earlier, false) and picked_at is not null and app.can_send_on(lead_id)));
  if coalesce(p_move_earlier, false) then
    update app.message_sends set lead_id = p_lead_id, updated_at = v_now
    where conversation_id = c.id and tenant_id = c.tenant_id and status = 'queued' and lead_id is distinct from p_lead_id and (lead_id is null or app.can_send_on(lead_id));
  end if;
  return jsonb_build_object('picked', true, 'lead_id', p_lead_id);
end
$$;

create function app.assign_conversation_impl(p_conversation_id uuid, p_staff_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c app.conversations;
begin
  select * into c from app.conversations x where x.id = p_conversation_id and x.tenant_id = app.tenant_id() for update;
  if not found or not app.conversation_in_scope(c) then
    return jsonb_build_object('assigned', false, 'code', 'no_access');
  end if;
  if p_staff_id is not null and not app.staff_in_conversation_scope(p_staff_id, c.id) then
    return jsonb_build_object('assigned', false, 'code', 'bad_assignee');
  end if;
  if c.assigned_to is distinct from p_staff_id then
    update app.conversations set assigned_to = p_staff_id, updated_at = now() where id = c.id;
  end if;
  return jsonb_build_object('assigned', true);
end
$$;

create function app.conversation_assignees_impl(p_conversation_id uuid)
returns table (id uuid, name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c app.conversations;
begin
  select * into c from app.conversations x where x.id = p_conversation_id and x.tenant_id = app.tenant_id();
  if not found or not app.conversation_in_scope(c) then
    return;
  end if;
  return query
    select su.id, su.name from app.staff_users su
    where su.tenant_id = app.tenant_id() and su.status = 'active' and su.deleted_at is null and app.staff_in_conversation_scope(su.id, c.id)
    order by su.name, su.id limit 200;
end
$$;

create function app.mark_conversation_read_impl(p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c app.conversations;
begin
  select * into c from app.conversations x where x.id = p_conversation_id and x.tenant_id = app.tenant_id() for update;
  if not found or not app.conversation_in_scope(c) then
    return jsonb_build_object('read', false, 'code', 'no_access');
  end if;
  if c.unread_count > 0 then
    update app.conversations set unread_count = 0, updated_at = now() where id = c.id;
  end if;
  return jsonb_build_object('read', true);
end
$$;

-- R1-M10's function with one change: the send names the profile the thread is about (the pick, or the only live profile that holds the
-- number, as app.reply_target found it just before), so the sent line goes on that profile's timeline and the profile's list of sends shows it.
drop function app.queue_reply_impl(uuid, bytea);
create function app.queue_reply_impl(p_conversation_id uuid, p_text_enc bytea, p_lead_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  c app.conversations;
  v_id uuid;
begin
  select * into c from app.conversations x where x.id = p_conversation_id and x.tenant_id = app.tenant_id();
  insert into app.message_sends (tenant_id, lead_id, conversation_id, channel, free_text_enc, var_count, purpose, dest_bidx, queued_by, created_by)
  values (c.tenant_id, p_lead_id, c.id, c.channel, p_text_enc, 0, 'service_reply', c.phone_bidx, app.uid(), app.uid())
  returning id into v_id;
  return v_id;
end
$$;

create function app.queue_reply_template_impl(p_conversation_id uuid, p_template_id uuid, p_vars_enc bytea, p_var_count integer, p_lead_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  c app.conversations;
  v_id uuid;
begin
  select * into c from app.conversations x where x.id = p_conversation_id and x.tenant_id = app.tenant_id();
  insert into app.message_sends (tenant_id, lead_id, conversation_id, channel, template_id, vars_enc, var_count, purpose, dest_bidx, queued_by, created_by)
  values (c.tenant_id, p_lead_id, c.id, c.channel, p_template_id, case when p_var_count > 0 then p_vars_enc end, p_var_count, 'service_reply', c.phone_bidx, app.uid(), app.uid())
  returning id into v_id;
  return v_id;
end
$$;

-- ---- R1-M10's inbound and sent functions, with the pick -----------------------------------------------------------------------------------------

-- app.apply_inbound_message_impl of 20261219600300, changed in two places: a message that arrives for a number several profiles hold goes on
-- the profile staff picked for the thread, if that profile is still live (stamped picked_at, so a later change can move it); with no pick, or a
-- pick that is no longer true, it stays with the conversation. One live profile still takes it by itself, as before.
create or replace function app.apply_inbound_message_impl(
  p_event_id uuid, p_conversation_id uuid, p_channel text, p_provider_message_id text, p_number_bidx text, p_number_masked text,
  p_number_enc bytea, p_body_enc bytea, p_occurred_at timestamptz, p_now timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_now timestamptz := coalesce(p_now, now());
  v_at timestamptz := least(coalesce(p_occurred_at, v_now), v_now);
  ev app.inbound_events;
  c app.conversations;
  v_leads uuid[];
  v_holders uuid[];
  v_lead uuid;
  v_picked boolean := false;
  v_interaction uuid;
  v_unknown boolean;
  v_template uuid;
  v_reply boolean := false;
begin
  perform set_config('app.job', 'messaging', true);
  select * into ev from app.inbound_events e where e.id = p_event_id and e.tenant_id = v_tenant for update;
  if not found then
    return jsonb_build_object('status', 'unknown_event');
  end if;
  if ev.processed_at is not null then
    return jsonb_build_object('status', 'duplicate');
  end if;
  if p_channel not in ('whatsapp', 'sms') then
    return jsonb_build_object('status', 'bad_channel');
  end if;
  if exists (select 1 from app.interactions i where i.tenant_id = v_tenant and i.kind = p_channel and i.provider_message_id = p_provider_message_id) then
    update app.inbound_events set processed_at = v_now where id = ev.id;
    return jsonb_build_object('status', 'duplicate');
  end if;

  v_leads := app.live_leads_for_phone(p_number_bidx);
  v_unknown := cardinality(v_leads) = 0;
  select * into c from app.conversations x where x.tenant_id = v_tenant and x.channel = p_channel and x.phone_bidx = p_number_bidx for update;
  -- The text arrives encrypted with a conversation id bound in. If the thread already exists under another id (the caller could not
  -- know), nothing is written and the caller encrypts again for the right id.
  if found and c.id <> p_conversation_id then
    return jsonb_build_object('status', 'wrong_conversation', 'conversation_id', c.id);
  end if;
  if not found then
    v_holders := coalesce((select array_agg(distinct a.account_holder_id) from app.account_profile_links a where a.tenant_id = v_tenant and a.lead_id = any (v_leads)), '{}'::uuid[]);
    insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, account_holder_id, first_inbound_at, last_inbound_at, hold_until, unread_count)
    values (p_conversation_id, v_tenant, p_channel, p_number_bidx, p_number_masked, p_number_enc,
            case when cardinality(v_holders) = 1 then v_holders[1] end, v_at, v_at, case when v_unknown then v_at + interval '7 days' end, 1)
    returning * into c;
  else
    -- A number that wrote, was purged, and writes again starts a new hold; the one reply is not owed twice.
    update app.conversations set
      last_inbound_at = greatest(last_inbound_at, v_at), unread_count = unread_count + 1, updated_at = v_now,
      text_purged_at = case when text_purged_at is not null then null else text_purged_at end,
      phone_enc = case when text_purged_at is not null then p_number_enc else phone_enc end,
      hold_until = case when text_purged_at is not null and v_unknown then v_at + interval '7 days' else hold_until end
    where id = c.id returning * into c;
  end if;

  -- One profile holds the number: the line goes on its timeline. Two or more: it goes on the profile staff picked for this thread, if one is
  -- picked and still live, and otherwise stays with the conversation, for staff to pick. None: it stays with the conversation.
  v_lead := case when cardinality(v_leads) = 1 then v_leads[1] when c.selected_lead_id = any (v_leads) then c.selected_lead_id end;
  v_picked := v_lead is not null and cardinality(v_leads) <> 1;
  insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, body_enc, provider_message_id, actor_kind, occurred_at, created_by, picked_at)
  values (v_tenant, v_lead, c.id, p_channel, 'inbound', p_body_enc, p_provider_message_id, 'system', v_at, null, case when v_picked then v_now end)
  returning id into v_interaction;
  if v_lead is not null then
    update app.leads set last_activity_at = v_at, updated_at = v_now where id = v_lead;
  end if;

  -- An unknown sender gets one reply, ever: the update that claims it is the lock.
  if v_unknown and c.auto_reply_at is null then
    select t.id into v_template from app.templates t
      where t.tenant_id = v_tenant and t.system_use = 'unknown_sender_reply' and t.active and t.channel = p_channel
      order by (t.language = 'en') desc limit 1;
    if v_template is not null and app.reply_block_reason(c.id, v_template, v_now) is null then
      update app.conversations set auto_reply_at = v_now where id = c.id and auto_reply_at is null;
      if found then
        insert into app.message_sends (tenant_id, conversation_id, channel, template_id, var_count, purpose, dest_bidx, scheduled_at)
        values (v_tenant, c.id, p_channel, v_template, 0, 'service_reply', c.phone_bidx, v_now);
        v_reply := true;
      end if;
    end if;
  end if;

  update app.inbound_events set processed_at = v_now where id = ev.id;
  return jsonb_build_object('status', 'applied', 'conversation_id', c.id, 'interaction_id', v_interaction, 'unknown', v_unknown, 'reply_queued', v_reply);
end
$$;

-- app.mark_sent_impl of 20261219600300, changed in one place: the line of a reply to a conversation is stamped picked_at (and picked_by, the
-- person who wrote it) when the send names a profile and the number is held by more than one, so a later change of the pick can move it with
-- the rest of the thread.
create or replace function app.mark_sent_impl(p_send_id uuid, p_provider text, p_provider_message_id text, p_body_enc bytea, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  s app.message_sends;
  v_lead uuid;
  v_interaction uuid;
  v_stamp boolean;
begin
  perform set_config('app.job', 'messaging', true);
  select * into s from app.message_sends x where x.id = p_send_id and x.tenant_id = app.tenant_id() for update;
  if not found then
    return jsonb_build_object('status', 'unknown_send');
  end if;
  if s.status = 'sent' then
    return jsonb_build_object('status', 'already_sent', 'interaction_id', s.interaction_id);
  end if;
  v_lead := s.lead_id;
  if v_lead is null then
    v_lead := (select l[1] from (select app.live_leads_for_phone(c.phone_bidx) as l from app.conversations c where c.id = s.conversation_id) q where cardinality(l) = 1);
  end if;
  -- Stamped as chosen only where there was a choice: two or more live profiles held the number. A one-profile thread's line is that profile's by
  -- the number, and a pick made later must never take it away.
  v_stamp := s.conversation_id is not null and s.lead_id is not null
    and cardinality(app.live_leads_for_phone((select c.phone_bidx from app.conversations c where c.id = s.conversation_id))) > 1;
  insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, body_enc, template_id, provider_message_id, delivery_status, delivery_updated_at,
                                actor_id, actor_kind, occurred_at, picked_at, picked_by)
  values (s.tenant_id, v_lead, s.conversation_id, s.channel, 'outbound', p_body_enc, s.template_id, p_provider_message_id, 'sent', v_now,
          s.queued_by, case when s.queued_by is null then 'system' else 'staff' end, v_now, case when v_stamp then v_now end, case when v_stamp then s.queued_by end)
  returning id into v_interaction;
  update app.message_sends set status = 'sent', sent_at = v_now, provider_message_id = p_provider_message_id, interaction_id = v_interaction, updated_at = v_now where id = s.id;
  if v_lead is not null then
    update app.leads set last_activity_at = v_now, updated_at = v_now where id = v_lead;
  end if;
  return jsonb_build_object('status', 'sent', 'interaction_id', v_interaction);
end
$$;

-- ---- the api ----------------------------------------------------------------------------------------------------------------------------------------

create function api.list_conversations(p_filter text default 'all', p_limit integer default 100)
returns table (
  id uuid, channel text, phone_masked text, unknown boolean, candidates integer, selected_lead_id uuid, selected_name text, selected_ref text,
  assigned_to uuid, assigned_name text, unread_count integer, last_inbound_at timestamptz, window_closes_at timestamptz, window_open boolean,
  awaiting_reply boolean, answerable boolean, last_at timestamptz, last_direction text, last_body_enc text, server_now timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select * from app.list_conversations_impl(p_filter, p_limit)
$$;

create function api.conversation_thread(p_conversation_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select app.conversation_thread_impl(p_conversation_id)
$$;

create function api.inbox_summary()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select app.inbox_summary_impl()
$$;

create function api.conversation_assignees(p_conversation_id uuid)
returns table (id uuid, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select * from app.conversation_assignees_impl(p_conversation_id)
$$;

-- Pick the profile a thread is about. Anyone who may send on that profile and open the thread. p_move_earlier: take the earlier messages
-- an earlier pick put on a profile, and the replies still waiting, to this one too.
create function api.pick_conversation_profile(p_conversation_id uuid, p_lead_id uuid, p_move_earlier boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  if app.mfa_ok() is not true then
    perform app.audit_denied('pick', 'mfa_required', 'conversations', p_conversation_id::text);
    return jsonb_build_object('picked', false, 'code', 'mfa_required');
  end if;
  v := app.pick_conversation_profile_impl(p_conversation_id, p_lead_id, p_move_earlier);
  if (v ->> 'picked')::boolean is not true then
    perform app.audit_denied('pick', v ->> 'code', 'conversations', p_conversation_id::text);
  end if;
  return v;
end
$$;

-- Give a thread to someone who can open it, or to nobody (p_staff_id null).
create function api.assign_conversation(p_conversation_id uuid, p_staff_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  if app.mfa_ok() is not true then
    perform app.audit_denied('assign', 'mfa_required', 'conversations', p_conversation_id::text);
    return jsonb_build_object('assigned', false, 'code', 'mfa_required');
  end if;
  v := app.assign_conversation_impl(p_conversation_id, p_staff_id);
  if (v ->> 'assigned')::boolean is not true then
    perform app.audit_denied('assign', v ->> 'code', 'conversations', p_conversation_id::text);
  end if;
  return v;
end
$$;

create function api.mark_conversation_read(p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  if app.mfa_ok() is not true then
    perform app.audit_denied('read', 'mfa_required', 'conversations', p_conversation_id::text);
    return jsonb_build_object('read', false, 'code', 'mfa_required');
  end if;
  v := app.mark_conversation_read_impl(p_conversation_id);
  if (v ->> 'read')::boolean is not true then
    perform app.audit_denied('read', v ->> 'code', 'conversations', p_conversation_id::text);
  end if;
  return v;
end
$$;

-- R1-M10's reply into a conversation, with the pick: free text inside the 24 hour window, on WhatsApp, on the profile the thread is about.
create or replace function api.queue_reply(p_conversation_id uuid, p_text_enc bytea)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t record;
  v_code text;
  v_id uuid;
begin
  if app.mfa_ok() is not true then
    perform app.audit_denied('send', 'mfa_required', 'message_sends', p_conversation_id::text);
    return jsonb_build_object('queued', false, 'code', 'mfa_required');
  end if;
  select * into t from app.reply_target(p_conversation_id);
  if t.code is not null then
    perform app.audit_denied(case when t.code = 'no_access' then 'send' else 'send_refused' end, t.code, 'message_sends', p_conversation_id::text);
    return jsonb_build_object('queued', false, 'code', t.code);
  end if;
  if p_text_enc is null or octet_length(p_text_enc) = 0 then
    return jsonb_build_object('queued', false, 'code', 'empty');
  end if;
  v_code := app.reply_block_reason(p_conversation_id, null, now());
  if v_code is not null then
    perform app.audit_denied('send_refused', v_code, 'message_sends', p_conversation_id::text);
    return jsonb_build_object('queued', false, 'code', v_code);
  end if;
  v_id := app.queue_reply_impl(p_conversation_id, p_text_enc, t.lead_id);
  return jsonb_build_object('queued', true, 'id', v_id);
end
$$;

-- An approved template into a conversation: the way to answer once the window has shut (and the only way on SMS). Utility and
-- authentication templates only, to a profile that gave the consent the template needs; the values arrive as ciphertext bound to the conversation.
create function api.queue_reply_template(p_conversation_id uuid, p_template_id uuid, p_vars_enc bytea, p_var_count integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t record;
  v_vars integer;
  v_code text;
  v_id uuid;
begin
  if app.mfa_ok() is not true then
    perform app.audit_denied('send', 'mfa_required', 'message_sends', p_conversation_id::text);
    return jsonb_build_object('queued', false, 'code', 'mfa_required');
  end if;
  select * into t from app.reply_target(p_conversation_id);
  if t.code is not null then
    perform app.audit_denied(case when t.code = 'no_access' then 'send' else 'send_refused' end, t.code, 'message_sends', p_conversation_id::text);
    return jsonb_build_object('queued', false, 'code', t.code);
  end if;
  v_code := app.reply_block_reason(p_conversation_id, p_template_id, now());
  if v_code is not null then
    perform app.audit_denied('send_refused', v_code, 'message_sends', p_conversation_id::text);
    return jsonb_build_object('queued', false, 'code', v_code);
  end if;
  -- A template to a profile is a message to that person: their consent for the template's purpose, as every send needs it (the guard the queue,
  -- the cancel step and the claim all ask). reply_target named the profile, so it is never null here.
  v_code := app.send_block_reason(t.lead_id, p_template_id, now());
  if v_code is not null then
    perform app.audit_denied('send_refused', v_code, 'message_sends', p_conversation_id::text);
    return jsonb_build_object('queued', false, 'code', v_code);
  end if;
  select x.variable_count into v_vars from app.templates x where x.id = p_template_id and x.tenant_id = app.tenant_id();
  if p_var_count is distinct from v_vars or (v_vars > 0 and (p_vars_enc is null or octet_length(p_vars_enc) = 0)) then
    return jsonb_build_object('queued', false, 'code', 'bad_variables');
  end if;
  v_id := app.queue_reply_template_impl(p_conversation_id, p_template_id, p_vars_enc, p_var_count, t.lead_id);
  return jsonb_build_object('queued', true, 'id', v_id);
end
$$;

create function api.inbox_unread_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select app.inbox_unread_count_impl()
$$;

-- R1-M10's decision for a queued send, with one addition: a reply to a conversation that carries a template and a profile is a message to that
-- person, so it needs the consent too, and a withdrawal (or a profile held or erased since) cancels it, in the cycle and again just before it leaves.
-- Free text on a profile has no consent to ask for but needs the profile to be live still. The automatic reply to an unknown sender (no profile) is decided as before.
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

-- ---- ownership and grants -------------------------------------------------------------------------------------------------------------------------

do
$$
declare
  f text;
begin
  foreach f in array array[
    'api.list_conversations(text, integer)', 'api.conversation_thread(uuid)', 'api.inbox_summary()', 'api.conversation_assignees(uuid)',
    'api.pick_conversation_profile(uuid, uuid, boolean)', 'api.assign_conversation(uuid, uuid)', 'api.mark_conversation_read(uuid)',
    'api.queue_reply(uuid, bytea)', 'api.queue_reply_template(uuid, uuid, bytea, integer)', 'api.inbox_unread_count()'
  ]
  loop
    execute format('alter function %s owner to app_owner', f);
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;

revoke all on function
  app.staff_holds(uuid, text), app.staff_can_send_lead(uuid, app.leads), app.can_send_on(uuid), app.conversation_in_scope(app.conversations),
  app.staff_in_conversation_scope(uuid, uuid), app.conversation_lead(app.conversations), app.conversation_awaiting(app.conversations), app.conversation_lead_ids(uuid, text), app.conversation_awaiting_ids(uuid, uuid, text),
  app.counts_as_response(text, text, text, text), app.first_response_at(uuid), app.reply_target(uuid),
  app.list_conversations_impl(text, integer), app.conversation_thread_impl(uuid), app.inbox_summary_impl(),
  app.pick_conversation_profile_impl(uuid, uuid, boolean), app.assign_conversation_impl(uuid, uuid), app.conversation_assignees_impl(uuid),
  app.mark_conversation_read_impl(uuid), app.queue_reply_template_impl(uuid, uuid, bytea, integer, uuid), app.queue_reply_impl(uuid, bytea, uuid),
  app.inbox_unread_count_impl()
from public;
grant execute on function
  app.staff_holds(uuid, text), app.staff_can_send_lead(uuid, app.leads), app.can_send_on(uuid), app.conversation_in_scope(app.conversations),
  app.staff_in_conversation_scope(uuid, uuid), app.conversation_lead(app.conversations), app.conversation_awaiting(app.conversations), app.conversation_lead_ids(uuid, text), app.conversation_awaiting_ids(uuid, uuid, text),
  app.counts_as_response(text, text, text, text), app.first_response_at(uuid), app.reply_target(uuid),
  app.list_conversations_impl(text, integer), app.conversation_thread_impl(uuid), app.inbox_summary_impl(),
  app.pick_conversation_profile_impl(uuid, uuid, boolean), app.assign_conversation_impl(uuid, uuid), app.conversation_assignees_impl(uuid),
  app.mark_conversation_read_impl(uuid), app.queue_reply_template_impl(uuid, uuid, bytea, integer, uuid), app.queue_reply_impl(uuid, bytea, uuid),
  app.inbox_unread_count_impl()
to app_owner;
