-- Room capacities (owner, 10 Dec 2026: "TK Dome 5000 และหอประชุมอินทนิลฮอล 500"; เพชร 80 / แก้ว 50 from 9 Dec), rooms ordered by size.
-- Data only; applied by execute_sql on 10 Dec 2026. Safe to run again.
update public.svc_rooms set capacity = 5000, sort = 1 where code = 'DOME';
update public.svc_rooms set capacity = 500,  sort = 2 where code = 'HALL';
update public.svc_rooms set capacity = 80,   sort = 3 where code = 'PETCH';
update public.svc_rooms set capacity = 50,   sort = 4 where code = 'KAEW';
