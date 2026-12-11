-- TK-ONE รายงานข้อมูล: pivot / cards / data table computed in the database (owner, 11 Dec 2026: "ทำข้อรวม pivot ในฐานข้อมูลเลย").
-- The page no longer downloads every row: it asks for the summary (cards + small side tables), the pivot cells (row × column × value)
-- and one page of the data table (25 rows, search in the database, ≤ 5000 for CSV).
-- Same access as before: private.tk_report_ok() (repair admin at aal2, veh admin, veh deputy). Range ≤ 731 days.
-- One fact row per item (repair = request, veh = trip-day, svc = room-day) is built by private.tk_fact as jsonb; dimension keys are
-- whitelisted and read with ->> (a parameter, never SQL text), so no dynamic SQL.
-- Codes (category, status, result …) are returned as codes; the page puts the Thai labels on.
-- Rollback: 20261211140000_tk_report_server_side.rollback.sql (drops these; the old tk_report_repair / _veh / _svc stay until the drop migration).

create or replace function private.tk_fact(p_t text, p_from date, p_to date, p_scope text)
 returns setof jsonb language plpgsql stable set search_path to ''
as $f$
declare
  v_a timestamptz := p_from::timestamp at time zone 'Asia/Bangkok';
  v_z timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Bangkok';
begin
  if p_t = 'repair' then
    return query
    select jsonb_build_object(
      'doc', x.doc_no, 'date', x.d::text, 'month', to_char(x.d, 'YYYY-MM'), 'cat', x.category, 'status', x.status, 'urg', x.urgency,
      'item', x.item, 'building', coalesce(nullif(x.building, ''), '—'), 'room', x.room, 'dept', coalesce(nullif(x.department, ''), '—'),
      'req', x.requester_name, 'tech', coalesce(nullif(x.assign_name, ''), '—'),
      'proc', case when x.proc then '1' else '0' end,
      'pkind', case when x.proc then coalesce(nullif(split_part(coalesce(x.wait_note, ''), ':', 1), ''), 'ไม่ระบุ') else '—' end,
      'head', case when not x.proc then '—' when x.proc_head_ok is true then 'ok' when x.proc_head_ok is false then 'no' else 'wait' end,
      'result', coalesce(x.result, '—'),
      'close', coalesce(x.proc_close, case when x.status = 'completed' then 'fixed' else '—' end),
      'cost', x.cost, 'mat', x.mat, 'matn', x.matn,
      'done', case when x.done_at is null then null else (x.done_at at time zone 'Asia/Bangkok')::date::text end)
    from (select r.*, (r.submitted_at at time zone 'Asia/Bangkok')::date as d,
                 (r.wait_note is not null or exists (select 1 from jsonb_array_elements(coalesce(r.log, '[]')) l where l ->> 'action' = 'wait')) as proc,
                 (select coalesce(sum((m ->> 'cost')::numeric), 0) from jsonb_array_elements(coalesce(r.materials, '[]')) m) as mat,
                 jsonb_array_length(coalesce(r.materials, '[]')) as matn
            from public.repair_requests r
           where r.status <> 'draft' and r.submitted_at >= v_a and r.submitted_at < v_z) x
    where p_scope = 'all' or x.proc;
  elsif p_t = 'veh' then
    return query
    select jsonb_build_object(
      'doc', q.doc_no, 'date', g.dd::date::text, 'month', to_char(g.dd, 'YYYY-MM'), 'wday', extract(dow from g.dd)::int::text,
      'type', case when h.day is not null then 'hol' when extract(dow from g.dd) in (0, 6) then 'we' else 'work' end,
      'hname', h.name,
      'drv', coalesce(nullif(q.driver_name, ''), case when q.mode = 'school' then 'ไม่ระบุ' else '(ไม่ใช้รถโรงเรียน)' end),
      'car', case when v.plate is null then '—' else v.plate || coalesce(' · ' || v.kind, '') end,
      'req', q.requester_name, 'dept', coalesce(nullif(q.dept, ''), '—'), 'prov', coalesce(nullif(q.province, ''), '—'), 'mode', q.mode, 'st', q.status)
    from public.veh_requests q
    left join public.veh_vehicles v on v.id = q.vehicle_id
    cross join lateral generate_series(greatest((q.starts_at at time zone 'Asia/Bangkok')::date, p_from)::timestamp,
                                       least((q.ends_at at time zone 'Asia/Bangkok')::date, p_to)::timestamp, interval '1 day') g(dd)
    left join private.tk_holidays h on h.day = g.dd::date
    where q.status <> 'draft' and (p_scope = 'all' or q.status in ('approved', 'returned', 'done'))
      and q.starts_at < v_z and q.ends_at >= v_a;
  elsif p_t = 'svc' then
    return query
    select jsonb_build_object(
      'doc', y.doc_no, 'date', y.dd::text, 'month', to_char(y.dd, 'YYYY-MM'), 'wday', extract(dow from y.dd)::int::text,
      'room', y.room, 'room_id', y.room_id, 'unit', coalesce(nullif(y.unit_name, ''), '—'), 'title', y.title, 'req', y.requester_name,
      'ppl', coalesce(y.attendees, 0), 'hours', round(y.hrs::numeric, 2))
    from (select b.doc_no, b.room_id, coalesce(rm.name, b.place_text, '—') as room, b.unit_name, b.title, b.requester_name, b.attendees,
                 g.dd::date as dd,
                 extract(epoch from least(b.ends_at, ((g.dd::date + 1)::timestamp at time zone 'Asia/Bangkok'))
                                  - greatest(b.starts_at, (g.dd::date::timestamp at time zone 'Asia/Bangkok'))) / 3600 as hrs
            from public.svc_bookings b
            left join public.svc_rooms rm on rm.id = b.room_id
            cross join lateral generate_series(greatest((b.starts_at at time zone 'Asia/Bangkok')::date, p_from)::timestamp,
                                               least((b.ends_at at time zone 'Asia/Bangkok')::date, p_to)::timestamp, interval '1 day') g(dd)
           where b.status <> 'draft' and b.starts_at is not null and (p_scope = 'all' or b.status in ('approved', 'in_preparation', 'ready', 'done'))
             and b.starts_at < v_z and b.ends_at >= v_a) y
    where y.hrs > 0;
  end if;
