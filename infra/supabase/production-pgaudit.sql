-- Production only. Applied by infra/scripts/deploy-env.sh after the migrations; safe to run again.
-- pgaudit records what direct sessions do (SQL editor, psql), so reads made under break-glass are
-- logged. The logs reach CloudWatch in Mumbai through the Supabase log drain (R1-M2).
-- Scoped to the postgres role: API traffic goes through other roles and would flood the log with
-- statements that carry applicant data.
create extension if not exists pgaudit with schema extensions;

alter role postgres set pgaudit.log = 'read, write, ddl, role';
alter role postgres set pgaudit.log_parameter = 'off';
alter role postgres set pgaudit.log_relation = 'on';
