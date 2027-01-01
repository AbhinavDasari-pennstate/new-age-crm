-- R1 gate, items 1 and 4: what a deletion leaves behind (blueprint 2.4, 7.30).
--
-- When the nightly purge or the frozen profile job deletes a person, no sign-in record and no thread of theirs stays, and one odd
-- person never stops the job for the whole college. Freeze and restriction stay two states: nothing here sets either.
--   1. A thread on a number no other profile holds is cleared before the profiles go, so the next message from that number starts a
--      new thread, with a new seven day hold.
--   2. The frozen profile job deletes the person whole: the profile and every profile merged into it.
--   3. The purge removes the sign-in record with the last of an account's profiles.
--   4. A send that points at a line of the timeline does not stop the deletion of that line.
--   5. The account a student made for a claim at 18 that was not finished goes when an erasure is approved, with the case that named it.

-- ---- 1. the threads of the numbers that go ----------------------------------------------------------------------------------

-- What app.restrict_family does for the numbers of an approved erasure, for the numbers of the profiles about to be deleted: every
-- number one of them holds, and every number of a thread they are tied to (a line of theirs is in it, or it has one of them selected:
-- a number corrected since, or replaced at 18), that no other live profile holds (a sibling on a parent's number does hold it, a
-- frozen one too). Call it before the rows go, while they still carry their numbers and lines.
create function app.clear_unshared_threads(p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bidx text[];
  v_conv uuid[];
begin
  select coalesce(array_agg(n.bidx), '{}') into v_bidx
  from (
    select x.phone_bidx as bidx from app.leads x where x.id = any (p_ids) and x.tenant_id = app.tenant_id() and x.phone_bidx is not null
    union
    select c.phone_bidx from app.conversations c
    where c.tenant_id = app.tenant_id()
      and (c.selected_lead_id = any (p_ids) or c.id in (select i.conversation_id from app.interactions i where i.lead_id = any (p_ids)))
  ) n
  where not exists (
    select 1 from app.leads o
    where o.tenant_id = app.tenant_id() and o.phone_bidx = n.bidx and not (o.id = any (p_ids)) and o.deleted_at is null and o.duplicate_of is null
  );

  with cleared as (
    update app.conversations
       set phone_enc = ''::bytea, phone_bidx = 'erased-' || id::text, phone_masked = 'xxxx', text_purged_at = coalesce(text_purged_at, now()),
           unread_count = 0, hold_until = null, account_holder_id = null, selected_lead_id = null, updated_at = now()
     where tenant_id = app.tenant_id() and phone_bidx = any (v_bidx)
    returning id
  )
  select coalesce(array_agg(id), '{}') into v_conv from cleared;
  update app.interactions set body_enc = null where tenant_id = app.tenant_id() and conversation_id = any (v_conv) and lead_id is null and body_enc is not null;
  update app.inbound_events set payload_enc = ''::bytea, phone_bidx = null where tenant_id = app.tenant_id() and phone_bidx = any (v_bidx);
  update app.message_sends set status = 'cancelled', cancel_code = 'lead_unavailable', updated_at = now()
   where tenant_id = app.tenant_id() and status = 'queued' and conversation_id = any (v_conv);
  update app.message_sends
     set dest_bidx = 'erased', vars_enc = null, free_text_enc = case when free_text_enc is null then null else ''::bytea end, updated_at = now()
   where tenant_id = app.tenant_id() and conversation_id = any (v_conv) and (dest_bidx <> 'erased' or vars_enc is not null or octet_length(free_text_enc) > 0);
end
$$;

revoke all on function app.clear_unshared_threads(uuid[]) from public;
grant execute on function app.clear_unshared_threads(uuid[]) to app_owner;

-- ---- 2. the frozen profile goes whole ---------------------------------------------------------------------------------------

-- app.svc_erase_frozen_impl of 20261219400300, changed: the profile goes with every profile merged into it (a frozen profile that is
-- itself a merged duplicate takes only itself and what was merged into it, never its survivor), a legal hold on any of those spares
-- them all, and the threads of their numbers are cleared first. One count for each person.
create or replace function app.svc_erase_frozen_impl(p_on date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_ids uuid[];
  v_n integer := 0;
begin
  perform set_config('app.job', 'erase_frozen', true);
  if p_on is null then
    raise exception 'the erasure needs the day' using errcode = '22023';
  end if;
  -- Survivors first, so that a person whose merged duplicate is frozen too is counted once.
  for r in
    select l.id from app.leads l
    where l.tenant_id = app.tenant_id() and l.frozen_at is not null and l.erase_after <= p_on
      and not exists (select 1 from app.account_profile_links k where k.lead_id = l.id and k.owner and k.relation in ('parent', 'legal_guardian'))
    order by (l.duplicate_of is not null), l.id
  loop
    with recursive down as (
      select l.id from app.leads l where l.id = r.id and l.tenant_id = app.tenant_id()
      union
      select c.id from app.leads c join down d on c.duplicate_of = d.id where c.tenant_id = app.tenant_id()
    )
    select coalesce(array_agg(id), '{}') into v_ids from down;
    -- Empty: it went with its survivor a moment ago.
    continue when cardinality(v_ids) = 0 or exists (select 1 from app.leads f where f.id = any (v_ids) and f.legal_hold);
    update app.account_holders h set deleted_at = coalesce(h.deleted_at, now()), updated_at = now()
    where h.id in (select k.account_holder_id from app.account_profile_links k where k.lead_id = any (v_ids) and k.relation = 'self');
    perform app.clear_unshared_threads(v_ids);
    delete from app.leads where id = any (v_ids);
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('erased', v_n);
end
$$;

-- ---- 3. the purge takes the sign-in with it --------------------------------------------------------------------------------

-- The accounts among these that nothing uses any more: no profile link and no turning-18 case names them. Their sign-in record goes
-- in the same transaction, unless a staff member uses it. Called by the purge and by the approval of an erasure.
create function app.delete_unused_accounts(p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_holders uuid[];
begin
  select coalesce(array_agg(h.id), '{}') into v_holders
  from app.account_holders h
  where h.id = any (p_ids) and h.tenant_id = app.tenant_id()
    and not exists (select 1 from app.account_profile_links k where k.account_holder_id = h.id)
    and not exists (select 1 from app.handover_cases c where c.parent_account_id = h.id or c.student_account_id = h.id);
  update app.conversations set account_holder_id = null where tenant_id = app.tenant_id() and account_holder_id = any (v_holders);
  delete from app.account_holders where id = any (v_holders);
  delete from auth.users u where u.id = any (v_holders) and not exists (select 1 from app.staff_users s where s.id = u.id);
end
$$;

revoke all on function app.delete_unused_accounts(uuid[]) from public;
grant execute on function app.delete_unused_accounts(uuid[]) to app_owner;

-- app.purge_delete of 20261219700500, changed: the threads are cleared first, the accounts looked at include those a turning-18 case
-- of these profiles names, an account another case still names is kept (with its sign-in), and the sign-in record of an account that
-- goes is removed in the same transaction unless a staff member uses it.
create or replace function app.purge_delete(p_ids uuid[], p_now timestamptz)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_holders uuid[];
  v_n integer;
begin
  if cardinality(p_ids) = 0 then
    return 0;
  end if;
  select coalesce(array_agg(distinct x.id), '{}') into v_holders
  from (
    select k.account_holder_id as id from app.account_profile_links k where k.lead_id = any (p_ids)
    union all
    select c.parent_account_id from app.handover_cases c where c.lead_id = any (p_ids)
    union all
    select c.student_account_id from app.handover_cases c where c.lead_id = any (p_ids)
  ) x;
  update app.privacy_requests
     set details_enc = null, response_enc = null,
         status = case when status in ('open', 'awaiting_second', 'approved') then 'completed' else status end,
         outcome = case when status in ('open', 'awaiting_second', 'approved') then 'erased' else outcome end,
         closed_at = coalesce(closed_at, p_now), closed_by = case when closed_at is null then null else closed_by end,
         actions_taken = actions_taken || '"hard_deleted"'::jsonb, updated_at = now()
   where lead_id = any (p_ids) and tenant_id = app.tenant_id();
  perform app.clear_unshared_threads(p_ids);
  -- A thread that selected one of these profiles, or belongs to an account that goes with them, keeps its row and stops pointing there.
  update app.conversations set selected_lead_id = null where selected_lead_id = any (p_ids) and tenant_id = app.tenant_id();
  delete from app.leads where id = any (p_ids) and tenant_id = app.tenant_id();
  get diagnostics v_n = row_count;
  perform app.delete_unused_accounts(v_holders);
  return v_n;
end
$$;

-- ---- 4. a send does not hold on to its line ---------------------------------------------------------------------------------

-- The automatic reply to an unknown sender points at a line that later moves to the profile of the person, once they enquire. With
-- no action on delete, deleting that person failed and took the whole nightly run with it.
alter table app.message_sends drop constraint message_sends_interaction_id_fkey;
alter table app.message_sends add constraint message_sends_interaction_id_fkey
  foreign key (interaction_id) references app.interactions (id) on delete set null;

-- ---- 5. an unfinished claim at 18 leaves no account -------------------------------------------------------------------------

-- app.restrict_family of 20261219700300, changed: the account a student made for a claim that was not finished goes with the case,
-- which is the only thing that names it, so the purge a year later could not find it.
create or replace function app.restrict_family(p_lead uuid, p_request uuid, p_actor uuid)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[] := app.privacy_family(p_lead);
  v_last timestamptz := app.family_last_processing(p_lead);
  v_done text[] := '{}';
  v_n integer;
  v_bidx text[];
  v_conv uuid[];
  v_students uuid[];
  v_msg boolean := false;
  v_late text[] := '{}';
  r record;
begin
  -- The numbers that belong to this person alone: a number no live profile outside the family also holds (a sibling on a parent's number
  -- does hold it, so that thread is not the erased person's to take). What messaging keyed by those numbers goes with the person (R1-M10
  -- followup 11). Read before the update below clears the indexes.
  select coalesce(array_agg(distinct x.phone_bidx), '{}') into v_bidx
  from app.leads x
  where x.id = any (v_ids) and x.tenant_id = app.tenant_id() and x.erasure_state = 'none' and x.phone_bidx is not null
    and not exists (
      select 1 from app.leads o
      where o.tenant_id = x.tenant_id and o.phone_bidx = x.phone_bidx and not (o.id = any (v_ids))
        and o.deleted_at is null and o.duplicate_of is null and o.erasure_state = 'none'
    );
  perform set_config('app.erasure', 'on', true);
  -- One floor date for the whole person: a year after the latest thing done on any of their profiles.
  update app.leads
     set erasure_state = 'restricted', restricted_at = now(), erasure_request_id = p_request,
         phone_bidx = null, phone_masked = null, email_bidx = null, email_masked = null,
         erase_after = (v_last + make_interval(days => app.erasure_floor_days()))::date,
         updated_at = now()
   where id = any (v_ids) and tenant_id = app.tenant_id() and erasure_state = 'none';
  get diagnostics v_n = row_count;
  perform set_config('app.erasure', 'off', true);
  if v_n > 0 then v_done := array_append(v_done, 'restricted'::text); end if;

  -- The contact ciphertext goes at once: nothing needs it while the person is restricted, and it is the part that can reach them.
  delete from app.lead_contact where lead_id = any (v_ids) and tenant_id = app.tenant_id();
  get diagnostics v_n = row_count;
  if v_n > 0 then v_done := array_append(v_done, 'contact_deleted'::text); end if;

  -- Messaging. A thread that selected one of these profiles stops pointing at it (the purge could not delete the profile otherwise).
  -- The threads of the person's own numbers lose the number and the words that belong to no profile, the raw events of those numbers are
  -- emptied and lose the index, and what is queued for the person or in those threads is cancelled. The rows stay, so a provider that
  -- retries is still recognised and the purge has nothing left to trip on.
  -- A turning-18 case that is still open holds the contact the student sealed on it, and the daily scan would carry it to the handover: it
  -- goes with the person (its notices with it), and the scan no longer opens one. A case already claimed holds no contact and stays as history.
  select coalesce(array_agg(student_account_id), '{}') into v_students
  from app.handover_cases where lead_id = any (v_ids) and tenant_id = app.tenant_id() and status <> 'claimed';
  delete from app.handover_cases where lead_id = any (v_ids) and tenant_id = app.tenant_id() and status <> 'claimed';
  get diagnostics v_n = row_count;
  if v_n > 0 then v_late := array_append(v_late, 'handover_closed'::text); end if;
  perform app.delete_unused_accounts(v_students);

  update app.conversations set selected_lead_id = null, updated_at = now() where selected_lead_id = any (v_ids) and tenant_id = app.tenant_id();
  with cleared as (
    update app.conversations
       set phone_enc = ''::bytea, phone_bidx = 'erased-' || id::text, phone_masked = 'xxxx', text_purged_at = coalesce(text_purged_at, now()),
           unread_count = 0, hold_until = null, account_holder_id = null, selected_lead_id = null, updated_at = now()
     where tenant_id = app.tenant_id() and phone_bidx = any (v_bidx)
    returning id
  )
  select coalesce(array_agg(id), '{}') into v_conv from cleared;
  if cardinality(v_conv) > 0 then
    v_msg := true;
    update app.interactions set body_enc = null where tenant_id = app.tenant_id() and conversation_id = any (v_conv) and lead_id is null and body_enc is not null;
  end if;
  update app.inbound_events set payload_enc = ''::bytea, phone_bidx = null
   where tenant_id = app.tenant_id() and phone_bidx = any (v_bidx);
  get diagnostics v_n = row_count;
  if v_n > 0 then v_msg := true; end if;
  update app.message_sends set status = 'cancelled', cancel_code = 'lead_unavailable', updated_at = now()
   where tenant_id = app.tenant_id() and status = 'queued' and (lead_id = any (v_ids) or conversation_id = any (v_conv));
  get diagnostics v_n = row_count;
  if v_n > 0 then v_late := array_append(v_late, 'sends_cancelled'::text); end if;
  update app.message_sends
     set dest_bidx = 'erased', vars_enc = null, free_text_enc = case when free_text_enc is null then null else ''::bytea end, updated_at = now()
   where tenant_id = app.tenant_id() and (lead_id = any (v_ids) or conversation_id = any (v_conv)) and (dest_bidx <> 'erased' or vars_enc is not null or octet_length(free_text_enc) > 0);
  get diagnostics v_n = row_count;
  if v_n > 0 then v_msg := true; end if;
  if v_msg then v_late := array_append(v_late, 'messaging_cleared'::text); end if;

  -- Every consent still in force is withdrawn, on the profile it was given on. The ledger keeps both rows: the proof of consent stays.
  -- A consent the handover at 18 retired (R1-M7) is not in force, so nothing is written for it: the parent's word is not the adult's.
  v_n := 0;
  for r in
    select distinct on (c.lead_id, c.purpose) c.* from app.consents c
    where c.lead_id = any (v_ids) and c.tenant_id = app.tenant_id()
    order by c.lead_id, c.purpose, c.seq desc
  loop
    continue when not app.consent_in_force(r.lead_id, r.purpose);
    insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel, created_by)
    values (r.tenant_id, r.lead_id, r.purpose, now(), r.notice_id, 'erasure', p_actor);
    v_n := v_n + 1;
  end loop;
  if v_n > 0 then v_done := array_append(v_done, 'consents_withdrawn'::text); end if;

  update app.tasks set status = 'cancelled', updated_at = now() where lead_id = any (v_ids) and tenant_id = app.tenant_id() and status = 'open';
  get diagnostics v_n = row_count;
  if v_n > 0 then v_done := array_append(v_done, 'follow_ups_cancelled'::text); end if;
  return v_done || v_late;
end
$$;
