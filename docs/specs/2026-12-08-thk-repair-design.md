# THK-Repair — ระบบแจ้งซ่อม (ระยะที่ 1) · design

8 Dec 2026. Source: the user's MASTER PROMPT "THK REPAIR & INVENTORY MANAGEMENT SYSTEM" + decisions in chat.

## Intent
Replace the paper repair request (ใบคำร้องขอดำเนินการซ่อมงานอาคารสถานที่และงานสาธารณูปโภค) with a web flow that
gives every request a number, an on-screen signed approval, a technician's result, a printable A4 form, and a full
history that can be checked later. ~200 staff.

## Decided by the user
- Separate website **THK-Repair** (GitHub Pages, public repo, free), same Supabase project and the same staff accounts as
  Student Life (no Google Sheets / Apps Script backend: Claude's recommendation, accepted).
- Build in order: **repair → inventory → procurement**. This doc = repair only. Inventory / procurement get their own design later.
- "นั้นทำเลย": go ahead without the paper form / approval order; Claude's calls below are marked **(call)** and can be changed.

## Goals
- Any approved staff member files a request for AIR / ELEC / PLUMB / PLACE, may keep a draft, attaches up to 5 photos.
- Number `<CAT>-<พ.ศ.>-<0001>` per category per Buddhist year, never duplicated (row-locked counter in the DB). **(call: พ.ศ. like ปค.22)**
- One approver signs on screen (approve / reject with reason); the first one wins, a second click is refused.
- Approver or repair admin assigns a technician; technician starts, may set "รอจัดซื้อ / รออะไหล่", finishes with
  work done, materials (text rows: name, qty, unit, cost), real cost, result, before/after photos ≤5, and an on-screen signature.
- Requester sees status + history; everyone involved gets a bell notice + Web Push.
- A4 print of the form (request part, result part, approval part) drawn from the data. Every step logged (who, when, note).

## Non-goals (this phase)
- Inventory stock-out, procurement documents, email notifications, PDF archive to Drive, QR verification, the
  "หัวหน้าอาคาร/งาน" second signature, requester's final check of the work, monthly report, deleting requests
  (cancel only: history is never removed).

## Anti-goals
- A role decided in the browser; a request visible to staff not involved; approved data changed without a log line;
  signatures stored as data URLs in rows.

## Roles (call)
Built as table `public.repair_roles` (user_id, role: `approver` | `technician` | `admin`) — an array in profiles.app_access would break Student Life's log_staff_profile; set by a Student Life admin
on the THK-Repair page "ผู้ใช้และสิทธิ์". Student Life admins are repair admins. Every approved staff account (`private.is_staff()`,
not executive-write) may file. One person may hold several roles.

## Data (Supabase, same project)
- `public.repair_requests`: id uuid, doc_no, category (AIR|ELEC|PLUMB|PLACE), year_be, status
  (draft, pending_approval, rejected, approved, assigned, in_progress, waiting_procurement, completed, cancelled),
  requester fields (requester_id, name, position, phone, department), item, asset_no, building, room, place, symptom,
  urgency (normal|urgent|emergency), photos text[] (≤5), requester_sign, submitted_at;
  approve_by/name/at/note/sign, sign_sha256; assign_to/name/at/by; started_at; wait_note;
  work_note, materials jsonb, cost numeric, result (fixed|partial|not_fixed), after_photos text[], done_by/name/at/sign;
  cancel_note; log jsonb [{at, action, by, name, note}]; created_at, updated_at. All later columns nullable.
- `private.repair_counters` (category, year_be, n) — number issued at submit, inside the same transaction.
- RLS: select = requester own, or any repair role / Student Life admin. No direct writes; executive guard trigger.
- RPCs (definer, search_path ''): `repair_save(p)` (create / edit own draft; `submit` true → number, pending_approval,
  requester signature required), `repair_action(id, action, p)` actions: cancel, approve, reject, assign, start, wait, resume,
  done, photos. Each checks role + current status (`for update`) and appends to log.
  `repair_people()` (repair roles only) = id, name, roles of staff holding a repair role (for the assign picker);
  `repair_set_roles(user, roles[])` (Student Life admin only, logged to registry_history).
- Storage: private bucket `repair-files`, `<request id>/<kind>-<ts>.jpg` (photo, after, sign-req, sign-ok, sign-done);
  read = may read the request; upload = requester while draft (photo, sign-req), approver while pending (sign-ok),
  assigned technician while assigned / in_progress / waiting (after, sign-done). Drive copy:
  `แจ้งซ่อม/<พ.ศ.>/<doc_no or draft>/<file>` via drive-sync (branch + BUCKETS + retry list).
- Notices: `private.push_notify` — submit → approvers; approve / reject → requester; assign → technician;
  done → requester + approvers. Generic text + doc_no, url = THK-Repair page.

## Site (THK-Repair repo)
index.html + css/styles.css + js/ui.js copied from Student Life (design system; header comment says from which commit),
js/config.js (publishable key), js/repair.js (store + pages). Same Supabase auth storage as Student Life → a person signed in
there is signed in here (same github.io origin). Pages (hash routes): หน้าแรก (cards by role) · แจ้งซ่อม (form) ·
งานของฉัน · รออนุมัติ (approver) · งานซ่อม (technician / admin: all) · รายละเอียด + พิมพ์ · ผู้ใช้และสิทธิ์ (admin).
Rules from Student Life apply: esc() for all data, UI.dialog / UI.confirm, numAttrs phone, 375 / 768 / 1280.

## Left to the builder
Exact wording, card layout, signature pad reuse (copy LeaveApp.signPad), print CSS details.
