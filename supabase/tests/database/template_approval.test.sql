-- R3-M3: a template text is usable only once a publisher (template.publish: administrator, marketing manager) approved it.
--   A. the executive drafts; every way for the executive to publish is refused and audited
--   B. the manager's moves, and who else is refused
--   C. a text that is not approved leaves through no path, and the consent, minor, STOP, restricted and frozen checks still bite
--   D. a draft beside an approved text does not hide it from the lookups by use
begin;
select plan(137);

create function pg_temp.val(p_sub uuid, p_aal text, p_stmt text, p_role text default 'authenticated') returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', p_role, 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    execute format('set local role %I', p_role);
    execute p_stmt into v;
    reset role;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;

-- Staff: 1 administrator, 2 marketing manager, 3 marketing executive, 4 director, 5 counsellor (owns the leads), 6 DPO,
-- 7 document officer.
create function pg_temp.who(n int) returns uuid language sql immutable as $$ select ('44444444-4444-4444-8444-00000000000' || n)::uuid $$;
create function pg_temp.lead(n int) returns uuid language sql immutable as $$ select ('77777777-7777-4777-8777-00000000000' || n)::uuid $$;
insert into auth.users (id, email) select pg_temp.who(n), n || '@ap.invalid' from generate_series(1, 7) n;
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One'), ('11111111-1111-4111-8111-000000000002', 'College Two');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name)
select pg_temp.who(n), '11111111-1111-4111-8111-000000000001', (array['Adm', 'Mkm', 'Mke', 'Dir', 'Cns', 'Dpo', 'Mof'])[n] from generate_series(1, 7) n;
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', pg_temp.who(v.n), (select id from app.roles where code = v.role), v.team::uuid
from (values (1, 'ADM', null), (2, 'MKM', null), (3, 'MKE', null), (4, 'DIR', null), (5, 'CNS', '22222222-2222-4222-8222-000000000001'), (6, 'DPO', null), (7, 'MOF', null)) v(n, role, team);

create function pg_temp.save(p_who int, p_fields jsonb, p_id uuid default null, p_aal text default 'aal2') returns jsonb language sql as $fn$
  select pg_temp.val(pg_temp.who(p_who), p_aal, format($$select (api.save_template(%L::uuid, %L::jsonb))::text$$, p_id, p_fields::text))::jsonb
$fn$;
-- A move with the updated_at the person read: the one the row holds now, unless another is given.
create function pg_temp.move(p_who int, p_id uuid, p_action text, p_fields jsonb default null, p_aal text default 'aal2', p_seen timestamptz default null) returns jsonb language sql as $fn$
  select pg_temp.val(pg_temp.who(p_who), p_aal, format($$select (api.move_template(%L::uuid, %L, %L::timestamptz, %L::jsonb))::text$$,
    p_id, p_action, coalesce(p_seen, (select updated_at from app.templates where id = p_id)), p_fields::text))::jsonb
$fn$;
create function pg_temp.tpl(p_code text, p_lang text default 'en') returns uuid language sql as $$ select id from app.templates where tenant_id = app.tenant_id() and code = p_code and language = p_lang $$;
create function pg_temp.row(p_id uuid) returns text language sql as $fn$
  select coalesce(approval_status, '-') || '|' || coalesce(wa_approval_status, '-') || '|' || active::text || '|' || coalesce(dlt_template_id, '-') from app.templates where id = p_id
$fn$;
create function pg_temp.denied(p_code text) returns bigint language sql as $$ select count(*) from app.audit_log where action = 'access_denied' and table_name = 'templates' and detail ->> 'code' = p_code $$;
create function pg_temp.answer(p jsonb) returns text language sql immutable as $$
  select coalesce(p ->> 'code', case when (p ->> 'saved')::boolean or (p ->> 'moved')::boolean then 'ok' else 'no' end)
