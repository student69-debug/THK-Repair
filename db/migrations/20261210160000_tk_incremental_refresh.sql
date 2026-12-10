-- TK-ONE SERVICE round 14 (10 Dec 2026, owner: "ข้อเสนอด้านความเร็ว คุณจัดการได้เลย"):
-- the 60 s refresh now asks only for rows changed since the last read (updated_at >= newest seen), so every change must move updated_at.
create or replace function private.tk_touch() returns trigger language plpgsql set search_path to '' as $$
begin new.updated_at := now(); return new; end $$;
revoke all on function private.tk_touch() from public, anon, authenticated;

drop trigger if exists tk_touch on public.repair_requests;
create trigger tk_touch before update on public.repair_requests for each row execute function private.tk_touch();
drop trigger if exists tk_touch on public.veh_requests;
create trigger tk_touch before update on public.veh_requests for each row execute function private.tk_touch();
drop trigger if exists tk_touch on public.svc_bookings;
create trigger tk_touch before update on public.svc_bookings for each row execute function private.tk_touch();

create index if not exists repair_requests_updated on public.repair_requests (updated_at);
create index if not exists veh_requests_updated on public.veh_requests (updated_at);
create index if not exists svc_bookings_updated on public.svc_bookings (updated_at);
