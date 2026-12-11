-- Owner, 11 Dec 2026: "เมื่อไม่สามารถซ่อมได้ ต้องมีการจัดซื้อ-จ้าง หรือซื้ออะไหล่ อยากให้มีการเซ็นชื่ออิเล็กทรอนิกส์ของหัวหน้าอาคาร/งานด้วย
-- หากไม่มีการจัดซื้อจ้างไม่ต้องผ่านหัวหน้าอาคาร".
-- New repair role 'bhead' (หัวหน้าอาคาร/งาน). When a job goes to จัดซื้อ-จ้าง, the building head named on the request (building_head) signs on screen:
-- เห็นชอบ (the job stays in จัดซื้อ-จ้าง; recording the result is allowed only after this) or ไม่เห็นชอบ (reason; back to the technician).
-- Who may sign: a repair admin (aal2), or a bhead whose name matches the request's building head (titles, the "(อ.x)" part and spaces ignored);
-- when no bhead account matches that head (e.g. "งานสาธารณูปโภค (ส่วนกลาง)"), any bhead.
-- Also fixed: an approver who records the result of a procurement job could not upload the after photos / signature (storage policy).

alter table public.repair_roles drop constraint repair_roles_role_check;
alter table public.repair_roles add constraint repair_roles_role_check check (role = any (array['approver', 'technician', 'admin', 'storekeeper', 'bhead']));

alter table public.repair_requests
  add column if not exists proc_head_by uuid,
  add column if not exists proc_head_name text,
  add column if not exists proc_head_at timestamptz,
  add column if not exists proc_head_sign text,
  add column if not exists proc_head_ok boolean,
  add column if not exists proc_head_note text;
alter table public.repair_requests add constraint repair_requests_proc_head_sign_check
  check (proc_head_sign is null or proc_head_sign like id::text || '/sign-head-%');
alter table public.repair_requests add constraint repair_requests_proc_head_note_check
  check (proc_head_note is null or char_length(proc_head_note) <= 1000);

create or replace function private.repair_name_key(p text)
 returns text language sql immutable set search_path to ''
as $f$
  select regexp_replace(
           regexp_replace(
             regexp_replace(coalesce(p, ''), '\(.*$', ''),
             '^\s*(ว่าที่\s*ร\.?\s*ต\.?\s*(หญิง)?\s*|ดร\.\s*|นางสาว|นาง|นาย|น\.ส\.)', ''),
           '[\s​]+', '', 'g') $f$;

-- the bhead accounts for a request's building head (by name; all bheads when none matches)
create or replace function private.repair_bheads(p_head text)
 returns uuid[] language sql stable security definer set search_path to ''
as $f$
  with h as (select r.user_id, private.repair_name_key(coalesce(nullif(p.name, ''), p.email)) k
               from public.repair_roles r join public.profiles p on p.id = r.user_id
              where r.role = 'bhead' and p.role not in ('pending', 'parent', 'security', 'none')),
       m as (select user_id from h where k <> '' and k = private.repair_name_key(p_head))
  select coalesce(case when exists (select 1 from m) then array(select user_id from m) else array(select user_id from h) end, '{}') $f$;

create or replace function private.repair_head_can(p_head text)
 returns boolean language sql stable security definer set search_path to ''
as $f$
  select coalesce(private.is_staff(), false)
     and (private.repair_has('admin') or auth.uid() = any (private.repair_bheads(p_head))) $f$;

revoke all on function private.repair_name_key(text), private.repair_bheads(text), private.repair_head_can(text) from public, anon;
grant execute on function private.repair_head_can(text) to authenticated;

-- uploads: + sign-head (the head, while the job waits for their decision); after / sign-done also for an approver in จัดซื้อ-จ้าง
create or replace function private.repair_upload_ok(p_name text)
 returns boolean language sql stable security definer set search_path to ''
as $function$
  select coalesce((
    select case
      when split_part(p_name, '/', 2) ~ '^(photo|sign-req)-[0-9a-z-]+\.jpg$' then
        (r.id is null and (select count(*) from storage.objects o where o.bucket_id = 'repair-files' and o.owner = auth.uid() and o.created_at > now() - interval '1 day') < 60)
        or (r.requester_id = auth.uid() and r.status = 'draft')
      when split_part(p_name, '/', 2) ~ '^sign-ok-[0-9a-z-]+\.jpg$' then r.status = 'pending_approval' and private.repair_has('approver')
        and (r.requester_id <> auth.uid() or exists (select 1 from public.repair_roles x where x.user_id = auth.uid() and x.role = 'admin'))
      when split_part(p_name, '/', 2) ~ '^(after|sign-done)-[0-9a-z-]+\.jpg$' then
        (r.assign_to = auth.uid() and r.status in ('assigned', 'in_progress', 'waiting_procurement'))
        or (r.status = 'waiting_procurement' and private.repair_has('approver'))
      when split_part(p_name, '/', 2) ~ '^sign-head-[0-9a-z-]+\.jpg$' then
        r.status = 'waiting_procurement' and r.proc_head_at is null and private.repair_head_can(r.building_head)
      else false end
    from (select 1) d left join public.repair_requests r on r.id = private.as_uuid(split_part(p_name, '/', 1))
    where private.is_staff() and private.as_uuid(split_part(p_name, '/', 1)) is not null and p_name !~ '\.\.' and array_length(string_to_array(p_name, '/'), 1) = 2), false) $function$;

