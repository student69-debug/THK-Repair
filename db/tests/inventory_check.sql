-- THK-Repair คลังพัสดุ: rolled-back behaviour test. Run AFTER the inventory_app migration (or paste the migration above it
-- inside the same transaction). Everything is rolled back; the result table lists PASS / FAIL.
-- Uses one Student Life admin and two role-'teacher' accounts (as technician / outsider); no data is kept or printed.
begin;
create temp table t_res (n serial, name text, ok boolean, info text) on commit drop;
grant all on t_res to authenticated; grant usage on sequence t_res_n_seq to authenticated;

do $t$
declare v_admin uuid; v_tech uuid; v_out uuid; v_req uuid := gen_random_uuid(); v_item uuid; v_r jsonb; v_n int; v_q numeric;
  procedure_ok boolean;
begin
  select id into v_admin from public.profiles where role = 'admin' order by id limit 1;
  select id into v_tech from public.profiles where role = 'teacher' order by id limit 1;
  select id into v_out from public.profiles where role = 'teacher' and id <> v_tech order by id limit 1;
  insert into public.repair_roles (user_id, role) values (v_tech, 'technician');
  insert into public.repair_requests (id, category, status, requester_id, item, assign_to) values (v_req, 'ELEC', 'in_progress', v_admin, 'ทดสอบ', v_tech);

  -- as the admin
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  execute 'set local role authenticated';
  v_r := public.inv_item_save('{"name":"หลอดไฟ LED 18W","unit":"หลอด","category":"ELEC","min_qty":"5"}');
  v_item := (v_r ->> 'id')::uuid;
  insert into t_res (name, ok, info) values ('admin adds item, DB code', v_r ->> 'code' like 'ELEC-%', v_r ->> 'code');
  perform public.inv_move(jsonb_build_object('item_id', v_item, 'kind', 'in', 'qty', '10', 'unit_cost', '5'));
  v_r := public.inv_move(jsonb_build_object('item_id', v_item, 'kind', 'in', 'qty', '10', 'unit_cost', '7'));
  insert into t_res (name, ok, info) values ('receipts: qty 20, average 6', (v_r ->> 'qty_after')::numeric = 20 and (select avg_cost from public.inv_items where id = v_item) = 6, v_r::text);
  begin perform public.inv_move(jsonb_build_object('item_id', v_item, 'kind', 'adjust', 'qty', '19'));
    insert into t_res (name, ok) values ('adjust without reason refused', false);
  exception when others then insert into t_res (name, ok, info) values ('adjust without reason refused', true, sqlerrm); end;
  begin insert into public.inv_items (code, name, category, unit) values ('X-1', 'x', 'GEN', 'ชิ้น');
    insert into t_res (name, ok) values ('direct insert refused', false);
  exception when others then insert into t_res (name, ok, info) values ('direct insert refused', true, sqlerrm); end;
  execute 'reset role';

  -- as the assigned technician
  perform set_config('request.jwt.claims', json_build_object('sub', v_tech, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_tech::text, true);
  execute 'set local role authenticated';
  v_r := public.inv_move(jsonb_build_object('item_id', v_item, 'kind', 'out', 'qty', '3', 'request_id', v_req));
  insert into t_res (name, ok, info) values ('technician withdraws for own job', (v_r ->> 'qty_after')::numeric = 17, v_r::text);
  begin perform public.inv_move(jsonb_build_object('item_id', v_item, 'kind', 'out', 'qty', '100', 'request_id', v_req));
    insert into t_res (name, ok) values ('more than stock refused', false);
  exception when others then insert into t_res (name, ok, info) values ('more than stock refused', true, sqlerrm); end;
  begin perform public.inv_move(jsonb_build_object('item_id', v_item, 'kind', 'out', 'qty', '1', 'note', 'ใช้ทั่วไป'));
    insert into t_res (name, ok) values ('technician general withdrawal refused', false);
  exception when others then insert into t_res (name, ok, info) values ('technician general withdrawal refused', true, sqlerrm); end;
  begin perform public.inv_move(jsonb_build_object('item_id', v_item, 'kind', 'return', 'qty', '5', 'request_id', v_req));
    insert into t_res (name, ok) values ('return more than taken refused', false);
  exception when others then insert into t_res (name, ok, info) values ('return more than taken refused', true, sqlerrm); end;
  v_r := public.inv_move(jsonb_build_object('item_id', v_item, 'kind', 'return', 'qty', '1', 'request_id', v_req));
  insert into t_res (name, ok, info) values ('technician returns 1', (v_r ->> 'qty_after')::numeric = 18, v_r::text);
  begin perform public.inv_move(jsonb_build_object('item_id', v_item, 'kind', 'in', 'qty', '5'));
    insert into t_res (name, ok) values ('technician receipt refused', false);
  exception when others then insert into t_res (name, ok, info) values ('technician receipt refused', true, sqlerrm); end;
  select count(*) into v_n from public.inv_items;
  insert into t_res (name, ok, info) values ('technician reads items', v_n >= 1, v_n::text);
  execute 'reset role';

  -- as a teacher with no repair role
  perform set_config('request.jwt.claims', json_build_object('sub', v_out, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_out::text, true);
  execute 'set local role authenticated';
  select count(*) into v_n from public.inv_items;
  insert into t_res (name, ok, info) values ('outsider reads 0 items', v_n = 0, v_n::text);
  select count(*) into v_n from public.inv_moves;
  insert into t_res (name, ok, info) values ('outsider reads 0 moves', v_n = 0, v_n::text);
  begin perform public.inv_move(jsonb_build_object('item_id', v_item, 'kind', 'out', 'qty', '1', 'request_id', v_req));
    insert into t_res (name, ok) values ('outsider withdrawal refused', false);
  exception when others then insert into t_res (name, ok, info) values ('outsider withdrawal refused', true, sqlerrm); end;
  begin perform public.inv_item_save('{"name":"x","unit":"ชิ้น"}');
    insert into t_res (name, ok) values ('outsider add item refused', false);
  exception when others then insert into t_res (name, ok, info) values ('outsider add item refused', true, sqlerrm); end;
  begin perform public.inv_import('[{"name":"x","unit":"ชิ้น","qty":"1"}]');
    insert into t_res (name, ok) values ('outsider import refused', false);
  exception when others then insert into t_res (name, ok, info) values ('outsider import refused', true, sqlerrm); end;
  execute 'reset role';

  -- admin: import (one known name + one new), and a stock count
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  execute 'set local role authenticated';
  v_r := public.inv_import('[{"name":"หลอดไฟ led 18w","unit":"หลอด","qty":"30"},{"name":"สายไฟ VAF 2x1.5","unit":"ม้วน","category":"ELEC","qty":"4","unit_cost":"850"}]');
  insert into t_res (name, ok, info) values ('import: 1 added, 1 updated, stock set', v_r = '{"added":1,"updated":1}'::jsonb and (select qty from public.inv_items where id = v_item) = 30, v_r::text);
  begin perform public.inv_import('[{"name":"ok","unit":"ชิ้น","qty":"1"},{"name":"bad","unit":"ชิ้น","qty":"abc"}]');
    insert into t_res (name, ok) values ('import with a bad row saves nothing', false);
  exception when others then insert into t_res (name, ok, info) values ('import with a bad row saves nothing', not exists (select 1 from public.inv_items where name = 'ok'), sqlerrm); end;
  v_r := public.inv_move(jsonb_build_object('item_id', v_item, 'kind', 'adjust', 'qty', '28', 'note', 'ตรวจนับ'));
  insert into t_res (name, ok, info) values ('stock count to 28', (v_r ->> 'qty_after')::numeric = 28, v_r::text);
  select qty into v_q from public.inv_items where id = v_item;
  insert into t_res (name, ok, info) values ('moves add up to the stock', v_q = (select sum(qty) from public.inv_moves where item_id = v_item), v_q::text);
  execute 'reset role';

  -- catalog
  insert into t_res (name, ok) values ('anon: no table rights', not has_table_privilege('anon', 'public.inv_items', 'select') and not has_table_privilege('anon', 'public.inv_moves', 'select'));
  insert into t_res (name, ok) values ('anon: no rpc', not has_function_privilege('anon', 'public.inv_move(jsonb)', 'execute') and not has_function_privilege('anon', 'public.inv_import(jsonb)', 'execute') and not has_function_privilege('anon', 'public.inv_item_save(jsonb)', 'execute'));
  insert into t_res (name, ok) values ('authenticated: select only', not has_table_privilege('authenticated', 'public.inv_items', 'insert,update,delete') and not has_table_privilege('authenticated', 'public.inv_moves', 'insert,update,delete'));
  insert into t_res (name, ok) values ('private helpers not callable', not has_function_privilege('authenticated', 'private.inv_apply(uuid,text,numeric,numeric,uuid,text,text)', 'execute'));
  insert into t_res (name, ok) values ('rpcs definer + search_path empty', (select bool_and(p.prosecdef and p.proconfig @> array['search_path=""']) from pg_proc p where p.oid in ('public.inv_move(jsonb)'::regprocedure, 'public.inv_import(jsonb)'::regprocedure, 'public.inv_item_save(jsonb)'::regprocedure)));
  insert into t_res (name, ok) values ('RLS on + readonly guard', (select bool_and(c.relrowsecurity) from pg_class c where c.oid in ('public.inv_items'::regclass, 'public.inv_moves'::regclass))
    and (select count(*) from pg_trigger where tgname = 'zz_readonly_guard' and tgrelid in ('public.inv_items'::regclass, 'public.inv_moves'::regclass)) = 2);
end $t$;

-- the result comes back as an error message, which also makes sure everything above is rolled back
do $r$ begin raise exception 'RESULT %', (select string_agg(n || ' ' || case when ok then 'PASS' else 'FAIL' end || ' ' || name || coalesce(' · ' || left(info, 90), ''), E'\n' order by n) from t_res); end $r$;
rollback;