end $f$;
revoke all on function private.tk_fact(text, date, date, text) from public, anon, authenticated;

-- shared argument check (access, kind, scope, range)
create or replace function private.tk_rep_args(p_t text, p_from date, p_to date, p_scope text)
 returns void language plpgsql stable security definer set search_path to ''
as $f$ begin
  if not private.tk_report_ok() then raise exception 'เฉพาะผู้ดูแลระบบ / รองผู้อำนวยการ' using errcode = '42501'; end if;
  if p_t is null or p_t not in ('repair', 'veh', 'svc') then raise exception 'ประเภทรายงานไม่ถูกต้อง'; end if;
  if p_scope is null or p_scope not in ('all', 'proc', 'used') then raise exception 'ขอบเขตไม่ถูกต้อง'; end if;
  perform private.tk_report_range(p_from, p_to);
end $f$;
revoke all on function private.tk_rep_args(text, date, date, text) from public, anon, authenticated;

-- 1) cards + small side tables
create or replace function public.tk_report_sum(p_t text, p_from date, p_to date, p_scope text)
 returns jsonb language plpgsql stable security definer set search_path to ''
as $f$
declare
  v_a timestamptz := p_from::timestamp at time zone 'Asia/Bangkok';
  v_z timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Bangkok';
  v_out jsonb;
begin
  perform private.tk_rep_args(p_t, p_from, p_to, p_scope);
  if p_t = 'repair' then
    select jsonb_build_object('all', count(*), 'proc', count(*) filter (where x.f ->> 'proc' = '1'),
             'proc_closed', count(*) filter (where x.f ->> 'proc' = '1' and x.f ->> 'close' <> '—'),
             'proc_cost', coalesce(sum((x.f ->> 'cost')::numeric) filter (where x.f ->> 'proc' = '1'), 0),
             'mat', coalesce(sum((x.f ->> 'mat')::numeric), 0))
      into v_out from private.tk_fact('repair', p_from, p_to, 'all') x(f);
  elsif p_t = 'veh' then
    with d as materialized (select x.f from private.tk_fact('veh', p_from, p_to, p_scope) x(f))
    select jsonb_build_object(
      'trips', (select count(*) from public.veh_requests q where q.status <> 'draft' and (p_scope = 'all' or q.status in ('approved', 'returned', 'done'))
                  and q.starts_at < v_z and q.ends_at >= v_a),
      'fuel', (select coalesce(sum(q.fuel_baht), 0) from public.veh_requests q where q.status <> 'draft' and (p_scope = 'all' or q.status in ('approved', 'returned', 'done'))
                  and q.starts_at < v_z and q.ends_at >= v_a),
      'days', (select count(*) from d),
      'off', (select count(*) from d where d.f ->> 'type' <> 'work'),
      'drivers', coalesce((select jsonb_agg(jsonb_build_object('drv', s.drv, 'we', s.we, 'ho', s.ho, 'dates', s.dates) order by s.we + s.ho desc, s.drv)
                  from (select d.f ->> 'drv' as drv, count(*) filter (where d.f ->> 'type' = 'we') as we, count(*) filter (where d.f ->> 'type' = 'hol') as ho,
                               to_jsonb(array_agg(distinct d.f ->> 'date' order by d.f ->> 'date')) as dates
                          from d where d.f ->> 'type' <> 'work' group by 1) s), '[]'),
      'holidays', coalesce((select jsonb_agg(jsonb_build_object('day', h.day, 'name', h.name) order by h.day) from private.tk_holidays h), '[]'))
      into v_out;
  else
    with d as materialized (select x.f from private.tk_fact('svc', p_from, p_to, p_scope) x(f))
    select jsonb_build_object(
      'bookings', (select count(*) from public.svc_bookings b where b.status <> 'draft' and b.starts_at is not null
                     and (p_scope = 'all' or b.status in ('approved', 'in_preparation', 'ready', 'done')) and b.starts_at < v_z and b.ends_at >= v_a),
      'hours', (select coalesce(sum((d.f ->> 'hours')::numeric), 0) from d),
      'workdays', (select count(*) from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g(dd) where extract(dow from g.dd) between 1 and 5),
      'rooms', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name,
                  'hours', (select coalesce(sum((d.f ->> 'hours')::numeric), 0) from d where d.f ->> 'room_id' = r.id::text),
                  'used', coalesce((select to_jsonb(array_agg(distinct d.f ->> 'date')) from d where d.f ->> 'room_id' = r.id::text), '[]'))
                  order by r.sort) from public.svc_rooms r where r.active), '[]'))
      into v_out;
  end if;
  return v_out;
