-- Bad on purpose: P2 and P3 tables are reachable only through api functions.
grant select on public.leads to authenticated;
