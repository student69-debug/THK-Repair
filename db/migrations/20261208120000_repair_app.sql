-- THK-Repair phase 1: repair requests (design: THK-Repair/docs/specs/2026-12-08-thk-repair-design.md, user 8 Dec 2026).
-- Same project + accounts as Student Life. Roles in their own table (an array in profiles.app_access would break log_staff_profile's ::boolean cast).

create table public.repair_roles (
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('approver', 'technician', 'admin')),
  by_name text, at timestamptz not null default now(),
  primary key (user_id, role));
alter table public.repair_roles enable row level security;
grant select on public.repair_roles to authenticated;
create trigger zz_readonly_guard before insert or update or delete on public.repair_roles for each statement execute function private.readonly_guard();

create or replace function private.repair_has(p_role text) returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce(private.is_staff() and (private.is_admin()
    or exists (select 1 from public.repair_roles r where r.user_id = auth.uid() and (p_role is null or r.role = p_role))), false) $$;
revoke all on function private.repair_has(text) from public, anon;
grant execute on function private.repair_has(text) to authenticated;

create policy "own or admin read repair roles" on public.repair_roles for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));

create table public.repair_requests (
  id uuid primary key,
  doc_no text unique, category text not null check (category in ('AIR', 'ELEC', 'PLUMB', 'PLACE')), year_be int,
  status text not null default 'draft' check (status in ('draft', 'pending_approval', 'rejected', 'approved', 'assigned', 'in_progress', 'waiting_procurement', 'completed', 'cancelled')),
  requester_id uuid not null references public.profiles(id), requester_name text, position text, phone text check (phone is null or phone ~ '^0[0-9]{9}$'), department text,
  item text not null check (char_length(item) between 1 and 200), asset_no text check (char_length(asset_no) <= 60),
  building text check (char_length(building) <= 100), room text check (char_length(room) <= 100), place text check (char_length(place) <= 200),
  symptom text check (char_length(symptom) <= 2000), urgency text not null default 'normal' check (urgency in ('normal', 'urgent', 'emergency')),
  photos text[] not null default '{}' check (cardinality(photos) <= 5), requester_sign text, submitted_at timestamptz,
  approve_by uuid, approve_name text, approve_at timestamptz, approve_note text, approve_sign text, approve_sign_sha256 text,
  assign_to uuid references public.profiles(id), assign_name text, assign_at timestamptz, assign_by_name text,
  started_at timestamptz, wait_note text,
  work_note text, materials jsonb, cost numeric(12, 2) check (cost is null or cost between 0 and 10000000), result text check (result is null or result in ('fixed', 'partial', 'not_fixed')),
  after_photos text[] check (after_photos is null or cardinality(after_photos) <= 5), done_by uuid, done_name text, done_at timestamptz, done_sign text,
  cancel_note text, log jsonb not null default '[]',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index repair_requests_requester on public.repair_requests (requester_id);
create index repair_requests_assign on public.repair_requests (assign_to);
create index repair_requests_status on public.repair_requests (status, created_at desc);
alter table public.repair_requests enable row level security;
grant select on public.repair_requests to authenticated;
create trigger zz_readonly_guard before insert or update or delete on public.repair_requests for each statement execute function private.readonly_guard();
create policy "read own or repair staff" on public.repair_requests for select to authenticated
  using ((select coalesce(private.is_staff(), false)) and (requester_id = (select auth.uid()) or assign_to = (select auth.uid())
    or (select private.repair_has(null)) or (select private.my_role()) = 'executive'));

create table private.repair_counters (category text, year_be int, n int not null, primary key (category, year_be));
alter table private.repair_counters enable row level security;

create or replace function private.repair_log(p_action text, p_note text) returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_array(jsonb_build_object('at', now(), 'action', p_action, 'by', auth.uid(),
    'name', (select coalesce(nullif(pr.name, ''), pr.email) from public.profiles pr where pr.id = auth.uid()), 'note', p_note)) $$;

-- a stored file of this request, of this kind, uploaded by the caller
create or replace function private.repair_file_mine(p_id uuid, p_path text, p_kind text) returns boolean language sql stable security definer set search_path to '' as $$
  select p_path is not null and p_path like p_id::text || '/' || p_kind || '-%' and p_path !~ '\.\.'
    and exists (select 1 from storage.objects o where o.bucket_id = 'repair-files' and o.name = p_path and o.owner = auth.uid()) $$;

create or replace function private.repair_staff(p_role text) returns uuid[] language sql stable security definer set search_path to '' as $$
  select coalesce(nullif(array(select distinct r.user_id from public.repair_roles r join public.profiles p on p.id = r.user_id
    where r.role = p_role and p.role not in ('pending', 'parent', 'security')), '{}'),
    array(select p.id from public.profiles p where p.role = 'admin')) $$;

create or replace function public.repair_save(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_id uuid; x public.repair_requests; v_new boolean; v_name text; v_photos text[]; v_ph text; v_n int; v_y int; v_doc text; v_submit boolean := coalesce((p ->> 'submit')::boolean, false);
begin
  if not coalesce(private.is_staff(), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  begin v_id := (p ->> 'id')::uuid; exception when others then raise exception 'รหัสรายการไม่ถูกต้อง'; end;
  if v_id is null then raise exception 'รหัสรายการไม่ถูกต้อง'; end if;
  select * into x from public.repair_requests where id = v_id for update;
  v_new := not found;
  if not v_new and (x.requester_id <> auth.uid() or x.status <> 'draft') then raise exception 'แก้ไขได้เฉพาะร่างของตัวเอง'; end if;
  if (p ->> 'category') not in ('AIR', 'ELEC', 'PLUMB', 'PLACE') then raise exception 'เลือกประเภทงาน'; end if;
  if char_length(trim(coalesce(p ->> 'item', ''))) = 0 then raise exception 'กรอกรายการที่ต้องการซ่อม'; end if;
  if nullif(p ->> 'phone', '') is not null and (p ->> 'phone') !~ '^0[0-9]{9}$' then raise exception 'เบอร์โทร 10 หลัก ขึ้นต้นด้วย 0'; end if;
  if coalesce(p ->> 'urgency', 'normal') not in ('normal', 'urgent', 'emergency') then raise exception 'ความเร่งด่วนไม่ถูกต้อง'; end if;
  v_photos := array(select jsonb_array_elements_text(coalesce(p -> 'photos', '[]')));
  if cardinality(v_photos) > 5 then raise exception 'แนบรูปได้ไม่เกิน 5 รูป'; end if;
  foreach v_ph in array v_photos loop
    if not private.repair_file_mine(v_id, v_ph, 'photo') and not (v_ph = any (coalesce(x.photos, '{}'))) then raise exception 'รูปไม่ถูกต้อง'; end if;
  end loop;
  if (select count(*) from public.repair_requests where requester_id = auth.uid() and created_at > now() - interval '1 day') >= 30 and v_new then
    raise exception 'แจ้งซ่อมได้ไม่เกิน 30 รายการต่อวัน'; end if;
  select coalesce(nullif(pr.name, ''), pr.email) into v_name from public.profiles pr where pr.id = auth.uid();
  if v_new then
    insert into public.repair_requests (id, category, requester_id, requester_name, item, log) values (v_id, p ->> 'category', auth.uid(), v_name, left(trim(p ->> 'item'), 200), private.repair_log('draft', null));
  end if;
  update public.repair_requests set category = p ->> 'category', item = left(trim(p ->> 'item'), 200),
    position = left(nullif(trim(p ->> 'position'), ''), 100), phone = nullif(p ->> 'phone', ''), department = left(nullif(trim(p ->> 'department'), ''), 100),
    asset_no = left(nullif(trim(p ->> 'asset_no'), ''), 60), building = left(nullif(trim(p ->> 'building'), ''), 100), room = left(nullif(trim(p ->> 'room'), ''), 100),
    place = left(nullif(trim(p ->> 'place'), ''), 200), symptom = left(nullif(trim(p ->> 'symptom'), ''), 2000), urgency = coalesce(p ->> 'urgency', 'normal'),
    photos = v_photos, updated_at = now() where id = v_id;
  if v_submit then
    if char_length(trim(coalesce(p ->> 'symptom', ''))) < 3 then raise exception 'กรอกอาการที่ต้องแก้ไข'; end if;
    if coalesce(nullif(trim(p ->> 'building'), ''), nullif(trim(p ->> 'room'), ''), nullif(trim(p ->> 'place'), '')) is null then raise exception 'กรอกอาคาร ห้อง หรือบริเวณ'; end if;
    if not private.repair_file_mine(v_id, p ->> 'sign', 'sign-req') then raise exception 'ผู้ขอรับบริการต้องลงลายมือชื่อก่อนส่ง'; end if;
    v_y := extract(year from now() at time zone 'Asia/Bangkok')::int + 543;
    insert into private.repair_counters as c (category, year_be, n) values (p ->> 'category', v_y, 1)
      on conflict (category, year_be) do update set n = c.n + 1 returning n into v_n;
    v_doc := (p ->> 'category') || '-' || v_y || '-' || lpad(v_n::text, 4, '0');
    update public.repair_requests set status = 'pending_approval', doc_no = v_doc, year_be = v_y, requester_sign = p ->> 'sign', submitted_at = now(),
      log = log || private.repair_log('submit', null) where id = v_id;
    begin perform private.push_notify(private.repair_staff('approver'), 'แจ้งซ่อม: มีงานรออนุมัติ', v_doc, '#/repair', 'repair-pending');
    exception when others then null; end;
  end if;
  return jsonb_build_object('id', v_id, 'doc_no', v_doc, 'status', case when v_submit then 'pending_approval' else 'draft' end);
end $$;

create or replace function public.repair_action(p_id uuid, p_action text, p jsonb default '{}') returns text language plpgsql security definer set search_path to '' as $$
declare x public.repair_requests; v_note text := nullif(left(trim(coalesce(p ->> 'note', '')), 1000), ''); v_name text; v_to uuid; v_toname text; v_ph text; v_after text[]; v_mat jsonb; v_cost numeric;
begin
  if not coalesce(private.is_staff(), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into x from public.repair_requests where id = p_id for update;
  if not found then return 'not_found'; end if;
  select coalesce(nullif(pr.name, ''), pr.email) into v_name from public.profiles pr where pr.id = auth.uid();

  if p_action = 'cancel' then
    if x.requester_id = auth.uid() and x.status in ('draft', 'pending_approval') then null;
    elsif private.repair_has('admin') and x.status not in ('completed', 'cancelled') then
      if char_length(coalesce(v_note, '')) < 3 then raise exception 'ระบุเหตุผลที่ยกเลิก'; end if;
    else raise exception 'ยกเลิกรายการนี้ไม่ได้'; end if;
    update public.repair_requests set status = 'cancelled', cancel_note = v_note, updated_at = now(), log = log || private.repair_log('cancel', v_note) where id = p_id;
    if x.requester_id <> auth.uid() then begin perform private.push_notify(array[x.requester_id], 'แจ้งซ่อม: รายการถูกยกเลิก', coalesce(x.doc_no, ''), '#/repair', 'repair-cancel'); exception when others then null; end; end if;
    return 'ok';
  elsif p_action in ('approve', 'reject') then
    if not private.repair_has('approver') then raise exception 'forbidden' using errcode = '42501'; end if;
    if x.status <> 'pending_approval' then raise exception 'รายการนี้ไม่ได้รออนุมัติแล้ว (อาจมีผู้อนุมัติไปแล้ว)'; end if;
    if x.requester_id = auth.uid() then raise exception 'อนุมัติคำขอของตัวเองไม่ได้'; end if;
    if p_action = 'reject' then
      if char_length(coalesce(v_note, '')) < 3 then raise exception 'ระบุเหตุผลที่ไม่อนุมัติ'; end if;
      update public.repair_requests set status = 'rejected', approve_by = auth.uid(), approve_name = v_name, approve_at = now(), approve_note = v_note,
        updated_at = now(), log = log || private.repair_log('reject', v_note) where id = p_id;
      begin perform private.push_notify(array[x.requester_id], 'แจ้งซ่อม: ไม่อนุมัติ', x.doc_no || ' · ดูเหตุผล', '#/repair', 'repair-rejected'); exception when others then null; end;
      return 'ok';
    end if;
    if not private.repair_file_mine(p_id, p ->> 'sign', 'sign-ok') then raise exception 'ผู้อนุมัติต้องลงลายมือชื่อก่อน'; end if;
    if nullif(p ->> 'sha256', '') is not null and (p ->> 'sha256') !~ '^[0-9a-f]{64}$' then raise exception 'ค่า hash ไม่ถูกต้อง'; end if;
    update public.repair_requests set status = 'approved', approve_by = auth.uid(), approve_name = v_name, approve_at = now(), approve_note = v_note,
      approve_sign = p ->> 'sign', approve_sign_sha256 = nullif(p ->> 'sha256', ''), updated_at = now(), log = log || private.repair_log('approve', v_note) where id = p_id;
    begin perform private.push_notify(array[x.requester_id], 'แจ้งซ่อม: อนุมัติแล้ว', x.doc_no, '#/repair', 'repair-approved'); exception when others then null; end;
    if nullif(p ->> 'assign_to', '') is null then return 'ok'; end if;
    select * into x from public.repair_requests where id = p_id;
    p_action := 'assign';
  end if;

  if p_action = 'assign' then
    if not (private.repair_has('approver') or private.repair_has('admin')) then raise exception 'forbidden' using errcode = '42501'; end if;
    if x.status not in ('approved', 'assigned', 'in_progress', 'waiting_procurement') then raise exception 'มอบหมายได้เฉพาะงานที่อนุมัติแล้วและยังไม่เสร็จ'; end if;
    begin v_to := (p ->> 'assign_to')::uuid; exception when others then raise exception 'เลือกช่าง'; end;
    if not exists (select 1 from public.repair_roles r join public.profiles pr on pr.id = r.user_id where r.user_id = v_to and r.role = 'technician' and pr.role not in ('pending', 'parent', 'security')) then
      raise exception 'ผู้ที่เลือกไม่ได้เป็นช่าง'; end if;
    select coalesce(nullif(pr.name, ''), pr.email) into v_toname from public.profiles pr where pr.id = v_to;
    update public.repair_requests set status = case when x.status = 'approved' or x.assign_to is distinct from v_to then 'assigned' else x.status end,
      assign_to = v_to, assign_name = v_toname, assign_at = now(), assign_by_name = v_name, updated_at = now(), log = log || private.repair_log('assign', v_toname) where id = p_id;
    begin perform private.push_notify(array[v_to], 'แจ้งซ่อม: ได้รับมอบหมายงาน', x.doc_no || ' · ' || left(x.item, 60), '#/repair', 'repair-assigned'); exception when others then null; end;
    return 'ok';
  elsif p_action in ('start', 'wait', 'resume', 'done') then
    if x.assign_to is distinct from auth.uid() then raise exception 'เฉพาะช่างที่ได้รับมอบหมาย'; end if;
    if p_action = 'start' then
      if x.status <> 'assigned' then raise exception 'เริ่มงานได้เฉพาะงานที่มอบหมายแล้ว'; end if;
      update public.repair_requests set status = 'in_progress', started_at = coalesce(started_at, now()), updated_at = now(), log = log || private.repair_log('start', null) where id = p_id;
      begin perform private.push_notify(array[x.requester_id], 'แจ้งซ่อม: ช่างเริ่มดำเนินการ', x.doc_no, '#/repair', 'repair-started'); exception when others then null; end;
    elsif p_action = 'wait' then
      if x.status <> 'in_progress' then raise exception 'ตั้งรอจัดซื้อได้ระหว่างดำเนินการ'; end if;
      if char_length(coalesce(v_note, '')) < 3 then raise exception 'ระบุสิ่งที่รอ (เช่น อะไหล่ / จัดซื้อ)'; end if;
      update public.repair_requests set status = 'waiting_procurement', wait_note = v_note, updated_at = now(), log = log || private.repair_log('wait', v_note) where id = p_id;
      begin perform private.push_notify(array[x.requester_id], 'แจ้งซ่อม: รอจัดซื้อ / รออะไหล่', x.doc_no, '#/repair', 'repair-waiting'); exception when others then null; end;
    elsif p_action = 'resume' then
      if x.status <> 'waiting_procurement' then raise exception 'งานนี้ไม่ได้รอจัดซื้อ'; end if;
      update public.repair_requests set status = 'in_progress', updated_at = now(), log = log || private.repair_log('resume', v_note) where id = p_id;
    else
      if x.status not in ('in_progress', 'waiting_procurement') then raise exception 'บันทึกผลได้เฉพาะงานที่กำลังดำเนินการ'; end if;
      if char_length(trim(coalesce(p ->> 'work_note', ''))) < 3 then raise exception 'กรอกรายละเอียดการดำเนินงาน'; end if;
      if coalesce(p ->> 'result', '') not in ('fixed', 'partial', 'not_fixed') then raise exception 'เลือกผลการซ่อม'; end if;
      v_mat := coalesce(p -> 'materials', '[]');
      if jsonb_typeof(v_mat) <> 'array' or jsonb_array_length(v_mat) > 50 or exists (select 1 from jsonb_array_elements(v_mat) m
        where jsonb_typeof(m) <> 'object' or char_length(coalesce(m ->> 'name', '')) not between 1 and 100 or char_length(coalesce(m ->> 'unit', '')) > 20
          or coalesce(m ->> 'qty', '0') !~ '^[0-9]{1,7}(\.[0-9]{1,2})?$' or coalesce(m ->> 'cost', '0') !~ '^[0-9]{1,9}(\.[0-9]{1,2})?$') then
        raise exception 'รายการวัสดุไม่ถูกต้อง'; end if;
      v_mat := (select coalesce(jsonb_agg(jsonb_build_object('name', m ->> 'name', 'qty', coalesce(m ->> 'qty', '0')::numeric, 'unit', coalesce(m ->> 'unit', ''), 'cost', coalesce(m ->> 'cost', '0')::numeric)), '[]') from jsonb_array_elements(v_mat) m);
      if nullif(p ->> 'cost', '') is not null and (p ->> 'cost') !~ '^[0-9]{1,8}(\.[0-9]{1,2})?$' then raise exception 'ค่าใช้จ่ายไม่ถูกต้อง'; end if;
      v_cost := nullif(p ->> 'cost', '')::numeric;
      v_after := array(select jsonb_array_elements_text(coalesce(p -> 'after_photos', '[]')));
      if cardinality(v_after) > 5 then raise exception 'แนบรูปได้ไม่เกิน 5 รูป'; end if;
      foreach v_ph in array v_after loop if not private.repair_file_mine(p_id, v_ph, 'after') then raise exception 'รูปไม่ถูกต้อง'; end if; end loop;
      if not private.repair_file_mine(p_id, p ->> 'sign', 'sign-done') then raise exception 'ผู้ปฏิบัติงานต้องลงลายมือชื่อ'; end if;
      update public.repair_requests set status = 'completed', work_note = left(trim(p ->> 'work_note'), 2000), materials = v_mat, cost = v_cost, result = p ->> 'result',
        after_photos = v_after, done_by = auth.uid(), done_name = v_name, done_at = now(), done_sign = p ->> 'sign', updated_at = now(), log = log || private.repair_log('done', null) where id = p_id;
      begin perform private.push_notify(array[x.requester_id] || coalesce(array[x.approve_by], '{}'), 'แจ้งซ่อม: ซ่อมเสร็จแล้ว', x.doc_no, '#/repair', 'repair-done'); exception when others then null; end;
    end if;
    return 'ok';
  end if;
  raise exception 'unknown action' using errcode = '22023';
end $$;

-- people holding a repair role (assign picker / role page): repair staff only
create or replace function public.repair_people() returns table (id uuid, name text, roles text[]) language sql stable security definer set search_path to '' as $$
  select p.id, coalesce(nullif(p.name, ''), p.email), array_agg(r.role order by r.role)
    from public.repair_roles r join public.profiles p on p.id = r.user_id
   where private.repair_has(null) and p.role not in ('pending', 'parent', 'security')
   group by p.id, p.name, p.email order by 2 $$;

create or replace function public.repair_set_roles(p_user uuid, p_roles text[]) returns text language plpgsql security definer set search_path to '' as $$
declare v_who text; v_by text;
begin
  if not coalesce(private.is_admin(), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  if exists (select 1 from unnest(coalesce(p_roles, '{}')) r where r not in ('approver', 'technician', 'admin')) then raise exception 'บทบาทไม่ถูกต้อง'; end if;
  select trim(coalesce(p.name, '') || ' · ' || coalesce(p.email, '')) into v_who from public.profiles p where p.id = p_user and p.role not in ('pending', 'parent', 'security');
  if v_who is null then raise exception 'ไม่พบบัญชีครู / บุคลากรนี้'; end if;
  select coalesce(nullif(p.name, ''), p.email) into v_by from public.profiles p where p.id = auth.uid();
  delete from public.repair_roles where user_id = p_user and not (role = any (coalesce(p_roles, '{}')));
  insert into public.repair_roles (user_id, role, by_name) select p_user, r, v_by from unnest(coalesce(p_roles, '{}')) r on conflict do nothing;
  insert into public.registry_history (student_id, action, detail, by_name) values (null, 'สิทธิ์ระบบแจ้งซ่อม',
    v_who || ' · ' || coalesce(nullif(array_to_string(array(select case r when 'approver' then 'ผู้อนุมัติ' when 'technician' then 'ช่าง' else 'ผู้ดูแลระบบแจ้งซ่อม' end from unnest(p_roles) r), ', '), ''), 'ไม่มีบทบาท'), v_by);
  return 'ok';
end $$;

revoke all on function public.repair_save(jsonb), public.repair_action(uuid, text, jsonb), public.repair_people(), public.repair_set_roles(uuid, text[]) from public, anon;
grant execute on function public.repair_save(jsonb), public.repair_action(uuid, text, jsonb), public.repair_people(), public.repair_set_roles(uuid, text[]) to authenticated;
revoke all on function private.repair_log(text, text), private.repair_file_mine(uuid, text, text), private.repair_staff(text) from public, anon, authenticated;

-- files: private bucket, read = may read the request (its RLS), upload by step
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('repair-files', 'repair-files', false, 5242880, array['image/jpeg']);

create or replace function private.repair_upload_ok(p_name text) returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce((
    select case
      when split_part(p_name, '/', 2) ~ '^(photo|sign-req)-[0-9a-z-]+\.jpg$' then
        (r.id is null and (select count(*) from storage.objects o where o.bucket_id = 'repair-files' and o.owner = auth.uid() and o.created_at > now() - interval '1 day') < 60)
        or (r.requester_id = auth.uid() and r.status = 'draft')
      when split_part(p_name, '/', 2) ~ '^sign-ok-[0-9a-z-]+\.jpg$' then r.status = 'pending_approval' and private.repair_has('approver') and r.requester_id <> auth.uid()
      when split_part(p_name, '/', 2) ~ '^(after|sign-done)-[0-9a-z-]+\.jpg$' then r.assign_to = auth.uid() and r.status in ('assigned', 'in_progress', 'waiting_procurement')
      else false end
    from (select 1) d left join public.repair_requests r on r.id = private.as_uuid(split_part(p_name, '/', 1))
    where private.is_staff() and private.as_uuid(split_part(p_name, '/', 1)) is not null and p_name !~ '\.\.' and array_length(string_to_array(p_name, '/'), 1) = 2), false) $$;
revoke all on function private.repair_upload_ok(text) from public, anon;
grant execute on function private.repair_upload_ok(text) to authenticated;

create policy "repair files read" on storage.objects for select to authenticated
  using (bucket_id = 'repair-files' and (exists (select 1 from public.repair_requests r where r.id = private.as_uuid(split_part(name, '/', 1)))
    or owner = (select auth.uid())));
create policy "repair files upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'repair-files' and private.repair_upload_ok(name));

-- Drive: แจ้งซ่อม/<พ.ศ.>/<doc_no or ร่าง>/<doc_no>_<kind>_<n>.jpg
do $m$
declare d text := pg_get_functiondef('public.drive_sync_target(text,text)'::regprocedure);
  a text := E'\n  end if;\nend';
  ins text := E'\n  elsif p_bucket = ''repair-files'' then\n    select r.doc_no, r.year_be into c from public.repair_requests r where r.id::text = split_part(p_path, ''/'', 1);\n    if not found then return; end if;\n'
    || E'    return query select ''แจ้งซ่อม'', coalesce(c.year_be, extract(year from now())::int + 543)::text, coalesce(c.doc_no, ''ร่าง''),\n'
    || E'      coalesce(c.doc_no, substr(p_path, 1, 8)) || ''_'' || split_part(split_part(p_path, ''/'', 2), ''-'', 1) || ''_'', true;';
  d2 text := pg_get_functiondef('private.drive_retry_list(integer)'::regprocedure);
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'drive_sync_target anchor not found once'; end if;
  execute replace(d, a, ins || a);
  if position('''behavior-tasks'')' in d2) = 0 then raise exception 'drive_retry_list anchor missing'; end if;
  execute replace(d2, '''behavior-tasks'')', '''behavior-tasks'',''repair-files'')');
end $m$;
