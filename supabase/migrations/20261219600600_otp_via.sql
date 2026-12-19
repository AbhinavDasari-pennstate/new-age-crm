-- R1-M10 fix round. The sign-in screen says when the code went to WhatsApp.
-- When the SMS operator does not take a code, the Send SMS hook sends it on WhatsApp instead (R1-M10). Supabase Auth cannot tell the
-- screen that, so the hook notes it on the request it consumed, and the screen reads the note. The note names a channel, never a number:
-- the row is found by the keyed hash it already holds.

alter table app.otp_requests
  add column via text check (via is null or via = 'whatsapp');

-- Called by the hook after the code went out on WhatsApp. It marks the newest request that was consumed in the last two minutes (the one
-- this very send consumed). True when a request was marked.
create function app.otp_mark_whatsapp(p_identifier_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if coalesce(p_identifier_hash, '') = '' then
    raise exception 'identifier hash is required' using errcode = '22023';
  end if;
  update app.otp_requests set via = 'whatsapp'
  where id = (
    select q.id from app.otp_requests q
    where q.channel = 'sms' and q.identifier_hash = p_identifier_hash and q.consumed_at > now() - interval '2 minutes'
    order by q.consumed_at desc
    limit 1
  );
  get diagnostics v_n = row_count;
  return v_n > 0;
end
$$;

-- What the screen asks: where the newest code for this number went, when it was asked for in the last ten minutes. Null is "by SMS".
create function app.otp_via(p_identifier_hash text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(p_identifier_hash, '') = '' then
    raise exception 'identifier hash is required' using errcode = '22023';
  end if;
  return (
    select q.via from app.otp_requests q
    where q.channel = 'sms' and q.identifier_hash = p_identifier_hash and q.requested_at > now() - interval '10 minutes'
    order by q.requested_at desc
    limit 1
  );
end
$$;

create function api.svc_otp_mark_whatsapp(p_identifier_hash text)
returns boolean
language sql
security definer
set search_path = ''
as $$ select app.otp_mark_whatsapp(p_identifier_hash) $$;

create function api.svc_otp_via(p_identifier_hash text)
returns text
language sql
stable
security definer
set search_path = ''
as $$ select app.otp_via(p_identifier_hash) $$;

-- The app functions stay with the migration role, which reads and writes the table (forced row security, no policy for anyone else); the
-- api wrappers belong to app_owner, as the other OTP ones do.
alter function api.svc_otp_mark_whatsapp(text) owner to app_owner;
alter function api.svc_otp_via(text) owner to app_owner;

revoke all on function app.otp_mark_whatsapp(text), app.otp_via(text) from public;
grant execute on function app.otp_mark_whatsapp(text), app.otp_via(text) to app_owner;
revoke all on function api.svc_otp_mark_whatsapp(text), api.svc_otp_via(text) from public, anon, authenticated;
grant execute on function api.svc_otp_mark_whatsapp(text), api.svc_otp_via(text) to service_role;
