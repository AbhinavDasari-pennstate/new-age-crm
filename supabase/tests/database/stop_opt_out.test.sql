-- STOP (the R1 gate, item 3): a person who answers STOP by SMS or WhatsApp gets no more marketing on that number, by the withdrawal rules that
-- exist, and nothing is sent to a frozen profile.
--   A. STOP withdraws marketing by WhatsApp and SMS on every live profile that holds the number, and nothing else.
--   B. what waits is not sent; what is not marketing still goes.
--   C. given again, sent again; a second STOP, an applied event, no consent, no profile, no flag.
--   D. a merged person; the DPO's figure and the person's own page.
--   E. nothing is sent to a frozen profile (the one automatic reply, a staff template, a breach notice).
begin;
select plan(31);

create function pg_temp.uid(n integer) returns uuid language sql immutable as $fn$ select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $fn$;
create function pg_temp.val(p_sub uuid, p_aal text, p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal)::text, true);
  begin
    set local role authenticated;
    execute p_stmt into v;
    reset role;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;
create function pg_temp.svc(p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  begin
    set local role service_role;
    execute p_stmt into v;
    reset role;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;

insert into app.tenants (id, name) values (pg_temp.uid(1), 'College One');
insert into app.settings (singleton, tenant_id) values (true, pg_temp.uid(1));
-- Staff: 101 director, 103 DPO. 201 is the account holder of profile 301.
insert into auth.users (id, email) select pg_temp.uid(n), n || '@st.invalid' from unnest(array[101, 103, 201]) n;
insert into app.staff_users (id, tenant_id, name) select pg_temp.uid(n), pg_temp.uid(1), 'Staff ' || n from unnest(array[101, 103]) n;
insert into app.memberships (tenant_id, staff_user_id, role_id)
select pg_temp.uid(1), pg_temp.uid(v.n), (select id from app.roles where code = v.role) from (values (101, 'DIR'), (103, 'DPO')) v(n, role);
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values (pg_temp.uid(1), 'new', 'New', 'New', 10, 'open');
insert into app.consent_notices (id, tenant_id, version, language, body) values
  (pg_temp.uid(2), pg_temp.uid(1), 1, 'en', '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true},{"purpose":"application_processing","label":"a","detail":"d","required":false},{"purpose":"marketing_whatsapp","label":"w","detail":"d","required":false},{"purpose":"marketing_sms","label":"s","detail":"d","required":false},{"purpose":"marketing_email","label":"e","detail":"d","required":false}]}');
insert into app.templates (id, tenant_id, code, name, channel, language, category, body, variable_count, consent_purpose, dlt_template_id, dlt_header, dlt_category, wa_template_name, wa_approval_status, active, system_use) values
  (pg_temp.uid(11), pg_temp.uid(1), 'wa_offer', 'Offer', 'whatsapp', 'en', 'marketing', 'An offer.', 0, 'marketing_whatsapp', null, null, null, 'wa_offer', 'approved', true, null),
  (pg_temp.uid(12), pg_temp.uid(1), 'sms_offer', 'Offer', 'sms', 'en', 'marketing', 'An offer.', 0, 'marketing_sms', '1107160000000000001', 'COLLEG', 'promotional', null, null, true, null),
  (pg_temp.uid(13), pg_temp.uid(1), 'wa_update', 'Update', 'whatsapp', 'en', 'utility', 'An update.', 0, 'counselling_contact', null, null, null, 'wa_update', 'approved', true, null),
  (pg_temp.uid(14), pg_temp.uid(1), 'wa_draft', 'Unfinished', 'whatsapp', 'en', 'utility', 'Finish here {{resume}}', 0, 'application_processing', null, null, null, 'wa_draft', 'approved', true, 'draft_reminder'),
  (pg_temp.uid(15), pg_temp.uid(1), 'wa_docs', 'Documents', 'whatsapp', 'en', 'utility', 'We need a document.', 0, 'application_processing', null, null, null, 'wa_docs', 'approved', true, 'document_deficiency'),
  (pg_temp.uid(16), pg_temp.uid(1), 'wa_unknown', 'Unknown sender', 'whatsapp', 'en', 'utility', 'Thanks for writing.', 0, 'counselling_contact', null, null, null, 'wa_unknown', 'approved', true, 'unknown_sender_reply');
create function pg_temp.lead(p_n integer, p_bidx text, p_of integer default null) returns void language sql as $fn$
  insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, email_bidx, email_masked, stage, dob_declared, duplicate_of, merged_at)
  values (pg_temp.uid(p_n), pg_temp.uid(1), 'NA-27-ST' || p_n, 'Person' || p_n, p_bidx, '98xxxxxx01', 'e-' || p_n, 'a***@g***.com', 'new', '2000-01-01',
          case when p_of is not null then pg_temp.uid(p_of) end, case when p_of is not null then now() end);
  insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc) values (pg_temp.uid(p_n), pg_temp.uid(1), decode('aa01', 'hex'), decode('ee01', 'hex'));
