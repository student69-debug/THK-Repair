# THK-Repair — ระบบแจ้งซ่อมอาคารสถานที่ (handoff notes)

Read this first. It is the full record of what the owner (the user) asked for and decided, what exists, and how to work on it.
Written 8 Dec 2026 for the person (and their Claude Code) taking over this site. UI text is Thai; notes are English.

## What it is

- A web form that replaces the paper "ใบคำร้องขอดำเนินการซ่อมงานอาคารสถานที่และงานสาธารณูปโภค" of
  โรงเรียนธรรมศาสตร์คลองหลวงวิทยาคม: request → on-screen signed approval → technician → result → A4 print, every step logged.
- Live: https://student69-debug.github.io/THK-Repair/ — GitHub Pages, branch `main`, folder root, `.nojekyll`. **A push to `main` is the deploy** (≈1 minute).
- Repo: https://github.com/student69-debug/THK-Repair (**public**: never commit student / staff data, spreadsheets, secrets, PDFs of real forms).
- Plain HTML / CSS / JS, no build, no npm. Files:
  - `index.html` — shell (sidebar, top bar, bell), script / css links with a `?v=` stamp.
  - `css/styles.css`, `js/ui.js` — **copied from Student Life** (design system: navy #111770, red #C70E14, Kanit / Sarabun; `UI.esc`, `UI.dialog`, `UI.confirm`, `UI.paginate`, `UI.numAttrs`, `UI.shrinkImage`…). The header comment says from which Student Life commit. Keep them in step by hand when Student Life changes them.
  - `css/repair.css` — this site's own styles. `js/config.js` — Supabase URL + **publishable** key only.
  - `js/repair.js` — everything else: Store (data), pages, dialogs, signature pad (copied from Student Life leave.js), A4 print, bell, 60 s refresh.
  - `img/` — logo (see below). `db/migrations/` — copies of the SQL that created the database part (see "Database").
  - `docs/specs/2026-12-08-thk-repair-design.md` — the design (one difference: roles live in table `repair_roles`, not `profiles.app_access`).

## The owner's instructions and decisions (8 Dec 2026, in order)

1. Sent a long "MASTER PROMPT — THK REPAIR & INVENTORY MANAGEMENT SYSTEM" (repair + inventory + procurement, Google Sheets + Apps Script backend).
   Claude advised against Sheets / Apps Script (no real permissions, slow, quotas, no row locking) and to use the school's existing Supabase.
2. "ถ้าแยกสามารถใช้ฐานข้อมูลที่เรามีเลยได้ไหม" → yes: **a separate website, the same database and the same staff accounts as Student Life**.
3. "เริ่มออกแบบได้เลย ชื่อ เว็บ THK-Repair" + asked whether GitHub costs extra → no: GitHub Pages on a public repo is free.
4. "นั้นทำเลย" → build **phase 1 = repair only**, without waiting for the paper form or the real approval order.
   Order of phases: **repair → inventory → procurement** (each gets its own design before building).
   Everything not decided by the owner is marked **(call)** in the design doc and may be changed.
5. The owner created the GitHub repo and turned on Pages (main / root) themself.
6. Sent a "GeneralAffairs" logo picture: "ใช้รูปนี้กับเว็บที่ทำล่าสุด" → done (see Logo).
7. "ช่วยจดคำสั่งทุกอย่างไว้ใน CLAUDE.md … จะให้ผู้ดูเรื่องนี้หรือเว็บนี้ไปทำต่อ" → this file.

Still waiting on the owner: **a photo of the paper repair form** and **the real approval order** (e.g. หัวหน้าอาคาร → รองผู้อำนวยการ?) — then adjust the print and the steps.

## How it works

- **Sign-in is shared with Student Life** (https://student69-debug.github.io/Student-Affairs---Thk/): same github.io origin, same Supabase auth storage
  (`sa-remember` = 1 → localStorage, 0 → sessionStorage; copied from Student Life store.js — keep it identical or people get signed out).
  No sign-up here: "ยังไม่มีบัญชี / ลืมรหัสผ่าน: ทำที่ Student Life". Every approved Student Life staff account may file a request.
  **Sign-in page = the Student Life look** (owner, 8 Dec 2026, screenshot of the Student Life form: "เปลี่ยนหน้า login ให้เป็นแบบในภาพ ใช้ลิ้งค์เดิม"):
  `signInScreen` / `forgotScreen` / `authPage` in repair.js reuse Student Life's CSS (`.auth-side`, `.auth-form`, `.input-ic`, `.auth-remember`,
  `.auth-google`, `.lang-switch`; `.auth-solo` in repair.css = no left picture panel). TH / EN (`LT`, localStorage `sa-lang`, shared with Student Life),
  password eye, "จดจำฉัน 30 วัน" writes `sa-remember` (same switch Student Life reads), forgot password = `resetPasswordForEmail` with redirect to
  Student Life (its "set a new password" screen). No student tab (staff only); "สมัครใช้งาน" / "ไปที่ Student Life" link to Student Life.
- **Roles** (table `public.repair_roles`, any mix per person): `approver` (ผู้อนุมัติ), `technician` (ช่าง), `admin` (ผู้ดูแลระบบแจ้งซ่อม).
  **THK-Repair admins are its own, apart from Student Life (owner, 8 Dec 2026: "แยก admin กับ แอพ student life")**: only `repair_roles` counts;
  a Student Life admin has no repair power unless given a role here. A repair `admin` counts as every role (approver, technician, storekeeper)
  in `private.repair_has`. Roles are set on **ผู้ใช้และสิทธิ์** (repair admins only; staff list via `repair_staff_list()` because profiles are
  readable only by Student Life admins) → tick → บันทึก in the row. The last repair admin cannot be removed. First admin: sirisak.wich@thk.ac.th
  (migration `20261208150000_repair_admin_separate.sql`, applied 8 Dec 2026, 16 rolled-back checks PASS).
- **Flow / statuses:** draft (ร่าง) → pending_approval (รออนุมัติ) → approved (รอมอบหมายช่าง) or rejected → assigned → in_progress ⇄ waiting_procurement (รอจัดซื้อ / อะไหล่) → completed; cancelled (requester, before approval).
  - Submit needs the requester's on-screen signature; the DB issues the number `<AIR|ELEC|PLUMB|PLACE>-<พ.ศ.>-0001` (per category per Buddhist year, row-locked counter, never duplicated).
  - Approve = an approver, not their own request, with an on-screen signature (+ its sha256); the first one wins. Reject needs a reason.
  - Assign only to someone with the technician role. Done needs work note, result (fixed / partial / not_fixed), materials (≤50 rows: name, qty, unit, cost), cost, after photos (≤5), technician signature.
  - Every step appends to `log` (who, when, note). Nothing is ever deleted (cancel only).
- **Pictures** (request photos ≤5, after photos, three signatures): private bucket `repair-files`, path `<request id>/<kind>-<ts>.jpg`, shown through signed links; never data URLs in rows.
  Copied to the school Google Drive folder "เก็บรูปภาพในระบบ" as `แจ้งซ่อม/<พ.ศ.>/<doc_no>/<file>` by Student Life's `drive-sync` (the page calls it after upload; a 15-minute cron retries anything missing).
- **Notifications:** `private.push_notify` (Student Life's bell inbox + Web Push): submit → approvers, approve / reject → requester, assign → technician, done → requester + approvers.
  Text is generic + doc_no, link `#/repair` → Student Life's main.js forwards that route to `../THK-Repair/` (Student Life commit 4d8b082).
- **Pages** (hash routes): `#/` หน้าแรก (cards + waiting on me + my latest) · `#/new`, `#/edit/<id>` form · lists mine / approve / work / all with filters ·
  `#/r/<id>` detail with the step buttons + history + print · ผู้ใช้และสิทธิ์ (admin) · bell = items waiting on me. Data refreshes every 60 s while open.

## Database (Supabase project `rkgieumuwmsfjczradir`, shared with Student Life)

- Created by `db/migrations/20261208120000_repair_app.sql` (run by the owner in the Supabase SQL Editor on 8 Dec 2026)
  and `20261208130000_repair_tables_select_only.sql` (revokes the default insert / update / delete that Supabase grants to `authenticated` on new tables).
  The master copies live in the owner's private folder `D:\Ai\claude\db\migrations\` (local git); the copies here are for reading.
- Tables: `public.repair_requests` (all columns nullable after the core ones, so later additions don't break), `public.repair_roles`, `private.repair_counters`.
  RLS on, **select only** for `authenticated`, nothing for `anon`, Student Life's `zz_readonly_guard` trigger on both public tables (executive accounts are read-only).
  Read = own request, the assigned technician, any repair role, Student Life admin, executive.
- Writes only through SECURITY DEFINER RPCs with `search_path ''`, each re-checking role + status with `for update`:
  `repair_save(p jsonb)`, `repair_action(p_id uuid, p_action text, p jsonb)` (cancel | approve | reject | assign | start | wait | resume | done),
  `repair_people()` (for the assign picker), `repair_set_roles(p_user uuid, p_roles text[])` (Student Life admin; logged to registry_history 'สิทธิ์ระบบแจ้งซ่อม').
  Helpers: `private.repair_has(role)`, `repair_log`, `repair_file_mine`, `repair_staff`, `repair_upload_ok(name)` (storage upload policy by step).
- Drive: a `repair-files` branch in `public.drive_sync_target` + the bucket in `private.drive_retry_list`. The drive-sync edge function SOURCE lists `repair-files` in BUCKETS
  but the deployed version (v11) was **not redeployed** — direct copies from the page are refused, the 15-minute retry copies them. Redeploy drive-sync to make copies immediate.
- Security check: section 64 of the owner's `D:\Ai\claude\security\security-check.sql` (11 checks, all PASS rolled back on 8 Dec 2026). Advisors: only the accepted kinds.
- **Never put an array into `profiles.app_access`** (Student Life's `log_staff_profile` casts every value `::boolean` and would fail). **Never name a plpgsql variable like a column it selects.**
  PostgREST runs with safeupdate: every UPDATE needs a WHERE, even inside a definer function.

## Rules that apply here (the owner's standing rules from Student Life — same school, same people)

1. **Security on every change, page-only too:** every value from the DB or a user goes through `esc()` before it goes into HTML; no keys / secrets / personal data in code or commits;
   hiding a button is never the protection — the database must refuse. New tables: RLS on, policies `to authenticated`, revoke default write grants, `zz_readonly_guard` trigger.
   New RPCs: SECURITY DEFINER + `search_path ''` + check role inside + no `anon`. Test each role in a rolled-back transaction. Only the publishable key in the site.
2. **Responsive every time, even a colour change:** check 375, 768 and 1280 px — page never wider than the screen, no button outside it, main buttons 44 px on phones; dialogs = `UI.dialog` (full-screen sheet on phones, ✕ always visible, never closes on an outside tap); no `confirm()` / `alert()` / `prompt()` — use `UI.confirm`.
3. **Number fields** use `UI.numAttrs(kind)` (phone = 10 digits from 0).
4. **Pictures and uploaded documents** go to a private bucket + Google Drive copy, never inside a table row. Printed forms are drawn from data, not stored.
5. **The bell:** anything waiting on a person appears in the bell + a Web Push with a generic text (no names of students).
6. **Performance:** no request per row, select only needed columns, no new timers outside the existing 60 s refresh, index every new foreign key / filter column.
7. **Every css / js / image link in `index.html` carries `?v=<stamp>`, all the same value; bump it on every change** (Pages caches 10 min). Current: `?v=20261210p` (manifest.webmanifest icons and `V` in sw.js still say f: bump them only when those files change; the form's logo link in `formHtml` says g).
8. After each change: `node --check js/repair.js`, check the widths, commit with a clear message, `git push`, wait ~1 min, open the live URL, tell the owner to press **Ctrl+F5**.
   A DB change = a new migration file (`<yyyymmddhhmmss>_<name>.sql`) here and in the owner's `D:\Ai\claude\db\migrations\`, applied in Supabase.
9. Never print personal data to the chat; never read the School Connex password sheet ("รหัส") of the advisor spreadsheet.

## Testing tips

- Headless Chrome with `--virtual-time-budget` hangs on `sb.auth.getSession()` when the site is served from localhost (Student Life does the same) — a test artifact.
  Locally, test with a fake `window.supabase` (in-memory lists) or test the live github.io URL. Headless windows are ≥500 px wide: test 375 px inside an iframe.
- Signed out, the live page shows the sign-in card (checked 8 Dec 2026 at 500 px with the new logo).

## Logo (8 Dec 2026)

"GeneralAffairs" logo sent by the owner (original not in the repo). `img/favicon.png` 64 px, `img/apple-touch-icon.png` 180 px, `img/logo.png` 256 px =
the emblem only (word mark cut off, white margin; used in the sidebar circle and the print header); `img/logo-full.png` 400×317 = the whole logo on the sign-in card.
Made with PowerShell System.Drawing (no Pillow on the owner's PC). Commit a85e829.

## Phase 2: คลังพัสดุ (8 Dec 2026, evening)

Owner: "ทำต่อ" → chose phase 2 (inventory); answers: **materials / spare parts only** (no ครุภัณฑ์ register), **technicians withdraw by
themselves** for their own assigned job, **an Excel list of the current stock exists** (to be imported by the storekeeper / admin in the browser,
never through the chat); then "ทำหน้าเว็บคลังพัสดุต่อเลย". Design: `docs/specs/2026-12-08-thk-inventory-design.md`.

- **Database** `db/migrations/20261208140000_inventory_app.sql` — **installed on the real project 8 Dec 2026** (it was found already in place,
  run from the SQL Editor, so it is not in `supabase_migrations.schema_migrations`; catalog checked = identical to the file). After install
  `db/tests/inventory_check.sql` (without the migration part) = 26 / 26 PASS rolled back, 0 rows left; security advisors = only the accepted
  kinds (definer RPCs for authenticated, `private.inv_counters` RLS without policy = no access by design; no new anon function). Contents:
  - role **`storekeeper`** (เจ้าหน้าที่พัสดุ) added to `repair_roles` (check constraint + `repair_set_roles` + Thai label); `private.inv_keeper()` = storekeeper or repair admin.
  - `public.inv_items` (code `<AIR|ELEC|PLUMB|PLACE|GEN>-nnnn` from `private.inv_counters`, name + unit unique case-insensitive, min_qty, qty, avg_cost, active)
    and `public.inv_moves` (kind in / out / return / adjust, signed qty, unit_cost, qty_after, request_id, ref, note, by). Select only for
    authenticated; read = any repair role, Student Life admin, executive; ordinary staff 0 rows; `zz_readonly_guard` on both; nothing for anon.
  - Writes only via `inv_item_save(p)`, `inv_move(p)`, `inv_import(rows)` (definer, `search_path ''`), all through `private.inv_apply`:
    item row locked, **stock never below 0**, moving average cost on receipts, every move logged, one push "พัสดุใกล้หมด" to storekeepers
    (else admins) when an item first drops to its minimum. in / adjust / general withdrawal / import = storekeeper or admin;
    out / return for a job = its assigned technician (assigned / in_progress / waiting) or storekeeper / admin (also approved);
    return ≤ what that job took; adjust needs a reason; import = all rows or nothing (≤ 3,000), matched by name + unit, stock set by one 'adjust' move.
  - Nothing is ever deleted: an item is switched off (`active` false), its history stays.
- **Site** (js/repair.js, css/repair.css, `?v=20261208c`): menu **คลังพัสดุ** (`#/inv`, anyone with a repair role): cards (รายการ / ใกล้หมด / หมด / มูลค่า)
  → tabs รายการพัสดุ (search, type, show switched-off) · ความเคลื่อนไหว (one month, kind filter) · รายงานประจำเดือน (received / used value,
  per type, top 10 used, jobs) + CSV exports; item dialog (details, history 200, buttons รับเข้า / เบิกใช้ทั่วไป / ปรับยอด / แก้ไข for keepers);
  Excel import dialog (template download, preview: ready / new / existing / bad rows / duplicate names / blank; header found in the first 10 rows,
  aliases in `ALIAS`). Job page: card "พัสดุที่เบิกใช้ในงานนี้" (net use per item, value, history) with เบิกพัสดุ / คืนพัสดุ; the close-job form
  fills "วัสดุที่ใช้" and the cost from the net withdrawals (editable; free rows for things bought on the spot). Bell + home card: low stock for keepers.
  Roles page: column เจ้าหน้าที่พัสดุ. Items load at sign-in for repair-role holders (≤ 3,000 rows); moves only per item / job / month;
  the 60 s refresh reloads items only on `#/inv` or a job page. Before the migration the site still works (items list empty).
  Also fixed: the number cards' classes (`stat-ic`, `stat-label`, `stat-val`, `tone-*`) had no CSS — phase-1 home cards were unstyled.
- **Checked:** headless Edge with a fake database (made-up data) at 375 (iframe) / 768 / 1280 px: 13 pages and dialogs, no JS error,
  page never wider than the screen, no button outside it; screenshots looked right; submit payloads (job withdrawal, adjust needs a reason)
  and the Excel parser (header row 3, commas, 2 decimals, type words, missing unit / word as number refused, duplicates, blank rows).
  `node --check` not run (no Node on this PC); the browser loaded the file without errors.
- **Not tried:** real accounts, a real Excel file, a real push. **Not built:** item photos, barcodes / QR, several stores, lots / expiry,
  purchase requests (phase 3 will start from the low-stock list).
- **Shipped 8 Dec 2026:** DB installed (above); site pushed as commit af6a998 (`?v=20261208c`, live checked). Git for Windows 2.56 was installed
  on this PC (`C:\Program Files\Git\cmd\git.exe`, not on PATH in the Claude shell); the GitHub sign-in is stored by Git Credential Manager
  (the first push had to run in a normal PowerShell window: the Claude shell sets GCM_INTERACTIVE=never). This folder is not a git checkout
  (downloaded zip): the working clone was made in a temporary folder — clone again before the next change.
  **Still for the owner:** tick เจ้าหน้าที่พัสดุ for someone on ผู้ใช้และสิทธิ์, then import the Excel list from that account in the browser;
  copy the migration to `D:\Ai\claude\db\migrations\` and add a section for it to `security/security-check.sql` (not on this PC).

## Installable app + Web Push (8 Dec 2026, owner: "WebApp ในลักษณะของ Progressive Web App … แจ้งซ่อมผ่านมือถือปุ๊บ ทั้งมือถือและ Computer ของแอดมิน ผู้อนุมัติก็จะเด้งเตือนทันที … แอดมินเปลี่ยนสถานะงานซ่อม ผู้แจ้งก็ได้แจ้งเตือนกลับ")

- **Push pipe = Student Life's**: `private.push_notify(users[], title, body, url, tag)` writes `public.notices` (own-read RLS) and queues a push; edge function push-send delivers
  to every device in `public.push_subs` of that person. THK-Repair registers its OWN devices with the same RPCs (`push_public_key`, `push_subscribe`, `push_test`).
- **Migration repair_push** (db/migrations/20261208160000_repair_push.sql, applied; rolled-back test 10/10 PASS): `private.repair_staff(role)` = that role or a repair admin
  (no Student Life admin fallback); every repair notice links `'#/repair/r/<id>'` (low stock `'#/repair/inv?low=1'`); submit title says ด่วน / ด่วนมาก by urgency and the body has
  doc no + item; the requester is now also told when a technician is assigned (repair-assigned-req) and when work resumes (repair-resumed). Who is told: submit → approvers + repair
  admins; approve / reject / start / wait / done / admin cancel → requester; assign → technician + requester; low stock → storekeepers.
- **Site:** `manifest.webmanifest` (standalone, scope ./, theme #111770, img/icon-192 / icon-512 = logo.png on white, made with System.Drawing), `sw.js` (scope /THK-Repair/:
  no file / page / data cache; push → notification + badge +1 in the shared 'sa-badge' cache; test push reworded to THK-Repair; tap → `#/repair…` opens THK-Repair at
  `#/r/<id>` / `#/inv?…`, any other `#/…` (Student Life notices reach this device too) opens Student Life), `js/push.js` (copied from Student Life: register / state /
  enable / slot / fillAll / badge; states framed / ios-not-installed / denied / unsupported / on / off; Brave hint), repair.js: `Push.register()` at boot, `Push.slot()` on the home
  page ("เปิดการแจ้งเตือน" line, hidden once on), bell section "ที่ได้รับล่าสุด (30 วัน)" = `Store.loadNotices()` (own notices with tag repair% / inv-low, 15 newest), unread
  = after `localStorage rp-bell-seen:<uid>` (set when the bell is opened; deliberately NOT notices_seen(), which would mark Student Life notices read too), toast for new ones
  on the 60 s refresh, `Push.badge(n)`; links mapped by `noticeHref` (anything else → `#/`).
- **iPhone:** only after "เพิ่มไปยังหน้าจอโฮม" and opening from that icon (iOS 16.4+). Android / computers: Chrome / Edge ask directly.
- Checked headless with a fake database at 375 / 768 / 1280: nothing wider than the screen, bell links mapped, a `javascript:` url → `#/`, notice text escaped.
  **Not tried: a real push to a real phone / computer, the install prompt, the service worker live.** Student Life's own bell also lists repair notices; a tap there opens
  THK-Repair's home (Student Life's `#/repair…` forward drops the path).
## Request form + printed form follow the school's own (8 Dec 2026, owner sent the Google Form "แบบบันทึกแจ้งซ่อม งานอาคารสถานที่และงานสาธารณูปโภค" as PDF + a filled paper form "ใบคำร้องขอดำเนินการซ่อมงานอาคารสถานที่ และงานสาธารณูปโภค": "ปรับหน้าแจ้งซ่อมใหม่ ให้เป็น enum list เลือกรายการ และปรับไฟล์ pdf ที่ส่งออกมา ใช้ตามแบบฟอร์มที่แนบ")

- **Form (`form()` in repair.js)** = the Google Form's questions in its order: อีเมล (from the account, read only), ชื่อผู้แจ้ง (read only), **หัวหน้าอาคาร/งาน** (select `HEADS`, 13 names
  as in the Google Form), **ตำแหน่ง** (`POSITIONS`, 5), เบอร์มือถือ (10 digits), **ฝ่ายบริหาร/กลุ่มสาระฯ/งาน** (`DEPTS`, 21), รายการที่ประสงค์ให้ซ่อม, รูปภาพแจ้งซ่อม (≥ 1, ≤ 5),
  หมายเลขครุภัณฑ์, หมายเลขห้อง (outside = 000), **อาคาร** (`BUILDINGS`, 11), บริเวณสถานที่, ลักษณะการชำรุด, + our own ประเภทงาน (doc numbering / work head) and ความเร่งด่วน,
  signature, and the Google Form's "เข้าใจดังนี้ … รับทราบ" tick (page only, not stored). The Google Form's day / month questions are not asked: the submit time is the date.
  Lists are constants at the top of repair.js (`opts()` keeps an old saved value that left the list). Position / phone / department / head are remembered per device (`rp-me`).
  Drafts save without the required answers; send checks them in the page and in the database.
- **Migration repair_form_fields** (db/migrations/20261208170000_repair_form_fields.sql, applied; rolled-back test 6/6 PASS): column `building_head` (≤ 100);
  repair_save stores it and on submit requires building head, position, phone, department, building, room and ≥ 1 photo (presence + length only; the lists are not checked in the DB).
- **Print (`formHtml(x)` + css `.rq2`)** = the paper form: doc no box top right, logo, underlined title, วันที่ / เดือน / พ.ศ. of the submit (Bangkok), เรียน ผู้อำนวยการ…,
  ข้าพเจ้า … ตำแหน่ง … เบอร์ … ฝ่าย …, two-column table (item + type + first photo | ครุภัณฑ์, ห้อง, อาคาร, บริเวณ, อาการ), ลงชื่อ ผู้ขอรับบริการ (signature + name, "DR : dd/mm/yyyy hh:mm:ss")
  and หัวหน้าอาคาร/งาน (blank line + chosen name — the head does not sign in the system), รายงานผล (work note, result, materials, cost), หัวหน้างาน `WORK_HEAD[category]`
  (done / assigned technician's signature + name), ความเห็นรองผู้อำนวยการ ☐ อนุมัติ / ☐ ไม่อนุมัติ + approver's signature, name (`DEPUTY[0]` when not yet approved) and
  "รองผู้อำนวยการ กลุ่มบริหารทั่วไป", หมายเหตุ ๑–๒; after-photos on a second page. Checked: Edge print-to-PDF = 1 A4 page with sample data.
  **(call)** WORK_HEAD texts for AIR / PLUMB / PLACE and the fixed deputy name are Claude's guesses from the one example (ELEC); the sample's work-head person
  (named on the paper) is not printed — the technician who closed the job is. Change the constants if the owner says otherwise. Note: never name a class `.grid` inside the print (styles.css `.grid` = the card grid).
- **Round 2, the same day (owner: building auto-fill, no student choices, TH Sarabun, school logo, signature layout, file name; ?v=20261208h):**
  choosing หัวหน้าอาคาร/งาน fills อาคาร (`HEAD_BUILDING`: the code in brackets → อ.1–อ.9 = อาคาร n, อ.ชค = อาคารชั่วคราว, โรงฝึกงาน, ส่วนกลาง = นอกอาคารเรียน;
  still editable); ตำแหน่ง has no นักเรียน and the department list has no นักเรียนอาสาตัวแทน (old saved values still show through `opts()`).
  Print: font **TH Sarabun New 16pt, all black** — the two .ttf files are bundled in `fonts/` (copied from this PC's installed fonts; SIPA's free Thai national font,
  redistribution allowed) and loaded only by `.rq2` (printForm waits for `document.fonts.load`); logo = the school emblem `img/school-logo.png` (240 px, from the
  picture the owner sent); the requester block is laid out like the head's: ลงชื่อ ……(signature)…… ผู้ขอรับบริการ / (name) / DR : dd/mm/yyyy hh:mm:ss.
  **PDF file name** = `pdfName(x)` = "<requester name> dd_mm_yyyy hh_mm_ss" (Bangkok time of sending, CE year, like the school's old files), set as document.title
  while printing (Chrome / Edge "Save as PDF" uses it; restored on afterprint). Checked: Edge print-to-PDF = 1 A4 page in THSarabunNew; 13 / 13 heads map to the
  right building. Not checked: Safari / iPhone print (they may ignore the title for the file name).

- **Round 3 (8 Dec 2026, ?v=20261208j):** department list splits "ฝ่ายบริหารงานบุคคลและกิจการนักเรียน" into **ฝ่ายบริหารงานบุคคล** and **ฝ่ายบริหารกิจการนักเรียน**
  (requests already saved with the old name keep it: `opts()` shows it); **one repair photo only** ("อัปโหลดรูปภาพการแจ้งซ่อม 1 รูป"): the picker takes one file, a new
  pick replaces the old, an older draft keeps its first photo. The database still accepts up to 5 (repair_save) — page-only limit, not security-relevant.

- **Round 4 (8 Dec 2026, ?v=20261208k):** no dotted lines on the print any more except under the work report (`dot(v, w, 'keep')`); the date values (day / month / พ.ศ.) and
  the names in signature brackets are centred in their spaces; the หมายเหตุ ๑–๒ footer is removed; **work head per type of job** (`WORK_HEAD` = [name, title]):
  AIR นายศิวกร กตัญญูนุสรณ์ (เครื่องปรับอากาศ), ELEC นายญาณกร วิชาชัย (อุปกรณ์ไฟฟ้า) — spelt as on the school's own form; the owner typed "ญานกร" this time,
  PLUMB นายพิสิษฐ์ สมใจ (น้ำและประปา), PLACE นายสามารถ ทรงสุภาพ (วัสดุอุปกรณ์); shown under the job-type chips in the form ("หัวหน้างาน: …") and printed in brackets
  on the work-head line, which now has no signature picture (signed with a pen; the technician's own signature is still on the request page, not on the form).
  Signatures (all pads) are saved cut to the drawn strokes + 8 px, so they sit centred between "ลงชื่อ" and the title; older signatures keep their empty space.

## Home dashboard, the same for every role (8 Dec 2026, owner sent a screenshot of the old "งานสาธารณูปโภค Utilities THK" board: "ทุกคน ทุก role จะเห็นเหมือนกัน · สถิติการแจ้งซ่อมสะสมแต่ละอาคาร แยกสีตามประเภทงาน · กราฟสัดส่วนประเภทงาน · คิวสถานะกำลังดำเนินการซ่อมขณะนี้ จัดเรียงให้สอดคล้องกับการเปลี่ยนสถานะของผู้มีสิทธิ์อนุมัติ")

- **Migration repair_dashboard** (db/migrations/20261208180000_repair_dashboard.sql) — **NOT applied yet: the Supabase tools were not connected in that session; the owner runs it in the SQL Editor.**
  `public.repair_dashboard()` (SECURITY DEFINER, search_path '', staff only, authenticated execute, no anon) returns counts only: by_building (building × category, every
  sent request except drafts / cancelled), by_category, by_status, and the open queue (approved / assigned / in_progress / waiting_procurement) with doc no, category, status,
  urgency, building, room, place (≤ 60 chars) — no names, phones, symptoms, photos or signatures (a requester may otherwise read only their own rows).
  Queue order per category = in_progress → waiting_procurement → assigned → approved, each by the time of that step (started_at / assign_at / approve_at), so the
  cards move as the approver and technicians change the status.
- **Site** (`dashHtml()` in repair.js, css `.dsh*`): header (school emblem, school name TH / EN, "งานสาธารณูปโภค Utilities THK"), four queue cards
  (AIR blue / ELEC orange / PLUMB teal / PLACE purple; card colour by the first job's status: green กำลังซ่อม, amber รอจัดซื้อ, blue มอบหมาย / อนุมัติแล้ว, grey ไม่มีงานค้าง;
  big doc no, building, room or place, "คิวถัดไป" up to 3 + count), stacked bars per building coloured by type of job (building order = the form's BUILDINGS list),
  donut with totals and %, line "เสร็จแล้ว / ไม่อนุมัติ / รออนุมัติ". A doc no links to the request only when the person may already read it. Loaded with the home page
  (`Store.loadDash`) and every minute while on the home page (redrawn only when something but the time changed). Until the migration runs the card says
  "ภาพรวมยังไม่พร้อม". 4 columns ≥ 1100 px, 2 columns below, phones 2 per row. Checked headless with made-up numbers at 375 / 768 / 1280 (+1366): nothing wider than the screen.

## Round 5 (8 Dec 2026 night, ?v=20261208l): name TK-ONE SERVICE, admin approves, จัดซื้อ-จ้าง, print, sidebar

- **Name:** the site is now **TK-ONE SERVICE · กลุ่มบริหารงานทั่วไป** (sidebar, page title, PWA manifest, sw notification title, sign-in footer); the school line stays.
  The repo / URL / folder are still THK-Repair (renaming them would break links and installed apps).
- **Sign-in:** logo fills its round frame (`transform: scale(1.12)`, 96 px, 76 px on phones) and the welcome block is centred (`.auth-solo .auth-welcome`).
- **Admin approves (migration repair_procurement_admin_approve, applied):** a repair admin already counted as an approver; now a repair admin may also approve their OWN
  request (a plain approver still may not). Site: `canApprove(x)` used by the bell, the card, the รออนุมัติ list and the button. Note: on 8 Dec 2026 the only approver
  account was also an admin, so the test of "approver-only may not approve own" used a temporary role (rolled back).
- **จัดซื้อ-จ้าง (same migration):** status waiting_procurement is shown as **จัดซื้อ-จ้าง** everywhere (badge, dashboard, detail, print report line
  "จัดซื้อ-จ้าง: <kind>: <reason>"). It can start from assigned or in_progress (internal technician could not fix it), by the assigned technician OR an approver / admin
  (`procOk`), dialog = kind (จัดซื้อวัสดุ / อะไหล่, จัดจ้างช่างภายนอก, จัดซื้อและจัดจ้าง) + reason (stored together in wait_note); requester AND approvers / admins
  (except the caller) are notified (tag repair-procure). From จัดซื้อ-จ้าง: "กลับมาซ่อมต่อ" (→ in_progress) or "บันทึกผล (จัดซื้อ-จ้างเสร็จ)" by the technician or an
  approver / admin; an approver may NOT record done outside จัดซื้อ-จ้าง. Rolled-back test 9 / 9 + 1 PASS.
- **Print:** `@page` margin 0 → the browser prints no header / footer; the PDF file name (`pdfName`) is printed at the top right corner (`.fname`);
  approver's signature, name and date are no longer printed — only the ✓ in อนุมัติดำเนินการ, and the bracket always says นางสาวอรอนงค์ ครองพงษ์;
  the work-head line shows the technician's signature only when the job is completed (the name in brackets stays the work head of the job type);
  every signature on the print is cut to its strokes at print time (`trimSignImg`: fetch the signed link → canvas → PNG data URL; failure keeps the original), so old
  signatures sit centred too. Checked: 1 A4 page.
- **Dashboard:** "งานอาคารสถานที่และสาธารณูปโภค" / "Facility & Utilities"; queue per type ordered by urgency (ฉุกเฉิน → เร่งด่วน → ปกติ) then the lower doc number
  (`URANK`, `docKey`), sorted in the page.
- **Sidebar:** groups that fold (แจ้งซ่อมอาคารสถานที่, คลังพัสดุ, ระบบ; `data-fold`, saved in localStorage tk-nav-fold) and, on computers (> 820 px), the ☰ button
  narrows the sidebar to icons (`.shell.nav-mini`, saved in tk-nav-mini); a group button in the narrow mode opens the full sidebar. Phones keep the slide-in menu.
  Future services (จองห้องประชุม, ขอใช้รถ, งานความปลอดภัย) = one more `grp(...)` each in `nav()`.

## Next module: บริการกิจกรรม (event / service booking) — DESIGN ONLY, waiting for the owner's approval (8 Dec 2026)

- The owner pasted a long brief ("TK-ONE SERVICE MANAGEMENT SYSTEM" + "PRE-APPROVAL VALIDATION & EVENT MANAGEMENT") that says: no code before the
  ER diagram, workflow, data dictionary, security design and UI prototype are approved. Claude did Phase 1 (read-only look at the database) and
  wrote the review package: **docs/specs/2026-12-08-tk-one-service-booking-design.html** (also a private claude.ai page:
  https://claude.ai/artifact/ByurRq1cQMjGCsBcwHpVty). **Nothing was built and the database was not changed for this module.**
- Phase 1 facts it rests on: accounts = Supabase auth + profiles (no new user table); per-app roles pattern (repair_roles, sv_roles); `sv_rooms`
  (188 classrooms of the room-check app, no capacity) and `tt_slots`/`tt_periods` (timetable with places incl. โดม) can feed room conflicts;
  `inv_items` is consumable stock, not lendable equipment; notices + push_notify and private buckets + drive-sync exist.
- Proposed (ADR-01…08 in the page): module inside this site (js/svc.js, sidebar group), 16 new `svc_*` tables, svc_roles (unit × role), svc_rooms /
  svc_equipment new, holds with tstzrange + exclusion constraint (btree_gist) + advisory locks, check on submit / confirm on approve, gate
  READY_FOR_APPROVAL computed in the database with check_version invalidation, override only by an `override` role with a reason, svc_audit
  append-only, settings in svc_settings (nothing hard-coded). Delivery A (booking + checks + approval + calendar) → B (tasks, checklists, photos)
  → C (repair / inventory links — needs a column in repair_requests, ask first — reports).
- Open questions for the owner are listed at the end of the page (rooms + capacities, units and people, approval rules, lead times, who may override,
  whether student accounts may book).
- **Owner's answers, 8 Dec 2026 (design page updated, version 2):** the store (คลังพัสดุ) is used ONLY by repair requests — never link it to
  this module; bookable places = หอประชุมอินทนิลฮอล · ห้องประชุมพลอยอินทนิล · ห้องประชุมเพชรอินทนิล (owner typed "เพรช") · ห้องประชุมแก้วอินทนิล · TK Dome;
  book at least 7 and at most 30 days ahead; teachers / staff only (is_staff). Still open: ADR approval, room capacities / keepers / hours
  (and whether TK Dome = "โดม" in tt_slots), units and people, approval rule + who may override. Not started building.
- **Phase A BUILT and live (9 Dec 2026, owner: "เริ่มระยะ A ได้เลย"; ?v=20261209a):**
  - **Database** (migration file db/migrations/20261209090000_svc_phase_a.sql, applied in three parts svc_phase_a_1_tables / _2_helpers_checks / _3_rpcs —
    **never run the file again**; the owner once pasted it in the SQL Editor after part 1 and got "svc_settings already exists", nothing else changed):
    11 tables svc_settings (rules / units / kinds jsonb), svc_rooms (5 rooms seeded, capacity NULL until the admin enters it, tt_place NULL — "TK Dome =
    โดม" not confirmed), svc_equipment_cats (sound, screen, projector, mic → substitute mic_wired), svc_equipment (none seeded), svc_roles (unit × staff / lead,
    '*' × approver / override), svc_bookings, svc_booking_services, svc_holds (tstzrange; EXCLUDE gist room_id extensions.gist_uuid_ops + span where confirmed),
    svc_checks, svc_reviews (per check_version), svc_audit; private.svc_counters (EV-<พ.ศ.>-nnnn). RLS on all, select-only grants, zz_readonly_guard on all.
    Read: requester, or svc_reads_all (TK-ONE admin = repair_roles admin, approver, override, executive), or a staff / lead of a unit the booking needs
    (private.svc_unit_bookings, set-based); child tables = readers of the booking. Writes only: svc_save (create / edit / submit; lead time 7–30 days counted
    from submitted_at; key edits after sending → check_version+1, opinions expire, holds tentative, back to pending_review), svc_review (unit staff / lead or
    admin; room unit may set setup / teardown minutes), svc_decide (approve with advisory locks per equipment category + full recheck + confirm holds;
    reject / revise / info / modify need a reason; override only svc_roles override + reason ≥ 10; small room-only request ≤ small_max_people may be decided
    by the room unit lead; requester never approves own unless TK-ONE admin), svc_cancel, svc_recheck, svc_calendar (place / time / title only),
    svc_admin_room / _equipment / _roles / _rules (TK-ONE admin). private.svc_run_checks = info, lead time, room (confirmed overlap = CONFLICT or
    ALTERNATIVE_AVAILABLE + alternatives, other pending = PENDING_CHECK), capacity, opening hours, timetable (tt_slots when tt_place is set), equipment per
    category (free = active items − out of service − confirmed holds in the span; substitute category → ALTERNATIVE_AVAILABLE), unit opinions (missing =
    blocking), staff per unit (members − staff_needed of approved overlapping events). private.svc_refresh moves pending_review ⇄ ready_for_approval.
    Notifications via push_notify, tags svc-*, urls '#/repair/svc/r/<id>' (sw.js maps them to '#/svc/r/<id>').
    Rolled-back test 16 / 16 PASS (gate, reviews, other teacher cannot read, approve, conflict + insufficient after approval, gate refuses, exclusion stops a
    forced double room, 3-day request refused, edit after approval re-checks, parent account refused, anon none, no direct writes, audit). Advisors: only
    the accepted "authenticated can run definer function" kind for svc_*.
  - **Site:** js/svc.js (`window.Svc`, loaded BEFORE repair.js), routes #/svc (my requests / waiting on me / all I can see), #/svc/new + edit/<id> (form:
    title, unit, phone, date, start–end, room or other place, attendees, budget, service tiles with qty + detail, live hints for lead days and capacity),
    #/svc/r/<id> (overview + pre-approval dashboard: checks with blocking badges and alternatives, the room's day bar with setup / teardown and other events,
    unit opinions with the per-unit checklist `CHK`, decision buttons, history), #/svc/cal (week × rooms), #/svc/admin (rooms, equipment, people / roles via
    repair_staff_list, rules). repair.js: window.TK {Store, setPage, me, DEPTS, render}, sidebar group "บริการกิจกรรม", bell lines `Svc.waiting()`, notices
    filter includes svc%, Svc.init + loadList at boot. Checked headless with a fake database at 375 / 768 / 1280: no errors, nothing wider than the screen,
    review / modify dialogs open full-screen on phones.
  - **Before people use it:** the TK-ONE admin must enter room capacities (else "รอตรวจสอบ"), the equipment list, and the people of each unit + approvers
    (without unit people nobody can give the required opinions — except the admin). Not built (phase B/C): tasks, checklists after approval, photos,
    guests table, repair link, reports.

## State on 8 Dec 2026 and what is open

- Done and live: phase 1 (commit 3ac506b) + logo (a85e829). DB installed and checked.
- **Not tried yet:** a real sign-in here, a full request end to end with real accounts, a real phone, a real push, a real Drive copy. Nobody has a repair role yet.
- For the owner to do: set roles (ผู้ใช้และสิทธิ์); add `https://student69-debug.github.io/THK-Repair/**` to Supabase → Authentication → URL Configuration → Redirect URLs
  (needed for the Google sign-in button here); send the paper form + approval order.
- Not built (phase 1 non-goals / later): inventory (stock-out from repairs), procurement documents, e-mail, PDF archive of the finished form to Drive,
  QR verification on the print, a second signature (หัวหน้าอาคาร / งาน), the requester's check of the finished work, monthly report, a help-bot answer bank for this site.

## Round 6 (9 Dec 2026, ?v=20261209b, commit 76b1c85)

- Owner (two screenshots): the request form no longer shows the read-only **อีเมล** field (name is now the first field after ประเภทงาน);
  the home board header no longer has the school emblem and school name — only "งานอาคารสถานที่และสาธารณูปโภค / Facility & Utilities", left-aligned.
  The print still has the school logo (not asked). Checked headless at 375 / 768 / 1280: no error, nothing wider than the screen.

## Round 7 (9 Dec 2026, ?v=20261209c): บริการกิจกรรม → จองห้องประชุม

- Owner (picture of a meeting-room dashboard): rename the module **จองห้องประชุม**; rooms = หอประชุมอินทนิลฮอล · ห้องประชุมเพชรอินทนิล (owner types "เพรช";
  stored as เพชร) · ห้องประชุมแก้วอินทนิล · TK Dome (ห้องประชุมพลอยอินทนิล switched off, not deleted); goal = no double booking, extra services, the right
  people told and approving by role, a clear display page; date never in the past; time = period (เช้า 08:00–12:00 / บ่าย 13:00–16:30 / ทั้งวัน 08:00–16:30 /
  กำหนดเอง) + start / end in 30-minute steps; no budget field; services = ไมโครโฟน, เครื่องเสียง, ถ่ายภาพ, จอภาพ, จัดโต๊ะและเก้าอี้, อาหารและเครื่องดื่ม, รับรองแขก / วิทยากร.
- **Migration svc_meeting_rooms** (db/migrations/20261209120000_svc_meeting_rooms.sql, applied): PLOY active false + new sort; svc_settings.kinds = the 7 services
  (projector / video / stage / cleaning removed; no booking used them); check `svc_bookings_half_hour` (start / end on :00 or :30); every svc_* function's notice titles
  "บริการกิจกรรม:" → "จองห้องประชุม:" (rewritten from pg_get_functiondef: definer, search_path '' and grants kept). Rolled-back test 5 / 5 PASS
  (09:15 refused, 09:30 + mic saved, projector refused, PLOY refused, 4 active rooms).
- **Lead time:** the date picker's minimum = today + the admin's "จองล่วงหน้าอย่างน้อย" (still 7 days from the owner's 8 Dec answer), so a past date can never
  be picked; set it to 0 in ตั้งค่าห้องประชุม → เงื่อนไขการจอง to allow same-day booking. The database still checks it on submit.
- **Site:** `#/svc` = new dashboard (`dash()` in svc.js): 4 gradient cards (bookings today, rooms free now, rooms, waiting for a decision in 14 days),
  "ตารางการใช้ห้อง" = one day (‹ date › วันนี้), rows = active rooms, 07–18 h (widened for late events), pink = approved, amber stripes = waiting, red outline =
  mine, blue line = now; a tap on a free part opens the form with room / date / time (rounded to 30 min; past times refused); "การจองที่กำลังจะถึง" (next 8 in 14 days).
  Data = 1–2 calls of svc_calendar (title / time / room only; an event links to its page only for its requester, approvers, or people who already read it).
  My requests moved to `#/svc/mine`. Form: room required (no "other place" any more), period chips + two 30-minute selects, no budget (sent empty).
  Sidebar group "จองห้องประชุม": ภาพรวมห้องประชุม / จองห้องประชุม / คำขอของฉัน / รอฉันดำเนินการ / ปฏิทินรายสัปดาห์ / ตั้งค่าห้องประชุม.
  Checked headless (fake database) at 375 / 768 / 1280: no error, nothing wider than the screen (the timeline scrolls inside its card on phones, room names stay).

## Round 8 (9 Dec 2026, ?v=20261209d): book from today, no งานกิจการนักเรียน, notices by role

- Owner: "ตั้งจองล่วงหน้าเป็น 0 วัน · กลุ่มงาน / ฝ่าย ตัดการเลือกกิจกรรมนักเรียนออก · หลังจากที่อนุมัติและให้ความเห็นแล้ว แจ้งเตือนให้เจ้าหน้าที่ทราบตาม role".
- **Migration svc_notify_roles** (db/migrations/20261209140000_svc_notify_roles.sql, applied): rules.min_days_ahead = 0 (the date picker starts today; a past
  time is still a blocking check). Trigger `svc_review_push` on svc_reviews: an opinion tells the requester ("<ฝ่าย> ให้ความเห็นแล้ว (พร้อม / มีเงื่อนไข / ยังไม่พร้อม)")
  and the other staff / lead of that unit (not the one who wrote it); the old not-ready push in svc_review is switched off (`if false`). Trigger `svc_approved_push`
  on svc_bookings (status → approved): each unit's staff + lead get their own notice "อนุมัติแล้ว · <ฝ่าย>" with doc no, date / time, room and what to prepare
  (their services × qty; the room unit "เตรียมห้อง n คน"); svc_decide's approve push now goes to the requester only. Approvers are still told when a request
  passes the gate (svc-ready). Rolled-back test PASS (requester 1, colleague 1, reviewer 0; av got "ไมโครโฟน 2", room got "เตรียมห้อง 20 คน"; units got no duplicate).
- Site: the booking form's กลุ่มงาน / ฝ่าย list leaves out "งานกิจการนักเรียน" (the owner wrote "กิจกรรมนักเรียน"; the closest item; an old booking keeps its value);
  the repair form's list is unchanged. Lead-time text: "จองได้ตั้งแต่วันนี้ ถึง 30 วันข้างหน้า". Checked headless at 375 / 768 / 1280.

## Round 9 (9 Dec 2026, ?v=20261209e): home portal, repair board in the menu, room capacities

- Owner: capacities — TK Dome biggest, หอประชุมอินทนิลฮอล next, เพชร 80, แก้ว 50 (**Dome and Hall numbers not given yet**: only เพชร 80 / แก้ว 50 were set,
  by a direct update of svc_rooms; the admin page can set the other two); move the repair board (picture 1) into the repair menu; "design the home page".
- **`#/board` ภาพรวมงานซ่อม** = the old home (queue cards, building bars, donut, number cards, waiting table, my latest), first link of the repair group.
  The 60 s refresh reloads repair_dashboard on `#/` and `#/board`.
- **`#/` = TK-ONE SERVICE portal** (`home()` in repair.js, css `.hm-*`): greeting banner (date, name, buttons แจ้งซ่อม / จองห้องประชุม), push slot,
  "รอคุณดำเนินการ" = repair items waiting on me + booking requests waiting on me + low stock, in one list; "บริการ" tiles — แจ้งซ่อม (open jobs school-wide
  from repair_dashboard, my unfinished), จองห้องประชุม (bookings today, rooms free now), คลังพัสดุ (repair-role holders: items, low), ขอใช้รถ and
  งานความปลอดภัย greyed "เร็ว ๆ นี้" (placeholders for the next modules); "ห้องประชุมวันนี้" (svc_calendar of today, re-read at most once a minute) and
  "คำร้องแจ้งซ่อมล่าสุดของฉัน" (5). A new module = one more `tile(...)` and its waiting items in `waits`. Checked headless at 375 / 768 / 1280.
- The owner's message ended with "มีอีกงานที่กำลังจะทำเพิ่มคือ" (cut off) — ask what the next service is.

## Next: ขอใช้รถ + งานรักษาความปลอดภัย — DESIGN ONLY, waiting for approval (9 Dec 2026)

- Owner: "กำลังจะทำงานขอใช้รถ และงานรักษาความปลอดภัย ***เริ่มทำได้แต่ให้อนุมัติการสร้างก่อน***" → **nothing built, database untouched** (checked: no vehicle /
  security tables exist; Student Life's role `security` = the gate-TV account, not people).
- Design page: docs/specs/2026-12-09-vehicle-security-design.html (also private claude.ai page https://claude.ai/artifact/K3mg1U1pXKP83CdDMyiZbf).
  Vehicle: request → vehicle unit assigns vehicle + driver (exclusion constraints per vehicle and per driver, seats, maintenance, buffer) → approver → driver
  records mileage out / back; tables veh_vehicles / veh_requests / veh_trips / veh_roles / veh_audit; day timeline like the rooms; print the school's form.
  Security: parts ก duty roster + duty log, ข incident reports (+ send to repair), ค QR checkpoint patrol; tables sec_*. Shared rules: RLS, RPC-only writes,
  Drive copies, mobile-first, home tiles. Questions for the owner listed at the end; proposed order: vehicles first.

## Round 10 (9 Dec 2026, ?v=20261209f): Fernly-style theme in blue + home carousel

- Owner sent a "Fernly" dashboard screenshot: "หน้าแรกแสดงผลดีแล้ว … อยากปรับอารมณ์ของทั้งหมด เช่น tabs, card, sidebar, dropdown menu, modal, toast, switch, เพิ่ม carousel ด้วยก็ดี
  ให้เป็นตรีมสีน้ำเงินตามเดิม แต่ให้อิงตามแบบที่ให้".
- **css/theme.css** (new, loaded LAST, after styles.css + repair.css; looks only, no markup change needed): soft grey page (#F2F4F9), white sidebar with the active
  link as a navy-gradient pill, floating top bar with round icon buttons and a pill user chip, cards radius 20 + soft shadow, number cards in `.cards-row`:
  the FIRST is filled navy, every link card has a round ↗ at the top right; pill buttons (primary = navy gradient), tabs = segmented pill (`.on` and `.active`),
  chips / radio chips filled navy when chosen, inputs + selects radius 14 on #F8F9FC with a navy chevron, bigger switch with a navy gradient, dialogs radius 24
  without the top border (phones still full-screen, radius 0), dark-navy toast cards with a round coloured icon, light table heads. styles.css stays a copy of
  Student Life — **put THK-only look changes in theme.css, not in styles.css**.
- **Home carousel** (`carousel(id, slides)` + `bindCarousel(id)` in repair.js, css `.cr-*`): replaces the old greeting banner (`.hm-hero` css left unused).
  Slides: greeting + waiting count + buttons · repair (open jobs school-wide, mine unfinished) · meeting rooms (next booking today, bookings today, rooms free now;
  only when the room module is on) · "เร็ว ๆ นี้" vehicles + safety. Scroll-snap swipe, dots, ‹ › bottom-right on computers, arrow keys; NO autoplay (no new timer);
  the slide shown survives the 60 s redraw (`crPos`). All slide text goes through esc().
- **Phones (≤ 820 px): floating pill bottom bar** `#bnav` (index.html, filled by `nav()`): หน้าแรก / แจ้งซ่อม (board) / ห้องประชุม / เมนู (opens the slide-in sidebar);
  hidden while the menu or a dialog is open; `.content` gets 96 px bottom room so it never covers the last button.
- Checked headless (fake database) at 375 / 768 / 1280: 10 pages + 2 dialogs, no JS error, nothing wider than the screen. Note for testing: headless screenshots
  catch dialogs mid fade-in (opacity 0, looks see-through) — a test artifact, the real dialog is solid white. The scrim has no blur (cheaper on phones).

## Round 11 (10 Dec 2026, ?v=20261210b): aqua tone, home button, repair overview like the rooms, seating-plan file

- Owner (4 pictures + 2 PDFs): "ปรับภาพรวมของเว็บก่อนสร้างระบบจองรถ" — 1 home button in the navbar instead of the word หน้าแรก · 2 phone bottom bar without home, add ขอใช้รถ ·
  3 colours like picture 2 (Pantone 14-4812 Aqua Splash) · 4 seating-plan file for จัดโต๊ะและเก้าอี้ · 5 URL THK-Repair → TK One Services · 6 repair overview in the mood of
  ภาพรวมห้องประชุม · 7 no card / slide with "งานความปลอดภัย" · 8 vehicle booking (spec + school form + vehicle list).
- **Tone (theme.css):** the `--navy-*` scale of styles.css is re-pointed to deep teal (#0B3A42 … #1F7A87) with Aqua Splash #85CED1 as `--navy-300` / `--aqua`;
  page #EEF5F6; gradients, shadows, focus ring, carousel slides, select chevron, theme-color (index.html + manifest) follow. repair.css literals #111770 → var(--navy-800);
  red titles of the room dashboard → teal. Red stays for danger / "mine" outlines.
- **Home button:** round `.home-btn` in the top bar (index.html), filled when on `#/`; the sidebar no longer has หน้าแรก; the home page title is "TK-ONE SERVICE".
  Bottom bar = แจ้งซ่อม / ห้องประชุม / ขอใช้รถ (`#/veh`) / เมนู. Sidebar group "ขอใช้รถโรงเรียน".
- **`#/veh`** = placeholder page (steps of the planned system, "ยังไม่เปิดใช้"); home tile ขอใช้รถ links there with a "เร็ว ๆ นี้" badge; the safety tile is gone and slide 4 is about vehicles only.
- **`#/board`** = header like `#/svc` (title, date, คำร้องของฉัน / แจ้งซ่อม), gradient number cards (`.svc-st` blue / orange / purple / green / teal / red, `.rp-sts`
  auto-fit), the queue in a white card (category accent bar on the left, tinted by status), building bars + donut in two white cards (`.svc-dgrid`).
- **Seating plan (migration `20261210090000_svc_layout_file.sql`, applied; rolled-back test 9 / 9 PASS):** `svc_bookings.layout_file` / `layout_name`
  (check: `<id>/layout-<x>.(pdf|jpg|png)`), private bucket `svc-files` (PDF / JPEG / PNG, 10 MB), upload = requester while the booking can change (≤ 20 a day,
  `private.svc_upload_ok`), read = whoever reads the booking; `svc_set_layout(id, path, name)` (definer, requester only, needs the `tables` service, file must be
  the caller's own in that folder; null = remove; logged in svc_audit). Drive: `จองห้องประชุม/<พ.ศ.>/<doc_no>/<doc_no>_layout-<x>.<ext>` via the 15-minute retry
  (drive-sync's BUCKETS does not list svc-files, same as repair-files). Site: the จัดโต๊ะและเก้าอี้ tile shows "แนบผังการจัด" when ticked (images shrunk to JPEG 2400 px,
  PDF as is), uploaded after svc_save; the request page has a button that opens a 10-minute signed link.
- **URL:** not renamed yet — renaming the GitHub repo is the owner's step (see the reply of 10 Dec 2026). The code no longer hard-codes the repo name
  (push.js "เปิดลิงก์หลัก" uses the page's own address). After a rename: Student Life's `#/repair` forward, Supabase Redirect URLs, installed apps and
  notification sign-ups (service-worker scope) must be redone.
- **Vehicle booking:** design v2 → built in round 12 (below).
- Checked headless (fake database) at 375 / 768 / 1280: 10 pages, no JS error, nothing wider than the screen. Found + fixed on the way: push.js used `esc` (not defined there).

## Round 12 (10 Dec 2026, ?v=20261210c): ขอใช้รถโรงเรียน built, bigger sidebar text, aqua pastel cards

- Owner: sidebar font bigger · signatures: requester, head, deputy on screen, **director on paper in every case**, web notices to everyone involved by role ·
  no "งานกิจการนักเรียน" in the repair form's department list · whole app in Aqua Splash 14-4812 TCX · paler stat cards (text was hard to read) ·
  capacities TK Dome 5000, หอประชุมอินทนิลฮอล 500 · answers to the 5 vehicle questions (see the design doc v3) = go-ahead to build.
- **Look (css/theme.css, Round 12 block):** aqua gradients for filled surfaces with dark teal text (`--aqua-ink:#0B3A42`) — active menu link, primary buttons,
  active tab, chosen chips, home button, phone bottom bar, carousel; sidebar links 17 px (groups 14 px, brand 17 / 13); `.svc-st` number cards are pastel
  (blue / green / purple / orange / teal / red) with dark text, on ภาพรวมงานซ่อม, ภาพรวมห้องประชุม and คิวการใช้รถ.
- DEPTS (repair.js) no longer has งานกิจการนักเรียน — the repair form AND the room-booking form use it (svc.js keeps an old saved value).
- Room capacities: `db/migrations/20261210110000_svc_room_capacity.sql` (data only, applied): Dome 5000, Hall 500, เพชร 80, แก้ว 50, sorted by size.
- **ขอใช้รถ database** `db/migrations/20261210120000_veh_app.sql` (applied as migration veh_app): tables veh_settings (rules min / max days ahead, names printed on
  the form), veh_vehicles (plate, kind, seats, regular driver or none, fuel level, odometer, last hand-back), veh_roles (head + label / officer / deputy /
  director / admin), veh_requests, veh_holds (EXCLUDE per vehicle and per driver_user = no double booking, the first to be assigned wins), private.veh_counters
  (VEH-<พ.ศ.>-nnnn). RLS + select only + zz_readonly_guard. Writes only through veh_save / veh_action (submit, head_ok / head_no, officer, deputy_ok / deputy_no,
  director (recorded by an officer / admin from the paper), revise, cancel, return, return_ok) + veh_admin_vehicle / _roles / _settings; lists veh_heads,
  veh_staff, veh_calendar (no names). A veh admin = veh role admin or a repair admin; with no deputy role set, an admin may sign as deputy.
  Files: private bucket veh-files (memo PDF / image, signatures, fuel receipt), Drive `ขอใช้รถ/<พ.ศ.>/<doc_no>/…` by the 15-minute retry.
  Notices tag veh-*, url `#/repair/veh/r/<id>`. Seeds (DB only, not in the repo): 2 officers, 4 vehicles (seats set by the owner 10 Dec 2026: vans 10 / 10, truck 20, pickup 5 —
  confirmed), names on the form. Rolled-back tests 19 / 19 (flow, double booking, roles, anon) + 8 / 8 (return / fuel / close) PASS. Advisors: only the
  accepted "authenticated may run a definer function" kind for veh_*.
- **Site** `js/veh.js` (`window.Veh`, loaded before repair.js; uses `TK.signPad / signField / trimSignImg`, now exported): `#/veh` คิวการใช้รถ (pastel cards,
  day timeline per vehicle, upcoming, vehicle readiness cards with fuel), `#/veh/new` + `edit/<id>` (school-form fields, real-number note, memo file required,
  3–30-day window, 30-minute times, return date for overnight trips, head select, on-screen signature, live hints for date / seats), `#/veh/r/<id>`
  (steps, details, signatures, history; buttons by role: head sign / send back, officer vehicle + driver / shared trip by seats left / private / hire /
  bus / other + signature, warns about earlier unassigned requests; deputy ok / no + signature; officer records the director; hand-back dialog;
  check-in; print), `#/veh/mine|inbox|all`, `#/veh/admin` (vehicles, roles with head label, rules + names). Print = the school form
  "แบบขออนุญาตใช้รถยนต์โรงเรียนไปราชการ", TH Sarabun New 16 pt, dotted lines, director box left for a pen, PDF name `<doc_no> <requester> dd_mm_yyyy`.
  repair.js: menu group, home tile + slide, waiting list, bell lines, notices filter `veh%`, boot init, 60 s refresh reloads the vehicle list
  (skips veh/new, veh/edit, veh/admin), placeholder page removed.
- Checked headless (fake database, made-up data) at 375 / 768 / 1280: 10 pages + officer / return / director / cancel dialogs + the print, no JS error,
  nothing wider than the screen, names escaped. **Not tried: real accounts, a real upload / print, push to a real phone.**
- Still for the owner: give the deputy / director accounts the roles on ตั้งค่ารถ (until then an admin signs as deputy);
  set heads (role head + label) — requesters cannot send without one.
- **Round 12b (?v=20261210d, owner: "โหลดเฉพาะ 60 วันล่าสุด" + seats 10 / 10 / 20 / 5, set in veh_vehicles):** `Veh.loadList` reads only trips that start
  from 60 days ago on, drafts (no date) and every request still open (pending_*, approved, returned, needs_revision), whatever its date
  (`or(starts_at.gte…,starts_at.is.null,status.in.(…))`, indexed columns, ≤ 300 rows); an older request opened by link is read alone (`Veh.one(id)`).
  Lists say "เที่ยวรถ 60 วันล่าสุด และคำขอที่ยังไม่ปิดงาน". The filter was checked against the live API (parses; anon refused). Headless 375 / 768 / 1280 OK.

## Round 13 (10 Dec 2026, ?v=20261210e): จัดการระบบ (service switches + maintenance), monthly views + donuts, two fixes

- Owner (7 items + 6 screenshots). **Migration `20261210140000_tk_switches_fixes.sql` (applied as tk_switches_fixes; rolled-back tests 10 / 10 PASS):**
  - `private.tk_switch` (one row: repair / svc / veh = accepting new requests, maintenance, note ≤ 300, by_name, updated_at; RLS on, no policies).
    `tk_status()` (authenticated; returns the switches + `admin` = repair admin) and `tk_set_status(p)` (repair admin only, 42501 otherwise).
    Trigger `private.tk_gate` BEFORE INSERT OR UPDATE OF status on repair_requests / svc_bookings / veh_requests: a NEW request (insert, or draft /
    needs_revision being sent) is refused while its service is off or maintenance is on — **TK-ONE (repair) admins pass, so they can test**.
    Requests already in the flow keep moving (approvals etc. are not blocked).
  - **Fix (owner's screenshot "อัปโหลดรูปไม่สำเร็จ: new row violates row-level security policy" when approving):** `private.repair_upload_ok` still refused the
    approve signature (`sign-ok-*`) on one's OWN request although round 5 lets a repair admin approve their own — now allowed for repair admins.
  - **Fix ("column reference e is ambiguous" on ตั้งค่ารถ → บันทึก):** `veh_admin_roles` loop variable renamed `v_el` (it clashed with the alias `e`).
- **Site:** sidebar ระบบ → **จัดการระบบ** (`#/sys`, repair admins) above ผู้ใช้และสิทธิ์: three switches (แจ้งซ่อม / จองห้องประชุม / ขอใช้รถ), the
  maintenance switch, a note shown to users; each change asks with UI.confirm. Non-admins: a closed service's new / edit form shows "ปิดรับคำขอชั่วคราว";
  maintenance → the sign-in-style screen "ปิดปรับปรุงระบบชั่วคราว" (retry / sign out) at boot or within ≤ 1 min (the 60 s refresh reads tk_status;
  not while a form / dialog is open — the database refuses their send anyway); switched off → their page reloads. Admins see a yellow banner on every page.
  **"Stop the deploy":** GitHub Pages publishes every push; there is no pause switch on our side — use maintenance mode while changing things.
- Shared pieces in repair.js exported on `TK`: `donut(segs, big, small, foot)`, `kpiHead` (round 14; was kpiRow), `monthGrid(ym, events, {link, text, cls, dayHref})` (Sunday first; phones show a
  count per day, tap = day view), `thMonth`, `addMonth`, `monthRange` (= `monthDays`, ymd strings; the inventory page has its own `monthRange`), `PAL`.
- ภาพรวมงานซ่อม: building bars sorted most → least (ties by the form's order); donut card has KPI counters (all jobs full width + each type); donut centred on phones.
- ภาพรวมห้องประชุม / คิวการใช้รถ: tabs รายวัน / รายเดือน (`?v=m&m=YYYY-MM`), month grid, and a donut card "ภาพรวมการใช้ห้อง / การใช้รถ" for the month shown
  (bookings / trips per room / vehicle with hours; shared rides not counted) — one extra svc_calendar / veh_calendar call per page (≤ 31 days).
- Home carousel slide 1 has a third button **ขอใช้รถ**.
- Checked headless (fake database) at 375 / 768 / 1280: home, board, svc day + month, veh day + month, sys, maintenance screen, closed form — no JS error,
  nothing wider than the screen; the maintenance note is escaped. **Not tried with real accounts.**

## Round 14 (10 Dec 2026, ?v=20261210f): header counter, speed, review dialog fix

- Owner: the KPI row of round 13 was not wanted — "like the top right of picture 2" = the old board's small "จำนวนงาน" + big number in the card HEADER.
  `kpiHead(label, n, sub)` (exported on TK, css `.kpi-h`) sits at the right of the card head: สัดส่วนประเภทงานซ่อม "จำนวนงาน", ภาพรวมการใช้ห้อง
  "จำนวนการจอง · <month>", ภาพรวมการใช้รถ "จำนวนเที่ยวรถ · <month>". The kpi-row CSS is gone.
- **Bug "ความเห็นฝ่าย (ครั้งที่ 1)" dialog collapsed to a thin bar:** round 13's legend swatch class `.lg` matched `.dialog.lg` (styles.css's large dialog size).
  Legend rules are now `i.lg…`. **Never give a new element a class that styles.css already uses for a size / layout (`.lg`, `.grid`, `.sm`…).**
- **Speed (owner: "ข้อเสนอด้านความเร็ว คุณจัดการได้เลย"):**
  - migration `20261210160000_tk_incremental_refresh.sql` (applied): trigger `private.tk_touch` sets updated_at = now() on every UPDATE of
    repair_requests / veh_requests / svc_bookings (not callable by users) + an updated_at index on each.
  - repair.js `Store.loadNew()` = only rows with updated_at ≥ newest seen − 2 min (overlap: now() is the transaction start), merged by id, kept to 500 newest;
    used by the 60 s refresh and after every save / action (sign-in still reads the 500 newest). veh.js `V.loadNew()` the same (full re-read every 10 min,
    so trips that left the 60-day window drop out).
  - svc.js: the list is windowed like vehicles (60 days + drafts + every open status, ≤ 300; `S.one(id)` reads one booking + services + opinions for a link
    to an older one, after a re-check, an opinion or a decision — was the whole list each time); a page drawn again within 20 s reuses the list and shows
    no "กำลังโหลด…"; after a save the list is marked stale (`S.at = 0`).
  - Not done (next): one svc_calendar / veh_calendar call when the day range and the month range overlap; reading notices only when the bell count changed.
- Checked headless (fake database) at 375 / 768 / 1280: board, svc day / month / mine / detail + review dialog, veh day / month — no JS error, nothing wider.

## Round 15 (10 Dec 2026, ?v=20261210g): vehicle steps, print box, room-booking roles fix

- Vehicle request page: step 5 is "ผู้อำนวยการ" (no "(กระดาษ)"; also the status badge and the officer's button); step 6 "คืนรถ" shows only when the
  vehicle is a pickup (assigned car kind contains กระบะ, or want_kind รถกระบะ before assignment) and the requester gets the "บันทึกคืนรถ" button only
  for a pickup — vans / truck: the driver or an officer records the hand-back (the database still allows the requester; looks only).
- Vehicle print: the doc-number box at the top right is removed (the number stays in the PDF file name at the top). The repair print keeps its box.
- **Fix "column reference e is ambiguous" on ตั้งค่าห้องประชุม → บันทึกสิทธิ์:** migration `20261210180000_svc_admin_roles_fix.sql` (applied):
  svc_admin_roles loop variable `v_el`, alias `j` (same bug as veh_admin_roles in round 13). Rolled-back call as the admin = 4 roles saved.
- Owner asked: sirisak.wich@thk.ac.th gets EVERY room-booking role to test (all 6 units staff + lead, approver, override = 14 rows, by_name
  'ตั้งค่าโดยระบบ (ทดสอบ)') — **to be narrowed later by the owner** on ตั้งค่าห้องประชุม → people.
- Round 15b (?v=20261210h, owner: "คำว่ากระดาษทั้งหมดในระบบ ขอใช้รถ ให้ใช้คำว่าเอกสารแทนทั้งหมด"): every "กระดาษ" in js/veh.js → "เอกสาร"
  (history labels บันทึกจากเอกสาร, detail ลงนามบนเอกสาร, the officer's notice); migration `20261210190000_veh_paper_word.sql` (applied) patched the one
  notice text in veh_action ("รอผู้อำนวยการลงนาม (เอกสาร)"; definer / search_path '' / no anon checked after). No stored log row had the word.

## Round 16 (10 Dec 2026, ?v=20261210i): owner's go-ahead on the open items + a security test

- **One calendar call:** `TK.calOnce(fn, ranges, startKey, endKey)` (repair.js) asks svc_calendar / veh_calendar ONCE for the span of all the ranges a page needs
  (next 14 / 30 days, the day shown, the month) when it fits the RPC's 62-day limit, and cuts the answer per range in the page (same overlap rule as the RPC:
  svc span_from / span_to, veh starts_at / ends_at); otherwise one call per range as before. Rooms / vehicle overview: 2–3 calls → 1.
- **Bell:** `Store.loadNotices()` on the 60 s refresh asks only for one id newer than the newest notice held; the 15-row list is read again only when there is
  one, and at least once an hour (the 30-day window moves on).
- **Vehicle badge:** `stBadge(x)` in veh.js — status `returned` shows as "อนุญาตแล้ว" unless the vehicle is a pickup, or the viewer is an officer / the driver.
  The owner confirmed that hiding the requester's return button for non-pickups stays page-only (the database still allows it).
- **Security test (owner pasted a 15-point checklist):**
  - catalog: every repair_ / inv_ / svc_ / veh_ / tk_ table has RLS on; `authenticated` = select only on public ones, nothing on private ones; anon nothing; `zz_readonly_guard` on all public ones.
    Every definer function has `search_path ''`; no anon execute. Buckets repair-files / svc-files / veh-files are private, with a size limit and MIME list.
    Read = whoever may read the record; upload only by step; no update / delete policies.
  - **Fixed:** private.svc_counters / private.veh_counters had RLS off (no grants, private schema not served, so nothing was open) → RLS on.
    Migration `20261210200000_tk_counters_rls.sql`. Numbering still works: the counters belong to postgres, like the functions.
  - rolled-back behaviour run, 20 / 20 PASS: a plain teacher sees 0 rows of others' repairs / bookings / vehicle requests / stock / audit / files (IDOR);
    a direct UPDATE, a self-grant of admin, the role RPCs, tk_set_status, approving or cancelling another person's repair, the deputy step and a stock move are all refused;
    anon is refused on a table, svc_calendar, tk_status and repair_dashboard.
  - live: http → 301 https, HSTS on (GitHub Pages); REST with the publishable key = 401 on every table and RPC tried; no secret in any commit of the repo
    (service-role / sb_secret / JWT / private key / LINE / client_secret patterns). XSS scan of repair / svc / veh js: every DB value is escaped (esc, textContent,
    or escaped downstream by UI.toast / UI.dialog title / UI.confirm / monthGrid).
  - **Added:** a Content-Security-Policy meta in index.html (only self, unpkg, jsdelivr, cdn.sheetjs, Google fonts, our Supabase https + wss; object-src none;
    base-uri / form-action self) + a referrer policy. **A new CDN or service must be added to that CSP or it will not load.** The harness strips the CSP
    (file:// pages).
  - advisors: only the accepted kinds (anon list = Student Life's allowlist; no TK function on it).
  - **Not fixed (owner / dashboard decisions):** "Confirm email" is off (`mailer_autoconfirm` true; staff are approved by hand in Student Life); MFA now required for TK-ONE admins (round 17);
    there is no alert on unusual sign-ins (Supabase Auth logs exist, but nothing watches them); a backup restore was never tried (Pro daily backups, 7 days);
    CORS on the Supabase API is `*` (normal for Supabase: protection is RLS + the key, not the origin); GitHub Pages cannot send headers
    such as X-Frame-Options (a meta CSP cannot set frame-ancestors).
- **CSP checked on the live site (commit c73266d)** by driving headless Edge over its debugging port (CDP, real time). Results: the sign-in page draws,
  7 icons, Kanit + Sarabun load, getSession answers, Supabase fetch 200, cdn.sheetjs loads; a script from another site and a fetch to another site are
  both blocked. **Testing lesson:** `--screenshot --timeout` and `--dump-dom --virtual-time-budget` on the live github.io URL stay on "กำลังโหลด…"
  (getSession never finishes under headless timing). That made me pull the CSP for one deploy (commit ec439c0) for nothing.
  To check the live page, use CDP `Runtime.evaluate` after ~12 s of real time (a PowerShell ClientWebSocket snippet is in the 10 Dec transcript),
  or load a local copy with `<base href="https://student69-debug.github.io/THK-Repair/">` from file://.

## Round 17 (10 Dec 2026, ?v=20261210j): two-step sign-in (TOTP MFA) for admins

- Owner: "เปิด MFA ให้บัญชีผู้ดูแลระบบ".
- **Database** (migration `20261210210000_tk_admin_mfa.sql`, applied as tk_admin_mfa): `private.repair_has` counts a repair_roles `admin` row, and `private.veh_has('admin')`
  counts a veh_roles `admin` row, ONLY when the session's JWT claim `aal` = `aal2` (the person entered an authenticator code). Everything admin goes through these two
  (svc_admin, veh_admin, tk_status.admin, tk_set_status, repair_set_roles, approve-own, admin RPCs…), so skipping the screen gives no admin power.
  The same person's other roles (approver, technician, unit roles…) still work at aal1. Rolled-back test 10 / 10 PASS (aal1 refused for repair / svc / veh admin and
  tk_status; aal2 allowed; a non-admin vehicle role unaffected). Definer, search_path '', no anon unchanged.
- **Site** (repair.js `mfaScreen`, boot): an account with an admin row (repair_roles or veh_roles) whose session is not aal2 gets the screen before anything else:
  no verified factor → enrol (`sb.auth.mfa.enroll` TOTP, QR = Supabase's SVG data URL (CSP img-src data: allows it) + the secret for manual entry; old unverified
  factors are removed first) → 6-digit code → `challengeAndVerify` → boot again as aal2; with a factor → code only. "ใช้งานต่อโดยไม่ใช้สิทธิ์ผู้ดูแล" sets
  sessionStorage `tk-mfa-skip` (this tab only) and drops 'admin' from Store.roles. Sign-in to Student Life with the same account does NOT ask (Student Life
  has no check; out of scope).
- **Lost phone:** remove the factor in Supabase → Authentication → Users → the account → MFA factors (or `delete from auth.mfa_factors where user_id = …`); the next sign-in enrols again.
- Checked headless (fake auth.mfa in the harness) at 375 / 768 / 1280: enrol + code screens, nothing wider than the screen, buttons 44 px stacked.
  **Not tried with the real admin account / a real authenticator app** (also not confirmed that TOTP is enabled in the project's Auth settings — it is by default;
  if enrol fails the screen says so and the admin can carry on without admin rights).

## Round 18 (10 Dec 2026, ?v=20261210k): loading card with the logo + dot loader

- Owner (phone screenshot of the plain "TK-ONE SERVICE / กำลังโหลด…" card + the GeneralAffairs logo): put the logo on the loading screen and a dot loader.
- index.html `#gate` first paint = `.boot-card`: `img/logo-full.png` (whole logo, 180 px), TK-ONE SERVICE, `.dot-loader` (three dots teal / blue / gold bouncing,
  CSS only, stopped by prefers-reduced-motion), กำลังโหลด…; css in repair.css. Replaced as soon as boot draws the sign-in / app. Checked 375 / 768 / 1280 (screenshots).

## Round 19 (11 Dec 2026): vehicle deputy = an executive account

- Owner: "เพิ่ม email krongphong230926@gmail.com เข้าฐานข้อมูล และตั้งเป็นสิทธิ์รองผู้อำนวยการในงานขอใช้รถ". The account already existed (Student Life role **executive**).
  Added veh_roles `deputy` (by_name 'ตั้งค่าโดยระบบ (คำสั่งเจ้าของระบบ)'); the earlier deputy row stays → **2 deputies** (either may sign; the owner may remove one on ตั้งค่ารถ).
- Executives are read-only everywhere through `private.readonly_guard` (fires inside veh_action too), so the deputy step would have been refused.
  Migration `20261211090000_veh_deputy_executive.sql` (applied as veh_deputy_executive): exception like ปค.03 / sv_room_checks — an executive may
  UPDATE veh_requests and DELETE veh_holds only while holding the veh `deputy` role (veh_action still checks the step; no direct write grants).
  Rolled-back test 7 / 7 PASS (refused before the role; allowed with it; veh_holds insert and other tables still refused; not a veh admin). No site change.

## Round 20 (11 Dec 2026, ?v=20261210l): building-head signature for จัดซื้อ-จ้าง, phone-style home, vehicle notes lower

- Owner: "เมื่อไม่สามารถซ่อมได้ ต้องมีการจัดซื้อ-จ้าง หรือซื้ออะไหล่ อยากให้มีการเซ็นชื่ออิเล็กทรอนิกส์ของหัวหน้าอาคาร/งาน ด้วย หากไม่มีการจัดซื้อจ้างไม่ต้องผ่านหัวหน้าอาคาร"
  · "ปรับหน้า ui/ux ให้เหมือนรูปที่แนบ ให้คงสีโทนเดิมไว้" (a phone home screen) · "เอกสารขอใช้รถ เลื่อนบรรทัดหมายเหตุ 2 ข้อลงมาอีก".
- **Database** (`db/migrations/20261211100000_repair_proc_head_sign.sql`, applied as repair_proc_head_sign; rolled-back test 18 / 18 PASS):
  new repair role **`bhead`** (หัวหน้าอาคาร/งาน; tick it on ผู้ใช้และสิทธิ์); columns proc_head_by / _name / _at / _sign (`<id>/sign-head-*`) / _ok / _note.
  `private.repair_name_key` (strips "(…)", title, spaces), `private.repair_bheads(head)` = bhead accounts whose name matches the request's
  หัวหน้าอาคาร/งาน, else every bhead (e.g. "ส่วนกลาง"), `private.repair_head_can(head)` (+ repair admin at aal2). repair_action: `wait` (→ จัดซื้อ-จ้าง)
  clears the head's decision and pushes "รอหัวหน้าอาคาร/งานลงนามจัดซื้อ-จ้าง" to those heads (admins when none); new action **`proc_head`** {ok, note, sign}:
  signature required, reason ≥ 3 when refusing; ok → stays จัดซื้อ-จ้าง and `done` becomes possible; refuse → back to in_progress (internal repair);
  requester, technician and approvers are told. `done` from จัดซื้อ-จ้าง is refused until proc_head_ok. A bhead may read the requests waiting on them
  (read policy) and upload only their `sign-head` file. Also fixed: an approver could not upload after photos / the done signature in จัดซื้อ-จ้าง.
  **Jobs already in จัดซื้อ-จ้าง on 11 Dec now need the head's signature before บันทึกผล.** Head names must match the HEADS list (else every head may sign).
- **Site:** `canHead(x)` (admin, or bhead whose name key = the request's head, or a bhead with no other repair role — the DB decides), bell / home waits,
  detail "หัวหน้าอาคาร/งาน" line (รอลงนาม / เห็นชอบ / ไม่เห็นชอบ + name, time, note) and the signature picture, button "ลงนาม (หัวหน้าอาคาร/งาน)" → dialog
  (เห็นชอบ / ไม่เห็นชอบ, note, signature pad) → upload `sign-head` → `proc_head`; "บันทึกผล (จัดซื้อ-จ้างเสร็จ)" only after เห็นชอบ; print: the head's
  signature on the หัวหน้าอาคาร/งาน line when เห็นชอบ. `Store.staff()` ignores `bhead` (a head alone gets no repair / store staff menus). Roles page column หัวหน้าอาคาร/งาน.
- **Home (`home()`):** greeting by Bangkok time (สวัสดีตอนเช้า / บ่าย / เย็น) + big name + date; aqua card "แจ้งเตือนใหม่ n รายการ · กดเพื่อดูรายการใหม่"
  (n = the bell count, filled by `bell()` into `.hm-notif-n`; tap = open the bell); "แอปของฉัน" grid of white rounded icon tiles (4 per row on phones; red
  count badges on รออนุมัติ / งานของช่าง / คลังพัสดุ; role-based tiles); then push slot, carousel (without the old greeting slide), waiting list, rooms
  today, my latest. The "บริการ" tiles section is gone (the app grid replaces it; `tiles` is still computed but unused).
- **Phone bar (`#bnav`, ≤ 820 px):** หน้าแรก · ค้นหา · round raised **เมนู** (opens the sidebar) · แจ้งเตือน (bell, red count `.bn-n`) · ฉัน; active item = dark
  text + red bar above. New pages: **`#/search`** (`searchPage`: over the lists already loaded — repair, bookings, vehicle trips; ≥ 2 letters, 60 rows,
  no new request) and **`#/me`** (`mePage`: name, email, roles in Thai incl. room / vehicle roles, push slot, MFA state from listFactors, Student Life
  link, sign out). The top-bar home button stays.
- **Vehicle print:** css/repair.css `@media print{.rq2.vq{display:flex;flex-direction:column;min-height:268mm}.rq2.vq .foot{margin-top:auto}}` = the two
  หมายเหตุ lines sit at the bottom of the A4 page (still 1 page).
- Checked headless (fake database) at 375 / 768 / 1280: home, request detail with the head button, head dialog, search, me, bell — no JS error, nothing
  wider than the screen (the slide-in sidebar links are off-screen by design). **Not tried with a real bhead account or a real signature upload.**
  Testing note: `history.replaceState` with a relative `#/…` URL throws under the harness's `<base href>` — use `location.href.split('#')[0] + '#/…'`.
- **Round 20b (?v=20261210m, owner: "ลบส่วนการ์ดบริการที่ไม่ใช้ออกเลย"):** the unused "บริการ" tile code (`tile` / `tiles` in home()) and its CSS
  (`.hm-tile*`, `.hm-tiles`, plus the old `.hm-hero` / `.hm-acts` / `.hm-btn` / `.hm-date` from round 9) are deleted from repair.js, repair.css, theme.css.

## Round 21 (11 Dec 2026, ?v=20261210n): procurement jobs close in two steps + รายงานข้อมูล (data tables / pivot)

- Owner: for จัดซื้อ-จ้าง jobs the technician's result (work note, result, materials) must NOT finish the job — it stays จัดซื้อ-จ้าง until the
  technician comes back after the purchase / hire and sets ซ่อมเสร็จ or จัดซื้อจัดจ้างเสร็จแล้ว. Plus data tables / pivot for 1 repair (budget for spare parts
  and procurement), 2 vehicles (use statistics, allowance on public holidays + Sat / Sun), 3 meeting rooms (use, plan maintenance in free time) —
  **visible only to the system admin and the deputy director**.
- **Migration `20261211120000_repair_proc_close_reports.sql`** (applied as repair_proc_close_reports; rolled-back test 16 / 16 PASS):
  repair_requests + `proc_rec_at`, `proc_close` (fixed | procured). repair_action `done` while waiting_procurement keeps the status, sets proc_rec_at,
  log 'proc_record', notice "บันทึกผลแล้ว · รอจัดซื้อ-จ้างเสร็จ" (it can be recorded again = edited); `wait` clears both; new action **`proc_close`** {close, note}
  (needs the record; assigned technician or an approver / admin) → completed, done_at = now(), requester + approver told.
  Reports: `private.tk_report_ok()` = staff and (repair admin at aal2, veh admin, or veh **deputy**); `tk_report_access()` (bool for the menu),
  `tk_report_repair(from, to)` (by submitted_at; cost, materials value / count, proc kind = wait_note before ':', proc_close), `tk_report_veh(from, to)`
  ({rows: trips overlapping, no drafts; holidays}), `tk_report_svc(from, to)` ({rows, rooms}); range ≤ 731 days; `private.tk_holidays` (day, name; RLS, no grants)
  written by `tk_set_holidays(jsonb)` (same access, replaces all, ≤ 400). All definer, search_path '', no anon. Names are in the rows (who asked / drove) —
  only these roles get them.
- **Site:** repair.js detail: in จัดซื้อ-จ้าง the head-approved job shows "บันทึกผลการดำเนินงาน" (then "แก้ไขผลการดำเนินงาน", prefilled) and, once recorded,
  "อัปเดตสถานะ: จัดซื้อ-จ้างเสร็จ / ซ่อมเสร็จ" (dialog: the two choices + note); กลับมาซ่อมต่อ only before the record; badge "บันทึกผลแล้ว · รอจัดซื้อ-จ้างเสร็จ";
  `PCLOSE` labels. **js/report.js** (`window.Rep`, loaded before repair.js) = `#/report?t=repair|veh|svc` (menu group รายงานข้อมูล + home tile, only when
  `Store.reportOk`, from tk_report_access at boot): date range (default fiscal year from 1 Oct; chips ปีงบประมาณนี้ / เดือนนี้ / 12 เดือนล่าสุด / 90 วันข้างหน้า for rooms),
  pastel number cards, a pivot (row / column / value selects: count or sum; totals; CSV) and a data table (search over all columns, redrawn + re-paged; CSV of all rows).
  Repair: scope จัดซื้อ-จ้าง only / all; cost, materials. Vehicles: trips split per day as วันทำการ / เสาร์-อาทิตย์ / วันหยุดนักขัตฤกษ์, allowance table per driver
  (weekend / holiday days + dates), holiday list editor (textarea "YYYY-MM-DD ชื่อ", button to add the fixed-date holidays of the years in range — **moving holidays
  (Buddhist days, Songkran substitutes…) must be typed in by the admin each year**). Rooms: hours per room per day / month, longest free weekday runs per room
  (from today) for maintenance. Data cached 60 s per range.
- Checked headless (fake database) at 375 / 768 / 1280: the three report pages, the pclose and record dialogs — no JS error, nothing wider than the screen;
  `<b>` / `<i>` in made-up data shows as text. Read-only catalog check of the new functions OK. **Not tried with real accounts / real data.**

## Round 21b (11 Dec 2026, ?v=20261210o): report totals made in the database

- Owner: "ทำข้อรวม pivot ในฐานข้อมูลเลย" (Claude's proposal after round 21).
- **Migration `20261211140000_tk_report_server_side.sql`** (applied as tk_report_server_side; rollback file next to it; rolled-back test 18 / 18 PASS:
  counts equal the old functions, bad dimension / sum / limit / range / kind refused, a teacher refused (42501), anon has no execute, tk_fact not callable by users):
  `private.tk_fact(t, from, to, scope)` = one jsonb per item (repair = request, veh = trip-day with work / we / hol from private.tk_holidays, svc = room-day with hours),
  codes not labels; `private.tk_rep_args` = access (tk_report_ok) + kind + scope (all | proc | used) + range ≤ 731 days.
  `tk_report_sum` (cards; veh: drivers' weekend / holiday days + dates and the holiday list; svc: rooms with hours + used dates for the free-weekday runs),
  `tk_report_pivot(t, from, to, scope, r, c, v)` = [{r, c, v}] grouped in the database — r / c / v must be in a fixed list per report (read with ->>, no dynamic SQL),
  `tk_report_list(t, from, to, scope, q, limit ≤ 5000, offset)` = {total, rows} newest first, q = plain text match over every value of the row (strpos, ≤ 100 chars).
- **Migration `20261211150000_tk_report_drop_old.sql`** drops tk_report_repair / _veh / _svc (whole lists of names in one call) once the new page is live.
- **js/report.js** rewritten: 3 calls per tab at once (sum, pivot, first page); changing a pivot select re-asks only the pivot; the data table is 25 rows a page
  (own pager, `data-no-page`), search waits 350 ms then asks the database; CSV = up to 5,000 rows (toast when there are more); labels put on in the page (`lab()`);
  month / weekday / day type in calendar order. The 60 s refresh in repair.js no longer redraws `#/report…`.
- Checked headless (fake database computing the same pivot / paging) at 375 / 768 / 1280: no JS error, nothing wider than the screen, pager 1–25 → 26–50,
  `<b>` / `<i>` in made-up data shown as text.

## Round 22 (11 Dec 2026, ?v=20261210p): หัวหน้างานโสตทัศนศึกษา sets up the loan equipment

- Owner: "เพิ่มสิทธิ์ nontachai@thk.ac.th ตั้งค่าห้องประชุมได้เฉพาะ อุปกรณ์ที่ให้ยืม (ไม่เกี่ยวกับคลังพัสดุ) และเป็น เจ้าหน้าที่, หัวหน้าฝ่ายงานโสตทัศนศึกษา และสิทธิ์ อนุมัติห้องได้ เท่านั้น".
- **Migration `20261211160000_svc_av_lead_equipment.sql`** (applied as svc_av_lead_equipment): svc_roles for that account = av staff, av lead, '*' approver
  (by_name 'ตั้งค่าโดยระบบ (คำสั่งเจ้าของระบบ)'; the account is Student Life role teacher, no repair / vehicle role). `svc_admin_equipment` now allows
  `private.svc_admin()` **or `private.svc_has('lead', 'av')`** — a rule by role, not by e-mail, so any future หัวหน้างานโสตทัศนศึกษา gets it.
  Rooms, people / roles, booking rules, system switches stay TK-ONE admin only. Rolled-back test 8 / 8 PASS (roles present; not svc_admin; add + edit equipment ok;
  room / roles / rules / tk switches refused; a plain teacher refused on equipment).
- **Site:** svc.js `S.canSettings()` (admin or av lead) opens `#/svc/admin`; `eqOnly()` (av lead, not admin) = one tab "อุปกรณ์ที่ให้ยืม" whatever `?tab=` says;
  sidebar link reads "อุปกรณ์ที่ให้ยืม" for them (repair.js nav), the ตั้งค่า button on the room pages too. Checked headless at 375 / 768 / 1280.
