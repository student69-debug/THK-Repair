-- Rollback of 20261211140000_tk_report_server_side.sql: removes the server-side report functions.
-- The page before ?v=20261210o (js/report.js that reads tk_report_repair / _veh / _svc) needs those three back:
-- re-run their part of 20261211120000_repair_proc_close_reports.sql if 20261211150000_tk_report_drop_old.sql was applied.
drop function if exists public.tk_report_list(text, date, date, text, text, int, int);
drop function if exists public.tk_report_pivot(text, date, date, text, text, text, text);
drop function if exists public.tk_report_sum(text, date, date, text);
drop function if exists private.tk_rep_args(text, date, date, text);
drop function if exists private.tk_fact(text, date, date, text);