$$;
-- The fields of a text: a utility one unless a category is given, with the slots every text of its kind needs.
create function pg_temp.f(p_code text, p_channel text, p_lang text default 'en', p_more jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('code', p_code, 'name', p_code, 'channel', p_channel, 'language', p_lang, 'category', 'utility', 'body',
      case p_channel when 'sms' then 'Ref {{ref}} Hi {#var#}' else 'Ref {{ref}} Hi {{1}}' end)
    || case when p_channel = 'email' then jsonb_build_object('subject', 'Your application') else '{}'::jsonb end
    || case when p_channel = 'whatsapp' then jsonb_build_object('wa_template_name', p_code) else '{}'::jsonb end
    || p_more
$$;
create function pg_temp.dlt() returns jsonb language sql immutable as $$
  select jsonb_build_object('dlt_template_id', '1107' || repeat('1', 14), 'dlt_header', 'NEWAGE', 'dlt_category', 'service_implicit')
$$;

-- ---- A. the executive drafts -------------------------------------------------------------------------------------------------

select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('d_sms', 'sms', 'hi'))), 'ok', 'the executive drafts a Hindi SMS');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('d_wa', 'whatsapp', 'hi', '{"wa_approval_status":"draft"}'))), 'ok', 'a Hindi WhatsApp text');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('d_mail', 'email', 'hi'))), 'ok', 'and a Hindi email');
select is(pg_temp.row(pg_temp.tpl('d_sms', 'hi')), 'draft|-|false|-', 'the SMS is a draft, off, with no DLT id');
select is(pg_temp.row(pg_temp.tpl('d_wa', 'hi')), '-|draft|false|-', 'the WhatsApp text too');
select is(pg_temp.row(pg_temp.tpl('d_mail', 'hi')), 'draft|-|false|-', 'and the email');
select is((select string_agg(app.template_registered(t)::text, ',') from app.templates t where code in ('d_sms', 'd_wa', 'd_mail')), 'false,false,false', 'none of them can be sent');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('d_sms', 'sms', 'hi', '{"name":"Again"}'), pg_temp.tpl('d_sms', 'hi'))), 'ok', 'and the executive edits a draft');

select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('x_sms', 'sms', 'en', pg_temp.dlt()))), 'cannot_publish', 'a DLT id from the executive is refused');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('x_wa', 'whatsapp', 'en', '{"wa_approval_status":"approved"}'))), 'cannot_publish', 'so is a WhatsApp approval');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('x_wa', 'whatsapp', 'en', '{"wa_approval_status":"submitted"}'))), 'cannot_publish', 'or a claim that it was submitted');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('x_mail', 'email', 'en', '{"active":true}'))), 'cannot_publish', 'and switching a text on');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('d_mail', 'email', 'hi', '{"active":true}'), pg_temp.tpl('d_mail', 'hi'))), 'cannot_publish', 'also on an edit');
select is(pg_temp.denied('cannot_publish'), 5::bigint, 'each refusal is audited');
select is((select count(*) from app.templates where code like 'x\_%'), 0::bigint, 'and leaves no row');
select is((select string_agg(pg_temp.answer(pg_temp.move(3, pg_temp.tpl('d_sms', 'hi'), a, pg_temp.dlt())), ',') from unnest(array['submit', 'approve', 'reject', 'pause', 'reopen', 'off', 'on']) a),
  'cannot_publish,cannot_publish,cannot_publish,cannot_publish,cannot_publish,cannot_publish,cannot_publish', 'the executive has no move');
select is(pg_temp.denied('cannot_publish'), 12::bigint, 'and those are audited too');
select is(pg_temp.row(pg_temp.tpl('d_sms', 'hi')), 'draft|-|false|-', 'the text is as it was');

select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('x_otp', 'whatsapp', 'en', '{"category":"authentication","body":"Code {{1}}","system_use":"otp_fallback"}'))), 'setup_only', 'the executive does not write the sign-in code text');
select is(pg_temp.answer(pg_temp.save(2, pg_temp.f('x_breach', 'email', 'en', '{"system_use":"breach_notice","body":"{{1}} {{2}} {{3}} {{4}} {{5}}"}'))), 'setup_only', 'nor the manager a breach notice');
select is(pg_temp.answer(pg_temp.save(2, pg_temp.f('breach_notice_sms', 'sms', 'en'), pg_temp.tpl('breach_notice_sms'))), 'setup_only', 'nor take the use off one the college holds');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('breach_notice_email'), 'reopen')), 'setup_only', 'nor reopen it');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('breach_notice_email'), 'off')), 'setup_only', 'or switch it off');
select is(pg_temp.denied('setup_only'), 5::bigint, 'each of those is audited');
select is(pg_temp.row(pg_temp.tpl('breach_notice_email')), '-|-|true|-', 'the breach text is untouched');

