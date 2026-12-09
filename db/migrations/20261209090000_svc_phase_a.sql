-- APPLIED on 9 Dec 2026 in three parts (svc_phase_a_1_tables, svc_phase_a_2_helpers_checks, svc_phase_a_3_rpcs). DO NOT run this file again: the tables already exist.
-- บริการกิจกรรม (event / service booking), phase A — owner approved the design on 8 Dec 2026 ("เริ่มระยะ A ได้เลย").
-- Design: docs/specs/2026-12-08-tk-one-service-booking-design.html. Owner's rules: 5 bookable places, book 7–30 days ahead, teachers / staff only,
-- the store (คลังพัสดุ) is NOT linked to this module. Phase A = rooms, equipment, roles, settings, request form, resource checks, unit reviews,
-- pre-approval gate, decisions (approve / reject / revise / ask info / change conditions / override), calendar, notifications, audit.
-- Every write goes through SECURITY DEFINER functions with search_path ''; the page can only read (RLS) and call them.

create extension if not exists btree_gist with schema extensions;

-- ---------- tables ----------
create table public.svc_settings (key text primary key, value jsonb not null, by_name text, updated_at timestamptz not null default now());
insert into public.svc_settings (key, value) values
 ('rules', '{"min_days_ahead":7,"max_days_ahead":30,"small_max_people":40,"max_attendees":5000}'),
 ('units', '{"room":"งานห้องประชุม","facility":"งานอาคารสถานที่","av":"งานโสตทัศนศึกษา","media":"งานถ่ายภาพ/วิดีโอ","reception":"งานรับรอง","catering":"งานอาหารและเครื่องดื่ม"}'),
 ('kinds', '{"sound":{"label":"เครื่องเสียง","unit":"av","cat":"sound"},"screen":{"label":"จอภาพ","unit":"av","cat":"screen"},"projector":{"label":"โปรเจกเตอร์","unit":"av","cat":"projector"},"mic":{"label":"ไมโครโฟน","unit":"av","cat":"mic"},"camera":{"label":"ถ่ายภาพ","unit":"media"},"video":{"label":"บันทึกวิดีโอ","unit":"media"},"tables":{"label":"จัดโต๊ะและเก้าอี้","unit":"facility"},"stage":{"label":"จัดเวที","unit":"facility"},"cleaning":{"label":"ทำความสะอาด","unit":"facility"},"reception":{"label":"รับรองแขก / วิทยากร","unit":"reception"},"catering":{"label":"อาหารและเครื่องดื่ม","unit":"catering"}}');

create table public.svc_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9_-]{2,20}$'),
  name text not null check (char_length(name) between 2 and 100),
  building text check (char_length(building) <= 100),
  capacity int check (capacity between 1 and 20000),
  setup_min int not null default 60 check (setup_min between 0 and 600),
  teardown_min int not null default 30 check (teardown_min between 0 and 600),
  open_from time not null default '07:00', open_to time not null default '20:00',
  tt_place text check (char_length(tt_place) <= 40),
  note text check (char_length(note) <= 500),
  active boolean not null default true, sort int not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (open_to > open_from));
insert into public.svc_rooms (code, name, sort) values
 ('HALL', 'หอประชุมอินทนิลฮอล', 1), ('PLOY', 'ห้องประชุมพลอยอินทนิล', 2), ('PETCH', 'ห้องประชุมเพชรอินทนิล', 3),
 ('KAEW', 'ห้องประชุมแก้วอินทนิล', 4), ('DOME', 'TK Dome', 5);

create table public.svc_equipment_cats (
  id text primary key check (id ~ '^[a-z0-9_]{2,30}$'),
  name text not null check (char_length(name) between 2 and 100),
  unit text not null default 'ชิ้น' check (char_length(unit) between 1 and 20),
  substitute text references public.svc_equipment_cats (id),
  sort int not null default 0);
insert into public.svc_equipment_cats (id, name, unit, sort) values ('mic_wired', 'ไมโครโฟนสาย', 'ตัว', 5);
insert into public.svc_equipment_cats (id, name, unit, substitute, sort) values
 ('sound', 'เครื่องเสียง', 'ชุด', null, 1), ('screen', 'จอภาพ', 'จอ', null, 2), ('projector', 'โปรเจกเตอร์', 'เครื่อง', null, 3), ('mic', 'ไมโครโฟนไร้สาย', 'ตัว', 'mic_wired', 4);

create table public.svc_equipment (
  id uuid primary key default gen_random_uuid(),
  cat_id text not null references public.svc_equipment_cats (id),
  name text not null check (char_length(name) between 2 and 100),
  total_qty int not null check (total_qty between 0 and 1000),
  out_qty int not null default 0,
  note text check (char_length(note) <= 500),
  active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (out_qty between 0 and total_qty));
create index svc_equipment_cat on public.svc_equipment (cat_id);

create table public.svc_roles (
  user_id uuid not null references public.profiles (id) on delete cascade,
  unit text not null check (unit ~ '^([a-z_]{2,30}|\*)$'),
  role text not null check (role in ('staff', 'lead', 'approver', 'override')),
  by_name text, at timestamptz not null default now(),
  primary key (user_id, unit, role),
  check ((role in ('approver', 'override')) = (unit = '*')));

create table public.svc_bookings (
  id uuid primary key,
  doc_no text unique, year_be int,
  requester_id uuid not null references public.profiles (id),
  requester_name text, unit_name text check (char_length(unit_name) <= 100),
  phone text check (phone ~ '^0[0-9]{9}$'),
  title text not null check (char_length(title) between 3 and 200),
  detail text check (char_length(detail) <= 2000), note text check (char_length(note) <= 1000),
  room_id uuid references public.svc_rooms (id), place_text text check (char_length(place_text) <= 200),
  starts_at timestamptz, ends_at timestamptz,
  setup_min int not null default 0 check (setup_min between 0 and 600),
  teardown_min int not null default 0 check (teardown_min between 0 and 600),
  attendees int check (attendees between 1 and 20000),
  est_budget numeric(12,2) check (est_budget between 0 and 10000000),
  status text not null default 'draft' check (status in ('draft', 'pending_review', 'needs_revision', 'info_requested', 'ready_for_approval',
    'approved', 'in_preparation', 'ready', 'done', 'rejected', 'cancelled')),
  check_version int not null default 0,
  submitted_at timestamptz, message text check (char_length(message) <= 1000),
  decided_by uuid, decided_name text, decided_at timestamptz, decision_note text check (char_length(decision_note) <= 1000), override boolean not null default false,
  cancel_note text check (char_length(cancel_note) <= 1000),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (ends_at > starts_at), check (ends_at - starts_at <= interval '24 hours'));
create index svc_bookings_requester on public.svc_bookings (requester_id);
create index svc_bookings_status on public.svc_bookings (status);
create index svc_bookings_starts on public.svc_bookings (starts_at);
create index svc_bookings_room on public.svc_bookings (room_id);

create table public.svc_booking_services (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.svc_bookings (id) on delete cascade,
  kind text not null check (kind ~ '^[a-z_]{2,30}$'),
  qty int not null default 1 check (qty between 1 and 1000),
  detail text check (char_length(detail) <= 500),
  est_cost numeric(12,2) check (est_cost between 0 and 10000000),
  unique (booking_id, kind));

create table public.svc_holds (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.svc_bookings (id) on delete cascade,
  room_id uuid references public.svc_rooms (id), cat_id text references public.svc_equipment_cats (id),
  qty int not null default 1 check (qty between 1 and 1000),
  span tstzrange not null,
  state text not null default 'tentative' check (state in ('tentative', 'confirmed', 'released')),
  check (num_nonnulls(room_id, cat_id) = 1),
  -- one room can never be confirmed twice for overlapping times, even when two approvals run at the same moment
  constraint svc_holds_no_double_room exclude using gist (room_id extensions.gist_uuid_ops with =, span with &&) where (state = 'confirmed' and room_id is not null));
create index svc_holds_booking on public.svc_holds (booking_id);
create index svc_holds_span on public.svc_holds using gist (span);
create index svc_holds_cat on public.svc_holds (cat_id);

create table public.svc_checks (
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.svc_bookings (id) on delete cascade,
  check_version int not null, resource text not null, label text not null,
  result text not null check (result in ('AVAILABLE', 'CONFLICT', 'INSUFFICIENT', 'PENDING_CHECK', 'ALTERNATIVE_AVAILABLE', 'UNAVAILABLE')),
  blocking boolean not null default false, detail text, alternatives jsonb, at timestamptz not null default now());
