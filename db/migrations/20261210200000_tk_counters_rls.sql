-- 10 Dec 2026 security test: the two counter tables of the room and vehicle modules had RLS off. No role has rights on them and the
-- private schema is not served by the API, so nothing was open — RLS on (no policies) as defence in depth, like repair / inv counters.
alter table private.svc_counters enable row level security;
alter table private.veh_counters enable row level security;
revoke all on private.svc_counters, private.veh_counters from public, anon, authenticated;
