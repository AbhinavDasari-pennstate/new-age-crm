-- R3-M3: the Communications figures (blueprint 7.5): are our messages arriving and getting answers. Counts only, per channel, for a
-- range of IST days and the equal range before it. No person, id, number or text comes out. Nothing is stored.
--
-- What a number is made of:
--   sent             messages handed to a provider in the range: one app.message_sends row, status sent, or failed after an attempt. Retries are
--                    attempts of one row. A send our own guards stopped is cancelled; the send loop also marks its own refusals failed
--                    (packages/core/src/messaging/send.ts), so the codes it refuses with before any provider are left out by name below.
--   delivered, read  what the delivery report on the message's timeline line says (read counts as delivered too).
--   failed           refused by the provider, or by a later delivery report. Sent less delivered less failed has no report yet.
--   replied          threads (the send's, or the thread of the number it went to) with a message from the person within 72 hours after one of
--                    these sends that did not fail; one per thread.
--   opt_outs         people (a profile and the profiles merged into it) whose consent to marketing on that channel was withdrawn in the
--                    range, by any way but the rows an erasure writes.
--   template_refused SMS failed as dlt_rejected.
--   reply_time       WhatsApp: from the first message of a wait to our first answer, by the inbox's rules (app.conversation_awaiting_ids): a call
--                    or a message, in the thread or on a live profile that holds the number. Only threads staff can answer: not on hold, and
--                    with such a profile. Waits that began in the range; round the clock, as the product has no working hours.
-- A figure the product does not measure is null, never zero: email opens (read) and replies, and an SMS read no provider reports.
-- Left out everywhere: profiles that are deleted, restricted or frozen, and profiles merged into one that is, as on the Overview. A message
-- with no profile counts as a message, and never as a wait.

-- What the range reads: sends by the time they left, withdrawals by their time.
create index message_sends_done_idx on app.message_sends (tenant_id, (coalesce(sent_at, claimed_at))) where status in ('sent', 'failed');
create index consents_withdrawn_idx on app.consents (tenant_id, withdrawn_at) where withdrawn_at is not null;

-- The caller was checked by api.communications. Owned by the migration role, which reads past the row policies (message_sends lets no role in).
create function app.communications_impl(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_to_d date := least(coalesce(p_to, v_today), v_today);
  v_from_d date := coalesce(p_from, least(coalesce(p_to, v_today), v_today) - 29);
  v_len integer;
  v_from timestamptz;
  v_to timestamptz;
  v_pfrom timestamptz;
  v_out jsonb;
begin
  if v_from_d > v_to_d or v_to_d - v_from_d > 365 then
    return jsonb_build_object('granted', false, 'code', 'bad_range');
  end if;
  v_len := v_to_d - v_from_d + 1;
  v_from := v_from_d::timestamp at time zone 'Asia/Kolkata';
  v_to := (v_to_d + 1)::timestamp at time zone 'Asia/Kolkata';
  v_pfrom := (v_from_d - v_len)::timestamp at time zone 'Asia/Kolkata';

  with gone as materialized (
    select l.id
    from app.leads l
    left join app.leads s on s.id = l.duplicate_of
    where l.tenant_id = v_tenant and (l.deleted_at is not null or l.restricted_at is not null or l.frozen_at is not null
      or s.deleted_at is not null or s.restricted_at is not null or s.frozen_at is not null)
  ),
  sends as materialized (
    select s.channel, coalesce(s.sent_at, s.claimed_at) as at, coalesce(s.sent_at, s.claimed_at) >= v_from as cur,
           coalesce(s.conversation_id, c.id) as conv,
           s.status = 'sent' and i.delivery_status in ('delivered', 'read') as delivered,
           s.status = 'sent' and i.delivery_status = 'read' as read,
           case when s.status = 'failed' then s.cancel_code when i.delivery_status = 'failed' then coalesce(i.failure_code, 'unknown') end as code
    from app.message_sends s
    left join app.interactions i on i.id = s.interaction_id
    left join app.conversations c on s.conversation_id is null and c.tenant_id = s.tenant_id and c.channel = s.channel and c.phone_bidx = s.dest_bidx
    where s.tenant_id = v_tenant and s.status in ('sent', 'failed')
      and coalesce(s.sent_at, s.claimed_at) >= v_pfrom and coalesce(s.sent_at, s.claimed_at) < v_to
      -- Our own refusals, made before any provider was given the message.
      and not (s.status = 'failed' and s.cancel_code in ('no_provider', 'dnd', 'dnd_not_configured', 'dnd_unavailable', 'template_unregistered',
        'text_not_allowed', 'channel_mismatch', 'bad_variables', 'has_aadhaar', 'no_reference', 'no_withdraw_link', 'no_resume_link', 'bad_template'))
      and not exists (select 1 from gone g where g.id = coalesce(s.lead_id, i.lead_id))
  ),
  counted as (
    select x.channel, x.cur, count(*) as sent, count(*) filter (where x.delivered) as delivered, count(*) filter (where x.read) as read,
           count(x.code) as failed, count(*) filter (where x.code = 'dlt_rejected') as refused
    from sends x
    group by x.channel, x.cur
  ),
  replied as (
    select x.channel, x.cur, count(distinct x.conv) as n
    from sends x
    where x.conv is not null and x.code is null and exists (
      select 1 from app.interactions r
      where r.conversation_id = x.conv and r.direction = 'inbound' and r.occurred_at > x.at and r.occurred_at <= x.at + interval '72 hours'
        and not exists (select 1 from gone g where g.id = r.lead_id))
    group by x.channel, x.cur
  ),
  opted as (
    select substr(c.purpose, length('marketing_') + 1) as channel, c.withdrawn_at >= v_from as cur,
           count(distinct coalesce(l.duplicate_of, l.id)) as n
    from app.consents c
    join app.leads l on l.id = c.lead_id
    where c.tenant_id = v_tenant and c.withdrawn_at >= v_pfrom and c.withdrawn_at < v_to
      and c.purpose in ('marketing_whatsapp', 'marketing_sms', 'marketing_email') and c.channel <> 'erasure'
      and not exists (select 1 from gone g where g.id = c.lead_id)
    group by 1, 2
  ),
  figures as (
    select ch.channel, ch.pos, p.cur, jsonb_build_object(
      'sent', coalesce(k.sent, 0),
      'delivered', coalesce(k.delivered, 0),
      'read', case ch.channel when 'whatsapp' then coalesce(k.read, 0) when 'sms' then nullif(k.read, 0) end,
      'failed', coalesce(k.failed, 0),
      'replied', case when ch.channel <> 'email' then coalesce(r.n, 0) end,
      'opt_outs', coalesce(o.n, 0),
      'template_refused', case when ch.channel = 'sms' then coalesce(k.refused, 0) end) as f
    from (values ('whatsapp', 1), ('sms', 2), ('email', 3)) ch(channel, pos)
    cross join (values (true), (false)) p(cur)
    left join counted k on k.channel = ch.channel and k.cur = p.cur
    left join replied r on r.channel = ch.channel and r.cur = p.cur
    left join opted o on o.channel = ch.channel and o.cur = p.cur
  ),
  failures as (
    select x.channel, x.code, count(*) as n, row_number() over (partition by x.channel order by count(*) desc, x.code) as rank
    from sends x
    where x.cur and x.code is not null
    group by x.channel, x.code
  ),
  -- The WhatsApp threads somebody wrote in, in either range, that staff can answer, and every message and answer in them: a wait may have
  -- begun before.
  threads as materialized (
    select c.id as conv, v.live
    from app.conversations c
    cross join lateral (select array(select l.id from app.leads l where l.tenant_id = v_tenant and l.phone_bidx = c.phone_bidx and l.deleted_at is null
                          and l.duplicate_of is null and l.erasure_state = 'none' and l.frozen_at is null) as live) v
    where c.tenant_id = v_tenant and c.channel = 'whatsapp' and c.hold_until is null and c.text_purged_at is null and cardinality(v.live) > 0
      and exists (select 1 from app.interactions i where i.conversation_id = c.id and i.direction = 'inbound' and i.occurred_at >= v_pfrom and i.occurred_at < v_to)
  ),
  lines as (
    select i.conversation_id as conv, i.occurred_at as at, i.direction = 'outbound' as answer
    from threads t
    join app.interactions i on i.conversation_id = t.conv
    where (i.direction = 'inbound' or app.counts_as_response(i.kind, i.direction, i.delivery_status, i.actor_kind))
      and not exists (select 1 from gone g where g.id = i.lead_id)
    union all
    select t.conv, o.occurred_at, true
    from threads t
    join app.interactions o on o.lead_id = any (t.live) and o.conversation_id is distinct from t.conv
    where app.counts_as_response(o.kind, o.direction, o.delivery_status, o.actor_kind)
  ),
  -- A wait ends with an answer, so the answers before a line number the wait it belongs to.
  numbered as (
    select l.conv, l.at, l.answer,
           count(*) filter (where l.answer) over (partition by l.conv order by l.at, l.answer rows between unbounded preceding and 1 preceding) as wait
    from lines l
  ),
  waits as (
    select min(n.at) filter (where not n.answer) as asked, min(n.at) filter (where n.answer) as answered
    from numbered n
    group by n.conv, n.wait
  ),
  times as (
    select p.cur, jsonb_build_object(
      'answered', count(w.answered),
      'waiting', count(w.asked) - count(w.answered),
      'median_minutes', round(percentile_cont(0.5) within group (order by extract(epoch from w.answered - w.asked) / 60))::integer) as f
    from (values (true), (false)) p(cur)
    left join waits w on w.asked >= v_pfrom and w.asked < v_to and (w.asked >= v_from) = p.cur
    group by p.cur
  )
  select jsonb_build_object(
    'granted', true,
    'now', now(),
    'range', jsonb_build_object('from', v_from_d, 'to', v_to_d, 'days', v_len),
    'channels', (
      select jsonb_agg(jsonb_build_object(
        'channel', c.channel, 'current', c.f, 'previous', b.f,
        'top_failures', coalesce((select jsonb_agg(jsonb_build_object('code', x.code, 'n', x.n) order by x.rank)
          from failures x where x.channel = c.channel and x.rank <= 3), '[]'::jsonb)) order by c.pos)
      from figures c join figures b on b.channel = c.channel and not b.cur
      where c.cur),
    'reply_time', (select jsonb_build_object('current', c.f, 'previous', b.f) from times c, times b where c.cur and not b.cur)
  ) into v_out;
  return v_out;
end
$$;

-- The figures are of the whole college, so report.aggregate must be held wide: a team's or a counsellor's own grant is not enough.
create function api.communications(p_from date default null, p_to date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := case when app.is_staff() and app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end;
begin
  if not app.is_staff() or app.mfa_ok() is not true or not app.can_wide('report.aggregate') then
    perform app.audit_denied('communications', v_code, 'message_sends');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  return app.communications_impl(p_from, p_to);
end
$$;

alter function api.communications(date, date) owner to app_owner;
revoke all on function api.communications(date, date) from public, anon, authenticated;
grant execute on function api.communications(date, date) to authenticated;
revoke all on function app.communications_impl(date, date) from public;
grant execute on function app.communications_impl(date, date) to app_owner;