create index svc_checks_booking on public.svc_checks (booking_id);

create table public.svc_reviews (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.svc_bookings (id) on delete cascade,
  unit text not null, check_version int not null,
  readiness text not null check (readiness in ('ready', 'ready_if', 'not_ready')),
  staff_needed int not null default 0 check (staff_needed between 0 and 100),
  prep_min int check (prep_min between 0 and 600),
  answers jsonb not null default '{}', note text check (char_length(note) <= 1000),
  by_user uuid, by_name text, at timestamptz not null default now(),
  unique (booking_id, unit, check_version));

create table public.svc_audit (
  id bigint generated always as identity primary key,
  booking_id uuid references public.svc_bookings (id) on delete cascade,
  action text not null, from_status text, to_status text, reason text, override boolean not null default false,
  actor_id uuid, actor_name text, at timestamptz not null default now(), payload jsonb);
create index svc_audit_booking on public.svc_audit (booking_id);

create table private.svc_counters (year_be int primary key, n int not null default 0);

-- ---------- rights: read only; writes only through the functions below ----------
do $g$ declare t text; begin
  foreach t in array array['svc_settings','svc_rooms','svc_equipment_cats','svc_equipment','svc_roles','svc_bookings','svc_booking_services','svc_holds','svc_checks','svc_reviews','svc_audit'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create trigger zz_readonly_guard before insert or update or delete on public.%I for each statement execute function private.readonly_guard()', t);
  end loop;
end $g$;
revoke all on private.svc_counters from public, anon, authenticated;

-- ---------- helpers (the ones policies call are executable by authenticated: they only tell the caller about themself) ----------
create or replace function private.svc_admin() returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce(private.repair_has('admin'), false) $$;
create or replace function private.svc_has(p_role text, p_unit text default null) returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce(private.is_staff() and exists (select 1 from public.svc_roles r where r.user_id = auth.uid() and r.role = p_role and (p_unit is null or r.unit = p_unit)), false) $$;
create or replace function private.svc_approver() returns boolean language sql stable security definer set search_path to '' as $$
  select private.svc_admin() or private.svc_has('approver') $$;
create or replace function private.svc_reads_all() returns boolean language sql stable security definer set search_path to '' as $$
  select private.svc_approver() or private.svc_has('override') or coalesce(private.my_role() = 'executive', false) $$;
-- bookings that need a unit the caller works in (staff / lead): rooms → 'room', services → their unit from the settings
create or replace function private.svc_unit_bookings() returns setof uuid language sql stable security definer set search_path to '' as $$
  with k as (select e.key as kind, e.value ->> 'unit' as unit from public.svc_settings st, jsonb_each(st.value) e where st.key = 'kinds')
  select b.id from public.svc_bookings b where b.status <> 'draft' and exists (
    select 1 from public.svc_roles r where r.user_id = auth.uid() and r.role in ('staff', 'lead')
      and ((r.unit = 'room' and b.room_id is not null)
        or exists (select 1 from public.svc_booking_services s join k on k.kind = s.kind where s.booking_id = b.id and k.unit = r.unit))) $$;
revoke all on function private.svc_admin(), private.svc_has(text, text), private.svc_approver(), private.svc_reads_all(), private.svc_unit_bookings() from public, anon;
grant execute on function private.svc_admin(), private.svc_has(text, text), private.svc_approver(), private.svc_reads_all(), private.svc_unit_bookings() to authenticated;

create policy "staff read svc settings" on public.svc_settings for select to authenticated using ((select private.is_staff()));
create policy "staff read svc rooms" on public.svc_rooms for select to authenticated using ((select private.is_staff()));
create policy "staff read svc equipment cats" on public.svc_equipment_cats for select to authenticated using ((select private.is_staff()));
create policy "staff read svc equipment" on public.svc_equipment for select to authenticated using ((select private.is_staff()));
create policy "own or admin read svc roles" on public.svc_roles for select to authenticated using (user_id = (select auth.uid()) or (select private.svc_admin()));
create policy "requester, units or approvers read svc bookings" on public.svc_bookings for select to authenticated using (
  (select private.is_staff()) and (requester_id = (select auth.uid()) or (select private.svc_reads_all()) or id in (select private.svc_unit_bookings())));
-- child rows: whoever may read the booking (the subquery runs under the bookings policy above)
create policy "readers of the booking" on public.svc_booking_services for select to authenticated using (booking_id in (select b.id from public.svc_bookings b));
create policy "readers of the booking" on public.svc_holds for select to authenticated using (booking_id in (select b.id from public.svc_bookings b));
create policy "readers of the booking" on public.svc_checks for select to authenticated using (booking_id in (select b.id from public.svc_bookings b));
create policy "readers of the booking" on public.svc_reviews for select to authenticated using (booking_id in (select b.id from public.svc_bookings b));
create policy "readers of the booking or admin" on public.svc_audit for select to authenticated using (booking_id in (select b.id from public.svc_bookings b) or (booking_id is null and (select private.svc_admin())));

create or replace function private.svc_actor() returns text language sql stable security definer set search_path to '' as $$
  select coalesce(nullif(p.name, ''), p.email) from public.profiles p where p.id = auth.uid() $$;
create or replace function private.svc_log(p_id uuid, p_action text, p_from text, p_to text, p_reason text, p_override boolean default false, p_payload jsonb default null)
returns void language sql security definer set search_path to '' as $$
  insert into public.svc_audit (booking_id, action, from_status, to_status, reason, override, actor_id, actor_name, payload)
  values (p_id, p_action, p_from, p_to, left(p_reason, 1000), coalesce(p_override, false), auth.uid(), private.svc_actor(), p_payload) $$;
create or replace function private.svc_units() returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce((select value from public.svc_settings where key = 'units'), '{}') $$;
create or replace function private.svc_kinds() returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce((select value from public.svc_settings where key = 'kinds'), '{}') $$;
create or replace function private.svc_rules() returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce((select value from public.svc_settings where key = 'rules'), '{}') $$;
create or replace function private.svc_booking_units(p_id uuid) returns text[] language sql stable security definer set search_path to '' as $$
  select coalesce(array(select distinct u from (
    select 'room'::text u from public.svc_bookings b where b.id = p_id and b.room_id is not null
    union select private.svc_kinds() -> s.kind ->> 'unit' from public.svc_booking_services s where s.booking_id = p_id) t where u is not null order by 1), '{}') $$;
create or replace function private.svc_unit_people(p_units text[]) returns uuid[] language sql stable security definer set search_path to '' as $$
  select coalesce(array(select distinct r.user_id from public.svc_roles r join public.profiles p on p.id = r.user_id
    where r.role in ('staff', 'lead') and r.unit = any (p_units) and p.role not in ('pending', 'parent', 'security')), '{}') $$;
-- approvers; when nobody has the role yet, the TK-ONE admins
create or replace function private.svc_approvers() returns uuid[] language sql stable security definer set search_path to '' as $$
  select case when cardinality(a) > 0 then a else private.repair_staff('admin') end from (select array(select distinct r.user_id from public.svc_roles r
    join public.profiles p on p.id = r.user_id where r.role = 'approver' and p.role not in ('pending', 'parent', 'security')) a) t $$;
create or replace function private.svc_span(b public.svc_bookings) returns tstzrange language sql immutable set search_path to '' as $$
  select case when b.starts_at is null or b.ends_at is null then null
    else tstzrange(b.starts_at - make_interval(mins => b.setup_min), b.ends_at + make_interval(mins => b.teardown_min), '[)') end $$;
create or replace function private.svc_bkk(t timestamptz) returns text language sql immutable set search_path to '' as $$
  select to_char(t at time zone 'Asia/Bangkok', 'HH24:MI') $$;

-- holds = what the request asks for (room + equipment by category), tentative until approved
create or replace function private.svc_build_holds(p_id uuid) returns void language plpgsql security definer set search_path to '' as $$
declare b public.svc_bookings; v_span tstzrange;
begin
  select * into b from public.svc_bookings where id = p_id;
  delete from public.svc_holds where booking_id = p_id;
  v_span := private.svc_span(b);
  if v_span is null then return; end if;
  if b.room_id is not null then insert into public.svc_holds (booking_id, room_id, span) values (p_id, b.room_id, v_span); end if;
  insert into public.svc_holds (booking_id, cat_id, qty, span)
    select p_id, private.svc_kinds() -> s.kind ->> 'cat', s.qty, v_span from public.svc_booking_services s
    where s.booking_id = p_id and private.svc_kinds() -> s.kind ->> 'cat' is not null
      and exists (select 1 from public.svc_equipment_cats c where c.id = private.svc_kinds() -> s.kind ->> 'cat');
end $$;

-- free units of an equipment category during a span (active items minus out of service minus confirmed holds of other bookings)
create or replace function private.svc_cat_free(p_cat text, p_span tstzrange, p_not uuid) returns int language sql stable security definer set search_path to '' as $$
  select (coalesce((select sum(e.total_qty - e.out_qty) from public.svc_equipment e where e.cat_id = p_cat and e.active), 0)
        - coalesce((select sum(h.qty) from public.svc_holds h where h.cat_id = p_cat and h.state = 'confirmed' and h.booking_id <> p_not and h.span && p_span), 0))::int $$;

-- every check, recomputed in the database (nothing the page sends is trusted); returns the number of blocking problems
create or replace function private.svc_run_checks(p_id uuid) returns int language plpgsql security definer set search_path to '' as $$
declare b public.svc_bookings; rm public.svc_rooms; v_span tstzrange; v_rules jsonb := private.svc_rules(); v_kinds jsonb := private.svc_kinds(); v_units jsonb := private.svc_units();
  v_days int; v_txt text; v_n int; v_alt jsonb; s record; u text; v_cat text; v_need int; v_free int; v_sub text; v_subfree int; v_items int;
  rv public.svc_reviews; v_members int; v_busy int; v_day date; v_dow int; v_y int; v_t int;
begin
  select * into b from public.svc_bookings where id = p_id;
  delete from public.svc_checks where booking_id = p_id;
  -- 1 information
  if b.starts_at is null or b.ends_at is null or b.attendees is null or (b.room_id is null and nullif(trim(b.place_text), '') is null) then
    insert into public.svc_checks (booking_id, check_version, resource, label, result, blocking, detail) values (p_id, b.check_version, 'info', 'ข้อมูลกิจกรรม', 'UNAVAILABLE', true, 'ยังไม่ครบ: วันเวลา สถานที่ หรือจำนวนผู้เข้าร่วม');
    return (select count(*) from public.svc_checks where booking_id = p_id and blocking);
  end if;
  insert into public.svc_checks (booking_id, check_version, resource, label, result) values (p_id, b.check_version, 'info', 'ข้อมูลกิจกรรม', 'AVAILABLE');
  v_span := private.svc_span(b);
  v_day := (b.starts_at at time zone 'Asia/Bangkok')::date;
  -- 2 lead time, counted from the day the request was sent
  v_days := v_day - (coalesce(b.submitted_at, now()) at time zone 'Asia/Bangkok')::date;
  if b.ends_at < now() then
    insert into public.svc_checks (booking_id, check_version, resource, label, result, blocking, detail) values (p_id, b.check_version, 'lead', 'ระยะเวลาจองล่วงหน้า', 'UNAVAILABLE', true, 'วันเวลาผ่านไปแล้ว');
  elsif v_days < coalesce((v_rules ->> 'min_days_ahead')::int, 7) or v_days > coalesce((v_rules ->> 'max_days_ahead')::int, 30) then
    insert into public.svc_checks (booking_id, check_version, resource, label, result, blocking, detail) values (p_id, b.check_version, 'lead', 'ระยะเวลาจองล่วงหน้า', 'UNAVAILABLE', true,
      format('ต้องส่งล่วงหน้า %s–%s วัน (ส่งก่อนวันกิจกรรม %s วัน)', coalesce(v_rules ->> 'min_days_ahead', '7'), coalesce(v_rules ->> 'max_days_ahead', '30'), v_days));
  else
    insert into public.svc_checks (booking_id, check_version, resource, label, result, detail) values (p_id, b.check_version, 'lead', 'ระยะเวลาจองล่วงหน้า', 'AVAILABLE', format('ส่งล่วงหน้า %s วัน', v_days));
  end if;
  -- 3 room
  if b.room_id is not null then
    select * into rm from public.svc_rooms where id = b.room_id;
    select coalesce(jsonb_agg(jsonb_build_object('room_id', r.id, 'name', r.name, 'capacity', r.capacity) order by r.sort), '[]') into v_alt
      from public.svc_rooms r where r.active and r.id <> b.room_id and (r.capacity is null or r.capacity >= b.attendees)
        and not exists (select 1 from public.svc_holds h where h.room_id = r.id and h.state = 'confirmed' and h.span && v_span);
    if not rm.active then
      insert into public.svc_checks (booking_id, check_version, resource, label, result, blocking, detail, alternatives) values (p_id, b.check_version, 'room', rm.name, 'UNAVAILABLE', true, 'ห้องงดให้บริการ', v_alt);
    else
      select string_agg(o.title || ' ' || private.svc_bkk(lower(h.span)) || '–' || private.svc_bkk(upper(h.span)), ' · '), count(*) into v_txt, v_n
        from public.svc_holds h join public.svc_bookings o on o.id = h.booking_id
        where h.room_id = b.room_id and h.state = 'confirmed' and h.booking_id <> p_id and h.span && v_span;
      if v_n > 0 then
        insert into public.svc_checks (booking_id, check_version, resource, label, result, blocking, detail, alternatives)
          values (p_id, b.check_version, 'room', rm.name, case when jsonb_array_length(v_alt) > 0 then 'ALTERNATIVE_AVAILABLE' else 'CONFLICT' end, true,
            'ทับกิจกรรมที่อนุมัติแล้ว (รวมเวลาจัด/เก็บ ' || private.svc_bkk(lower(v_span)) || '–' || private.svc_bkk(upper(v_span)) || '): ' || v_txt, v_alt);
      else
        select count(*) into v_n from public.svc_holds h join public.svc_bookings o on o.id = h.booking_id
          where h.room_id = b.room_id and h.state = 'tentative' and h.booking_id <> p_id and h.span && v_span and o.status in ('pending_review', 'ready_for_approval');
        if v_n > 0 then
          insert into public.svc_checks (booking_id, check_version, resource, label, result, detail) values (p_id, b.check_version, 'room', rm.name, 'PENDING_CHECK',
            format('ห้องว่าง แต่มีคำขออื่นรออนุมัติช่วงเดียวกัน %s รายการ (ผู้อนุมัติก่อนได้ห้อง)', v_n));
        else
          insert into public.svc_checks (booking_id, check_version, resource, label, result, detail) values (p_id, b.check_version, 'room', rm.name, 'AVAILABLE',
            'ว่าง ' || private.svc_bkk(lower(v_span)) || '–' || private.svc_bkk(upper(v_span)) || ' (รวมจัด ' || b.setup_min || ' นาที · เก็บ ' || b.teardown_min || ' นาที)');
        end if;
      end if;
      if rm.capacity is null then
        insert into public.svc_checks (booking_id, check_version, resource, label, result, detail) values (p_id, b.check_version, 'capacity', 'ความจุห้อง', 'PENDING_CHECK', 'ยังไม่ได้กำหนดความจุของห้องนี้ ให้งานห้องประชุมยืนยัน');
      elsif b.attendees > rm.capacity then
        insert into public.svc_checks (booking_id, check_version, resource, label, result, blocking, detail, alternatives) values (p_id, b.check_version, 'capacity', 'ความจุห้อง', 'INSUFFICIENT', true,
          format('ผู้เข้าร่วม %s คน เกินความจุ %s คน', b.attendees, rm.capacity), v_alt);
      else
        insert into public.svc_checks (booking_id, check_version, resource, label, result, detail) values (p_id, b.check_version, 'capacity', 'ความจุห้อง', 'AVAILABLE', format('%s ≥ %s คน', rm.capacity, b.attendees));
      end if;
      if (lower(v_span) at time zone 'Asia/Bangkok')::date <> ((upper(v_span) - interval '1 second') at time zone 'Asia/Bangkok')::date
         or (lower(v_span) at time zone 'Asia/Bangkok')::time < rm.open_from or (upper(v_span) at time zone 'Asia/Bangkok')::time > rm.open_to then
        insert into public.svc_checks (booking_id, check_version, resource, label, result, detail) values (p_id, b.check_version, 'hours', 'เวลาเปิดห้อง', 'PENDING_CHECK',
          format('ช่วงจัด–เก็บอยู่นอกเวลาเปิด %s–%s ให้งานห้องประชุมยืนยัน', to_char(rm.open_from, 'HH24:MI'), to_char(rm.open_to, 'HH24:MI')));
      end if;
      -- class periods in the timetable when the room is also used for teaching
      if rm.tt_place is not null then
        v_dow := extract(isodow from v_day)::int;
        select s.year, s.term into v_y, v_t from public.tt_slots s order by s.year desc, s.term desc limit 1;
        select count(*), string_agg(distinct 'คาบ ' || s.period || ' (' || to_char(p.starts, 'HH24:MI') || '–' || to_char(p.ends, 'HH24:MI') || ')', ', ') into v_n, v_txt
          from public.tt_slots s join public.tt_periods p on p.year = s.year and p.term = s.term and p.period = s.period
          where s.year = v_y and s.term = v_t and s.place = rm.tt_place and s.day = v_dow
            and tstzrange((v_day + p.starts) at time zone 'Asia/Bangkok', (v_day + p.ends) at time zone 'Asia/Bangkok', '[)') && v_span;
        if v_n > 0 then
          insert into public.svc_checks (booking_id, check_version, resource, label, result, blocking, detail) values (p_id, b.check_version, 'timetable', 'ตารางสอน', 'CONFLICT', true, 'มีคาบเรียนในห้องนี้: ' || v_txt);
        else
          insert into public.svc_checks (booking_id, check_version, resource, label, result, detail) values (p_id, b.check_version, 'timetable', 'ตารางสอน', 'AVAILABLE', 'ไม่มีคาบเรียนชน');
        end if;
      end if;
    end if;
  end if;
  -- 4 equipment, by category, counted over the whole setup–teardown span
  for s in select bs.kind, bs.qty from public.svc_booking_services bs where bs.booking_id = p_id order by bs.kind loop
    v_cat := v_kinds -> s.kind ->> 'cat';
    continue when v_cat is null or not exists (select 1 from public.svc_equipment_cats c where c.id = v_cat);
    select count(*) into v_items from public.svc_equipment e where e.cat_id = v_cat and e.active;
    v_free := private.svc_cat_free(v_cat, v_span, p_id);
    if v_items = 0 then
      insert into public.svc_checks (booking_id, check_version, resource, label, result, detail) values (p_id, b.check_version, 'equipment', coalesce(v_kinds -> s.kind ->> 'label', s.kind), 'PENDING_CHECK',
        'ยังไม่มีทะเบียนอุปกรณ์หมวดนี้ ให้งานโสตฯ ยืนยัน');
    elsif v_free >= s.qty then
      insert into public.svc_checks (booking_id, check_version, resource, label, result, detail) values (p_id, b.check_version, 'equipment', coalesce(v_kinds -> s.kind ->> 'label', s.kind), 'AVAILABLE',
        format('ขอ %s · ว่าง %s', s.qty, v_free));
    else
      select c.substitute into v_sub from public.svc_equipment_cats c where c.id = v_cat;
      v_subfree := case when v_sub is null then 0 else private.svc_cat_free(v_sub, v_span, p_id) end;
      if v_sub is not null and v_subfree >= s.qty - greatest(v_free, 0) then
        insert into public.svc_checks (booking_id, check_version, resource, label, result, detail, alternatives) values (p_id, b.check_version, 'equipment', coalesce(v_kinds -> s.kind ->> 'label', s.kind), 'ALTERNATIVE_AVAILABLE',
          format('ขอ %s · ว่าง %s · ใช้ %s แทน %s', s.qty, greatest(v_free, 0), (select name from public.svc_equipment_cats where id = v_sub), s.qty - greatest(v_free, 0)),
          jsonb_build_array(jsonb_build_object('cat', v_sub, 'qty', s.qty - greatest(v_free, 0))));
      else
        insert into public.svc_checks (booking_id, check_version, resource, label, result, blocking, detail) values (p_id, b.check_version, 'equipment', coalesce(v_kinds -> s.kind ->> 'label', s.kind), 'INSUFFICIENT', true,
          format('ขอ %s · ว่าง %s ในช่วงเวลานี้', s.qty, greatest(v_free, 0)));
      end if;
    end if;
  end loop;
  -- 5 people and 6 unit opinions, per unit the request needs
  foreach u in array private.svc_booking_units(p_id) loop
    select * into rv from public.svc_reviews r where r.booking_id = p_id and r.unit = u and r.check_version = b.check_version;
    if rv.id is null then
      insert into public.svc_checks (booking_id, check_version, resource, label, result, blocking, detail) values (p_id, b.check_version, 'review', coalesce(v_units ->> u, u), 'PENDING_CHECK', true, 'รอความเห็นก่อนอนุมัติ');
      continue;
    elsif rv.readiness = 'not_ready' then
      insert into public.svc_checks (booking_id, check_version, resource, label, result, blocking, detail) values (p_id, b.check_version, 'review', coalesce(v_units ->> u, u), 'UNAVAILABLE', true, 'แจ้งว่าไม่พร้อม: ' || coalesce(rv.note, '-'));
    else
      insert into public.svc_checks (booking_id, check_version, resource, label, result, detail) values (p_id, b.check_version, 'review', coalesce(v_units ->> u, u), 'AVAILABLE',
        case when rv.readiness = 'ready_if' then 'พร้อมแบบมีเงื่อนไข: ' || coalesce(rv.note, '-') else 'พร้อม' || coalesce(' · ' || rv.note, '') end);
    end if;
    select count(distinct r.user_id) into v_members from public.svc_roles r where r.unit = u and r.role in ('staff', 'lead');
    select coalesce(sum(r.staff_needed), 0) into v_busy from public.svc_reviews r join public.svc_bookings o on o.id = r.booking_id
      where r.unit = u and r.check_version = o.check_version and o.id <> p_id and o.status in ('approved', 'in_preparation', 'ready') and private.svc_span(o) && v_span;
    v_need := rv.staff_needed;
    if v_need = 0 then null;
    elsif v_members = 0 then
      insert into public.svc_checks (booking_id, check_version, resource, label, result, detail) values (p_id, b.check_version, 'staff', 'บุคลากร ' || coalesce(v_units ->> u, u), 'PENDING_CHECK', 'ยังไม่ได้ตั้งเจ้าหน้าที่ของฝ่ายนี้ในระบบ');
    elsif v_need <= v_members - v_busy then
      insert into public.svc_checks (booking_id, check_version, resource, label, result, detail) values (p_id, b.check_version, 'staff', 'บุคลากร ' || coalesce(v_units ->> u, u), 'AVAILABLE', format('ต้องการ %s · ว่าง %s', v_need, v_members - v_busy));
    else
      insert into public.svc_checks (booking_id, check_version, resource, label, result, blocking, detail) values (p_id, b.check_version, 'staff', 'บุคลากร ' || coalesce(v_units ->> u, u), 'INSUFFICIENT', true,
        format('ต้องการ %s · ว่าง %s (ติดงานอื่นที่อนุมัติแล้วช่วงเดียวกัน %s)', v_need, greatest(v_members - v_busy, 0), v_busy));
    end if;
  end loop;
  return (select count(*) from public.svc_checks where booking_id = p_id and blocking);
end $$;

-- run the checks and move pending_review ⇄ ready_for_approval (the gate)
create or replace function private.svc_refresh(p_id uuid) returns int language plpgsql security definer set search_path to '' as $$
declare v_n int; b public.svc_bookings;
begin
  v_n := private.svc_run_checks(p_id);
  select * into b from public.svc_bookings where id = p_id;
  if b.status = 'pending_review' and v_n = 0 then
    update public.svc_bookings set status = 'ready_for_approval', updated_at = now() where id = p_id;
    perform private.svc_log(p_id, 'gate_pass', 'pending_review', 'ready_for_approval', null);
    begin perform private.push_notify(private.svc_approvers(), 'บริการกิจกรรม: มีคำขอรออนุมัติ', b.doc_no || ' · ' || left(b.title, 60), '#/repair/svc/r/' || p_id, 'svc-ready'); exception when others then null; end;
  elsif b.status = 'ready_for_approval' and v_n > 0 then
    update public.svc_bookings set status = 'pending_review', updated_at = now() where id = p_id;
    perform private.svc_log(p_id, 'gate_fail', 'ready_for_approval', 'pending_review', 'ผลตรวจเปลี่ยน มีปัญหาที่ต้องแก้');
  end if;
  return v_n;
end $$;

create or replace function private.svc_next_doc() returns text language plpgsql security definer set search_path to '' as $$
declare v_y int := extract(year from now() at time zone 'Asia/Bangkok')::int + 543; v_n int;
begin
  insert into private.svc_counters as c (year_be, n) values (v_y, 1) on conflict (year_be) do update set n = c.n + 1 returning n into v_n;
  return 'EV-' || v_y || '-' || lpad(v_n::text, 4, '0');
end $$;

-- may this person read the booking (same rule as the policy, for definer functions)
create or replace function private.svc_can_read(p_id uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce(private.is_staff() and exists (select 1 from public.svc_bookings b where b.id = p_id and (b.requester_id = auth.uid() or private.svc_reads_all()
    or b.id in (select private.svc_unit_bookings()))), false) $$;

revoke all on function private.svc_actor(), private.svc_log(uuid, text, text, text, text, boolean, jsonb), private.svc_units(), private.svc_kinds(), private.svc_rules(),
  private.svc_booking_units(uuid), private.svc_unit_people(text[]), private.svc_approvers(), private.svc_build_holds(uuid), private.svc_cat_free(text, tstzrange, uuid),
  private.svc_run_checks(uuid), private.svc_refresh(uuid), private.svc_next_doc(), private.svc_can_read(uuid), private.svc_span(public.svc_bookings), private.svc_bkk(timestamptz)
  from public, anon, authenticated;

-- ---------- requester: save / submit / edit ----------
create or replace function public.svc_save(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_id uuid; x public.svc_bookings; v_new boolean; v_submit boolean := coalesce((p ->> 'submit')::boolean, false); v_rules jsonb := private.svc_rules(); v_kinds jsonb := private.svc_kinds();
  v_room uuid; v_start timestamptz; v_end timestamptz; v_att int; v_key boolean := false; v_old_services jsonb; v_new_services jsonb; v_status text; v_from text; s jsonb; v_setup int; v_tear int; v_n int;
begin
  if not coalesce(private.is_staff(), false) then raise exception 'เฉพาะครูและบุคลากร' using errcode = '42501'; end if;
  begin v_id := (p ->> 'id')::uuid; exception when others then raise exception 'รหัสคำขอไม่ถูกต้อง'; end;
  if v_id is null then raise exception 'รหัสคำขอไม่ถูกต้อง'; end if;
  -- validate what the page sent
  if char_length(trim(coalesce(p ->> 'title', ''))) not between 3 and 200 then raise exception 'กรอกชื่อกิจกรรม 3–200 ตัวอักษร'; end if;
  if nullif(p ->> 'phone', '') is not null and (p ->> 'phone') !~ '^0[0-9]{9}$' then raise exception 'เบอร์โทร 10 หลัก ขึ้นต้นด้วย 0'; end if;
  begin v_room := nullif(p ->> 'room_id', '')::uuid; v_start := nullif(p ->> 'starts_at', '')::timestamptz; v_end := nullif(p ->> 'ends_at', '')::timestamptz; v_att := nullif(p ->> 'attendees', '')::int;
  exception when others then raise exception 'วันเวลา ห้อง หรือจำนวนผู้เข้าร่วมไม่ถูกต้อง'; end;
  if v_room is not null and not exists (select 1 from public.svc_rooms r where r.id = v_room and r.active) then raise exception 'ห้องนี้ไม่เปิดให้จอง'; end if;
  if v_start is not null and v_end is not null and (v_end <= v_start or v_end - v_start > interval '24 hours') then raise exception 'เวลาสิ้นสุดต้องหลังเวลาเริ่ม และไม่เกิน 24 ชั่วโมง'; end if;
  if v_att is not null and v_att not between 1 and coalesce((v_rules ->> 'max_attendees')::int, 5000) then raise exception 'จำนวนผู้เข้าร่วมไม่ถูกต้อง'; end if;
  if nullif(p ->> 'est_budget', '') is not null and (p ->> 'est_budget') !~ '^[0-9]{1,8}(\.[0-9]{1,2})?$' then raise exception 'งบประมาณเป็นตัวเลขเท่านั้น'; end if;
  if jsonb_typeof(coalesce(p -> 'services', '[]')) <> 'array' or jsonb_array_length(coalesce(p -> 'services', '[]')) > 20 then raise exception 'รายการบริการไม่ถูกต้อง'; end if;
  for s in select * from jsonb_array_elements(coalesce(p -> 'services', '[]')) loop
    if jsonb_typeof(s) <> 'object' or not (v_kinds ? (s ->> 'kind')) then raise exception 'บริการไม่ถูกต้อง'; end if;
    if coalesce(s ->> 'qty', '1') !~ '^[0-9]{1,4}$' or coalesce(s ->> 'qty', '1')::int not between 1 and 1000 then raise exception 'จำนวนของบริการไม่ถูกต้อง'; end if;
    if char_length(coalesce(s ->> 'detail', '')) > 500 then raise exception 'รายละเอียดบริการยาวเกินไป'; end if;
    if nullif(s ->> 'est_cost', '') is not null and (s ->> 'est_cost') !~ '^[0-9]{1,8}(\.[0-9]{1,2})?$' then raise exception 'ค่าใช้จ่ายเป็นตัวเลขเท่านั้น'; end if;
  end loop;
  select jsonb_agg(jsonb_build_object('kind', e ->> 'kind', 'qty', coalesce(e ->> 'qty', '1')::int) order by e ->> 'kind') into v_new_services
    from jsonb_array_elements(coalesce(p -> 'services', '[]')) e;
  if (select count(distinct e ->> 'kind') from jsonb_array_elements(coalesce(p -> 'services', '[]')) e) <> jsonb_array_length(coalesce(p -> 'services', '[]')) then raise exception 'เลือกบริการซ้ำ'; end if;

  select * into x from public.svc_bookings where id = v_id for update;
  v_new := not found;
  if v_new then
    if (select count(*) from public.svc_bookings where requester_id = auth.uid() and created_at > now() - interval '1 day') >= 20 then raise exception 'สร้างคำขอได้ไม่เกิน 20 รายการต่อวัน'; end if;
    insert into public.svc_bookings (id, requester_id, requester_name, title) values (v_id, auth.uid(), private.svc_actor(), left(trim(p ->> 'title'), 200));
    select * into x from public.svc_bookings where id = v_id;
    perform private.svc_log(v_id, 'create', null, 'draft', null);
  else
    if x.requester_id <> auth.uid() then raise exception 'แก้ไขได้เฉพาะคำขอของตัวเอง' using errcode = '42501'; end if;
    if x.status not in ('draft', 'needs_revision', 'info_requested', 'pending_review', 'ready_for_approval', 'approved') then raise exception 'คำขอนี้แก้ไขไม่ได้แล้ว'; end if;
    select jsonb_agg(jsonb_build_object('kind', bs.kind, 'qty', bs.qty) order by bs.kind) into v_old_services from public.svc_booking_services bs where bs.booking_id = v_id;
    v_key := x.starts_at is distinct from v_start or x.ends_at is distinct from v_end or x.room_id is distinct from v_room or x.attendees is distinct from v_att
      or coalesce(v_old_services, '[]') <> coalesce(v_new_services, '[]');
  end if;
  -- setup / teardown come from the room (the room unit may change them in its review)
  if v_new or x.room_id is distinct from v_room then
    select coalesce(r.setup_min, 0), coalesce(r.teardown_min, 0) into v_setup, v_tear from public.svc_rooms r where r.id = v_room;
  else v_setup := x.setup_min; v_tear := x.teardown_min; end if;
  update public.svc_bookings set title = left(trim(p ->> 'title'), 200), unit_name = left(nullif(trim(p ->> 'unit_name'), ''), 100), phone = nullif(p ->> 'phone', ''),
    detail = left(nullif(trim(p ->> 'detail'), ''), 2000), note = left(nullif(trim(p ->> 'note'), ''), 1000), room_id = v_room, place_text = left(nullif(trim(p ->> 'place_text'), ''), 200),
    starts_at = v_start, ends_at = v_end, attendees = v_att, est_budget = nullif(p ->> 'est_budget', '')::numeric, setup_min = coalesce(v_setup, 0), teardown_min = coalesce(v_tear, 0), updated_at = now()
    where id = v_id;
  delete from public.svc_booking_services where booking_id = v_id;
  insert into public.svc_booking_services (booking_id, kind, qty, detail, est_cost)
    select v_id, e ->> 'kind', coalesce(e ->> 'qty', '1')::int, left(nullif(trim(e ->> 'detail'), ''), 500), nullif(e ->> 'est_cost', '')::numeric from jsonb_array_elements(coalesce(p -> 'services', '[]')) e;
  select * into x from public.svc_bookings where id = v_id;
  v_from := x.status;

  if v_submit and x.status in ('draft', 'needs_revision', 'info_requested') then
    if x.starts_at is null or x.ends_at is null or x.attendees is null or (x.room_id is null and x.place_text is null) then raise exception 'กรอกวันเวลา สถานที่ และจำนวนผู้เข้าร่วมก่อนส่ง'; end if;
    update public.svc_bookings set status = 'pending_review', submitted_at = now(), check_version = check_version + 1, message = null,
      doc_no = coalesce(doc_no, private.svc_next_doc()), year_be = coalesce(year_be, extract(year from now() at time zone 'Asia/Bangkok')::int + 543), updated_at = now() where id = v_id;
    perform private.svc_build_holds(v_id);
    perform private.svc_log(v_id, 'submit', v_from, 'pending_review', null);
    select * into x from public.svc_bookings where id = v_id;
    begin perform private.push_notify(private.svc_unit_people(private.svc_booking_units(v_id)), 'บริการกิจกรรม: มีคำขอรอความเห็นฝ่าย', x.doc_no || ' · ' || left(x.title, 60), '#/repair/svc/r/' || v_id, 'svc-review'); exception when others then null; end;
    v_n := private.svc_refresh(v_id);
  elsif x.status in ('pending_review', 'ready_for_approval', 'approved') and v_key then
    -- a key change after sending: every opinion expires, holds go back to tentative, the whole check runs again
    update public.svc_bookings set status = 'pending_review', check_version = check_version + 1, decided_by = null, decided_name = null, decided_at = null, override = false, updated_at = now() where id = v_id;
    perform private.svc_build_holds(v_id);
    perform private.svc_log(v_id, 'edit_key', v_from, 'pending_review', 'แก้วัน เวลา ห้อง จำนวนคน หรือบริการ · ต้องตรวจใหม่');
    begin perform private.push_notify(private.svc_unit_people(private.svc_booking_units(v_id)) || case when v_from = 'approved' then private.svc_approvers() else '{}'::uuid[] end,
      'บริการกิจกรรม: มีการแก้ไขคำขอ ต้องตรวจใหม่', x.doc_no || ' · ' || left(x.title, 60), '#/repair/svc/r/' || v_id, 'svc-edit'); exception when others then null; end;
    v_n := private.svc_refresh(v_id);
  elsif x.status <> 'draft' then
    perform private.svc_log(v_id, 'edit', v_from, v_from, null);
  end if;
  select * into x from public.svc_bookings where id = v_id;
  return jsonb_build_object('id', v_id, 'doc_no', x.doc_no, 'status', x.status);
end $$;

-- ---------- unit opinion before approval (pre-approval checklist) ----------
create or replace function public.svc_review(p_id uuid, p_unit text, p jsonb) returns text language plpgsql security definer set search_path to '' as $$
declare x public.svc_bookings; v_setup int; v_tear int; v_n int;
begin
  if not coalesce(private.is_staff(), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into x from public.svc_bookings where id = p_id for update;
  if not found then return 'not_found'; end if;
  if not (private.svc_admin() or exists (select 1 from public.svc_roles r where r.user_id = auth.uid() and r.unit = p_unit and r.role in ('staff', 'lead'))) then
    raise exception 'ให้ความเห็นได้เฉพาะเจ้าหน้าที่ของฝ่ายนี้' using errcode = '42501'; end if;
  if not (p_unit = any (private.svc_booking_units(p_id))) then raise exception 'คำขอนี้ไม่ได้ใช้บริการของฝ่ายนี้'; end if;
  if x.status not in ('pending_review', 'ready_for_approval') then raise exception 'คำขอนี้ไม่ได้อยู่ในขั้นรอความเห็น'; end if;
  if coalesce(p ->> 'readiness', '') not in ('ready', 'ready_if', 'not_ready') then raise exception 'เลือกความพร้อม'; end if;
  if (p ->> 'readiness') <> 'ready' and char_length(trim(coalesce(p ->> 'note', ''))) < 3 then raise exception 'ระบุเงื่อนไข / เหตุผล'; end if;
  if coalesce(p ->> 'staff_needed', '0') !~ '^[0-9]{1,3}$' or (p ->> 'staff_needed')::int > 100 then raise exception 'จำนวนเจ้าหน้าที่ไม่ถูกต้อง'; end if;
  if nullif(p ->> 'prep_min', '') is not null and ((p ->> 'prep_min') !~ '^[0-9]{1,3}$' or (p ->> 'prep_min')::int > 600) then raise exception 'เวลาเตรียมไม่ถูกต้อง'; end if;
  if jsonb_typeof(coalesce(p -> 'answers', '{}')) <> 'object' or (select count(*) from jsonb_object_keys(coalesce(p -> 'answers', '{}'))) > 20
     or exists (select 1 from jsonb_each(coalesce(p -> 'answers', '{}')) e where jsonb_typeof(e.value) not in ('boolean', 'string') or char_length(e.value::text) > 300) then
    raise exception 'รายการตรวจไม่ถูกต้อง'; end if;
  -- the meeting-room unit sets the real setup / teardown time of this event
  if p_unit = 'room' and (nullif(p ->> 'setup_min', '') is not null or nullif(p ->> 'teardown_min', '') is not null) then
    if coalesce(p ->> 'setup_min', '0') !~ '^[0-9]{1,3}$' or coalesce(p ->> 'teardown_min', '0') !~ '^[0-9]{1,3}$'
       or coalesce(p ->> 'setup_min', '0')::int > 600 or coalesce(p ->> 'teardown_min', '0')::int > 600 then raise exception 'เวลาจัด/เก็บไม่ถูกต้อง'; end if;
    update public.svc_bookings set setup_min = coalesce(nullif(p ->> 'setup_min', '')::int, setup_min), teardown_min = coalesce(nullif(p ->> 'teardown_min', '')::int, teardown_min), updated_at = now() where id = p_id;
    perform private.svc_build_holds(p_id);
  end if;
  insert into public.svc_reviews (booking_id, unit, check_version, readiness, staff_needed, prep_min, answers, note, by_user, by_name)
    values (p_id, p_unit, x.check_version, p ->> 'readiness', coalesce((p ->> 'staff_needed')::int, 0), nullif(p ->> 'prep_min', '')::int, coalesce(p -> 'answers', '{}'),
      left(nullif(trim(p ->> 'note'), ''), 1000), auth.uid(), private.svc_actor())
    on conflict (booking_id, unit, check_version) do update set readiness = excluded.readiness, staff_needed = excluded.staff_needed, prep_min = excluded.prep_min,
      answers = excluded.answers, note = excluded.note, by_user = excluded.by_user, by_name = excluded.by_name, at = now();
  perform private.svc_log(p_id, 'review', x.status, x.status, p ->> 'note', false, jsonb_build_object('unit', p_unit, 'readiness', p ->> 'readiness', 'staff_needed', p ->> 'staff_needed'));
  if (p ->> 'readiness') = 'not_ready' then
    begin perform private.push_notify(array[x.requester_id], 'บริการกิจกรรม: ฝ่ายแจ้งว่ายังไม่พร้อม', x.doc_no || ' · ดูรายละเอียด', '#/repair/svc/r/' || p_id, 'svc-notready'); exception when others then null; end;
  end if;
  v_n := private.svc_refresh(p_id);
  return (select status from public.svc_bookings where id = p_id);
end $$;

-- ---------- decisions ----------
create or replace function public.svc_decide(p_id uuid, p_action text, p jsonb default '{}') returns text language plpgsql security definer set search_path to '' as $$
declare x public.svc_bookings; v_reason text := nullif(left(trim(coalesce(p ->> 'reason', '')), 1000), ''); v_rules jsonb := private.svc_rules(); v_small boolean; v_ok boolean;
  v_over boolean := coalesce((p ->> 'override')::boolean, false); v_n int; c text; s jsonb; o uuid; v_to text;
begin
  if not coalesce(private.is_staff(), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into x from public.svc_bookings where id = p_id for update;
  if not found then return 'not_found'; end if;
  -- who may decide: approvers (and TK-ONE admins); a small room-only request may also be decided by the meeting-room unit lead
  v_small := not exists (select 1 from public.svc_booking_services where booking_id = p_id) and coalesce(x.attendees, 0) <= coalesce((v_rules ->> 'small_max_people')::int, 40);
  v_ok := private.svc_approver() or (v_small and private.svc_has('lead', 'room'));
  if not v_ok then raise exception 'ไม่มีสิทธิ์อนุมัติคำขอนี้' using errcode = '42501'; end if;
  if x.requester_id = auth.uid() and not private.svc_admin() then raise exception 'อนุมัติคำขอของตัวเองไม่ได้'; end if;
  if p_action in ('reject', 'revise', 'info', 'modify') and char_length(coalesce(v_reason, '')) < 3 then raise exception 'ระบุเหตุผล'; end if;
  if p_action in ('reject', 'revise', 'info', 'modify', 'approve') and x.status not in ('pending_review', 'ready_for_approval') then raise exception 'คำขอนี้ไม่ได้อยู่ในขั้นรออนุมัติ'; end if;

  if p_action = 'approve' then
    -- lock the equipment categories this request uses (same order everywhere), then check again inside this transaction
    for c in select distinct cat_id from public.svc_holds where booking_id = p_id and cat_id is not null order by 1 loop
      perform pg_advisory_xact_lock(hashtext('svc_cat:' || c));
    end loop;
    v_n := private.svc_run_checks(p_id);
    if v_n > 0 then
      if not v_over then raise exception 'ยังไม่ผ่านด่านตรวจก่อนอนุมัติ (มีปัญหาบังคับ % ข้อ)', v_n; end if;
      if not private.svc_has('override') then raise exception 'อนุมัติแบบข้อยกเว้นได้เฉพาะผู้มีสิทธิ์ที่กำหนด' using errcode = '42501'; end if;
      if char_length(coalesce(v_reason, '')) < 10 then raise exception 'อนุมัติแบบข้อยกเว้นต้องเขียนเหตุผลอย่างน้อย 10 ตัวอักษร'; end if;
    end if;
    begin
      update public.svc_holds set state = 'confirmed' where booking_id = p_id and state = 'tentative';
    exception when exclusion_violation then raise exception 'ห้องนี้ถูกอนุมัติให้กิจกรรมอื่นในช่วงเวลานี้แล้ว (จองซ้อนไม่ได้แม้อนุมัติแบบข้อยกเว้น)'; end;
    update public.svc_bookings set status = 'approved', decided_by = auth.uid(), decided_name = private.svc_actor(), decided_at = now(), decision_note = v_reason,
      override = (v_n > 0), updated_at = now() where id = p_id;
    perform private.svc_log(p_id, 'approve', x.status, 'approved', v_reason, v_n > 0, jsonb_build_object('blocking', v_n));
    begin perform private.push_notify(array[x.requester_id] || private.svc_unit_people(private.svc_booking_units(p_id)), 'บริการกิจกรรม: อนุมัติแล้ว', x.doc_no || ' · ' || left(x.title, 60), '#/repair/svc/r/' || p_id, 'svc-approved'); exception when others then null; end;
    -- other requests waiting for the same room / equipment in the same time are checked again
    for o in select distinct h2.booking_id from public.svc_holds h1 join public.svc_holds h2 on h2.booking_id <> h1.booking_id and h2.span && h1.span
        and (h2.room_id = h1.room_id or h2.cat_id = h1.cat_id) join public.svc_bookings ob on ob.id = h2.booking_id
      where h1.booking_id = p_id and ob.status in ('pending_review', 'ready_for_approval') loop
      perform private.svc_refresh(o);
    end loop;
    return 'approved';
  elsif p_action in ('reject', 'revise', 'info') then
    v_to := case p_action when 'reject' then 'rejected' when 'revise' then 'needs_revision' else 'info_requested' end;
    update public.svc_bookings set status = v_to, message = v_reason, updated_at = now(),
      decided_by = case when p_action = 'reject' then auth.uid() end, decided_name = case when p_action = 'reject' then private.svc_actor() end,
      decided_at = case when p_action = 'reject' then now() end, decision_note = case when p_action = 'reject' then v_reason end where id = p_id;
    update public.svc_holds set state = 'released' where booking_id = p_id;
    perform private.svc_log(p_id, p_action, x.status, v_to, v_reason);
    begin perform private.push_notify(array[x.requester_id], case p_action when 'reject' then 'บริการกิจกรรม: ไม่อนุมัติ' when 'revise' then 'บริการกิจกรรม: ส่งกลับให้แก้ไข' else 'บริการกิจกรรม: ขอข้อมูลเพิ่มเติม' end,
      x.doc_no || ' · ดูเหตุผล', '#/repair/svc/r/' || p_id, 'svc-' || p_action); exception when others then null; end;
    return v_to;
  elsif p_action = 'modify' then
    -- change the service conditions (quantity, or remove a service): a new version, checked again
    if jsonb_typeof(coalesce(p -> 'services', '[]')) <> 'array' or jsonb_array_length(coalesce(p -> 'services', '[]')) = 0 then raise exception 'ระบุบริการที่จะเปลี่ยน'; end if;
    for s in select * from jsonb_array_elements(p -> 'services') loop
      if coalesce(s ->> 'qty', '') !~ '^[0-9]{1,4}$' or (s ->> 'qty')::int > 1000 then raise exception 'จำนวนไม่ถูกต้อง'; end if;
      if not exists (select 1 from public.svc_booking_services where booking_id = p_id and kind = s ->> 'kind') then raise exception 'ไม่มีบริการนี้ในคำขอ'; end if;
      if (s ->> 'qty')::int = 0 then delete from public.svc_booking_services where booking_id = p_id and kind = s ->> 'kind';
      else update public.svc_booking_services set qty = (s ->> 'qty')::int where booking_id = p_id and kind = s ->> 'kind'; end if;
    end loop;
    update public.svc_bookings set status = 'pending_review', check_version = check_version + 1, message = v_reason, updated_at = now() where id = p_id;
    perform private.svc_build_holds(p_id);
    perform private.svc_log(p_id, 'modify', x.status, 'pending_review', v_reason, false, p -> 'services');
    begin perform private.push_notify(array[x.requester_id] || private.svc_unit_people(private.svc_booking_units(p_id)), 'บริการกิจกรรม: ผู้อนุมัติเปลี่ยนเงื่อนไขบริการ', x.doc_no || ' · ต้องตรวจใหม่', '#/repair/svc/r/' || p_id, 'svc-modify'); exception when others then null; end;
    perform private.svc_refresh(p_id);
    return 'pending_review';
  end if;
  raise exception 'unknown action' using errcode = '22023';
end $$;

create or replace function public.svc_cancel(p_id uuid, p_note text default null) returns text language plpgsql security definer set search_path to '' as $$
declare x public.svc_bookings; v_note text := nullif(left(trim(coalesce(p_note, '')), 1000), '');
begin
  if not coalesce(private.is_staff(), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into x from public.svc_bookings where id = p_id for update;
  if not found then return 'not_found'; end if;
  if x.status in ('done', 'rejected', 'cancelled') then raise exception 'คำขอนี้ปิดแล้ว'; end if;
  if x.requester_id <> auth.uid() then
    if not private.svc_admin() then raise exception 'ยกเลิกได้เฉพาะผู้จองหรือผู้ดูแล' using errcode = '42501'; end if;
    if char_length(coalesce(v_note, '')) < 3 then raise exception 'ระบุเหตุผลที่ยกเลิก'; end if;
  end if;
  update public.svc_bookings set status = 'cancelled', cancel_note = v_note, updated_at = now() where id = p_id;
  update public.svc_holds set state = 'released' where booking_id = p_id;
  perform private.svc_log(p_id, 'cancel', x.status, 'cancelled', v_note);
  if x.status <> 'draft' then
    begin perform private.push_notify((private.svc_unit_people(private.svc_booking_units(p_id)) || case when x.status in ('approved', 'ready_for_approval') then private.svc_approvers() else '{}'::uuid[] end
      || case when x.requester_id <> auth.uid() then array[x.requester_id] else '{}'::uuid[] end), 'บริการกิจกรรม: ยกเลิกกิจกรรม', coalesce(x.doc_no, '') || ' · ' || left(x.title, 60), '#/repair/svc/r/' || p_id, 'svc-cancel'); exception when others then null; end;
  end if;
  return 'cancelled';
end $$;

-- run the checks again now (e.g. when the review page opens); anyone who may read the request
create or replace function public.svc_recheck(p_id uuid) returns int language plpgsql security definer set search_path to '' as $$
declare v_st text;
begin
  if not private.svc_can_read(p_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  select status into v_st from public.svc_bookings where id = p_id;
  if v_st not in ('pending_review', 'ready_for_approval') then return (select count(*) from public.svc_checks where booking_id = p_id and blocking); end if;
  return private.svc_refresh(p_id);
end $$;

-- calendar for every staff member: place, time and event title only (no names, no details)
create or replace function public.svc_calendar(p_from date, p_to date) returns table (id uuid, room_id uuid, room_name text, starts_at timestamptz, ends_at timestamptz,
  span_from timestamptz, span_to timestamptz, title text, status text, mine boolean) language plpgsql stable security definer set search_path to '' as $$
begin
  if not coalesce(private.is_staff(), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 62 วัน)'; end if;
  return query select b.id, b.room_id, r.name, b.starts_at, b.ends_at, lower(private.svc_span(b)), upper(private.svc_span(b)), b.title, b.status, b.requester_id = auth.uid()
    from public.svc_bookings b left join public.svc_rooms r on r.id = b.room_id
    where b.status in ('pending_review', 'ready_for_approval', 'approved', 'in_preparation', 'ready')
      and private.svc_span(b) && tstzrange((p_from::timestamp) at time zone 'Asia/Bangkok', ((p_to + 1)::timestamp) at time zone 'Asia/Bangkok', '[)')
    order by b.starts_at;
end $$;

-- ---------- admin (TK-ONE admin = repair_roles 'admin') ----------
create or replace function public.svc_admin_room(p jsonb) returns uuid language plpgsql security definer set search_path to '' as $$
declare v_id uuid;
begin
  if not private.svc_admin() then raise exception 'เฉพาะผู้ดูแล TK-ONE' using errcode = '42501'; end if;
  begin v_id := nullif(p ->> 'id', '')::uuid; exception when others then raise exception 'รหัสห้องไม่ถูกต้อง'; end;
  if v_id is null then
    insert into public.svc_rooms (code, name, building, capacity, setup_min, teardown_min, open_from, open_to, tt_place, note, active, sort)
    values (upper(trim(p ->> 'code')), trim(p ->> 'name'), nullif(trim(p ->> 'building'), ''), nullif(p ->> 'capacity', '')::int, coalesce(nullif(p ->> 'setup_min', '')::int, 60),
      coalesce(nullif(p ->> 'teardown_min', '')::int, 30), coalesce(nullif(p ->> 'open_from', '')::time, '07:00'), coalesce(nullif(p ->> 'open_to', '')::time, '20:00'),
      nullif(trim(p ->> 'tt_place'), ''), nullif(trim(p ->> 'note'), ''), coalesce((p ->> 'active')::boolean, true), coalesce(nullif(p ->> 'sort', '')::int, 0)) returning id into v_id;
  else
    update public.svc_rooms set code = upper(trim(p ->> 'code')), name = trim(p ->> 'name'), building = nullif(trim(p ->> 'building'), ''), capacity = nullif(p ->> 'capacity', '')::int,
      setup_min = coalesce(nullif(p ->> 'setup_min', '')::int, 60), teardown_min = coalesce(nullif(p ->> 'teardown_min', '')::int, 30),
      open_from = coalesce(nullif(p ->> 'open_from', '')::time, '07:00'), open_to = coalesce(nullif(p ->> 'open_to', '')::time, '20:00'), tt_place = nullif(trim(p ->> 'tt_place'), ''),
      note = nullif(trim(p ->> 'note'), ''), active = coalesce((p ->> 'active')::boolean, true), sort = coalesce(nullif(p ->> 'sort', '')::int, 0), updated_at = now() where id = v_id;
    if not found then raise exception 'ไม่พบห้อง'; end if;
  end if;
  perform private.svc_log(null, 'admin_room', null, null, p ->> 'name', false, p);
  return v_id;
end $$;

create or replace function public.svc_admin_equipment(p jsonb) returns uuid language plpgsql security definer set search_path to '' as $$
declare v_id uuid;
begin
  if not private.svc_admin() then raise exception 'เฉพาะผู้ดูแล TK-ONE' using errcode = '42501'; end if;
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
end $$;

create or replace function public.svc_admin_roles(p_user uuid, p_roles jsonb) returns text language plpgsql security definer set search_path to '' as $$
declare e jsonb; v_units jsonb := private.svc_units();
begin
  if not private.svc_admin() then raise exception 'เฉพาะผู้ดูแล TK-ONE' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user and p.role not in ('pending', 'parent', 'security', 'none')) then raise exception 'เลือกได้เฉพาะบุคลากร'; end if;
  if jsonb_typeof(p_roles) <> 'array' or jsonb_array_length(p_roles) > 30 then raise exception 'รายการสิทธิ์ไม่ถูกต้อง'; end if;
  for e in select * from jsonb_array_elements(p_roles) loop
    if (e ->> 'role') in ('approver', 'override') then
      if coalesce(e ->> 'unit', '*') <> '*' then raise exception 'ผู้อนุมัติไม่ผูกกับฝ่าย'; end if;
    elsif (e ->> 'role') in ('staff', 'lead') then
      if not (v_units ? (e ->> 'unit')) then raise exception 'ไม่มีฝ่ายนี้'; end if;
    else raise exception 'บทบาทไม่ถูกต้อง'; end if;
  end loop;
  delete from public.svc_roles where user_id = p_user;
  insert into public.svc_roles (user_id, unit, role, by_name)
    select distinct p_user, case when (e ->> 'role') in ('approver', 'override') then '*' else e ->> 'unit' end, e ->> 'role', private.svc_actor() from jsonb_array_elements(p_roles) e;
  perform private.svc_log(null, 'admin_roles', null, null, null, false, jsonb_build_object('user', p_user, 'roles', p_roles));
  return 'ok';
end $$;

create or replace function public.svc_admin_rules(p jsonb) returns text language plpgsql security definer set search_path to '' as $$
begin
  if not private.svc_admin() then raise exception 'เฉพาะผู้ดูแล TK-ONE' using errcode = '42501'; end if;
  if coalesce(p ->> 'min_days_ahead', '') !~ '^[0-9]{1,3}$' or coalesce(p ->> 'max_days_ahead', '') !~ '^[0-9]{1,3}$' or coalesce(p ->> 'small_max_people', '') !~ '^[0-9]{1,5}$'
     or (p ->> 'min_days_ahead')::int > (p ->> 'max_days_ahead')::int or (p ->> 'max_days_ahead')::int not between 1 and 365 or (p ->> 'small_max_people')::int not between 1 and 5000 then
    raise exception 'ค่าไม่ถูกต้อง (ล่วงหน้าน้อยสุด ≤ มากสุด ≤ 365 วัน)'; end if;
  update public.svc_settings set value = jsonb_build_object('min_days_ahead', (p ->> 'min_days_ahead')::int, 'max_days_ahead', (p ->> 'max_days_ahead')::int,
    'small_max_people', (p ->> 'small_max_people')::int, 'max_attendees', 5000), by_name = private.svc_actor(), updated_at = now() where key = 'rules';
  perform private.svc_log(null, 'admin_rules', null, null, null, false, p);
  return 'ok';
end $$;

do $g$ declare f text; begin
  foreach f in array array['public.svc_save(jsonb)', 'public.svc_review(uuid,text,jsonb)', 'public.svc_decide(uuid,text,jsonb)', 'public.svc_cancel(uuid,text)', 'public.svc_recheck(uuid)',
    'public.svc_calendar(date,date)', 'public.svc_admin_room(jsonb)', 'public.svc_admin_equipment(jsonb)', 'public.svc_admin_roles(uuid,jsonb)', 'public.svc_admin_rules(jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $g$;