-- ---- B. the manager's moves ---------------------------------------------------------------------------------------------------

-- SMS: submit, then approve with the DLT id the portal gave.
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_sms', 'hi'), 'submit')), 'ok', 'the manager submits the SMS');
select is(pg_temp.row(pg_temp.tpl('d_sms', 'hi')), 'submitted|-|false|-', 'submitted, still off');
select is((select submitted_by from app.templates where id = pg_temp.tpl('d_sms', 'hi')), pg_temp.who(2), 'in the manager''s name');
select is(pg_temp.val(pg_temp.who(5), 'aal2', $$select state || '|' || submitted_by_name || '|' || (submitted_at is not null)::text from api.list_templates() where code = 'd_sms'$$), 'submitted|Mkm|true', 'which the list shows');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('d_sms', 'sms', 'hi'), pg_temp.tpl('d_sms', 'hi'))), 'locked', 'the executive cannot change a submitted text');
select is(pg_temp.answer(pg_temp.save(2, pg_temp.f('d_sms', 'sms', 'hi', '{"body":"Ref {{ref}} Bye {#var#}"}'), pg_temp.tpl('d_sms', 'hi'))), 'locked', 'nor the manager its words');
select is(pg_temp.move(2, pg_temp.tpl('d_sms', 'hi'), 'approve') ->> 'constraint', 'templates_dlt_template_id_check', 'an SMS with no DLT id is not approved');
select is(pg_temp.move(2, pg_temp.tpl('d_sms', 'hi'), 'approve', '{"dlt_template_id":"12"}') ->> 'code', 'invalid', 'nor with an id of the wrong shape');
select is(pg_temp.move(2, pg_temp.tpl('d_sms', 'hi'), 'approve', pg_temp.dlt() - 'dlt_header') ->> 'constraint', 'templates_dlt_header_check', 'nor without a sender header');
select is(pg_temp.move(2, pg_temp.tpl('d_sms', 'hi'), 'approve', pg_temp.dlt() - 'dlt_category') ->> 'constraint', 'templates_dlt_category_check', 'nor without a DLT class');
select is(pg_temp.move(2, pg_temp.tpl('d_sms', 'hi'), 'approve', pg_temp.dlt() || '{"dlt_category":"loud"}') ->> 'constraint', 'templates_dlt_category_check', 'nor with a class the register does not know');
select is(pg_temp.move(2, pg_temp.tpl('d_sms', 'hi'), 'approve', pg_temp.dlt() || '{"dlt_category":"promotional"}') ->> 'constraint', 'templates_dlt_class', 'nor a service text as promotional');
select is(pg_temp.row(pg_temp.tpl('d_sms', 'hi')), 'submitted|-|false|-', 'it stays submitted');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_sms', 'hi'), 'approve', pg_temp.dlt())), 'ok', 'with the id, header and class it is approved');
select is(pg_temp.row(pg_temp.tpl('d_sms', 'hi')), 'approved|-|true|' || (pg_temp.dlt() ->> 'dlt_template_id'), 'approved and on');
select is((select app.template_registered(t) from app.templates t where id = pg_temp.tpl('d_sms', 'hi')), true, 'and it can be sent');
select is(pg_temp.answer(pg_temp.save(1, pg_temp.f('d_sms', 'sms', 'hi', pg_temp.dlt() || '{"body":"Ref {{ref}} Bye {#var#}"}'), pg_temp.tpl('d_sms', 'hi'))), 'locked', 'the administrator cannot change an approved text either');
select is(pg_temp.answer(pg_temp.save(1, pg_temp.f('d_sms', 'sms', 'hi', '{"approval_status":"draft"}'), pg_temp.tpl('d_sms', 'hi'))), 'locked', 'nor save it as a draft');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('d_sms', 'sms', 'hi'), pg_temp.tpl('d_sms', 'hi'))), 'locked', 'nor the executive');
select is(pg_temp.answer(pg_temp.save(2, pg_temp.f('d_sms', 'sms', 'hi', pg_temp.dlt() || '{"name":"New name"}'), pg_temp.tpl('d_sms', 'hi'))), 'ok', 'the manager may rename it');
select is(pg_temp.row(pg_temp.tpl('d_sms', 'hi')), 'approved|-|true|' || (pg_temp.dlt() ->> 'dlt_template_id'), 'and it stays approved');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_sms', 'hi'), 'submit')), 'bad_state', 'an approved text is not submitted again');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_sms', 'hi'), 'pause')), 'bad_state', 'an SMS is not paused');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_sms', 'hi'), 'off')), 'ok', 'switched off');
select is(pg_temp.row(pg_temp.tpl('d_sms', 'hi')), 'approved|-|false|' || (pg_temp.dlt() ->> 'dlt_template_id'), 'off, still approved');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_sms', 'hi'), 'on')), 'ok', 'and on again');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_sms', 'hi'), 'reopen')), 'ok', 'reopened');
select is((select pg_temp.row(id) || '|' || (submitted_by is null and submitted_at is null and decided_by is null and decided_at is null)::text from app.templates where id = pg_temp.tpl('d_sms', 'hi')),
  'draft|-|false|-|true', 'a draft again: off, no DLT id, no submission or decision');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_sms', 'hi'), 'on')), 'bad_state', 'a draft is not switched on');

