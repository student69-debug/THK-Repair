-- 10 Dec 2026: ตั้งค่าห้องประชุม → บันทึกสิทธิ์ failed with "column reference e is ambiguous"
-- (loop variable e = alias e of jsonb_array_elements in the insert). Same fix as veh_admin_roles in round 13.
create or replace function public.svc_admin_roles(p_user uuid, p_roles jsonb)
 returns text language plpgsql security definer set search_path to '' as $function$
declare v_el jsonb; v_units jsonb := private.svc_units();
begin
  if not private.svc_admin() then raise exception 'เฉพาะผู้ดูแล TK-ONE' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user and p.role not in ('pending', 'parent', 'security', 'none')) then raise exception 'เลือกได้เฉพาะบุคลากร'; end if;
  if jsonb_typeof(p_roles) <> 'array' or jsonb_array_length(p_roles) > 30 then raise exception 'รายการสิทธิ์ไม่ถูกต้อง'; end if;
  for v_el in select j.value from jsonb_array_elements(p_roles) j loop
    if (v_el ->> 'role') in ('approver', 'override') then
      if coalesce(v_el ->> 'unit', '*') <> '*' then raise exception 'ผู้อนุมัติไม่ผูกกับฝ่าย'; end if;
    elsif (v_el ->> 'role') in ('staff', 'lead') then
      if not (v_units ? (v_el ->> 'unit')) then raise exception 'ไม่มีฝ่ายนี้'; end if;
    else raise exception 'บทบาทไม่ถูกต้อง'; end if;
  end loop;
  delete from public.svc_roles where user_id = p_user;
  insert into public.svc_roles (user_id, unit, role, by_name)
    select distinct p_user, case when (j.value ->> 'role') in ('approver', 'override') then '*' else j.value ->> 'unit' end, j.value ->> 'role', private.svc_actor()
    from jsonb_array_elements(p_roles) j;
  perform private.svc_log(null, 'admin_roles', null, null, null, false, jsonb_build_object('user', p_user, 'roles', p_roles));
  return 'ok';
end $function$;
revoke all on function public.svc_admin_roles(uuid, jsonb) from public, anon;
grant execute on function public.svc_admin_roles(uuid, jsonb) to authenticated;

-- owner, 10 Dec 2026: the test account gets every room-booking role (each unit staff + lead, approver, override) "เพื่อทดสอบระบบ และจะมาปรับที่หลัง"
insert into public.svc_roles (user_id, unit, role, by_name)
select u.id, x.unit, x.role, 'ตั้งค่าโดยระบบ (ทดสอบ)'
from auth.users u
cross join (select k as unit, r as role from jsonb_object_keys((select value from public.svc_settings where key = 'units')) k, unnest(array['staff', 'lead']) r
            union all select '*', 'approver' union all select '*', 'override') x
where lower(u.email) = 'sirisak.wich@thk.ac.th'
  and not exists (select 1 from public.svc_roles s where s.user_id = u.id and s.unit = x.unit and s.role = x.role);
