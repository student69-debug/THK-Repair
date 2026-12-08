-- Home dashboard for everyone (owner, 8 Dec 2026, sent the old Utilities THK dashboard: "ทุกคน ทุก role จะเห็นเหมือนกัน · สถิติการแจ้งซ่อมสะสมแต่ละอาคาร
-- แยกสีตามประเภทงาน · กราฟสัดส่วนประเภทงาน · คิวสถานะกำลังดำเนินการซ่อมขณะนี้ จัดเรียงให้สอดคล้องกับการเปลี่ยนสถานะของผู้มีสิทธิ์อนุมัติ").
-- A requester may read only their own requests (RLS), so the school-wide numbers come from one SECURITY DEFINER function that returns
-- COUNTS and the open queue with building / room / place only — no names, phones, symptoms, photos or signatures.
create or replace function public.repair_dashboard() returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v jsonb;
begin
  if not coalesce(private.is_staff(), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  select jsonb_build_object(
    'at', now(),
    -- every request that was sent (not drafts, not cancelled), per building × type of job
    'by_building', coalesce((select jsonb_agg(jsonb_build_object('building', b, 'category', c, 'n', n) order by b, c) from (
        select coalesce(nullif(trim(r.building), ''), 'ไม่ระบุอาคาร') b, r.category c, count(*) n from public.repair_requests r
        where r.status not in ('draft', 'cancelled') group by 1, 2) t), '[]'),
    'by_category', coalesce((select jsonb_object_agg(c, n) from (
        select r.category c, count(*) n from public.repair_requests r where r.status not in ('draft', 'cancelled') group by 1) t), '{}'),
    'by_status', coalesce((select jsonb_object_agg(s, n) from (
        select r.status s, count(*) n from public.repair_requests r where r.status not in ('draft', 'cancelled') group by 1) t), '{}'),
    -- the open queue in the order the approver / technician moved it: working now → waiting for parts → technician assigned → approved, oldest step first
    'queue', coalesce((select jsonb_agg(q order by q ->> 'category', (q ->> 'rank')::int, q ->> 'step_at') from (
        select jsonb_build_object('id', r.id, 'doc_no', r.doc_no, 'category', r.category, 'status', r.status, 'urgency', r.urgency,
          'building', r.building, 'room', r.room, 'place', left(r.place, 60),
          'rank', case r.status when 'in_progress' then 1 when 'waiting_procurement' then 2 when 'assigned' then 3 else 4 end,
          'step_at', coalesce(case r.status when 'in_progress' then r.started_at when 'assigned' then r.assign_at when 'approved' then r.approve_at end, r.updated_at)) q
        from public.repair_requests r where r.status in ('approved', 'assigned', 'in_progress', 'waiting_procurement')
        order by r.updated_at limit 300) t), '[]')
  ) into v;
  return v;
end $$;
revoke all on function public.repair_dashboard() from public, anon;
grant execute on function public.repair_dashboard() to authenticated;