-- WhatsApp: reject with a note, then pause and approve again.
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_wa', 'hi'), 'submit')), 'ok', 'the WhatsApp text is submitted');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_wa', 'hi'), 'reject')), 'note_required', 'a rejection says why');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_wa', 'hi'), 'reject', '{"note":"   "}')), 'note_required', 'and spaces are not a reason');
select is(pg_temp.move(2, pg_temp.tpl('d_wa', 'hi'), 'reject', jsonb_build_object('note', E'two\nlines')) ->> 'constraint', 'templates_decision_note_check', 'no control character in the note');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_wa', 'hi'), 'reject', jsonb_build_object('note', repeat('a', 301)))), 'invalid', 'at most 300 characters');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_wa', 'hi'), 'reject', '{"note":"Wrong greeting"}')), 'ok', 'rejected');
select is((select pg_temp.row(id) || '|' || decision_note from app.templates where id = pg_temp.tpl('d_wa', 'hi')), '-|rejected|false|-|Wrong greeting', 'with the note');
select is((select count(*) from app.audit_log where table_name = 'templates' and detail::text like '%Wrong greeting%'), 0::bigint, 'the note is not in the audit log');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_wa', 'hi'), 'approve')), 'bad_state', 'a rejected text is edited before it is approved');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('d_wa', 'whatsapp', 'hi'), pg_temp.tpl('d_wa', 'hi'))), 'ok', 'the executive edits it');
select is((select pg_temp.row(id) || '|' || coalesce(decision_note, '-') from app.templates where id = pg_temp.tpl('d_wa', 'hi')), '-|draft|false|-|-', 'a draft again, the note gone');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_wa', 'hi'), 'approve', '{"wa_template_name":"d_wa_v2"}')), 'ok', 'the manager approves a draft with the name Meta holds');
select is((select pg_temp.row(id) || '|' || wa_template_name from app.templates where id = pg_temp.tpl('d_wa', 'hi')), '-|approved|true|-|d_wa_v2', 'approved and on');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_wa', 'hi'), 'pause')), 'ok', 'paused');
select is(pg_temp.row(pg_temp.tpl('d_wa', 'hi')), '-|paused|false|-', 'paused and off, so no lookup picks it');
select is(pg_temp.answer(pg_temp.save(1, pg_temp.f('d_wa', 'whatsapp', 'hi', '{"body":"Ref {{ref}} Bye","wa_approval_status":"draft"}'), pg_temp.tpl('d_wa', 'hi'))), 'locked', 'a paused text is not changed in place');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_wa', 'hi'), 'approve')), 'ok', 'approved again');

