/* จองห้องประชุม (meeting-room booking; was "บริการกิจกรรม"), phase A — owner approved 8–9 Dec 2026. Design: docs/specs/2026-12-08-tk-one-service-booking-design.html.
   The page only reads (RLS) and calls svc_* functions; every check, status and decision is computed in the database. */
(function () {
  const T = () => window.TK;
  const esc = (s) => UI.esc(s), icon = (n, c) => UI.icon(n, c);
  const S = window.Svc = { rooms: [], cats: [], equipment: [], units: {}, kinds: {}, rules: {}, myRoles: [], list: [], services: [], reviews: [], loaded: false };
  const ST = {
    draft: ['ร่าง', 'b-neutral'], pending_review: ['รอความเห็นฝ่าย', 'b-warning'], needs_revision: ['ส่งกลับแก้ไข', 'b-danger'], info_requested: ['ขอข้อมูลเพิ่ม', 'b-warning'],
    ready_for_approval: ['พร้อมเสนออนุมัติ', 'b-info'], approved: ['อนุมัติแล้ว', 'b-success'], in_preparation: ['กำลังจัดเตรียม', 'b-navy'], ready: ['พร้อมใช้งาน', 'b-success'],
    done: ['เสร็จสิ้น', 'b-success'], rejected: ['ไม่อนุมัติ', 'b-danger'], cancelled: ['ยกเลิก', 'b-neutral'],
  };
  const RES = { AVAILABLE: ['พร้อม', 'b-success'], CONFLICT: ['ทับซ้อน', 'b-danger'], INSUFFICIENT: ['ไม่เพียงพอ', 'b-danger'], PENDING_CHECK: ['รอตรวจสอบ', 'b-warning'],
    ALTERNATIVE_AVAILABLE: ['มีทางเลือก', 'b-info'], UNAVAILABLE: ['ให้บริการไม่ได้', 'b-danger'] };
  const READY = { ready: ['พร้อม', 'b-success'], ready_if: ['พร้อมแบบมีเงื่อนไข', 'b-warning'], not_ready: ['ไม่พร้อม', 'b-danger'] };
  // the pre-approval checklist each unit answers (stored as answers jsonb)
  const CHK = {
    room: [['cap', 'ความจุห้องรองรับจำนวนผู้เข้าร่วม'], ['free', 'ห้องพร้อมใช้ ไม่มีงานอื่นในช่วงจัด/เก็บ'], ['power', 'ไฟฟ้าและเครื่องปรับอากาศพร้อม'], ['photo', 'มีภาพสถานที่ / ตัวอย่างการจัด']],
    facility: [['furniture', 'โต๊ะ เก้าอี้ เวที มีพอ'], ['clean', 'ต้องทำความสะอาด / ปรับพื้นที่'], ['electric', 'ต้องติดตั้งไฟฟ้าหรืออุปกรณ์เพิ่ม'], ['staff', 'บุคลากรพอ']],
    av: [['equip', 'อุปกรณ์พร้อมใช้งาน'], ['test', 'ทดสอบระบบก่อนวันงานได้'], ['staff', 'มีเจ้าหน้าที่ควบคุมระหว่างงาน']],
    media: [['staff', 'มีผู้ถ่ายภาพ / วิดีโอว่าง'], ['equip', 'กล้องและอุปกรณ์พร้อม']],
    reception: [['guest', 'ข้อมูลแขก / วิทยากรครบ'], ['place', 'จุดรับรองพร้อม']],
    catering: [['menu', 'รายการอาหารชัดเจน'], ['budget', 'มีงบประมาณ / ผู้เบิกจ่าย'], ['lead', 'สั่งได้ทันกำหนด']],
  };
  const badge = (m, k) => `<span class="badge ${(m[k] || ['', 'b-neutral'])[1]}">${esc((m[k] || [k])[0])}</span>`;
  const sb = () => T().Store.sb;
  const me = () => T().me();
  const isAdmin = () => T().Store.isAdmin();
  const has = (role, unit) => S.myRoles.some((r) => r.role === role && (unit == null || r.unit === unit));
  const myUnits = () => [...new Set(S.myRoles.filter((r) => r.role === 'staff' || r.role === 'lead').map((r) => r.unit))];
  const approver = () => isAdmin() || has('approver');
  // หัวหน้างานโสตทัศนศึกษา (lead of unit av) may set up the loan equipment only (owner, 11 Dec 2026); the database checks the same in svc_admin_equipment
  const eqOnly = () => !isAdmin() && has('lead', 'av');
  S.canSettings = () => isAdmin() || has('lead', 'av');
  const leadText = () => (Number(S.rules.min_days_ahead) > 0 ? `จองได้ล่วงหน้า ${S.rules.min_days_ahead}–${S.rules.max_days_ahead} วัน` : `จองได้ตั้งแต่วันนี้ ถึง ${S.rules.max_days_ahead} วันข้างหน้า`);
  const bkkDate = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date(iso));
  const bkkTime = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
  const thDate = (iso) => new Date(iso).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit' });
  const when = (b) => (b.starts_at ? `${thDate(b.starts_at)} · ${bkkTime(b.starts_at)}–${bkkTime(b.ends_at)}` : '-');
  const roomName = (b) => (b.room_id ? (S.rooms.find((r) => r.id === b.room_id) || {}).name || 'ห้อง' : b.place_text || '-');
  const unitsOf = (b) => [...new Set([b.room_id ? 'room' : null, ...S.services.filter((s) => s.booking_id === b.id).map((s) => (S.kinds[s.kind] || {}).unit)].filter(Boolean))].sort();
  const reviewOf = (b, u) => S.reviews.find((r) => r.booking_id === b.id && r.unit === u && r.check_version === b.check_version);
  const small = (b) => !S.services.some((s) => s.booking_id === b.id) && (b.attendees || 0) <= (S.rules.small_max_people || 40);
  const canDecide = (b) => (approver() || (small(b) && has('lead', 'room'))) && (b.requester_id !== me() || isAdmin());
  const needsMyReview = (b) => ['pending_review', 'ready_for_approval'].includes(b.status) && unitsOf(b).some((u) => (myUnits().includes(u) || isAdmin()) && !reviewOf(b, u));
  S.waiting = () => S.list.filter((b) => (needsMyReview(b) && (myUnits().length || isAdmin())) || (b.status === 'ready_for_approval' && canDecide(b)));
  const rpc = async (fn, args) => { const { data, error } = await sb().rpc(fn, args); if (error) throw error; return data; };

  /* ---- data ---- */
  S.init = async () => {
    const [st, rm, ct, rl] = await Promise.all([sb().from('svc_settings').select('key,value'), sb().from('svc_rooms').select('*').order('sort'),
      sb().from('svc_equipment_cats').select('*').order('sort'), sb().from('svc_roles').select('user_id,unit,role').eq('user_id', me())]);
    if (st.error) throw st.error;
    (st.data || []).forEach((r) => { S[r.key] = r.value; });
    S.rooms = rm.data || []; S.cats = ct.data || []; S.myRoles = rl.data || [];
    S.loaded = true;
  };
  // only what matters now: events from 60 days ago on, drafts (no date) and anything still in the flow, whatever its date;
  // an older booking opened by link is read on its own (S.one)
  const OPEN_SVC = ['draft', 'pending_review', 'needs_revision', 'info_requested', 'ready_for_approval', 'approved', 'in_preparation', 'ready'];
  S.loadList = async () => {
    const since = new Date(Date.now() - 60 * 864e5).toISOString();
    const { data, error } = await sb().from('svc_bookings').select('*')
      .or(`starts_at.gte.${since},starts_at.is.null,status.in.(${OPEN_SVC.join(',')})`)
      .order('starts_at', { ascending: false, nullsFirst: true }).limit(300);
    if (error) throw error;
    S.list = data || []; S.at = Date.now();
    const ids = S.list.map((b) => b.id);
    if (!ids.length) { S.services = []; S.reviews = []; return; }
    const [sv, rv] = await Promise.all([sb().from('svc_booking_services').select('*').in('booking_id', ids), sb().from('svc_reviews').select('*').in('booking_id', ids)]);
    S.services = sv.data || []; S.reviews = rv.data || [];
  };
  // one booking + its services + opinions (after an action, a re-check, or a link to an older booking): 3 small reads instead of the whole list
  S.one = async (id) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const [bk, sv, rv] = await Promise.all([sb().from('svc_bookings').select('*').eq('id', id).maybeSingle(),
      sb().from('svc_booking_services').select('*').eq('booking_id', id), sb().from('svc_reviews').select('*').eq('booking_id', id)]);
    const b = bk.data;
    S.list = S.list.filter((x) => x.id !== id); S.services = S.services.filter((x) => x.booking_id !== id); S.reviews = S.reviews.filter((x) => x.booking_id !== id);
    if (!b) return null;
    S.list.push(b); S.services.push(...(sv.data || [])); S.reviews.push(...(rv.data || []));
    return b;
  };
  // a page drawn again within 20 s (back / forward, tab switch) uses what was read
  const fresh = () => S.loaded && S.at && Date.now() - S.at < 20000;
  const ready = async () => { if (!S.loaded) await S.init(); if (!fresh()) await S.loadList(); };

  /* ---- pages ---- */
  S.route = async (sub, q) => {
    const setPage = T().setPage;
    if (!fresh()) setPage('จองห้องประชุม', '<div class="card"><div class="card-body muted">กำลังโหลด…</div></div>');
    try { await ready(); } catch (e) { return setPage('จองห้องประชุม', `<div class="notice warn">${esc('โหลดข้อมูลไม่สำเร็จ: ' + (e.message || e))}</div>`); }
    if (sub === 'new') return form(null, q);
    if (sub === '') return dash(q);
    if (sub.startsWith('edit/')) { const b = S.list.find((x) => x.id === sub.slice(5) && x.requester_id === me()); return b ? form(b) : detail(sub.slice(5)); }
    if (sub.startsWith('r/')) return detail(sub.slice(2));
    if (sub === 'cal') return calendar(q);
    if (sub === 'admin') return S.canSettings() ? admin(q) : listPage('mine');
    return listPage(sub);
  };

  const table = (list, empty) => (list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>เลขที่</th><th>กิจกรรม</th><th>วันเวลา</th><th>สถานที่</th><th>คน</th><th>สถานะ</th><th></th></tr></thead><tbody>
    ${list.map((b) => `<tr><td>${esc(b.doc_no || 'ร่าง')}</td><td>${esc(b.title)}<div class="muted small">${esc(b.requester_name || '')}</div></td><td>${esc(when(b))}</td><td>${esc(roomName(b))}</td>
      <td>${esc(b.attendees || '-')}</td><td>${badge(ST, b.status)}</td><td><a class="btn ${S.waiting().includes(b) ? 'primary' : 'secondary'} sm" href="#/svc/r/${esc(b.id)}">${icon('arrow-right', 'i16')}เปิด</a></td></tr>`).join('')}
    </tbody></table></div>` : UI.empty(empty, 'calendar-x'));
  function listPage(sub) {
    const mine = S.list.filter((b) => b.requester_id === me());
    const wait = S.waiting();
    const open = (b) => !['done', 'rejected', 'cancelled'].includes(b.status);
    const card = (label, n, href, tone, ic) => `<a class="stat card" href="#/svc${href}"><div class="stat-ic ${tone}">${icon(ic)}</div><div><div class="stat-label">${esc(label)}</div><div class="stat-val">${n}</div></div></a>`;
    const cards = [card('คำขอของฉันที่ยังไม่ปิด', mine.filter(open).length, '/mine', 'tone-navy', 'list')];
    if (wait.length || myUnits().length || approver()) cards.push(card('รอฉันดำเนินการ', wait.length, '/inbox', 'tone-amber', 'inbox'));
    if (approver()) cards.push(card('พร้อมเสนออนุมัติ', S.list.filter((b) => b.status === 'ready_for_approval').length, '/all', 'tone-blue', 'stamp'));
    let title = 'คำขอของฉัน', list = mine;
    if (sub === 'inbox') { title = 'รอฉันดำเนินการ (ให้ความเห็น / อนุมัติ)'; list = wait; }
    if (sub === 'all') { title = 'คำขอที่ฉันเห็นทั้งหมด'; list = S.list.filter((b) => b.status !== 'draft' || b.requester_id === me()); }
    T().setPage('จองห้องประชุม', `<div class="page-head acts-only"><div class="actions"><a class="btn primary" href="#/svc/new">${icon('plus')}จองห้องประชุม</a>
        <a class="btn blue" href="#/svc">${icon('layout-dashboard')}ภาพรวมห้อง</a><a class="btn green" href="#/svc/cal">${icon('calendar-days')}ปฏิทินรายสัปดาห์</a>${S.canSettings() ? `<a class="btn amber" href="#/svc/admin">${icon('settings')}ตั้งค่า</a>` : ''}</div></div>
      <div class="notice info">${icon('info', 'i16')}<span>${esc(leadText())} · ครูและบุคลากรเท่านั้น · ห้องเดียวกันจองซ้อนเวลาไม่ได้ · ระบบตรวจห้อง อุปกรณ์ และบุคลากรก่อนเสนออนุมัติ</span></div>
      <div class="cards-row">${cards.join('')}</div>
      <div class="tabs">${[['mine', 'คำขอของฉัน'], ['inbox', 'รอฉันดำเนินการ'], ['all', 'ทั้งหมดที่ฉันเห็น']].map(([k, l]) => `<button type="button" class="tab ${sub === k ? 'active' : ''}" data-href="#/svc/${k}">${esc(l)}</button>`).join('')}</div>
      <div class="card"><div class="card-head"><h3>${esc(title)}</h3></div><div class="card-body">${table(list, sub === 'inbox' ? 'ไม่มีงานที่รอคุณ' : 'ยังไม่มีคำขอ · กด "จองห้องประชุม" เพื่อเริ่ม')}</div></div>`);
  }

  /* ---- dashboard: today's numbers, room timeline of one day, upcoming bookings (owner's picture, 9 Dec 2026) ---- */
  const OK_ST = ['approved', 'in_preparation', 'ready'];
  async function dash(q) {
    const now = new Date(), td = today();
    const day = /^\d{4}-\d{2}-\d{2}$/.test(q.get('d') || '') ? q.get('d') : td;
    // รายวัน / รายเดือน + a donut of the month's room use (owner, 10 Dec 2026)
    const isM = q.get('v') === 'm', month = /^\d{4}-(0[1-9]|1[0-2])$/.test(q.get('m') || '') ? q.get('m') : day.slice(0, 7);
    const [mf, mt] = T().monthRange(month);
    // next 14 days + the day shown + the month: one svc_calendar call when they fit 62 days (owner, 10 Dec 2026)
    const [a, bq, mq] = await T().calOnce('svc_calendar', [[td, addDays(td, 14)], day === td || isM ? null : [day, day], [mf, mt]], 'span_from', 'span_to');
    const err = (a.error || (bq && bq.error) || mq.error || {}).message;
    const monthEv = (mq.data || []).filter((e) => e.room_id);
    const near = a.data || [];
    const d0 = new Date(day + 'T00:00:00+07:00'), d1 = new Date(d0.getTime() + 864e5);
    const onDay = (e, s, z) => new Date(e.span_from) < z && new Date(e.span_to) > s;
    const dayEv = (bq ? bq.data || [] : near).filter((e) => e.room_id && onDay(e, d0, d1));
    const t0 = new Date(td + 'T00:00:00+07:00'), t1 = new Date(t0.getTime() + 864e5);
    const rooms = S.rooms.filter((r) => r.active);
    const busyNow = new Set(near.filter((e) => e.room_id && new Date(e.span_from) <= now && new Date(e.span_to) > now).map((e) => e.room_id));
    const todayN = near.filter((e) => onDay(e, t0, t1)).length;
    const waitN = near.filter((e) => !OK_ST.includes(e.status)).length;
    const thLong = (ymd) => new Date(ymd + 'T12:00:00+07:00').toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric' });
    const st = (cls, ic, label, n, sub, href) => `<a class="svc-st ${cls}" href="${href}"><span class="svc-st-ic">${icon(ic)}</span><span><b>${esc(label)}</b><strong>${n}</strong><small>${esc(sub)}</small></span></a>`;
    // hours shown: 07–18, widened to fit any event of the day
    let h0 = 7, h1 = 18;
    dayEv.forEach((e) => { const a1 = (new Date(e.span_from) - d0) / 36e5, z1 = (new Date(e.span_to) - d0) / 36e5; h0 = Math.max(0, Math.min(h0, Math.floor(a1))); h1 = Math.min(24, Math.max(h1, Math.ceil(z1))); });
    const pct = (dt) => Math.max(0, Math.min(100, (((dt - d0) / 36e5 - h0) / (h1 - h0)) * 100));
    const canOpen = (e) => e.mine || approver() || S.list.some((b) => b.id === e.id);
    const evHtml = (e) => { const cls = `${OK_ST.includes(e.status) ? 'ok' : 'wait'}${e.mine ? ' mine' : ''}`, s = new Date(e.starts_at), z = new Date(e.ends_at);
      const style = `left:${pct(s)}%;width:${Math.max(1.5, pct(z) - pct(s))}%`, lbl = `${bkkTime(e.starts_at)}–${bkkTime(e.ends_at)} ${e.title}`;
      return canOpen(e) ? `<a class="svc-tl-ev ${cls}" style="${style}" href="#/svc/r/${esc(e.id)}" title="${esc(lbl)}">${esc(e.title)}</a>` : `<span class="svc-tl-ev ${cls}" style="${style}" title="${esc(lbl)}">${esc(e.title)}</span>`; };
    const hours = []; for (let h = h0; h <= h1; h++) hours.push(h);
    const nowLine = day === td && now >= d0 && now < d1 && pct(now) > 0 && pct(now) < 100 ? `<i class="svc-tl-now" style="left:${pct(now)}%"></i>` : '';
    const grid = `--hrs:${h1 - h0}`;
    const timeline = `<div class="svc-tl-wrap"><div class="svc-tl" style="${grid}">
        <div class="svc-tl-row svc-tl-hd"><div class="svc-tl-room"></div><div class="svc-tl-track">${hours.map((h) => `<span style="left:${((h - h0) / (h1 - h0)) * 100}%">${String(h).padStart(2, '0')}:00</span>`).join('')}</div></div>
        ${rooms.map((r) => `<div class="svc-tl-row"><div class="svc-tl-room"><b>${esc(r.name)}</b><small>${r.capacity ? esc(r.capacity) + ' ที่นั่ง' : 'ยังไม่กำหนดความจุ'}</small></div>
          <div class="svc-tl-track free" data-room="${esc(r.id)}" title="กดช่องว่างเพื่อจองเวลานี้">${dayEv.filter((e) => e.room_id === r.id).map(evHtml).join('')}${nowLine}</div></div>`).join('') || `<p class="muted">ยังไม่มีห้องที่เปิดให้จอง</p>`}
      </div></div>
      <div class="svc-legend"><span><i class="lg free"></i>ว่าง (กดช่องว่างเพื่อจอง)</span><span><i class="lg ok"></i>อนุมัติแล้ว</span><span><i class="lg wait"></i>รอพิจารณา</span><span><i class="lg mine"></i>การจองของฉัน</span>${day === td ? '<span><i class="lg now"></i>เวลาปัจจุบัน</span>' : ''}</div>`;
    const m0 = new Date(mf + 'T00:00:00+07:00'), m1 = new Date(new Date(mt + 'T00:00:00+07:00').getTime() + 864e5);
    const hrs = (e) => Math.max(0, (Math.min(new Date(e.ends_at), m1) - Math.max(new Date(e.starts_at), m0)) / 36e5);
    const usage = rooms.map((r, k) => { const l = monthEv.filter((e) => e.room_id === r.id); return [r.name, l.length, T().PAL[k % T().PAL.length], `${Math.round(l.reduce((s, e) => s + hrs(e), 0) * 10) / 10} ชม.`]; });
    const okN = monthEv.filter((e) => OK_ST.includes(e.status)).length;
    const donutCard = `<div class="card"><div class="card-head"><h3>${icon('chart-pie')} ภาพรวมการใช้ห้อง</h3>${T().kpiHead('จำนวนการจอง', monthEv.length, T().thMonth(month))}</div><div class="card-body">
        ${T().donut(usage, monthEv.length.toLocaleString('th-TH'), 'การจองทั้งเดือน', `<div class="muted small" style="margin-top:6px">อนุมัติแล้ว ${okN} · รอพิจารณา ${monthEv.length - okN}</div>`)}</div></div>`;
    const viewTabs = `<div class="tabs mv-tabs"><button type="button" class="tab ${isM ? '' : 'active'}" data-href="#/svc?d=${day}">${icon('calendar-days', 'i16')}รายวัน</button><button type="button" class="tab ${isM ? 'active' : ''}" data-href="#/svc?v=m&m=${month}">${icon('calendar-range', 'i16')}รายเดือน</button></div>`;
    const monthView = `<div class="svc-daynav"><a class="btn secondary sm" href="#/svc?v=m&m=${T().addMonth(month, -1)}" aria-label="เดือนก่อน">${icon('chevron-left', 'i16')}</a>
        <b class="svc-dayname">${esc(T().thMonth(month))}</b><a class="btn secondary sm" href="#/svc?v=m&m=${T().addMonth(month, 1)}" aria-label="เดือนถัดไป">${icon('chevron-right', 'i16')}</a>
        ${month !== td.slice(0, 7) ? `<a class="btn ghost sm" href="#/svc?v=m">เดือนนี้</a>` : ''}</div>
      ${T().monthGrid(month, monthEv, { link: (e) => (canOpen(e) ? `#/svc/r/${e.id}` : null), text: (e) => `${bkkTime(e.starts_at)} ${e.title}`,
        cls: (e) => `${OK_ST.includes(e.status) ? 'ok' : 'wait'}${e.mine ? ' mine' : ''}`, dayHref: (ymd) => `#/svc?d=${ymd}` })}
      <div class="svc-legend"><span><i class="lg ok"></i>อนุมัติแล้ว</span><span><i class="lg wait"></i>รอพิจารณา</span><span><i class="lg mine"></i>การจองของฉัน</span><span>กดวันที่เพื่อดูตารางรายวัน</span></div>`;
    const up = near.filter((e) => new Date(e.ends_at) > now).slice(0, 8);
    const upHtml = up.length ? up.map((e) => `<${canOpen(e) ? `a href="#/svc/r/${esc(e.id)}"` : 'div'} class="svc-up">
        <div class="svc-up-t"><b>${esc(bkkTime(e.starts_at))}</b><small>${esc(bkkTime(e.ends_at))}</small><small>${esc(thDate(e.starts_at))}</small></div>
        <div class="svc-up-x"><b>${esc(e.title)}</b><small>${esc(e.room_name || 'สถานที่อื่น')}</small></div>${badge(ST, e.status)}</${canOpen(e) ? 'a' : 'div'}>`).join('') : UI.empty('ยังไม่มีการจองใน 14 วันข้างหน้า', 'calendar');
    T().setPage('จองห้องประชุม', `<div class="svc-dh"><div><h2>ภาพรวมห้องประชุม</h2><p class="muted">การใช้ห้องประชุมวันนี้ (${esc(thLong(td))})</p></div>
        <div class="actions"><a class="btn secondary" href="#/svc/mine">${icon('list-checks', 'i16')}คำขอของฉัน</a><a class="btn accent" href="#/svc/new">${icon('plus')}จองห้องประชุม</a></div></div>
      ${err ? `<div class="notice warn">${esc(err)}</div>` : ''}
      <div class="svc-sts">${st('blue', 'calendar-days', 'การจองวันนี้', todayN, 'รายการทั้งหมดวันนี้', '#/svc')}${st('green', 'door-open', 'ห้องว่างตอนนี้', rooms.filter((r) => !busyNow.has(r.id)).length, `จากทั้งหมด ${rooms.length} ห้อง`, '#/svc')}
        ${st('purple', 'building-2', 'ห้องทั้งหมด', rooms.length, 'ห้องที่เปิดให้จอง', '#/svc/cal')}${st('orange', 'user-check', 'รอพิจารณา', waitN, 'ใน 14 วันข้างหน้า', approver() ? '#/svc/all' : '#/svc/inbox')}</div>
      <div class="svc-dgrid"><div class="card"><div class="card-head"><h3>ตารางการใช้ห้อง</h3><a class="small" href="#/svc/cal">ปฏิทินรายสัปดาห์ →</a></div><div class="card-body">
          ${viewTabs}${isM ? monthView : `<div class="svc-daynav"><a class="btn secondary sm" href="#/svc?d=${addDays(day, -1)}" aria-label="วันก่อน">${icon('chevron-left', 'i16')}</a>
            <input class="input" type="date" id="svc-day" value="${esc(day)}" aria-label="เลือกวันที่"><a class="btn secondary sm" href="#/svc?d=${addDays(day, 1)}" aria-label="วันถัดไป">${icon('chevron-right', 'i16')}</a>
            ${day !== td ? `<a class="btn ghost sm" href="#/svc">วันนี้</a>` : ''}<b class="svc-dayname">${esc(thLong(day))}${day === td ? ' (วันนี้)' : ''}</b></div>
          ${timeline}`}</div></div>
        <div class="dg-col">${donutCard}<div class="card"><div class="card-head"><h3>การจองที่กำลังจะถึง</h3></div><div class="card-body svc-ups">${upHtml}</div></div></div></div>`);
    const di = document.querySelector('#svc-day'); if (di) di.addEventListener('change', () => { if (di.value) location.hash = '#/svc?d=' + di.value; });
    document.querySelectorAll('.svc-tl-track.free').forEach((tr) => tr.addEventListener('click', (e) => {
      if (e.target.closest('.svc-tl-ev')) return;
      const rc = tr.getBoundingClientRect(), h = h0 + ((e.clientX - rc.left) / rc.width) * (h1 - h0);
      const hh = Math.floor(h), mm = h - hh >= 0.5 ? 30 : 0, t = `${String(hh).padStart(2, '0')}:${mm ? '30' : '00'}`;
      if (day < td || (day === td && new Date(`${day}T${t}:00+07:00`) < now)) return UI.toast('เลือกเวลาที่ผ่านมาแล้วไม่ได้', 'error');
      location.hash = `#/svc/new?room=${encodeURIComponent(tr.dataset.room)}&date=${day}&t=${t}`;
    }));
  }

  /* ---- request form ---- */
  // times: 30-minute steps; periods fill the two selects (owner, 9 Dec 2026)
  const SLOTS = []; for (let h = 6; h <= 21; h++) for (const m of [0, 30]) if (h < 21 || m === 0) SLOTS.push(`${String(h).padStart(2, '0')}:${m ? '30' : '00'}`);
  const PERIODS = { am: ['ช่วงเช้า', '08:00', '12:00'], pm: ['ช่วงบ่าย', '13:00', '16:30'], day: ['ทั้งวัน', '08:00', '16:30'], custom: ['กำหนดเวลาเอง'] };
  const today = () => bkkDate(new Date().toISOString());
  const addDays = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const half = (t) => (/^\d{2}:\d{2}$/.test(t || '') ? `${t.slice(0, 2)}:${Number(t.slice(3)) >= 30 ? '30' : '00'}` : '');
  const plus = (t, min) => { const i = SLOTS.indexOf(t); return i < 0 ? '' : SLOTS[Math.min(SLOTS.length - 1, i + min / 30)]; };
  /* seating plan for จัดโต๊ะและเก้าอี้ (owner, 10 Dec 2026): PDF / JPG / PNG, one per booking, bucket svc-files; the database checks who and which file */
  const LAYOUT_MAX = 10 * 1024 * 1024;
  function layoutField(b) {
    const cur = b && b.layout_file;
    return `<div class="svc-file"><label class="btn secondary sm" style="cursor:pointer">${icon('paperclip', 'i16')}แนบผังการจัด<input type="file" id="sf-layout" accept="application/pdf,image/jpeg,image/png" hidden></label>
      <span class="muted" id="sf-layout-n">${cur ? `ไฟล์เดิม: ${esc(b.layout_name || 'ผังการจัด')}` : 'PDF หรือรูปภาพ ไม่เกิน 10 MB (ไม่บังคับ)'}</span>
      ${cur ? `<label class="chip"><input type="checkbox" id="sf-layout-del"> ลบไฟล์เดิม</label>` : ''}</div>`;
  }
  async function saveLayout(id, b, f) {
    const tablesOn = !!f.querySelector('[data-kind="tables"]:checked');
    const inp = f.querySelector('#sf-layout'), file = tablesOn && inp && inp.files[0];
    const del = f.querySelector('#sf-layout-del');
    if (file) {
      let blob = file, ext = file.type === 'application/pdf' ? 'pdf' : file.type === 'image/png' ? 'png' : 'jpg';
      if (ext !== 'pdf') { blob = await UI.shrinkImage(file, 2400, 0.88); ext = 'jpg'; }
      const path = `${id}/layout-${Date.now().toString(36)}.${ext}`;
      const up = await sb().storage.from('svc-files').upload(path, blob, { contentType: ext === 'pdf' ? 'application/pdf' : 'image/jpeg', upsert: false });
      if (up.error) throw up.error;
      await rpc('svc_set_layout', { p_id: id, p_path: path, p_name: file.name.slice(0, 200) });
    } else if (b && b.layout_file && (!tablesOn || (del && del.checked))) await rpc('svc_set_layout', { p_id: id, p_path: null, p_name: null });
  }
  async function openLayout(b) {
    const w = window.open('', '_blank');
    const { data, error } = await sb().storage.from('svc-files').createSignedUrl(b.layout_file, 600);
    if (error || !data) { if (w) w.close(); return UI.toast('เปิดไฟล์ไม่ได้: ' + (error ? error.message : ''), 'error'); }
    if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
  }
  function form(b, q) {
    q = q || new URLSearchParams();
    const id = b ? b.id : crypto.randomUUID();
    const svc = b ? S.services.filter((s) => s.booking_id === b.id) : [];
    const sv = (k) => svc.find((s) => s.kind === k);
    const v = (k) => esc(b ? b[k] ?? '' : '');
    const qDate = /^\d{4}-\d{2}-\d{2}$/.test(q.get('date') || '') ? q.get('date') : '', qT = half(q.get('t'));
    const date0 = b && b.starts_at ? bkkDate(b.starts_at) : qDate;
    let t0 = b && b.starts_at ? half(bkkTime(b.starts_at)) : qT, t1 = b && b.ends_at ? half(bkkTime(b.ends_at)) : (qT ? plus(qT, 60) : '');
    if (!t0) { t0 = PERIODS.am[1]; t1 = PERIODS.am[2]; }
    const per = Object.keys(PERIODS).find((k) => PERIODS[k][1] === t0 && PERIODS[k][2] === t1) || 'custom';
    const roomSel = b ? b.room_id : q.get('room') || '';
    const minD = addDays(today(), Math.max(0, Number(S.rules.min_days_ahead) || 0)), maxD = addDays(today(), Number(S.rules.max_days_ahead) || 30);
    const sel = (name, cur) => `<select class="select" name="${name}" aria-label="${name === 't0' ? 'เวลาเริ่ม' : 'เวลาสิ้นสุด'}">${SLOTS.map((s) => `<option ${s === cur ? 'selected' : ''}>${s}</option>`).join('')}</select>`;
    const R = '<span class="req">*</span>';
    const depts = [...T().DEPTS, ...(b && b.unit_name && !T().DEPTS.includes(b.unit_name) ? [b.unit_name] : [])]; // งานกิจการนักเรียน left the list for every form (owner, 10 Dec 2026)
    T().setPage(b ? 'แก้ไขคำขอ ' + (b.doc_no || '') : 'จองห้องประชุม', `<form class="card" id="sf"><div class="card-body form-grid">
      ${b && b.message ? `<div class="field full"><div class="notice warn">${icon('message-square', 'i16')}<span><b>ข้อความจากผู้อนุมัติ:</b> ${esc(b.message)}</span></div></div>` : ''}
      ${b && ['pending_review', 'ready_for_approval', 'approved'].includes(b.status) ? `<div class="field full"><div class="notice warn">${icon('triangle-alert', 'i16')}<span>คำขอนี้ส่งแล้ว ถ้าแก้ วัน เวลา ห้อง จำนวนคน หรือบริการ ความเห็นเดิมจะหมดอายุและต้องตรวจใหม่${b.status === 'approved' ? ' (การอนุมัติเดิมถูกยกเลิก)' : ''}</span></div></div>` : ''}
      <div class="field full"><label>ชื่อกิจกรรม ${R}</label><input class="input" name="title" maxlength="200" required value="${v('title')}"></div>
      <div class="field"><label>กลุ่มงาน / ฝ่าย</label><select class="select" name="unit_name"><option value="">— เลือก —</option>${depts.map((d) => `<option ${b && b.unit_name === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
      <div class="field"><label>เบอร์โทรติดต่อ</label><input class="input" name="phone" ${UI.numAttrs('phone')} value="${v('phone')}"></div>
      <div class="field"><label>ห้องประชุม ${R}</label><select class="select" name="room_id"><option value="">— เลือกห้อง —</option>
        ${S.rooms.filter((r) => r.active || (b && b.room_id === r.id)).map((r) => `<option value="${esc(r.id)}" ${roomSel === r.id ? 'selected' : ''}>${esc(r.name)}${r.capacity ? ` (${esc(r.capacity)} คน)` : ''}</option>`).join('')}</select></div>
      <div class="field"><label>วันที่ ${R} <span class="muted small">(${esc(leadText())})</span></label><input class="input" type="date" name="date" min="${esc(minD)}" max="${esc(maxD)}" value="${esc(date0)}"></div>
      <div class="field full"><label>ช่วงเวลา ${R}</label><div class="chips">${Object.entries(PERIODS).map(([k, p]) => `<label class="chip"><input type="radio" name="period" value="${k}" ${per === k ? 'checked' : ''}> ${esc(p[0])}${p[1] ? ` <span class="muted small">${p[1]}–${p[2]}</span>` : ''}</label>`).join('')}</div></div>
      <div class="field"><label>เวลาเริ่ม – สิ้นสุด ${R} <span class="muted small">(ทีละ 30 นาที)</span></label><div class="svc-times">${sel('t0', t0)}<span>ถึง</span>${sel('t1', t1)}</div></div>
      <div class="field"><label>จำนวนผู้เข้าร่วม ${R}</label><input class="input" type="number" name="attendees" min="1" max="5000" value="${v('attendees')}"></div>
      <div class="field full"><label>บริการเสริม</label><div class="svc-kinds">${Object.entries(S.kinds).map(([k, d]) => { const x = sv(k); return `<div class="svc-kind ${x ? 'on' : ''}">
          <label class="chip"><input type="checkbox" data-kind="${esc(k)}" ${x ? 'checked' : ''}> ${esc(d.label)}</label>
          <div class="svc-kd"><input class="input" type="number" min="1" max="1000" data-qty="${esc(k)}" value="${esc(x ? x.qty : 1)}" aria-label="จำนวน ${esc(d.label)}" title="จำนวน">
          <input class="input" maxlength="500" data-det="${esc(k)}" value="${esc(x ? x.detail || '' : '')}" placeholder="รายละเอียด เช่น ผังการจัด เมนู"></div>${k === 'tables' ? layoutField(b) : ''}</div>`; }).join('')}</div></div>
      <div class="field full"><label>รายละเอียดกิจกรรม</label><textarea class="input" name="detail" rows="3" maxlength="2000">${v('detail')}</textarea></div>
      <div class="field full"><label>หมายเหตุ</label><textarea class="input" name="note" rows="2" maxlength="1000">${v('note')}</textarea></div>
      <div class="field full"><div class="notice" id="sf-hint" aria-live="polite"></div></div>
      <div class="actions full" style="justify-content:flex-end;flex-wrap:wrap"><a class="btn ghost" href="#/svc">ยกเลิก</a>
        ${!b || ['draft', 'needs_revision', 'info_requested'].includes(b.status) ? `<button type="button" class="btn secondary" id="sf-draft">${icon('save', 'i16')}บันทึกร่าง</button><button type="submit" class="btn primary">${icon('send', 'i16')}ส่งคำขอ</button>`
          : `<button type="submit" class="btn primary">${icon('save', 'i16')}บันทึกการแก้ไข</button>`}</div>
    </div></form>`);
    const f = document.querySelector('#sf');
    const hint = () => {
      const room = S.rooms.find((r) => r.id === f.room_id.value), n = Number(f.attendees.value) || 0, msgs = [];
      if (f.date.value) {
        const days = Math.round((new Date(f.date.value + 'T00:00:00Z') - new Date(today() + 'T00:00:00Z')) / 864e5);
        const okd = f.date.value >= minD && f.date.value <= maxD;
        msgs.push(`<span class="badge ${okd ? 'b-success' : 'b-danger'}">${okd ? 'วันพร้อม' : days < 0 ? 'วันที่ผ่านมาแล้ว' : 'วันไม่อยู่ในช่วงที่จองได้'}</span> ${days < 0 ? 'เลือกวันนี้หรือหลังจากนี้' : `จองล่วงหน้า ${days} วัน`}`);
      }
      if (f.t1.value <= f.t0.value) msgs.push('<span class="badge b-danger">เวลาไม่ถูกต้อง</span> เวลาสิ้นสุดต้องหลังเวลาเริ่ม');
      if (room && room.capacity && n) msgs.push(`<span class="badge ${n <= room.capacity ? 'b-success' : 'b-danger'}">${n <= room.capacity ? 'ความจุพอ' : 'เกินความจุ'}</span> ${esc(room.name)} ${esc(room.capacity)} คน`);
      if (room && !room.capacity) msgs.push('<span class="badge b-warning">รอตรวจ</span> ห้องนี้ยังไม่ได้กำหนดความจุ');
      document.querySelector('#sf-hint').innerHTML = msgs.length ? msgs.join('<br>') + '<div class="muted small">ระบบตรวจห้องซ้อน อุปกรณ์ และบุคลากรอีกครั้งหลังส่ง</div>' : 'กรอกวันที่ สถานที่ และจำนวนคน ระบบจะบอกความพร้อมเบื้องต้น';
    };
    f.addEventListener('input', hint); hint();
    f.querySelectorAll('[name=period]').forEach((r) => r.addEventListener('change', () => { const p = PERIODS[r.value]; if (p && p[1]) { f.t0.value = p[1]; f.t1.value = p[2]; hint(); } }));
    const syncPer = () => { const k = Object.keys(PERIODS).find((x) => PERIODS[x][1] === f.t0.value && PERIODS[x][2] === f.t1.value) || 'custom'; f.querySelector(`[name=period][value=${k}]`).checked = true; };
    f.t0.addEventListener('change', () => { if (f.t1.value <= f.t0.value) f.t1.value = plus(f.t0.value, 60); syncPer(); hint(); });
    f.t1.addEventListener('change', syncPer);
    f.querySelectorAll('[data-kind]').forEach((c) => c.addEventListener('change', () => c.closest('.svc-kind').classList.toggle('on', c.checked)));
    const lfi = f.querySelector('#sf-layout'); if (lfi) lfi.addEventListener('change', () => { const x = lfi.files[0]; f.querySelector('#sf-layout-n').textContent = x ? `${x.name} (${(x.size / 1048576).toFixed(1)} MB)${x.size > LAYOUT_MAX ? ' · ใหญ่เกิน 10 MB' : ''}` : ''; });
    const payload = (submit) => {
      const d = Object.fromEntries(new FormData(f));
      const iso = (t) => (d.date && t ? `${d.date}T${t}:00+07:00` : '');
      const services = [...f.querySelectorAll('[data-kind]:checked')].map((c) => { const k = c.dataset.kind; return { kind: k, qty: f.querySelector(`[data-qty="${k}"]`).value || '1', detail: f.querySelector(`[data-det="${k}"]`).value }; });
      return { id, submit, title: d.title, unit_name: d.unit_name, phone: UI.numValue('phone', d.phone || ''), room_id: d.room_id, place_text: '',
        starts_at: iso(d.t0), ends_at: iso(d.t1), attendees: d.attendees, est_budget: '', detail: d.detail, note: d.note, services };
    };
    const busy = (on) => f.querySelectorAll('button').forEach((x) => { x.disabled = on; });
    const save = async (submit) => {
      if (!f.title.value.trim()) return UI.toast('กรอกชื่อกิจกรรม', 'error');
      if (submit && (!f.date.value || !f.attendees.value || !f.room_id.value)) return UI.toast('เลือกห้อง วันที่ และกรอกจำนวนผู้เข้าร่วมก่อนส่ง', 'error');
      if (f.date.value && f.date.value < today()) return UI.toast('เลือกวันที่ย้อนหลังไม่ได้', 'error');
      if (f.t1.value <= f.t0.value) return UI.toast('เวลาสิ้นสุดต้องหลังเวลาเริ่ม', 'error');
      busy(true);
      const lf = f.querySelector('#sf-layout'), lfile = lf && lf.files[0];
      if (lfile && (lfile.size > LAYOUT_MAX || !['application/pdf', 'image/jpeg', 'image/png'].includes(lfile.type))) { busy(false); return UI.toast('ไฟล์ผังต้องเป็น PDF / JPG / PNG ไม่เกิน 10 MB', 'error'); }
      try {
        const r = await rpc('svc_save', { p: payload(submit) });
        try { await saveLayout(id, b, f); } catch (e) { UI.toast('บันทึกคำขอแล้ว แต่แนบผังไม่สำเร็จ: ' + e.message, 'error'); }
        UI.toast(submit ? `ส่งคำขอแล้ว เลขที่ ${r.doc_no}` : 'บันทึกแล้ว', 'success'); S.at = 0; location.hash = '#/svc/r/' + id;
      }
      catch (e) { UI.toast(e.message, 'error'); } finally { busy(false); }
    };
    const dr = document.querySelector('#sf-draft'); if (dr) dr.addEventListener('click', () => save(false));
    f.addEventListener('submit', (e) => { e.preventDefault(); save(!b || ['draft', 'needs_revision', 'info_requested'].includes(b.status)); });
  }

  /* ---- detail = event overview + pre-approval review dashboard ---- */
  async function detail(id) {
    let b = S.list.find((x) => x.id === id) || await S.one(id);
    if (!b) return T().setPage('ไม่พบรายการ', `<div class="card"><div class="card-body">${UI.empty('ไม่พบคำขอนี้ หรือคุณไม่มีสิทธิ์ดู', 'search-x')}</div></div>`);
    if (['pending_review', 'ready_for_approval'].includes(b.status)) { try { await rpc('svc_recheck', { p_id: id }); b = (await S.one(id)) || b; } catch (e) { /* keep last result */ } }
    const [ck, au, cal] = await Promise.all([sb().from('svc_checks').select('*').eq('booking_id', id).order('id'), sb().from('svc_audit').select('*').eq('booking_id', id).order('at', { ascending: false }).limit(50),
      b.starts_at ? sb().rpc('svc_calendar', { p_from: bkkDate(b.starts_at), p_to: bkkDate(b.starts_at) }) : Promise.resolve({ data: [] })]);
    const checks = ck.data || [], audit = au.data || [], day = (cal.data || []).filter((e) => e.room_id && e.room_id === b.room_id);
    const svc = S.services.filter((s) => s.booking_id === id);
    const blocking = checks.filter((c) => c.blocking).length, total = checks.length;
    const units = unitsOf(b);
    const mineReq = b.requester_id === me();
    const btns = [];
    if (mineReq && ['draft', 'needs_revision', 'info_requested', 'pending_review', 'ready_for_approval', 'approved'].includes(b.status)) btns.push(`<a class="btn blue" href="#/svc/edit/${esc(b.id)}">${icon('pencil', 'i16')}แก้ไข${['draft', 'needs_revision', 'info_requested'].includes(b.status) ? ' / ส่ง' : ''}</a>`);
    if (canDecide(b) && ['pending_review', 'ready_for_approval'].includes(b.status)) {
      btns.push(`<button class="btn green" data-d="approve" ${b.status === 'ready_for_approval' ? '' : 'disabled title="ยังไม่ผ่านด่านตรวจก่อนอนุมัติ"'}>${icon('stamp', 'i16')}อนุมัติ</button>`,
        `<button class="btn accent" data-d="reject">${icon('x', 'i16')}ไม่อนุมัติ</button>`, `<button class="btn amber" data-d="revise">${icon('undo-2', 'i16')}ส่งกลับแก้ไข</button>`,
        `<button class="btn blue" data-d="info">${icon('message-circle-question', 'i16')}ขอข้อมูลเพิ่มเติม</button>`);
      if (svc.length) btns.push(`<button class="btn secondary" data-d="modify">${icon('sliders-horizontal', 'i16')}เปลี่ยนเงื่อนไขบริการ</button>`);
      if (has('override') && blocking) btns.push(`<button class="btn secondary" data-d="override">${icon('shield-alert', 'i16')}อนุมัติแบบข้อยกเว้น…</button>`);
    }
    if ((mineReq || isAdmin()) && !['done', 'rejected', 'cancelled'].includes(b.status)) btns.push(`<button class="btn ghost" data-d="cancel">${icon('ban', 'i16')}ยกเลิกคำขอ</button>`);
    // a small day bar of the room: setup / event / teardown, and other events of that room
    const bar = (() => {
      if (!b.room_id || !b.starts_at) return '';
      const h0 = 6, h1 = 21, x = (iso) => { const d = new Date(iso); const h = Number(bkkTime(iso).slice(0, 2)) + d.getUTCMinutes() / 60; return Math.max(0, Math.min(100, ((h - h0) / (h1 - h0)) * 100)); };
      const seg = (a, z, cls, lbl) => `<span class="svc-seg ${cls}" style="left:${x(a)}%;width:${Math.max(1, x(z) - x(a))}%" title="${esc(lbl)}">${esc(lbl)}</span>`;
      const sp = (e) => [e.span_from, e.span_to];
      const self = day.find((e) => e.id === b.id) || { span_from: new Date(new Date(b.starts_at) - b.setup_min * 6e4).toISOString(), span_to: new Date(new Date(b.ends_at).getTime() + b.teardown_min * 6e4).toISOString() };
      return `<div class="svc-bar">${[8, 12, 16, 20].map((h) => `<span class="svc-h" style="left:${((h - h0) / (h1 - h0)) * 100}%">${h}:00</span>`).join('')}
        ${seg(...sp(self), 'pre', 'จัด/เก็บ')}${seg(b.starts_at, b.ends_at, 'me', 'กิจกรรมนี้')}
        ${day.filter((e) => e.id !== b.id).map((e) => seg(...sp(e), e.status === 'approved' ? 'oth' : 'tent', e.title)).join('')}</div>
        <p class="muted small">น้ำเงิน = กิจกรรมนี้ · ฟ้าอ่อน = เวลาจัด/เก็บ · แดง = อนุมัติแล้ว (ทับไม่ได้) · ส้ม = รออนุมัติ</p>`;
    })();
    const reviewRows = units.map((u) => { const r = reviewOf(b, u); const can = (myUnits().includes(u) || isAdmin()) && ['pending_review', 'ready_for_approval'].includes(b.status);
      return `<tr><td>${esc(S.units[u] || u)}</td><td>${r ? badge(READY, r.readiness) : '<span class="badge b-warning">รอความเห็น</span>'}</td>
        <td>${r ? `${esc(r.staff_needed)} คน${r.prep_min != null ? ` · ${esc(r.prep_min)} นาที` : ''}` : '-'}</td><td>${r ? esc(r.note || '') + `<div class="muted small">${esc(r.by_name || '')}</div>` : ''}</td>
        <td>${can ? `<button class="btn ${r ? 'secondary' : 'primary'} sm" data-rv="${esc(u)}">${icon('clipboard-check', 'i16')}${r ? 'แก้ความเห็น' : 'ให้ความเห็น'}</button>` : ''}</td></tr>`; }).join('');
    const kv = (k, val) => (val ? `<div>${esc(k)}</div><div>${val}</div>` : '');
    T().setPage(b.doc_no || 'ร่างคำขอ', `<div class="page-head acts-only"><div class="actions" style="flex-wrap:wrap">${btns.join('')}</div></div>
      ${b.message && ['needs_revision', 'info_requested', 'pending_review'].includes(b.status) ? `<div class="notice warn">${icon('message-square', 'i16')}<span><b>ข้อความจากผู้อนุมัติ:</b> ${esc(b.message)}</span></div>` : ''}
      <div class="card"><div class="card-head"><h3>${icon('calendar-check')} ${esc(b.title)}</h3>${badge(ST, b.status)}</div><div class="card-body"><div class="rp-kv">
        ${kv('เลขที่', esc(b.doc_no || 'ร่าง (ยังไม่ส่ง)'))}${kv('วันเวลา', esc(when(b)) + (b.room_id ? ` <span class="muted small">(จัด ${esc(b.setup_min)} · เก็บ ${esc(b.teardown_min)} นาที)</span>` : ''))}
        ${kv('สถานที่', esc(roomName(b)))}${kv('ผู้เข้าร่วม', esc(b.attendees ? b.attendees + ' คน' : ''))}
        ${kv('ผู้จอง', esc([b.requester_name, b.unit_name].filter(Boolean).join(' · ')))}${kv('โทร', b.phone ? `<a href="tel:${esc(b.phone)}">${esc(b.phone)}</a>` : '')}
        ${kv('บริการเสริม', svc.map((s) => esc(`${(S.kinds[s.kind] || {}).label || s.kind} × ${s.qty}${s.detail ? ' · ' + s.detail : ''}`)).join('<br>'))}
        ${kv('ผังการจัดโต๊ะ', b.layout_file ? `<button type="button" class="btn secondary sm" id="sv-layout">${icon('file-text', 'i16')}${esc(b.layout_name || 'เปิดไฟล์ผัง')}</button>` : '')}
        ${kv('รายละเอียด', esc(b.detail || ''))}${kv('หมายเหตุ', esc(b.note || ''))}
        ${kv('ผลการพิจารณา', b.decided_at ? `${esc(b.status === 'rejected' ? 'ไม่อนุมัติ' : 'อนุมัติ')} โดย ${esc(b.decided_name)} · ${fmt(b.decided_at)}${b.override ? ' <span class="badge b-warning">ข้อยกเว้น</span>' : ''}${b.decision_note ? '<br>' + esc(b.decision_note) : ''}` : '')}
        ${kv('ยกเลิก', esc(b.status === 'cancelled' ? b.cancel_note || 'ผู้จองยกเลิก' : ''))}
      </div></div></div>
      ${b.status !== 'draft' ? `<div class="grid g2 svc-two">
        <div class="card"><div class="card-head"><h3>${icon('shield-check')} ด่านตรวจก่อนอนุมัติ</h3><span class="badge ${blocking ? 'b-danger' : 'b-success'}">${blocking ? `ปัญหาบังคับ ${blocking}` : 'ผ่านครบ'}</span></div>
          <div class="card-body"><div class="svc-meter"><i style="width:${total ? Math.round(((total - blocking) / total) * 100) : 0}%"></i></div>
          <div class="tbl-wrap"><table class="tbl" data-no-page><thead><tr><th>รายการ</th><th>ผล</th><th>รายละเอียด / ทางเลือก</th></tr></thead><tbody>
          ${checks.map((c) => `<tr><td>${esc(c.label)}${c.blocking ? ' <span class="badge b-danger">บังคับ</span>' : ''}</td><td>${badge(RES, c.result)}</td>
            <td>${esc(c.detail || '')}${Array.isArray(c.alternatives) && c.alternatives.length ? `<div class="muted small">ทางเลือก: ${c.alternatives.map((a) => esc(a.name ? a.name + (a.capacity ? ` (${a.capacity} คน)` : '') : (S.cats.find((t) => t.id === a.cat) || {}).name + ' ' + a.qty)).join(' · ')}</div>` : ''}</td></tr>`).join('')}
          </tbody></table></div></div></div>
        <div class="card"><div class="card-head"><h3>${icon('door-open')} ห้องวันนั้น</h3></div><div class="card-body">${bar || '<p class="muted">สถานที่นอกระบบ ไม่มีปฏิทินห้อง</p>'}</div></div>
      </div>
      <div class="card"><div class="card-head"><h3>${icon('users')} ความเห็นฝ่าย (ครั้งที่ ${esc(b.check_version)})</h3></div><div class="card-body">
        ${units.length ? `<div class="tbl-wrap"><table class="tbl" data-no-page><thead><tr><th>ฝ่าย</th><th>ความพร้อม</th><th>คน / เวลาเตรียม</th><th>ความเห็น</th><th></th></tr></thead><tbody>${reviewRows}</tbody></table></div>` : '<p class="muted">ไม่มีฝ่ายที่ต้องให้ความเห็น</p>'}
      </div></div>` : '<div class="notice info">ร่างนี้ยังไม่ได้ส่ง กด "แก้ไข / ส่ง" เพื่อส่งให้ฝ่ายต่างๆ ตรวจ</div>'}
      <div class="card"><div class="card-head"><h3>${icon('history')} ประวัติ</h3></div><div class="card-body"><ul class="rp-log">
        ${audit.map((a) => `<li><b>${esc(ACT[a.action] || a.action)}</b>${a.override ? ' <span class="badge b-warning">ข้อยกเว้น</span>' : ''} · ${esc(a.actor_name || '')} · <span class="muted small">${fmt(a.at)}</span>${a.reason ? `<div class="muted">${esc(a.reason)}</div>` : ''}</li>`).join('')}</ul></div></div>`);
    document.querySelectorAll('[data-d]').forEach((x) => x.addEventListener('click', () => decide(b, x.dataset.d, svc)));
    const lb = document.querySelector('#sv-layout'); if (lb) lb.addEventListener('click', () => openLayout(b));
    document.querySelectorAll('[data-rv]').forEach((x) => x.addEventListener('click', () => review(b, x.dataset.rv)));
  }
  const fmt = (iso) => UI.fmtDate(iso, true);
  const ACT = { create: 'สร้างร่าง', submit: 'ส่งคำขอ', edit: 'แก้ไข', edit_key: 'แก้ข้อมูลสำคัญ (ตรวจใหม่)', review: 'ฝ่ายให้ความเห็น', gate_pass: 'ผ่านด่านตรวจ · เสนออนุมัติ', gate_fail: 'ผลตรวจเปลี่ยน · กลับไปรอตรวจ',
    approve: 'อนุมัติ', reject: 'ไม่อนุมัติ', revise: 'ส่งกลับแก้ไข', info: 'ขอข้อมูลเพิ่มเติม', modify: 'เปลี่ยนเงื่อนไขบริการ', cancel: 'ยกเลิก' };

  function review(b, u) {
    const r = reviewOf(b, u) || {}, a = r.answers || {};
    UI.dialog({ title: `ความเห็น ${S.units[u] || u} · ${b.doc_no}`, submitLabel: 'บันทึกความเห็น', size: 'lg',
      body: `<div class="form-grid"><div class="field full"><label>ความพร้อม <span class="req">*</span></label><div class="chips">${Object.entries(READY).map(([k, l]) => `<label class="chip"><input type="radio" name="readiness" value="${k}" ${r.readiness === k ? 'checked' : ''} required> ${esc(l[0])}</label>`).join('')}</div></div>
        <div class="field full"><label>รายการตรวจก่อนอนุมัติ</label>${(CHK[u] || []).map(([k, l]) => `<label class="chip" style="margin:3px 4px 3px 0"><input type="checkbox" name="a_${k}" ${a[k] ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div>
        <div class="field"><label>เจ้าหน้าที่ที่ต้องใช้ (คน)</label><input class="input" type="number" min="0" max="100" name="staff_needed" value="${esc(r.staff_needed ?? 0)}"></div>
        <div class="field"><label>เวลาเตรียม (นาที)</label><input class="input" type="number" min="0" max="600" name="prep_min" value="${esc(r.prep_min ?? '')}"></div>
        ${u === 'room' ? `<div class="field"><label>เวลาจัดสถานที่ก่อนงาน (นาที)</label><input class="input" type="number" min="0" max="600" name="setup_min" value="${esc(b.setup_min)}"></div>
          <div class="field"><label>เวลาเก็บหลังงาน (นาที)</label><input class="input" type="number" min="0" max="600" name="teardown_min" value="${esc(b.teardown_min)}"></div>` : ''}
        <div class="field full"><label>ความเห็น / เงื่อนไข / ความเสี่ยง (บังคับถ้าไม่ "พร้อม")</label><textarea class="input" name="note" rows="3" maxlength="1000">${esc(r.note || '')}</textarea></div></div>`,
      onSubmit: async (v) => {
        const answers = Object.fromEntries((CHK[u] || []).map(([k]) => [k, v['a_' + k] === 'on']));
        await rpc('svc_review', { p_id: b.id, p_unit: u, p: { readiness: v.readiness, staff_needed: v.staff_needed || '0', prep_min: v.prep_min || '', note: v.note, answers, setup_min: v.setup_min || '', teardown_min: v.teardown_min || '' } });
        UI.toast('บันทึกความเห็นแล้ว', 'success'); await S.one(b.id); detail(b.id);
      } });
  }

  function decide(b, a, svc) {
    const go = async (fn, args, msg) => { await rpc(fn, args); UI.toast(msg, 'success'); await S.one(b.id); detail(b.id); };
    if (a === 'approve') return UI.confirm(`อนุมัติ ${b.doc_no} · ${b.title}? ระบบตรวจซ้ำอีกครั้งก่อนบันทึก`, { title: 'อนุมัติคำขอ', ok: 'อนุมัติ', run: () => go('svc_decide', { p_id: b.id, p_action: 'approve', p: {} }, 'อนุมัติแล้ว') });
    if (a === 'cancel') {
      const own = b.requester_id === me();
      return UI.dialog({ title: 'ยกเลิกคำขอ ' + (b.doc_no || ''), submitLabel: 'ยกเลิกคำขอ', submitClass: 'accent', cancelLabel: 'ปิด',
        body: `<p class="muted">${b.status === 'approved' ? 'คำขอนี้อนุมัติแล้ว ระบบจะแจ้งทุกฝ่ายที่เกี่ยวข้อง' : ''}</p><div class="field full"><label>เหตุผล ${own ? '(ไม่บังคับ)' : '<span class="req">*</span>'}</label><textarea class="input" name="note" rows="3" maxlength="1000" ${own ? '' : 'required minlength="3"'}></textarea></div>`,
        onSubmit: (v) => go('svc_cancel', { p_id: b.id, p_note: v.note }, 'ยกเลิกแล้ว') });
    }
    if (a === 'modify') {
      return UI.dialog({ title: 'เปลี่ยนเงื่อนไขบริการ ' + b.doc_no, submitLabel: 'บันทึกและให้ตรวจใหม่',
        body: `<p class="muted small">แก้จำนวน (0 = ตัดบริการนั้นออก) ผู้จองและฝ่ายได้รับแจ้ง และต้องตรวจใหม่</p>${svc.map((s) => `<div class="field"><label>${esc((S.kinds[s.kind] || {}).label || s.kind)}</label><input class="input" type="number" min="0" max="1000" name="q_${esc(s.kind)}" value="${esc(s.qty)}"></div>`).join('')}
          <div class="field full"><label>เหตุผล <span class="req">*</span></label><textarea class="input" name="reason" rows="2" maxlength="1000" required minlength="3"></textarea></div>`,
        onSubmit: (v) => go('svc_decide', { p_id: b.id, p_action: 'modify', p: { reason: v.reason, services: svc.map((s) => ({ kind: s.kind, qty: String(v['q_' + s.kind] ?? s.qty) })) } }, 'เปลี่ยนเงื่อนไขแล้ว') });
    }
    const L = { reject: ['ไม่อนุมัติ', 'เหตุผลที่ไม่อนุมัติ', 'accent', 3], revise: ['ส่งกลับแก้ไข', 'สิ่งที่ต้องแก้', 'primary', 3], info: ['ขอข้อมูลเพิ่มเติม', 'ข้อมูลที่ต้องการ', 'primary', 3],
      override: ['อนุมัติแบบข้อยกเว้น', 'เหตุผลที่อนุมัติทั้งที่ยังมีปัญหาบังคับ (บันทึกในประวัติถาวร)', 'accent', 10] }[a];
    UI.dialog({ title: `${L[0]} ${b.doc_no}`, submitLabel: L[0], submitClass: L[2],
      body: `<div class="field full"><label>${esc(L[1])} <span class="req">*</span></label><textarea class="input" name="reason" rows="3" maxlength="1000" required minlength="${L[3]}"></textarea></div>`,
      onSubmit: (v) => go('svc_decide', a === 'override' ? { p_id: b.id, p_action: 'approve', p: { override: true, reason: v.reason } } : { p_id: b.id, p_action: a, p: { reason: v.reason } }, 'บันทึกแล้ว') });
  }

  /* ---- calendar: one week, rooms × days ---- */
  async function calendar(q) {
    const base = q.get('w') ? new Date(q.get('w') + 'T00:00:00') : new Date();
    const mon = new Date(base); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
    const days = [...Array(7)].map((_, i) => { const d = new Date(mon); d.setDate(d.getDate() + i); return d; });
    const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const { data, error } = await sb().rpc('svc_calendar', { p_from: ymd(days[0]), p_to: ymd(days[6]) });
    const ev = error ? [] : data || [];
    const rooms = S.rooms.filter((r) => r.active);
    const shift = (n) => { const d = new Date(mon); d.setDate(d.getDate() + n); return ymd(d); };
    const cell = (room, d) => ev.filter((e) => e.room_id === room.id && bkkDate(e.starts_at) === ymd(d)).map((e) => `<a class="svc-ev ${e.status === 'approved' ? 'ok' : 'wait'}${e.mine ? ' mine' : ''}" href="${e.mine || approver() ? '#/svc/r/' + esc(e.id) : '#/svc/cal'}" title="${esc(e.title)}">${esc(bkkTime(e.starts_at))} ${esc(e.title)}</a>`).join('');
    const other = ev.filter((e) => !e.room_id);
    T().setPage('ปฏิทินห้อง', `<div class="page-head acts-only"><div class="actions"><a class="btn secondary" href="#/svc/cal?w=${shift(-7)}">${icon('chevron-left', 'i16')}สัปดาห์ก่อน</a>
        <a class="btn secondary" href="#/svc/cal">สัปดาห์นี้</a><a class="btn secondary" href="#/svc/cal?w=${shift(7)}">สัปดาห์ถัดไป${icon('chevron-right', 'i16')}</a><a class="btn primary" href="#/svc/new">${icon('plus')}จองห้องประชุม</a></div></div>
      ${error ? `<div class="notice warn">${esc(error.message)}</div>` : ''}
      <div class="card"><div class="card-head"><h3>${esc(days[0].toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }))} – ${esc(days[6].toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }))}</h3></div><div class="card-body">
        <div class="tbl-wrap"><table class="tbl svc-cal" data-no-page><thead><tr><th>สถานที่</th>${days.map((d) => `<th>${esc(d.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric' }))}</th>`).join('')}</tr></thead>
        <tbody>${rooms.map((r) => `<tr><td><b>${esc(r.name)}</b>${r.capacity ? `<div class="muted small">${esc(r.capacity)} คน</div>` : ''}</td>${days.map((d) => `<td>${cell(r, d)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <p class="muted small">น้ำเงิน = อนุมัติแล้ว · ส้ม = รอตรวจ/รออนุมัติ (จองไว้ชั่วคราว) · แสดงเฉพาะชื่อกิจกรรมและเวลา${other.length ? ` · สถานที่นอกระบบสัปดาห์นี้ ${other.length} รายการ` : ''}</p></div></div>`);
  }

  /* ---- admin: rooms, equipment, people, rules ---- */
  async function admin(q) {
    const tab = eqOnly() ? 'equipment' : q.get('tab') || 'rooms';
    const tabs = `<div class="tabs">${(eqOnly() ? [['equipment', 'อุปกรณ์ที่ให้ยืม']] : [['rooms', 'ห้อง/สถานที่'], ['equipment', 'อุปกรณ์'], ['people', 'ผู้รับผิดชอบ'], ['rules', 'เงื่อนไขการจอง']]).map(([k, l]) => `<button type="button" class="tab ${tab === k ? 'active' : ''}" data-href="#/svc/admin?tab=${k}">${esc(l)}</button>`).join('')}</div>`;
    let html = '';
    if (tab === 'rooms') {
      html = `<div class="card"><div class="card-head"><h3>ห้อง / สถานที่ที่จองได้</h3><button class="btn primary sm" data-room="">${icon('plus', 'i16')}เพิ่ม</button></div><div class="card-body"><div class="tbl-wrap"><table class="tbl" data-no-page>
        <thead><tr><th>ชื่อ</th><th>ความจุ</th><th>จัด/เก็บ (นาที)</th><th>เวลาเปิด</th><th>ตารางสอน</th><th>สถานะ</th><th></th></tr></thead><tbody>
        ${S.rooms.map((r) => `<tr><td>${esc(r.name)}<div class="muted small">${esc(r.code)}</div></td><td>${r.capacity ? esc(r.capacity) : '<span class="badge b-warning">ยังไม่กำหนด</span>'}</td><td>${esc(r.setup_min)} / ${esc(r.teardown_min)}</td>
          <td>${esc(String(r.open_from).slice(0, 5))}–${esc(String(r.open_to).slice(0, 5))}</td><td>${esc(r.tt_place || '-')}</td><td>${r.active ? '<span class="badge b-success">เปิด</span>' : '<span class="badge b-neutral">ปิด</span>'}</td>
          <td><button class="btn secondary sm" data-room="${esc(r.id)}">${icon('pencil', 'i16')}แก้ไข</button></td></tr>`).join('')}</tbody></table></div>
        <p class="muted small">"ตารางสอน" = ชื่อสถานที่ในตารางสอน (เช่น โดม) ถ้าใส่ ระบบจะตรวจชนกับคาบเรียนให้</p></div></div>`;
    } else if (tab === 'equipment') {
      const { data } = await sb().from('svc_equipment').select('*').order('cat_id'); S.equipment = data || [];
      html = `<div class="card"><div class="card-head"><h3>อุปกรณ์ที่ให้ยืม (ไม่เกี่ยวกับคลังพัสดุ)</h3><button class="btn primary sm" data-eq="">${icon('plus', 'i16')}เพิ่ม</button></div><div class="card-body"><div class="tbl-wrap"><table class="tbl" data-no-page>
        <thead><tr><th>หมวด</th><th>ชื่อ</th><th>ทั้งหมด</th><th>ซ่อม/งดใช้</th><th>สถานะ</th><th></th></tr></thead><tbody>
        ${S.equipment.map((e) => `<tr><td>${esc((S.cats.find((c) => c.id === e.cat_id) || {}).name || e.cat_id)}</td><td>${esc(e.name)}</td><td>${esc(e.total_qty)}</td><td>${esc(e.out_qty)}</td>
          <td>${e.active ? '<span class="badge b-success">ใช้งาน</span>' : '<span class="badge b-neutral">ปิด</span>'}</td><td><button class="btn secondary sm" data-eq="${esc(e.id)}">${icon('pencil', 'i16')}แก้ไข</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">ยังไม่มีรายการ (คำขอที่ใช้อุปกรณ์จะขึ้น "รอตรวจสอบ" ให้งานโสตฯ ยืนยันเอง)</td></tr>'}</tbody></table></div></div></div>`;
    } else if (tab === 'people') {
      const [{ data: people }, { data: roles }] = await Promise.all([sb().rpc('repair_staff_list'), sb().from('svc_roles').select('user_id,unit,role')]);
      const by = new Map(); (roles || []).forEach((r) => { if (!by.has(r.user_id)) by.set(r.user_id, []); by.get(r.user_id).push(r); });
      const label = (r) => (r.role === 'approver' ? 'ผู้อนุมัติ' : r.role === 'override' ? 'อนุมัติข้อยกเว้น' : `${S.units[r.unit] || r.unit} (${r.role === 'lead' ? 'หัวหน้า' : 'เจ้าหน้าที่'})`);
      html = `<div class="card"><div class="card-head"><h3>ผู้รับผิดชอบแต่ละฝ่าย และผู้อนุมัติ</h3></div><div class="card-body">
        <div class="field" style="max-width:420px"><label>ค้นหาบุคลากร</label><input class="input" id="sp-q" placeholder="ชื่อหรืออีเมล"></div>
        <div class="tbl-wrap"><table class="tbl" id="sp-t"><thead><tr><th>ชื่อ</th><th>สิทธิ์จองห้องประชุม</th><th></th></tr></thead><tbody>
        ${(people || []).map((p) => `<tr data-n="${esc(((p.name || '') + ' ' + (p.email || '')).toLowerCase())}"><td>${esc(p.name || p.email)}<div class="muted small">${esc(p.email || '')}</div></td>
          <td>${(by.get(p.id) || []).map((r) => `<span class="badge b-info">${esc(label(r))}</span>`).join(' ') || '<span class="muted">-</span>'}</td>
          <td><button class="btn secondary sm" data-pp="${esc(p.id)}">${icon('pencil', 'i16')}ตั้งสิทธิ์</button></td></tr>`).join('')}</tbody></table></div></div></div>`;
      S._people = { people: people || [], by };
    } else {
      html = `<form class="card" id="sr"><div class="card-head"><h3>เงื่อนไขการจอง</h3></div><div class="card-body form-grid">
        <div class="field"><label>จองล่วงหน้าอย่างน้อย (วัน)</label><input class="input" type="number" min="0" max="365" name="min_days_ahead" value="${esc(S.rules.min_days_ahead)}"></div>
        <div class="field"><label>จองล่วงหน้ามากสุด (วัน)</label><input class="input" type="number" min="1" max="365" name="max_days_ahead" value="${esc(S.rules.max_days_ahead)}"></div>
        <div class="field"><label>งานเล็ก (ห้องอย่างเดียว ไม่มีบริการเสริม) ไม่เกิน (คน)</label><input class="input" type="number" min="1" max="5000" name="small_max_people" value="${esc(S.rules.small_max_people)}"><span class="help">งานเล็กให้หัวหน้างานห้องประชุมอนุมัติได้</span></div>
        <div class="actions full" style="justify-content:flex-end"><button class="btn primary" type="submit">${icon('save', 'i16')}บันทึก</button></div></div></form>`;
    }
    T().setPage('ตั้งค่าห้องประชุม', `<div class="page-head acts-only"><div class="actions"><a class="btn secondary" href="#/svc">${icon('arrow-left', 'i16')}กลับ</a></div></div>${tabs}${html}`);
    document.querySelectorAll('[data-room]').forEach((x) => x.addEventListener('click', () => roomDialog(S.rooms.find((r) => r.id === x.dataset.room))));
    document.querySelectorAll('[data-eq]').forEach((x) => x.addEventListener('click', () => eqDialog(S.equipment.find((e) => e.id === x.dataset.eq))));
    document.querySelectorAll('[data-pp]').forEach((x) => x.addEventListener('click', () => roleDialog(x.dataset.pp)));
    const qn = document.querySelector('#sp-q'); if (qn) qn.addEventListener('input', () => { const s = qn.value.trim().toLowerCase(); document.querySelectorAll('#sp-t tbody tr').forEach((tr) => { tr.hidden = s && !tr.dataset.n.includes(s); }); });
    const sr = document.querySelector('#sr'); if (sr) sr.addEventListener('submit', async (e) => { e.preventDefault(); try { await rpc('svc_admin_rules', { p: Object.fromEntries(new FormData(sr)) }); await S.init(); UI.toast('บันทึกแล้ว', 'success'); } catch (er) { UI.toast(er.message, 'error'); } });
  }
  const reAdmin = async (tab) => { await S.init(); admin(new URLSearchParams('tab=' + tab)); };
  function roomDialog(r) {
    r = r || { active: true, setup_min: 60, teardown_min: 30, open_from: '07:00', open_to: '20:00' };
    UI.dialog({ title: r.id ? 'แก้ไข ' + r.name : 'เพิ่มห้อง / สถานที่', submitLabel: 'บันทึก',
      body: `<div class="form-grid"><div class="field"><label>รหัส (A-Z ตัวเลข)</label><input class="input" name="code" required pattern="[A-Za-z0-9_-]{2,20}" value="${esc(r.code || '')}"></div>
        <div class="field"><label>ชื่อ</label><input class="input" name="name" required maxlength="100" value="${esc(r.name || '')}"></div>
        <div class="field"><label>ความจุ (คน)</label><input class="input" type="number" min="1" max="20000" name="capacity" value="${esc(r.capacity ?? '')}"></div>
        <div class="field"><label>อาคาร</label><input class="input" name="building" maxlength="100" value="${esc(r.building || '')}"></div>
        <div class="field"><label>เวลาจัดก่อนงาน (นาที)</label><input class="input" type="number" min="0" max="600" name="setup_min" value="${esc(r.setup_min)}"></div>
        <div class="field"><label>เวลาเก็บหลังงาน (นาที)</label><input class="input" type="number" min="0" max="600" name="teardown_min" value="${esc(r.teardown_min)}"></div>
        <div class="field"><label>เปิด</label><input class="input" type="time" name="open_from" value="${esc(String(r.open_from).slice(0, 5))}"></div>
        <div class="field"><label>ปิด</label><input class="input" type="time" name="open_to" value="${esc(String(r.open_to).slice(0, 5))}"></div>
        <div class="field"><label>ชื่อในตารางสอน (ถ้าใช้สอนด้วย)</label><input class="input" name="tt_place" maxlength="40" value="${esc(r.tt_place || '')}" placeholder="เช่น โดม"></div>
        <div class="field"><label>ลำดับ</label><input class="input" type="number" name="sort" value="${esc(r.sort ?? 0)}"></div>
        <div class="field full"><label class="chip"><input type="checkbox" name="active" ${r.active ? 'checked' : ''}> เปิดให้จอง</label></div>
        <div class="field full"><label>หมายเหตุ</label><input class="input" name="note" maxlength="500" value="${esc(r.note || '')}"></div></div>`,
      onSubmit: async (v) => { await rpc('svc_admin_room', { p: { ...v, id: r.id || '', active: v.active === 'on' } }); UI.toast('บันทึกแล้ว', 'success'); reAdmin('rooms'); } });
  }
  function eqDialog(e) {
    e = e || { active: true, total_qty: 1, out_qty: 0, cat_id: (S.cats[0] || {}).id };
    UI.dialog({ title: e.id ? 'แก้ไข ' + e.name : 'เพิ่มอุปกรณ์', submitLabel: 'บันทึก',
      body: `<div class="form-grid"><div class="field"><label>หมวด</label><select class="select" name="cat_id">${S.cats.map((c) => `<option value="${esc(c.id)}" ${c.id === e.cat_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
        <div class="field"><label>ชื่อ / รุ่น</label><input class="input" name="name" required maxlength="100" value="${esc(e.name || '')}"></div>
        <div class="field"><label>จำนวนทั้งหมด</label><input class="input" type="number" min="0" max="1000" name="total_qty" required value="${esc(e.total_qty)}"></div>
        <div class="field"><label>ซ่อม / งดใช้</label><input class="input" type="number" min="0" max="1000" name="out_qty" value="${esc(e.out_qty)}"></div>
        <div class="field full"><label class="chip"><input type="checkbox" name="active" ${e.active ? 'checked' : ''}> ใช้งาน</label></div>
        <div class="field full"><label>หมายเหตุ</label><input class="input" name="note" maxlength="500" value="${esc(e.note || '')}"></div></div>`,
      onSubmit: async (v) => { await rpc('svc_admin_equipment', { p: { ...v, id: e.id || '', active: v.active === 'on' } }); UI.toast('บันทึกแล้ว', 'success'); reAdmin('equipment'); } });
  }
  function roleDialog(uid) {
    const p = S._people.people.find((x) => x.id === uid), cur = S._people.by.get(uid) || [];
    const hasR = (unit, role) => cur.some((r) => r.unit === unit && r.role === role);
    UI.dialog({ title: 'สิทธิ์จองห้องประชุม · ' + (p.name || p.email), submitLabel: 'บันทึกสิทธิ์', size: 'lg',
      body: `<div class="tbl-wrap"><table class="tbl" data-no-page><thead><tr><th>ฝ่าย</th><th>เจ้าหน้าที่</th><th>หัวหน้า</th></tr></thead><tbody>
        ${Object.entries(S.units).map(([u, l]) => `<tr><td>${esc(l)}</td><td><input type="checkbox" name="s_${esc(u)}" ${hasR(u, 'staff') ? 'checked' : ''} aria-label="เจ้าหน้าที่ ${esc(l)}"></td><td><input type="checkbox" name="l_${esc(u)}" ${hasR(u, 'lead') ? 'checked' : ''} aria-label="หัวหน้า ${esc(l)}"></td></tr>`).join('')}</tbody></table></div>
        <label class="chip" style="margin-top:10px"><input type="checkbox" name="approver" ${hasR('*', 'approver') ? 'checked' : ''}> ผู้อนุมัติ</label>
        <label class="chip" style="margin-top:10px"><input type="checkbox" name="override" ${hasR('*', 'override') ? 'checked' : ''}> อนุมัติแบบข้อยกเว้นได้</label>`,
      onSubmit: async (v) => {
        const roles = [];
        Object.keys(S.units).forEach((u) => { if (v['s_' + u] === 'on') roles.push({ unit: u, role: 'staff' }); if (v['l_' + u] === 'on') roles.push({ unit: u, role: 'lead' }); });
        if (v.approver === 'on') roles.push({ unit: '*', role: 'approver' }); if (v.override === 'on') roles.push({ unit: '*', role: 'override' });
        await rpc('svc_admin_roles', { p_user: uid, p_roles: roles }); UI.toast('บันทึกสิทธิ์แล้ว', 'success'); reAdmin('people');
      } });
  }
})();
