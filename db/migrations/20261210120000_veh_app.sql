-- ขอใช้รถโรงเรียนไปราชการ (owner, 10 Dec 2026; design docs/specs/2026-12-10-vehicle-booking-design.md v3).
-- Owner's answers: heads are a separate list set by the admin; vehicle officers = งานยานพาหนะ (set by the admin); no stand-in for the deputy
-- (notified, signs electronically); the director signs on PAPER in every case and the officer records the result; the officer may attach a
-- request to another trip (ทางผ่าน) by real seat count; 3 regular drivers + the pickup (driver chosen from staff); book 3–30 days ahead;
-- vehicles without a regular driver (pickup) are handed back with mileage + fuel so they are ready next time.
-- Vehicles, drivers and the names printed on the form are entered by the admin (not in this public file).
-- Every write goes through SECURITY DEFINER functions with search_path ''; the page only reads (RLS) and calls them.

create extension if not exists btree_gist with schema extensions;

-- ---------- tables ----------
create table public.veh_settings (key text primary key, value jsonb not null, by_name text, updated_at timestamptz not null default now());
insert into public.veh_settings (key, value) values
 ('rules', '{"min_days_ahead":3,"max_days_ahead":30,"max_trip_days":7}'),
 ('names', '{"officer":"","deputy":"","director":""}');

create table public.veh_vehicles (
  id uuid primary key default gen_random_uuid(),
  plate text not null check (char_length(plate) between 2 and 40),
  kind text not null check (char_length(kind) between 2 and 60),
  seats int not null default 1 check (seats between 1 and 60),
  has_driver boolean not null default true,
  driver_name text check (char_length(driver_name) <= 100),
  driver_phone text check (driver_phone is null or driver_phone ~ '^0[0-9]{9}$'),
  active boolean not null default true,
  sort int not null default 0,
  fuel_level text check (fuel_level in ('full', '3q', 'half', '1q', 'low')),
  odometer int check (odometer between 0 and 9999999),
  last_return_at timestamptz,
  note text check (char_length(note) <= 500),
  updated_at timestamptz not null default now()
);

create table public.veh_roles (
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('head', 'officer', 'deputy', 'director', 'admin')),
  label text check (char_length(label) <= 120),
  by_name text, at timestamptz not null default now(),
  primary key (user_id, role)
);

create table public.veh_requests (
  id uuid primary key,
  doc_no text unique, year_be int,
  requester_id uuid not null references public.profiles(id),
  requester_name text,
  position text check (char_length(position) <= 60),
  dept text check (char_length(dept) <= 100),
  phone text check (phone is null or phone ~ '^0[0-9]{9}$'),
  destination text check (char_length(destination) <= 200),
  memo_ref text check (char_length(memo_ref) <= 200),
  district text check (char_length(district) <= 100),
  province text check (char_length(province) <= 100),
  purpose text check (char_length(purpose) <= 1000),
  staff_n int check (staff_n between 0 and 500),
  student_n int check (student_n between 0 and 500),
  starts_at timestamptz, ends_at timestamptz,
  want_kind text check (char_length(want_kind) <= 60),
  note text check (char_length(note) <= 1000),
  memo_file text, memo_name text check (char_length(memo_name) <= 200),
  req_sign text,
  head_id uuid references public.profiles(id), head_name text, head_label text, head_sign text, head_at timestamptz,
  status text not null default 'draft' check (status in ('draft', 'pending_head', 'pending_officer', 'pending_deputy', 'pending_director', 'approved',
    'returned', 'done', 'needs_revision', 'rejected', 'cancelled')),
  submitted_at timestamptz,
  mode text check (mode in ('school', 'shared', 'private', 'hire', 'bus', 'other')),
  vehicle_id uuid references public.veh_vehicles(id),
  driver_name text, driver_phone text, driver_user uuid references public.profiles(id),
  trip_mode text check (trip_mode in ('send_wait', 'send_pick', 'send_only', 'pick_only')),
  share_of uuid references public.veh_requests(id),
  mode_detail text check (char_length(mode_detail) <= 500),
  officer_id uuid, officer_name text, officer_sign text, officer_at timestamptz,
  deputy_ok boolean, deputy_note text, deputy_id uuid, deputy_name text, deputy_sign text, deputy_at timestamptz,
  director_ok boolean, director_note text, director_at timestamptz, director_by text,
  returned_at timestamptz, return_by text, odometer_in int check (odometer_in between 0 and 9999999),
  fuel_level text check (fuel_level in ('full', '3q', 'half', '1q', 'low')),
  fuel_liters numeric(7,2) check (fuel_liters between 0 and 1000), fuel_baht numeric(10,2) check (fuel_baht between 0 and 100000),
  fuel_receipt text, key_returned boolean, clean_ok boolean, return_note text check (char_length(return_note) <= 500),
  return_ok_at timestamptz, return_ok_name text,
  message text, cancel_note text,
  log jsonb not null default '[]',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint veh_files check (
    (memo_file is null or memo_file ~ ('^' || id::text || '/memo-[0-9a-z-]+\.(pdf|jpg|png)$'))
    and (req_sign is null or req_sign ~ ('^' || id::text || '/sign-req-[0-9a-z-]+\.jpg$'))
    and (head_sign is null or head_sign ~ ('^' || id::text || '/sign-head-[0-9a-z-]+\.jpg$'))
    and (officer_sign is null or officer_sign ~ ('^' || id::text || '/sign-off-[0-9a-z-]+\.jpg$'))
    and (deputy_sign is null or deputy_sign ~ ('^' || id::text || '/sign-dep-[0-9a-z-]+\.jpg$'))
    and (fuel_receipt is null or fuel_receipt ~ ('^' || id::text || '/fuel-[0-9a-z-]+\.jpg$'))),
  constraint veh_time check (starts_at is null or ends_at is null or ends_at > starts_at)
);
create index veh_requests_requester on public.veh_requests (requester_id);
create index veh_requests_head on public.veh_requests (head_id);
create index veh_requests_status on public.veh_requests (status);
create index veh_requests_starts on public.veh_requests (starts_at);
create index veh_requests_vehicle on public.veh_requests (vehicle_id);
create index veh_requests_share on public.veh_requests (share_of);
create index veh_requests_driver on public.veh_requests (driver_user);