-- Email has nothing to submit: the manager approves the draft.
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_mail', 'hi'), 'submit')), 'bad_state', 'an email is not submitted');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_mail', 'hi'), 'approve')), 'ok', 'it is approved');
select is(pg_temp.row(pg_temp.tpl('d_mail', 'hi')), 'approved|-|true|-', 'and on');
select is(pg_temp.answer(pg_temp.save(1, pg_temp.f('d_mail', 'email', 'hi', '{"subject":"Another"}'), pg_temp.tpl('d_mail', 'hi'))), 'locked', 'its subject is not changed in place');

-- The list says who and when.
select is(pg_temp.val(pg_temp.who(5), 'aal2', $$select state || '|' || created_by_name || '|' || coalesce(submitted_by_name, '-') || '|' || decided_by_name || '|' || (updated_at is not null and decided_at is not null)::text || '|' || coalesce(decision_note, '-') from api.list_templates() where code = 'd_wa'$$),
  'approved|Mke|-|Mkm|true|-', 'every staff member reads the state and the names');
select is(pg_temp.val(pg_temp.who(3), 'aal2', $$select state || '|' || registered::text from api.list_templates() where code = 'd_sms'$$), 'draft|false', 'and what is not usable');

-- Stale reading, unknown action, other college, other roles, no second factor.
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_mail', 'hi'), 'off', null, 'aal2', '2020-01-01+00'::timestamptz)), 'changed', 'a move on a text changed since it was read');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_mail', 'hi'), 'destroy')), 'invalid', 'an unknown move');
insert into app.templates (id, tenant_id, code, name, channel, language, category, body, variable_count, consent_purpose, subject)
values ('bbbbbbbb-bbbb-4bbb-8bbb-000000000999', '11111111-1111-4111-8111-000000000002', 'other', 'Other', 'email', 'en', 'utility', 'Hello', 0, 'counselling_contact', 'S');
select is(pg_temp.answer(pg_temp.move(2, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000999', 'reopen')), 'not_found', 'another college''s template is not found');
select is((select string_agg(pg_temp.answer(pg_temp.move(n, pg_temp.tpl('d_mail', 'hi'), 'off')), ',' order by n) from unnest(array[4, 5, 6]) n), 'no_access,no_access,no_access', 'the director, the counsellor and the DPO move nothing');
select is((select string_agg(pg_temp.answer(pg_temp.save(n, pg_temp.f('y_mail', 'email'))), ',' order by n) from unnest(array[4, 5, 6]) n), 'no_access,no_access,no_access', 'and write nothing');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('d_mail', 'hi'), 'off', null, 'aal1')), 'mfa_required', 'a publisher without the second factor is refused');
select is(pg_temp.val(null, null, $$select (api.move_template(null, 'off', null, null))::text$$, 'anon'), 'error:42501', 'a visitor cannot call it');
select is((select pg_temp.denied('no_access') || '|' || pg_temp.denied('mfa_required')), '6|1', 'each refusal is audited');
select is(pg_temp.row(pg_temp.tpl('d_mail', 'hi')), 'approved|-|true|-', 'and nothing moved');

-- One text in use per use, channel and language.
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('docs_a', 'whatsapp', 'en', '{"consent_purpose":"application_processing","system_use":"document_deficiency","body":"Ref {{ref}} Open your application"}'))), 'ok', 'a documents text');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('docs_b', 'whatsapp', 'en', '{"consent_purpose":"application_processing","system_use":"document_deficiency","body":"Ref {{ref}} Open it"}'))), 'ok', 'and a second draft for the same use');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('docs_a'), 'approve')), 'ok', 'the first is approved');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('docs_b'), 'approve')), 'use_taken', 'the second is not');
select is(pg_temp.row(pg_temp.tpl('docs_b')), '-|draft|false|-', 'and stays a draft');

-- A publisher without draft mode saves as before: registered and on at one go.
select is(pg_temp.answer(pg_temp.save(1, pg_temp.f('go_wa', 'whatsapp', 'en', '{"wa_approval_status":"approved","active":true}'))), 'ok', 'the administrator enters an approved WhatsApp text');
select is((select app.template_registered(t) and active from app.templates t where code = 'go_wa'), true, 'usable at once');
select is(pg_temp.answer(pg_temp.save(2, pg_temp.f('go_sms', 'sms', 'en', pg_temp.dlt()))), 'ok', 'the manager enters a registered SMS');
select is((select app.template_registered(t) and active from app.templates t where code = 'go_sms'), true, 'also usable at once');
select is(pg_temp.answer(pg_temp.save(2, pg_temp.f('keep', 'email', 'en', '{"approval_status":"draft","active":true}'))), 'ok', 'a publisher may ask for a draft');
select is(pg_temp.row(pg_temp.tpl('keep')), 'draft|-|false|-', 'and gets one: off, whatever was sent');
select throws_ok($$update app.templates set active = true where code = 'keep'$$, '23514', null, 'the table keeps a draft off');

