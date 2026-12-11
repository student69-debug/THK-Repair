-- 11 Dec 2026 (owner): 1) จัดซื้อ-จ้าง: the technician's result (work note, result, materials) keeps the job in จัดซื้อ-จ้าง
-- until the technician closes it later as "ซ่อมเสร็จ" or "จัดซื้อจัดจ้างเสร็จแล้ว".
-- 2) data for the summary tables / pivots of repair, vehicle and room work — TK-ONE admins and deputy directors only.

alter table public.repair_requests
  add column if not exists proc_rec_at timestamptz,
  add column if not exists proc_close text;
alter table public.repair_requests drop constraint if exists repair_requests_proc_close_check;
alter table public.repair_requests add constraint repair_requests_proc_close_check check (proc_close is null or proc_close in ('fixed', 'procured'));

-- patch repair_action in place (checked replaces: each must hit exactly once)
do $do$
declare d text := pg_get_functiondef('public.repair_action(uuid,text,jsonb)'::regprocedure); n text;
begin
  -- record while in จัดซื้อ-จ้าง: stay there, keep done_at empty, own log word and notice
  n := replace(d, $a$set status = 'completed', work_note = left($a$,
    $a$set status = case when x.status = 'waiting_procurement' then 'waiting_procurement' else 'completed' end,
        proc_rec_at = case when x.status = 'waiting_procurement' then now() else proc_rec_at end, work_note = left($a$);
  if n = d then raise exception 'patch 1 missed'; end if; d := n;
  n := replace(d, $a$done_at = now(), done_sign$a$, $a$done_at = case when x.status = 'waiting_procurement' then null else now() end, done_sign$a$);
  if n = d then raise exception 'patch 2 missed'; end if; d := n;
  n := replace(d, $a$private.repair_log('done', null)$a$, $a$private.repair_log(case when x.status = 'waiting_procurement' then 'proc_record' else 'done' end, null)$a$);
  if n = d then raise exception 'patch 3 missed'; end if; d := n;
  n := replace(d, $a$'แจ้งซ่อม: ซ่อมเสร็จแล้ว', x.doc_no, '#/repair/r/' || p_id, 'repair-done')$a$,
    $a$case when x.status = 'waiting_procurement' then 'แจ้งซ่อม: บันทึกผลแล้ว · รอจัดซื้อ-จ้างเสร็จ' else 'แจ้งซ่อม: ซ่อมเสร็จแล้ว' end, x.doc_no, '#/repair/r/' || p_id,
      case when x.status = 'waiting_procurement' then 'repair-proc-record' else 'repair-done' end)$a$);
  if n = d then raise exception 'patch 4 missed'; end if; d := n;
  -- sending to จัดซื้อ-จ้าง again clears an earlier record / close
  n := replace(d, $a$proc_head_ok = null, proc_head_note = null,$a$, $a$proc_head_ok = null, proc_head_note = null, proc_rec_at = null, proc_close = null,$a$);
  if n = d then raise exception 'patch 5 missed'; end if; d := n;
  -- new action proc_close
  n := replace(d, $a$  elsif p_action in ('start', 'wait', 'resume', 'done') then$a$, $a$  elsif p_action = 'proc_close' then
    if x.status <> 'waiting_procurement' or x.proc_rec_at is null then raise exception 'บันทึกผลการดำเนินงานก่อน แล้วจึงปิดงานจัดซื้อ-จ้าง'; end if;
    if x.assign_to is distinct from auth.uid() and not private.repair_has('approver') then raise exception 'เฉพาะช่างที่ได้รับมอบหมาย' using errcode = '42501'; end if;
    if coalesce(p ->> 'close', '') not in ('fixed', 'procured') then raise exception 'เลือกสถานะปิดงาน'; end if;
    update public.repair_requests set status = 'completed', proc_close = p ->> 'close', done_at = now(), updated_at = now(),
      log = log || private.repair_log('proc_close', case when p ->> 'close' = 'fixed' then 'ซ่อมเสร็จ' else 'จัดซื้อจัดจ้างเสร็จแล้ว' end || coalesce(' · ' || v_note, '')) where id = p_id;
    begin perform private.push_notify(array(select distinct u from unnest(array[x.requester_id, x.approve_by]) u where u is not null and u is distinct from auth.uid()),
      case when p ->> 'close' = 'fixed' then 'แจ้งซ่อม: ซ่อมเสร็จแล้ว' else 'แจ้งซ่อม: จัดซื้อจัดจ้างเสร็จแล้ว' end, x.doc_no, '#/repair/r/' || p_id, 'repair-done'); exception when others then null; end;
    return 'ok';
  elsif p_action in ('start', 'wait', 'resume', 'done') then$a$);
  if n = d then raise exception 'patch 6 missed'; end if; d := n;
  execute d;
