-- Owner, 11 Dec 2026: krongphong230926@gmail.com (Student Life role executive = read-only) is the vehicle deputy director (veh_roles deputy).
-- private.readonly_guard refuses every write by an executive, also inside veh_action (SECURITY DEFINER), so the deputy step
-- (update veh_requests, delete veh_holds on refusal) needs the same kind of exception ปค.03 / sv_room_checks have:
-- only veh_requests UPDATE and veh_holds DELETE, and only while the caller holds the veh deputy role. veh_action still checks
-- the step itself; authenticated has no direct write grants on either table.

create or replace function private.readonly_guard()
 returns trigger language plpgsql security definer set search_path to ''
as $function$
begin
  if private.my_role() = 'executive'
     and not (tg_table_name in ('feedback', 'help_questions', 'help_log', 'help_faq', 'staff_activity', 'push_subs', 'staff_online', 'notices', 'usage_hourly')
              or (tg_table_name = 'registry_history' and tg_op = 'INSERT')
              or (tg_table_name = 'behavior_inquiries' and tg_op = 'UPDATE')
              or (tg_table_name = 'sv_room_checks' and private.sv_leader())
              or (((tg_table_name = 'veh_requests' and tg_op = 'UPDATE') or (tg_table_name = 'veh_holds' and tg_op = 'DELETE'))
                  and private.veh_has('deputy'))) then
    raise exception 'ผู้บริหารดูข้อมูลได้อย่างเดียว ไม่สามารถบันทึก แก้ไข หรือลบ' using errcode = '42501';
  end if;
  return null;
end $function$;

insert into public.veh_roles (user_id, role, by_name, at)
select p.id, 'deputy', 'ตั้งค่าโดยระบบ (คำสั่งเจ้าของระบบ)', now()
from public.profiles p
where lower(p.email) = lower('krongphong230926@gmail.com')
  and not exists (select 1 from public.veh_roles r where r.user_id = p.id and r.role = 'deputy');