-- one school vehicle run; a vehicle (and a staff driver) can never hold two runs at the same time
create table public.veh_holds (
  request_id uuid primary key references public.veh_requests(id) on delete cascade,
  vehicle_id uuid not null references public.veh_vehicles(id),
  driver_user uuid references public.profiles(id),
  span tstzrange not null,
  constraint veh_no_double_vehicle exclude using gist (vehicle_id extensions.gist_uuid_ops with =, span with &&),
  constraint veh_no_double_driver exclude using gist (driver_user extensions.gist_uuid_ops with =, span with &&) where (driver_user is not null)
);
create index veh_holds_vehicle on public.veh_holds (vehicle_id);
create index veh_holds_driver on public.veh_holds (driver_user);

create table private.veh_counters (year_be int primary key, n int not null default 0);

do $g$ declare t text; begin
  foreach t in array array['veh_settings','veh_vehicles','veh_roles','veh_requests','veh_holds'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create trigger zz_readonly_guard before insert or update or delete on public.%I for each statement execute function private.readonly_guard()', t);
  end loop;
end $g$;
revoke all on private.veh_counters from public, anon, authenticated;

-- ---------- helpers ----------
create or replace function private.veh_has(p_role text) returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce(private.is_staff() and exists (select 1 from public.veh_roles r where r.user_id = auth.uid() and r.role = p_role), false) $$;
create or replace function private.veh_admin() returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce(private.repair_has('admin'), false) or private.veh_has('admin') $$;
create or replace function private.veh_reads_all() returns boolean language sql stable security definer set search_path to '' as $$
  select private.veh_admin() or private.veh_has('officer') or private.veh_has('deputy') or private.veh_has('director') or coalesce(private.my_role() = 'executive', false) $$;
revoke all on function private.veh_has(text), private.veh_admin(), private.veh_reads_all() from public, anon;
grant execute on function private.veh_has(text), private.veh_admin(), private.veh_reads_all() to authenticated;

create policy "staff read veh settings" on public.veh_settings for select to authenticated using ((select private.is_staff()));
create policy "staff read veh vehicles" on public.veh_vehicles for select to authenticated using ((select private.is_staff()));
create policy "own or admin read veh roles" on public.veh_roles for select to authenticated using (user_id = (select auth.uid()) or (select private.veh_admin()));
create policy "people of the request read it" on public.veh_requests for select to authenticated using ((select private.is_staff()) and (
  requester_id = (select auth.uid()) or head_id = (select auth.uid()) or driver_user = (select auth.uid()) or (select private.veh_reads_all())));
create policy "readers of the request" on public.veh_holds for select to authenticated using (request_id in (select r.id from public.veh_requests r));

create or replace function private.veh_actor() returns text language sql stable security definer set search_path to '' as $$
  select coalesce(nullif(p.name, ''), p.email) from public.profiles p where p.id = auth.uid() $$;
-- people with a role; when nobody has it yet, the TK-ONE admins
create or replace function private.veh_people(p_role text) returns uuid[] language sql stable security definer set search_path to '' as $$
  select case when cardinality(a) > 0 then a else private.repair_staff('admin') end from (select array(select distinct r.user_id from public.veh_roles r
    join public.profiles p on p.id = r.user_id where r.role = p_role and p.role not in ('pending', 'parent', 'security')) a) t $$;
create or replace function private.veh_rules() returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce((select value from public.veh_settings where key = 'rules'), '{}') $$;
create or replace function private.veh_next_doc() returns text language plpgsql security definer set search_path to '' as $$
declare v_y int := extract(year from now() at time zone 'Asia/Bangkok')::int + 543; v_n int;
begin
  insert into private.veh_counters as c (year_be, n) values (v_y, 1) on conflict (year_be) do update set n = c.n + 1 returning n into v_n;
  return 'VEH-' || v_y || '-' || lpad(v_n::text, 4, '0');
end $$;
create or replace function private.veh_log(p_id uuid, p_action text, p_note text) returns void language sql security definer set search_path to '' as $$
  update public.veh_requests set log = log || jsonb_build_array(jsonb_build_object('at', now(), 'action', p_action, 'by', private.veh_actor(), 'note', left(p_note, 500))),
    updated_at = now() where id = p_id $$;
-- the file is in this request's folder, of this kind, and uploaded by the caller
create or replace function private.veh_file_mine(p_id uuid, p_path text, p_kind text) returns boolean language sql stable security definer set search_path to '' as $$
  select p_path is not null and split_part(p_path, '/', 1) = p_id::text and split_part(p_path, '/', 2) like p_kind || '-%'
    and exists (select 1 from storage.objects o where o.bucket_id = 'veh-files' and o.name = p_path and o.owner = auth.uid()) $$;
create or replace function private.veh_notify(p_users uuid[], p_title text, p_id uuid, p_tag text) returns void language plpgsql security definer set search_path to '' as $$
declare x record;
begin
  select doc_no, destination into x from public.veh_requests where id = p_id;
  begin perform private.push_notify(array(select distinct u from unnest(p_users) u where u is not null and u <> auth.uid()), 'ขอใช้รถ: ' || p_title,
    coalesce(x.doc_no, '') || ' · ' || left(coalesce(x.destination, ''), 60), '#/repair/veh/r/' || p_id, p_tag); exception when others then null; end;
end $$;
revoke all on function private.veh_actor(), private.veh_people(text), private.veh_rules(), private.veh_next_doc(), private.veh_log(uuid, text, text),
  private.veh_file_mine(uuid, text, text), private.veh_notify(uuid[], text, uuid, text) from public, anon, authenticated;

-- ---------- storage: memo, signatures, fuel receipt ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('veh-files', 'veh-files', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create or replace function private.veh_upload_ok(p_name text) returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce((
    select case
      when f ~ '^memo-[0-9a-z-]+\.(pdf|jpg|png)$' or f ~ '^sign-req-[0-9a-z-]+\.jpg$' then r.requester_id = auth.uid() and r.status in ('draft', 'needs_revision')
      when f ~ '^sign-head-[0-9a-z-]+\.jpg$' then r.head_id = auth.uid() and r.status = 'pending_head'
      when f ~ '^sign-off-[0-9a-z-]+\.jpg$' then (private.veh_has('officer') or private.veh_admin()) and r.status in ('pending_officer', 'pending_deputy')
      when f ~ '^sign-dep-[0-9a-z-]+\.jpg$' then (private.veh_has('deputy') or private.veh_admin()) and r.status = 'pending_deputy'
      when f ~ '^fuel-[0-9a-z-]+\.jpg$' then (r.requester_id = auth.uid() or r.driver_user = auth.uid() or private.veh_has('officer') or private.veh_admin()) and r.status = 'approved'
      else false end
      and (select count(*) from storage.objects o where o.bucket_id = 'veh-files' and o.owner = auth.uid() and o.created_at > now() - interval '1 day') < 40
    from public.veh_requests r, lateral (select split_part(p_name, '/', 2) f) t
    where r.id = private.as_uuid(split_part(p_name, '/', 1)) and array_length(string_to_array(p_name, '/'), 1) = 2 and p_name !~ '\.\.' and private.is_staff()), false) $$;
revoke all on function private.veh_upload_ok(text) from public, anon;
grant execute on function private.veh_upload_ok(text) to authenticated;
create policy "veh files read" on storage.objects for select to authenticated
  using (bucket_id = 'veh-files' and (exists (select 1 from public.veh_requests r where r.id = private.as_uuid(split_part(name, '/', 1))) or owner = (select auth.uid())));
create policy "veh files upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'veh-files' and private.veh_upload_ok(name));

-- ---------- requester: save a draft / edit ----------
create or replace function public.veh_save(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_id uuid; x public.veh_requests; v_start timestamptz; v_end timestamptz; v_head uuid; v_rules jsonb := private.veh_rules(); v_key boolean := false; v_from text;
  v_d date; v_today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  if not coalesce(private.is_staff(), false) then raise exception 'เฉพาะครูและบุคลากร' using errcode = '42501'; end if;
  begin v_id := (p ->> 'id')::uuid; v_start := nullif(p ->> 'starts_at', '')::timestamptz; v_end := nullif(p ->> 'ends_at', '')::timestamptz;
    v_head := nullif(p ->> 'head_id', '')::uuid; exception when others then raise exception 'ข้อมูลวันเวลาหรือผู้อนุมัติไม่ถูกต้อง'; end;
  if v_id is null then raise exception 'รหัสคำขอไม่ถูกต้อง'; end if;
  if nullif(p ->> 'phone', '') is not null and (p ->> 'phone') !~ '^0[0-9]{9}$' then raise exception 'เบอร์โทร 10 หลัก ขึ้นต้นด้วย 0'; end if;
  if coalesce(p ->> 'staff_n', '0') !~ '^[0-9]{1,3}$' or coalesce(p ->> 'student_n', '0') !~ '^[0-9]{1,3}$' then raise exception 'จำนวนผู้เดินทางเป็นตัวเลข'; end if;
  if v_start is not null and v_end is not null and (v_end <= v_start or v_end - v_start > make_interval(days => coalesce((v_rules ->> 'max_trip_days')::int, 7))) then
    raise exception 'เวลากลับต้องหลังเวลาออก และไม่เกิน % วัน', coalesce((v_rules ->> 'max_trip_days')::int, 7); end if;
  if v_head is not null and (v_head = auth.uid() or not exists (select 1 from public.veh_roles r where r.user_id = v_head and r.role = 'head')) then
    raise exception 'เลือกหัวหน้ากลุ่มฯ / งาน จากรายชื่อ (ไม่ใช่ตัวเอง)'; end if;
  select * into x from public.veh_requests where id = v_id for update;
  if not found then
    if (select count(*) from public.veh_requests where requester_id = auth.uid() and created_at > now() - interval '1 day') >= 15 then raise exception 'สร้างคำขอได้ไม่เกิน 15 รายการต่อวัน'; end if;
    insert into public.veh_requests (id, requester_id, requester_name) values (v_id, auth.uid(), private.veh_actor());
    select * into x from public.veh_requests where id = v_id;
  else
    if x.requester_id <> auth.uid() then raise exception 'แก้ไขได้เฉพาะคำขอของตัวเอง' using errcode = '42501'; end if;
    if x.status not in ('draft', 'needs_revision', 'pending_head', 'pending_officer', 'pending_deputy') then raise exception 'คำขอนี้แก้ไขไม่ได้แล้ว (ยกเลิกแล้วยื่นใหม่)'; end if;
    v_key := x.starts_at is distinct from v_start or x.ends_at is distinct from v_end or x.destination is distinct from left(nullif(trim(p ->> 'destination'), ''), 200)
      or coalesce(x.staff_n, 0) + coalesce(x.student_n, 0) <> coalesce((p ->> 'staff_n')::int, 0) + coalesce((p ->> 'student_n')::int, 0) or x.head_id is distinct from v_head;
  end if;
  if x.status in ('pending_head', 'pending_officer', 'pending_deputy') and v_start is not null then
    v_d := (v_start at time zone 'Asia/Bangkok')::date;
    if v_d < v_today then raise exception 'วันเดินทางผ่านมาแล้ว'; end if;
  end if;
  update public.veh_requests set position = left(nullif(trim(p ->> 'position'), ''), 60), dept = left(nullif(trim(p ->> 'dept'), ''), 100), phone = nullif(p ->> 'phone', ''),
    destination = left(nullif(trim(p ->> 'destination'), ''), 200), memo_ref = left(nullif(trim(p ->> 'memo_ref'), ''), 200), district = left(nullif(trim(p ->> 'district'), ''), 100),
    province = left(nullif(trim(p ->> 'province'), ''), 100), purpose = left(nullif(trim(p ->> 'purpose'), ''), 1000), staff_n = coalesce((p ->> 'staff_n')::int, 0),
    student_n = coalesce((p ->> 'student_n')::int, 0), starts_at = v_start, ends_at = v_end, want_kind = left(nullif(trim(p ->> 'want_kind'), ''), 60),
    note = left(nullif(trim(p ->> 'note'), ''), 1000), head_id = v_head,
    head_name = (select coalesce(nullif(pr.name, ''), pr.email) from public.profiles pr where pr.id = v_head),
    head_label = (select r.label from public.veh_roles r where r.user_id = v_head and r.role = 'head'), updated_at = now() where id = v_id;
  v_from := x.status;
  if v_key and v_from in ('pending_officer', 'pending_deputy', 'pending_head') then
    -- a key change after sending: the signatures after the requester's fall away, the vehicle is released, back to the head
    delete from public.veh_holds where request_id = v_id;
    update public.veh_requests set status = 'pending_head', head_sign = null, head_at = null, mode = null, vehicle_id = null, driver_name = null, driver_phone = null,
      driver_user = null, trip_mode = null, share_of = null, mode_detail = null, officer_id = null, officer_name = null, officer_sign = null, officer_at = null where id = v_id;
    perform private.veh_log(v_id, 'edit_key', 'แก้วัน เวลา สถานที่ จำนวนคน หรือหัวหน้า · ต้องลงนามใหม่');
    select * into x from public.veh_requests where id = v_id;
    perform private.veh_notify(array[x.head_id] || case when v_from <> 'pending_head' then private.veh_people('officer') else '{}'::uuid[] end, 'มีการแก้ไขคำขอ ต้องลงนามใหม่', v_id, 'veh-edit');
  elsif v_from not in ('draft', 'needs_revision') then perform private.veh_log(v_id, 'edit', null);
  end if;
  select * into x from public.veh_requests where id = v_id;
  return jsonb_build_object('id', v_id, 'status', x.status, 'doc_no', x.doc_no);
end $$;

-- ---------- every step ----------
create or replace function public.veh_action(p_id uuid, p_action text, p jsonb default '{}') returns jsonb language plpgsql security definer set search_path to '' as $$
declare x public.veh_requests; h public.veh_requests; v public.veh_vehicles; v_note text := nullif(left(trim(coalesce(p ->> 'note', '')), 1000), ''); v_rules jsonb := private.veh_rules();
  v_today date := (now() at time zone 'Asia/Bangkok')::date; v_d date; v_driver uuid; v_used int; v_to text; v_ok boolean;
begin
  if not coalesce(private.is_staff(), false) then raise exception 'เฉพาะครูและบุคลากร' using errcode = '42501'; end if;
  select * into x from public.veh_requests where id = p_id for update;
  if not found then raise exception 'ไม่พบคำขอ'; end if;

  if p_action = 'submit' then
    if x.requester_id <> auth.uid() then raise exception 'ส่งได้เฉพาะผู้ขอ' using errcode = '42501'; end if;
    if x.status not in ('draft', 'needs_revision') then raise exception 'คำขอนี้ส่งแล้ว'; end if;
    if x.destination is null or x.purpose is null or x.starts_at is null or x.ends_at is null or x.head_id is null or x.position is null or x.dept is null or x.phone is null
      or coalesce(x.staff_n, 0) + coalesce(x.student_n, 0) < 1 then raise exception 'กรอกข้อมูลให้ครบก่อนส่ง (สถานที่ วัตถุประสงค์ วันเวลา ผู้เดินทาง หัวหน้า ตำแหน่ง ฝ่าย เบอร์โทร)'; end if;
    v_d := (x.starts_at at time zone 'Asia/Bangkok')::date;
    if v_d < v_today + coalesce((v_rules ->> 'min_days_ahead')::int, 3) or v_d > v_today + coalesce((v_rules ->> 'max_days_ahead')::int, 30) then
      raise exception 'จองได้ล่วงหน้า % ถึง % วันก่อนเดินทาง', coalesce((v_rules ->> 'min_days_ahead')::int, 3), coalesce((v_rules ->> 'max_days_ahead')::int, 30); end if;
    if not private.veh_file_mine(p_id, p ->> 'memo', 'memo') then raise exception 'แนบบันทึกข้อความที่ผู้อำนวยการอนุมัติแล้วก่อนส่ง'; end if;
    if not private.veh_file_mine(p_id, p ->> 'sign', 'sign-req') then raise exception 'ลงลายมือชื่อผู้ขออนุญาตก่อนส่ง'; end if;
    -- the same person cannot hold two requests for overlapping times
    if exists (select 1 from public.veh_requests o where o.requester_id = x.requester_id and o.id <> x.id
      and o.status in ('pending_head', 'pending_officer', 'pending_deputy', 'pending_director', 'approved', 'returned')
      and tstzrange(o.starts_at, o.ends_at) && tstzrange(x.starts_at, x.ends_at)) then raise exception 'คุณมีคำขอใช้รถในช่วงเวลานี้อยู่แล้ว (ขอซ้ำไม่ได้)'; end if;
    update public.veh_requests set status = 'pending_head', memo_file = p ->> 'memo', memo_name = left(coalesce(nullif(p ->> 'memo_name', ''), 'บันทึกข้อความ'), 200),
      req_sign = p ->> 'sign', submitted_at = now(), message = null, doc_no = coalesce(doc_no, private.veh_next_doc()),
      year_be = coalesce(year_be, extract(year from now() at time zone 'Asia/Bangkok')::int + 543) where id = p_id;
    perform private.veh_log(p_id, 'submit', null);
    perform private.veh_notify(array[x.head_id], 'มีคำขอใช้รถรอหัวหน้าลงนาม', p_id, 'veh-head');
    v_to := 'pending_head';

  elsif p_action in ('head_ok', 'head_no') then
    if x.head_id <> auth.uid() then raise exception 'เฉพาะหัวหน้าที่ผู้ขอเลือก' using errcode = '42501'; end if;
    if x.status <> 'pending_head' then raise exception 'คำขอไม่ได้รอหัวหน้า'; end if;
    if p_action = 'head_no' then
      if char_length(coalesce(v_note, '')) < 3 then raise exception 'ระบุเหตุผล'; end if;
      update public.veh_requests set status = 'needs_revision', message = v_note where id = p_id;
      perform private.veh_log(p_id, 'head_no', v_note); perform private.veh_notify(array[x.requester_id], 'หัวหน้าส่งกลับแก้ไข', p_id, 'veh-revise'); v_to := 'needs_revision';
    else
      if not private.veh_file_mine(p_id, p ->> 'sign', 'sign-head') then raise exception 'ลงลายมือชื่อก่อน'; end if;
      update public.veh_requests set status = 'pending_officer', head_sign = p ->> 'sign', head_at = now() where id = p_id;
      perform private.veh_log(p_id, 'head_ok', v_note);
      perform private.veh_notify(private.veh_people('officer') || x.requester_id, 'หัวหน้าเห็นชอบแล้ว รองานยานพาหนะจัดรถ', p_id, 'veh-officer'); v_to := 'pending_officer';
    end if;

  elsif p_action = 'officer' then
    if not (private.veh_has('officer') or private.veh_admin()) then raise exception 'เฉพาะงานยานพาหนะ' using errcode = '42501'; end if;
    if x.status not in ('pending_officer', 'pending_deputy') then raise exception 'คำขอไม่ได้รองานยานพาหนะ'; end if;
    if not private.veh_file_mine(p_id, p ->> 'sign', 'sign-off') then raise exception 'ลงลายมือชื่อก่อน'; end if;
    if coalesce(p ->> 'mode', '') not in ('school', 'shared', 'private', 'hire', 'bus', 'other') then raise exception 'เลือกวิธีเดินทาง'; end if;
    delete from public.veh_holds where request_id = p_id;
    update public.veh_requests set mode = p ->> 'mode', vehicle_id = null, driver_name = null, driver_phone = null, driver_user = null, trip_mode = null, share_of = null,
      mode_detail = left(nullif(trim(p ->> 'detail'), ''), 500) where id = p_id;
    if p ->> 'mode' = 'school' then
      begin select * into v from public.veh_vehicles where id = (p ->> 'vehicle_id')::uuid and active; exception when others then raise exception 'เลือกรถ'; end;
      if v.id is null then raise exception 'เลือกรถที่เปิดใช้งาน'; end if;
      if coalesce(p ->> 'trip_mode', '') not in ('send_wait', 'send_pick', 'send_only', 'pick_only') then raise exception 'เลือกลักษณะการไปส่ง / รับ'; end if;
      if coalesce(x.staff_n, 0) + coalesce(x.student_n, 0) > v.seats then raise exception 'ผู้เดินทาง % คน เกินที่นั่งของรถ (% ที่)', coalesce(x.staff_n, 0) + coalesce(x.student_n, 0), v.seats; end if;
      if v.has_driver then v_driver := null;
      else begin v_driver := (p ->> 'driver_user')::uuid; exception when others then raise exception 'เลือกพนักงานขับรถ'; end;
        if v_driver is null or not exists (select 1 from public.profiles pr where pr.id = v_driver and pr.role not in ('pending', 'parent', 'security')) then raise exception 'เลือกพนักงานขับรถจากรายชื่อบุคลากร'; end if;
      end if;
      begin
        insert into public.veh_holds (request_id, vehicle_id, driver_user, span) values (p_id, v.id, v_driver, tstzrange(x.starts_at, x.ends_at, '[)'));
      exception when exclusion_violation then raise exception 'รถคันนี้หรือพนักงานขับรถมีงานในช่วงเวลานี้แล้ว (ผู้ขอก่อนได้สิทธิ์ก่อน) เลือกคันอื่น รวมเป็นทางผ่าน หรือจัดซื้อ-จ้าง'; end;
      update public.veh_requests set vehicle_id = v.id, trip_mode = p ->> 'trip_mode', driver_user = v_driver,
        driver_name = case when v.has_driver then v.driver_name else (select coalesce(nullif(pr.name, ''), pr.email) from public.profiles pr where pr.id = v_driver) end,
        driver_phone = case when v.has_driver then v.driver_phone else null end where id = p_id;
    elsif p ->> 'mode' = 'shared' then
      begin select * into h from public.veh_requests where id = (p ->> 'share_of')::uuid for update; exception when others then raise exception 'เลือกเที่ยวรถที่จะรวม'; end;
      if h.id is null or h.id = p_id or h.mode <> 'school' or h.status not in ('pending_deputy', 'pending_director', 'approved') then raise exception 'เที่ยวรถที่เลือกรวมไม่ได้'; end if;
      if not (tstzrange(h.starts_at, h.ends_at) && tstzrange(x.starts_at, x.ends_at)) then raise exception 'เวลาไม่ตรงกับเที่ยวรถที่เลือก'; end if;
      select coalesce(sum(coalesce(o.staff_n, 0) + coalesce(o.student_n, 0)), 0) into v_used from public.veh_requests o
        where (o.id = h.id or (o.share_of = h.id and o.status not in ('rejected', 'cancelled', 'needs_revision', 'draft'))) and o.id <> p_id;
      select * into v from public.veh_vehicles where id = h.vehicle_id;
      if v_used + coalesce(x.staff_n, 0) + coalesce(x.student_n, 0) > v.seats then raise exception 'ที่นั่งไม่พอ: ใช้แล้ว % จาก % ที่', v_used, v.seats; end if;
      update public.veh_requests set share_of = h.id, vehicle_id = h.vehicle_id, driver_name = h.driver_name, driver_phone = h.driver_phone, driver_user = h.driver_user,
        trip_mode = coalesce(nullif(p ->> 'trip_mode', ''), h.trip_mode) where id = p_id;
    elsif p ->> 'mode' in ('hire', 'other') and char_length(coalesce(trim(p ->> 'detail'), '')) < 3 then raise exception 'ระบุรายละเอียด (จ้างเหมารถ / อื่น ๆ)';
    end if;
    update public.veh_requests set status = 'pending_deputy', officer_id = auth.uid(), officer_name = private.veh_actor(), officer_sign = p ->> 'sign', officer_at = now() where id = p_id;
    perform private.veh_log(p_id, 'officer', p ->> 'mode');
    perform private.veh_notify(private.veh_people('deputy') || x.requester_id, 'งานยานพาหนะจัดรถแล้ว รอรองผู้อำนวยการ', p_id, 'veh-deputy'); v_to := 'pending_deputy';

  elsif p_action in ('deputy_ok', 'deputy_no') then
    if not (private.veh_has('deputy') or (private.veh_admin() and cardinality(array(select 1 from public.veh_roles r where r.role = 'deputy')) = 0)) then
      raise exception 'เฉพาะรองผู้อำนวยการ' using errcode = '42501'; end if;
    if x.status <> 'pending_deputy' then raise exception 'คำขอไม่ได้รอรองผู้อำนวยการ'; end if;
    if not private.veh_file_mine(p_id, p ->> 'sign', 'sign-dep') then raise exception 'ลงลายมือชื่อก่อน'; end if;
    if p_action = 'deputy_no' and char_length(coalesce(v_note, '')) < 3 then raise exception 'ระบุเหตุผลที่ไม่อนุญาต'; end if;
    update public.veh_requests set deputy_ok = p_action = 'deputy_ok', deputy_note = v_note, deputy_id = auth.uid(), deputy_name = private.veh_actor(), deputy_sign = p ->> 'sign', deputy_at = now(),
      status = case when p_action = 'deputy_ok' then 'pending_director' else 'rejected' end where id = p_id;
    if p_action = 'deputy_no' then delete from public.veh_holds where request_id = p_id; end if;
    perform private.veh_log(p_id, p_action, v_note);
    if p_action = 'deputy_ok' then
      perform private.veh_notify(private.veh_people('officer') || private.veh_people('director') || x.requester_id, 'รองผู้อำนวยการเห็นควรอนุญาต รอผู้อำนวยการลงนาม (กระดาษ)', p_id, 'veh-director');
      v_to := 'pending_director';
    else perform private.veh_notify(array[x.requester_id] || private.veh_people('officer'), 'รองผู้อำนวยการไม่อนุญาต', p_id, 'veh-rejected'); v_to := 'rejected'; end if;

  elsif p_action = 'director' then
    -- the director signs on paper; the officer (or an admin) records the result
    if not (private.veh_has('officer') or private.veh_admin()) then raise exception 'บันทึกผลได้เฉพาะงานยานพาหนะ' using errcode = '42501'; end if;
    if x.status <> 'pending_director' then raise exception 'คำขอไม่ได้รอผู้อำนวยการ'; end if;
    v_ok := coalesce((p ->> 'ok')::boolean, false);
    if not v_ok and char_length(coalesce(v_note, '')) < 3 then raise exception 'ระบุเหตุผลที่ไม่อนุญาต'; end if;
    update public.veh_requests set director_ok = v_ok, director_note = v_note, director_at = now(), director_by = private.veh_actor(),
      status = case when v_ok then 'approved' else 'rejected' end where id = p_id;
    if not v_ok then delete from public.veh_holds where request_id = p_id; end if;
    perform private.veh_log(p_id, case when v_ok then 'director_ok' else 'director_no' end, v_note);
    perform private.veh_notify(array[x.requester_id, x.driver_user, x.head_id] || private.veh_people('deputy') || private.veh_people('officer'),
      case when v_ok then 'ผู้อำนวยการอนุญาตแล้ว เดินทางได้' else 'ผู้อำนวยการไม่อนุญาต' end, p_id, case when v_ok then 'veh-approved' else 'veh-rejected' end);
    v_to := case when v_ok then 'approved' else 'rejected' end;

  elsif p_action = 'revise' then
    if not ((x.status = 'pending_officer' and (private.veh_has('officer') or private.veh_admin())) or (x.status = 'pending_deputy' and (private.veh_has('deputy') or private.veh_has('officer') or private.veh_admin()))) then
      raise exception 'ส่งกลับได้เฉพาะผู้ลงนามในขั้นนี้' using errcode = '42501'; end if;
    if char_length(coalesce(v_note, '')) < 3 then raise exception 'ระบุเหตุผล'; end if;
    delete from public.veh_holds where request_id = p_id;
    update public.veh_requests set status = 'needs_revision', message = v_note, head_sign = null, head_at = null, officer_sign = null, officer_at = null, officer_id = null, officer_name = null,
      mode = null, vehicle_id = null, driver_user = null, driver_name = null, driver_phone = null, trip_mode = null, share_of = null where id = p_id;
    perform private.veh_log(p_id, 'revise', v_note); perform private.veh_notify(array[x.requester_id], 'ส่งกลับแก้ไข', p_id, 'veh-revise'); v_to := 'needs_revision';

  elsif p_action = 'cancel' then
    if x.status in ('done', 'rejected', 'cancelled', 'returned') then raise exception 'คำขอนี้ปิดแล้ว'; end if;
    if x.requester_id <> auth.uid() then
      if not (private.veh_admin() or private.veh_has('officer')) then raise exception 'ยกเลิกได้เฉพาะผู้ขอหรืองานยานพาหนะ' using errcode = '42501'; end if;
      if char_length(coalesce(v_note, '')) < 3 then raise exception 'ระบุเหตุผลที่ยกเลิก'; end if;
    end if;
    delete from public.veh_holds where request_id = p_id;
    update public.veh_requests set status = 'cancelled', cancel_note = v_note where id = p_id;
    perform private.veh_log(p_id, 'cancel', v_note);
    if x.status <> 'draft' then perform private.veh_notify(array[x.requester_id, x.head_id, x.driver_user] || case when x.status in ('pending_deputy', 'pending_director', 'approved')
      then private.veh_people('officer') || private.veh_people('deputy') else '{}'::uuid[] end, 'ยกเลิกคำขอใช้รถ', p_id, 'veh-cancel'); end if;
    v_to := 'cancelled';

  elsif p_action = 'return' then
    -- hand the vehicle back: mileage, fuel, key, clean (owner: the pickup has no regular driver)
    if not (x.requester_id = auth.uid() or x.driver_user = auth.uid() or private.veh_has('officer') or private.veh_admin()) then raise exception 'บันทึกคืนรถได้เฉพาะผู้ขอ ผู้ขับ หรืองานยานพาหนะ' using errcode = '42501'; end if;
    if x.status <> 'approved' or x.mode not in ('school', 'shared') then raise exception 'บันทึกคืนรถได้เมื่อได้รับอนุญาตใช้รถโรงเรียน'; end if;
    if now() < x.starts_at then raise exception 'ยังไม่ถึงเวลาเดินทาง'; end if;
    if coalesce(p ->> 'fuel_level', '') not in ('full', '3q', 'half', '1q', 'low') then raise exception 'เลือกระดับน้ำมันตอนคืนรถ'; end if;
    if coalesce(p ->> 'odometer', '') !~ '^[0-9]{1,7}$' then raise exception 'กรอกเลขไมล์ตอนคืนรถ'; end if;
    if nullif(p ->> 'fuel_liters', '') is not null and (p ->> 'fuel_liters') !~ '^[0-9]{1,4}(\.[0-9]{1,2})?$' then raise exception 'จำนวนลิตรไม่ถูกต้อง'; end if;
    if nullif(p ->> 'fuel_baht', '') is not null and (p ->> 'fuel_baht') !~ '^[0-9]{1,6}(\.[0-9]{1,2})?$' then raise exception 'จำนวนเงินไม่ถูกต้อง'; end if;
    if nullif(p ->> 'receipt', '') is not null and not private.veh_file_mine(p_id, p ->> 'receipt', 'fuel') then raise exception 'ไม่พบรูปใบเสร็จที่อัปโหลด'; end if;
    if not coalesce((p ->> 'key_returned')::boolean, false) then raise exception 'คืนกุญแจที่ฝ่ายบริหารทั่วไปก่อนบันทึก'; end if;
    update public.veh_requests set status = 'returned', returned_at = now(), return_by = private.veh_actor(), odometer_in = (p ->> 'odometer')::int, fuel_level = p ->> 'fuel_level',
      fuel_liters = nullif(p ->> 'fuel_liters', '')::numeric, fuel_baht = nullif(p ->> 'fuel_baht', '')::numeric, fuel_receipt = nullif(p ->> 'receipt', ''),
      key_returned = true, clean_ok = coalesce((p ->> 'clean_ok')::boolean, false), return_note = v_note where id = p_id;
    update public.veh_vehicles set fuel_level = p ->> 'fuel_level', odometer = greatest(coalesce(odometer, 0), (p ->> 'odometer')::int), last_return_at = now(), updated_at = now()
      where id = x.vehicle_id and x.share_of is null;
    perform private.veh_log(p_id, 'return', v_note);
    perform private.veh_notify(private.veh_people('officer'), 'คืนรถแล้ว รอตรวจรับ', p_id, 'veh-return'); v_to := 'returned';

  elsif p_action = 'return_ok' then
    if not (private.veh_has('officer') or private.veh_admin()) then raise exception 'เฉพาะงานยานพาหนะ' using errcode = '42501'; end if;
    if x.status not in ('returned', 'approved') then raise exception 'ยังไม่มีการคืนรถ'; end if;
    if x.status = 'approved' and x.mode in ('school', 'shared') then raise exception 'ให้ผู้ใช้รถบันทึกคืนรถก่อน'; end if;
    update public.veh_requests set status = 'done', return_ok_at = now(), return_ok_name = private.veh_actor() where id = p_id;
    perform private.veh_log(p_id, 'return_ok', v_note); v_to := 'done';
  else raise exception 'คำสั่งไม่ถูกต้อง';
  end if;
  return jsonb_build_object('status', v_to);
end $$;

-- ---------- lists for the page ----------
-- heads for the request form (every staff member): id, name, label
create or replace function public.veh_heads() returns table (id uuid, name text, label text) language plpgsql stable security definer set search_path to '' as $$
begin
  if not coalesce(private.is_staff(), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select r.user_id, coalesce(nullif(p.name, ''), p.email), r.label from public.veh_roles r join public.profiles p on p.id = r.user_id
    where r.role = 'head' and p.role not in ('pending', 'parent', 'security') order by coalesce(r.label, ''), p.name;
end $$;
-- staff names (officer / admin only): the pickup driver picker and the roles page
create or replace function public.veh_staff() returns table (id uuid, name text, email text) language plpgsql stable security definer set search_path to '' as $$
begin
  if not (private.veh_has('officer') or private.veh_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select p.id, coalesce(nullif(p.name, ''), p.email), case when private.veh_admin() then p.email end from public.profiles p
    where p.role not in ('pending', 'parent', 'security', 'none') order by 2;
end $$;
-- the queue for every staff member: vehicle, time, place, status only (no names)
create or replace function public.veh_calendar(p_from date, p_to date) returns table (id uuid, vehicle_id uuid, starts_at timestamptz, ends_at timestamptz,
  destination text, status text, mode text, share_of uuid, people int, mine boolean, submitted_at timestamptz) language plpgsql stable security definer set search_path to '' as $$
begin
  if not coalesce(private.is_staff(), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 62 วัน)'; end if;
  return query select r.id, r.vehicle_id, r.starts_at, r.ends_at, left(r.destination, 60), r.status, r.mode, r.share_of, coalesce(r.staff_n, 0) + coalesce(r.student_n, 0),
      r.requester_id = auth.uid(), r.submitted_at
    from public.veh_requests r
    where r.status in ('pending_head', 'pending_officer', 'pending_deputy', 'pending_director', 'approved', 'returned', 'done')
      and tstzrange(r.starts_at, r.ends_at) && tstzrange((p_from::timestamp) at time zone 'Asia/Bangkok', ((p_to + 1)::timestamp) at time zone 'Asia/Bangkok', '[)')
    order by r.starts_at, r.submitted_at;
end $$;

-- ---------- admin ----------
create or replace function public.veh_admin_vehicle(p jsonb) returns uuid language plpgsql security definer set search_path to '' as $$
declare v_id uuid;
begin
  if not private.veh_admin() then raise exception 'เฉพาะผู้ดูแล' using errcode = '42501'; end if;
  if char_length(trim(coalesce(p ->> 'plate', ''))) < 2 or char_length(trim(coalesce(p ->> 'kind', ''))) < 2 then raise exception 'กรอกทะเบียนและประเภทรถ'; end if;
  if coalesce(p ->> 'seats', '') !~ '^[0-9]{1,2}$' or (p ->> 'seats')::int not between 1 and 60 then raise exception 'ที่นั่ง 1–60'; end if;
  if nullif(p ->> 'driver_phone', '') is not null and (p ->> 'driver_phone') !~ '^0[0-9]{9}$' then raise exception 'เบอร์โทร 10 หลัก'; end if;
  v_id := private.as_uuid(p ->> 'id');
  if v_id is null then
    insert into public.veh_vehicles (plate, kind, seats, has_driver, driver_name, driver_phone, active, sort, note)
    values (left(trim(p ->> 'plate'), 40), left(trim(p ->> 'kind'), 60), (p ->> 'seats')::int, coalesce((p ->> 'has_driver')::boolean, true),
      left(nullif(trim(p ->> 'driver_name'), ''), 100), nullif(p ->> 'driver_phone', ''), coalesce((p ->> 'active')::boolean, true), coalesce(nullif(p ->> 'sort', '')::int, 0),
      left(nullif(trim(p ->> 'note'), ''), 500)) returning id into v_id;
  else
    update public.veh_vehicles set plate = left(trim(p ->> 'plate'), 40), kind = left(trim(p ->> 'kind'), 60), seats = (p ->> 'seats')::int,
      has_driver = coalesce((p ->> 'has_driver')::boolean, true), driver_name = left(nullif(trim(p ->> 'driver_name'), ''), 100), driver_phone = nullif(p ->> 'driver_phone', ''),
      active = coalesce((p ->> 'active')::boolean, true), sort = coalesce(nullif(p ->> 'sort', '')::int, 0), note = left(nullif(trim(p ->> 'note'), ''), 500),
      fuel_level = coalesce(nullif(p ->> 'fuel_level', ''), fuel_level), updated_at = now() where id = v_id;
    if not found then raise exception 'ไม่พบรถ'; end if;
  end if;
  return v_id;
end $$;
create or replace function public.veh_admin_roles(p_user uuid, p_roles jsonb) returns text language plpgsql security definer set search_path to '' as $$
declare e jsonb;
begin
  if not private.veh_admin() then raise exception 'เฉพาะผู้ดูแล' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user and p.role not in ('pending', 'parent', 'security', 'none')) then raise exception 'เลือกได้เฉพาะบุคลากร'; end if;
  if jsonb_typeof(p_roles) <> 'array' or jsonb_array_length(p_roles) > 5 then raise exception 'รายการสิทธิ์ไม่ถูกต้อง'; end if;
  for e in select * from jsonb_array_elements(p_roles) loop
    if coalesce(e ->> 'role', '') not in ('head', 'officer', 'deputy', 'director', 'admin') then raise exception 'บทบาทไม่ถูกต้อง'; end if;
    if char_length(coalesce(e ->> 'label', '')) > 120 then raise exception 'ชื่อตำแหน่งยาวเกินไป'; end if;
  end loop;
  delete from public.veh_roles where user_id = p_user;
  insert into public.veh_roles (user_id, role, label, by_name)
    select distinct on (e ->> 'role') p_user, e ->> 'role', left(nullif(trim(e ->> 'label'), ''), 120), private.veh_actor() from jsonb_array_elements(p_roles) e;
  return 'ok';
end $$;
create or replace function public.veh_admin_settings(p jsonb) returns text language plpgsql security definer set search_path to '' as $$
begin
  if not private.veh_admin() then raise exception 'เฉพาะผู้ดูแล' using errcode = '42501'; end if;
  if coalesce(p ->> 'min_days_ahead', '') !~ '^[0-9]{1,2}$' or coalesce(p ->> 'max_days_ahead', '') !~ '^[0-9]{1,3}$' or (p ->> 'min_days_ahead')::int > (p ->> 'max_days_ahead')::int
     or (p ->> 'max_days_ahead')::int not between 1 and 365 then raise exception 'จำนวนวันไม่ถูกต้อง'; end if;
  update public.veh_settings set value = jsonb_build_object('min_days_ahead', (p ->> 'min_days_ahead')::int, 'max_days_ahead', (p ->> 'max_days_ahead')::int, 'max_trip_days', 7),
    by_name = private.veh_actor(), updated_at = now() where key = 'rules';
  update public.veh_settings set value = jsonb_build_object('officer', left(coalesce(trim(p ->> 'officer'), ''), 100), 'deputy', left(coalesce(trim(p ->> 'deputy'), ''), 100),
    'director', left(coalesce(trim(p ->> 'director'), ''), 100)), by_name = private.veh_actor(), updated_at = now() where key = 'names';
  return 'ok';
end $$;

do $g$ declare f text; begin
  foreach f in array array['public.veh_save(jsonb)', 'public.veh_action(uuid,text,jsonb)', 'public.veh_heads()', 'public.veh_staff()', 'public.veh_calendar(date,date)',
    'public.veh_admin_vehicle(jsonb)', 'public.veh_admin_roles(uuid,jsonb)', 'public.veh_admin_settings(jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $g$;

-- ---------- Drive: ขอใช้รถ/<พ.ศ.>/<doc_no or ร่าง>/<doc_no>_<file> ----------
do $m$
declare d text := pg_get_functiondef('public.drive_sync_target(text,text)'::regprocedure);
  a text := E'\n  end if;\nend';
  ins text := E'\n  elsif p_bucket = ''veh-files'' then\n    select r.doc_no, r.year_be into c from public.veh_requests r where r.id::text = split_part(p_path, ''/'', 1);\n    if not found then return; end if;\n'
    || E'    return query select ''ขอใช้รถ'', coalesce(c.year_be, extract(year from now())::int + 543)::text, coalesce(c.doc_no, ''ร่าง''),\n'
    || E'      coalesce(c.doc_no, substr(p_path, 1, 8)) || ''_'' || split_part(p_path, ''/'', 2), false;';
  d2 text := pg_get_functiondef('private.drive_retry_list(integer)'::regprocedure);
begin
  if position('''veh-files''' in d) = 0 then
    if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'drive_sync_target anchor not found once'; end if;
    execute replace(d, a, ins || a);
  end if;
  if position('''veh-files''' in d2) = 0 then
    if position('''svc-files'')' in d2) = 0 then raise exception 'drive_retry_list anchor missing'; end if;
    execute replace(d2, '''svc-files'')', '''svc-files'',''veh-files'')');
  end if;
end $m$;
