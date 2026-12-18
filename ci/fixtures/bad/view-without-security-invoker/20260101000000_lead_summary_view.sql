-- Bad on purpose: a view without security_invoker runs as its owner and skips RLS.
create view api.lead_summary as
  select id from public.colleges;
