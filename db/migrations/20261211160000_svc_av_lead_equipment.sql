-- จองห้องประชุม (owner, 11 Dec 2026): nontachai@thk.ac.th = เจ้าหน้าที่ + หัวหน้า งานโสตทัศนศึกษา + ผู้อนุมัติห้อง, and may set up ONLY the
-- loan equipment ("อุปกรณ์ที่ให้ยืม (ไม่เกี่ยวกับคลังพัสดุ)") in ตั้งค่าห้องประชุม — not rooms, people / roles or booking rules.
-- Rule (not tied to the e-mail): a lead (หัวหน้า) of unit 'av' (งานโสตทัศนศึกษา) may add / edit loan equipment; everything else in the
-- settings stays TK-ONE admin only (svc_admin_room / _roles / _rules unchanged).
-- Rollback: put back `if not private.svc_admin() then` in svc_admin_equipment and delete the three svc_roles rows with by_name below.

create or replace function public.svc_admin_equipment(p jsonb)
 returns uuid language plpgsql security definer set search_path to ''
as $function$
declare v_id uuid;
begin
  if not (private.svc_admin() or private.svc_has('lead', 'av')) then raise exception 'เฉพาะผู้ดูแล TK-ONE หรือหัวหน้างานโสตทัศนศึกษา' using errcode = '42501'; end if;
  begin v_id := nullif(p ->> 'id', '')::uuid; exception when others then raise exception 'รหัสอุปกรณ์ไม่ถูกต้อง'; end;
  if coalesce(p ->> 'total_qty', '') !~ '^[0-9]{1,4}$' or coalesce(nullif(p ->> 'out_qty', ''), '0') !~ '^[0-9]{1,4}$' then raise exception 'จำนวนเป็นตัวเลขเท่านั้น'; end if;
  if v_id is null then
    insert into public.svc_equipment (cat_id, name, total_qty, out_qty, note, active) values (p ->> 'cat_id', trim(p ->> 'name'), (p ->> 'total_qty')::int,
      coalesce(nullif(p ->> 'out_qty', '')::int, 0), nullif(trim(p ->> 'note'), ''), coalesce((p ->> 'active')::boolean, true)) returning id into v_id;
  else
    update public.svc_equipment set cat_id = p ->> 'cat_id', name = trim(p ->> 'name'), total_qty = (p ->> 'total_qty')::int, out_qty = coalesce(nullif(p ->> 'out_qty', '')::int, 0),
      note = nullif(trim(p ->> 'note'), ''), active = coalesce((p ->> 'active')::boolean, true), updated_at = now() where id = v_id;
    if not found then raise exception 'ไม่พบอุปกรณ์'; end if;
  end if;
  perform private.svc_log(null, 'admin_equipment', null, null, p ->> 'name', false, p);
  return v_id;
end $function$;
revoke all on function public.svc_admin_equipment(jsonb) from public, anon;
grant execute on function public.svc_admin_equipment(jsonb) to authenticated;

insert into public.svc_roles (user_id, unit, role, by_name)
select u.id, x.unit, x.role, 'ตั้งค่าโดยระบบ (คำสั่งเจ้าของระบบ)'
  from auth.users u join public.profiles p on p.id = u.id
 cross join (values ('av', 'staff'), ('av', 'lead'), ('*', 'approver')) x(unit, role)
 where lower(u.email) = 'nontachai@thk.ac.th'
on conflict (user_id, unit, role) do nothing;
