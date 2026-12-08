/* copied from Student Life (fbca416) — keep in step by hand */
/* UI helpers: escaping, Thai dates, icons, badges, dialog, toast */
(function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

  function fmtDate(iso, time = false) {
    if (!iso) return '—';
    const d = new Date(iso);
    let s = d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + (d.getFullYear() + 543);
    if (time) s += ' · ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ' น.';
    return s;
  }
  const isToday = (iso) => new Date(iso).toDateString() === new Date().toDateString();
  // <input type="datetime-local"> value
  function localInput(iso) {
    const d = iso ? new Date(iso) : new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  const icon = (name, cls = '') => `<i data-lucide="${name}" class="${cls}"></i>`;
  const signed = (n) => (n > 0 ? '+' + n : n < 0 ? '−' + Math.abs(n) : '0');
  const fullName = (s) => (s ? `${s.prefix}${s.first} ${s.last}` : 'ไม่พบข้อมูล');
  const klass = (s) => `ม.${s.grade}/${s.room}`;
  const initials = (s) => (s ? s.first.slice(0, 1) : '?');

  const STATUS = {
    studying: ['กำลังศึกษา', 'b-success'],
    moved: ['ย้ายออก', 'b-neutral'],
    suspended: ['พักการเรียน', 'b-warning'],
    graduated: ['จบการศึกษา', 'b-info'],
  };
  const statusBadge = (st) => `<span class="badge ${STATUS[st][1]}">${STATUS[st][0]}</span>`;

  function scoreLevel(score) {
    const s = Store.s;
    if (score < s.alertBelow) return { key: 'high', label: 'เสี่ยงสูง', cls: 'b-danger', color: 'var(--red-700)' };
    if (score < s.warnBelow) return { key: 'watch', label: 'เฝ้าระวัง', cls: 'b-warning', color: 'var(--amber-500)' };
    return { key: 'ok', label: 'ปกติ', cls: 'b-success', color: 'var(--green-600)' };
  }
  function meter(score) {
    const base = Store.s.baseScore;
    const lv = scoreLevel(score);
    const pct = Math.max(0, Math.min(100, (score / base) * 100));
    return `<div class="meter"><div class="bar"><i style="width:${pct}%;background:${lv.color}"></i></div><span class="num">${score}/${base}</span></div>`;
  }

  const SCREEN = { normal: ['ปกติ', 'b-success'], risk: ['เสี่ยง', 'b-warning'], problem: ['มีปัญหา', 'b-danger'] };
  const screenBadge = (r) => `<span class="badge ${SCREEN[r][1]}">${SCREEN[r][0]}</span>`;

  function empty(text, ic = 'inbox') {
    return `<div class="empty">${icon(ic, 'i28')}<div>${esc(text)}</div></div>`;
  }

  // Student picker using datalist
  function studentOptions(mineOnly, list) {
    return (list || (mineOnly ? Store.myStudents().filter((s) => Store.canWrite(s)) : Store.activeStudents())).map((s) => `<option value="${esc(s.id)} — ${esc(fullName(s))} (${klass(s)})"></option>`).join('');
  }
  function studentField(name = 'student', value = '', mineOnly = false, list = null) {
    const s = value ? Store.student(value) : null;
    const v = s ? `${esc(s.id)} — ${fullName(s)} (${klass(s)})` : '';
    return `<div class="field full"><label>นักเรียน <span class="req">*</span></label>
      <input class="input" name="${name}" list="dl-students" value="${esc(v)}" placeholder="พิมพ์รหัสหรือชื่อนักเรียน" required autocomplete="off">
      <datalist id="dl-students">${studentOptions(mineOnly, list)}</datalist></div>`;
  }
  // who is this? photo, class and parents' numbers under every student picker; only what this person may already see
  // (photo and numbers come masked from students_list outside the teacher's own students)
  // the numbers in a stored phone field ("081-234-5678", several split by , / ;), each ≥ 9 digits
  const telNums = (p) => String(p || '').split(/[,/;]|\s{2,}/).map((t) => t.trim()).filter((t) => t.replace(/\D/g, '').length >= 9);
  // a phone field as tap-to-call links (user, 27 Nov 2026); text that holds no number stays plain text
  const telLinks = (p) => { const n = telNums(p); return n.length ? n.map((t) => `<a class="tel-link mono" href="tel:${t.replace(/[^\d+]/g, '')}">${icon('phone', 'i16')}${esc(t)}</a>`).join(' ') : `<span class="mono">${esc(p)}</span>`; };
  function studentCard(s) {
    if (!s) return '';
    const pic = s.photoPath ? `<img class="avatar lg" data-photo="${esc(s.photoPath)}" alt="${esc('รูปถ่าย ' + fullName(s))}" role="button" tabindex="0" title="แตะเพื่อดูรูปเต็ม" style="object-fit:cover">` : `<div class="avatar lg">${esc(initials(s))}</div>`;
    const tel = telNums;
    const nums = [['ผู้ปกครอง', s.guardian, s.guardianPhone], ['บิดา', s.father, s.fatherPhone], ['มารดา', s.mother, s.motherPhone], ['นักเรียน', '', s.studentPhone]]
      .flatMap(([who, n, p]) => tel(p).map((t) => `<a class="btn secondary sm" href="tel:${t.replace(/[^\d+]/g, '')}">${icon('phone', 'i16')}${esc(who)}${n ? ' ' + esc(n) : ''} · ${esc(t)}</a>`));
    const telHtml = !s.mine ? '<span class="muted small">เบอร์โทรและรูปถ่ายเห็นได้เฉพาะครูที่ดูแลนักเรียนคนนี้</span>'
      : nums.length ? nums.join('') : `<span class="muted small">${s.guardianPhone ? 'ผู้ปกครอง ' + esc(s.guardianPhone) : 'ยังไม่มีเบอร์โทรในทะเบียน'}</span>`;
    return `${pic}<div class="grow"><div><b>${esc(fullName(s))}</b> <span class="muted small">${klass(s)} · ${esc(s.id)}</span></div>${s.advisor ? `<div class="muted small">ครูที่ปรึกษา ${esc(s.advisor)}</div>` : ''}<div class="st-tel">${telHtml}</div></div>`;
  }
  const PICKER = '.field input[list="dl-students"], .field input[list="dl-cs"]';
  function showStudentCard(inp) {
    const field = inp.closest('.field');
    let box = field.querySelector('.st-card');
    if (!box) { box = document.createElement('div'); box.className = 'st-card'; field.appendChild(box); }
    const id = parseStudent(inp.value);
    box.innerHTML = id ? studentCard(Store.student(id)) : '';
    box.hidden = !id;
    if (id) { refreshIcons(); hydratePhotos(box); }
  }
  const studentCards = (root) => root.querySelectorAll(PICKER).forEach(showStudentCard);
  document.addEventListener('input', (e) => { if (e.target.matches && e.target.matches(PICKER)) showStudentCard(e.target); });
  /* number fields (rule, user 26 Nov 2026): student id 5 digits, phone 10 digits starting with 0, national id 13 characters.
     numAttrs(kind) gives the attributes; typing anything else is removed as it is typed; the form refuses a wrong length on save.
     The database checks the same (students.id, leave pickup phone). */
  const NUM = {
    sid: { len: 5, pattern: '[0-9]{5}', title: 'รหัสนักเรียน 5 หลัก', keep: /[^0-9]/g },
    phone: { len: 10, pattern: '0[0-9]{9}', title: 'เบอร์โทร 10 หลัก ขึ้นต้นด้วย 0 (ตัวเลขเท่านั้น)', keep: /[^0-9]/g, type: 'tel' },
    cid: { len: 13, pattern: '[0-9A-Z]{13}', title: 'เลขประจำตัวประชาชน 13 หลัก', keep: /[^0-9A-Z]/g, upper: true },
    plate: { len: 4, pattern: '[0-9]{1,4}', title: 'เลขทะเบียนรถ 1–4 หลัก', keep: /[^0-9]/g, ph: 'เลขทะเบียน' },
    cid4: { len: 4, pattern: '[0-9A-Z]{4}', title: 'เลขบัตร 4 ตัวท้าย', keep: /[^0-9A-Z]/g, upper: true },
  };
  const numAttrs = (kind) => { const n = NUM[kind]; return `data-num="${kind}" type="${n.type || 'text'}" inputmode="numeric" autocomplete="off" maxlength="${n.len}" pattern="${n.pattern}" title="${n.title}" placeholder="${n.ph || n.len + ' หลัก'}"`; };
  const numValue = (kind, v) => { const n = NUM[kind]; let s = String(v ?? ''); if (n.upper) s = s.toUpperCase(); return s.replace(n.keep, '').slice(0, n.len); };
  document.addEventListener('input', (e) => {
    const t = e.target, kind = t && t.dataset && t.dataset.num;
    if (!kind || !NUM[kind]) return;
    const v = numValue(kind, t.value);
    if (v !== t.value) t.value = v;
    t.setCustomValidity(v && v.length !== NUM[kind].len ? NUM[kind].title : '');
  });
  const parseStudent = (v) => { const id = String(v || '').split(' ')[0].trim(); return Store.student(id) ? id : null; };
  // for apps that hold personal data: only students the user may see in full
  const parseMyStudent = (v) => { const id = parseStudent(v); return id && Store.student(id).mine && Store.canWrite(Store.student(id)) ? id : null; };

  /* Dialog */
  function dialog({ title, body, submitLabel = 'บันทึก', submitClass = 'primary', accent = false, size = '', onSubmit, cancelLabel = 'ยกเลิก', footer }) {
    const root = document.getElementById('dialog-root');
    root.innerHTML = `<div class="scrim" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
      <form class="dialog ${accent ? 'accent' : ''} ${size}" novalidate>
        <div class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="ปิด">${icon('x')}</button></div>
        <div class="dialog-body">${body}</div>
        <div class="dialog-foot">${footer ?? `<button type="button" class="btn ghost" data-close>${esc(cancelLabel)}</button>
          ${onSubmit ? `<button type="submit" class="btn ${submitClass}">${esc(submitLabel)}</button>` : ''}`}</div>
      </form></div>`;
    const form = root.querySelector('form');
    const close = () => { root.innerHTML = ''; document.body.classList.remove('modal-open'); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('modal-open');
    // rule (user, 26 Nov 2026): a dialog never closes by tapping outside it — only ✕, ปิด / ยกเลิก or Esc (on phones a stray tap closed forms)
    root.querySelectorAll('button[data-close], a[data-close]').forEach((b) => b.addEventListener('click', close));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!form.checkValidity()) { form.reportValidity(); return; }
      const data = Object.fromEntries(new FormData(form).entries());
      const btn = form.querySelector('button[type=submit]');
      let res;
      const seq = toastSeq;
      const done = () => { close(); setTimeout(() => { if (toastSeq === seq) toast(submitLabel + 'เรียบร้อยแล้ว'); }, 400); };
      try { res = onSubmit && onSubmit(data, form); } catch (err) { toast('บันทึกไม่สำเร็จ: ' + err.message); return; }
      if (res && typeof res.then === 'function') {
        if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = 'กำลังบันทึก…'; }
        res.then((r) => { if (r !== false) done(); })
          .catch((err) => toast('บันทึกไม่สำเร็จ: ' + err.message))
          .finally(() => { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = btn.dataset.label; } });
        return;
      }
      if (res !== false) done();
    });
    refreshIcons();
    studentCards(form);
    const first = form.querySelector('input:not([type=hidden]),select,textarea');
    if (first) setTimeout(() => first.focus(), 30);
    return { close, form };
  }

  // every delete in the site: the user's own password is checked in the database and each attempt is logged.
  // run(password) must resolve to 'ok' | 'bad_password' | 'locked' | other; onDone(result) runs after the dialog closes.
  function deleteDialog({ title, text, label = 'ลบ', run, onDone }) {
    const u = window.Store && Store.user ? Store.user() : null;
    dialog({ title, size: 'sm', submitLabel: label, submitClass: 'accent',
      body: `<div>${text}</div>
        <div class="field"><label>ยืนยันด้วยรหัสผ่านของคุณ <span class="req">*</span></label><input class="input" type="password" name="password" required autocomplete="current-password">
        <span class="help">รหัสผ่านที่ใช้เข้าสู่ระบบ${u && u.email ? ' (' + esc(u.email) + ')' : ''} · การลบและการกรอกรหัสผิดจะถูกบันทึกในประวัติ</span></div>
        <div data-del-err></div>`,
      onSubmit: async (v, form) => {
        const r = await run(v.password);
        const err = (m) => { form.querySelector('[data-del-err]').innerHTML = `<div class="notice danger">${icon('circle-alert', 'i16')}<span>${m}</span></div>`; refreshIcons(); form.password.value = ''; form.password.focus(); return false; };
        if (r === 'bad_password') return err('รหัสผ่านไม่ถูกต้อง · ผิดครบ 5 ครั้งใน 15 นาที จะลบไม่ได้ชั่วคราว');
        if (r === 'locked') return err('กรอกรหัสผ่านผิดหลายครั้ง · ลองใหม่ในอีก 15 นาที');
        setTimeout(() => onDone && onDone(r), 0);
      } });
  }

  // centred confirm box (3 Dec 2026, user: the browser's own pop-up sat at the top and looked old). Never use window.confirm / alert.
  // Sits above an open dialog (own layer), Esc = no, Enter = yes, tapping outside does nothing (dialog rule). Resolves true / false.
  // text is plain (\n = new line) unless html: true (caller escapes). run: async work done with the button busy; false or an error keeps it open.
  function ask(text, { title = 'ยืนยัน', ok = 'ยืนยัน', cancel = 'ยกเลิก', tone = 'info', html = false, run } = {}) {
    return new Promise((resolve) => {
      const box = document.createElement('div');
      box.className = 'cf-scrim';
      box.innerHTML = `<div class="cf ${esc(tone)}" role="alertdialog" aria-modal="true" aria-labelledby="cf-t" aria-describedby="cf-m">
        <div class="cf-ic">${icon(tone === 'danger' ? 'triangle-alert' : tone === 'warn' ? 'circle-alert' : 'circle-help')}</div>
        <h3 id="cf-t">${esc(title)}</h3>${text ? `<div class="cf-msg" id="cf-m">${html ? text : esc(text).replace(/\n/g, '<br>')}</div>` : ''}
        <div class="cf-foot"><button type="button" class="btn ghost" data-no>${esc(cancel)}</button><button type="button" class="btn ${tone === 'danger' ? 'accent' : 'primary'}" data-yes>${esc(ok)}</button></div></div>`;
      document.body.appendChild(box);
      const wasOpen = document.body.classList.contains('modal-open');
      document.body.classList.add('modal-open');
      const yesBtn = box.querySelector('[data-yes]'), noBtn = box.querySelector('[data-no]');
      const end = (v) => { document.removeEventListener('keydown', onKey, true); box.remove(); if (!wasOpen && !document.querySelector('#dialog-root .scrim')) document.body.classList.remove('modal-open'); resolve(v); };
      const yes = async () => {
        if (yesBtn.disabled) return;
        if (!run) return end(true);
        const label = yesBtn.textContent;
        yesBtn.disabled = noBtn.disabled = true; yesBtn.textContent = 'กำลังดำเนินการ…';
        try { if ((await run()) !== false) return end(true); } catch (e) { toast('ไม่สำเร็จ: ' + e.message); }
        yesBtn.disabled = noBtn.disabled = false; yesBtn.textContent = label;
      };
      const onKey = (e) => {
        if (e.key === 'Escape' && !noBtn.disabled) { e.preventDefault(); e.stopPropagation(); end(false); }
        else if (e.key === 'Enter' && document.activeElement !== noBtn) { e.preventDefault(); e.stopPropagation(); yes(); }
        else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === yesBtn ? noBtn : yesBtn).focus(); } // focus stays in the box
      };
      document.addEventListener('keydown', onKey, true);
      noBtn.addEventListener('click', () => end(false));
      yesBtn.addEventListener('click', yes);
      refreshIcons();
      setTimeout(() => yesBtn.focus(), 30);
    });
  }
  // older call style (title, trusted html, button label, async onYes, danger): same centred box, then a short "done" toast
  function confirmDialog(title, text, label, onYes, danger = false) {
    const seq = ++toastSeq;
    ask(text, { title, ok: label, tone: danger ? 'danger' : 'info', html: true,
      run: async () => { const r = await (onYes && onYes()); if (r !== false) setTimeout(() => { if (toastSeq === seq) toast(label + 'เรียบร้อยแล้ว'); }, 400); return r; } });
  }

  // every save / delete / sign-up tells the user what happened. kind: 'ok' | 'error' | 'info' (guessed from the text when omitted)
  let toastSeq = 0;
  const ERR_RE = /ไม่สำเร็จ|ไม่ได้|ไม่ถูกต้อง|ไม่พบ|ผิด|ยังไม่|ไม่ครบ|เกินไป|ไม่อนุญาต|ล้มเหลว|error|failed/i;
  function toast(msg, kind) {
    toastSeq++;
    kind = kind || (ERR_RE.test(msg) ? 'error' : 'ok');
    const box = document.getElementById('toasts');
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    el.innerHTML = icon(kind === 'error' ? 'circle-alert' : kind === 'info' ? 'info' : 'circle-check') + '<span>' + esc(msg) + '</span><button type="button" class="toast-x" aria-label="ปิด">' + icon('x', 'i16') + '</button>';
    box.appendChild(el);
    while (box.children.length > 3) box.firstChild.remove();
    refreshIcons();
    const bye = () => { el.classList.add('out'); setTimeout(() => el.remove(), 200); };
    el.querySelector('.toast-x').addEventListener('click', bye);
    setTimeout(bye, kind === 'error' ? 8000 : 5000);
  }

  function refreshIcons() { if (window.lucide) window.lucide.createIcons(); }

  // read the first sheet of an .xlsx/.xls (SheetJS, loaded only when needed) or a .csv into rows of strings
  let xlsxLoading = null;
  function loadXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    xlsxLoading = xlsxLoading || new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
      s.onload = () => resolve(window.XLSX);
      s.onerror = () => { xlsxLoading = null; reject(new Error('โหลดตัวอ่านไฟล์ Excel ไม่สำเร็จ')); };
      document.head.appendChild(s);
    });
    return xlsxLoading;
  }
  // raw = true: cell values instead of their display text (a 13-digit national ID stored as a number displays as 1.1E+12)
  async function readSheet(file, raw = false) {
    if (/\.csv$/i.test(file.name)) return parseCSV(await file.text());
    const X = await loadXlsx();
    const wb = X.read(await file.arrayBuffer(), { type: 'array' });
    const rows = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw });
    return raw ? rows.map((r) => r.map((c) => (c == null ? '' : String(c)))) : rows;
  }

  // every sheet of a workbook as [{ name, rows }] (a CSV is one sheet)
  async function readSheets(file, raw = false) {
    if (/\.csv$/i.test(file.name)) return [{ name: file.name, rows: parseCSV(await file.text()) }];
    const X = await loadXlsx();
    const wb = X.read(await file.arrayBuffer(), { type: 'array' });
    return wb.SheetNames.map((n) => {
      const rows = X.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', raw });
      return { name: n, rows: raw ? rows.map((r) => r.map((c) => (c == null ? '' : String(c)))) : rows };
    });
  }

  // fill <img data-photo="path"> with signed links from the private photo bucket
  async function hydratePhotos(root = document) {
    const imgs = [...root.querySelectorAll('img[data-photo]:not([src])')];
    // no early return here: a page with signatures but no student photo (the leave list) must still get its signatures
    if (imgs.length) {
      try {
        const urls = await Store.photoUrls(imgs.map((i) => i.dataset.photo));
        imgs.forEach((i) => { const u = urls.get(i.dataset.photo); if (u) i.src = u; });
      } catch (e) { /* photo stays as a blank circle */ }
    }
    // leave-pass signatures (private leave-photos bucket): <img data-lv-sign="path">
    const signs = [...root.querySelectorAll('img[data-lv-sign]:not([src])')];
    if (signs.length && Store.leaveUrls) {
      try { const m = await Store.leaveUrls(signs.map((i) => i.dataset.lvSign)); signs.forEach((i) => { const u = m.get(i.dataset.lvSign); if (u) i.src = u; }); } catch (e) { /* the name stays */ }
    }
    // other private buckets: <img data-pic="bucket:path"> (home-visit photos, ปค.03 signatures; storage policies decide who gets a link)
    const pics = [...root.querySelectorAll('img[data-pic]:not([src])')];
    const byBucket = {};
    pics.forEach((i) => { const [b, ...p] = i.dataset.pic.split(':'); (byBucket[b] = byBucket[b] || []).push([i, p.join(':')]); });
    for (const [b, list] of Object.entries(byBucket)) {
      try { const m = await Store.signedUrls(b, list.map(([, p]) => p)); list.forEach(([i, p]) => { const u = m.get(p); if (u) i.src = u; }); } catch (e) { /* stays empty */ }
    }
  }
  // a stored picture value: a file path in a private bucket (since 28 Nov 2026) or an old data URL kept in the row
  const picImg = (bucket, v, attrs = '') => (!v ? '' : /^data:image\/(jpeg|png);base64,/.test(v) ? `<img src="${esc(v)}" ${attrs}>` : `<img data-pic="${esc(bucket + ':' + v)}" ${attrs}>`);
  // a staff member: the initial, with their own photo on top once its signed link arrives (no photo = the initial stays)
  const staffInitial = (n) => String(n || '?').replace(/^(นาย|นางสาว|นาง|ครู|ดร\.|ว่าที่ร้อยตรี(หญิง)?)\s*/, '').trim().charAt(0) || '?';
  const staffAvatar = (id, name, cls = '') => `<span class="avatar staff-av ${cls}">${esc(staffInitial(name))}${id ? `<img class="staff-pic" data-pic="${esc('staff-photos:' + id + '.jpg')}" alt="">` : ''}</span>`;
  // a square JPEG of the middle of a picture (profile photos)
  function squareImage(file, size = 400, quality = 0.85) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const s = Math.min(img.width, img.height), c = document.createElement('canvas');
        c.width = c.height = size;
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);
        g.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('แปลงรูปไม่ได้'))), 'image/jpeg', quality);
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => reject(new Error('อ่านไฟล์รูปไม่ได้'));
      img.src = URL.createObjectURL(file);
    });
  }
  // tap a large student photo (profile, picker card) → full-size view with ✕ (user, 26 Nov 2026, for phones)
  function openPhoto(img) {
    if (!img.src) return;
    const alt = img.getAttribute('alt') || 'รูปถ่ายนักเรียน';
    dialog({ title: alt, size: 'lg', footer: '<button type="button" class="btn ghost" data-close>ปิด</button>',
      body: `<img class="photo-full" src="${esc(img.src)}" alt="${esc(alt)}">` });
  }
  document.addEventListener('click', (e) => { const img = e.target.closest && e.target.closest('img.avatar.lg[data-photo]'); if (img) openPhoto(img); });
  document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('img.avatar.lg[data-photo]')) { e.preventDefault(); openPhoto(e.target); } });

  // resize an image file to fit `max` px on its longest side, return a JPEG Blob
  function shrinkImage(file, max = 400, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const r = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); // a see-through PNG would turn black in a JPEG
        g.drawImage(img, 0, 0, c.width, c.height);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('แปลงรูปไม่ได้'))), 'image/jpeg', quality);
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => reject(new Error('อ่านไฟล์รูปไม่ได้'));
      img.src = URL.createObjectURL(file);
    });
  }

  function download(filename, text, type = 'text/csv;charset=utf-8') {
    const blob = new Blob([(type.startsWith('text/csv') ? '﻿' : '') + text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function parseCSV(text) {
    const rows = [];
    let row = [], cur = '', q = false;
    text = text.replace(/^﻿/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows.filter((r) => r.some((x) => x.trim()));
  }

  // accessibility pass, run after every change to the page:
  // · link each .field <label> to its control (labels in the markup have no for=)
  // · controls still without a name take their title / placeholder
  // · empty table headers (action columns) get screen-reader text
  // · tables that scroll sideways can be reached and scrolled with the keyboard
  let a11yN = 0;
  function a11y(root = document.body) {
    root.querySelectorAll('input:not([type=hidden]),select,textarea').forEach((el) => {
      if ((el.labels && el.labels.length) || el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby')) return;
      const f = el.closest('.field');
      const lab = f && [...f.children].find((c) => c.tagName === 'LABEL' && !c.htmlFor && !c.querySelector('input,select,textarea'));
      if (lab && !(lab.control)) { if (!el.id) el.id = 'fld-' + (++a11yN); lab.htmlFor = el.id; return; }
      const name = el.getAttribute('title') || el.getAttribute('placeholder');
      if (name) el.setAttribute('aria-label', name);
    });
    root.querySelectorAll('th').forEach((th) => { if (!th.textContent.trim() && !th.querySelector('input, button, select')) th.innerHTML = '<span class="sr-only">จัดการ</span>'; });
    root.querySelectorAll('.tbl-wrap').forEach((w) => {
      if (w.scrollWidth > w.clientWidth + 1) {
        if (!w.hasAttribute('tabindex')) { w.tabIndex = 0; w.setAttribute('role', 'region'); w.setAttribute('aria-label', 'ตาราง · เลื่อนซ้าย–ขวาได้'); }
      } else if (w.getAttribute('role') === 'region') { w.removeAttribute('tabindex'); w.removeAttribute('role'); w.removeAttribute('aria-label'); }
    });
  }
  let a11yQueued = false;
  const queueA11y = () => { if (a11yQueued) return; a11yQueued = true; setTimeout(() => { a11yQueued = false; try { a11y(); } catch (e) { /* never block the page */ } }, 0); };
  new MutationObserver(queueA11y).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('resize', queueA11y);

  /* ---- every table on a page shows a few rows at a time (user, 29 Nov 2026: "แสดงหน้าละ 5 แถว … มีกดหน้าถัดไป … ให้เป็นแบบนี้ทั้งหมด")
     Rows past the page are only hidden (forms inside still submit, printing shows all). Rows per page: 5 by default,
     changeable under any table and remembered on this device. Tables in dialogs / report sheets / data-no-page are left alone. */
  const PAGE_SIZES = [5, 10, 20, 50, 100];
  const pageSize = () => { const n = Number(localStorage.getItem('sa-page-size')); return PAGE_SIZES.includes(n) ? n : 5; };
  // a page of a table became visible: lazy cells (e.g. long screening notes) fill themselves
  const shown = (t) => { if (t.querySelector('[data-snote]') && window.Store && Store.fillScreenNotes) Store.fillScreenNotes(t); };
  function pageTable(t) {
    const body = t.tBodies[0];
    if (!body) return;
    const rows = [...body.rows];
    const old = t.__pager;
    if (rows.length <= 5) { if (old) old.remove(); t.__pager = null; rows.forEach((r) => r.classList.remove('pg-hide')); shown(t); return; }
    const size = pageSize(), pages = Math.ceil(rows.length / size);
    let page = Math.min(t.__page || 1, pages);
    const bar = old || document.createElement('div');
    if (!old) { bar.className = 'pager no-print'; (t.closest('.tbl-wrap') || t).after(bar); t.__pager = bar; }
    const draw = () => {
      rows.forEach((r, i) => r.classList.toggle('pg-hide', i < (page - 1) * size || i >= page * size));
      t.__page = page;
      shown(t);
      const a = (page - 1) * size + 1, b = Math.min(page * size, rows.length);
      bar.innerHTML = `<span class="pg-info">แสดง ${a}–${b} จาก ${rows.length.toLocaleString()} แถว</span>
        <span class="pg-nav"><button type="button" class="btn secondary sm" data-pg="prev" ${page <= 1 ? 'disabled' : ''} aria-label="หน้าก่อนหน้า">‹ ก่อนหน้า</button>
        <span class="pg-num">หน้า ${page} / ${pages}</span>
        <button type="button" class="btn secondary sm" data-pg="next" ${page >= pages ? 'disabled' : ''} aria-label="หน้าถัดไป">ถัดไป ›</button></span>
        <label class="pg-size">แถวต่อหน้า <select class="select" data-pg="size">${PAGE_SIZES.map((n) => `<option ${n === size ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
    };
    bar.onclick = (e) => {
      const b = e.target.closest('[data-pg]');
      if (!b || b.tagName === 'SELECT') return;
      page = Math.max(1, Math.min(pages, page + (b.dataset.pg === 'next' ? 1 : -1)));
      draw();
      const top = (t.closest('.card') || t).getBoundingClientRect().top;
      if (top < 0) (t.closest('.card') || t).scrollIntoView({ block: 'start' });
    };
    bar.onchange = (e) => {
      if (e.target.dataset.pg !== 'size') return;
      try { localStorage.setItem('sa-page-size', e.target.value); } catch (x) { /* private mode */ }
      t.__page = 1;
      document.querySelectorAll('table.tbl').forEach((x) => { if (x.__pager) { x.__page = 1; pageTable(x); } });
    };
    draw();
  }
  // a last column of only buttons (จัดการ) stays pinned at the right edge while a wide table scrolls sideways (user, 3 Dec 2026)
  const onlyButtons = (td) => td.querySelector('button, a.btn, .icon-btn') && ![...td.childNodes].some((n) => n.nodeType === 3 ? n.textContent.trim() : !n.matches('button, a, form, .row-acts, .actions, .chips, span:empty, i, svg'));
  function pinActions(t) {
    const rows = t.tBodies[0] ? [...t.tBodies[0].rows] : [];
    const cells = rows.map((r) => r.cells[r.cells.length - 1]).filter(Boolean);
    if (!cells.length || !cells.some(onlyButtons) || !cells.every((c) => onlyButtons(c) || !c.textContent.trim())) return;
    const labelled = cells.some((c) => c.textContent.trim()); // labelled buttons: narrow, stacked, wrapping (CSS pin-lbl) so they never cover the row on a phone
    cells.forEach((c) => { c.classList.add('pin-acts'); c.classList.toggle('pin-lbl', labelled); });
    const th = t.tHead && t.tHead.rows[0] && t.tHead.rows[0].cells[t.tHead.rows[0].cells.length - 1];
    if (th) th.classList.add('pin-acts');
  }
  function paginate(root = document) {
    root.querySelectorAll('table.tbl').forEach((t) => {
      if (!t.closest('.rp, .rp-preview, #print-sheet')) pinActions(t);
      if (t.closest('.dialog, .rp, .rp-preview, #print-sheet, [data-no-page]') || t.hasAttribute('data-no-page')) return;
      const n = t.tBodies[0] ? t.tBodies[0].rows.length : 0;
      if (t.__rows === n && (n <= 5 || t.__pager)) return; // already done and unchanged
      t.__rows = n;
      pageTable(t);
    });
  }
  // tables drawn later (filters, tabs, lists that refresh) are paged too
  let pgQueued = false;
  if (typeof MutationObserver !== 'undefined') new MutationObserver(() => { if (pgQueued) return; pgQueued = true; setTimeout(() => { pgQueued = false; const c = document.getElementById('content'); if (c) paginate(c); }, 0); })
    .observe(document.getElementById('content') || document.body, { childList: true, subtree: true });

  window.UI = { paginate, a11y, esc, fmtDate, isToday, localInput, icon, signed, fullName, klass, initials, STATUS, statusBadge, scoreLevel, meter, SCREEN, screenBadge, empty, studentField, studentCard, studentCards, telLinks, numAttrs, numValue, NUM, parseStudent, parseMyStudent, dialog, confirm: ask, confirmDialog, deleteDialog, toast, refreshIcons, hydratePhotos, picImg, shrinkImage, staffAvatar, staffInitial, squareImage, readSheet, readSheets, download, parseCSV };
})();
