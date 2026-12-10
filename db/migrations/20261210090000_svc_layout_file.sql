-- จองห้องประชุม: seating-plan file for the "จัดโต๊ะและเก้าอี้" service (owner, 10 Dec 2026:
-- "เมื่อขอใช้บริการเสริม กรณีจัดโต๊ะและเก้าอี้ ให้แนบไฟล์ผังการจัดได้ด้วย").
-- One file per booking (PDF, JPEG or PNG, ≤ 10 MB) in the private bucket svc-files as <booking id>/layout-<ts>.<ext>;
-- the row keeps the path + the original file name. Written only through svc_set_layout(); read = whoever may read the booking.
-- Copied to the school Drive as จองห้องประชุม/<พ.ศ.>/<doc_no>/<doc_no>_layout-<ts>.<ext> by drive-sync (retry list too).

alter table public.svc_bookings
  add column if not exists layout_file text,
  add column if not exists layout_name text check (char_length(layout_name) <= 200);
alter table public.svc_bookings add constraint svc_bookings_layout_file check (
  layout_file is null or (split_part(layout_file, '/', 1) = id::text and split_part(layout_file, '/', 2) ~ '^layout-[0-9a-z-]+\.(pdf|jpg|png)$'
    and array_length(string_to_array(layout_file, '/'), 1) = 2));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('svc-files', 'svc-files', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

-- upload: the requester of a booking that may still be changed, own folder only, ≤ 20 files a day
create or replace function private.svc_upload_ok(p_name text) returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce((
    select b.requester_id = auth.uid()
      and b.status in ('draft', 'pending_review', 'needs_revision', 'info_requested', 'ready_for_approval', 'approved')
      and (select count(*) from storage.objects o where o.bucket_id = 'svc-files' and o.owner = auth.uid() and o.created_at > now() - interval '1 day') < 20
    from public.svc_bookings b
    where b.id = private.as_uuid(split_part(p_name, '/', 1))
      and split_part(p_name, '/', 2) ~ '^layout-[0-9a-z-]+\.(pdf|jpg|png)$'
      and array_length(string_to_array(p_name, '/'), 1) = 2 and p_name !~ '\.\.'
      and private.is_staff()), false) $$;
revoke all on function private.svc_upload_ok(text) from public, anon;
grant execute on function private.svc_upload_ok(text) to authenticated;

-- read: the booking is readable under its own RLS (requester, approvers / admins, staff of the units it needs), or my own upload
create policy "svc files read" on storage.objects for select to authenticated
  using (bucket_id = 'svc-files' and (exists (select 1 from public.svc_bookings b where b.id = private.as_uuid(split_part(name, '/', 1)))
    or owner = (select auth.uid())));
create policy "svc files upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'svc-files' and private.svc_upload_ok(name));

-- set / clear the file of a booking
create or replace function public.svc_set_layout(p_id uuid, p_path text, p_name text) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare b public.svc_bookings%rowtype; v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
  if not coalesce(private.is_staff(), false) then raise exception 'ไม่มีสิทธิ์' using errcode = '42501'; end if;
  select * into b from public.svc_bookings where id = p_id for update;
  if not found then raise exception 'ไม่พบคำขอ'; end if;
  if b.requester_id <> auth.uid() then raise exception 'แนบผังได้เฉพาะผู้จอง' using errcode = '42501'; end if;
  if b.status not in ('draft', 'pending_review', 'needs_revision', 'info_requested', 'ready_for_approval', 'approved') then
    raise exception 'คำขอนี้แก้ไขไม่ได้แล้ว'; end if;
  if p_path is not null then
    if not exists (select 1 from public.svc_booking_services s where s.booking_id = p_id and s.kind = 'tables') then
      raise exception 'แนบผังได้เมื่อขอบริการจัดโต๊ะและเก้าอี้'; end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'svc-files' and o.name = p_path and o.owner = auth.uid())
      or split_part(p_path, '/', 1) <> p_id::text then raise exception 'ไม่พบไฟล์ที่อัปโหลด'; end if;
  end if;
  update public.svc_bookings set layout_file = p_path, layout_name = case when p_path is null then null else left(coalesce(v_name, 'ผังการจัด'), 200) end,
    updated_at = now() where id = p_id;
  insert into public.svc_audit (booking_id, action, from_status, to_status, reason, override, actor_id, actor_name, payload)
  values (p_id, case when p_path is null then 'layout_remove' else 'layout_set' end, b.status, b.status, null, false, auth.uid(),
    (select p.name from public.profiles p where p.id = auth.uid()), jsonb_build_object('file', p_path, 'name', v_name));
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.svc_set_layout(uuid, text, text) from public, anon;
grant execute on function public.svc_set_layout(uuid, text, text) to authenticated;

-- Drive: จองห้องประชุม/<พ.ศ.>/<doc_no or ร่าง>/<doc_no>_layout-<ts>.<ext> (name carries the extension: numbered = false)
do $m$
declare d text := pg_get_functiondef('public.drive_sync_target(text,text)'::regprocedure);
  a text := E'\n  end if;\nend';
  ins text := E'\n  elsif p_bucket = ''svc-files'' then\n    select b.doc_no, b.year_be into c from public.svc_bookings b where b.id::text = split_part(p_path, ''/'', 1);\n    if not found then return; end if;\n'
    || E'    return query select ''จองห้องประชุม'', coalesce(c.year_be, extract(year from now())::int + 543)::text, coalesce(c.doc_no, ''ร่าง''),\n'
    || E'      coalesce(c.doc_no, substr(p_path, 1, 8)) || ''_'' || split_part(p_path, ''/'', 2), false;';
  d2 text := pg_get_functiondef('private.drive_retry_list(integer)'::regprocedure);
begin
  if position('''svc-files''' in d) = 0 then
    if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'drive_sync_target anchor not found once'; end if;
    execute replace(d, a, ins || a);
  end if;
  if position('''svc-files''' in d2) = 0 then
    if position('''sv-photos'')' in d2) = 0 then raise exception 'drive_retry_list anchor missing'; end if;
    execute replace(d2, '''sv-photos'')', '''sv-photos'',''svc-files'')');
  end if;
end $m$;
