-- 10 Dec 2026, owner: in ขอใช้รถ use "เอกสาร" instead of "กระดาษ" everywhere. Only one notice text in veh_action had it.
-- Patched in place from pg_get_functiondef (definer, search_path '' and grants kept by CREATE OR REPLACE).
do $$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.veh_action(uuid, text, jsonb)'::regprocedure);
  v_new := replace(v_def, 'รอผู้อำนวยการลงนาม (กระดาษ)', 'รอผู้อำนวยการลงนาม (เอกสาร)');
  if v_new = v_def then raise exception 'veh_action: text not found'; end if;
  execute v_new;
end $$;