$fn$;
create function pg_temp.given(p_n integer, p_purposes text[]) returns void language sql as $fn$
  insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
  select pg_temp.uid(1), pg_temp.uid(p_n), p, now(), pg_temp.uid(2), 'staff' from unnest(p_purposes) p
$fn$;
-- The purposes whose latest row is a given one, and the rows the STOP wrote.
create function pg_temp.in_force(p_n integer) returns text language sql as $fn$
  select coalesce(string_agg(p, ',' order by p), '') from unnest(app.consent_purposes()) p where app.consent_in_force(pg_temp.uid(p_n), p)
$fn$;
create function pg_temp.stops() returns bigint language sql as $fn$ select count(*) from app.consents where channel = 'stop' $fn$;
-- A message arrives; p_stop is what the worker read in it. The answer is the function's status.
create function pg_temp.writes(p_n integer, p_bidx text, p_stop boolean, p_channel text default 'whatsapp') returns text language plpgsql as $fn$
declare v text; v_conv uuid := coalesce((select id from app.conversations where channel = p_channel and phone_bidx = p_bidx), pg_temp.uid(p_n + 5000));
begin
  insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc)
  values (pg_temp.uid(p_n), pg_temp.uid(1), p_channel, 'ev-' || p_n, 'message', p_bidx, decode('00', 'hex')) on conflict (id) do nothing;
  v := pg_temp.svc(format($q$select api.svc_apply_inbound_message(%L, %L, %L, 'msg-%s', %L, '98xxxxxx01', decode('c0de', 'hex'), decode('beef', 'hex'), now(), now(), %L)::text$q$,
       pg_temp.uid(p_n), v_conv, p_channel, p_n, p_bidx, p_stop));
  return v;
end
$fn$;
create function pg_temp.status(p_answer text) returns text language sql as $fn$ select p_answer::jsonb ->> 'status' $fn$;
create function pg_temp.queue(p_lead integer, p_template integer) returns text language sql as $fn$
  select pg_temp.val(pg_temp.uid(101), 'aal2', format($q$select (api.queue_message(%L::uuid, %L::uuid, null, 0))->>'%s'$q$, pg_temp.uid(p_lead), pg_temp.uid(p_template), 'queued'))
$fn$;
create function pg_temp.refusal(p_lead integer, p_template integer) returns text language sql as $fn$
  select pg_temp.val(pg_temp.uid(101), 'aal2', format($q$select (api.queue_message(%L::uuid, %L::uuid, null, 0))->>'code'$q$, pg_temp.uid(p_lead), pg_temp.uid(p_template)))
$fn$;
create function pg_temp.sends(p_lead integer) returns text language sql as $fn$
  select coalesce(string_agg(status || coalesce(':' || cancel_code, ''), ',' order by status, cancel_code), '') from app.message_sends where lead_id = pg_temp.uid(p_lead)
$fn$;

