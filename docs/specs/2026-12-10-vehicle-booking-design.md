# ขอใช้รถโรงเรียนไปราชการ — design v3 (10 Dec 2026): APPROVED by the owner's answers and BUILT (see "v3 — what was built" at the end)

Source: the owner's message of 10 Dec 2026 + the school form "แบบขออนุญาตใช้รถยนต์โรงเรียนไปราชการ" + the vehicle list (4 vehicles).
Nothing is built and the database is untouched until the owner approves. The vehicle list (plates, drivers, phones) is entered
by the admin on the settings page, never committed (public repo).

## Goal

The requester fills in a booking, attaches the memo the director has already approved, and signs on screen. The request moves through
the signatures in order. The system makes the school's form as a PDF (TH Sarabun New 16 pt, laid out like the paper) and shows the
vehicle queue as a dashboard in the mood of ภาพรวมห้องประชุม.

## Rules the owner set

1. **No double booking, first come first served.** A vehicle (and a driver) can never hold two trips at the same time: an exclusion
   constraint on `tstzrange` per vehicle and per driver. If two requests want the same slot, the earlier `submitted_at` wins and the
   officer's list is sorted that way. The page also refuses a second request from the same person for an overlapping time.
2. **Requests can be edited, like a room booking.** Change date / time / place before the deputy signs (after that = cancel and file again).
   **Shared trip ("ไปส่งทางผ่าน"):** the vehicle officer may attach a request to a trip that is already booked on the same vehicle
   (`veh_trips` = one vehicle run, `veh_requests` = many requests per run); only the main trip holds the time slot.
3. **No vehicle free, or a bigger vehicle is needed → จัดซื้อ-จ้าง.** The officer picks "จ้างเหมารถ / รถประจำทาง / รถส่วนตัวเบิกตามระเบียบ / อื่น ๆ"
   with the details (as on the form). These are written onto the document.

## Signatures in order (electronic, like the repair form)

| Step | Who | What they do |
|---|---|---|
| 1 | ผู้ขออนุญาต | fills in the request + attaches the director-approved memo (PDF / image, required) + signs |
| 2 | หัวหน้ากลุ่มฯ / งาน | chosen by the requester from the list of heads; signs เห็นชอบ or sends it back |
| 3 | งานยานพาหนะ (vehicle officer) | picks vehicle + driver + ไปส่งและรอรับกลับ / ไปส่งและไปรับ / ไปส่งอย่างเดียว / ไปรับอย่างเดียว, or จัดซื้อ-จ้าง, or attaches it to a shared trip; signs |
| 4 | รองผู้อำนวยการกลุ่มบริหารทั่วไป | ☐ เห็นควรอนุญาต / ☐ ไม่อนุญาต + reason; signs → **approved** |
| 5 | ผู้อำนวยการ | **only when จัดซื้อ-จ้าง:** the officer prints the PDF, the director signs on paper, the officer ticks "ผู้อำนวยการลงนามแล้ว" (scan optional) |

Every step tells the next person in the bell + Web Push (generic text, doc no only). Rejection at any step needs a reason and tells the requester.
After the trip the driver / officer records "คืนกุญแจแล้ว" (the form's note 2) — optional, can be phase 2.

## The PDF (ใบขออนุญาตใช้รถยนต์โรงเรียนไปราชการ)

- Drawn from the data each time it is opened (not stored), like the repair form: A4, TH Sarabun New 16 pt (fonts already in `fonts/`),
  the same lines and order as the paper form; the signature pictures sit on the dotted lines; the officer's ticks (O) are filled.
- Names under the signature lines (งานยานพาหนะ, รองผู้อำนวยการ, ผู้อำนวยการ) come from a settings row the admin edits, not from code.
- File name for "Save as PDF" = `<doc_no> <requester> dd_mm_yyyy`.
- The memo the requester attached is NOT merged into the PDF (it is shown as a link on the request page).

## Pages

- `#/veh` **คิวการใช้รถ** (dashboard, mood of ภาพรวมห้องประชุม): gradient cards (trips today, vehicles free now, waiting for me, จัดซื้อ-จ้าง),
  a day timeline with one row per vehicle (approved / waiting / mine), "การใช้รถที่กำลังจะถึง", buttons คำขอของฉัน / ขอใช้รถ.
- `#/veh/new`, `#/veh/edit/<id>`: the form (date, out / back time in 30-minute steps, destination, memo ref, district, province, purpose,
  staff / student counts, head, memo file, signature).
- `#/veh/r/<id>`: request page with the step buttons, history, memo link, print / PDF.
- `#/veh/admin`: vehicles (plate, type, seats, regular driver + phone, active), people per role, names printed on the form.

## Database (one migration, same rules as the rest)

- `veh_vehicles`, `veh_trips` (vehicle, driver, span, mode, procurement detail; EXCLUDE per vehicle and per driver), `veh_requests`
  (doc no `VEH-<พ.ศ.>-nnnn`, requester fields, memo_file, head_id, status, signatures as files, log), `veh_roles`
  (head / officer / deputy / admin), `veh_settings`, `veh_audit`; private bucket `veh-files` (memo + signatures) copied to Drive
  `ขอใช้รถ/<พ.ศ.>/<doc_no>/…`.
- RLS on, select only, `zz_readonly_guard`, nothing for anon; writes only through `veh_save`, `veh_action` (definer, `search_path ''`,
  role + status checked with `for update`); read = requester, the chosen head, any veh role, executive.
- Tested in a rolled-back transaction per role before shipping.

## Questions for the owner (answers change the build)

1. หัวหน้ากลุ่มฯ / งาน: the same 13 names as the repair form (`HEADS`), or a separate list? Do they all have Student Life accounts?
2. Who is งานยานพาหนะ in the system (one person or more), and who stands in for the deputy when away?
3. Shared trip: may the officer attach requests without asking the first requester, or must the first requester agree?
4. Drivers: only the 3 regular drivers + "เลือกตามฐานข้อมูล" for กง5976 — is there a list of other people who may drive?
5. How far ahead may people book (e.g. up to 60 days) and how late (e.g. not later than the day before)?

## v3 — the owner's answers (10 Dec 2026) and what was built

- Heads = their own list (veh_roles role `head`, with a label), set by the admin; every Student Life staff account may request.
- งานยานพาหนะ = two officers (role `officer`). The deputy has no stand-in: notified, signs electronically. **The director signs on paper in every case**;
  the officer records the result (อนุญาต / ไม่อนุญาต) and everyone involved is notified.
- Shared trips: the officer merges directly, by real seats left (the form tells requesters to enter the real number of travellers).
- Drivers: the 3 regular drivers of the van / van / truck; the pickup has no driver — the officer picks a staff member (veh_staff), and the pickup
  needs a hand-back: mileage, fuel level, litres / baht, receipt photo, key returned, clean → the officer checks it in (return_ok). The vehicle card
  shows fuel level, mileage and the last hand-back so it is ready for the next trip.
- Booking window 3–30 days before the trip (admin can change it).
- Built: migration `20261210120000_veh_app.sql` (applied; rolled-back tests 19 / 19 + return flow 8 / 8 PASS), `js/veh.js` (dashboard, form, request page
  with the step dialogs, return dialog, settings, A4 print of the school form in TH Sarabun New 16 pt), wired into repair.js (menu, home, bell, notices).
