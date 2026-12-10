/* ขอใช้รถโรงเรียนไปราชการ (owner approved by answering the design questions, 10 Dec 2026). Design: docs/specs/2026-12-10-vehicle-booking-design.md.
   The page only reads (RLS) and calls veh_* functions; every rule (who signs, no double booking, seats, dates) is checked in the database.
   Flow: requester (memo + signature) → head → งานยานพาหนะ (vehicle + driver, shared trip, or จัดซื้อ-จ้าง) → deputy → director on paper (recorded by the officer)
   → trip → hand the vehicle back (mileage, fuel, key) → officer checks it in. */
(function () {
  const T = () => window.TK;
  const esc = (s) => UI.esc(s), icon = (n, c) => UI.icon(n, c);
  const BUCKET = 'veh-files';
  const V = window.Veh = { vehicles: [], rules: {}, names: {}, myRoles: [], allRoles: [], list: [], heads: null, staff: null, loaded: false };
  const ST = {
    draft: ['ร่าง', 'b-neutral'], pending_head: ['รอหัวหน้ากลุ่มฯ/งาน', 'b-warning'], pending_officer: ['รองานยานพาหนะจัดรถ', 'b-warning'], pending_deputy: ['รอรองผู้อำนวยการ', 'b-warning'],
    pending_director: ['รอผู้อำนวยการ', 'b-info'], approved: ['อนุญาตแล้ว', 'b-success'], returned: ['คืนรถแล้ว · รอตรวจรับ', 'b-info'], done: ['เสร็จสิ้น', 'b-success'],
    needs_revision: ['ส่งกลับแก้ไข', 'b-danger'], rejected: ['ไม่อนุญาต', 'b-danger'], cancelled: ['ยกเลิก', 'b-neutral'],
  };
  const MODE = { school: 'ใช้รถโรงเรียน', shared: 'ไปกับรถเที่ยวอื่น (ทางผ่าน)', private: 'ใช้รถส่วนตัว เบิกตามระเบียบ', hire: 'จ้างเหมารถ (จัดซื้อ-จ้าง)', bus: 'รถประจำทาง', other: 'อื่น ๆ' };
  const TRIP = { send_wait: 'ไปส่งและรอรับกลับ', send_pick: 'ไปส่งและไปรับ', send_only: 'ไปส่งอย่างเดียว', pick_only: 'ไปรับอย่างเดียว' };
  const FUEL = { full: 'เต็มถัง', '3q': '3/4 ถัง', half: 'ครึ่งถัง', '1q': '1/4 ถัง', low: 'ใกล้หมด' };
  const WANT = ['ให้งานยานพาหนะเลือก', 'รถตู้โดยสาร', 'รถบรรทุก', 'รถกระบะ'];
  const POSITIONS = ['ครู', 'ครูผู้ช่วย', 'ผู้บริหาร', 'บุคลากร', 'พนักงานราชการ', 'ครูอัตราจ้าง'];
  const ACT = { submit: 'ยื่นคำขอ', edit: 'แก้ไข', edit_key: 'แก้ข้อมูลสำคัญ (ลงนามใหม่)', head_ok: 'หัวหน้ากลุ่มฯ/งาน เห็นชอบ', head_no: 'หัวหน้าส่งกลับแก้ไข',
    officer: 'งานยานพาหนะจัดรถ', deputy_ok: 'รองผู้อำนวยการเห็นควรอนุญาต', deputy_no: 'รองผู้อำนวยการไม่อนุญาต', director_ok: 'ผู้อำนวยการอนุญาต (บันทึกจากเอกสาร)',
    director_no: 'ผู้อำนวยการไม่อนุญาต (บันทึกจากเอกสาร)', revise: 'ส่งกลับแก้ไข', cancel: 'ยกเลิก', return: 'คืนรถ', return_ok: 'ตรวจรับรถคืน · ปิดงาน' };
  const OPEN = ['pending_head', 'pending_officer', 'pending_deputy', 'pending_director', 'approved', 'returned'];
  const HOLD = ['pending_deputy', 'pending_director', 'approved', 'returned', 'done'];
  const badge = (k) => `<span class="badge ${(ST[k] || ['', 'b-neutral'])[1]}">${esc((ST[k] || [k])[0])}</span>`;
  const sb = () => T().Store.sb;
  const me = () => T().me();
  const has = (r) => V.myRoles.includes(r);
  const admin = () => T().Store.isAdmin() || has('admin');
  const officer = () => has('officer') || admin();
  const deputyOk = () => has('deputy') || (admin() && !V.allRoles.some((r) => r.role === 'deputy'));
  const rpc = async (fn, args) => { const { data, error } = await sb().rpc(fn, args); if (error) throw error; return data; };
  const bkkDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date(d));
  const bkkTime = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d));
  const thDate = (d, o) => new Date(d).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', ...(o || { day: 'numeric', month: 'short', year: '2-digit' }) });
  const fmt = (d) => UI.fmtDate(d, true);
  const today = () => bkkDate(new Date());
  const addDays = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const when = (x) => (x.starts_at ? (bkkDate(x.starts_at) === bkkDate(x.ends_at) ? `${thDate(x.starts_at)} · ${bkkTime(x.starts_at)}–${bkkTime(x.ends_at)} น.`
    : `${thDate(x.starts_at)} ${bkkTime(x.starts_at)} – ${thDate(x.ends_at)} ${bkkTime(x.ends_at)} น.`) : '-');
  const people = (x) => (Number(x.staff_n) || 0) + (Number(x.student_n) || 0);
  const veh = (id) => V.vehicles.find((v) => v.id === id);
  // owner, 10 Dec 2026: "คืนรถแล้ว" is shown only for the pickup (the requester hands it back); vans / truck: their driver returns them, so
  // the requester and other staff keep seeing "อนุญาตแล้ว" until the officer closes the job. Officers and the driver see the real step.
  const isPickup = (x) => { const c = veh(x.vehicle_id); return c ? /กระบะ/.test(c.kind || '') : x.want_kind === 'รถกระบะ'; };
  const stBadge = (x) => badge(x.status === 'returned' && !isPickup(x) && !officer() && x.driver_user !== me() ? 'approved' : x.status);
  const vehName = (v) => (v ? `${v.kind} ${v.plate}` : '');
  const pic = (p, attrs = 'alt=""') => UI.picImg(BUCKET, p, attrs);
  const upload = async (id, kind, blob, ext = 'jpg', type = 'image/jpeg') => {
    const path = `${id}/${kind}-${Date.now().toString(36)}.${ext}`;
    const { error } = await sb().storage.from(BUCKET).upload(path, blob, { contentType: type, upsert: false });
    if (error) throw new Error('อัปโหลดไฟล์ไม่สำเร็จ: ' + error.message);
    sb().functions.invoke('drive-sync', { body: { bucket: BUCKET, path } }).catch(() => { /* the 15-minute retry copies it */ });
    return path;
  };
  const started = (x) => x.starts_at && new Date(x.starts_at) <= new Date();
  // what waits on me (from the loaded list)
  const waitsOnMe = (x) => (x.status === 'pending_head' && x.head_id === me())
    || (officer() && ['pending_officer', 'pending_director', 'returned'].includes(x.status))
    || (deputyOk() && x.status === 'pending_deputy')
    || (x.status === 'needs_revision' && x.requester_id === me())
    || (x.status === 'approved' && ['school', 'shared'].includes(x.mode) && (x.requester_id === me() || x.driver_user === me()) && x.ends_at && new Date(x.ends_at) <= new Date());
  V.waiting = () => V.list.filter(waitsOnMe);
  const WAIT_TEXT = { pending_head: 'รอคุณลงนาม (หัวหน้า)', pending_officer: 'รอจัดรถ', pending_deputy: 'รอรองผู้อำนวยการ', pending_director: 'พิมพ์เสนอผู้อำนวยการ',
    returned: 'รอตรวจรับรถคืน', needs_revision: 'แก้ไขแล้วส่งใหม่', approved: 'บันทึกคืนรถ' };
  V.waitText = (x) => WAIT_TEXT[x.status] || (ST[x.status] || [''])[0];

  /* ---- data ---- */
  V.init = async () => {
    const [st, vv, rl] = await Promise.all([sb().from('veh_settings').select('key,value'), sb().from('veh_vehicles').select('*').order('sort'),
      sb().from('veh_roles').select('user_id,role,label')]);
    if (st.error) throw st.error;
    (st.data || []).forEach((r) => { V[r.key] = r.value; });
    V.vehicles = vv.data || [];
    V.allRoles = rl.data || [];
    V.myRoles = V.allRoles.filter((r) => r.user_id === me()).map((r) => r.role);
    V.loaded = true;
  };
  // only what matters now (owner, 10 Dec 2026: "โหลดเฉพาะ 60 วันล่าสุด"): trips from 60 days ago on, drafts (no date yet) and anything still open,
  // whatever its date; an older request is read on its own when its page is opened (V.one)
  const RECENT_DAYS = 60;
  V.loadList = async () => {
    const since = new Date(Date.now() - RECENT_DAYS * 864e5).toISOString();
    const { data, error } = await sb().from('veh_requests').select('*')
      .or(`starts_at.gte.${since},starts_at.is.null,status.in.(${OPEN.join(',')},needs_revision)`)
      .order('starts_at', { ascending: false, nullsFirst: true }).limit(300);
    if (error) throw error;
    V.list = data || []; V.at = V.full = Date.now();
  };
  // the 60 s refresh / after an action: only rows changed since the newest seen (tk_touch trigger), merged by id; full read every 10 minutes
  V.loadNew = async () => {
    const seen = V.list.reduce((m, x) => (x.updated_at && x.updated_at > m ? x.updated_at : m), '');
    if (!seen || !V.full || Date.now() - V.full > 600000) { await V.loadList(); V.full = Date.now(); return; }
    const since = new Date(new Date(seen).getTime() - 120000).toISOString();
    const { data, error } = await sb().from('veh_requests').select('*').gte('updated_at', since).limit(300);
    if (error) throw error;
    V.at = Date.now();
    if (!data || !data.length) return;
    const by = new Map(V.list.map((x) => [x.id, x]));
    data.forEach((x) => by.set(x.id, x));
    V.list = [...by.values()].sort((a, b) => (!a.starts_at ? -1 : !b.starts_at ? 1 : a.starts_at < b.starts_at ? 1 : a.starts_at > b.starts_at ? -1 : 0));
  };
  V.one = async (id) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const { data } = await sb().from('veh_requests').select('*').eq('id', id).maybeSingle();
    if (data && !V.list.some((r) => r.id === id)) V.list.push(data);
    return data || null;
  };
  // the 60 s refresh in repair.js already re-reads the list: a page drawn right after it does not read it again
  const ready = async () => { if (!V.loaded) await V.init(); if (!V.at || Date.now() - V.at > 5000) await V.loadList(); };

  /* ---- routes ---- */
  V.route = async (sub, q) => {
    if (!V.loaded) T().setPage('ขอใช้รถโรงเรียน', '<div class="card"><div class="card-body muted">กำลังโหลด…</div></div>');
    try { await ready(); } catch (e) { return T().setPage('ขอใช้รถโรงเรียน', `<div class="notice warn">${esc('โหลดข้อมูลไม่สำเร็จ: ' + (e.message || e))}</div>`); }
    if (sub === '') return dash(q);
    if (sub === 'new') return form(null, q);
    if (sub.startsWith('edit/')) { const x = V.list.find((r) => r.id === sub.slice(5) && r.requester_id === me()); return x ? form(x) : detail(sub.slice(5)); }
    if (sub.startsWith('r/')) return detail(sub.slice(2));
    if (sub === 'admin') return admin() ? adminPage(q) : listPage('mine');
    return listPage(sub);
  };

  const table = (list, empty) => (list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>เลขที่</th><th>ไปที่</th><th>วันเวลา</th><th>คน</th><th>รถ</th><th>สถานะ</th><th></th></tr></thead><tbody>
    ${list.map((x) => `<tr><td>${esc(x.doc_no || 'ร่าง')}</td><td>${esc(x.destination || '-')}<div class="muted small">${esc(x.requester_name || '')}</div></td><td>${esc(when(x))}</td><td>${esc(people(x) || '-')}</td>
      <td>${esc(x.mode ? (x.mode === 'school' || x.mode === 'shared' ? vehName(veh(x.vehicle_id)) : MODE[x.mode]) : '-')}</td><td>${stBadge(x)}</td>
      <td><a class="btn ${waitsOnMe(x) ? 'primary' : 'secondary'} sm" href="#/veh/r/${esc(x.id)}">${icon('arrow-right', 'i16')}เปิด</a></td></tr>`).join('')}
    </tbody></table></div>` : UI.empty(empty, 'car'));
  function listPage(sub) {
    const mine = V.list.filter((x) => x.requester_id === me());
    const wait = V.waiting();
    let title = 'คำขอของฉัน', list = mine;
    if (sub === 'inbox') { title = 'รอฉันดำเนินการ'; list = wait; }
    if (sub === 'all') { title = 'คำขอที่ฉันเห็นทั้งหมด'; list = V.list.filter((x) => x.status !== 'draft' || x.requester_id === me()); }
    T().setPage('ขอใช้รถโรงเรียน', `<div class="svc-dh"><div><h2>${esc(title)}</h2><p class="muted">เที่ยวรถ ${RECENT_DAYS} วันล่าสุด และคำขอที่ยังไม่ปิดงาน</p></div>
        <div class="actions"><a class="btn secondary" href="#/veh">${icon('layout-dashboard', 'i16')}คิวการใช้รถ</a><a class="btn primary" href="#/veh/new">${icon('plus')}ขอใช้รถ</a></div></div>
      <div class="tabs">${[['mine', 'คำขอของฉัน'], ['inbox', `รอฉันดำเนินการ${wait.length ? ` (${wait.length})` : ''}`], ['all', 'ทั้งหมดที่ฉันเห็น']].map(([k, l]) => `<button type="button" class="tab ${sub === k ? 'active' : ''}" data-href="#/veh/${k}">${esc(l)}</button>`).join('')}</div>
      <div class="card"><div class="card-body">${table(list, sub === 'inbox' ? 'ไม่มีงานที่รอคุณ' : 'ยังไม่มีคำขอ · กด "ขอใช้รถ" เพื่อเริ่ม')}</div></div>`);
  }

  /* ---- dashboard: คิวการใช้รถ, in the mood of ภาพรวมห้องประชุม ---- */
  async function dash(q) {
    const now = new Date(), td = today();
    const day = /^\d{4}-\d{2}-\d{2}$/.test(q.get('d') || '') ? q.get('d') : td;
    // รายวัน / รายเดือน + a donut of the month's vehicle use (owner, 10 Dec 2026)
    const isM = q.get('v') === 'm', month = /^\d{4}-(0[1-9]|1[0-2])$/.test(q.get('m') || '') ? q.get('m') : day.slice(0, 7);
    const [mf, mt] = T().monthRange(month);
    // next 30 days + the day shown + the month: one veh_calendar call when they fit 62 days (owner, 10 Dec 2026)
    const [a, bq, mq] = await T().calOnce('veh_calendar', [[td, addDays(td, 30)], day === td || isM ? null : [day, day], [mf, mt]], 'starts_at', 'ends_at');
    const err = (a.error || (bq && bq.error) || mq.error || {}).message;
    // trips of the month: one per request that is not riding along on another trip
    const monthEv = (mq.data || []).filter((e) => !e.share_of);
    const near = a.data || [];
    const d0 = new Date(day + 'T00:00:00+07:00'), d1 = new Date(d0.getTime() + 864e5);
    const on = (e, s, z) => new Date(e.starts_at) < z && new Date(e.ends_at) > s;
    const dayEv = (bq ? bq.data || [] : near).filter((e) => e.vehicle_id && on(e, d0, d1));
    const t0 = new Date(td + 'T00:00:00+07:00'), t1 = new Date(t0.getTime() + 864e5);
    const cars = V.vehicles.filter((v) => v.active);
    const busyNow = new Set(near.filter((e) => e.vehicle_id && HOLD.includes(e.status) && new Date(e.starts_at) <= now && new Date(e.ends_at) > now).map((e) => e.vehicle_id));
    const trips = near.filter((e) => !e.share_of && on(e, t0, t1)).length;
    const toArrange = near.filter((e) => ['pending_head', 'pending_officer'].includes(e.status)).length;
    const st = (cls, ic, label, n, sub, href) => `<a class="svc-st ${cls}" href="${href}"><span class="svc-st-ic">${icon(ic)}</span><span><b>${esc(label)}</b><strong>${n}</strong><small>${esc(sub)}</small></span></a>`;
    let h0 = 6, h1 = 19;
    dayEv.forEach((e) => { h0 = Math.max(0, Math.min(h0, Math.floor((Math.max(new Date(e.starts_at), d0) - d0) / 36e5))); h1 = Math.min(24, Math.max(h1, Math.ceil((Math.min(new Date(e.ends_at), d1) - d0) / 36e5))); });
    const pct = (dt) => Math.max(0, Math.min(100, (((dt - d0) / 36e5 - h0) / (h1 - h0)) * 100));
    const canOpen = (e) => e.mine || officer() || V.list.some((x) => x.id === e.id);
    const evHtml = (e) => {
      const ok = ['approved', 'returned', 'done'].includes(e.status), cls = `${ok ? 'ok' : 'wait'}${e.mine ? ' mine' : ''}`;
      const s = new Date(e.starts_at), z = new Date(e.ends_at), sh = dayEv.filter((o) => o.share_of === e.id).length;
      const lbl = `${bkkTime(e.starts_at)}–${bkkTime(e.ends_at)} ${e.destination || ''}${sh ? ` (+ทางผ่าน ${sh})` : ''}`;
      const style = `left:${pct(s)}%;width:${Math.max(1.5, pct(z) - pct(s))}%`;
      return canOpen(e) ? `<a class="svc-tl-ev ${cls}" style="${style}" href="#/veh/r/${esc(e.id)}" title="${esc(lbl)}">${esc(e.destination || '')}</a>` : `<span class="svc-tl-ev ${cls}" style="${style}" title="${esc(lbl)}">${esc(e.destination || '')}</span>`;
    };
    const hours = []; for (let h = h0; h <= h1; h += 2) hours.push(h);
    const nowLine = day === td && pct(now) > 0 && pct(now) < 100 ? `<i class="svc-tl-now" style="left:${pct(now)}%"></i>` : '';
    const thLong = (ymd) => new Date(ymd + 'T12:00:00+07:00').toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric' });
    const timeline = `<div class="svc-tl-wrap"><div class="svc-tl">
        <div class="svc-tl-row svc-tl-hd"><div class="svc-tl-room"></div><div class="svc-tl-track">${hours.map((h) => `<span style="left:${((h - h0) / (h1 - h0)) * 100}%">${String(h).padStart(2, '0')}:00</span>`).join('')}</div></div>
        ${cars.map((v) => `<div class="svc-tl-row"><div class="svc-tl-room"><b>${esc(v.plate)}</b><small>${esc(v.kind)} · ${esc(v.seats)} ที่</small></div>
          <div class="svc-tl-track">${dayEv.filter((e) => e.vehicle_id === v.id && !e.share_of && HOLD.includes(e.status)).map(evHtml).join('')}${nowLine}</div></div>`).join('') || '<p class="muted">ยังไม่มีรถในระบบ</p>'}
      </div></div>
      <div class="svc-legend"><span><i class="lg ok"></i>อนุญาตแล้ว</span><span><i class="lg wait"></i>รอลงนาม</span><span><i class="lg mine"></i>คำขอของฉัน</span>${day === td ? '<span><i class="lg now"></i>เวลาปัจจุบัน</span>' : ''}</div>`;
    // the vehicles: ready to use? (fuel / last hand-back — for the pickup that has no regular driver)
    const carCards = cars.map((v) => `<div class="veh-car${busyNow.has(v.id) ? ' busy' : ''}"><span class="veh-car-ic">${icon(/ตู้/.test(v.kind) ? 'bus' : 'truck')}</span>
        <div class="grow"><b>${esc(v.plate)}</b><small>${esc(v.kind)} · ${esc(v.seats)} ที่นั่ง · ${v.has_driver ? 'คนขับ ' + esc(v.driver_name || '-') : 'ไม่มีคนขับประจำ'}</small>
        ${v.fuel_level || v.odometer ? `<small>น้ำมัน ${esc(FUEL[v.fuel_level] || '-')}${v.odometer ? ` · ไมล์ ${esc(Number(v.odometer).toLocaleString('th-TH'))}` : ''}${v.last_return_at ? ` · คืนล่าสุด ${esc(thDate(v.last_return_at))}` : ''}</small>` : ''}
        ${['low', '1q'].includes(v.fuel_level) ? '<span class="badge b-danger">ควรเติมน้ำมัน</span>' : ''}</div>${busyNow.has(v.id) ? '<span class="badge b-warning">ใช้งานอยู่</span>' : '<span class="badge b-success">ว่าง</span>'}</div>`).join('');
    const m0 = new Date(mf + 'T00:00:00+07:00'), m1 = new Date(new Date(mt + 'T00:00:00+07:00').getTime() + 864e5);
    const hrs = (e) => Math.max(0, (Math.min(new Date(e.ends_at), m1) - Math.max(new Date(e.starts_at), m0)) / 36e5);
    const segOf = (l, label, col) => [label, l.length, col, `${Math.round(l.reduce((s, e) => s + hrs(e), 0) * 10) / 10} ชม.`];
    const usage = cars.map((v, k) => segOf(monthEv.filter((e) => e.vehicle_id === v.id), v.plate, T().PAL[k % T().PAL.length]));
    const noCar = monthEv.filter((e) => !e.vehicle_id || !cars.some((v) => v.id === e.vehicle_id));
    if (noCar.length) usage.push(segOf(noCar, 'ยังไม่จัดรถ / รถอื่น', '#b8c4cc'));
    const okN = monthEv.filter((e) => ['approved', 'returned', 'done'].includes(e.status)).length;
    const donutCard = `<div class="card"><div class="card-head"><h3>${icon('chart-pie')} ภาพรวมการใช้รถ</h3>${T().kpiHead('จำนวนเที่ยวรถ', monthEv.length, T().thMonth(month))}</div><div class="card-body">
        ${T().donut(usage, monthEv.length.toLocaleString('th-TH'), 'เที่ยวรถทั้งเดือน', `<div class="muted small" style="margin-top:6px">อนุญาตแล้ว ${okN} · รอลงนาม ${monthEv.length - okN}</div>`)}</div></div>`;
    const viewTabs = `<div class="tabs mv-tabs"><button type="button" class="tab ${isM ? '' : 'active'}" data-href="#/veh?d=${day}">${icon('calendar-days', 'i16')}รายวัน</button><button type="button" class="tab ${isM ? 'active' : ''}" data-href="#/veh?v=m&m=${month}">${icon('calendar-range', 'i16')}รายเดือน</button></div>`;
    const monthView = `<div class="svc-daynav"><a class="btn secondary sm" href="#/veh?v=m&m=${T().addMonth(month, -1)}" aria-label="เดือนก่อน">${icon('chevron-left', 'i16')}</a>
        <b class="svc-dayname">${esc(T().thMonth(month))}</b><a class="btn secondary sm" href="#/veh?v=m&m=${T().addMonth(month, 1)}" aria-label="เดือนถัดไป">${icon('chevron-right', 'i16')}</a>
        ${month !== td.slice(0, 7) ? '<a class="btn ghost sm" href="#/veh?v=m">เดือนนี้</a>' : ''}</div>
      ${T().monthGrid(month, monthEv, { link: (e) => (canOpen(e) ? `#/veh/r/${e.id}` : null), text: (e) => `${bkkTime(e.starts_at)} ${e.vehicle_id ? (veh(e.vehicle_id) || {}).plate || '' : ''} ${e.destination || ''}`.replace(/\s+/g, ' '),
        cls: (e) => `${['approved', 'returned', 'done'].includes(e.status) ? 'ok' : 'wait'}${e.mine ? ' mine' : ''}`, dayHref: (ymd) => `#/veh?d=${ymd}` })}
      <div class="svc-legend"><span><i class="lg ok"></i>อนุญาตแล้ว</span><span><i class="lg wait"></i>รอลงนาม</span><span><i class="lg mine"></i>คำขอของฉัน</span><span>กดวันที่เพื่อดูตารางรายวัน</span></div>`;
    const up = near.filter((e) => !e.share_of && new Date(e.ends_at) > now && e.status !== 'done').slice(0, 10);
    const upHtml = up.length ? up.map((e) => `<${canOpen(e) ? `a href="#/veh/r/${esc(e.id)}"` : 'div'} class="svc-up">
        <div class="svc-up-t"><b>${esc(bkkTime(e.starts_at))}</b><small>${esc(bkkTime(e.ends_at))}</small><small>${esc(thDate(e.starts_at))}</small></div>
        <div class="svc-up-x"><b>${esc(e.destination || '-')}</b><small>${esc(e.vehicle_id ? vehName(veh(e.vehicle_id)) : 'ยังไม่จัดรถ')} · ${esc(e.people)} คน</small></div>${stBadge(e)}</${canOpen(e) ? 'a' : 'div'}>`).join('')
      : UI.empty('ยังไม่มีการขอใช้รถใน 30 วันข้างหน้า', 'car');
    T().setPage('ขอใช้รถโรงเรียน', `<div class="svc-dh"><div><h2>คิวการใช้รถ</h2><p class="muted">รถโรงเรียนไปราชการ (${esc(thLong(td))})</p></div>
        <div class="actions"><a class="btn secondary" href="#/veh/mine">${icon('list-checks', 'i16')}คำขอของฉัน</a><a class="btn primary" href="#/veh/new">${icon('plus')}ขอใช้รถ</a></div></div>
      ${err ? `<div class="notice warn">${esc(err)}</div>` : ''}
      <div class="svc-sts">${st('blue', 'route', 'เที่ยวรถวันนี้', trips, 'ทุกคัน', '#/veh')}${st('green', 'car-front', 'รถว่างตอนนี้', cars.filter((v) => !busyNow.has(v.id)).length, `จากทั้งหมด ${cars.length} คัน`, '#/veh')}
        ${st('orange', 'inbox', 'รอฉันดำเนินการ', V.waiting().length, 'ลงนาม / จัดรถ / คืนรถ', '#/veh/inbox')}${st('purple', 'clipboard-list', 'รอจัดรถ', toArrange, 'ใน 30 วันข้างหน้า', officer() ? '#/veh/all' : '#/veh')}</div>
      <div class="notice info">${icon('info', 'i16')}<span>จองล่วงหน้า ${esc(V.rules.min_days_ahead ?? 3)}–${esc(V.rules.max_days_ahead ?? 30)} วันก่อนเดินทาง · รถคันเดียวกันซ้อนเวลาไม่ได้ ผู้ยื่นก่อนได้สิทธิ์ก่อน · รถไม่ว่างหรือต้องใช้รถใหญ่กว่า งานยานพาหนะจัดซื้อ-จ้างรถให้</span></div>
      <div class="svc-dgrid"><div class="card"><div class="card-head"><h3>ตารางการใช้รถ</h3></div><div class="card-body">
          ${viewTabs}${isM ? monthView : `<div class="svc-daynav"><a class="btn secondary sm" href="#/veh?d=${addDays(day, -1)}" aria-label="วันก่อน">${icon('chevron-left', 'i16')}</a>
            <input class="input" type="date" id="veh-day" value="${esc(day)}" aria-label="เลือกวันที่"><a class="btn secondary sm" href="#/veh?d=${addDays(day, 1)}" aria-label="วันถัดไป">${icon('chevron-right', 'i16')}</a>
            ${day !== td ? '<a class="btn ghost sm" href="#/veh">วันนี้</a>' : ''}<b class="svc-dayname">${esc(thLong(day))}${day === td ? ' (วันนี้)' : ''}</b></div>
          ${timeline}`}</div></div>
        <div class="dg-col">${donutCard}<div class="card"><div class="card-head"><h3>การใช้รถที่กำลังจะถึง</h3></div><div class="card-body svc-ups">${upHtml}</div></div></div></div>
      <div class="card"><div class="card-head"><h3>${icon('car')} รถของโรงเรียน</h3>${admin() ? `<a class="small" href="#/veh/admin">ตั้งค่ารถ →</a>` : ''}</div><div class="card-body"><div class="veh-cars">${carCards || UI.empty('ยังไม่มีรถ', 'car')}</div></div></div>`);
    const di = document.querySelector('#veh-day'); if (di) di.addEventListener('change', () => { if (di.value) location.hash = '#/veh?d=' + di.value; });
  }

  /* ---- request form ---- */
  const SLOTS = []; for (let h = 5; h <= 22; h++) for (const m of [0, 30]) SLOTS.push(`${String(h).padStart(2, '0')}:${m ? '30' : '00'}`);
  const half = (t) => (/^\d{2}:\d{2}$/.test(t || '') ? `${t.slice(0, 2)}:${Number(t.slice(3)) >= 30 ? '30' : '00'}` : '');
  const MEMO_MAX = 10 * 1024 * 1024;
  const meKey = 'veh-me';
  async function form(x, q) {
    q = q || new URLSearchParams();
    if (!V.heads) { try { V.heads = await rpc('veh_heads', {}); } catch (e) { V.heads = []; } }
    const id = x ? x.id : crypto.randomUUID();
    const remembered = (() => { try { return JSON.parse(localStorage.getItem(meKey) || '{}'); } catch (e) { return {}; } })();
    const v = (k) => esc(x ? x[k] ?? '' : remembered[k] ?? '');
    const minD = addDays(today(), Number(V.rules.min_days_ahead ?? 3)), maxD = addDays(today(), Number(V.rules.max_days_ahead ?? 30));
    const d0 = x && x.starts_at ? bkkDate(x.starts_at) : '', d1 = x && x.ends_at ? bkkDate(x.ends_at) : '';
    const t0 = x && x.starts_at ? half(bkkTime(x.starts_at)) : '08:00', t1 = x && x.ends_at ? half(bkkTime(x.ends_at)) : '16:30';
    const sel = (name, cur, label) => `<select class="select" name="${name}" aria-label="${label}">${SLOTS.map((s) => `<option ${s === cur ? 'selected' : ''}>${s}</option>`).join('')}</select>`;
    const R = '<span class="req">*</span>';
    const editable = !x || ['draft', 'needs_revision'].includes(x.status);
    const opt = (list, cur) => [...list, ...(cur && !list.includes(cur) ? [cur] : [])].map((o) => `<option ${o === cur ? 'selected' : ''}>${esc(o)}</option>`).join('');
    const depts = T().DEPTS;
    T().setPage(x ? 'แก้ไขคำขอใช้รถ ' + (x.doc_no || '') : 'ขอใช้รถโรงเรียน', `<form class="card" id="vf"><div class="card-body form-grid">
      ${x && x.message ? `<div class="field full"><div class="notice warn">${icon('message-square', 'i16')}<span><b>สิ่งที่ต้องแก้:</b> ${esc(x.message)}</span></div></div>` : ''}
      ${x && ['pending_head', 'pending_officer', 'pending_deputy'].includes(x.status) ? `<div class="field full"><div class="notice warn">${icon('triangle-alert', 'i16')}<span>คำขอนี้ส่งแล้ว ถ้าแก้วันเวลา สถานที่ จำนวนผู้เดินทาง หรือหัวหน้า ลายมือชื่อหัวหน้าและการจัดรถเดิมจะถูกล้าง ต้องลงนามใหม่</span></div></div>` : ''}
      <div class="field full"><div class="notice info">${icon('info', 'i16')}<span>จองได้ล่วงหน้า ${esc(V.rules.min_days_ahead ?? 3)}–${esc(V.rules.max_days_ahead ?? 30)} วันก่อนเดินทาง (เผื่อเวลาจัดจ้างรถถ้ารถโรงเรียนไม่ว่าง) · แนบบันทึกข้อความที่ผู้อำนวยการอนุมัติแล้ว</span></div></div>
      <div class="field"><label>ผู้ขออนุญาต</label><input class="input" value="${esc(x ? x.requester_name : T().Store.profile.name)}" disabled></div>
      <div class="field"><label>ตำแหน่ง ${R}</label><select class="select" name="position"><option value="">— เลือก —</option>${opt(POSITIONS, x ? x.position : remembered.position)}</select></div>
      <div class="field"><label>ฝ่ายบริหาร / กลุ่มสาระฯ / งาน ${R}</label><select class="select" name="dept"><option value="">— เลือก —</option>${opt(depts, x ? x.dept : remembered.dept)}</select></div>
      <div class="field"><label>เบอร์โทรศัพท์ (มือถือ) ${R}</label><input class="input" name="phone" ${UI.numAttrs('phone')} value="${esc(UI.numValue('phone', x ? x.phone || '' : remembered.phone || ''))}"></div>
      <div class="field full"><label>ขออนุญาตใช้รถโรงเรียนไปที่ ${R}</label><input class="input" name="destination" maxlength="200" value="${v('destination')}" placeholder="เช่น สำนักงานเขตพื้นที่การศึกษามัธยมศึกษาปทุมธานี"></div>
      <div class="field"><label>ตามบันทึกข้อความ (ที่ / เรื่อง)</label><input class="input" name="memo_ref" maxlength="200" value="${x ? esc(x.memo_ref || '') : ''}"></div>
      <div class="field"><label>เขต / อำเภอ</label><input class="input" name="district" maxlength="100" value="${x ? esc(x.district || '') : ''}"></div>
      <div class="field"><label>จังหวัด</label><input class="input" name="province" maxlength="100" value="${x ? esc(x.province || '') : ''}"></div>
      <div class="field full"><label>เพื่อ (วัตถุประสงค์) ${R}</label><textarea class="input" name="purpose" rows="2" maxlength="1000">${x ? esc(x.purpose || '') : ''}</textarea></div>
      <div class="field full"><div class="notice">${icon('users', 'i16')}<span><b>กรอกจำนวนผู้เดินทางจริง</b> งานยานพาหนะใช้จำนวนนี้จัดที่นั่ง และรวมคันกับเที่ยวรถอื่น (ทางผ่าน)</span></div></div>
      <div class="field"><label>ครู / บุคลากร (คน) ${R}</label><input class="input" type="number" name="staff_n" min="0" max="500" value="${x ? esc(x.staff_n ?? '') : '1'}"></div>
      <div class="field"><label>นักเรียน (คน)</label><input class="input" type="number" name="student_n" min="0" max="500" value="${x ? esc(x.student_n ?? 0) : '0'}"></div>
      <div class="field"><label>วันที่เดินทาง ${R}</label><input class="input" type="date" name="date" min="${esc(minD)}" max="${esc(maxD)}" value="${esc(d0)}"></div>
      <div class="field"><label>วันที่กลับ <span class="muted small">(ถ้าไม่ใช่วันเดียวกัน)</span></label><input class="input" type="date" name="date2" min="${esc(minD)}" value="${esc(d1 && d1 !== d0 ? d1 : '')}"></div>
      <div class="field"><label>เวลาออก – เวลากลับ ${R}</label><div class="svc-times">${sel('t0', t0, 'เวลาออก')}<span>ถึง</span>${sel('t1', t1, 'เวลากลับ')}</div></div>
      <div class="field"><label>รถที่ต้องการ</label><select class="select" name="want_kind">${opt(WANT, x ? x.want_kind || WANT[0] : WANT[0])}</select></div>
      <div class="field full"><label>หัวหน้ากลุ่มฯ / งาน (ผู้ลงนามถัดไป) ${R}</label><select class="select" name="head_id"><option value="">— เลือก —</option>
        ${(V.heads || []).filter((h) => h.id !== me()).map((h) => `<option value="${esc(h.id)}" ${(x ? x.head_id : remembered.head_id) === h.id ? 'selected' : ''}>${esc(h.name)}${h.label ? ' · ' + esc(h.label) : ''}</option>`).join('')}</select>
        ${(V.heads || []).length ? '' : '<div class="help">ยังไม่มีรายชื่อหัวหน้า (ผู้ดูแลตั้งได้ที่ ตั้งค่ารถ → ผู้มีสิทธิ์)</div>'}</div>
      <div class="field full"><label>บันทึกข้อความที่ผู้อำนวยการอนุมัติแล้ว ${R}</label><div class="svc-file" style="display:flex"><label class="btn secondary sm" style="cursor:pointer">${icon('paperclip', 'i16')}แนบไฟล์<input type="file" id="vf-memo" accept="application/pdf,image/jpeg,image/png" hidden></label>
        <span class="muted" id="vf-memo-n">${x && x.memo_file ? 'ไฟล์เดิม: ' + esc(x.memo_name || 'บันทึกข้อความ') : 'PDF หรือรูปภาพ ไม่เกิน 10 MB'}</span></div></div>
      <div class="field full"><label>หมายเหตุ</label><textarea class="input" name="note" rows="2" maxlength="1000">${x ? esc(x.note || '') : ''}</textarea></div>
      ${editable ? T().signField('ผู้ขออนุญาต') : ''}
      <div class="field full"><div class="notice" id="vf-hint" aria-live="polite"></div></div>
      <div class="actions full" style="justify-content:flex-end;flex-wrap:wrap"><a class="btn ghost" href="#/veh">ยกเลิก</a>
        ${editable ? `<button type="button" class="btn secondary" id="vf-draft">${icon('save', 'i16')}บันทึกร่าง</button><button type="submit" class="btn primary">${icon('send', 'i16')}ลงนามและยื่นคำขอ</button>`
          : `<button type="submit" class="btn primary">${icon('save', 'i16')}บันทึกการแก้ไข</button>`}</div>
    </div></form>`);
    const f = document.querySelector('#vf');
    const pad = editable ? T().signPad(f) : null;
    const memoIn = f.querySelector('#vf-memo');
    memoIn.addEventListener('change', () => { const m = memoIn.files[0]; f.querySelector('#vf-memo-n').textContent = m ? `${m.name} (${(m.size / 1048576).toFixed(1)} MB)${m.size > MEMO_MAX ? ' · ใหญ่เกิน 10 MB' : ''}` : ''; });
    const hint = () => {
      const msgs = [];
      if (f.date.value) {
        const days = Math.round((new Date(f.date.value + 'T00:00:00Z') - new Date(today() + 'T00:00:00Z')) / 864e5);
        const okd = f.date.value >= minD && f.date.value <= maxD;
        msgs.push(`<span class="badge ${okd ? 'b-success' : 'b-danger'}">${okd ? 'วันพร้อม' : 'วันไม่อยู่ในช่วงที่จองได้'}</span> เดินทางในอีก ${days} วัน`);
      }
      if (!f.date2.value && f.t1.value <= f.t0.value) msgs.push('<span class="badge b-danger">เวลาไม่ถูกต้อง</span> เวลากลับต้องหลังเวลาออก');
      const n = (Number(f.staff_n.value) || 0) + (Number(f.student_n.value) || 0);
      if (n) { const fit = V.vehicles.filter((c) => c.active && c.seats >= n); msgs.push(`<span class="badge ${fit.length ? 'b-success' : 'b-warning'}">${n} คน</span> ${fit.length ? `รถที่นั่งพอ: ${esc(fit.map((c) => c.kind + ' ' + c.plate).join(', '))}` : 'เกินที่นั่งรถโรงเรียน งานยานพาหนะจะจัดจ้างรถให้'}`); }
      f.querySelector('#vf-hint').innerHTML = msgs.length ? msgs.join('<br>') : 'เลือกวันที่และจำนวนผู้เดินทาง ระบบจะบอกความพร้อมเบื้องต้น';
    };
    f.addEventListener('input', hint); hint();
    const payload = () => {
      const d = Object.fromEntries(new FormData(f));
      const iso = (date, t) => (date && t ? `${date}T${t}:00+07:00` : '');
      return { id, position: d.position, dept: d.dept, phone: UI.numValue('phone', d.phone || ''), destination: d.destination, memo_ref: d.memo_ref, district: d.district, province: d.province,
        purpose: d.purpose, staff_n: d.staff_n || '0', student_n: d.student_n || '0', starts_at: iso(d.date, d.t0), ends_at: iso(d.date2 || d.date, d.t1),
        want_kind: d.want_kind === WANT[0] ? '' : d.want_kind, head_id: d.head_id, note: d.note };
    };
    const busy = (on) => f.querySelectorAll('button').forEach((b) => { b.disabled = on; });
    const save = async (submit) => {
      const p = payload(), memo = memoIn.files[0];
      if (!p.destination.trim()) return UI.toast('กรอกสถานที่ที่จะไป', 'error');
      if (p.starts_at && p.ends_at && p.ends_at <= p.starts_at) return UI.toast('เวลากลับต้องหลังเวลาออก', 'error');
      if (memo && (memo.size > MEMO_MAX || !['application/pdf', 'image/jpeg', 'image/png'].includes(memo.type))) return UI.toast('บันทึกข้อความต้องเป็น PDF / JPG / PNG ไม่เกิน 10 MB', 'error');
      if (submit && editable) {
        if (!p.position || !p.dept || !p.phone || !p.purpose.trim() || !f.date.value || !p.head_id || (Number(p.staff_n) + Number(p.student_n)) < 1) return UI.toast('กรอกข้อมูลที่มี * ให้ครบก่อนยื่น', 'error');
        if (f.date.value < minD || f.date.value > maxD) return UI.toast(`วันเดินทางต้องอยู่ระหว่าง ${thDate(minD)} – ${thDate(maxD)}`, 'error');
        if (!memo && !(x && x.memo_file)) return UI.toast('แนบบันทึกข้อความที่ผู้อำนวยการอนุมัติแล้ว', 'error');
        if (pad.empty()) return UI.toast('ลงลายมือชื่อผู้ขออนุญาตก่อนยื่น', 'error');
      }
      busy(true);
      try {
        await rpc('veh_save', { p });
        try { localStorage.setItem(meKey, JSON.stringify({ position: p.position, dept: p.dept, phone: p.phone, head_id: p.head_id })); } catch (e) { /* private mode */ }
        if (submit && editable) {
          let memoPath = x && x.memo_file, memoName = x && x.memo_name;
          if (memo) {
            let blob = memo, ext = memo.type === 'application/pdf' ? 'pdf' : memo.type === 'image/png' ? 'png' : 'jpg', type = memo.type;
            if (ext !== 'pdf') { blob = await UI.shrinkImage(memo, 2400, 0.88); ext = 'jpg'; type = 'image/jpeg'; }
            memoPath = await upload(id, 'memo', blob, ext, type); memoName = memo.name.slice(0, 200);
          }
          const sign = await upload(id, 'sign-req', await pad.blob());
          const r = await rpc('veh_action', { p_id: id, p_action: 'submit', p: { memo: memoPath, memo_name: memoName, sign } });
          UI.toast('ยื่นคำขอแล้ว ส่งให้หัวหน้าลงนาม', 'success'); void r;
        } else UI.toast('บันทึกแล้ว', 'success');
        await V.loadList(); location.hash = '#/veh/r/' + id;
      } catch (e) { UI.toast(e.message, 'error'); } finally { busy(false); }
    };
    const dr = document.querySelector('#vf-draft'); if (dr) dr.addEventListener('click', () => save(false));
    f.addEventListener('submit', (e) => { e.preventDefault(); save(true); });
  }

  /* ---- request page ---- */
  async function openFile(path) {
    const w = window.open('', '_blank');
    const { data, error } = await sb().storage.from(BUCKET).createSignedUrl(path, 600);
    if (error || !data) { if (w) w.close(); return UI.toast('เปิดไฟล์ไม่ได้: ' + (error ? error.message : ''), 'error'); }
    if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
  }
  async function detail(id) {
    const x = V.list.find((r) => r.id === id) || await V.one(id);
    if (!x) return T().setPage('ไม่พบรายการ', `<div class="card"><div class="card-body">${UI.empty('ไม่พบคำขอนี้ หรือคุณไม่มีสิทธิ์ดู', 'search-x')}</div></div>`);
    const mine = x.requester_id === me(), car = veh(x.vehicle_id), host = x.share_of ? V.list.find((r) => r.id === x.share_of) : null;
    const pickup = car ? /กระบะ/.test(car.kind || '') : x.want_kind === 'รถกระบะ';
    const b = (a, label, cls = 'secondary', ic = 'check') => `<button class="btn ${cls}" data-a="${a}">${icon(ic, 'i16')}${label}</button>`;
    const btns = [];
    if (mine && ['draft', 'needs_revision', 'pending_head', 'pending_officer', 'pending_deputy'].includes(x.status)) btns.push(`<a class="btn blue" href="#/veh/edit/${esc(x.id)}">${icon('pencil', 'i16')}แก้ไข${['draft', 'needs_revision'].includes(x.status) ? ' / ยื่น' : ''}</a>`);
    if (x.status === 'pending_head' && x.head_id === me()) btns.push(b('head_ok', 'ลงนามเห็นชอบ', 'primary', 'pen-line'), b('head_no', 'ส่งกลับแก้ไข', 'amber', 'undo-2'));
    if (officer() && ['pending_officer', 'pending_deputy'].includes(x.status)) btns.push(b('officer', x.status === 'pending_officer' ? 'จัดรถ / ลงนาม' : 'เปลี่ยนการจัดรถ', x.status === 'pending_officer' ? 'primary' : 'secondary', 'car-front'));
    if (officer() && x.status === 'pending_officer') btns.push(b('revise', 'ส่งกลับแก้ไข', 'amber', 'undo-2'));
    if (deputyOk() && x.status === 'pending_deputy') btns.push(b('deputy_ok', 'เห็นควรอนุญาต', 'green', 'stamp'), b('deputy_no', 'ไม่อนุญาต', 'accent', 'x'), b('revise', 'ส่งกลับแก้ไข', 'amber', 'undo-2'));
    if (officer() && x.status === 'pending_director') btns.push(b('director', 'บันทึกผลผู้อำนวยการ', 'primary', 'file-signature'));
    if (x.status === 'approved' && ['school', 'shared'].includes(x.mode) && started(x) && ((mine && pickup) || x.driver_user === me() || officer())) btns.push(b('return', 'บันทึกคืนรถ', 'green', 'key-round'));
    if (officer() && (x.status === 'returned' || (x.status === 'approved' && !['school', 'shared'].includes(x.mode)))) btns.push(b('return_ok', x.status === 'returned' ? 'ตรวจรับรถคืน · ปิดงาน' : 'ปิดงาน', 'primary', 'circle-check'));
    if (x.status !== 'draft') btns.push(b('print', x.status === 'pending_director' ? 'พิมพ์เสนอผู้อำนวยการ / PDF' : 'พิมพ์ / PDF', 'secondary', 'printer'));
    if ((mine && !['done', 'rejected', 'cancelled', 'returned'].includes(x.status)) || (officer() && OPEN.includes(x.status) && x.status !== 'returned')) btns.push(b('cancel', 'ยกเลิกคำขอ', 'ghost', 'ban'));
    const kv = (k, val) => (val ? `<div>${esc(k)}</div><div>${val}</div>` : '');
    const sign = (p, who, name, at) => (p ? `<div class="veh-sg"><div class="muted small">${esc(who)}</div>${pic(p, `class="rp-sign-img" alt="ลายมือชื่อ${esc(who)}"`)}<div class="small">${esc(name || '')}${at ? ' · ' + esc(fmt(at)) : ''}</div></div>` : '');
    // owner, 10 Dec 2026: the hand-back step shows only for the pickup (the requester drives it; vans / truck have their own driver)
    const steps = [['ผู้ขอ', x.submitted_at], ['หัวหน้า', x.head_at], ['งานยานพาหนะ', x.officer_at], ['รองผู้อำนวยการ', x.deputy_at], ['ผู้อำนวยการ', x.director_at],
      ...(pickup ? [['คืนรถ', x.returned_at || x.return_ok_at]] : [])];
    const stepHtml = `<div class="veh-flow">${steps.map(([l, at], i) => `<div class="veh-fs${at ? ' on' : ''}"><span>${at ? icon('check', 'i16') : i + 1}</span><small>${esc(l)}</small></div>`).join('')}</div>`;
    const modeText = x.mode ? (x.mode === 'school' ? `${esc(vehName(car))} · ${esc(TRIP[x.trip_mode] || '')}<br>พนักงานขับรถ ${esc(x.driver_name || '-')}${x.driver_phone ? ` · <a href="tel:${esc(x.driver_phone)}">${esc(x.driver_phone)}</a>` : ''}`
      : x.mode === 'shared' ? `ทางผ่าน ร่วมกับ ${esc(host ? host.doc_no : 'เที่ยวรถอื่น')} · ${esc(vehName(car))}<br>พนักงานขับรถ ${esc(x.driver_name || '-')}`
      : esc(MODE[x.mode] + (x.mode_detail ? ' · ' + x.mode_detail : ''))) : '';
    T().setPage(x.doc_no || 'ร่างคำขอใช้รถ', `<div class="page-head acts-only"><div class="actions" style="flex-wrap:wrap">${btns.join('')}</div></div>
      ${x.message && ['needs_revision'].includes(x.status) ? `<div class="notice warn">${icon('message-square', 'i16')}<span><b>สิ่งที่ต้องแก้:</b> ${esc(x.message)}</span></div>` : ''}
      ${x.status === 'pending_director' && officer() ? `<div class="notice info">${icon('printer', 'i16')}<span>พิมพ์ใบขออนุญาตเสนอผู้อำนวยการลงนามบนเอกสาร แล้วกด "บันทึกผลผู้อำนวยการ" ระบบแจ้งผู้ขอและผู้เกี่ยวข้องทันที</span></div>` : ''}
      <div class="card"><div class="card-head"><h3>${icon('car-front')} ${esc(x.destination || 'คำขอใช้รถ')}</h3>${stBadge(x)}</div><div class="card-body">${stepHtml}<div class="rp-kv">
        ${kv('เลขที่', esc(x.doc_no || 'ร่าง (ยังไม่ยื่น)'))}${kv('วันเวลา', esc(when(x)))}
        ${kv('ไปที่', esc([x.destination, x.district && 'เขต/อำเภอ ' + x.district, x.province && 'จังหวัด ' + x.province].filter(Boolean).join(' · ')))}
        ${kv('เพื่อ', esc(x.purpose || ''))}${kv('ตามบันทึกข้อความ', esc(x.memo_ref || ''))}
        ${kv('ผู้เดินทาง', esc(`ครู/บุคลากร ${x.staff_n || 0} คน · นักเรียน ${x.student_n || 0} คน · รวม ${people(x)} คน`))}
        ${kv('ผู้ขออนุญาต', esc([x.requester_name, x.position, x.dept].filter(Boolean).join(' · ')))}${kv('โทร', x.phone ? `<a href="tel:${esc(x.phone)}">${esc(x.phone)}</a>` : '')}
        ${kv('รถที่ต้องการ', esc(x.want_kind || ''))}${kv('หัวหน้ากลุ่มฯ / งาน', esc([x.head_name, x.head_label].filter(Boolean).join(' · ')))}
        ${kv('บันทึกข้อความ', x.memo_file ? `<button type="button" class="btn secondary sm" data-file="${esc(x.memo_file)}">${icon('file-text', 'i16')}${esc(x.memo_name || 'เปิดไฟล์')}</button>` : '')}
        ${kv('การจัดรถ', modeText)}${kv('หมายเหตุ', esc(x.note || ''))}
        ${kv('รองผู้อำนวยการ', x.deputy_at ? esc(`${x.deputy_ok ? 'เห็นควรอนุญาต' : 'ไม่อนุญาต'} · ${x.deputy_name || ''}${x.deputy_note ? ' · ' + x.deputy_note : ''}`) : '')}
        ${kv('ผู้อำนวยการ', x.director_at ? esc(`${x.director_ok ? 'อนุญาต' : 'ไม่อนุญาต'} (ลงนามบนเอกสาร · บันทึกโดย ${x.director_by || ''})${x.director_note ? ' · ' + x.director_note : ''}`) : '')}
        ${kv('คืนรถ', x.returned_at ? esc(`${fmt(x.returned_at)} · ${x.return_by || ''} · ไมล์ ${x.odometer_in ?? '-'} · น้ำมัน ${FUEL[x.fuel_level] || '-'}${x.fuel_liters ? ` · เติม ${x.fuel_liters} ลิตร` : ''}${x.fuel_baht ? ` ${Number(x.fuel_baht).toLocaleString('th-TH')} บาท` : ''} · ${x.key_returned ? 'คืนกุญแจแล้ว' : ''}${x.clean_ok ? ' · ทำความสะอาดแล้ว' : ''}${x.return_note ? ' · ' + x.return_note : ''}`)
          + (x.fuel_receipt ? ` <button type="button" class="btn ghost sm" data-file="${esc(x.fuel_receipt)}">${icon('receipt', 'i16')}ใบเสร็จ</button>` : '') : '')}
        ${kv('ตรวจรับ', x.return_ok_at ? esc(`${fmt(x.return_ok_at)} · ${x.return_ok_name || ''}`) : '')}${kv('ยกเลิก', x.status === 'cancelled' ? esc(x.cancel_note || 'ผู้ขอยกเลิก') : '')}
      </div><div class="veh-sgs">${sign(x.req_sign, 'ผู้ขออนุญาต', x.requester_name, x.submitted_at)}${sign(x.head_sign, 'หัวหน้ากลุ่มฯ/งาน', x.head_name, x.head_at)}
        ${sign(x.officer_sign, 'งานยานพาหนะ', x.officer_name, x.officer_at)}${sign(x.deputy_sign, 'รองผู้อำนวยการ', x.deputy_name, x.deputy_at)}</div></div></div>
      <div class="card"><div class="card-head"><h3>${icon('history')} ประวัติ</h3></div><div class="card-body"><ul class="rp-log">
        ${(x.log || []).slice().reverse().map((l) => `<li><b>${esc(ACT[l.action] || l.action)}</b> · ${esc(l.by || '')} · <span class="muted small">${esc(fmt(l.at))}</span>${l.note && l.action !== 'officer' ? `<div class="muted">${esc(l.note)}</div>` : l.action === 'officer' && l.note ? `<div class="muted">${esc(MODE[l.note] || l.note)}</div>` : ''}</li>`).join('')}</ul></div></div>`);
    UI.hydratePhotos(document.querySelector('#content') || document.body);
    document.querySelectorAll('[data-file]').forEach((el) => el.addEventListener('click', () => openFile(el.dataset.file)));
    document.querySelectorAll('[data-a]').forEach((el) => el.addEventListener('click', () => act(x, el.dataset.a)));
  }

  /* ---- step dialogs ---- */
  const after = async (x, msg) => { UI.toast(msg, 'success'); await V.loadNew(); if (location.hash === '#/veh/r/' + x.id) detail(x.id); else location.hash = '#/veh/r/' + x.id; };
  async function act(x, a) {
    const go = async (action, p, msg) => { await rpc('veh_action', { p_id: x.id, p_action: action, p }); await after(x, msg); };
    if (a === 'print') return printForm(x);
    if (a === 'head_ok' || a === 'deputy_ok' || a === 'deputy_no') {
      const kind = a === 'head_ok' ? 'sign-head' : 'sign-dep', who = a === 'head_ok' ? 'หัวหน้ากลุ่มฯ/งาน' : 'รองผู้อำนวยการ';
      const title = { head_ok: 'เห็นชอบคำขอใช้รถ', deputy_ok: 'เห็นควรอนุญาต', deputy_no: 'ไม่อนุญาต' }[a];
      const d = UI.dialog({ title: `${title} ${x.doc_no}`, submitLabel: title, submitClass: a === 'deputy_no' ? 'accent' : 'primary',
        body: `<div class="form-grid"><div class="field full"><p class="muted">${esc(x.destination)} · ${esc(when(x))} · ${esc(people(x))} คน${x.mode ? ' · ' + esc(MODE[x.mode]) : ''}</p></div>
          <div class="field full"><label>${a === 'deputy_no' ? 'เหตุผลที่ไม่อนุญาต <span class="req">*</span>' : 'ความเห็น (ไม่บังคับ)'}</label><textarea class="input" name="note" rows="2" maxlength="1000" ${a === 'deputy_no' ? 'required minlength="3"' : ''}></textarea></div>
          ${T().signField(who)}</div>`,
        onSubmit: async (v) => {
          if (pad.empty()) throw new Error('ลงลายมือชื่อก่อน');
          const s = await upload(x.id, kind, await pad.blob());
          await go(a, { sign: s, note: v.note }, a === 'head_ok' ? 'ลงนามแล้ว ส่งงานยานพาหนะจัดรถ' : a === 'deputy_ok' ? 'ลงนามแล้ว รอผู้อำนวยการ' : 'บันทึกไม่อนุญาตแล้ว');
        } });
      const pad = T().signPad(d.form);
      return;
    }
    if (a === 'officer') return officerDialog(x);
    if (a === 'director') {
      return UI.dialog({ title: 'ผลการลงนามของผู้อำนวยการ ' + x.doc_no, submitLabel: 'บันทึกผล',
        body: `<p class="muted">ผู้อำนวยการลงนามบนใบที่พิมพ์ บันทึกผลตามที่ลงนามไว้ ระบบแจ้งผู้ขอ คนขับ และผู้เกี่ยวข้องทันที</p>
          <div class="field full"><label>ผล <span class="req">*</span></label><div class="chips"><label class="chip"><input type="radio" name="ok" value="1" required checked> อนุญาต</label><label class="chip"><input type="radio" name="ok" value="0"> ไม่อนุญาต</label></div></div>
          <div class="field full"><label>หมายเหตุ / เหตุผล (บังคับถ้าไม่อนุญาต)</label><textarea class="input" name="note" rows="2" maxlength="1000"></textarea></div>`,
        onSubmit: async (v) => { if (v.ok === '0' && (v.note || '').trim().length < 3) throw new Error('ระบุเหตุผลที่ไม่อนุญาต'); await go('director', { ok: v.ok === '1', note: v.note }, 'บันทึกผลผู้อำนวยการแล้ว'); } });
    }
    if (a === 'return') return returnDialog(x);
    if (a === 'return_ok') return UI.confirm(`ตรวจรับรถคืน และปิดงาน ${x.doc_no}?`, { title: 'ตรวจรับรถคืน', ok: 'ปิดงาน', run: () => go('return_ok', {}, 'ปิดงานแล้ว') });
    const L = { head_no: ['ส่งกลับแก้ไข', 'สิ่งที่ต้องแก้', 'amber'], revise: ['ส่งกลับแก้ไข', 'สิ่งที่ต้องแก้', 'amber'], cancel: ['ยกเลิกคำขอ', x.requester_id === me() ? 'เหตุผล (ไม่บังคับ)' : 'เหตุผลที่ยกเลิก', 'accent'] }[a];
    if (!L) return;
    const need = a !== 'cancel' || x.requester_id !== me();
    UI.dialog({ title: `${L[0]} ${x.doc_no || ''}`, submitLabel: L[0], submitClass: L[2], cancelLabel: 'ปิด',
      body: `<div class="field full"><label>${esc(L[1])}${need ? ' <span class="req">*</span>' : ''}</label><textarea class="input" name="note" rows="3" maxlength="1000" ${need ? 'required minlength="3"' : ''}></textarea></div>`,
      onSubmit: (v) => go(a, { note: v.note }, 'บันทึกแล้ว') });
  }

  async function officerDialog(x) {
    // what is already booked in this time: vehicles taken, earlier requests still waiting (first come first served), trips that can take passengers on the way
    const from = bkkDate(x.starts_at), to = bkkDate(x.ends_at);
    let cal = [];
    try { cal = await rpc('veh_calendar', { p_from: from, p_to: to }); } catch (e) { UI.toast(e.message, 'error'); }
    if (!V.staff) { try { V.staff = await rpc('veh_staff', {}); } catch (e) { V.staff = []; } }
    const s = new Date(x.starts_at), z = new Date(x.ends_at);
    const over = cal.filter((e) => e.id !== x.id && new Date(e.starts_at) < z && new Date(e.ends_at) > s);
    const taken = (vid) => over.find((e) => e.vehicle_id === vid && !e.share_of && HOLD.includes(e.status) && e.mode === 'school');
    const earlier = over.filter((e) => ['pending_head', 'pending_officer'].includes(e.status) && e.submitted_at && x.submitted_at && e.submitted_at < x.submitted_at);
    const n = people(x);
    const hosts = over.filter((e) => e.mode === 'school' && !e.share_of && ['pending_deputy', 'pending_director', 'approved'].includes(e.status)).map((e) => {
      const c = veh(e.vehicle_id), used = e.people + over.filter((o) => o.share_of === e.id).reduce((t, o) => t + o.people, 0);
      return { e, c, left: c ? c.seats - used : 0 };
    });
    const cars = V.vehicles.filter((c) => c.active);
    const d = UI.dialog({ title: 'จัดรถ ' + x.doc_no, size: 'lg', submitLabel: 'ลงนามและส่งรองผู้อำนวยการ',
      body: `<div class="form-grid">
        <div class="field full"><p><b>${esc(x.destination)}</b> · ${esc(when(x))} · <b>${esc(n)} คน</b>${x.want_kind ? ' · ต้องการ ' + esc(x.want_kind) : ''}</p>
          ${earlier.length ? `<div class="notice warn">${icon('triangle-alert', 'i16')}<span>มีคำขอที่ยื่นก่อนในช่วงเวลานี้ ${earlier.length} รายการ ยังไม่ได้จัดรถ (ผู้ยื่นก่อนได้สิทธิ์ก่อน): ${earlier.map((e) => esc(e.destination || '')).join(', ')}</span></div>` : ''}</div>
        <div class="field full"><label>ความเห็นของเจ้าหน้าที่ยานพาหนะ <span class="req">*</span></label><div class="veh-modes">${Object.entries(MODE).map(([k, l]) => `<label class="chip"><input type="radio" name="mode" value="${k}" ${k === (x.mode || 'school') ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div></div>
        <div class="field full veh-m" data-m="school"><label>เลือกรถ</label><div class="veh-pick">${cars.map((c) => { const t = taken(c.id), fit = c.seats >= n;
          return `<label class="veh-opt${t ? ' off' : ''}"><input type="radio" name="vehicle_id" value="${esc(c.id)}" ${t ? 'disabled' : ''} ${x.vehicle_id === c.id && x.mode === 'school' ? 'checked' : ''}>
            <span><b>${esc(c.plate)}</b><small>${esc(c.kind)} · ${esc(c.seats)} ที่ · ${c.has_driver ? esc(c.driver_name || '') : 'เลือกผู้ขับ'}</small>
            ${t ? `<small class="bad">ไม่ว่าง: ${esc(t.destination || '')} ${esc(bkkTime(t.starts_at))}–${esc(bkkTime(t.ends_at))}</small>` : !fit ? '<small class="bad">ที่นั่งไม่พอ</small>' : '<small class="good">ว่าง</small>'}
            ${['low', '1q'].includes(c.fuel_level) ? '<small class="bad">น้ำมันเหลือน้อย</small>' : ''}</span></label>`; }).join('')}</div></div>
        <div class="field full veh-m" data-m="school" id="vo-driver" hidden><label>พนักงานขับรถ (รถไม่มีคนขับประจำ) <span class="req">*</span></label><select class="select" name="driver_user"><option value="">— เลือกบุคลากร —</option>
          ${(V.staff || []).map((p) => `<option value="${esc(p.id)}" ${x.driver_user === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
        <div class="field full veh-m" data-m="school"><label>ลักษณะการรับ-ส่ง</label><div class="chips">${Object.entries(TRIP).map(([k, l]) => `<label class="chip"><input type="radio" name="trip_mode" value="${k}" ${k === (x.trip_mode || 'send_wait') ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div></div>
        <div class="field full veh-m" data-m="shared"><label>รวมไปกับเที่ยวรถ (ทางผ่าน)</label>${hosts.length ? `<div class="veh-pick">${hosts.map((h) => `<label class="veh-opt${h.left < n ? ' off' : ''}"><input type="radio" name="share_of" value="${esc(h.e.id)}" ${h.left < n ? 'disabled' : ''}>
            <span><b>${esc(h.e.destination || '')}</b><small>${esc(vehName(h.c))} · ${esc(bkkTime(h.e.starts_at))}–${esc(bkkTime(h.e.ends_at))}</small><small class="${h.left < n ? 'bad' : 'good'}">ที่นั่งเหลือ ${esc(h.left)} (ต้องการ ${esc(n)})</small></span></label>`).join('')}</div>` : '<p class="muted">ไม่มีเที่ยวรถในช่วงเวลานี้ที่รวมได้</p>'}</div>
        <div class="field full veh-m" data-m="hire,other"><label>รายละเอียด (จ้างเหมารถ / อื่น ๆ) <span class="req">*</span></label><input class="input" name="detail" maxlength="500" value="${esc(x.mode_detail || '')}" placeholder="เช่น จ้างเหมารถตู้ 1 คัน หรือรถบัส 40 ที่นั่ง"></div>
        ${T().signField('งานยานพาหนะ')}</div>`,
      onSubmit: async (v) => {
        if (v.mode === 'school' && !v.vehicle_id) throw new Error('เลือกรถ');
        const c = veh(v.vehicle_id);
        if (v.mode === 'school' && c && !c.has_driver && !v.driver_user) throw new Error('เลือกพนักงานขับรถ');
        if (v.mode === 'shared' && !v.share_of) throw new Error('เลือกเที่ยวรถที่จะรวม');
        if (['hire', 'other'].includes(v.mode) && (v.detail || '').trim().length < 3) throw new Error('ระบุรายละเอียด');
        if (pad.empty()) throw new Error('ลงลายมือชื่อก่อน');
        const s2 = await upload(x.id, 'sign-off', await pad.blob());
        await rpc('veh_action', { p_id: x.id, p_action: 'officer', p: { sign: s2, mode: v.mode, vehicle_id: v.vehicle_id || '', driver_user: v.driver_user || '', trip_mode: v.trip_mode || '', share_of: v.share_of || '', detail: v.detail || '' } });
        await after(x, 'จัดรถแล้ว ส่งรองผู้อำนวยการ');
      } });
    const pad = T().signPad(d.form), f = d.form;
    const sync = () => {
      const m = (f.querySelector('[name=mode]:checked') || {}).value;
      f.querySelectorAll('.veh-m').forEach((el) => { el.hidden = !el.dataset.m.split(',').includes(m); });
      const c = veh((f.querySelector('[name=vehicle_id]:checked') || {}).value);
      f.querySelector('#vo-driver').hidden = !(m === 'school' && c && !c.has_driver);
    };
    f.addEventListener('change', sync); sync();
  }

  function returnDialog(x) {
    const c = veh(x.vehicle_id);
    let receipt = null;
    const d = UI.dialog({ title: 'บันทึกคืนรถ ' + x.doc_no, size: 'lg', submitLabel: 'บันทึกคืนรถ',
      body: `<div class="form-grid"><div class="field full"><p class="muted">${esc(vehName(c))}${c && c.odometer ? ` · ไมล์ครั้งก่อน ${esc(Number(c.odometer).toLocaleString('th-TH'))}` : ''} · เพื่อให้รถพร้อมใช้ครั้งต่อไป</p></div>
        <div class="field"><label>เลขไมล์ตอนคืนรถ <span class="req">*</span></label><input class="input" name="odometer" inputmode="numeric" pattern="[0-9]{1,7}" required value=""></div>
        <div class="field"><label>ระดับน้ำมันตอนคืน <span class="req">*</span></label><select class="select" name="fuel_level" required><option value="">— เลือก —</option>${Object.entries(FUEL).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></div>
        <div class="field"><label>เติมน้ำมัน (ลิตร)</label><input class="input" name="fuel_liters" inputmode="decimal" pattern="[0-9]{1,4}(\\.[0-9]{1,2})?"></div>
        <div class="field"><label>ค่าน้ำมัน (บาท)</label><input class="input" name="fuel_baht" inputmode="decimal" pattern="[0-9]{1,6}(\\.[0-9]{1,2})?"></div>
        <div class="field full"><label>รูปใบเสร็จน้ำมัน (ถ้ามี)</label><label class="btn secondary sm" style="width:max-content;cursor:pointer">${icon('camera', 'i16')}เลือกรูป<input type="file" id="vr-file" accept="image/*" hidden></label> <span class="muted small" id="vr-n"></span></div>
        <div class="field full"><label class="chip"><input type="checkbox" name="key_returned" required> คืนกุญแจที่ฝ่ายบริหารทั่วไปแล้ว <span class="req">*</span></label>
          <label class="chip"><input type="checkbox" name="clean_ok"> ทำความสะอาดรถก่อนนำเข้าโรงจอดแล้ว</label></div>
        <div class="field full"><label>หมายเหตุ (ความเสียหาย / สิ่งที่ต้องแจ้ง)</label><textarea class="input" name="note" rows="2" maxlength="500"></textarea></div></div>`,
      onSubmit: async (v) => {
        let path = '';
        if (receipt) path = await upload(x.id, 'fuel', await UI.shrinkImage(receipt, 1600, 0.85));
        await rpc('veh_action', { p_id: x.id, p_action: 'return', p: { odometer: v.odometer, fuel_level: v.fuel_level, fuel_liters: v.fuel_liters || '', fuel_baht: v.fuel_baht || '', receipt: path,
          key_returned: v.key_returned === 'on', clean_ok: v.clean_ok === 'on', note: v.note } });
        await V.init(); await after(x, 'บันทึกคืนรถแล้ว');
      } });
    const fi = d.form.querySelector('#vr-file');
    fi.addEventListener('change', () => { receipt = fi.files[0] || null; d.form.querySelector('#vr-n').textContent = receipt ? receipt.name : ''; });
  }

  /* ---- the school's form (แบบขออนุญาตใช้รถยนต์โรงเรียนไปราชการ): TH Sarabun New 16 pt, drawn from the data ---- */
  function pdfName(x) {
    const d = new Date(x.submitted_at || x.created_at || Date.now());
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(d).map((q) => [q.type, q.value]));
    return `${x.doc_no || 'ขอใช้รถ'} ${String(x.requester_name || '').replace(/[\\/:*?"<>|]+/g, ' ').trim()} ${p.day}_${p.month}_${p.year}`.replace(/\s+/g, ' ');
  }
  function formHtml(x) {
    const dot = (val, w = '', cls = '') => `<span class="dot${cls ? ' ' + cls : ''}"${w ? ` style="min-width:${w}"` : ''}>${val || val === 0 ? esc(val) : '&nbsp;'}</span>`;
    const th = (d, o) => (d ? new Date(d).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', ...o }) : '');
    const yr = (d) => th(d, { year: 'numeric' }).replace(/[^0-9]/g, '');
    const dmy = (d) => (d ? `${th(d, { day: 'numeric' })}/${th(d, { month: 'numeric' })}/${yr(d)}` : '………../…………../……………');
    const tm = (d) => (d ? bkkTime(d).replace(':', '.') : '');
    const o = (on) => `<span class="box rnd">${on ? '✓' : ''}</span>`;
    const sq = (on) => `<span class="box">${on ? '✓' : ''}</span>`;
    const sg = (p) => `<span class="sl">${p ? pic(p) : ''}</span>`;
    const car = veh(x.vehicle_id), host = x.share_of ? V.list.find((r) => r.id === x.share_of) : null;
    const school = ['school', 'shared'].includes(x.mode);
    const N = V.names || {};
    const multi = x.starts_at && x.ends_at && bkkDate(x.starts_at) !== bkkDate(x.ends_at);
    return `<div class="rq rq2 vq">
      <div class="fname">${esc(pdfName(x))}</div>

      <h2 class="vq-t">แบบขออนุญาตใช้รถยนต์โรงเรียนไปราชการ</h2>
      <p class="r">วันที่ ${dot(th(x.submitted_at, { day: 'numeric' }), '40px', 'c')} เดือน ${dot(th(x.submitted_at, { month: 'long' }), '110px', 'c')} พ.ศ. ${dot(yr(x.submitted_at), '55px', 'c')}</p>
      <p>เรียน ผู้อำนวยการโรงเรียนธรรมศาสตร์คลองหลวงวิทยาคม</p>
      <p class="ind">ข้าพเจ้า ${dot(x.requester_name, '170px')} ตำแหน่ง ${dot(x.position, '70px')} ฝ่ายบริหาร/กลุ่มสาระฯ/งาน ${dot(x.dept, '170px')}</p>
      <p>เบอร์โทรศัพท์ (มือถือ) ${dot(x.phone, '100px')} ขออนุญาตใช้รถโรงเรียนไปที่ ${dot(x.destination, '250px')}</p>
      <p>ตามบันทึกข้อความ ${dot(x.memo_ref, '220px')} เขต/อำเภอ ${dot(x.district, '110px')} จังหวัด ${dot(x.province, '100px')}</p>
      <p>เพื่อ ${dot(x.purpose, '90%')}</p>
      <p>มีผู้เดินทาง ครู/บุคลากร ${dot(x.staff_n ?? 0, '50px', 'c')} คน นักเรียน ${dot(x.student_n ?? 0, '50px', 'c')} คน รวม ${dot(people(x), '50px', 'c')} คน</p>
      <p>ในวันที่ ${dot(th(x.starts_at, { day: 'numeric' }), '40px', 'c')} เดือน ${dot(th(x.starts_at, { month: 'long' }), '100px', 'c')} พ.ศ. ${dot(yr(x.starts_at), '55px', 'c')}
        เวลาออก ${dot(tm(x.starts_at), '50px', 'c')} น. ถึง${multi ? ` วันที่ ${dot(th(x.ends_at, { day: 'numeric', month: 'short', year: 'numeric' }), '90px', 'c')}` : ''} เวลากลับ ${dot(tm(x.ends_at), '50px', 'c')} น.</p>
      <div class="two vq-sg2">
        <div class="sg">(ลงชื่อ)${sg(x.req_sign)}ผู้ขออนุญาต<div>(${dot(x.requester_name, '170px')})</div></div>
        <div class="sg">(ลงชื่อ)${sg(x.head_sign)}หัวหน้ากลุ่มฯ/งาน<div>(${dot(x.head_name, '170px')})</div></div></div>
      <p class="sec2">ความเห็นของเจ้าหน้าที่ยานพาหนะ</p>
      <p>${o(school)} เห็นควรอนุญาตให้ใช้รถ ${dot(school && car ? car.kind : '', '100px')} ทะเบียน ${dot(school && car ? car.plate : '', '110px')} โดยมี ${dot(school ? x.driver_name : '', '160px')} เป็นพนักงานขับรถยนต์
        ${x.mode === 'shared' ? `<span class="tiny">(ทางผ่าน ร่วมกับ ${esc(host ? host.doc_no : 'เที่ยวรถอื่น')})</span>` : ''}</p>
      <p class="vq-in">${Object.entries(TRIP).map(([k, l]) => `${o(school && x.trip_mode === k)} ${esc(l)}`).join('&nbsp;&nbsp; ')}</p>
      <p class="vq-in2">${o(x.mode === 'private')} ให้ใช้รถส่วนตัวไปราชการและเบิกจ่ายตามระเบียบราชการ</p>
      <p class="vq-in2">${o(x.mode === 'hire')} จ้างเหมารถ ${dot(x.mode === 'hire' ? x.mode_detail : '', '260px')} &nbsp; ${o(x.mode === 'bus')} รถประจำทาง</p>
      <p class="vq-in2">${o(x.mode === 'other')} อื่น ๆ ${dot(x.mode === 'other' ? x.mode_detail : '', '360px')}</p>
      <div class="two"><div></div><div class="sg">(ลงชื่อ)${sg(x.officer_sign)}งานยานพาหนะ<div>(${dot(x.officer_name || N.officer, '170px')})</div><div>${esc(dmy(x.officer_at))}</div></div></div>
      <div class="two vq-op">
        <div><p class="sec2">ความเห็นของรองผู้อำนวยการโรงเรียน</p><div>${sq(x.deputy_ok === true)} เห็นควรอนุญาต</div><div>${sq(x.deputy_ok === false)} ไม่อนุญาต ${dot(x.deputy_ok === false ? x.deputy_note : '', '150px')}</div></div>
        <div class="sg">(ลงชื่อ)${sg(x.deputy_sign)}<div>(${dot(N.deputy || x.deputy_name, '170px')})</div><div>รองผู้อำนวยการกลุ่มบริหารทั่วไป</div><div>${esc(dmy(x.deputy_at))}</div></div></div>
      <div class="two vq-op">
        <div><p class="sec2">ความเห็นของผู้อำนวยการโรงเรียน</p><div>${sq(x.director_ok === true)} อนุญาต</div><div>${sq(x.director_ok === false)} ไม่อนุญาต ${dot(x.director_ok === false ? x.director_note : '', '150px')}</div></div>
        <div class="sg">(ลงชื่อ)${sg(null)}<div>(${dot(N.director, '170px')})</div><div>ผู้อำนวยการโรงเรียนธรรมศาสตร์คลองหลวงวิทยาคม</div></div></div>
      <p class="foot"><b>หมายเหตุ :</b> 1. เมื่อใช้รถเสร็จเรียบร้อยแล้วโปรดดูแลความสะอาดของรถก่อนนำเข้าโรงจอดรถ<br>
        <span class="vq-n2">2. เมื่อนำรถจอดภายในโรงจอดรถแล้วกรุณานำกุญแจรถมาคืนที่ฝ่ายบริหารทั่วไป ห้ามนำกุญแจไปเก็บไว้ที่ตนเอง</span></p>
    </div>`;
  }
  async function printForm(x) {
    const sheet = document.querySelector('#print-sheet');
    sheet.innerHTML = formHtml(x);
    await UI.hydratePhotos(sheet);
    await Promise.all([...sheet.querySelectorAll('.sl img')].map(T().trimSignImg));
    await Promise.all([...sheet.querySelectorAll('img')].map((i) => (i.complete ? 0 : new Promise((ok) => { i.onload = i.onerror = ok; }))));
    try { await Promise.all([document.fonts.load('16pt "TH Sarabun New"'), document.fonts.load('bold 16pt "TH Sarabun New"')]); } catch (e) { /* print anyway */ }
    const title = document.title;
    document.title = pdfName(x);
    document.body.classList.add('printing-sheet');
    const done = () => { document.body.classList.remove('printing-sheet'); sheet.innerHTML = ''; document.title = title; window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  }

  /* ---- settings (TK-ONE admin): vehicles, people with a role, rules + names printed on the form ---- */
  const ROLE = { head: 'หัวหน้ากลุ่มฯ / งาน', officer: 'งานยานพาหนะ', deputy: 'รองผู้อำนวยการ', director: 'ผู้อำนวยการ (รับแจ้งเตือน)', admin: 'ผู้ดูแลระบบขอใช้รถ' };
  async function adminPage(q) {
    const tab = q.get('tab') || 'cars';
    if (tab === 'roles' && !V.staff) { try { V.staff = await rpc('veh_staff', {}); } catch (e) { V.staff = []; } }
    const tabs = `<div class="tabs">${[['cars', 'รถ'], ['roles', 'ผู้มีสิทธิ์'], ['rules', 'เงื่อนไข / ชื่อในแบบฟอร์ม']].map(([k, l]) => `<button type="button" class="tab ${tab === k ? 'active' : ''}" data-href="#/veh/admin?tab=${k}">${esc(l)}</button>`).join('')}</div>`;
    let body = '';
    if (tab === 'cars') {
      body = `<div class="card"><div class="card-head"><h3>รถของโรงเรียน</h3><button class="btn primary sm" data-car="">${icon('plus', 'i16')}เพิ่มรถ</button></div><div class="card-body"><div class="tbl-wrap"><table class="tbl" data-no-page>
        <thead><tr><th>ทะเบียน</th><th>ประเภท</th><th>ที่นั่ง</th><th>คนขับประจำ</th><th>น้ำมัน / ไมล์</th><th>สถานะ</th><th></th></tr></thead><tbody>
        ${V.vehicles.map((c) => `<tr><td>${esc(c.plate)}</td><td>${esc(c.kind)}</td><td>${esc(c.seats)}</td><td>${c.has_driver ? esc([c.driver_name, c.driver_phone].filter(Boolean).join(' · ')) : '<span class="muted">ไม่มี (เลือกผู้ขับทุกครั้ง)</span>'}</td>
          <td>${esc(FUEL[c.fuel_level] || '-')}${c.odometer ? ' · ' + esc(Number(c.odometer).toLocaleString('th-TH')) : ''}</td><td>${c.active ? '<span class="badge b-success">ใช้งาน</span>' : '<span class="badge b-neutral">ปิด</span>'}</td>
          <td><button class="btn secondary sm" data-car="${esc(c.id)}">${icon('pencil', 'i16')}แก้ไข</button></td></tr>`).join('')}</tbody></table></div></div></div>`;
    } else if (tab === 'roles') {
      const by = {}; V.allRoles.forEach((r) => { (by[r.user_id] = by[r.user_id] || []).push(r); });
      const rows = (V.staff || []).filter((p) => by[p.id]).concat((V.staff || []).filter((p) => !by[p.id]));
      body = `<div class="card"><div class="card-head"><h3>ผู้มีสิทธิ์ในระบบขอใช้รถ</h3></div><div class="card-body">
        <div class="toolbar"><input class="input" id="vr-q" placeholder="ค้นหาชื่อ" style="max-width:320px"></div>
        <div class="tbl-wrap"><table class="tbl" id="vr-t"><thead><tr><th>ชื่อ</th>${Object.values(ROLE).map((l) => `<th>${esc(l)}</th>`).join('')}<th>ตำแหน่งที่แสดง (หัวหน้า)</th><th></th></tr></thead><tbody>
        ${rows.map((p) => { const rs = by[p.id] || [], hd = rs.find((r) => r.role === 'head');
          return `<tr data-u="${esc(p.id)}" data-n="${esc(p.name)}"><td>${esc(p.name)}${p.email ? `<div class="muted small">${esc(p.email)}</div>` : ''}</td>${Object.keys(ROLE).map((k) => `<td><input type="checkbox" data-r="${k}" ${rs.some((r) => r.role === k) ? 'checked' : ''} aria-label="${esc(ROLE[k])}"></td>`).join('')}
          <td><input class="input" data-label maxlength="120" value="${esc(hd ? hd.label || '' : '')}" placeholder="เช่น หัวหน้ากลุ่มสาระฯ วิทยาศาสตร์"></td><td><button class="btn secondary sm" data-save>${icon('save', 'i16')}บันทึก</button></td></tr>`; }).join('')}</tbody></table></div></div></div>`;
    } else {
      const N = V.names || {};
      body = `<form class="card" id="vs"><div class="card-head"><h3>เงื่อนไขการจอง และชื่อที่พิมพ์ในแบบฟอร์ม</h3></div><div class="card-body form-grid">
        <div class="field"><label>จองล่วงหน้าอย่างน้อย (วัน)</label><input class="input" type="number" name="min_days_ahead" min="0" max="99" value="${esc(V.rules.min_days_ahead ?? 3)}"></div>
        <div class="field"><label>จองล่วงหน้าได้ไม่เกิน (วัน)</label><input class="input" type="number" name="max_days_ahead" min="1" max="365" value="${esc(V.rules.max_days_ahead ?? 30)}"></div>
        <div class="field"><label>ชื่อเจ้าหน้าที่ยานพาหนะ (เมื่อยังไม่ลงนาม)</label><input class="input" name="officer" maxlength="100" value="${esc(N.officer || '')}"></div>
        <div class="field"><label>ชื่อรองผู้อำนวยการกลุ่มบริหารทั่วไป</label><input class="input" name="deputy" maxlength="100" value="${esc(N.deputy || '')}"></div>
        <div class="field"><label>ชื่อผู้อำนวยการโรงเรียน</label><input class="input" name="director" maxlength="100" value="${esc(N.director || '')}"></div>
        <div class="actions full" style="justify-content:flex-end"><button class="btn primary" type="submit">${icon('save', 'i16')}บันทึก</button></div></div></form>`;
    }
    T().setPage('ตั้งค่าระบบขอใช้รถ', `<div class="svc-dh"><div><h2>ตั้งค่าระบบขอใช้รถ</h2><p class="muted">รถ ผู้ขับประจำ ผู้มีสิทธิ์ลงนาม และชื่อที่พิมพ์ในใบขออนุญาต</p></div>
      <div class="actions"><a class="btn secondary" href="#/veh">${icon('layout-dashboard', 'i16')}คิวการใช้รถ</a></div></div>${tabs}${body}`);
    document.querySelectorAll('[data-car]').forEach((el) => el.addEventListener('click', () => carDialog(V.vehicles.find((c) => c.id === el.dataset.car))));
    const qi = document.querySelector('#vr-q');
    if (qi) qi.addEventListener('input', () => { const s = qi.value.trim(); document.querySelectorAll('#vr-t tbody tr').forEach((tr) => { tr.hidden = s && !tr.dataset.n.includes(s); }); });
    document.querySelectorAll('#vr-t [data-save]').forEach((el) => el.addEventListener('click', async () => {
      const tr = el.closest('tr'), label = tr.querySelector('[data-label]').value;
      const roles = [...tr.querySelectorAll('[data-r]:checked')].map((c) => ({ role: c.dataset.r, label: c.dataset.r === 'head' ? label : '' }));
      el.disabled = true;
      try { await rpc('veh_admin_roles', { p_user: tr.dataset.u, p_roles: roles }); await V.init(); V.heads = null; UI.toast('บันทึกสิทธิ์แล้ว', 'success'); }
      catch (e) { UI.toast(e.message, 'error'); } finally { el.disabled = false; }
    }));
    const vs = document.querySelector('#vs');
    if (vs) vs.addEventListener('submit', async (e) => { e.preventDefault();
      try { await rpc('veh_admin_settings', { p: Object.fromEntries(new FormData(vs)) }); await V.init(); UI.toast('บันทึกแล้ว', 'success'); } catch (er) { UI.toast(er.message, 'error'); } });
  }
  function carDialog(c) {
    c = c || {};
    const d = UI.dialog({ title: c.id ? 'แก้ไขรถ ' + c.plate : 'เพิ่มรถ', submitLabel: 'บันทึก',
      body: `<div class="form-grid"><div class="field"><label>ทะเบียน <span class="req">*</span></label><input class="input" name="plate" maxlength="40" required value="${esc(c.plate || '')}"></div>
        <div class="field"><label>ประเภทรถ <span class="req">*</span></label><input class="input" name="kind" maxlength="60" required value="${esc(c.kind || '')}"></div>
        <div class="field"><label>จำนวนที่นั่ง (รวมคนขับไม่นับ) <span class="req">*</span></label><input class="input" type="number" name="seats" min="1" max="60" required value="${esc(c.seats || '')}"></div>
        <div class="field"><label>ลำดับ</label><input class="input" type="number" name="sort" min="0" max="999" value="${esc(c.sort ?? 0)}"></div>
        <div class="field full"><label class="chip"><input type="checkbox" name="has_driver" ${c.has_driver === false ? '' : 'checked'}> มีพนักงานขับรถประจำ</label></div>
        <div class="field vd"><label>ชื่อพนักงานขับรถ</label><input class="input" name="driver_name" maxlength="100" value="${esc(c.driver_name || '')}"></div>
        <div class="field vd"><label>เบอร์โทรพนักงานขับรถ</label><input class="input" name="driver_phone" ${UI.numAttrs('phone')} value="${esc(UI.numValue('phone', c.driver_phone || ''))}"></div>
        <div class="field"><label>ระดับน้ำมันปัจจุบัน</label><select class="select" name="fuel_level"><option value="">— ไม่เปลี่ยน —</option>${Object.entries(FUEL).map(([k, l]) => `<option value="${k}" ${c.fuel_level === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        <div class="field"><label class="chip"><input type="checkbox" name="active" ${c.active === false ? '' : 'checked'}> เปิดให้จอง</label></div>
        <div class="field full"><label>หมายเหตุ</label><input class="input" name="note" maxlength="500" value="${esc(c.note || '')}"></div></div>`,
      onSubmit: async (v) => {
        await rpc('veh_admin_vehicle', { p: { ...v, id: c.id || '', has_driver: v.has_driver === 'on', active: v.active === 'on', driver_phone: UI.numValue('phone', v.driver_phone || '') } });
        await V.init(); adminPage(new URLSearchParams('tab=cars'));
      } });
    const sync = () => d.form.querySelectorAll('.vd').forEach((el) => { el.hidden = !d.form.has_driver.checked; });
    d.form.has_driver.addEventListener('change', sync); sync();
  }

  V._test = { formHtml, pdfName, waitsOnMe };
})();
