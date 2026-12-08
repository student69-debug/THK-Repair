# THK-Repair — คลังพัสดุ (ระยะที่ 2) · design

8 Dec 2026. Phase order decided by the owner: repair → **inventory** → procurement. This doc = inventory only.
Claude's calls are marked **(call)**; open questions for the owner are at the end. Nothing is built until the owner says go.

## Intent
The repair team keeps spare parts and materials (สายไฟ, หลอดไฟ, ก๊อกน้ำ, น้ำยาแอร์ …). Today the technician types
materials as free text when a job is done, so nobody knows what is left, what each job really used, or when to buy more.
Phase 2 gives every item a stock count that only moves through logged receipts / withdrawals / counts, ties
withdrawals to repair requests, and warns when an item runs low (the list that phase 3 procurement will start from).

## Goals
- Item list (รายการพัสดุ): code, name, category (AIR / ELEC / PLUMB / PLACE / GENERAL), unit, storage place,
  minimum level, optional photo, active flag. Current quantity and average unit cost are kept by the database.
- Movements (never edited, never deleted): **รับเข้า** (qty, unit cost, from / document no.), **เบิก** (qty, for repair
  request X or "ใช้ทั่วไป" + reason), **คืน** (unused parts back from a job), **ปรับยอด** (stock count, reason required).
- Stock can never go below 0 (checked in the DB under a row lock, so two withdrawals at once cannot both pass).
- Repair integration: on a job's detail page the technician presses **เบิกพัสดุ** (item picker with stock left); the
  done form pre-fills "วัสดุที่ใช้" from that job's withdrawals minus returns, with cost from stock; free-text rows
  for things not in stock stay possible (bought on the spot). The A4 print shows both.
- Low stock: an item at or below its minimum shows in a card + list filter, and the bell of storekeepers / repair
  admins; one Web Push when it first crosses the line (not on every withdrawal).
- Reports: stock on hand (value), movements by month / category / job, items used most; CSV export.
- Initial load: import an item list with opening quantities from Excel (one adjustment movement per item).

## Non-goals (this phase)
- Purchase requests / orders / quotations (phase 3; it will read the low-stock list).
- Durable equipment register (ครุภัณฑ์ with asset numbers, depreciation) — see question 1.
- Barcodes / QR labels, several warehouses, lots / expiry dates, accounting export.

## Roles (call)
- New role **`storekeeper`** (เจ้าหน้าที่พัสดุ) in `repair_roles` (allowed list widened). Storekeeper + repair admin:
  items, receive, adjust, import, reports.
- **Technician** may withdraw / return only for a job assigned to them that is not finished (assigned / in_progress /
  waiting_procurement) — see question 2. Storekeeper / admin may withdraw for any open job or for general use.
- Approvers and executives: read only. Ordinary staff (requesters): no access to the store.

## Data (same Supabase project; one migration `inventory_app`)
- `public.inv_items`: id uuid, code text unique (`<CAT>-<nnnn>`, issued by the DB **(call)**), name, category, unit,
  place, min_qty numeric ≥ 0, photo text, active bool, qty numeric ≥ 0, avg_cost numeric(12,2), updated_at.
  qty / avg_cost are written only by the RPCs.
- `public.inv_moves`: id, item_id → inv_items, kind (in | out | return | adjust), qty (signed change), unit_cost,
  qty_after, request_id → repair_requests (null = general), ref (receipt / document no.), note, by_user, by_name, at.
  Indexes on item_id, request_id, at.
- Average cost = moving average on receipts **(call)**; withdrawals are valued at the average at that moment.
- RLS on both, `select` only to authenticated (repair roles + Student Life admin + executive), nothing for anon,
  default write grants revoked, `zz_readonly_guard` on both.
- RPCs (definer, `search_path ''`, role + state checked inside, `for update` on the item row):
  `inv_item_save(p)`, `inv_move(p)` (in / out / return / adjust), `inv_import(rows jsonb)` (all-or-nothing),
  `inv_request_use(request_id)` (net usage of one job, for the done form). `repair_action('done')` unchanged except
  that materials rows may carry `item_id` (display only; stock already moved at withdrawal).
- Item photos: bucket `repair-files`, path `inv/<item id>.jpg`; Drive copy `คลังพัสดุ/<file>` via drive-sync.
- Notices: `private.push_notify` to storekeepers (else repair admins) when an item first drops to ≤ min.

## Site
- New menu **คลังพัสดุ** (storekeeper / admin / technician): cards (รายการทั้งหมด, ใกล้หมด, มูลค่าคงคลัง, เบิกเดือนนี้)
  → search (name / code, category, ใกล้หมด) → tabs รายการพัสดุ · ความเคลื่อนไหว · รายงาน.
- Item dialog with its history; buttons รับเข้า / เบิก / ปรับยอด by role. Import dialog (preview, then save).
- Job detail: เบิกพัสดุ / คืน buttons for the assigned technician; table of the job's withdrawals.
- Rules as in CLAUDE.md: `esc()`, `UI.dialog` / `UI.confirm`, paginated tables, 375 / 768 / 1280 px, `?v=` bump.

## Built differently from the plan above
- Item photos and their Drive copy: **not built** (not needed for stock counts; add later with a storage path rule).
- No separate `inv_request_use` RPC: the job's net use is computed in the page from `inv_moves` (technicians can read them).
- Receipts are valued at their price; withdrawals, returns and counts at the average cost of that moment.

## Owner's answers (8 Dec 2026)
1. **Materials / spare parts only** (no ครุภัณฑ์ register).
2. **Technicians withdraw by themselves** for their own assigned job (logged; the storekeeper sees it afterwards).
3. **An Excel list with current stock exists** → build the Excel import; the owner sends / imports the file later
   (never through the chat: imported in the browser from the storekeeper's or admin's own account).
