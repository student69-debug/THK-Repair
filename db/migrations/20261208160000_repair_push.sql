-- THK-Repair as an installable app with Web Push (owner, 8 Dec 2026: a request filed on a phone pops up at once on the phones and
-- computers of the admins / approvers, and every status change the admin makes pops up on the requester's device).
-- The push pipe is Student Life's (private.push_notify → notices + push_queue → edge function push-send); THK-Repair registers its own
-- devices with push_subscribe (its own service worker, scope /THK-Repair/). This migration only fixes who is told and where the tap leads.

-- 1) people of a repair role = that role or a repair admin; no Student Life fallback any more (admins are separate since 8 Dec 2026)
create or replace function private.repair_staff(p_role text) returns uuid[] language sql stable security definer set search_path to '' as $$
  select coalesce(array(select distinct r.user_id from public.repair_roles r join public.profiles p on p.id = r.user_id
    where (r.role = p_role or r.role = 'admin') and p.role not in ('pending', 'parent', 'security', 'none')), '{}') $$;
revoke all on function private.repair_staff(text) from public, anon, authenticated;

-- 2) every repair notice opens the request itself: '#/repair/r/<id>' (THK-Repair's worker turns it into its own '#/r/<id>';
--    Student Life's worker opens Student Life, whose '#/repair…' route forwards to THK-Repair). The requester is also told when a
--    technician is assigned and when work resumes, so every status change reaches them.
do $m$
declare v_src text; v_new text;
begin
  -- repair_save: link + item in the text (a building / room problem, never student data)
  select pg_get_functiondef('public.repair_save(jsonb)'::regprocedure) into v_src;
  v_new := replace(v_src, $a$'แจ้งซ่อม: มีงานรออนุมัติ', v_doc, '#/repair', 'repair-pending'$a$,
    $a$case when coalesce(p ->> 'urgency', 'normal') = 'emergency' then 'แจ้งซ่อมด่วนมาก: มีงานรออนุมัติ' when p ->> 'urgency' = 'urgent' then 'แจ้งซ่อมด่วน: มีงานรออนุมัติ' else 'แจ้งซ่อม: มีงานรออนุมัติ' end,
      v_doc || ' · ' || left(trim(p ->> 'item'), 80), '#/repair/r/' || v_id, 'repair-pending'$a$);
  if v_new = v_src then raise exception 'repair_save: push line not found'; end if;
  execute v_new;

  select pg_get_functiondef('public.repair_action(uuid,text,jsonb)'::regprocedure) into v_src;
  v_new := replace(v_src, $a$'#/repair', '$a$, $a$'#/repair/r/' || p_id, '$a$);
  if (length(v_src) - length(replace(v_src, $a$'#/repair', '$a$, ''))) / length($a$'#/repair', '$a$) < 7 then raise exception 'repair_action: expected 7 links'; end if;
  v_src := v_new;
  v_new := replace(v_src, $a$'#/repair/r/' || p_id, 'repair-assigned'); exception when others then null; end;$a$,
    $a$'#/repair/r/' || p_id, 'repair-assigned'); exception when others then null; end;
    if x.requester_id is distinct from v_to then
      begin perform private.push_notify(array[x.requester_id], 'แจ้งซ่อม: มอบหมายช่างแล้ว', x.doc_no || ' · ช่าง ' || coalesce(v_toname, ''), '#/repair/r/' || p_id, 'repair-assigned-req'); exception when others then null; end;
    end if;$a$);
  if v_new = v_src then raise exception 'repair_action: assign push not found'; end if;
  v_src := v_new;
  v_new := replace(v_src, $a$log = log || private.repair_log('resume', v_note) where id = p_id;$a$,
    $a$log = log || private.repair_log('resume', v_note) where id = p_id;
      begin perform private.push_notify(array[x.requester_id], 'แจ้งซ่อม: กลับมาดำเนินการต่อ', x.doc_no, '#/repair/r/' || p_id, 'repair-resumed'); exception when others then null; end;$a$);
  if v_new = v_src then raise exception 'repair_action: resume line not found'; end if;
  execute v_new;
end $m$;

-- 3) the low-stock notice of the store opens the store list
do $m$
declare v_src text; v_new text;
begin
  select pg_get_functiondef('private.inv_apply(uuid,text,numeric,numeric,uuid,text,text)'::regprocedure) into v_src;
  v_new := replace(v_src, $a$left(x.name, 60), '#/repair', 'inv-low'$a$, $a$left(x.name, 60), '#/repair/inv?low=1', 'inv-low'$a$);
  if v_new = v_src then raise exception 'inv_apply: push line not found'; end if;
  execute v_new;
end $m$;