-- ---- C. what is not approved does not leave ---------------------------------------------------------------------------------

insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"application_processing","label":"l","detail":"d","required":false},{"purpose":"marketing_whatsapp","label":"l","detail":"d","required":false},{"purpose":"marketing_sms","label":"l","detail":"d","required":false}]}');
-- Leads: 1 an adult, 2 a minor, 3 withdrew, 4 answered STOP, 5 restricted, 6 frozen.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, email_bidx, email_masked, owner_id, team_id, stage, dob_declared)
select pg_temp.lead(n), '11111111-1111-4111-8111-000000000001', 'NA-27-AP000' || n, 'L' || n, 'p-' || n, '98xxxxxx0' || n, 'e-' || n, 'a***@g***.com',
  pg_temp.who(5), '22222222-2222-4222-8222-000000000001', 'new', case when n = 2 then (current_date - interval '15 years')::date else date '2000-01-01' end
from generate_series(1, 6) n;
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
select '11111111-1111-4111-8111-000000000001', pg_temp.lead(n), p, now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff'
from generate_series(1, 6) n cross join unnest(array['counselling_contact', 'marketing_whatsapp', 'marketing_sms']) p;
insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel) values
  ('11111111-1111-4111-8111-000000000001', pg_temp.lead(3), 'marketing_sms', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff'),
  ('11111111-1111-4111-8111-000000000001', pg_temp.lead(4), 'marketing_sms', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'stop');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.lead(5);
update app.leads set erasure_state = 'restricted', frozen_at = now() where id = pg_temp.lead(6);

create function pg_temp.queue(p_code text, p_lang text default 'en') returns text language sql as $fn$
  select pg_temp.answer(pg_temp.val(pg_temp.who(5), 'aal2', format($$select (api.queue_message(%L, %L, decode('01', 'hex'), 1))::text$$, pg_temp.lead(1), pg_temp.tpl(p_code, p_lang)))::jsonb
    || jsonb_build_object('saved', true))
$fn$;
select is(pg_temp.queue('d_sms', 'hi'), 'template_unavailable', 'a reopened SMS cannot be queued');
select is(pg_temp.queue('keep'), 'template_unavailable', 'nor an email draft');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('u_wa', 'whatsapp'))), 'ok', 'a WhatsApp draft');
select is(pg_temp.queue('u_wa'), 'template_unavailable', 'cannot be queued');
select is(pg_temp.answer(pg_temp.save(1, pg_temp.f('old_sms', 'sms'))), 'ok', 'an SMS the administrator entered without its registration');
select is(pg_temp.queue('old_sms'), 'template_unregistered', 'is not sent');
-- A row that holds all the DLT fields but was not approved: the state alone stops it.
update app.templates set approval_status = 'submitted', dlt_template_id = pg_temp.dlt() ->> 'dlt_template_id', dlt_header = 'NEWAGE', dlt_category = 'service_implicit', active = false where code = 'old_sms';
select is((select app.template_registered(t) from app.templates t where code = 'old_sms'), false, 'a DLT id without approval is not registered');

-- One queued before a reopen is cancelled as it leaves.
select is(pg_temp.queue('go_wa'), 'ok', 'an approved text is queued');
select is((select app.queued_send_block_reason(s, now()) from app.message_sends s where template_id = pg_temp.tpl('go_wa')), null, 'and may leave');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('go_wa'), 'reopen')), 'ok', 'it is reopened');
select is((select app.queued_send_block_reason(s, now()) from app.message_sends s where template_id = pg_temp.tpl('go_wa')), 'template_unavailable', 'the queued one no longer leaves');