-- 301 and 302 are siblings on one number; 303 is a third person. 304 is a person with a web enquiry (305, on the same number) merged into it.
-- 306 has no marketing consent. 307 will freeze.
select pg_temp.lead(301, 'st-1'), pg_temp.lead(302, 'st-1'), pg_temp.lead(303, 'st-3'), pg_temp.lead(304, 'st-4'), pg_temp.lead(306, 'st-6'), pg_temp.lead(307, 'st-7');
select pg_temp.lead(305, 'st-4', 304);
select pg_temp.given(n, array['counselling_contact', 'application_processing', 'marketing_whatsapp', 'marketing_sms', 'marketing_email']) from unnest(array[301, 302, 303]) n;
select pg_temp.given(304, array['counselling_contact', 'marketing_whatsapp']);
select pg_temp.given(306, array['counselling_contact', 'marketing_email']);
insert into app.account_holders (id, tenant_id, kind) values (pg_temp.uid(201), pg_temp.uid(1), 'self');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, consent_giver) values
  (pg_temp.uid(1), pg_temp.uid(201), pg_temp.uid(301), 'self', true, true, true);
create temp table before_stop as select id, lead_id, purpose, given_at, withdrawn_at, channel from app.consents;

-- ---- A. STOP ----------------------------------------------------------------------------------------------------------------------------
select is(concat_ws(' ', pg_temp.queue(301, 11), pg_temp.queue(302, 12)), 'true true', 'before: a marketing message is queued for each sibling');
select is(pg_temp.status(pg_temp.writes(401, 'st-1', false)), 'applied', 'an ordinary message is applied');
select is(pg_temp.stops(), 0::bigint, 'without the flag nothing is withdrawn');
select is(pg_temp.status(pg_temp.writes(402, 'st-1', true)), 'applied', 'STOP on WhatsApp is applied');
select is(concat_ws(' / ', pg_temp.in_force(301), pg_temp.in_force(302), pg_temp.in_force(303)),
  'application_processing,counselling_contact,marketing_email / application_processing,counselling_contact,marketing_email / application_processing,counselling_contact,marketing_email,marketing_sms,marketing_whatsapp',
  'both number purposes are withdrawn on both siblings, email, counselling and application stay, a third person is untouched');
select is((select string_agg(lead_id::text || ':' || purpose || ':' || (withdrawn_at is not null)::text || ':' || (notice_id = pg_temp.uid(2))::text, ',' order by lead_id, purpose) from app.consents where channel = 'stop'),
  concat_ws(',', pg_temp.uid(301)::text || ':marketing_sms:true:true', pg_temp.uid(301)::text || ':marketing_whatsapp:true:true', pg_temp.uid(302)::text || ':marketing_sms:true:true', pg_temp.uid(302)::text || ':marketing_whatsapp:true:true'),
  'one new row each, withdrawn, under the same notice, channel stop');
select is((select count(*) from app.consents c join before_stop b using (id) where (c.given_at, c.withdrawn_at, c.channel) is not distinct from (b.given_at, b.withdrawn_at, b.channel)), (select count(*) from before_stop), 'the earlier rows are as they were');

-- ---- B. what waits, and what still goes --------------------------------------------------------------------------------------------------
select is(pg_temp.svc($$select api.svc_cancel_blocked_sends()->>'cancelled'$$), '2', 'the next cancel step cancels both queued marketing messages');
select is(concat_ws(' ', pg_temp.sends(301), pg_temp.sends(302)), 'cancelled:withdrawn cancelled:withdrawn', 'as withdrawn');
select is(concat_ws(' ', pg_temp.refusal(301, 11), pg_temp.refusal(302, 12)), 'withdrawn withdrawn', 'and the staff queue refuses a new one');
select is((select count(*) from unnest(array[13, 14, 15]) t where app.send_block_reason(pg_temp.uid(301), pg_temp.uid(t)) is not null), 0::bigint,
  'a counselling template, the draft reminder and the request for documents have no block reason because of a STOP');
select is(app.consent_withdrawn_at(pg_temp.uid(301), 'counselling_contact') is null, true, 'and the counselling contact is not withdrawn');