end $do$;

-- ---- reports: who may read ----
create or replace function private.tk_report_ok()
 returns boolean language sql stable security definer set search_path to ''
as $f$ select coalesce(private.is_staff(), false) and (private.repair_has('admin') or private.veh_has('admin') or private.veh_has('deputy')) $f$;
revoke all on function private.tk_report_ok() from public, anon;
grant execute on function private.tk_report_ok() to authenticated;

create or replace function public.tk_report_access()
 returns boolean language sql stable security definer set search_path to ''
as $f$ select private.tk_report_ok() $f$;
revoke all on function public.tk_report_access() from public, anon;
grant execute on function public.tk_report_access() to authenticated;

-- public holidays (วันหยุดนักขัตฤกษ์) for the vehicle allowance view
create table if not exists private.tk_holidays (day date primary key, name text not null check (char_length(name) between 1 and 100));
alter table private.tk_holidays enable row level security;
revoke all on private.tk_holidays from public, anon, authenticated;

create or replace function public.tk_set_holidays(p jsonb)
 returns integer language plpgsql security definer set search_path to ''
as $f$
declare v_n int;
begin
  if not private.tk_report_ok() then raise exception 'เฉพาะผู้ดูแลระบบ / รองผู้อำนวยการ' using errcode = '42501'; end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 400 or exists (select 1 from jsonb_array_elements(p) e
     where coalesce(e ->> 'day', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or char_length(coalesce(trim(e ->> 'name'), '')) not between 1 and 100) then
    raise exception 'รายการวันหยุดไม่ถูกต้อง (วันที่ YYYY-MM-DD และชื่อวันหยุด)'; end if;
  delete from private.tk_holidays where true;
  insert into private.tk_holidays (day, name)
    select distinct on ((e ->> 'day')::date) (e ->> 'day')::date, trim(e ->> 'name') from jsonb_array_elements(p) e order by (e ->> 'day')::date;
  get diagnostics v_n = row_count;
  return v_n;
end $f$;
revoke all on function public.tk_set_holidays(jsonb) from public, anon;
grant execute on function public.tk_set_holidays(jsonb) to authenticated;

-- one range check for the three reports (≤ 2 years)
create or replace function private.tk_report_range(p_from date, p_to date)
 returns void language plpgsql immutable set search_path to ''
as $f$ begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 731 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 2 ปี)'; end if;
end $f$;
revoke all on function private.tk_report_range(date, date) from public, anon;

-- 1) repair: every sent request in the range (by sending date), with procurement and cost figures
create or replace function public.tk_report_repair(p_from date, p_to date)
 returns jsonb language plpgsql stable security definer set search_path to ''