-- repair_set_roles: accept + label bhead
do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.repair_set_roles(uuid, text[])'::regprocedure);
  n := replace(d, $$not in ('approver', 'technician', 'admin', 'storekeeper')$$, $$not in ('approver', 'technician', 'admin', 'storekeeper', 'bhead')$$);
  n := replace(n, $$when 'storekeeper' then 'เจ้าหน้าที่พัสดุ'$$, $$when 'storekeeper' then 'เจ้าหน้าที่พัสดุ' when 'bhead' then 'หัวหน้าอาคาร/งาน'$$);
  if n = d or position('bhead' in n) = 0 then raise exception 'repair_set_roles not patched'; end if;
  execute n;
end $m$;

-- repair_action: wait resets the head's decision + tells the head; new action proc_head; done from จัดซื้อ-จ้าง needs the head's approval
do $m$
declare d text; n text; o text;
begin
  d := pg_get_functiondef('public.repair_action(uuid, text, jsonb)'::regprocedure);
  n := d;
  o := n; n := replace(n, $$status = 'waiting_procurement', wait_note = v_note,$$,
    $$status = 'waiting_procurement', wait_note = v_note, proc_head_by = null, proc_head_name = null, proc_head_at = null, proc_head_sign = null, proc_head_ok = null, proc_head_note = null,$$);
  if n = o then raise exception 'patch A failed'; end if;
  o := n; n := replace(n, $$'repair-procure'); exception when others then null; end;$$,
    $$'repair-procure'); exception when others then null; end;
      begin perform private.push_notify(coalesce(nullif(private.repair_bheads(x.building_head), '{}'), private.repair_staff('admin')), 'แจ้งซ่อม: รอหัวหน้าอาคาร/งานลงนามจัดซื้อ-จ้าง', x.doc_no || ' · ' || left(v_note, 80), '#/repair/r/' || p_id, 'repair-proc-head'); exception when others then null; end;$$);
  if n = o then raise exception 'patch B failed'; end if;
  o := n; n := replace(n, $$then raise exception 'บันทึกผลได้เฉพาะงานที่กำลังดำเนินการ'; end if;$$,
    $$then raise exception 'บันทึกผลได้เฉพาะงานที่กำลังดำเนินการ'; end if;
      if x.status = 'waiting_procurement' and x.proc_head_ok is not true then raise exception 'รอหัวหน้าอาคาร/งานลงนามเห็นชอบการจัดซื้อ-จ้างก่อน'; end if;$$);
  if n = o then raise exception 'patch C failed'; end if;
  o := n; n := replace(n, $$  elsif p_action in ('start', 'wait', 'resume', 'done') then$$,
    $$  elsif p_action = 'proc_head' then
    if x.status <> 'waiting_procurement' or x.proc_head_at is not null then raise exception 'รายการนี้ไม่ได้รอหัวหน้าอาคาร/งานลงนาม'; end if;
    if not private.repair_head_can(x.building_head) then raise exception 'เฉพาะหัวหน้าอาคาร/งานของรายการนี้' using errcode = '42501'; end if;
    if jsonb_typeof(p -> 'ok') <> 'boolean' then raise exception 'เลือกเห็นชอบ / ไม่เห็นชอบ'; end if;
    if not private.repair_file_mine(p_id, p ->> 'sign', 'sign-head') then raise exception 'หัวหน้าอาคาร/งานต้องลงลายมือชื่อ'; end if;
    if (p ->> 'ok')::boolean then
      update public.repair_requests set proc_head_ok = true, proc_head_by = auth.uid(), proc_head_name = v_name, proc_head_at = now(), proc_head_sign = p ->> 'sign',
        proc_head_note = v_note, updated_at = now(), log = log || private.repair_log('proc_head_ok', v_note) where id = p_id;
      begin perform private.push_notify(array(select distinct u from unnest(array[x.requester_id, x.assign_to] || private.repair_staff('approver')) u where u is not null and u is distinct from auth.uid()),
        'แจ้งซ่อม: หัวหน้าอาคาร/งานเห็นชอบจัดซื้อ-จ้าง', x.doc_no, '#/repair/r/' || p_id, 'repair-proc-ok'); exception when others then null; end;
    else
      if char_length(coalesce(v_note, '')) < 3 then raise exception 'ระบุเหตุผลที่ไม่เห็นชอบ'; end if;
      update public.repair_requests set status = 'in_progress', proc_head_ok = false, proc_head_by = auth.uid(), proc_head_name = v_name, proc_head_at = now(),
        proc_head_sign = p ->> 'sign', proc_head_note = v_note, updated_at = now(), log = log || private.repair_log('proc_head_no', v_note) where id = p_id;
      begin perform private.push_notify(array(select distinct u from unnest(array[x.requester_id, x.assign_to] || private.repair_staff('approver')) u where u is not null and u is distinct from auth.uid()),
        'แจ้งซ่อม: หัวหน้าอาคาร/งานไม่เห็นชอบจัดซื้อ-จ้าง', x.doc_no || ' · ' || left(v_note, 80), '#/repair/r/' || p_id, 'repair-proc-no'); exception when others then null; end;
    end if;
    return 'ok';
  elsif p_action in ('start', 'wait', 'resume', 'done') then$$);
  if n = o then raise exception 'patch D failed'; end if;
  execute n;
end $m$;
