/* THK-Repair: sign-in (shared with Student Life), data, pages, actions.
   The database decides every right (RLS + repair_save / repair_action); buttons here are only for looks. */
(function () {
  const { esc, icon, fmtDate } = UI;

  /* ---- sign-in: the same storage as Student Life, so a person signed in there is signed in here (same github.io origin) ---- */
  const ls = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* */ } } };
  const remembers = () => ls.get('sa-remember') !== '0';
  const authStorage = {
    getItem(k) { try { return (remembers() ? localStorage : sessionStorage).getItem(k); } catch (e) { return null; } },
    setItem(k, v) { try { (remembers() ? localStorage : sessionStorage).setItem(k, v); } catch (e) { /* */ } },
    removeItem(k) { try { localStorage.removeItem(k); } catch (e) { /* */ } try { sessionStorage.removeItem(k); } catch (e) { /* */ } },
  };
  const sb = window.supabase.createClient(SA_CONFIG.supabaseUrl, SA_CONFIG.supabaseKey, { auth: { storage: authStorage } });
  const BUCKET = 'repair-files';
  const urlCache = new Map();

  const Store = window.Store = {
    sb, profile: null, roles: new Set(), list: [], people: [],
    user() { return this.profile; },
    isAdmin() { return !!this.profile && this.profile.role === 'admin'; },
    has(r) { return this.isAdmin() || this.roles.has(r); },
    staff() { return this.isAdmin() || this.roles.size > 0; },
    // signed links for <img data-pic="repair-files:path">, reused 50 minutes
    async signedUrls(bucket, paths) {
      const now = Date.now(), out = new Map(), need = [];
      paths.forEach((p) => { const c = urlCache.get(bucket + ':' + p); if (c && c.t > now) out.set(p, c.u); else need.push(p); });
      if (need.length) {
        const { data } = await sb.storage.from(bucket).createSignedUrls([...new Set(need)], 3600);
        (data || []).forEach((d) => { if (d.signedUrl) { out.set(d.path, d.signedUrl); urlCache.set(bucket + ':' + d.path, { u: d.signedUrl, t: now + 50 * 6e4 }); } });
      }
      return out;
    },
    async load() {
      const { data, error } = await sb.from('repair_requests').select('*').order('created_at', { ascending: false }).limit(500);
      if (error) throw error;
      this.list = data || [];
    },
    async loadPeople() { if (!this.staff()) return; const { data } = await sb.rpc('repair_people'); this.people = data || []; },
    async upload(id, kind, blob) {
      const path = `${id}/${kind}-${Date.now().toString(36)}.jpg`;
      const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false });
      if (error) throw new Error('อัปโหลดรูปไม่สำเร็จ: ' + error.message);
      sb.functions.invoke('drive-sync', { body: { bucket: BUCKET, path } }).catch(() => { /* the 15-minute retry copies it */ });
      return path;
    },
    async save(p) { const { data, error } = await sb.rpc('repair_save', { p }); if (error) throw error; return data; },
    async act(id, action, p = {}) { const { data, error } = await sb.rpc('repair_action', { p_id: id, p_action: action, p }); if (error) throw error; if (data !== 'ok') throw new Error('ไม่พบรายการนี้'); },
  };

  /* ---- words ---- */
  const CAT = { AIR: ['งานเครื่องปรับอากาศ', 'air-vent'], ELEC: ['งานไฟฟ้า', 'zap'], PLUMB: ['งานประปา', 'droplet'], PLACE: ['งานสถานที่', 'building-2'] };
  const ST = {
    draft: ['ร่าง', 'b-neutral'], pending_approval: ['รออนุมัติ', 'b-warning'], rejected: ['ไม่อนุมัติ', 'b-danger'], approved: ['อนุมัติแล้ว · รอมอบหมายช่าง', 'b-info'],
    assigned: ['มอบหมายช่างแล้ว', 'b-info'], in_progress: ['กำลังดำเนินการ', 'b-navy'], waiting_procurement: ['รอจัดซื้อ / รออะไหล่', 'b-warning'],
    completed: ['ซ่อมเสร็จแล้ว', 'b-success'], cancelled: ['ยกเลิก', 'b-neutral'],
  };
  const URG = { normal: 'ปกติ', urgent: 'เร่งด่วน', emergency: 'ฉุกเฉิน' };
  const RES = { fixed: 'ซ่อมเสร็จใช้งานได้', partial: 'ซ่อมได้บางส่วน', not_fixed: 'ซ่อมไม่ได้' };
  const ACT = { draft: 'บันทึกร่าง', submit: 'ส่งคำร้อง', approve: 'อนุมัติ', reject: 'ไม่อนุมัติ', assign: 'มอบหมายช่าง', start: 'เริ่มดำเนินการ', wait: 'รอจัดซื้อ / อะไหล่', resume: 'ดำเนินการต่อ', done: 'บันทึกผลการซ่อม', cancel: 'ยกเลิก' };
  const badge = (s) => `<span class="badge ${(ST[s] || ['', 'b-neutral'])[1]}">${esc((ST[s] || [s])[0])}</span>`;
  const catText = (c) => (CAT[c] || [c])[0];
  const me = () => (Store.profile ? Store.profile.id : '');
  const pic = (p, attrs = 'alt="" loading="lazy"') => UI.picImg(BUCKET, p, attrs);
  const OPEN = ['pending_approval', 'approved', 'assigned', 'in_progress', 'waiting_procurement'];

  /* who should act now (for the bell, the cards and the "waits on me" lists) */
  const waitsOnMe = (x) => (x.status === 'pending_approval' && Store.has('approver') && x.requester_id !== me())
    || (x.status === 'approved' && (Store.has('approver') || Store.has('admin')))
    || (['assigned', 'in_progress', 'waiting_procurement'].includes(x.status) && x.assign_to === me());

  /* ---- shell ---- */
  const $ = (s, r = document) => r.querySelector(s);
  let route = '';
  function nav() {
    const is = (p) => route === p || route.startsWith(p + '?');
    const a = (href, ic, label) => `<a href="#/${href}" class="${is(href) ? 'active' : ''}">${icon(ic)}<span>${esc(label)}</span></a>`;
    $('#nav').innerHTML = a('', 'layout-dashboard', 'หน้าแรก') + a('new', 'square-pen', 'แจ้งซ่อม') + a('mine', 'list', 'คำร้องของฉัน')
      + (Store.staff() ? `<div class="nav-label">งานซ่อม</div>${Store.has('approver') ? a('approve', 'stamp', 'รออนุมัติ') : ''}${Store.has('technician') ? a('work', 'wrench', 'งานของช่าง') : ''}${a('all', 'folder-open', 'ทุกรายการ')}` : '')
      + (Store.isAdmin() ? `<div class="nav-label">ระบบ</div>${a('roles', 'users', 'ผู้ใช้และสิทธิ์')}` : '');
  }
  function setPage(title, html) {
    $('#page-title').textContent = title;
    $('#content').innerHTML = html;
    nav(); bell(); UI.refreshIcons(); UI.hydratePhotos($('#content')); UI.paginate($('#content'));
    document.querySelector('.shell').classList.remove('nav-open');
  }
  const card = (label, n, href, tone, ic) => `<a class="stat card ${route === href ? 'on' : ''}" href="#/${href}"><div class="stat-ic ${tone}">${icon(ic)}</div><div><div class="stat-label">${esc(label)}</div><div class="stat-val">${n}</div></div></a>`;

  function table(list, empty) {
    if (!list.length) return UI.empty(empty, 'inbox');
    return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>เลขที่</th><th>ประเภท</th><th>รายการ</th><th>สถานที่</th><th>ผู้แจ้ง</th><th>สถานะ</th><th></th></tr></thead><tbody>
      ${list.map((x) => `<tr><td>${esc(x.doc_no || 'ร่าง')}<div class="muted small">${fmtDate(x.submitted_at || x.created_at)}</div></td><td>${esc(catText(x.category))}${x.urgency !== 'normal' ? ` <span class="badge b-danger">${esc(URG[x.urgency])}</span>` : ''}</td>
        <td>${esc(x.item)}</td><td>${esc([x.building, x.room, x.place].filter(Boolean).join(' · '))}</td><td>${esc(x.requester_name || '')}</td><td>${badge(x.status)}${x.assign_name ? `<div class="muted small">ช่าง: ${esc(x.assign_name)}</div>` : ''}</td>
        <td><a class="btn ${waitsOnMe(x) ? 'primary' : 'secondary'} sm" href="#/r/${esc(x.id)}">${icon(waitsOnMe(x) ? 'arrow-right' : 'eye', 'i16')}${waitsOnMe(x) ? 'ดำเนินการ' : 'ดู'}</a></td></tr>`).join('')}</tbody></table></div>`;
  }

  /* ---- pages ---- */
  function home() {
    const L = Store.list, mine = L.filter((x) => x.requester_id === me());
    const cards = [card('คำร้องของฉันที่ยังไม่เสร็จ', mine.filter((x) => OPEN.includes(x.status)).length, 'mine', 'tone-navy', 'list')];
    if (Store.has('approver')) cards.push(card('รออนุมัติ', L.filter((x) => x.status === 'pending_approval' && x.requester_id !== me()).length, 'approve', 'tone-amber', 'stamp'));
    if (Store.has('approver') || Store.has('admin')) cards.push(card('อนุมัติแล้ว รอมอบหมายช่าง', L.filter((x) => x.status === 'approved').length, 'all?st=approved', 'tone-blue', 'user-plus'));
    if (Store.has('technician')) cards.push(card('งานของฉัน (ช่าง)', L.filter((x) => x.assign_to === me() && ['assigned', 'in_progress', 'waiting_procurement'].includes(x.status)).length, 'work', 'tone-green', 'wrench'));
    if (Store.staff()) cards.push(card('กำลังดำเนินการทั้งหมด', L.filter((x) => ['assigned', 'in_progress', 'waiting_procurement'].includes(x.status)).length, 'all?st=open', 'tone-navy', 'hammer'));
    const wait = L.filter(waitsOnMe);
    setPage('หน้าแรก', `<div class="page-head acts-only"><div class="actions"><a class="btn primary" href="#/new">${icon('plus')}แจ้งซ่อม</a></div></div>
      <div class="cards-row">${cards.join('')}</div>
      <div class="card"><div class="card-head"><h3>${icon('bell-ring')} รอคุณดำเนินการ</h3></div><div class="card-body">${table(wait, 'ไม่มีงานที่รอคุณ')}</div></div>
      <div class="card"><div class="card-head"><h3>${icon('history')} คำร้องล่าสุดของฉัน</h3></div><div class="card-body">${table(mine.slice(0, 20), 'ยังไม่มีคำร้อง · กด "แจ้งซ่อม" เพื่อเริ่ม')}</div></div>`);
  }
  function listPage(kind, q) {
    const L = Store.list;
    let list, title;
    if (kind === 'mine') { list = L.filter((x) => x.requester_id === me()); title = 'คำร้องของฉัน'; }
    else if (kind === 'approve') { list = L.filter((x) => x.status === 'pending_approval' && x.requester_id !== me()); title = 'รออนุมัติ'; }
    else if (kind === 'work') { list = L.filter((x) => x.assign_to === me()); list.sort((a, b) => (OPEN.includes(b.status) - OPEN.includes(a.status))); title = 'งานของช่าง'; }
    else { list = L; title = 'ทุกรายการ'; }
    const st = q.get('st') || '', cat = q.get('cat') || '', s = (q.get('q') || '').trim().toLowerCase();
    if (st === 'open') list = list.filter((x) => ['assigned', 'in_progress', 'waiting_procurement'].includes(x.status)); else if (st) list = list.filter((x) => x.status === st);
    if (cat) list = list.filter((x) => x.category === cat);
    if (s) list = list.filter((x) => [x.doc_no, x.item, x.building, x.room, x.place, x.requester_name, x.assign_name].join(' ').toLowerCase().includes(s));
    setPage(title, `<div class="card"><div class="card-body"><form class="toolbar" id="flt">
        <div class="field grow"><label>ค้นหา</label><input class="input" name="q" value="${esc(q.get('q') || '')}" placeholder="เลขที่ รายการ สถานที่ ชื่อ"></div>
        <div class="field"><label>ประเภท</label><select class="select" name="cat"><option value="">ทุกประเภท</option>${Object.entries(CAT).map(([k, v]) => `<option value="${k}" ${k === cat ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></div>
        <div class="field"><label>สถานะ</label><select class="select" name="st"><option value="">ทุกสถานะ</option><option value="open" ${st === 'open' ? 'selected' : ''}>กำลังดำเนินการ (ทั้งหมด)</option>${Object.entries(ST).map(([k, v]) => `<option value="${k}" ${k === st ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></div>
      </form>${table(list, 'ไม่มีรายการ')}</div></div>`);
    const f = $('#flt');
    const go = () => { const p = new URLSearchParams(); ['q', 'cat', 'st'].forEach((k) => { if (f[k].value) p.set(k, f[k].value); }); location.hash = `#/${kind}${p.toString() ? '?' + p : ''}`; };
    f.cat.addEventListener('change', go); f.st.addEventListener('change', go);
    f.addEventListener('submit', (e) => { e.preventDefault(); go(); });
  }

  /* the request form: new or own draft */
  const lastInfo = () => { try { return JSON.parse(ls.get('rp-me') || '{}'); } catch (e) { return {}; } };
  function form(x) {
    const id = x ? x.id : crypto.randomUUID(), li = lastInfo();
    let photos = x ? [...(x.photos || [])] : [];
    const v = (k, d = '') => esc(x ? (x[k] || '') : (li[k] || d));
    setPage(x ? 'แก้ไขร่างคำร้อง' : 'แจ้งซ่อม', `<form class="card" id="rq-form"><div class="card-body form-grid">
      <div class="field full"><label>ประเภทงาน <span class="req">*</span></label><div class="chips">${Object.entries(CAT).map(([k, c]) => `<label class="chip"><input type="radio" name="category" value="${k}" ${(x ? x.category : '') === k ? 'checked' : ''} required> ${icon(c[1], 'i16')} ${c[0]}</label>`).join('')}</div></div>
      <div class="field"><label>ชื่อ-นามสกุลผู้แจ้ง</label><input class="input" value="${esc(x ? x.requester_name : Store.profile.name)}" disabled></div>
      <div class="field"><label>ตำแหน่ง</label><input class="input" name="position" maxlength="100" value="${v('position')}"></div>
      <div class="field"><label>เบอร์โทรศัพท์</label><input class="input" name="phone" ${UI.numAttrs('phone')} value="${v('phone')}"></div>
      <div class="field"><label>ฝ่ายบริหาร / กลุ่มสาระฯ / งาน</label><input class="input" name="department" maxlength="100" value="${v('department')}"></div>
      <div class="field full"><label>รายการที่ประสงค์ดำเนินการซ่อม <span class="req">*</span></label><input class="input" name="item" maxlength="200" required value="${v('item')}" placeholder="เช่น เครื่องปรับอากาศห้อง 321 ไม่เย็น"></div>
      <div class="field"><label>หมายเลขครุภัณฑ์ (ถ้ามี)</label><input class="input" name="asset_no" maxlength="60" value="${v('asset_no')}"></div>
      <div class="field"><label>อาคาร</label><input class="input" name="building" maxlength="100" value="${v('building')}"></div>
      <div class="field"><label>หมายเลขห้อง</label><input class="input" name="room" maxlength="100" value="${v('room')}"></div>
      <div class="field"><label>บริเวณสถานที่</label><input class="input" name="place" maxlength="200" value="${v('place')}"></div>
      <div class="field full"><label>อาการที่ต้องแก้ไข <span class="req">*</span></label><textarea class="input" name="symptom" rows="4" maxlength="2000">${v('symptom')}</textarea></div>
      <div class="field"><label>ความเร่งด่วน</label><select class="select" name="urgency">${Object.entries(URG).map(([k, l]) => `<option value="${k}" ${(x ? x.urgency : 'normal') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field full"><label>รูปภาพประกอบ (ไม่เกิน 5 รูป)</label><div class="rp-photos" id="rq-ph"></div>
        <label class="btn secondary sm" style="margin-top:8px;width:max-content">${icon('camera', 'i16')}เพิ่มรูป<input type="file" accept="image/*" multiple hidden id="rq-file"></label></div>
      ${signField('ผู้ขอรับบริการ')}
      <div class="field full"><div class="notice info">${icon('info', 'i16')} บันทึกร่างไว้แก้ทีหลังได้ · กด "ส่งคำร้อง" แล้วระบบออกเลขที่ และส่งให้ผู้อนุมัติ (แก้ไขไม่ได้อีก ยกเลิกได้ก่อนอนุมัติ)</div></div>
      <div class="actions full" style="justify-content:flex-end;flex-wrap:wrap"><a class="btn ghost" href="#/">ยกเลิก</a>
        <button type="button" class="btn secondary" id="rq-draft">${icon('save', 'i16')}บันทึกร่าง</button>
        <button type="submit" class="btn primary">${icon('send', 'i16')}ส่งคำร้อง</button></div>
    </div></form>`);
    const f = $('#rq-form'), pad = signPad(f);
    const drawPh = () => { $('#rq-ph').innerHTML = photos.map((p, i) => `<span class="rp-ph">${pic(p)}<button type="button" data-rm="${i}" aria-label="เอารูปออก">✕</button></span>`).join('') || '<span class="muted small">ยังไม่มีรูป</span>';
      $('#rq-ph').querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => { photos.splice(Number(b.dataset.rm), 1); drawPh(); })); UI.hydratePhotos($('#rq-ph')); };
    drawPh();
    $('#rq-file').addEventListener('change', async (e) => {
      const files = [...e.target.files].slice(0, 5 - photos.length); e.target.value = '';
      for (const file of files) {
        try { photos.push(await Store.upload(id, 'photo', await UI.shrinkImage(file, 1280, 0.82))); drawPh(); } catch (err) { UI.toast(err.message, 'error'); }
      }
    });
    const payload = (submit) => {
      const d = Object.fromEntries(new FormData(f));
      ls.set('rp-me', JSON.stringify({ position: d.position, phone: d.phone, department: d.department }));
      return { id, submit, category: d.category, item: d.item, position: d.position, phone: UI.numValue('phone', d.phone || ''), department: d.department,
        asset_no: d.asset_no, building: d.building, room: d.room, place: d.place, symptom: d.symptom, urgency: d.urgency, photos };
    };
    const busy = (on) => f.querySelectorAll('button').forEach((b) => { b.disabled = on; });
    $('#rq-draft').addEventListener('click', async () => {
      if (!f.category.value || !f.item.value.trim()) return UI.toast('เลือกประเภทงานและกรอกรายการที่ต้องการซ่อมก่อน', 'error');
      busy(true);
      try { await Store.save(payload(false)); await Store.load(); UI.toast('บันทึกร่างแล้ว', 'success'); location.hash = '#/r/' + id; } catch (err) { UI.toast(err.message, 'error'); } finally { busy(false); }
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (pad.empty()) return UI.toast('ผู้ขอรับบริการต้องลงลายมือชื่อก่อนส่ง', 'error');
      if (!(await UI.confirm('ส่งคำร้องให้ผู้อนุมัติ? ส่งแล้วแก้ไขไม่ได้', { title: 'ส่งคำร้องแจ้งซ่อม', ok: 'ส่งคำร้อง' }))) return;
      busy(true);
      try {
        const p = payload(true);
        if (!x) await Store.save({ ...p, submit: false }); // the draft first, so the signature upload belongs to a request of this person
        p.sign = await Store.upload(id, 'sign-req', await pad.blob());
        const r = await Store.save(p); await Store.load();
        UI.toast(`ส่งคำร้องแล้ว เลขที่ ${r.doc_no}`, 'success'); location.hash = '#/r/' + id;
      } catch (err) { UI.toast(err.message, 'error'); } finally { busy(false); }
    });
  }

  /* signature pad: the same as Student Life's leave app (finger, stylus or mouse → white JPEG) */
  function signPad(root) {
    const c = root.querySelector('canvas.sign-pad'), g = c.getContext('2d');
    let drawn = false, last = null;
    const fit = () => { const r = c.getBoundingClientRect(), k = window.devicePixelRatio || 1; c.width = Math.round(r.width * k); c.height = Math.round(r.height * k);
      g.setTransform(k, 0, 0, k, 0, 0); g.fillStyle = '#fff'; g.fillRect(0, 0, r.width, r.height); g.lineWidth = 2.4; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#0b1d6b'; drawn = false; };
    const pt = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('pointerdown', (e) => { e.preventDefault(); if (!drawn) fit(); c.setPointerCapture(e.pointerId); last = pt(e); g.beginPath(); g.arc(last[0], last[1], 1.1, 0, 7); g.fillStyle = '#0b1d6b'; g.fill(); drawn = true; });
    c.addEventListener('pointermove', (e) => { if (!last) return; const p = pt(e); g.beginPath(); g.moveTo(last[0], last[1]); g.lineTo(p[0], p[1]); g.stroke(); last = p; });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => c.addEventListener(t, () => { last = null; }));
    root.querySelector('[data-sign-clear]').addEventListener('click', fit);
    new ResizeObserver(() => { if (!drawn) fit(); }).observe(c);
    return { empty: () => !drawn, blob: () => new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9)) };
  }
  const signField = (who) => `<div class="field full sign-box"><label>ลายมือชื่อ${esc(who)} <span class="req">*</span></label><canvas class="sign-pad" aria-label="ช่องลงลายมือชื่อ"></canvas>
    <div class="actions" style="justify-content:space-between"><span class="help">เซ็นด้วยนิ้ว ปากกา หรือเมาส์ในกรอบด้านบน</span><button type="button" class="btn ghost sm" data-sign-clear>ล้าง เซ็นใหม่</button></div></div>`;
  const sha256 = async (blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');

  /* detail + the buttons of the person's step */
  function detail(id) {
    const x = Store.list.find((r) => r.id === id);
    if (!x) return setPage('ไม่พบรายการ', `<div class="card"><div class="card-body">${UI.empty('ไม่พบรายการนี้ หรือคุณไม่มีสิทธิ์ดู', 'search-x')}</div></div>`);
    const kv = (k, val) => (val ? `<div>${esc(k)}</div><div>${val}</div>` : '');
    const b = (a, label, cls = 'secondary', ic = 'check') => `<button class="btn ${cls}" data-act="${a}">${icon(ic, 'i16')}${label}</button>`;
    const btns = [];
    if (x.status === 'draft' && x.requester_id === me()) btns.push(`<a class="btn primary" href="#/edit/${esc(x.id)}">${icon('pencil', 'i16')}แก้ไข / ส่งคำร้อง</a>`);
    if (x.status === 'pending_approval' && Store.has('approver') && x.requester_id !== me()) btns.push(b('approve', 'อนุมัติ', 'primary', 'stamp'), b('reject', 'ไม่อนุมัติ', 'ghost', 'x'));
    if (['approved', 'assigned', 'in_progress', 'waiting_procurement'].includes(x.status) && (Store.has('approver') || Store.has('admin'))) btns.push(b('assign', x.assign_to ? 'เปลี่ยนช่าง' : 'มอบหมายช่าง', x.status === 'approved' ? 'primary' : 'secondary', 'user-plus'));
    if (x.assign_to === me()) {
      if (x.status === 'assigned') btns.push(b('start', 'เริ่มดำเนินการ', 'primary', 'play'));
      if (x.status === 'in_progress') btns.push(b('wait', 'รอจัดซื้อ / อะไหล่', 'ghost', 'pause'));
      if (x.status === 'waiting_procurement') btns.push(b('resume', 'ดำเนินการต่อ', 'secondary', 'play'));
      if (['in_progress', 'waiting_procurement'].includes(x.status)) btns.push(b('done', 'บันทึกผลการซ่อม', 'primary', 'circle-check'));
    }
    if ((x.requester_id === me() && ['draft', 'pending_approval'].includes(x.status)) || (Store.has('admin') && !['completed', 'cancelled'].includes(x.status))) btns.push(b('cancel', 'ยกเลิกคำร้อง', 'ghost', 'ban'));
    if (x.status !== 'draft') btns.push(b('print', 'พิมพ์ / PDF', 'secondary', 'printer'));
    const signImg = (p, who) => (p ? `<div><div class="muted small">${esc(who)}</div>${pic(p, `class="rp-sign-img" alt="ลายมือชื่อ${esc(who)}"`)}</div>` : '');
    setPage(x.doc_no || 'ร่างคำร้อง', `<div class="page-head acts-only"><div class="actions" style="flex-wrap:wrap">${btns.join('')}</div></div>
      <div class="card"><div class="card-head"><h3>${icon((CAT[x.category] || [])[1] || 'wrench')} ${esc(catText(x.category))} · ${esc(x.doc_no || 'ร่าง')}</h3>${badge(x.status)}</div><div class="card-body"><div class="rp-kv">
        ${kv('รายการ', esc(x.item))}${kv('หมายเลขครุภัณฑ์', esc(x.asset_no || ''))}${kv('สถานที่', esc([x.building && 'อาคาร ' + x.building, x.room && 'ห้อง ' + x.room, x.place].filter(Boolean).join(' · ')))}
        ${kv('อาการ', esc(x.symptom || ''))}${kv('ความเร่งด่วน', esc(URG[x.urgency] || ''))}
        ${kv('ผู้แจ้ง', esc([x.requester_name, x.position, x.department].filter(Boolean).join(' · ')))}${kv('เบอร์โทร', x.phone ? `<a href="tel:${esc(x.phone)}">${esc(x.phone)}</a>` : '')}
        ${kv('วันที่แจ้ง', x.submitted_at ? fmtDate(x.submitted_at, true) : '')}
        ${kv('ผลอนุมัติ', x.approve_at ? `${esc(x.status === 'rejected' ? 'ไม่อนุมัติ' : 'อนุมัติ')} โดย ${esc(x.approve_name)} · ${fmtDate(x.approve_at, true)}${x.approve_note ? '<br>' + esc(x.approve_note) : ''}` : '')}
        ${kv('ช่างผู้รับผิดชอบ', x.assign_name ? esc(x.assign_name) + ` <span class="muted small">(มอบหมายโดย ${esc(x.assign_by_name || '')})</span>` : '')}
        ${kv('รอจัดซื้อ / อะไหล่', esc(x.status === 'waiting_procurement' ? x.wait_note || '' : ''))}
        ${kv('การดำเนินงาน', esc(x.work_note || ''))}${kv('ผลการซ่อม', esc(RES[x.result] || ''))}
        ${kv('วัสดุที่ใช้', (x.materials || []).map((m) => esc(`${m.name} ${m.qty} ${m.unit}${Number(m.cost) ? ' · ' + Number(m.cost).toLocaleString('th-TH') + ' บาท' : ''}`)).join('<br>'))}
        ${kv('ค่าใช้จ่ายจริง', x.cost != null ? Number(x.cost).toLocaleString('th-TH') + ' บาท' : '')}${kv('ยกเลิก', esc(x.status === 'cancelled' ? x.cancel_note || 'ผู้แจ้งยกเลิกเอง' : ''))}
      </div>
      ${(x.photos || []).length ? `<h4>รูปก่อนซ่อม</h4><div class="rp-photos">${x.photos.map((p) => pic(p)).join('')}</div>` : ''}
      ${(x.after_photos || []).length ? `<h4>รูปหลังซ่อม</h4><div class="rp-photos">${x.after_photos.map((p) => pic(p)).join('')}</div>` : ''}
      <div class="rp-photos" style="margin-top:12px;gap:24px">${signImg(x.requester_sign, 'ผู้ขอรับบริการ')}${signImg(x.approve_sign, 'ผู้อนุมัติ')}${signImg(x.done_sign, 'ผู้ปฏิบัติงาน')}</div>
      </div></div>
      <div class="card"><div class="card-head"><h3>${icon('history')} ประวัติการดำเนินการ</h3></div><div class="card-body"><ul class="rp-log">
        ${(x.log || []).slice().reverse().map((l) => `<li><b>${esc(ACT[l.action] || l.action)}</b> · ${esc(l.name || '')} · <span class="muted small">${fmtDate(l.at, true)}</span>${l.note ? `<div class="muted">${esc(l.note)}</div>` : ''}</li>`).join('')}</ul></div></div>`);
    $('#content').querySelectorAll('[data-act]').forEach((el) => el.addEventListener('click', () => doAct(x, el.dataset.act)));
  }

  async function after(msg, id) { await Store.load(); UI.toast(msg, 'success'); render(); }
  async function doAct(x, a) {
    try {
      if (a === 'print') return printForm(x);
      if (a === 'start' || a === 'resume') { await Store.act(x.id, a); return after(a === 'start' ? 'เริ่มดำเนินการแล้ว' : 'ดำเนินการต่อแล้ว'); }
      if (a === 'cancel') {
        const own = x.requester_id === me() && ['draft', 'pending_approval'].includes(x.status);
        UI.dialog({ title: 'ยกเลิกคำร้อง ' + (x.doc_no || ''), submitLabel: 'ยกเลิกคำร้อง', submitClass: 'accent', cancelLabel: 'ปิด',
          body: `<div class="field full"><label>เหตุผล ${own ? '(ไม่บังคับ)' : '<span class="req">*</span>'}</label><textarea class="input" name="note" rows="3" maxlength="1000" ${own ? '' : 'required minlength="3"'}></textarea></div>`,
          onSubmit: async (v) => { await Store.act(x.id, 'cancel', { note: v.note }); await after('ยกเลิกแล้ว'); } });
        return;
      }
      if (a === 'reject' || a === 'wait') {
        UI.dialog({ title: a === 'reject' ? 'ไม่อนุมัติ ' + x.doc_no : 'รอจัดซื้อ / รออะไหล่', submitLabel: a === 'reject' ? 'ไม่อนุมัติ' : 'บันทึก', submitClass: a === 'reject' ? 'accent' : 'primary',
          body: `<div class="field full"><label>${a === 'reject' ? 'เหตุผลที่ไม่อนุมัติ' : 'รออะไร (เช่น สั่งคอมเพรสเซอร์ใหม่)'} <span class="req">*</span></label><textarea class="input" name="note" rows="3" maxlength="1000" required minlength="3"></textarea></div>`,
          onSubmit: async (v) => { await Store.act(x.id, a, { note: v.note }); await after(a === 'reject' ? 'บันทึกไม่อนุมัติแล้ว' : 'บันทึกแล้ว'); } });
        return;
      }
      if (a === 'approve' || a === 'assign') {
        await Store.loadPeople();
        const techs = Store.people.filter((p) => (p.roles || []).includes('technician'));
        const pick = `<div class="field full"><label>มอบหมายช่าง ${a === 'assign' ? '<span class="req">*</span>' : '(ไม่บังคับ มอบหมายทีหลังได้)'}</label><select class="select" name="assign_to" ${a === 'assign' ? 'required' : ''}>
          <option value="">${techs.length ? '— เลือกช่าง —' : 'ยังไม่มีผู้ที่ได้บทบาทช่าง'}</option>${techs.map((t) => `<option value="${esc(t.id)}" ${t.id === x.assign_to ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>`;
        const d = UI.dialog({ title: (a === 'approve' ? 'อนุมัติ ' : 'มอบหมายช่าง ') + x.doc_no, submitLabel: a === 'approve' ? 'อนุมัติและลงนาม' : 'มอบหมาย',
          body: `<div class="muted">${esc(catText(x.category))} · ${esc(x.item)}</div>${a === 'approve' ? `<div class="field full"><label>ความเห็น (ไม่บังคับ)</label><textarea class="input" name="note" rows="2" maxlength="1000"></textarea></div>${signField('ผู้อนุมัติ')}` : ''}${pick}`,
          onSubmit: async (v) => {
            if (a === 'assign') { await Store.act(x.id, 'assign', { assign_to: v.assign_to }); return after('มอบหมายช่างแล้ว'); }
            if (pad.empty()) throw new Error('ลงลายมือชื่อก่อนอนุมัติ');
            const blob = await pad.blob(), sign = await Store.upload(x.id, 'sign-ok', blob);
            await Store.act(x.id, 'approve', { note: v.note, sign, sha256: await sha256(blob), assign_to: v.assign_to || '' });
            return after('อนุมัติแล้ว' + (v.assign_to ? ' และมอบหมายช่างแล้ว' : ''));
          } });
        const pad = a === 'approve' ? signPad(d.form) : null;
        return;
      }
      if (a === 'done') {
        let after_photos = [];
        const row = (m = {}) => `<div class="row"><input class="input" data-k="name" maxlength="100" placeholder="วัสดุ" value="${esc(m.name || '')}"><input class="input" data-k="qty" inputmode="decimal" placeholder="จำนวน"><input class="input" data-k="unit" maxlength="20" placeholder="หน่วย"><input class="input" data-k="cost" inputmode="decimal" placeholder="บาท"><button type="button" class="btn ghost sm" data-rmrow aria-label="ลบแถว">✕</button></div>`;
        const d = UI.dialog({ title: 'บันทึกผลการซ่อม ' + x.doc_no, size: 'lg', submitLabel: 'บันทึกผลและปิดงาน',
          body: `<div class="form-grid">
            <div class="field full"><label>รายละเอียดการดำเนินงาน <span class="req">*</span></label><textarea class="input" name="work_note" rows="3" maxlength="2000" required minlength="3"></textarea></div>
            <div class="field"><label>ผลการซ่อม <span class="req">*</span></label><select class="select" name="result" required><option value="">— เลือก —</option>${Object.entries(RES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
            <div class="field"><label>ค่าใช้จ่ายจริง (บาท)</label><input class="input" name="cost" inputmode="decimal" pattern="[0-9]{1,8}(\\.[0-9]{1,2})?"></div>
            <div class="field full rp-mat"><label>รายการวัสดุที่ใช้</label><div id="mat">${row()}</div><button type="button" class="btn ghost sm" id="mat-add">${icon('plus', 'i16')}เพิ่มแถว</button></div>
            <div class="field full"><label>รูปหลังซ่อม (ไม่เกิน 5 รูป)</label><div class="rp-photos" id="af-ph"></div><label class="btn secondary sm" style="margin-top:8px;width:max-content">${icon('camera', 'i16')}เพิ่มรูป<input type="file" accept="image/*" multiple hidden id="af-file"></label></div>
            ${signField('ผู้ปฏิบัติงาน')}</div>`,
          onSubmit: async (v) => {
            if (pad.empty()) throw new Error('ลงลายมือชื่อผู้ปฏิบัติงานก่อน');
            const mats = [...d.form.querySelectorAll('#mat .row')].map((r) => Object.fromEntries([...r.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.value.trim()]))).filter((m) => m.name);
            if (mats.some((m) => (m.qty && !/^\d{1,7}(\.\d{1,2})?$/.test(m.qty)) || (m.cost && !/^\d{1,9}(\.\d{1,2})?$/.test(m.cost)))) throw new Error('จำนวน / ราคาวัสดุเป็นตัวเลขเท่านั้น');
            const sign = await Store.upload(x.id, 'sign-done', await pad.blob());
            await Store.act(x.id, 'done', { work_note: v.work_note, result: v.result, cost: v.cost || '', materials: mats.map((m) => ({ name: m.name, qty: m.qty || '0', unit: m.unit, cost: m.cost || '0' })), after_photos, sign });
            return after('บันทึกผลการซ่อมแล้ว งานเสร็จสิ้น');
          } });
        const pad = signPad(d.form), box = d.form.querySelector('#mat');
        const bindRows = () => box.querySelectorAll('[data-rmrow]').forEach((bt) => { bt.onclick = () => { if (box.children.length > 1) bt.parentElement.remove(); }; });
        bindRows();
        d.form.querySelector('#mat-add').addEventListener('click', () => { if (box.children.length < 50) { box.insertAdjacentHTML('beforeend', row()); bindRows(); } });
        const drawAf = () => { d.form.querySelector('#af-ph').innerHTML = after_photos.map((p) => pic(p)).join('') || '<span class="muted small">ยังไม่มีรูป</span>'; UI.hydratePhotos(d.form); };
        drawAf();
        d.form.querySelector('#af-file').addEventListener('change', async (e) => {
          const files = [...e.target.files].slice(0, 5 - after_photos.length); e.target.value = '';
          for (const file of files) { try { after_photos.push(await Store.upload(x.id, 'after', await UI.shrinkImage(file, 1280, 0.82))); drawAf(); } catch (err) { UI.toast(err.message, 'error'); } }
        });
        UI.refreshIcons();
      }
    } catch (err) { UI.toast(err.message, 'error'); }
  }

  /* A4 form drawn from the data each time (nothing stored) */
  async function printForm(x) {
    const s = (p, who, name, at) => `<div>${p ? pic(p, 'alt=""') : '<div style="height:44px"></div>'}<div class="ln">(${esc(name || '................................')})</div><div>${esc(who)}</div><div>${at ? fmtDate(at, true) : ''}</div></div>`;
    const tick = (on) => (on ? '☑' : '☐');
    const html = `<div class="rq"><div class="hd"><img src="img/logo.png?v=20261208b" alt=""><div><h2>ใบคำร้องขอดำเนินการซ่อมงานอาคารสถานที่และงานสาธารณูปโภค</h2><div style="text-align:center">โรงเรียนธรรมศาสตร์คลองหลวงวิทยาคม</div></div></div>
      <div class="no">เลขที่ ${esc(x.doc_no || '')} · วันที่ ${x.submitted_at ? fmtDate(x.submitted_at) : ''}</div>
      <div class="sec">ส่วนที่ 1 ผู้ขอรับบริการ</div>
      <table><tr><td style="width:50%">ชื่อ-นามสกุล ${esc(x.requester_name || '')}</td><td>ตำแหน่ง ${esc(x.position || '')}</td></tr>
      <tr><td>โทรศัพท์ ${esc(x.phone || '')}</td><td>ฝ่าย / กลุ่มสาระฯ / งาน ${esc(x.department || '')}</td></tr>
      <tr><td colspan="2">ประเภทงาน ${Object.entries(CAT).map(([k, c]) => `${tick(x.category === k)} ${c[0]}`).join('&nbsp;&nbsp; ')}</td></tr>
      <tr><td colspan="2">รายการที่ประสงค์ดำเนินการซ่อม ${esc(x.item)}${x.asset_no ? ' · หมายเลขครุภัณฑ์ ' + esc(x.asset_no) : ''}</td></tr>
      <tr><td colspan="2">สถานที่ อาคาร ${esc(x.building || '-')} ห้อง ${esc(x.room || '-')} บริเวณ ${esc(x.place || '-')}</td></tr>
      <tr><td colspan="2">อาการที่ต้องแก้ไข ${esc(x.symptom || '')}<br>ความเร่งด่วน ${esc(URG[x.urgency] || '')}</td></tr></table>
      ${(x.photos || []).length ? `<div class="pics">${x.photos.map((p) => pic(p, 'alt=""')).join('')}</div>` : ''}
      <div class="signs">${s(x.requester_sign, 'ผู้ขอรับบริการ', x.requester_name, x.submitted_at)}</div>
      <div class="sec">ส่วนที่ 2 ความเห็นผู้บริหาร</div>
      <table><tr><td>${tick(x.approve_at && x.status !== 'rejected')} อนุมัติดำเนินการ &nbsp; ${tick(x.status === 'rejected')} ไม่อนุมัติ ${x.approve_note ? '· ' + esc(x.approve_note) : ''}</td></tr></table>
      <div class="signs">${s(x.approve_sign, 'ผู้อนุมัติ', x.approve_name, x.approve_at)}</div>
      <div class="sec">ส่วนที่ 3 รายงานผลการดำเนินงาน</div>
      <table><tr><td colspan="4">ผู้ปฏิบัติงาน ${esc(x.assign_name || '')} · รายละเอียด ${esc(x.work_note || '')}</td></tr>
      <tr><th>วัสดุที่ใช้</th><th style="width:15%">จำนวน</th><th style="width:15%">หน่วย</th><th style="width:20%">ราคา (บาท)</th></tr>
      ${(x.materials || []).map((m) => `<tr><td>${esc(m.name)}</td><td>${esc(m.qty)}</td><td>${esc(m.unit)}</td><td>${Number(m.cost).toLocaleString('th-TH')}</td></tr>`).join('') || '<tr><td colspan="4">-</td></tr>'}
      <tr><td colspan="4">ผลการซ่อม ${Object.entries(RES).map(([k, l]) => `${tick(x.result === k)} ${l}`).join('&nbsp;&nbsp; ')} · ค่าใช้จ่ายจริง ${x.cost != null ? Number(x.cost).toLocaleString('th-TH') + ' บาท' : '-'}</td></tr></table>
      ${(x.after_photos || []).length ? `<div class="pics">${x.after_photos.map((p) => pic(p, 'alt=""')).join('')}</div>` : ''}
      <div class="signs">${s(x.done_sign, 'ผู้ปฏิบัติงาน', x.done_name, x.done_at)}</div></div>`;
    const sheet = $('#print-sheet');
    sheet.innerHTML = html;
    await UI.hydratePhotos(sheet);
    await Promise.all([...sheet.querySelectorAll('img')].map((i) => (i.complete ? 0 : new Promise((ok) => { i.onload = i.onerror = ok; }))));
    document.body.classList.add('printing-sheet');
    const done = () => { document.body.classList.remove('printing-sheet'); sheet.innerHTML = ''; window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  }

  /* admin: who holds which repair role (Student Life admins only; the database checks) */
  async function rolesPage() {
    if (!Store.isAdmin()) return setPage('ผู้ใช้และสิทธิ์', `<div class="card"><div class="card-body">${UI.empty('เฉพาะผู้ดูแลระบบ', 'lock')}</div></div>`);
    setPage('ผู้ใช้และสิทธิ์', `<div class="card"><div class="card-body">กำลังโหลด…</div></div>`);
    const [{ data: staff, error }, { data: rr }] = await Promise.all([
      sb.from('profiles').select('id,name,email,role').not('role', 'in', '(pending,parent,security,none)').order('name'),
      sb.from('repair_roles').select('user_id,role')]);
    if (error) return UI.toast(error.message, 'error');
    const has = (u, r) => (rr || []).some((x) => x.user_id === u && x.role === r);
    const R = [['approver', 'ผู้อนุมัติ'], ['technician', 'ช่าง'], ['admin', 'ผู้ดูแลระบบแจ้งซ่อม']];
    setPage('ผู้ใช้และสิทธิ์', `<div class="card"><div class="card-body"><div class="notice info">${icon('info', 'i16')} บัญชีเดียวกับ Student Life · ทุกคนแจ้งซ่อมได้ · ติ๊กบทบาทเพิ่มแล้วกดบันทึกในแถวนั้น (ผู้ดูแลระบบ Student Life เป็นผู้ดูแลระบบแจ้งซ่อมอยู่แล้ว)</div>
      <div class="toolbar"><div class="field grow"><label>ค้นหา</label><input class="input" id="rf" placeholder="ชื่อ / อีเมล"></div></div>
      <div class="tbl-wrap"><table class="tbl" id="rt"><thead><tr><th>ชื่อ</th>${R.map(([, l]) => `<th>${l}</th>`).join('')}<th></th></tr></thead><tbody>
      ${(staff || []).map((u) => `<tr data-u="${esc(u.id)}" data-s="${esc(((u.name || '') + ' ' + (u.email || '')).toLowerCase())}"><td>${esc(u.name || u.email)}<div class="muted small">${esc(u.email || '')}</div></td>
        ${R.map(([k]) => `<td><input type="checkbox" data-r="${k}" ${has(u.id, k) ? 'checked' : ''} aria-label="${k}"></td>`).join('')}<td><button class="btn secondary sm" data-save>บันทึก</button></td></tr>`).join('')}</tbody></table></div></div></div>`);
    $('#rf').addEventListener('input', (e) => { const s = e.target.value.trim().toLowerCase(); $('#rt').querySelectorAll('tbody tr').forEach((tr) => { tr.classList.toggle('pg-hide', !!s && !tr.dataset.s.includes(s)); }); });
    $('#rt').querySelectorAll('[data-save]').forEach((bt) => bt.addEventListener('click', async () => {
      const tr = bt.closest('tr'), roles = [...tr.querySelectorAll('[data-r]:checked')].map((c) => c.dataset.r);
      bt.disabled = true;
      const { error: e } = await sb.rpc('repair_set_roles', { p_user: tr.dataset.u, p_roles: roles });
      bt.disabled = false;
      UI.toast(e ? e.message : 'บันทึกสิทธิ์แล้ว', e ? 'error' : 'success');
    }));
  }

  /* bell: things that wait on this person (from the list already loaded) */
  function bell() {
    const items = Store.list.filter(waitsOnMe), btn = $('.bell-btn'), box = $('#bell-box');
    btn.querySelector('.bell-n').textContent = items.length ? String(items.length) : '';
    box.innerHTML = `<div class="bell-head">รอคุณดำเนินการ</div>${items.length ? items.slice(0, 30).map((x) => `<a class="bell-item" href="#/r/${esc(x.id)}">${icon('wrench', 'i16')}<span>${esc(x.doc_no || 'ร่าง')} · ${esc(ST[x.status][0])} · ${esc(x.item)}</span></a>`).join('') : '<div class="bell-empty muted small">ไม่มีรายการที่รอคุณ</div>'}`;
  }

  function render() {
    const h = location.hash.replace(/^#\/?/, ''), [path, qs] = h.split('?'), q = new URLSearchParams(qs || '');
    route = h;
    $('#bell-box').hidden = true;
    if (path.startsWith('r/')) return detail(path.slice(2));
    if (path.startsWith('edit/')) { const x = Store.list.find((r) => r.id === path.slice(5) && r.status === 'draft' && r.requester_id === me()); return x ? form(x) : detail(path.slice(5)); }
    if (path === 'new') return form(null);
    if (['mine', 'approve', 'work', 'all'].includes(path)) return listPage(path, q);
    if (path === 'roles') return rolesPage();
    return home();
  }

  /* ---- start ---- */
  function signInScreen(msg) {
    const g = $('#gate');
    g.hidden = false; document.querySelector('.shell').hidden = true;
    g.innerHTML = `<form class="card" id="si" style="max-width:420px;width:100%;margin:auto;padding:28px">
      <div style="text-align:center"><img src="img/logo-full.png?v=20261208b" alt="GeneralAffairs" width="220" style="max-width:70%;height:auto"><h2 style="margin:8px 0 0">THK-Repair</h2><div class="muted">ระบบแจ้งซ่อมอาคารสถานที่ · ใช้บัญชีเดียวกับ Student Life</div></div>
      ${msg ? `<div class="notice warn" style="margin-top:12px">${esc(msg)}</div>` : ''}
      <div class="field" style="margin-top:16px"><label>อีเมล</label><input class="input" name="email" type="email" autocomplete="username" required></div>
      <div class="field"><label>รหัสผ่าน</label><input class="input" name="password" type="password" autocomplete="current-password" required></div>
      <button class="btn primary" style="width:100%;margin-top:8px">เข้าสู่ระบบ</button>
      <button type="button" class="btn secondary" id="si-g" style="width:100%;margin-top:8px">เข้าสู่ระบบด้วย Google</button>
      <p class="muted small" style="margin-top:12px">ยังไม่มีบัญชี / ลืมรหัสผ่าน: ทำที่ <a href="../Student-Affairs---Thk/">Student Life</a> แล้วกลับมาที่หน้านี้</p></form>`;
    $('#si').addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.target, b = f.querySelector('button'); b.disabled = true;
      const { error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
      b.disabled = false;
      if (error) return UI.toast('อีเมลหรือรหัสผ่านไม่ถูกต้อง', 'error');
      ls.set('sa-login-at', String(Date.now())); boot();
    });
    $('#si-g').addEventListener('click', () => sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } }));
  }
  async function boot() {
    try {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) return signInScreen();
      const [{ data: p, error }, { data: rr }] = await Promise.all([
        sb.from('profiles').select('id,name,email,role').eq('id', session.user.id).maybeSingle(),
        sb.from('repair_roles').select('role').eq('user_id', session.user.id)]);
      if (error) throw error;
      if (!p || ['pending', 'parent', 'security', 'none'].includes(p.role)) return signInScreen(p && p.role === 'pending' ? 'บัญชีนี้รอผู้ดูแลอนุมัติใน Student Life' : 'บัญชีนี้ใช้ระบบแจ้งซ่อมไม่ได้ (เฉพาะครู / บุคลากร)');
      Store.profile = { ...p, name: p.name || p.email };
      Store.roles = new Set((rr || []).map((r) => r.role));
      await Store.load();
      $('#gate').hidden = true; document.querySelector('.shell').hidden = false;
      $('#user-name').textContent = Store.profile.name;
      render();
    } catch (e) { signInScreen('เชื่อมต่อฐานข้อมูลไม่ได้: ' + (e.message || e)); }
  }
  window.addEventListener('hashchange', render);
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-action]');
    if (t && t.dataset.action === 'toggle-nav') document.querySelector('.shell').classList.toggle('nav-open');
    if (t && t.dataset.action === 'bell') { e.stopPropagation(); $('#bell-box').hidden = !$('#bell-box').hidden; return; }
    if (t && t.dataset.action === 'logout') { sb.auth.signOut().then(() => location.reload()); return; }
    if (!e.target.closest('.bell-wrap')) $('#bell-box').hidden = true;
  });
  // new work from other people: reload the list every 60 s while the tab is shown, redraw when nothing is being typed
  setInterval(async () => {
    if (document.hidden || !Store.profile || $('#dialog-root').innerHTML || location.hash.match(/^#\/(new|edit)/)) return;
    const before = JSON.stringify(Store.list.map((x) => [x.id, x.status, x.updated_at]));
    try { await Store.load(); } catch (e) { return; }
    if (JSON.stringify(Store.list.map((x) => [x.id, x.status, x.updated_at])) !== before) render();
  }, 60000);
  sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') location.reload(); });
  window.Repair = { _test: { waitsOnMe, CAT, ST } };
  boot();
})();
