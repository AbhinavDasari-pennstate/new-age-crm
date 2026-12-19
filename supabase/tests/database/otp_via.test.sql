-- The sign-in screen says when the code went to WhatsApp (R1-M10 fix round): the hook notes the channel on the request it consumed, the
-- screen reads it. Only the service role can; a request nobody sent, an old one and another number's are never marked.
begin;
select plan(15);

create function pg_temp.s(p_role text, p_stmt text) returns text
language plpgsql as $fn$
declare v text; st text;
begin
  begin
    execute format('set local role %I', p_role);
    execute p_stmt into v;
    reset role;
    return v;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    reset role;
    return 'error:' || st;
  end;
end
$fn$;

select is(pg_temp.s('service_role', $$select api.svc_otp_gate('sms', 'via-a', 'ip-a')->>'allowed'$$), 'true', 'a request is let through');
select is(pg_temp.s('service_role', $$select coalesce(api.svc_otp_via('via-a'), 'sms')$$), 'sms', 'with nothing noted the code went by SMS');
select is(pg_temp.s('service_role', $$select api.svc_otp_mark_whatsapp('via-a')::text$$), 'false', 'a request whose code was not sent yet is not marked');
select is(pg_temp.s('service_role', $$select api.svc_otp_consume('sms', 'via-a')::text$$), 'true', 'the hook takes the ticket');
select is(pg_temp.s('service_role', $$select api.svc_otp_mark_whatsapp('via-a')::text$$), 'true', 'and notes that the code went on WhatsApp');
select is(pg_temp.s('service_role', $$select api.svc_otp_via('via-a')$$), 'whatsapp', 'the screen reads it');
select is(pg_temp.s('service_role', $$select coalesce(api.svc_otp_via('via-b'), 'sms')$$), 'sms', 'another number is untouched');

-- A resend is a new request: its code is not noted until it is sent, and the screen reads the newest.
update app.otp_requests set requested_at = now() - interval '2 minutes', consumed_at = now() - interval '2 minutes' where identifier_hash = 'via-a';
select is(pg_temp.s('service_role', $$select api.svc_otp_gate('sms', 'via-a', 'ip-a')->>'allowed'$$), 'true', 'a resend is let through');
select is(pg_temp.s('service_role', $$select coalesce(api.svc_otp_via('via-a'), 'sms')$$), 'sms', 'the newest request has no note, so its code went by SMS');
select is(pg_temp.s('service_role', $$select api.svc_otp_consume('sms', 'via-a')::text$$), 'true', 'the resend is taken');
-- A mark needs a send that just happened: one taken three minutes ago is not marked late.
update app.otp_requests set consumed_at = now() - interval '3 minutes' where identifier_hash = 'via-a' and via is null;
select is(pg_temp.s('service_role', $$select api.svc_otp_mark_whatsapp('via-a')::text$$), 'false', 'a send taken more than two minutes ago is not marked');
select is(pg_temp.s('service_role', $$select coalesce(api.svc_otp_via('via-a'), 'sms')$$), 'sms', 'and the newest request still reads as SMS');

-- Who may ask, and what is refused.
select is(pg_temp.s('anon', $$select api.svc_otp_via('via-a')$$), 'error:42501', 'a visitor cannot read the note');
select is(pg_temp.s('authenticated', $$select api.svc_otp_mark_whatsapp('via-a')::text$$), 'error:42501', 'a signed-in person cannot write it');
select is(pg_temp.s('service_role', $$select api.svc_otp_mark_whatsapp('')::text$$), 'error:22023', 'an empty hash is refused');

select * from finish();
rollback;
