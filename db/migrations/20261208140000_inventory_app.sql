-- THK-Repair phase 2: คลังพัสดุ (design: docs/specs/2026-12-08-thk-inventory-design.md, owner's answers 8 Dec 2026:
-- materials / spare parts only, technicians withdraw by themselves for their own assigned job, Excel import of the current stock).
-- Stock moves only through inv_move / inv_import (definer, row-locked); nothing is ever deleted (items are switched off).

-- 1) new repair role: storekeeper (เจ้าหน้าที่พัสดุ)
do $m$
declare c text;
begin
  select conname into c from pg_constraint where conrelid = 'public.repair_roles'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%approver%';
  if c is null then raise exception 'repair_roles role check not found'; end if;
  execute format('alter table public.repair_roles drop constraint %I', c);
end $m$;
alter table public.repair_roles add constraint repair_roles_role_check check (role in ('approver', 'technician', 'admin', 'storekeeper'));

create or replace function public.repair_set_roles(p_user uuid, p_roles text[]) returns text language plpgsql security definer set search_path to '' as $$
declare v_who text; v_by text;
begin
  if not coalesce(private.is_admin(), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  if exists (select 1 from unnest(coalesce(p_roles, '{}')) r where r not in ('approver', 'technician', 'admin', 'storekeeper')) then raise exception 'บทบาทไม่ถูกต้อง'; end if;
  select trim(coalesce(p.name, '') || ' · ' || coalesce(p.email, '')) into v_who from public.profiles p where p.id = p_user and p.role not in ('pending', 'parent', 'security');
  if v_who is null then raise exception 'ไม่พบบัญชีครู / บุคลากรนี้'; end if;
  select coalesce(nullif(p.name, ''), p.email) into v_by from public.profiles p where p.id = auth.uid();
  delete from public.repair_roles where user_id = p_user and not (role = any (coalesce(p_roles, '{}')));
  insert into public.repair_roles (user_id, role, by_name) select p_user, r, v_by from unnest(coalesce(p_roles, '{}')) r on conflict do nothing;
  insert into public.registry_history (student_id, action, detail, by_name) values (null, 'สิทธิ์ระบบแจ้งซ่อม',
    v_who || ' · ' || coalesce(nullif(array_to_string(array(select case r when 'approver' then 'ผู้อนุมัติ' when 'technician' then 'ช่าง'
      when 'storekeeper' then 'เจ้าหน้าที่พัสดุ' else 'ผู้ดูแลระบบแจ้งซ่อม' end from unnest(p_roles) r), ', '), ''), 'ไม่มีบทบาท'), v_by);
  return 'ok';
end $$;

-- storekeeper or repair admin (Student Life admins are repair admins)
create or replace function private.inv_keeper() returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce(private.repair_has('storekeeper') or private.repair_has('admin'), false) $$;
revoke all on function private.inv_keeper() from public, anon, authenticated;

-- 2) tables
create table public.inv_items (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null check (char_length(name) between 1 and 150),
  category text not null check (category in ('AIR', 'ELEC', 'PLUMB', 'PLACE', 'GEN')),
  unit text not null check (char_length(unit) between 1 and 20),
  place text check (char_length(place) <= 100),
  note text check (char_length(note) <= 500),
  min_qty numeric(12, 2) not null default 0 check (min_qty >= 0),
  qty numeric(12, 2) not null default 0 check (qty >= 0),
  avg_cost numeric(12, 2) not null default 0 check (avg_cost >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create unique index inv_items_name_unit on public.inv_items (lower(name), lower(unit));
create index inv_items_category on public.inv_items (category, name);

create table public.inv_moves (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.inv_items(id),
  kind text not null check (kind in ('in', 'out', 'return', 'adjust')),
  qty numeric(12, 2) not null,                 -- signed change of the stock
  unit_cost numeric(12, 2) not null default 0, -- receipt price, or the average cost at that moment
  qty_after numeric(12, 2) not null,
  request_id uuid references public.repair_requests(id),
  ref text check (char_length(ref) <= 100),
  note text check (char_length(note) <= 500),
  by_user uuid references public.profiles(id) on delete set null, by_name text,
  at timestamptz not null default now());
create index inv_moves_item on public.inv_moves (item_id, at desc);
create index inv_moves_request on public.inv_moves (request_id) where request_id is not null;
create index inv_moves_at on public.inv_moves (at desc);
create index inv_moves_by on public.inv_moves (by_user);

create table private.inv_counters (category text primary key, n int not null);
alter table private.inv_counters enable row level security;

alter table public.inv_items enable row level security;
alter table public.inv_moves enable row level security;
revoke all on public.inv_items, public.inv_moves from anon, authenticated;
grant select on public.inv_items, public.inv_moves to authenticated;
create trigger zz_readonly_guard before insert or update or delete on public.inv_items for each statement execute function private.readonly_guard();
create trigger zz_readonly_guard before insert or update or delete on public.inv_moves for each statement execute function private.readonly_guard();
-- read: anyone holding a repair role, Student Life admins, executives (read only). Ordinary staff: nothing.
create policy "repair staff read inv items" on public.inv_items for select to authenticated
  using ((select coalesce(private.is_staff(), false)) and ((select private.repair_has(null)) or (select private.my_role()) = 'executive'));
create policy "repair staff read inv moves" on public.inv_moves for select to authenticated
  using ((select coalesce(private.is_staff(), false)) and ((select private.repair_has(null)) or (select private.my_role()) = 'executive'));

-- 3) the one place where stock changes: lock the item, never below 0, moving average on receipts, log the move,
--    one notice when the item first drops to its minimum. Only called from the definer RPCs below.
create or replace function private.inv_apply(p_item uuid, p_kind text, p_delta numeric, p_cost numeric, p_req uuid, p_ref text, p_note text) returns numeric
language plpgsql security definer set search_path to '' as $$
declare x public.inv_items; v_after numeric; v_avg numeric; v_unit numeric; v_by text;
begin
  select * into x from public.inv_items where id = p_item for update;
  if not found then raise exception 'ไม่พบรายการพัสดุ'; end if;
  v_after := x.qty + p_delta;
  if v_after < 0 then raise exception 'จำนวนคงเหลือไม่พอ (เหลือ % %)', x.qty, x.unit; end if;
  v_avg := x.avg_cost; v_unit := x.avg_cost;
  if p_kind = 'in' then
    v_unit := coalesce(p_cost, 0);
    if v_after > 0 then v_avg := round((x.qty * x.avg_cost + p_delta * v_unit) / v_after, 2); end if;
  elsif p_kind = 'adjust' and p_cost is not null then
    v_unit := p_cost; v_avg := p_cost;
  end if;
  select coalesce(nullif(pr.name, ''), pr.email) into v_by from public.profiles pr where pr.id = auth.uid();
  update public.inv_items set qty = v_after, avg_cost = v_avg, updated_at = now() where id = p_item;
  insert into public.inv_moves (item_id, kind, qty, unit_cost, qty_after, request_id, ref, note, by_user, by_name)
    values (p_item, p_kind, p_delta, v_unit, v_after, p_req, p_ref, p_note, auth.uid(), v_by);
  if x.min_qty > 0 and x.qty > x.min_qty and v_after <= x.min_qty then
    begin perform private.push_notify(private.repair_staff('storekeeper'), 'คลังพัสดุ: พัสดุใกล้หมด', x.code || ' · ' || left(x.name, 60), '#/repair', 'inv-low');
    exception when others then null; end;
  end if;
  return v_after;
end $$;
revoke all on function private.inv_apply(uuid, text, numeric, numeric, uuid, text, text) from public, anon, authenticated;

-- a number written as text: up to 9 digits and 2 decimals
create or replace function private.inv_num(p text) returns numeric language sql immutable set search_path to '' as $$
  select case when p ~ '^[0-9]{1,9}(\.[0-9]{1,2})?$' then p::numeric end $$;
revoke all on function private.inv_num(text) from public, anon, authenticated;

-- 4) items: add / edit (storekeeper, repair admin). Quantity never changes here.
create or replace function public.inv_item_save(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_id uuid; v_code text; v_n int; v_cat text := coalesce(nullif(p ->> 'category', ''), 'GEN'); v_min numeric; v_found boolean;
begin
  if not coalesce(private.is_staff(), false) or not private.inv_keeper() then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_cat not in ('AIR', 'ELEC', 'PLUMB', 'PLACE', 'GEN') then raise exception 'ประเภทไม่ถูกต้อง'; end if;
  if char_length(trim(coalesce(p ->> 'name', ''))) not between 1 and 150 then raise exception 'กรอกชื่อพัสดุ (ไม่เกิน 150 ตัวอักษร)'; end if;
  if char_length(trim(coalesce(p ->> 'unit', ''))) not between 1 and 20 then raise exception 'กรอกหน่วยนับ (ไม่เกิน 20 ตัวอักษร)'; end if;
  v_min := coalesce(private.inv_num(nullif(p ->> 'min_qty', '')), case when nullif(p ->> 'min_qty', '') is null then 0 end);
  if v_min is null then raise exception 'จุดสั่งซื้อ (ขั้นต่ำ) เป็นตัวเลขเท่านั้น'; end if;
  begin
    if nullif(p ->> 'id', '') is null then
      insert into private.inv_counters as c (category, n) values (v_cat, 1) on conflict (category) do update set n = c.n + 1 returning n into v_n;
      v_code := v_cat || '-' || lpad(v_n::text, 4, '0');
      insert into public.inv_items (code, name, category, unit, place, note, min_qty)
        values (v_code, trim(p ->> 'name'), v_cat, trim(p ->> 'unit'), left(nullif(trim(p ->> 'place'), ''), 100), left(nullif(trim(p ->> 'note'), ''), 500), v_min)
        returning id into v_id;
    else
      begin v_id := (p ->> 'id')::uuid; exception when others then raise exception 'รหัสรายการไม่ถูกต้อง'; end;
      perform 1 from public.inv_items where id = v_id for update;
      v_found := found;
      if not v_found then raise exception 'ไม่พบรายการพัสดุ'; end if;
      update public.inv_items set name = trim(p ->> 'name'), category = v_cat, unit = trim(p ->> 'unit'), place = left(nullif(trim(p ->> 'place'), ''), 100),
        note = left(nullif(trim(p ->> 'note'), ''), 500), min_qty = v_min, active = coalesce((p ->> 'active')::boolean, true), updated_at = now()
        where id = v_id returning code into v_code;
    end if;
  exception when unique_violation then raise exception 'มีพัสดุชื่อนี้ หน่วยนี้อยู่แล้ว';
  end;
  return jsonb_build_object('id', v_id, 'code', v_code);
end $$;

-- 5) moves: in / adjust (storekeeper, admin), out / return for a repair job (its assigned technician, or storekeeper / admin),
--    out for general use (storekeeper / admin, reason required)
create or replace function public.inv_move(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_item uuid; v_kind text := p ->> 'kind'; v_q numeric; v_req uuid; v_status text; v_assign uuid; v_keeper boolean; v_cur numeric; v_used numeric; v_after numeric;
  v_note text := nullif(left(trim(coalesce(p ->> 'note', '')), 500), ''); v_ref text := nullif(left(trim(coalesce(p ->> 'ref', '')), 100), ''); v_cost numeric;
begin
  if not coalesce(private.is_staff(), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  v_keeper := private.inv_keeper();
  if v_kind is null or v_kind not in ('in', 'out', 'return', 'adjust') then raise exception 'ประเภทการเคลื่อนไหวไม่ถูกต้อง'; end if;
  begin v_item := (p ->> 'item_id')::uuid; exception when others then raise exception 'เลือกพัสดุ'; end;
  if v_item is null then raise exception 'เลือกพัสดุ'; end if;
  v_q := private.inv_num(p ->> 'qty');
  if v_q is null then raise exception 'จำนวนเป็นตัวเลขเท่านั้น (ทศนิยมได้ 2 ตำแหน่ง)'; end if;
  if v_kind <> 'adjust' and v_q <= 0 then raise exception 'จำนวนต้องมากกว่า 0'; end if;
  -- lock the item first, so two returns / withdrawals at once are checked one after the other
  select qty into v_cur from public.inv_items where id = v_item for update;
  if not found then raise exception 'ไม่พบรายการพัสดุ'; end if;
  if nullif(p ->> 'request_id', '') is not null then
    begin v_req := (p ->> 'request_id')::uuid; exception when others then raise exception 'งานซ่อมไม่ถูกต้อง'; end;
  end if;

  if v_kind = 'in' then
    if not v_keeper then raise exception 'forbidden' using errcode = '42501'; end if;
    if nullif(p ->> 'unit_cost', '') is not null then
      v_cost := private.inv_num(p ->> 'unit_cost');
      if v_cost is null then raise exception 'ราคาต่อหน่วยเป็นตัวเลขเท่านั้น'; end if;
    end if;
    v_after := private.inv_apply(v_item, 'in', v_q, coalesce(v_cost, 0), null, v_ref, v_note);
  elsif v_kind = 'adjust' then
    if not v_keeper then raise exception 'forbidden' using errcode = '42501'; end if;
    if char_length(coalesce(v_note, '')) < 3 then raise exception 'ระบุเหตุผลการปรับยอด (เช่น ตรวจนับประจำเดือน)'; end if;
    if v_q = v_cur then raise exception 'ยอดที่นับได้เท่ากับยอดในระบบอยู่แล้ว'; end if;
    v_after := private.inv_apply(v_item, 'adjust', v_q - v_cur, null, null, v_ref, v_note);
  else
    if v_req is null then
      if v_kind = 'return' then raise exception 'การคืนพัสดุต้องระบุงานซ่อม'; end if;
      if not v_keeper then raise exception 'ช่างเบิกได้เฉพาะงานซ่อมที่ได้รับมอบหมาย' using errcode = '42501'; end if;
      if char_length(coalesce(v_note, '')) < 3 then raise exception 'ระบุว่าเบิกไปใช้ทำอะไร'; end if;
    else
      select r.status, r.assign_to into v_status, v_assign from public.repair_requests r where r.id = v_req;
      if not found then raise exception 'ไม่พบงานซ่อม'; end if;
      if not (v_status in ('assigned', 'in_progress', 'waiting_procurement') or (v_keeper and v_status = 'approved')) then
        raise exception 'เบิก / คืนพัสดุได้เฉพาะงานซ่อมที่ยังไม่ปิด'; end if;
      if not (v_keeper or v_assign = auth.uid()) then raise exception 'เฉพาะช่างที่ได้รับมอบหมายงานนี้ หรือเจ้าหน้าที่พัสดุ' using errcode = '42501'; end if;
      if v_kind = 'return' then
        select coalesce(-sum(m.qty), 0) into v_used from public.inv_moves m where m.request_id = v_req and m.item_id = v_item and m.kind in ('out', 'return');
        if v_q > v_used then raise exception 'คืนได้ไม่เกินที่เบิกไปสำหรับงานนี้ (%)', v_used; end if;
      end if;
    end if;
    v_after := private.inv_apply(v_item, v_kind, case when v_kind = 'out' then -v_q else v_q end, null, v_req, v_ref, v_note);
  end if;
  return jsonb_build_object('qty_after', v_after);
end $$;

-- 6) Excel import (storekeeper, admin): all rows or nothing. A row = {name, unit, category?, place?, min_qty?, qty, unit_cost?}.
--    Matched to an existing item by name + unit (case ignored); new names become new items with a DB code;
--    the stock is set to qty by one 'adjust' move "นำเข้าจาก Excel".
create or replace function public.inv_import(p_rows jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_row jsonb; v_i int := 0; v_id uuid; v_cur numeric; v_avg numeric; v_n int; v_cat text; v_name text; v_unit text; v_q numeric; v_cost numeric; v_min numeric;
  v_added int := 0; v_updated int := 0;
begin
  if not coalesce(private.is_staff(), false) or not private.inv_keeper() then raise exception 'forbidden' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 3000 then raise exception 'ไฟล์ต้องมี 1–3,000 แถว'; end if;
  for v_row in select e from jsonb_array_elements(p_rows) e loop
    v_i := v_i + 1;
    v_name := trim(coalesce(v_row ->> 'name', '')); v_unit := trim(coalesce(v_row ->> 'unit', '')); v_cat := coalesce(nullif(v_row ->> 'category', ''), 'GEN');
    if char_length(v_name) not between 1 and 150 then raise exception 'แถวที่ %: ชื่อพัสดุว่างหรือยาวเกิน 150 ตัวอักษร', v_i; end if;
    if char_length(v_unit) not between 1 and 20 then raise exception 'แถวที่ %: หน่วยนับว่างหรือยาวเกิน 20 ตัวอักษร', v_i; end if;
    if v_cat not in ('AIR', 'ELEC', 'PLUMB', 'PLACE', 'GEN') then raise exception 'แถวที่ %: ประเภทไม่ถูกต้อง', v_i; end if;
    v_q := private.inv_num(coalesce(nullif(v_row ->> 'qty', ''), '0'));
    if v_q is null then raise exception 'แถวที่ %: จำนวนคงเหลือไม่ใช่ตัวเลข', v_i; end if;
    v_cost := null; v_min := null;
    if nullif(v_row ->> 'unit_cost', '') is not null then v_cost := private.inv_num(v_row ->> 'unit_cost');
      if v_cost is null then raise exception 'แถวที่ %: ราคาต่อหน่วยไม่ใช่ตัวเลข', v_i; end if; end if;
    if nullif(v_row ->> 'min_qty', '') is not null then v_min := private.inv_num(v_row ->> 'min_qty');
      if v_min is null then raise exception 'แถวที่ %: จุดสั่งซื้อไม่ใช่ตัวเลข', v_i; end if; end if;
    select i.id, i.qty, i.avg_cost into v_id, v_cur, v_avg from public.inv_items i where lower(i.name) = lower(v_name) and lower(i.unit) = lower(v_unit) for update;
    if v_id is null then
      insert into private.inv_counters as c (category, n) values (v_cat, 1) on conflict (category) do update set n = c.n + 1 returning n into v_n;
      insert into public.inv_items (code, name, category, unit, place, min_qty)
        values (v_cat || '-' || lpad(v_n::text, 4, '0'), v_name, v_cat, v_unit, left(nullif(trim(v_row ->> 'place'), ''), 100), coalesce(v_min, 0))
        returning id into v_id;
      v_cur := 0; v_avg := 0; v_added := v_added + 1;
    else
      update public.inv_items set place = coalesce(left(nullif(trim(v_row ->> 'place'), ''), 100), place), min_qty = coalesce(v_min, min_qty), active = true, updated_at = now() where id = v_id;
      v_updated := v_updated + 1;
    end if;
    if v_q <> v_cur or (v_cost is not null and v_cost <> v_avg) then
      perform private.inv_apply(v_id, 'adjust', v_q - v_cur, v_cost, null, 'นำเข้าจาก Excel', 'ยอดตั้งต้น / นำเข้าจาก Excel');
    end if;
  end loop;
  return jsonb_build_object('added', v_added, 'updated', v_updated);
end $$;

revoke all on function public.inv_item_save(jsonb), public.inv_move(jsonb), public.inv_import(jsonb) from public, anon;
grant execute on function public.inv_item_save(jsonb), public.inv_move(jsonb), public.inv_import(jsonb) to authenticated;
