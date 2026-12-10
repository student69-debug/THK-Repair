-- TK-ONE admin power needs a second factor (owner, 10 Dec 2026: "เปิด MFA ให้บัญชีผู้ดูแลระบบ").
-- A repair_roles 'admin' row (counts as every repair / inventory / room-booking admin) and a veh_roles 'admin' row
-- now count only when the caller's session passed TOTP (JWT claim aal = aal2). Other roles of the same person still
-- work at aal1. Every admin RPC, svc_admin(), veh_admin(), tk_set_status, repair_set_roles … go through these two helpers.
-- Rollback: the same functions without the last "and (...)" line.

create or replace function private.repair_has(p_role text)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select coalesce(private.is_staff() and exists (select 1 from public.repair_roles r
    where r.user_id = auth.uid() and (p_role is null or r.role = p_role or r.role = 'admin')
      and (r.role <> 'admin' or coalesce(auth.jwt() ->> 'aal', '') = 'aal2')), false) $function$;

create or replace function private.veh_has(p_role text)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select coalesce(private.is_staff() and exists (select 1 from public.veh_roles r where r.user_id = auth.uid() and r.role = p_role)
    and (p_role <> 'admin' or coalesce(auth.jwt() ->> 'aal', '') = 'aal2'), false) $function$;
