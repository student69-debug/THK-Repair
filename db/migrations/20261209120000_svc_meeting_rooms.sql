-- จองห้องประชุม (owner, 9 Dec 2026): the event-booking module becomes meeting-room booking.
-- 4 rooms (ห้องประชุมพลอยอินทนิล switched off, never deleted), 7 extra services, times in 30-minute steps,
-- notice titles "จองห้องประชุม: …". Budget is no longer asked by the page (column kept for old rows).

update public.svc_rooms set active = false where code = 'PLOY';
update public.svc_rooms set sort = case code when 'HALL' then 1 when 'PETCH' then 2 when 'KAEW' then 3 when 'DOME' then 4 else sort end;

update public.svc_settings set value =
 '{"mic":{"label":"ไมโครโฟน","unit":"av","cat":"mic"},"sound":{"label":"เครื่องเสียง","unit":"av","cat":"sound"},"camera":{"label":"ถ่ายภาพ","unit":"media"},"screen":{"label":"จอภาพ","unit":"av","cat":"screen"},"tables":{"label":"จัดโต๊ะและเก้าอี้","unit":"facility"},"catering":{"label":"อาหารและเครื่องดื่ม","unit":"catering"},"reception":{"label":"รับรองแขก / วิทยากร","unit":"reception"}}'
 where key = 'kinds';

-- times only on :00 / :30 (Bangkok is a whole-hour offset, so the minute is the same in UTC)
alter table public.svc_bookings add constraint svc_bookings_half_hour check (
  (starts_at is null or (extract(minute from starts_at)::int in (0, 30) and extract(second from starts_at) = 0))
  and (ends_at is null or (extract(minute from ends_at)::int in (0, 30) and extract(second from ends_at) = 0)));

-- notice titles
do $$
declare f record; d text;
begin
  for f in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('public', 'private') and p.proname like 'svc\_%' and pg_get_functiondef(p.oid) like '%บริการกิจกรรม:%' loop
    d := replace(pg_get_functiondef(f.oid), 'บริการกิจกรรม:', 'จองห้องประชุม:');
    execute d;
  end loop;
end $$;
