-- TK-ONE SERVICE round 13 (10 Dec 2026)
-- 1. Service switches + maintenance mode (owner: "switch toggle ปิดการรับคำขอ แยกงาน ขอใช้รถ / แจ้งซ่อม / จองห้องประชุม · ระงับการออนไลน์ชั่วคราว")
-- 2. Fix: an admin approving their OWN repair request could not upload the signature (storage rule still said requester <> caller)
-- 3. Fix: veh_admin_roles "column reference e is ambiguous" (loop variable named like the table alias)

create table if not exists private.tk_switch (
  id int primary key default 1 check (id = 1),
  repair boolean not null default true,
  svc boolean not null default true,
  veh boolean not null default true,
  maintenance boolean not null default false,
  note text,
  by_name text,
  updated_at timestamptz not null default now()
);
alter table private.tk_switch enable row level security;
insert into private.tk_switch (id) values (1) on conflict (id) do nothing;

create or replace function public.tk_status() returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('repair', s.repair, 'svc', s.svc, 'veh', s.veh, 'maintenance', s.maintenance, 'note', s.note,
    'by_name', s.by_name, 'updated_at', s.updated_at, 'admin', private.repair_has('admin'))
  from private.tk_switch s where s.id = 1 and auth.uid() is not null $$;

create or replace function public.tk_set_status(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  if not private.repair_has('admin') then raise exception 'เฉพาะผู้ดูแลระบบ TK-ONE' using errcode = '42501'; end if;
  if char_length(coalesce(p ->> 'note', '')) > 300 then raise exception 'ข้อความยาวเกินไป'; end if;
  update private.tk_switch set
    repair = coalesce((p ->> 'repair')::boolean, repair),
    svc = coalesce((p ->> 'svc')::boolean, svc),
    veh = coalesce((p ->> 'veh')::boolean, veh),
    maintenance = coalesce((p ->> 'maintenance')::boolean, maintenance),
    note = case when p ? 'note' then nullif(trim(p ->> 'note'), '') else note end,
    by_name = (select coalesce(nullif(pr.name, ''), pr.email) from public.profiles pr where pr.id = auth.uid()),
    updated_at = now()
  where id = 1;
  return public.tk_status();
end $$;

-- refuse a NEW request (insert, or a draft / sent-back one being sent) while its service is closed or the site is in maintenance; TK-ONE admins may still test
create or replace function private.tk_gate() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_on boolean; v_maint boolean; v_name text;
begin
  if tg_op = 'UPDATE' and not (old.status in ('draft', 'needs_revision') and new.status not in ('draft', 'needs_revision', 'cancelled')) then return new; end if;
  if private.repair_has('admin') then return new; end if;
  select case tg_table_name when 'repair_requests' then s.repair when 'svc_bookings' then s.svc else s.veh end, s.maintenance
    into v_on, v_maint from private.tk_switch s where s.id = 1;
  v_name := case tg_table_name when 'repair_requests' then 'แจ้งซ่อม' when 'svc_bookings' then 'จองห้องประชุม' else 'ขอใช้รถ' end;
  if coalesce(v_maint, false) then raise exception 'ระบบปิดปรับปรุงชั่วคราว ยังไม่รับคำขอ' using errcode = 'P0001'; end if;
  if not coalesce(v_on, true) then raise exception 'งาน% ปิดรับคำขอชั่วคราว', v_name using errcode = 'P0001'; end if;
  return new;
end $$;

drop trigger if exists tk_gate on public.repair_requests;
create trigger tk_gate before insert or update of status on public.repair_requests for each row execute function private.tk_gate();
drop trigger if exists tk_gate on public.svc_bookings;
create trigger tk_gate before insert or update of status on public.svc_bookings for each row execute function private.tk_gate();
drop trigger if exists tk_gate on public.veh_requests;
create trigger tk_gate before insert or update of status on public.veh_requests for each row execute function private.tk_gate();

revoke all on function public.tk_status() from public, anon;
revoke all on function public.tk_set_status(jsonb) from public, anon;
grant execute on function public.tk_status() to authenticated;
grant execute on function public.tk_set_status(jsonb) to authenticated;
revoke all on function private.tk_gate() from public, anon, authenticated;

-- 2. approve signature: a repair admin may approve (and so sign) their own request
create or replace function private.repair_upload_ok(p_name text) returns boolean language sql stable security definer set search_path to '' as $function$
  select coalesce((
    select case
      when split_part(p_name, '/', 2) ~ '^(photo|sign-req)-[0-9a-z-]+\.jpg$' then
        (r.id is null and (select count(*) from storage.objects o where o.bucket_id = 'repair-files' and o.owner = auth.uid() and o.created_at > now() - interval '1 day') < 60)
        or (r.requester_id = auth.uid() and r.status = 'draft')
      when split_part(p_name, '/', 2) ~ '^sign-ok-[0-9a-z-]+\.jpg$' then r.status = 'pending_approval' and private.repair_has('approver')
        and (r.requester_id <> auth.uid() or exists (select 1 from public.repair_roles x where x.user_id = auth.uid() and x.role = 'admin'))
      when split_part(p_name, '/', 2) ~ '^(after|sign-done)-[0-9a-z-]+\.jpg$' then r.assign_to = auth.uid() and r.status in ('assigned', 'in_progress', 'waiting_procurement')
      else false end
    from (select 1) d left join public.repair_requests r on r.id = private.as_uuid(split_part(p_name, '/', 1))
    where private.is_staff() and private.as_uuid(split_part(p_name, '/', 1)) is not null and p_name !~ '\.\.' and array_length(string_to_array(p_name, '/'), 1) = 2), false) $function$;

-- 3. vehicle roles
create or replace function public.veh_admin_roles(p_user uuid, p_roles jsonb) returns text language plpgsql security definer set search_path to '' as $$
declare v_el jsonb;
begin
  if not private.veh_admin() then raise exception 'เฉพาะผู้ดูแล' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user and p.role not in ('pending', 'parent', 'security', 'none')) then raise exception 'เลือกได้เฉพาะบุคลากร'; end if;
  if jsonb_typeof(p_roles) <> 'array' or jsonb_array_length(p_roles) > 5 then raise exception 'รายการสิทธิ์ไม่ถูกต้อง'; end if;
  for v_el in select x.value from jsonb_array_elements(p_roles) x loop
    if coalesce(v_el ->> 'role', '') not in ('head', 'officer', 'deputy', 'director', 'admin') then raise exception 'บทบาทไม่ถูกต้อง'; end if;
    if char_length(coalesce(v_el ->> 'label', '')) > 120 then raise exception 'ชื่อตำแหน่งยาวเกินไป'; end if;
  end loop;
  delete from public.veh_roles where user_id = p_user;
  insert into public.veh_roles (user_id, role, label, by_name)
    select distinct on (j.value ->> 'role') p_user, j.value ->> 'role', left(nullif(trim(j.value ->> 'label'), ''), 120), private.veh_actor()
    from jsonb_array_elements(p_roles) j;
  return 'ok';
end $$;
