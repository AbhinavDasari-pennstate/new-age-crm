-- Bad on purpose: materialised views have no RLS and must never sit in an exposed schema.
create materialized view api.funnel_counts as
  select count(*) as total from public.colleges;
