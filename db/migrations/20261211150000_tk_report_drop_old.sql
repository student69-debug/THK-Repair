-- After ?v=20261210o is live: the page no longer downloads every row, so the three whole-list report functions go
-- (fewer ways to pull every name in one call). Rollback = their part of 20261211120000_repair_proc_close_reports.sql.
drop function if exists public.tk_report_repair(date, date);
drop function if exists public.tk_report_veh(date, date);
drop function if exists public.tk_report_svc(date, date);