-- Marketing texts, once approved, still meet every check on the person.
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('m_sms', 'sms', 'en', '{"category":"marketing","body":"Ref {{ref}} Open day {#var#} {{withdraw}}","dlt_category":"promotional"}'))), 'ok', 'the executive drafts a marketing SMS');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('m_wa', 'whatsapp', 'en', '{"category":"marketing","body":"Ref {{ref}} Open day {{1}} {{withdraw}}"}'))), 'ok', 'and a WhatsApp one');
select is(pg_temp.move(2, pg_temp.tpl('m_sms'), 'approve', pg_temp.dlt()) ->> 'constraint', 'templates_dlt_class', 'a marketing SMS is not approved as a service one');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('m_sms'), 'approve', pg_temp.dlt() || '{"dlt_category":"promotional"}')), 'ok', 'the manager approves the SMS');
select is(pg_temp.answer(pg_temp.move(2, pg_temp.tpl('m_wa'), 'approve')), 'ok', 'and the WhatsApp text');
create function pg_temp.guard(n int, p_code text) returns text language sql as $$ select coalesce(app.send_block_reason(pg_temp.lead(n), pg_temp.tpl(p_code)), 'allowed') $$;
select is(pg_temp.guard(1, 'm_sms'), 'allowed', 'an opted-in adult gets it');
select is(pg_temp.guard(2, 'm_sms'), 'minor_marketing', 'a minor does not');
select is(pg_temp.guard(2, 'm_wa'), 'minor_marketing', 'on either channel');
select is(pg_temp.guard(3, 'm_sms'), 'withdrawn', 'nor a person who withdrew');
select is(pg_temp.guard(4, 'm_sms'), 'withdrawn', 'or answered STOP');
select is(pg_temp.guard(5, 'm_sms'), 'lead_unavailable', 'or a restricted profile');
select is(pg_temp.guard(6, 'm_sms'), 'lead_unavailable', 'or a frozen one');

-- ---- D. a draft beside an approved text does not hide it -------------------------------------------------------------------------

-- The reply to a number with no account: English approved, Hindi in draft.
select is(pg_temp.answer(pg_temp.save(1, pg_temp.f('reply', 'whatsapp', 'en', '{"body":"Thanks for writing","system_use":"unknown_sender_reply","wa_approval_status":"approved"}'))), 'ok', 'the English reply');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('reply', 'whatsapp', 'hi', '{"body":"Dhanyavaad","system_use":"unknown_sender_reply"}'))), 'ok', 'a Hindi draft of it');
insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc) values
  ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ap-event', 'message', 'p-none', decode('00', 'hex'));
select is((app.apply_inbound_message_impl('eeeeeeee-eeee-4eee-8eee-000000000001', 'cccccccc-cccc-4ccc-8ccc-000000000001', 'whatsapp', 'wamid.AP', 'p-none', '98xxxxxx09', decode('aa', 'hex'), decode('05', 'hex'), now(), now()) ->> 'reply_queued'), 'true', 'a stranger is still answered');
select is((select template_id from app.message_sends where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000001'), pg_temp.tpl('reply'), 'with the English text');

-- The documents message: docs_a is the approved English one. A Hindi draft, and a Hindi reader.
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('docs_a', 'whatsapp', 'hi', '{"consent_purpose":"application_processing","system_use":"document_deficiency","body":"Ref {{ref}} Kholein"}'))), 'ok', 'a Hindi draft of the documents text');
insert into app.programmes (id, tenant_id, name, level, required_documents) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG', '[{"type":"class_10","for":"all"}]');
update app.memberships set programme_ids = array['33333333-3333-4333-8333-000000000001']::uuid[] where staff_user_id = pg_temp.who(7);
insert into app.intakes (id, tenant_id, academic_year, opens_on) values
  ('eeeeeeee-eeee-4eee-8eee-000000000002', '11111111-1111-4111-8111-000000000001', '2027-28', '2020-01-01'),
  ('eeeeeeee-eeee-4eee-8eee-000000000003', '11111111-1111-4111-8111-000000000001', '2028-29', '2020-01-01');
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000002', '11111111-1111-4111-8111-000000000001', 1, 'hi',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"application_processing","label":"l","detail":"d","required":false}]}');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
values ('11111111-1111-4111-8111-000000000001', pg_temp.lead(1), 'application_processing', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', 'staff');
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number) values
  ('abababab-abab-4bab-8bab-000000000001', '11111111-1111-4111-8111-000000000001', pg_temp.lead(1), 'eeeeeeee-eeee-4eee-8eee-000000000002',
   array['33333333-3333-4333-8333-000000000001']::uuid[], 'under_scrutiny', 'APP-1');
