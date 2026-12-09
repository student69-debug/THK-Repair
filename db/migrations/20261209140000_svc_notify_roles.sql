-- จองห้องประชุม (owner, 9 Dec 2026): book from today (0 days ahead); after an opinion and after approval,
-- tell the staff by role. Notices are generic (doc no, date, room, what the unit prepares) — no personal data.

update public.svc_settings set value = jsonb_set(value, '{min_days_ahead}', '0') where key = 'rules';

-- after a unit's opinion: the requester and the other people of that unit
create or replace function private.svc_review_push() returns trigger language plpgsql security definer set search_path to '' as $$
declare b public.svc_bookings; v_unit text; v_ready text;
begin
  select * into b from public.svc_bookings where id = new.booking_id;
  v_unit := coalesce((select value ->> new.unit from public.svc_settings where key = 'units'), new.unit);
  v_ready := case new.readiness when 'ready' then 'พร้อม' when 'ready_if' then 'พร้อมแบบมีเงื่อนไข' else 'ยังไม่พร้อม' end;
  begin
    perform private.push_notify(array[b.requester_id], 'จองห้องประชุม: ' || v_unit || ' ให้ความเห็นแล้ว (' || v_ready || ')',
      coalesce(b.doc_no, '') || ' · ' || left(b.title, 60), '#/repair/svc/r/' || b.id, 'svc-reviewed');
    perform private.push_notify(array_remove(private.svc_unit_people(array[new.unit]), new.by_user), 'จองห้องประชุม: ' || v_unit || ' ให้ความเห็นแล้ว',
      coalesce(b.doc_no, '') || ' · ' || coalesce(new.by_name, '') || ' · ' || v_ready, '#/repair/svc/r/' || b.id, 'svc-reviewed');
  exception when others then null; end;
  return null;
end $$;
drop trigger if exists svc_review_push on public.svc_reviews;
create trigger svc_review_push after insert or update of readiness, note, staff_needed on public.svc_reviews
  for each row execute function private.svc_review_push();

-- after approval: each unit gets its own list of what to prepare
create or replace function private.svc_approved_push() returns trigger language plpgsql security definer set search_path to '' as $$
declare u text; v_label text; v_items text; v_when text; v_room text;
begin
  if new.status <> 'approved' or old.status = 'approved' then return null; end if;
  v_when := to_char(new.starts_at at time zone 'Asia/Bangkok', 'DD/MM/YYYY HH24:MI') || '–' || to_char(new.ends_at at time zone 'Asia/Bangkok', 'HH24:MI');
  v_room := coalesce((select r.name from public.svc_rooms r where r.id = new.room_id), new.place_text, '');
  foreach u in array private.svc_booking_units(new.id) loop
    v_label := coalesce((select value ->> u from public.svc_settings where key = 'units'), u);
    select string_agg(coalesce(k.value -> s.kind ->> 'label', s.kind) || ' ' || s.qty, ', ' order by s.kind) into v_items
      from public.svc_booking_services s, public.svc_settings k
      where k.key = 'kinds' and s.booking_id = new.id and k.value -> s.kind ->> 'unit' = u;
    if u = 'room' then v_items := coalesce(v_items || ', ', '') || 'เตรียมห้อง ' || new.attendees || ' คน'; end if;
    begin
      perform private.push_notify(private.svc_unit_people(array[u]), 'จองห้องประชุม: อนุมัติแล้ว · ' || v_label,
        left(coalesce(new.doc_no, '') || ' · ' || v_when || ' · ' || v_room || coalesce(' · เตรียม: ' || v_items, ''), 300), '#/repair/svc/r/' || new.id, 'svc-approved-unit');
    exception when others then null; end;
  end loop;
  return null;
end $$;
drop trigger if exists svc_approved_push on public.svc_bookings;
create trigger svc_approved_push after update of status on public.svc_bookings for each row execute function private.svc_approved_push();
revoke all on function private.svc_review_push(), private.svc_approved_push() from public, anon, authenticated;

-- the old pushes: approval now goes to the requester only (units get their own above); the review trigger replaces the not-ready push
do $$
declare d text;
begin
  d := pg_get_functiondef('public.svc_decide(uuid,text,jsonb)'::regprocedure);
  if position('array[x.requester_id] || private.svc_unit_people(private.svc_booking_units(p_id)), ''จองห้องประชุม: อนุมัติแล้ว''' in d) = 0 then raise exception 'svc_decide text not found'; end if;
  execute replace(d, 'array[x.requester_id] || private.svc_unit_people(private.svc_booking_units(p_id)), ''จองห้องประชุม: อนุมัติแล้ว''', 'array[x.requester_id], ''จองห้องประชุม: อนุมัติแล้ว''');
  d := pg_get_functiondef('public.svc_review(uuid,text,jsonb)'::regprocedure);
  if position('if (p ->> ''readiness'') = ''not_ready'' then' in d) = 0 then raise exception 'svc_review text not found'; end if;
  execute replace(d, 'if (p ->> ''readiness'') = ''not_ready'' then', 'if false then');
end $$;
