-- The request form follows the school's Google Form "แบบบันทึกแจ้งซ่อม งานอาคารสถานที่และงานสาธารณูปโภค" (owner, 8 Dec 2026:
-- "ปรับหน้าแจ้งซ่อมใหม่ ให้เป็น enum list เลือกรายการ และปรับไฟล์ pdf ที่ส่งออกมา ใช้ตามแบบฟอร์มที่แนบ").
-- New: the building / work head the request goes through (หัวหน้าอาคาร/งาน, a name from the form's list, printed on the form).
-- On submit the form's required answers are now required here too: building head, position, phone, department, building, room, ≥ 1 photo.
-- The lists themselves (positions, departments, buildings, heads) live in the page; the database checks presence and length only.
alter table public.repair_requests add column if not exists building_head text;
alter table public.repair_requests drop constraint if exists repair_requests_building_head_len;
alter table public.repair_requests add constraint repair_requests_building_head_len check (building_head is null or char_length(building_head) <= 100);

do $m$
declare v_src text; v_new text;
begin
  select pg_get_functiondef('public.repair_save(jsonb)'::regprocedure) into v_src;
  v_new := replace(v_src, $a$place = left(nullif(trim(p ->> 'place'), ''), 200),$a$,
    $a$place = left(nullif(trim(p ->> 'place'), ''), 200), building_head = left(nullif(trim(p ->> 'building_head'), ''), 100),$a$);
  if v_new = v_src then raise exception 'repair_save: update line not found'; end if;
  v_src := v_new;
  v_new := replace(v_src, $a$if char_length(trim(coalesce(p ->> 'symptom', ''))) < 3 then raise exception 'กรอกอาการที่ต้องแก้ไข'; end if;$a$,
    $a$if char_length(trim(coalesce(p ->> 'symptom', ''))) < 3 then raise exception 'กรอกอาการที่ต้องแก้ไข'; end if;
    if nullif(trim(p ->> 'building_head'), '') is null then raise exception 'เลือกหัวหน้าอาคาร / งาน'; end if;
    if nullif(trim(p ->> 'position'), '') is null then raise exception 'เลือกตำแหน่ง'; end if;
    if nullif(p ->> 'phone', '') is null then raise exception 'กรอกเบอร์โทรศัพท์มือถือ'; end if;
    if nullif(trim(p ->> 'department'), '') is null then raise exception 'เลือกฝ่ายบริหาร / กลุ่มสาระฯ / งาน'; end if;
    if nullif(trim(p ->> 'building'), '') is null then raise exception 'เลือกอาคาร'; end if;
    if nullif(trim(p ->> 'room'), '') is null then raise exception 'กรอกหมายเลขห้อง (นอกอาคารเรียน กรอก 000)'; end if;
    if cardinality(v_photos) < 1 then raise exception 'แนบรูปภาพแจ้งซ่อมอย่างน้อย 1 รูป'; end if;$a$);
  if v_new = v_src then raise exception 'repair_save: submit check not found'; end if;
  execute v_new;
end $m$;