-- ---- C. given again, and the edges ---------------------------------------------------------------------------------------------------------
select pg_temp.given(301, array['marketing_whatsapp']);
select is(pg_temp.queue(301, 11), 'true', 'a consent given after the STOP counts again');
select is(pg_temp.status(pg_temp.writes(403, 'st-1', true, 'sms')), 'applied', 'STOP by SMS');
select is(pg_temp.svc($$select api.svc_claim_sends(10)::text$$), '[]', 'and the message claimed in the same cycle is not handed out');
select is(pg_temp.sends(301), 'cancelled:withdrawn,cancelled:withdrawn', 'it is cancelled as withdrawn');
create temp table n_before as select pg_temp.stops() as n;
select pg_temp.writes(404, 'st-1', true);
select is(pg_temp.stops(), (select n from n_before), 'a second STOP writes nothing');
select pg_temp.given(301, array['marketing_whatsapp']);
select is(pg_temp.status(pg_temp.writes(404, 'st-1', true)) || ' ' || pg_temp.in_force(301), 'duplicate application_processing,counselling_contact,marketing_email,marketing_whatsapp',
  'the same event applied twice writes once: a consent given since stays');
select is(concat_ws(' ', pg_temp.status(pg_temp.writes(405, 'st-none', true)), pg_temp.status(pg_temp.writes(406, 'st-6', true))), 'applied applied', 'STOP from a number nobody holds, or with no marketing consent, raises nothing');
select is((select count(*) from app.consents where channel = 'stop' and lead_id = pg_temp.uid(306)), 0::bigint, 'and writes no row');

-- ---- D. a merged person, the DPO's figure, the person's own page ------------------------------------------------------------------------------
select pg_temp.writes(407, 'st-4', true);
select is(app.consent_withdrawn_at(pg_temp.uid(304), 'marketing_whatsapp') is not null, true, 'a merged person: the survivor is withdrawn, as the family rule reads it');
select is(app.send_block_reason(pg_temp.uid(304), pg_temp.uid(11)), 'withdrawn', 'and is not sent marketing');
select is(pg_temp.val(pg_temp.uid(103), 'aal2', $$select (api.privacy_kpis())->'kpis'->'withdrawals_by_purpose'->>'marketing_sms'$$), '2', 'the DPO''s figure counts the withdrawals by SMS consent');
select is(pg_temp.val(pg_temp.uid(201), 'aal1', $$select c->>'state' from jsonb_array_elements(api.my_privacy_profiles()->0->'consents') c where c->>'purpose' = 'marketing_sms'$$), 'withdrawn', 'and the person''s privacy page shows it as withdrawn');

-- ---- E. nothing to a frozen profile --------------------------------------------------------------------------------------------------------
select pg_temp.given(307, array['counselling_contact']);
select is(pg_temp.queue(307, 13), 'true', 'before the freeze a staff template is queued');
update app.leads set erasure_state = 'restricted', frozen_at = now() where id = pg_temp.uid(307);
select is(pg_temp.writes(408, 'st-7', false)::jsonb ->> 'reply_queued', 'false', 'a frozen profile''s number gets no automatic reply');
select is(pg_temp.writes(409, 'st-9', false)::jsonb ->> 'reply_queued', 'true', 'a number nobody holds still gets its one');
select is((select count(*) from app.message_sends s join app.conversations c on c.id = s.conversation_id where c.phone_bidx = 'st-7'), 0::bigint, 'nothing waits for the frozen number');
select is(pg_temp.svc($$select api.svc_cancel_blocked_sends()->>'cancelled'$$) || ' ' || pg_temp.sends(307), '1 cancelled:lead_unavailable', 'a staff template queued before the freeze is cancelled');
select is(pg_temp.refusal(307, 13), 'no_access', 'and staff cannot queue another');
select is(app.breach_send_block_reason(jsonb_populate_record(null::app.message_sends, jsonb_build_object('tenant_id', pg_temp.uid(1), 'lead_id', pg_temp.uid(307), 'template_id', (select id from app.templates where system_use = 'breach_notice' and channel = 'email' and language = 'en'), 'channel', 'email', 'dest_bidx', 'e-307'))),
  'lead_unavailable', 'nor is a breach notice sent to a frozen profile');

select * from finish();
rollback;
