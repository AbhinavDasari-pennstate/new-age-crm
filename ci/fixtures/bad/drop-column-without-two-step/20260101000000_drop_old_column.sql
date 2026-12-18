-- Bad on purpose: no earlier migration deprecated this column, and no two-step marker.
alter table public.colleges drop column old_name;