as $f$
begin
  if not private.tk_report_ok() then raise exception 'เฉพาะผู้ดูแลระบบ / รองผู้อำนวยการ' using errcode = '42501'; end if;
  perform private.tk_report_range(p_from, p_to);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'doc_no', r.doc_no, 'category', r.category, 'status', r.status, 'urgency', r.urgency, 'item', r.item, 'building', r.building, 'room', r.room,
      'department', r.department, 'requester', r.requester_name, 'tech', r.assign_name, 'submitted_at', r.submitted_at, 'approve_at', r.approve_at,
      'done_at', r.done_at, 'result', r.result, 'cost', r.cost,
      'mat_cost', (select coalesce(sum((m ->> 'cost')::numeric), 0) from jsonb_array_elements(coalesce(r.materials, '[]')) m),
      'mat_n', jsonb_array_length(coalesce(r.materials, '[]')),
      'proc', r.wait_note is not null or exists (select 1 from jsonb_array_elements(coalesce(r.log, '[]')) l where l ->> 'action' = 'wait'),
      'proc_kind', nullif(split_part(coalesce(r.wait_note, ''), ':', 1), ''), 'proc_head_ok', r.proc_head_ok, 'proc_close', r.proc_close)
      order by r.submitted_at)
    from public.repair_requests r
   where r.status <> 'draft' and r.submitted_at >= (p_from::timestamp at time zone 'Asia/Bangkok')
     and r.submitted_at < ((p_to + 1)::timestamp at time zone 'Asia/Bangkok')), '[]');
end $f$;

-- 2) vehicles: trips that touch the range + the holiday list
create or replace function public.tk_report_veh(p_from date, p_to date)
 returns jsonb language plpgsql stable security definer set search_path to ''
as $f$
begin
  if not private.tk_report_ok() then raise exception 'เฉพาะผู้ดูแลระบบ / รองผู้อำนวยการ' using errcode = '42501'; end if;
  perform private.tk_report_range(p_from, p_to);
  return jsonb_build_object(
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'doc_no', q.doc_no, 'status', q.status, 'starts_at', q.starts_at, 'ends_at', q.ends_at, 'destination', q.destination, 'province', q.province,
        'purpose', q.purpose, 'dept', q.dept, 'requester', q.requester_name, 'staff_n', q.staff_n, 'student_n', q.student_n, 'mode', q.mode,
        'trip_mode', q.trip_mode, 'shared', q.share_of is not null, 'plate', v.plate, 'kind', v.kind, 'driver', q.driver_name,
        'fuel_liters', q.fuel_liters, 'fuel_baht', q.fuel_baht, 'odometer_in', q.odometer_in) order by q.starts_at)
      from public.veh_requests q left join public.veh_vehicles v on v.id = q.vehicle_id
     where q.status not in ('draft') and q.starts_at < ((p_to + 1)::timestamp at time zone 'Asia/Bangkok')
       and q.ends_at >= (p_from::timestamp at time zone 'Asia/Bangkok')), '[]'),
    'holidays', coalesce((select jsonb_agg(jsonb_build_object('day', h.day, 'name', h.name) order by h.day) from private.tk_holidays h), '[]'));
end $f$;

-- 3) meeting rooms: bookings that touch the range + the active rooms (free time = maintenance windows)
create or replace function public.tk_report_svc(p_from date, p_to date)
 returns jsonb language plpgsql stable security definer set search_path to ''
as $f$
begin
  if not private.tk_report_ok() then raise exception 'เฉพาะผู้ดูแลระบบ / รองผู้อำนวยการ' using errcode = '42501'; end if;
  perform private.tk_report_range(p_from, p_to);
  return jsonb_build_object(
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'doc_no', b.doc_no, 'status', b.status, 'title', b.title, 'unit', b.unit_name, 'requester', b.requester_name, 'room_id', b.room_id,
        'room', coalesce(rm.name, b.place_text), 'starts_at', b.starts_at, 'ends_at', b.ends_at, 'attendees', b.attendees,
        'setup_min', b.setup_min, 'teardown_min', b.teardown_min) order by b.starts_at)
      from public.svc_bookings b left join public.svc_rooms rm on rm.id = b.room_id
     where b.status not in ('draft') and b.starts_at is not null and b.starts_at < ((p_to + 1)::timestamp at time zone 'Asia/Bangkok')
       and b.ends_at >= (p_from::timestamp at time zone 'Asia/Bangkok')), '[]'),
    'rooms', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'capacity', r.capacity) order by r.sort) from public.svc_rooms r where r.active), '[]'));
end $f$;

revoke all on function public.tk_report_repair(date, date), public.tk_report_veh(date, date), public.tk_report_svc(date, date) from public, anon;
grant execute on function public.tk_report_repair(date, date), public.tk_report_veh(date, date), public.tk_report_svc(date, date) to authenticated;