end $f$;

-- 2) pivot cells: [{r, c, v}] grouped in the database; keys come from a fixed list per report
create or replace function public.tk_report_pivot(p_t text, p_from date, p_to date, p_scope text, p_r text, p_c text, p_v text)
 returns jsonb language plpgsql stable security definer set search_path to ''
as $f$
declare
  v_dims text[]; v_sums text[]; v_c text := nullif(p_c, '');
begin
  perform private.tk_rep_args(p_t, p_from, p_to, p_scope);
  v_dims := case p_t when 'repair' then array['cat', 'pkind', 'building', 'dept', 'month', 'status', 'close', 'head', 'tech', 'urg', 'proc']
                     when 'veh' then array['drv', 'type', 'car', 'month', 'req', 'dept', 'prov', 'wday', 'st']
                     else array['room', 'month', 'wday', 'unit'] end;
  v_sums := case p_t when 'repair' then array['cost', 'mat'] when 'svc' then array['hours', 'ppl'] else array[]::text[] end;
  if p_r is null or not (p_r = any (v_dims)) or (v_c is not null and not (v_c = any (v_dims)))
     or p_v is null or not (p_v = 'count' or p_v = any (v_sums)) then
    raise exception 'ตัวเลือกตารางสรุปไม่ถูกต้อง';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('r', s.r, 'c', s.c, 'v', s.v))
    from (select coalesce(nullif(x.f ->> p_r, ''), '—') as r,
                 case when v_c is null then '' else coalesce(nullif(x.f ->> v_c, ''), '—') end as c,
                 sum(case when p_v = 'count' then 1 else coalesce((x.f ->> p_v)::numeric, 0) end) as v
            from private.tk_fact(p_t, p_from, p_to, p_scope) x(f) group by 1, 2) s), '[]');
end $f$;

-- 3) data table: one page, newest first, search over every value of the row (plain text match, not a pattern)
create or replace function public.tk_report_list(p_t text, p_from date, p_to date, p_scope text, p_q text, p_limit int, p_offset int)
 returns jsonb language plpgsql stable security definer set search_path to ''
as $f$
declare
  v_q text := lower(nullif(btrim(coalesce(p_q, '')), ''));
begin
  perform private.tk_rep_args(p_t, p_from, p_to, p_scope);
  if p_limit is null or p_limit < 1 or p_limit > 5000 or p_offset is null or p_offset < 0 or char_length(coalesce(p_q, '')) > 100 then
    raise exception 'ค่าหน้ารายการไม่ถูกต้อง';
  end if;
  return (with f as materialized (
      select x.f from private.tk_fact(p_t, p_from, p_to, p_scope) x(f)
       where v_q is null or strpos(lower((select string_agg(e.value, ' ') from jsonb_each_text(x.f) e)), v_q) > 0)
    select jsonb_build_object('total', (select count(*) from f),
      'rows', coalesce((select jsonb_agg(s.f order by s.f ->> 'date' desc, s.f ->> 'doc' desc)
                          from (select f.f from f order by f.f ->> 'date' desc, f.f ->> 'doc' desc limit p_limit offset p_offset) s), '[]')));
end $f$;

revoke all on function public.tk_report_sum(text, date, date, text), public.tk_report_pivot(text, date, date, text, text, text, text),
  public.tk_report_list(text, date, date, text, text, int, int) from public, anon;
grant execute on function public.tk_report_sum(text, date, date, text), public.tk_report_pivot(text, date, date, text, text, text, text),
  public.tk_report_list(text, date, date, text, text, int, int) to authenticated;