select is(pg_temp.val(pg_temp.who(7), 'aal2', $$select (api.raise_deficiency('abababab-abab-4bab-8bab-000000000001', array['class_10']) ->> 'message')$$), 'queued', 'a document is asked for and the message is queued');
select is((select template_id from app.message_sends where id = (select send_id from app.deficiencies where application_id = 'abababab-abab-4bab-8bab-000000000001')), pg_temp.tpl('docs_a'), 'with the English text');

-- The draft reminder.
select is(pg_temp.answer(pg_temp.save(1, pg_temp.f('left', 'whatsapp', 'en', '{"consent_purpose":"application_processing","body":"Ref {{ref}} Waiting: {{resume}}","system_use":"draft_reminder","wa_approval_status":"approved"}'))), 'ok', 'the English reminder');
select is(pg_temp.answer(pg_temp.save(3, pg_temp.f('left', 'whatsapp', 'hi', '{"consent_purpose":"application_processing","body":"Ref {{ref}} Baaki: {{resume}}","system_use":"draft_reminder"}'))), 'ok', 'a Hindi draft of it');
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, created_at, updated_at) values
  ('abababab-abab-4bab-8bab-000000000002', '11111111-1111-4111-8111-000000000001', pg_temp.lead(1), 'eeeeeeee-eeee-4eee-8eee-000000000003',
   array['33333333-3333-4333-8333-000000000001']::uuid[], 'draft', now() - interval '3 days', now() - interval '3 days');
select is(pg_temp.val(null, null, $$select (api.svc_abandonment_run() ->> 'reminders')$$, 'service_role'), '1', 'the reminder is queued for a Hindi reader');
select is((select s.template_id from app.message_sends s join app.abandoned_drafts d on d.send_id = s.id), pg_temp.tpl('left'), 'in English');

-- The breach notice: the Hindi email is reopened and reworded, the English one stays approved.
select is(pg_temp.answer(pg_temp.move(1, pg_temp.tpl('breach_notice_email', 'hi'), 'reopen')), 'ok', 'the administrator reopens the Hindi breach email');
create function pg_temp.dpo(p_stmt text) returns text language sql as $$ select pg_temp.val(pg_temp.who(6), 'aal2', p_stmt) $$;
create temp table ids (v text);
insert into ids select pg_temp.dpo($$select (api.open_breach(now() - interval '30 minutes', 'Mailbox exposed', array['contact'], 1, 0)) ->> 'id'$$);
select is(pg_temp.dpo(format($$select (api.add_breach_affected(%L, array['NA-27-AP0001'])) ->> 'new'$$, (select v from ids))), '1', 'one person is affected');
select is(pg_temp.dpo(format($$select (api.set_breach_notice(%L, %L::jsonb)) ->> 'saved'$$, (select v from ids), jsonb_build_object(
  'en', jsonb_build_object('what_happened', 'a', 'consequences', 'b', 'what_we_did', 'c', 'what_to_do', 'd', 'contact', 'e'),
  'hi', jsonb_build_object('what_happened', 'a', 'consequences', 'b', 'what_we_did', 'c', 'what_to_do', 'd', 'contact', 'e')))), 'true', 'with a Hindi notice');
select is(pg_temp.dpo(format($$select (api.queue_breach_notices(%L, %L::jsonb)) ->> 'email'$$, (select v from ids),
  jsonb_build_array(jsonb_build_object('lead_id', pg_temp.lead(1), 'language', 'hi', 'vars_enc', '\x0a0b')))), '1', 'the email is queued');
select is((select template_id from app.message_sends where purpose = 'breach_notice' and channel = 'email'), pg_temp.tpl('breach_notice_email'), 'in the approved English text');

select * from finish();
rollback;
