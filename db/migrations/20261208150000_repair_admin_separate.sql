-- THK-Repair: its own admins, apart from Student Life (owner, 8 Dec 2026: "แยก admin กับ แอพ student life",
-- and make sirisak.wich@thk.ac.th the THK-Repair admin).
-- Before: every Student Life admin (profiles.role = 'admin') held every repair role automatically and only they could set roles.
-- After: only repair_roles counts. A repair admin (role 'admin' in repair_roles) holds every repair role and is the only one
-- who may set roles; the last repair admin cannot be removed. Student Life admins see THK-Repair like any other teacher
-- (their own requests) unless they are given a role here.

-- 1) roles come only from repair_roles; a repair admin counts as every role
create or replace function private.repair_has(p_role text) returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce(private.is_staff() and exists (select 1 from public.repair_roles r
    where r.user_id = auth.uid() and (p_role is null or r.role = p_role or r.role = 'admin')), false) $$;

-- 2) setting roles: repair admins only; never leave THK-Repair without an admin
create or replace function public.repair_set_roles(p_user uuid, p_roles text[]) returns text language plpgsql security definer set search_path to '' as $$
declare v_who text; v_by text;
begin
  if not private.repair_has('admin') then raise exception 'เฉพาะผู้ดูแลระบบแจ้งซ่อม' using errcode = '42501'; end if;
  if exists (select 1 from unnest(coalesce(p_roles, '{}')) r where r not in ('approver', 'technician', 'admin', 'storekeeper')) then raise exception 'บทบาทไม่ถูกต้อง'; end if;
  select trim(coalesce(p.name, '') || ' · ' || coalesce(p.email, '')) into v_who from public.profiles p where p.id = p_user and p.role not in ('pending', 'parent', 'security', 'none');
  if v_who is null then raise exception 'ไม่พบบัญชีครู / บุคลากรนี้'; end if;
  if not ('admin' = any (coalesce(p_roles, '{}')))
     and not exists (select 1 from public.repair_roles r join public.profiles p on p.id = r.user_id
                     where r.role = 'admin' and r.user_id <> p_user and p.role not in ('pending', 'parent', 'security', 'none')) then
    raise exception 'ต้องมีผู้ดูแลระบบแจ้งซ่อมอย่างน้อย 1 คน (ตั้งคนอื่นเป็นผู้ดูแลก่อน)'; end if;
  select coalesce(nullif(p.name, ''), p.email) into v_by from public.profiles p where p.id = auth.uid();
  delete from public.repair_roles where user_id = p_user and not (role = any (coalesce(p_roles, '{}')));
  insert into public.repair_roles (user_id, role, by_name) select p_user, r, v_by from unnest(coalesce(p_roles, '{}')) r on conflict do nothing;
  insert into public.registry_history (student_id, action, detail, by_name) values (null, 'สิทธิ์ระบบแจ้งซ่อม',
    v_who || ' · ' || coalesce(nullif(array_to_string(array(select case r when 'approver' then 'ผู้อนุมัติ' when 'technician' then 'ช่าง'
      when 'storekeeper' then 'เจ้าหน้าที่พัสดุ' else 'ผู้ดูแลระบบแจ้งซ่อม' end from unnest(p_roles) r), ', '), ''), 'ไม่มีบทบาท'), v_by);
  return 'ok';
end $$;

-- 3) the staff list for the roles page (profiles are readable only by Student Life admins, so repair admins get it here)
create or replace function public.repair_staff_list() returns table (id uuid, name text, email text) language sql stable security definer set search_path to '' as $$
  select p.id, coalesce(nullif(p.name, ''), p.email), p.email from public.profiles p
   where private.repair_has('admin') and p.role not in ('pending', 'parent', 'security', 'none')
   order by 2 $$;
revoke all on function public.repair_staff_list() from public, anon;
grant execute on function public.repair_staff_list() to authenticated;

-- 4) who may read repair_roles: own rows, or a repair admin
drop policy if exists "own or admin read repair roles" on public.repair_roles;
create policy "own or repair admin read repair roles" on public.repair_roles for select to authenticated
  using (user_id = (select auth.uid()) or (select private.repair_has('admin')));

-- 5) the first THK-Repair admin
insert into public.repair_roles (user_id, role, by_name)
select p.id, 'admin', 'ตั้งค่าเริ่มต้น (เจ้าของระบบ)' from public.profiles p
 where lower(p.email) = 'sirisak.wich@thk.ac.th' and p.role not in ('pending', 'parent', 'security', 'none')
on conflict do nothing;
do $c$ begin
  if not exists (select 1 from public.repair_roles r join public.profiles p on p.id = r.user_id where r.role = 'admin' and lower(p.email) = 'sirisak.wich@thk.ac.th') then
    raise exception 'sirisak.wich@thk.ac.th: no approved staff account'; end if;
end $c$;
insert into public.registry_history (student_id, action, detail, by_name)
select null, 'สิทธิ์ระบบแจ้งซ่อม', trim(coalesce(p.name, '') || ' · ' || p.email) || ' · ผู้ดูแลระบบแจ้งซ่อม (แยกจากผู้ดูแล Student Life)', 'ตั้งค่าเริ่มต้น (เจ้าของระบบ)'
  from public.profiles p where lower(p.email) = 'sirisak.wich@thk.ac.th';
