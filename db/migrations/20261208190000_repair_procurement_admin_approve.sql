-- Owner, 8 Dec 2026:
--  (3) "ให้ผู้ดูแลระบบ มีสิทธิ์การอนุมัติงานได้ เหมือนกับ ผู้อนุมัติงาน" — a repair admin already counts as an approver (private.repair_has); the one thing
--      stopping them was "no approving your own request". A repair admin may now approve their own; a plain approver still may not.
--  (7) "สถานะ จัดซื้อ-จ้าง กรณี มอบหมายช่างภายในแล้ว ซ่อมไม่ได้" — the old waiting_procurement step becomes จัดซื้อ-จ้าง: it can start as soon as a
--      technician is assigned (assigned or in_progress), the reason is required, the requester AND the approvers / admins are notified, and besides
--      the assigned technician an approver / admin may move it (send to จัดซื้อ-จ้าง, bring it back to the technician, or record the result once the
--      purchase / contractor finished). Status names stay the same (waiting_procurement), so nothing else in the database changes.
do $m$
declare v_src text; v_new text;
begin
  select pg_get_functiondef('public.repair_action(uuid,text,jsonb)'::regprocedure) into v_src;
  v_new := v_src;

  v_new := replace(v_new, $a$if x.requester_id = auth.uid() then raise exception 'อนุมัติคำขอของตัวเองไม่ได้'; end if;$a$,
    $a$if x.requester_id = auth.uid() and not private.repair_has('admin') then raise exception 'อนุมัติคำขอของตัวเองไม่ได้'; end if;$a$);
  if v_new = v_src then raise exception 'own-approve line not found'; end if; v_src := v_new;

  v_new := replace(v_new, $a$if x.assign_to is distinct from auth.uid() then raise exception 'เฉพาะช่างที่ได้รับมอบหมาย'; end if;$a$,
    $a$if x.assign_to is distinct from auth.uid() and not (private.repair_has('approver') and (p_action in ('wait', 'resume') or (p_action = 'done' and x.status = 'waiting_procurement'))) then
      raise exception 'เฉพาะช่างที่ได้รับมอบหมาย (ผู้อนุมัติ / ผู้ดูแล: ส่งจัดซื้อ-จ้าง และบันทึกผลงานจัดซื้อ-จ้าง)'; end if;$a$);
  if v_new = v_src then raise exception 'technician check not found'; end if; v_src := v_new;

  v_new := replace(v_new, $a$if x.status <> 'in_progress' then raise exception 'ตั้งรอจัดซื้อได้ระหว่างดำเนินการ'; end if;$a$,
    $a$if x.status not in ('assigned', 'in_progress') then raise exception 'ส่งจัดซื้อ-จ้างได้เมื่อมอบหมายช่างแล้วและยังไม่เสร็จ'; end if;$a$);
  if v_new = v_src then raise exception 'wait status line not found'; end if; v_src := v_new;

  v_new := replace(v_new, $a$raise exception 'ระบุสิ่งที่รอ (เช่น อะไหล่ / จัดซื้อ)'$a$, $a$raise exception 'ระบุเหตุผลและรายการที่ต้องจัดซื้อ-จ้าง'$a$);
  if v_new = v_src then raise exception 'wait reason line not found'; end if; v_src := v_new;

  v_new := replace(v_new, $a$'แจ้งซ่อม: รอจัดซื้อ / รออะไหล่', x.doc_no, '#/repair/r/' || p_id, 'repair-waiting'); exception when others then null; end;$a$,
    $a$'แจ้งซ่อม: ส่งจัดซื้อ-จ้าง (ช่างภายในซ่อมไม่ได้)', x.doc_no, '#/repair/r/' || p_id, 'repair-waiting'); exception when others then null; end;
      begin perform private.push_notify(array(select u from unnest(private.repair_staff('approver')) u where u is distinct from auth.uid()), 'แจ้งซ่อม: มีงานต้องจัดซื้อ-จ้าง', x.doc_no || ' · ' || left(v_note, 80), '#/repair/r/' || p_id, 'repair-procure'); exception when others then null; end;$a$);
  if v_new = v_src then raise exception 'wait push line not found'; end if; v_src := v_new;

  v_new := replace(v_new, $a$raise exception 'งานนี้ไม่ได้รอจัดซื้อ'$a$, $a$raise exception 'งานนี้ไม่ได้อยู่ในขั้นจัดซื้อ-จ้าง'$a$);
  if v_new = v_src then raise exception 'resume line not found'; end if;

  execute v_new;
end $m$;
