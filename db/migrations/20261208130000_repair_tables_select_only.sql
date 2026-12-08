-- THK-Repair: signed-in users only read; every write goes through repair_save / repair_action (security section 64 found the default insert grant)
revoke insert, update, delete, truncate, references, trigger on public.repair_requests, public.repair_roles from authenticated, anon;
revoke all on public.repair_requests, public.repair_roles from anon;
