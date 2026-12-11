/* THK-Repair: sign-in (shared with Student Life), data, pages, actions.
   The database decides every right (RLS + repair_save / repair_action); buttons here are only for looks. */
(function () {
  const { esc, icon, fmtDate } = UI;

  /* ---- sign-in: the same storage as Student Life, so a person signed in there is signed in here (same github.io origin) ---- */
  const ls = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* */ } } };
  const ss = { get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* */ } } };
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
    sb, profile: null, roles: new Set(), list: [], people: [], items: [],
    user() { return this.profile; },
    // THK-Repair admins are its own (repair_roles 'admin'), apart from Student Life admins (owner, 8 Dec 2026); an admin counts as every role
    isAdmin() { return this.roles.has('admin'); },
    has(r) { return this.isAdmin() || this.roles.has(r); },
    // หัวหน้าอาคาร/งาน (bhead) only signs จัดซื้อ-จ้าง: not staff of the repair / store pages
    staff() { return [...this.roles].some((r) => r !== 'bhead'); },
    keeper() { return this.has('storekeeper') || this.has('admin'); },
    /* คลังพัสดุ (phase 2): items are small (≤ 3,000 rows), moves are read per item / job / month only */
    async loadItems() {
      const { data, error } = await sb.from('inv_items').select('id,code,name,category,unit,place,note,min_qty,qty,avg_cost,active,updated_at').order('code').limit(3000);
      if (error) throw error;
      this.items = data || [];
    },
    async moves(f) {
      let q = sb.from('inv_moves').select('id,item_id,kind,qty,unit_cost,qty_after,request_id,ref,note,by_name,at').order('at', { ascending: false }).limit(f.limit || 3000);
      if (f.item) q = q.eq('item_id', f.item);
      if (f.request) q = q.eq('request_id', f.request);
      if (f.from) q = q.gte('at', f.from);
      if (f.to) q = q.lt('at', f.to);
      const { data, error } = await q;
      if (error) throw error;
      return data || [];
    },
    async invSave(p) { const { data, error } = await sb.rpc('inv_item_save', { p }); if (error) throw error; return data; },
    async invMove(p) { const { data, error } = await sb.rpc('inv_move', { p }); if (error) throw error; return data; },
    async invImport(rows) { const { data, error } = await sb.rpc('inv_import', { p_rows: rows }); if (error) throw error; return data; },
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
    // the 60 s refresh: only rows changed since the newest seen (updated_at is set by the tk_touch trigger), merged by id;
    // 2 minutes of overlap because a transaction stamps now() at its start, not at commit
    async loadNew() {
      const seen = this.list.reduce((m, x) => (x.updated_at && x.updated_at > m ? x.updated_at : m), '');
      if (!seen) return this.load();
      const since = new Date(new Date(seen).getTime() - 120000).toISOString();
      const { data, error } = await sb.from('repair_requests').select('*').gte('updated_at', since).order('updated_at', { ascending: false }).limit(500);
      if (error) throw error;
      if (!data || !data.length) return;
      const by = new Map(this.list.map((x) => [x.id, x]));
      data.forEach((x) => by.set(x.id, x));
      this.list = [...by.values()].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)).slice(0, 500);
    },
    // the person's own repair notices (public.notices: own rows only by RLS), the newest 15 of 30 days, for the bell
    notices: [],
    async loadNotices() {
      const TAGS = 'tag.like.repair%,tag.eq.inv-low,tag.like.svc%,tag.like.veh%';
      // the minute refresh asks only "anything newer than the newest I have?" (one id); the list is read again only when there is
      // (owner, 10 Dec 2026). The 30-day window still moves on: the full read runs at least once an hour.
      if (this.notices && this.notices.length && this.noticesAt && Date.now() - this.noticesAt < 3600000) {
        const { data, error } = await sb.from('notices').select('id').or(TAGS).gt('at', this.notices[0].at).limit(1);
        if (error) throw error;
        if (!data || !data.length) return;
      }
      this.noticesAt = Date.now();
      const since = new Date(Date.now() - 30 * 864e5).toISOString();
      const { data, error } = await sb.from('notices').select('id,title,body,url,tag,at').or('tag.like.repair%,tag.eq.inv-low,tag.like.svc%,tag.like.veh%')
        .gte('at', since).order('at', { ascending: false }).limit(15);
      if (error) throw error;
      this.notices = data || [];
    },
    // school-wide numbers + open queue for the home dashboard (repair_dashboard: counts and building / room only); null = not installed / failed
    dash: undefined,
    async loadDash() {
      const { data, error } = await sb.rpc('repair_dashboard');
      this.dash = error ? null : data;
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
    assigned: ['มอบหมายช่างแล้ว', 'b-info'], in_progress: ['กำลังดำเนินการ', 'b-navy'], waiting_procurement: ['จัดซื้อ-จ้าง', 'b-warning'],
    completed: ['ซ่อมเสร็จแล้ว', 'b-success'], cancelled: ['ยกเลิก', 'b-neutral'],
  };
  const URG = { normal: 'ปกติ', urgent: 'เร่งด่วน', emergency: 'ฉุกเฉิน' };
  /* the choices of the school's Google Form "แบบบันทึกแจ้งซ่อม งานอาคารสถานที่และงานสาธารณูปโภค" (owner, 8 Dec 2026) — edit here when they change */
  const HEADS = ['งานสาธารณูปโภค (ส่วนกลาง)', 'นายปวรุตม์ จันทวงศ์ (อ.1)', 'นางสาวศิรินันท์ ทัพสมุทร (อ.2)', 'นางสาวศศิรัศม์ รักชาติ (อ.3 ช.2-3)',
    'นางสาวกันยากร รัตนนันท์พงษ์ (อ.3 ช.4-6)', 'นายดนุพล ยิ้มมี (อ.5)', 'นางสาวธนภรณ์ แก้วเลื่อนมา (อ.6)', 'นายประวัติ นวมแสง (อ.7)',
    'นางสาวชัญญา จารุเนตร (อ.8 ช.1-2)', 'นางสาวสิรินทรา ช่วงชู (อ.8 ช.3-4)', 'นายกำพู อักษร (อ.9)', 'นางศรัญญา โม้ทอง (อ.ชค)', 'นายภาณุวัฒน์ พรหมทัศน์ (โรงฝึกงาน)'];
  const POSITIONS = ['ครู', 'ครูผู้ช่วย', 'ผู้บริหาร', 'บุคลากร'];
  const DEPTS = ['กลุ่มสาระการเรียนรู้วิทยาศาสตร์และเทคโนโลยี', 'กลุ่มสาระการเรียนรู้เทคโนโลยีคอมพิวเตอร์', 'กลุ่มสาระการเรียนรู้สังคมศึกษาฯ', 'กลุ่มสาระการเรียนรู้การงานอาชีพ',
    'กลุ่มสาระการเรียนรู้คณิตศาสตร์', 'กลุ่มสาระการเรียนรู้ภาษาไทย', 'กลุ่มสาระการเรียนรู้สุขศึกษาฯ', 'กลุ่มสาระการเรียนรู้ศิลปะ', 'กลุ่มสาระการเรียนรู้ภาษาต่างประเทศ',
    'กลุ่มสาระการเรียนรู้ภาษาต่างประเทศที่สอง', 'ฝ่ายบริหารงานวิชาการ', 'ฝ่ายบริหารงานบุคคล', 'ฝ่ายบริหารกิจการนักเรียน', 'ฝ่ายบริหารงานงบประมาณ', 'ฝ่ายบริหารงานทั่วไป',
    'สำนักงานอำนวยการ', 'กลุ่มงานสนับสนุน', 'งานห้องสมุด', 'งานพยาบาล', 'งานประชาสัมพันธ์'];
  const BUILDINGS = ['อาคาร 1', 'อาคาร 2', 'อาคาร 3', 'อาคาร 5', 'อาคาร 6', 'อาคาร 7', 'อาคาร 8', 'อาคาร 9', 'อาคารชั่วคราว', 'โรงฝึกงาน', 'นอกอาคารเรียน'];
  // printed on the form: the work head per type of job, and the deputy who approves (as on the school's paper form)
  // the work head of each type of job (owner, 8 Dec 2026): chosen automatically by the type, printed under "รายงานผล…"
  const WORK_HEAD = { AIR: ['นายศิวกร กตัญญูนุสรณ์', 'สาธารณูปโภค (เครื่องปรับอากาศ)'], ELEC: ['นายญาณกร วิชาชัย', 'สาธารณูปโภค (อุปกรณ์ไฟฟ้า)'],
    PLUMB: ['นายพิสิษฐ์ สมใจ', 'สาธารณูปโภค (น้ำและประปา)'], PLACE: ['นายสามารถ ทรงสุภาพ', 'สาธารณูปโภค (วัสดุอุปกรณ์)'] };
  // choosing a building head fills อาคาร (owner, 8 Dec 2026): the code in brackets names the building; the central team = outside the buildings
  const HEAD_BUILDING = (h) => {
    if (/ส่วนกลาง/.test(h)) return 'นอกอาคารเรียน';
    if (/โรงฝึกงาน/.test(h)) return 'โรงฝึกงาน';
    if (/\(อ\.ชค\)/.test(h)) return 'อาคารชั่วคราว';
    const m = String(h || '').match(/\(อ\.(\d)/);
    return m && BUILDINGS.includes('อาคาร ' + m[1]) ? 'อาคาร ' + m[1] : '';
  };
  const DEPUTY = ['นางสาวอรอนงค์ ครองพงษ์', 'รองผู้อำนวยการ กลุ่มบริหารทั่วไป'];
  // a <select> of a list; a saved value that is no longer in the list stays as its own option so nothing is lost
  const opts = (list, cur) => `<option value="">— เลือก —</option>${(cur && !list.includes(cur) ? [cur, ...list] : list).map((o) => `<option value="${esc(o)}" ${o === cur ? 'selected' : ''}>${esc(o)}</option>`).join('')}`;
  const RES = { fixed: 'ซ่อมเสร็จใช้งานได้', partial: 'ซ่อมได้บางส่วน', not_fixed: 'ซ่อมไม่ได้' };
  const PCLOSE = { fixed: 'ซ่อมเสร็จ', procured: 'จัดซื้อจัดจ้างเสร็จแล้ว' };
  const ACT = { draft: 'บันทึกร่าง', submit: 'ส่งคำร้อง', approve: 'อนุมัติ', reject: 'ไม่อนุมัติ', assign: 'มอบหมายช่าง', start: 'เริ่มดำเนินการ', wait: 'ส่งจัดซื้อ-จ้าง (ช่างภายในซ่อมไม่ได้)', resume: 'กลับมาซ่อมต่อ', proc_head_ok: 'หัวหน้าอาคาร/งาน เห็นชอบจัดซื้อ-จ้าง', proc_head_no: 'หัวหน้าอาคาร/งาน ไม่เห็นชอบจัดซื้อ-จ้าง', proc_record: 'บันทึกผลการดำเนินงาน (รอจัดซื้อ-จ้างเสร็จ)', proc_close: 'ปิดงานจัดซื้อ-จ้าง', done: 'บันทึกผลการซ่อม', cancel: 'ยกเลิก' };
  const badge = (s) => `<span class="badge ${(ST[s] || ['', 'b-neutral'])[1]}">${esc((ST[s] || [s])[0])}</span>`;
  const catText = (c) => (CAT[c] || [c])[0];
  const me = () => (Store.profile ? Store.profile.id : '');
  const pic = (p, attrs = 'alt="" loading="lazy"') => UI.picImg(BUCKET, p, attrs);
  const OPEN = ['pending_approval', 'approved', 'assigned', 'in_progress', 'waiting_procurement'];

  /* who should act now (for the bell, the cards and the "waits on me" lists) */
  // approvers may not approve their own request; a repair admin may (owner, 8 Dec 2026: "ผู้ดูแลระบบ มีสิทธิ์การอนุมัติงานได้ เหมือนกับ ผู้อนุมัติงาน")
  const canApprove = (x) => x.status === 'pending_approval' && Store.has('approver') && (x.requester_id !== me() || Store.isAdmin());
  // จัดซื้อ-จ้าง: the assigned technician could not fix it in-house; approvers / admins may move it too
  const procOk = (x) => x.assign_to === me() || Store.has('approver');
  // หัวหน้าอาคาร/งาน signs a จัดซื้อ-จ้าง (owner, 11 Dec 2026); the database decides (repair_head_can: the head named on the request, or any head when none matches)
  const nameKey = (v) => String(v || '').replace(/\(.*$/, '').replace(/^\s*(ว่าที่\s*ร\.?\s*ต\.?\s*(หญิง)?\s*|ดร\.\s*|นางสาว|นาง|นาย|น\.ส\.)/, '').replace(/[\s​]+/g, '');
  const canHead = (x) => x.status === 'waiting_procurement' && !x.proc_head_at && (Store.isAdmin() || (Store.roles.has('bhead')
    && (nameKey(Store.profile && Store.profile.name) === nameKey(x.building_head) || !['approver', 'technician', 'storekeeper'].some((r) => Store.roles.has(r)))));
  const waitsOnMe = (x) => canApprove(x) || canHead(x)
    || (x.status === 'approved' && (Store.has('approver') || Store.has('admin')))
    || (['assigned', 'in_progress'].includes(x.status) && x.assign_to === me()) || (x.status === 'waiting_procurement' && x.proc_head_ok === true && procOk(x));

  /* ---- shell ---- */
  const $ = (s, r = document) => r.querySelector(s);
  let route = '';
  // folded menu groups and the narrow (icons only) sidebar are remembered on this device
  const navFold = () => new Set(String(ls.get('tk-nav-fold') || '').split(',').filter(Boolean));
  function nav() {
    const is = (p) => route === p || route.startsWith(p + '?');
    const a = (href, ic, label) => `<a href="#/${href}" class="${is(href) ? 'active' : ''}" title="${esc(label)}">${icon(ic)}<span>${esc(label)}</span></a>`;
    // one folding group per service (owner, 8 Dec 2026: the sidebar folds, ready for room booking, vehicle requests and safety later)
    const fold = navFold();
    const grp = (id, ic, label, html) => (html ? `<div class="nav-grp${fold.has(id) ? ' folded' : ''}"><button type="button" class="nav-gh" data-fold="${id}" aria-expanded="${!fold.has(id)}" title="${esc(label)}">${icon(ic)}<span>${esc(label)}</span>${icon('chevron-down', 'i16 nav-chev')}</button><div class="nav-gb">${html}</div></div>` : '');
    const hb = $('.home-btn'); if (hb) { hb.classList.toggle('on', route === '' || route.startsWith('?')); if (hb.classList.contains('on')) hb.setAttribute('aria-current', 'page'); else hb.removeAttribute('aria-current'); }
    // the word "หน้าแรก" left the menu: the round home button in the top bar takes its place (owner, 10 Dec 2026)
    $('#nav').innerHTML = ''
      + grp('repair', 'wrench', 'แจ้งซ่อมอาคารสถานที่', a('board', 'layout-dashboard', 'ภาพรวมงานซ่อม') + a('new', 'square-pen', 'แจ้งซ่อม') + a('mine', 'list', 'คำร้องของฉัน')
        + (Store.staff() ? `${Store.has('approver') ? a('approve', 'stamp', 'รออนุมัติ') : ''}${Store.has('technician') ? a('work', 'hammer', 'งานของช่าง') : ''}${a('all', 'folder-open', 'ทุกรายการ')}` : ''))
      + grp('svc', 'calendar-check', 'จองห้องประชุม', a('svc', 'layout-dashboard', 'ภาพรวมห้องประชุม') + a('svc/new', 'calendar-plus', 'จองห้องประชุม') + a('svc/mine', 'list-checks', 'คำขอของฉัน')
        + (window.Svc && Svc.loaded && Svc.waiting().length ? a('svc/inbox', 'inbox', `รอฉันดำเนินการ (${Svc.waiting().length})`) : a('svc/inbox', 'inbox', 'รอฉันดำเนินการ'))
        + a('svc/cal', 'calendar-days', 'ปฏิทินรายสัปดาห์') + (Store.isAdmin() || (window.Svc && Svc.canSettings && Svc.canSettings()) ? a('svc/admin', 'settings-2', Store.isAdmin() ? 'ตั้งค่าห้องประชุม' : 'อุปกรณ์ที่ให้ยืม') : ''))
      + grp('veh', 'car', 'ขอใช้รถโรงเรียน', a('veh', 'layout-dashboard', 'คิวการใช้รถ') + a('veh/new', 'car-front', 'ขอใช้รถ') + a('veh/mine', 'list-checks', 'คำขอของฉัน')
        + a('veh/inbox', 'inbox', window.Veh && Veh.loaded && Veh.waiting().length ? `รอฉันดำเนินการ (${Veh.waiting().length})` : 'รอฉันดำเนินการ')
        + (window.Veh && Veh.loaded && (Store.isAdmin() || Veh.myRoles.includes('admin')) ? a('veh/admin', 'settings-2', 'ตั้งค่ารถ') : ''))
      + grp('store', 'package', 'คลังพัสดุ', Store.staff() ? a('inv', 'boxes', 'รายการพัสดุ') : '')
      + grp('rep', 'table-2', 'รายงานข้อมูล', Store.reportOk ? a('report?t=repair', 'clipboard-list', 'งานแจ้งซ่อม · งบประมาณ') + a('report?t=veh', 'car', 'การใช้รถ · เบี้ยเลี้ยง') + a('report?t=svc', 'calendar-range', 'ห้องประชุม · แผนบำรุงรักษา') : '')
      + grp('sys', 'settings', 'ระบบ', Store.isAdmin() ? a('sys', 'sliders-horizontal', 'จัดการระบบ') + a('roles', 'users', 'ผู้ใช้และสิทธิ์') : '');
    // phones: floating pill bar like the reference; the full menu stays behind "เมนู"
    const bn = $('#bnav');
    if (bn) {
      const on = (re) => (re.test(route) ? ' class="on" aria-current="page"' : '');
      // like the owner's phone picture (11 Dec 2026): หน้าแรก · ค้นหา · big round เมนู · แจ้งเตือน · ฉัน; the services sit in "แอปของฉัน" on the home page
      bn.innerHTML = `<a href="#/"${on(/^(\?|$)/)}>${icon('house')}<span>หน้าแรก</span></a><a href="#/search"${on(/^search/)}>${icon('search')}<span>ค้นหา</span></a>`
        + `<button type="button" class="bn-menu" data-action="toggle-nav" aria-label="เมนู">${icon('layout-grid')}<span>เมนู</span></button>`
        + `<button type="button" data-action="bell"><span class="bn-ic">${icon('bell')}<em class="bn-n"></em></span><span>แจ้งเตือน</span></button><a href="#/me"${on(/^me/)}>${icon('user-round')}<span>ฉัน</span></a>`;
    }
  }
  function setPage(title, html) {
    $('#page-title').textContent = title;
    $('#content').innerHTML = tkBanner() + html;
    nav(); bell(); UI.refreshIcons(); UI.hydratePhotos($('#content')); UI.paginate($('#content'));
    if (window.Push) Push.fillAll($('#content'));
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

  /* ---- home dashboard: the same for every role (owner, 8 Dec 2026; layout of the old "งานสาธารณูปโภค Utilities THK" board) ---- */
  const DCAT = [['AIR', 'งานเครื่องปรับอากาศ', 'snowflake', '#4285f4'], ['ELEC', 'งานอุปกรณ์ไฟฟ้า', 'zap', '#f4a14d'],
    ['PLUMB', 'งานน้ำและประปา', 'droplets', '#26b5c9'], ['PLACE', 'งานอาคารสถานที่', 'hammer', '#a57de0']];
  const QST = { in_progress: ['กำลังซ่อม', 'go'], waiting_procurement: ['จัดซื้อ-จ้าง', 'wait'], assigned: ['มอบหมายช่างแล้ว', 'next'], approved: ['อนุมัติแล้ว · รอช่าง', 'next'] };
  const URANK = { emergency: 0, urgent: 1, normal: 2 };
  const docKey = (d) => { const m = String(d || '').match(/(\d{4})-(\d+)$/); return m ? m[1] + m[2].padStart(6, '0') : String(d || ''); };
  const bOrder = (b) => { const i = BUILDINGS.indexOf(b); return i < 0 ? 99 : i; };

  /* ---- shared pieces (round 13, owner 10 Dec 2026): donut + KPI counters + month grid, used by ภาพรวมงานซ่อม, ภาพรวมห้องประชุม and คิวการใช้รถ ---- */
  const PAL = ['#4285f4', '#f4a14d', '#26b5c9', '#a57de0', '#34a853', '#ea4c89', '#7c8b99', '#f2c94c'];
  // segs = [[label, value, colour, extra text]]; big / small = the centre; foot = html (caller escapes)
  function donut(segs, big, small, foot = '') {
    const total = segs.reduce((s, x) => s + Number(x[1] || 0), 0);
    let acc = 0;
    const arcs = total ? segs.map(([, v, col]) => { const p = (Number(v || 0) / total) * 100; const s = p ? `<circle r="15.915" cx="21" cy="21" fill="none" stroke="${col}" stroke-width="7" stroke-dasharray="${p.toFixed(3)} ${(100 - p).toFixed(3)}" stroke-dashoffset="${(25 - acc).toFixed(3)}"></circle>` : ''; acc += p; return s; }).join('') : '';
    const legend = segs.map(([l, v, col, extra]) => `<div><i style="background:${col}"></i>${esc(l)} <b>${Number(v || 0).toLocaleString('th-TH')}</b>${total ? ` <span class="muted small">(${((Number(v || 0) / total) * 100).toFixed(1)}%)</span>` : ''}${extra ? ` <span class="muted small">· ${esc(extra)}</span>` : ''}</div>`).join('');
    return `<div class="dsh-pie"><div class="dsh-donut"><svg viewBox="0 0 42 42" aria-hidden="true"><circle r="15.915" cx="21" cy="21" fill="none" stroke="#e6eef0" stroke-width="7"></circle>${arcs}</svg><div><b>${esc(big)}</b><span>${esc(small)}</span></div></div><div class="dsh-pl">${legend}${foot}</div></div>`;
  }
  // a counter at the top right of a card head (owner, 10 Dec 2026: like the old board's "จำนวนงาน 1,458")
  const kpiHead = (label, n, sub = '') => `<div class="kpi-h"><span>${esc(label)}${sub ? ' · ' + esc(sub) : ''}</span><strong>${esc(Number(n || 0).toLocaleString('th-TH'))}</strong></div>`;
  const TH_MON = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  const ymdBkk = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(d);
  const thMonth = (ym) => `${TH_MON[Number(ym.slice(5, 7)) - 1]} ${Number(ym.slice(0, 4)) + 543}`;
  const addMonth = (ym, n) => { const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  // several date ranges of one calendar RPC (svc_calendar / veh_calendar) in ONE call when they fit the RPC's 62-day limit:
  // ranges = [[from, to] | null …] (ymd, Bangkok days); each answer = the events overlapping that range, like a call of its own
  const calOnce = async (fn, ranges, sKey, eKey) => {
    const used = ranges.filter(Boolean), dayMs = (d) => new Date(d + 'T00:00:00+07:00').getTime();
    if (!used.length) return ranges.map(() => null);
    const lo = used.map((r) => r[0]).sort()[0], hi = used.map((r) => r[1]).sort().pop();
    if ((dayMs(hi) - dayMs(lo)) / 864e5 > 62) return Promise.all(ranges.map((r) => (r ? sb.rpc(fn, { p_from: r[0], p_to: r[1] }) : null)));
    const all = await sb.rpc(fn, { p_from: lo, p_to: hi });
    return ranges.map((r) => {
      if (!r) return null;
      if (all.error) return { data: null, error: all.error };
      const a = dayMs(r[0]), b = dayMs(r[1]) + 864e5;
      return { data: (all.data || []).filter((x) => new Date(x[sKey]).getTime() < b && new Date(x[eKey]).getTime() > a), error: null };
    });
  };
  const monthDays = (ym) => [`${ym}-01`, `${ym}-${String(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`];
  /* month calendar: Sunday first; o = { link(e) → href | null, text(e), cls(e), dayHref(ymd) }; phones show a count per day, a tap opens that day */
  function monthGrid(ym, evs, o) {
    const [y, m] = [Number(ym.slice(0, 4)), Number(ym.slice(5, 7))];
    const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), days = new Date(Date.UTC(y, m, 0)).getUTCDate(), td = ymdBkk(new Date());
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push('<div class="mg-c out"></div>');
    for (let d = 1; d <= days; d++) {
      const ymd = `${ym}-${String(d).padStart(2, '0')}`, s = new Date(ymd + 'T00:00:00+07:00'), z = new Date(s.getTime() + 864e5);
      const list = evs.filter((e) => new Date(e.starts_at) < z && new Date(e.ends_at) > s);
      const chips = list.slice(0, 3).map((e) => { const h = o.link(e), c = `mg-ev ${o.cls(e)}`, t = esc(o.text(e)); return h ? `<a class="${c}" href="${esc(h)}" title="${t}">${t}</a>` : `<span class="${c}" title="${t}">${t}</span>`; }).join('');
      cells.push(`<div class="mg-c${ymd === td ? ' today' : ''}${list.length ? ' has' : ''}"><a class="mg-d" href="${esc(o.dayHref(ymd))}" aria-label="${esc(`${d} ${thMonth(ym)} · ${list.length} รายการ`)}"><span>${d}</span>${list.length ? `<em>${list.length}</em>` : ''}</a>
        <div class="mg-evs">${chips}${list.length > 3 ? `<a class="mg-more" href="${esc(o.dayHref(ymd))}">+ อีก ${list.length - 3}</a>` : ''}</div></div>`);
    }
    while (cells.length % 7) cells.push('<div class="mg-c out"></div>');
    return `<div class="mg"><div class="mg-h">${['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'].map((x) => `<span>${x}</span>`).join('')}</div><div class="mg-g">${cells.join('')}</div></div>`;
  }
  function dashHtml() {
    const D = Store.dash;
    const head = `<div class="card-head"><h3>${icon('activity')} คิวกำลังดำเนินการซ่อมขณะนี้</h3><span class="muted small">แยกตามหมวดงาน</span></div>`;
    if (D === undefined) return `<div class="card dsh">${head}<div class="card-body muted">กำลังโหลดภาพรวม…</div></div>`;
    if (!D) return `<div class="card dsh">${head}<div class="card-body"><div class="notice warn">ภาพรวมยังไม่พร้อม (ผู้ดูแลต้องติดตั้ง repair_dashboard ในฐานข้อมูลก่อน)</div></div></div>`;
    const visible = new Set(Store.list.map((x) => x.id));
    // the queue: per type of job, first = the job the team is on now, the rest = next in line (order made by the database)
    const cards = DCAT.map(([k, label, ic, col]) => {
      // urgency first (ฉุกเฉิน → เร่งด่วน → ปกติ), then the lower document number (owner, 8 Dec 2026)
      const q = (D.queue || []).filter((x) => x.category === k).sort((a, b) => (URANK[a.urgency] ?? 2) - (URANK[b.urgency] ?? 2) || docKey(a.doc_no).localeCompare(docKey(b.doc_no))), top = q[0];
      const where = (x) => [x.building, x.room ? 'ห้อง ' + x.room : '', !x.room && x.place ? x.place : ''].filter(Boolean);
      const doc = (x) => (visible.has(x.id) ? `<a href="#/r/${esc(x.id)}">${esc(x.doc_no || '-')}</a>` : esc(x.doc_no || '-'));
      return `<div class="dsh-q ${top ? 'st-' + QST[top.status][1] : 'st-none'}" style="--c:${col}"><div class="dsh-qh">${icon(ic)}<span>${esc(label)}</span></div>
        ${top ? `<div class="dsh-st"><i class="dot"></i>${esc(QST[top.status][0])}${top.urgency && top.urgency !== 'normal' ? ` <span class="badge b-danger">${esc(URG[top.urgency])}</span>` : ''}</div>
          <div class="dsh-no">${doc(top)}</div>${where(top).map((w) => `<div class="dsh-ln">${esc(w)}</div>`).join('')}
          ${q.length > 1 ? `<div class="dsh-next">คิวถัดไป: ${q.slice(1, 4).map((x) => `${doc(x)} <span class="muted small">(${esc(QST[x.status][0])})</span>`).join(' · ')}${q.length > 4 ? ` · อีก ${q.length - 4} งาน` : ''}</div>` : ''}`
        : '<div class="dsh-empty">ไม่มีงานค้าง</div>'}</div>`;
    }).join('');
    // accumulated requests per building, coloured by type of job
    const per = new Map();
    (D.by_building || []).forEach((r) => { const m = per.get(r.building) || {}; m[r.category] = (m[r.category] || 0) + Number(r.n); per.set(r.building, m); });
    // most requests first, always (owner, 10 Dec 2026); a tie keeps the form's building order
    const rows = [...per.entries()].map(([b, m]) => [b, m, DCAT.reduce((s, [k]) => s + (m[k] || 0), 0)]).sort((a, b) => b[2] - a[2] || bOrder(a[0]) - bOrder(b[0]) || a[0].localeCompare(b[0], 'th'));
    const max = Math.max(1, ...rows.map((r) => r[2]));
    const bars = rows.length ? rows.map(([b, m, t]) => `<div class="dsh-row"><div class="dsh-bl">${esc(b)}</div><div class="dsh-bar">
        ${DCAT.filter(([k]) => m[k]).map(([k, l, , col]) => `<span style="width:${(m[k] / max) * 100}%;background:${col}" title="${esc(l)} ${m[k]}">${m[k]}</span>`).join('')}<em>${t}</em></div></div>`).join('')
      : '<div class="muted">ยังไม่มีการแจ้งซ่อม</div>';
    // share of each type of job (donut) + the job counter at the top right of the card (owner, 10 Dec 2026)
    const bc = D.by_category || {};
    const total = DCAT.reduce((s, [k]) => s + Number(bc[k] || 0), 0);
    const st = D.by_status || {};
    const pie = donut(DCAT.map(([k, l, , col]) => [l, bc[k], col]), total.toLocaleString('th-TH'), 'งานทั้งหมด',
        `<div class="muted small" style="margin-top:6px">เสร็จแล้ว ${Number(st.completed || 0)} · ไม่อนุมัติ ${Number(st.rejected || 0)} · รออนุมัติ ${Number(st.pending_approval || 0)}</div>`);
    return `<div class="card dsh">${head}<div class="dsh-qs">${cards}</div>
        <div class="muted small dsh-at">ข้อมูล ณ ${fmtDate(D.at, true)} · อัปเดตทุก 1 นาที</div></div>
      <div class="svc-dgrid dsh-grid"><div class="card"><div class="card-head"><h3>${icon('chart-bar')} สถิติการแจ้งซ่อมสะสม แยกตามอาคารและประเภทงาน</h3></div><div class="card-body">
          <div class="dsh-leg">${DCAT.map(([, l, , col]) => `<span><i style="background:${col}"></i>${esc(l)}</span>`).join('')}</div>${bars}</div></div>
        <div class="card"><div class="card-head"><h3>${icon('chart-pie')} สัดส่วนประเภทงานซ่อม</h3>${kpiHead('จำนวนงาน', total)}</div><div class="card-body">${pie}</div></div></div>`;
  }

  /* ---- pages ---- */
  /* ---- home = TK-ONE SERVICE portal (owner, 9 Dec 2026: "ออกแบบหน้าแรกให้ที ควรจะแสดงผลอะไร"): who I am, what waits on me across
     every service, one tile per service with its key numbers, today's meeting rooms and my latest repair requests ---- */
  const isHome = () => /^#?\/?$/.test(location.hash);
  let homeCal = null, homeCalAt = 0;
  /* a swipeable carousel (owner, 9 Dec 2026: "เพิ่ม carousel ด้วยก็ดี"): scroll-snap track, arrows on computers, dots, arrow keys; no autoplay.
     The slide shown is kept across the 60 s redraw. slides = [[class, inner html (already escaped)], …] */
  const crPos = {};
  function carousel(id, slides) {
    return `<section class="cr" id="${id}" aria-roledescription="carousel" aria-label="ไฮไลต์">
      <div class="cr-track" tabindex="0">${slides.map(([c, h], k) => `<div class="cr-slide ${c}" role="group" aria-roledescription="slide" aria-label="${k + 1} จาก ${slides.length}">${h}</div>`).join('')}</div>
      ${slides.length > 1 ? `<button type="button" class="cr-arrow prev" aria-label="ก่อนหน้า">${icon('chevron-left')}</button><button type="button" class="cr-arrow next" aria-label="ถัดไป">${icon('chevron-right')}</button>
      <div class="cr-nav">${slides.map((_, k) => `<button type="button" class="cr-dot" data-k="${k}" aria-label="สไลด์ ${k + 1}"></button>`).join('')}</div>` : ''}</section>`;
  }
  function bindCarousel(id) {
    const root = document.getElementById(id); if (!root) return;
    const tr = root.querySelector('.cr-track'), dots = [...root.querySelectorAll('.cr-dot')], n = tr.children.length;
    const prev = root.querySelector('.prev'), next = root.querySelector('.next');
    const cur = () => Math.round(tr.scrollLeft / Math.max(1, tr.clientWidth));
    const mark = () => { const k = cur(); crPos[id] = k; dots.forEach((d, i) => { d.classList.toggle('on', i === k); d.setAttribute('aria-current', i === k ? 'true' : 'false'); }); if (prev) prev.disabled = k <= 0; if (next) next.disabled = k >= n - 1; };
    const go = (k) => tr.scrollTo({ left: Math.max(0, Math.min(n - 1, k)) * tr.clientWidth });
    const k0 = Math.min(crPos[id] || 0, n - 1);
    if (k0) { tr.style.scrollBehavior = 'auto'; tr.scrollLeft = k0 * tr.clientWidth; tr.style.scrollBehavior = ''; }
    mark();
    let t; tr.addEventListener('scroll', () => { clearTimeout(t); t = setTimeout(mark, 80); }, { passive: true });
    dots.forEach((d) => d.addEventListener('click', () => go(+d.dataset.k)));
    if (prev) prev.addEventListener('click', () => go(cur() - 1));
    if (next) next.addEventListener('click', () => go(cur() + 1));
    tr.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') { e.preventDefault(); go(cur() + 1); } if (e.key === 'ArrowLeft') { e.preventDefault(); go(cur() - 1); } });
  }
  function home() {
    if (Store.dash === undefined) Store.loadDash().then(() => { if (isHome()) home(); });
    const svcOn = !!(window.Svc && Svc.loaded);
    const td = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
    if (svcOn && (!homeCal || homeCal.day !== td || Date.now() - homeCalAt > 55000)) {
      homeCalAt = Date.now();
      sb.rpc('svc_calendar', { p_from: td, p_to: td }).then(({ data, error }) => { homeCal = { day: td, list: error ? null : data || [] }; if (isHome()) home(); });
    }
    const L = Store.list, mine = L.filter((x) => x.requester_id === me()), D = Store.dash;
    const now = new Date(), t0 = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
    // everything waiting on me, all services together
    const low = Store.keeper() ? Store.items.filter(isLow) : [];
    const svcWait = svcOn ? Svc.waiting() : [];
    const vehOn = !!(window.Veh && Veh.loaded), vehWait = vehOn ? Veh.waiting() : [];
    const vehSoon = vehOn ? Veh.list.filter((x) => ['approved', 'pending_director', 'pending_deputy'].includes(x.status) && x.ends_at && new Date(x.ends_at) > now) : [];
    const waits = [
      ...L.filter(waitsOnMe).map((x) => ({ href: '#/r/' + x.id, ic: 'wrench', mod: 'แจ้งซ่อม', text: `${x.doc_no || 'ร่าง'} · ${x.item || ''}`, st: ST[x.status][0] })),
      ...svcWait.map((x) => ({ href: '#/svc/r/' + x.id, ic: 'calendar-check', mod: 'ห้องประชุม', text: `${x.doc_no || ''} · ${x.title}`, st: x.status === 'ready_for_approval' ? 'รออนุมัติ' : 'รอความเห็นฝ่าย' })),
      ...vehWait.map((x) => ({ href: '#/veh/r/' + x.id, ic: 'car-front', mod: 'ขอใช้รถ', text: `${x.doc_no || ''} · ${x.destination || ''}`, st: Veh.waitText(x) })),
      ...(low.length ? [{ href: '#/inv?low=1', ic: 'package', mod: 'คลังพัสดุ', text: `พัสดุใกล้หมด / หมด ${low.length} รายการ`, st: 'ควรสั่งซื้อ' }] : []),
    ];
    // service tiles
    const cal = homeCal && homeCal.day === td ? homeCal.list : null;
    const rooms = svcOn ? Svc.rooms.filter((r) => r.active) : [];
    const busy = new Set((cal || []).filter((e) => e.room_id && new Date(e.span_from) <= now && new Date(e.span_to) > now).map((e) => e.room_id));
    const openQ = D ? (D.queue || []).length : null;
    const n = (v) => (v === null || v === undefined ? '–' : v);
    const roomsToday = !svcOn ? '<p class="muted">ยังไม่เปิดใช้</p>' : !cal ? '<p class="muted">กำลังโหลด…</p>'
      : cal.length ? cal.map((e) => `<div class="hm-row"><span class="hm-time">${esc(t0(e.starts_at))}–${esc(t0(e.ends_at))}</span><span class="grow"><b>${esc(e.title)}</b><small>${esc(e.room_name || 'สถานที่อื่น')}</small></span>${new Date(e.span_from) <= now && new Date(e.span_to) > now ? '<span class="badge b-info">กำลังใช้</span>' : ''}</div>`).join('')
      : UI.empty('วันนี้ยังไม่มีการจองห้อง', 'calendar');
    const myRepairs = mine.slice(0, 5).map((x) => `<a class="hm-row" href="#/r/${esc(x.id)}"><span class="hm-time">${esc(x.doc_no || 'ร่าง')}</span><span class="grow"><b>${esc(x.item || '')}</b><small>${esc([x.building, x.room ? 'ห้อง ' + x.room : ''].filter(Boolean).join(' · '))}</small></span><span class="badge ${ST[x.status][1]}">${esc(ST[x.status][0])}</span></a>`).join('')
      || UI.empty('ยังไม่มีคำร้อง', 'wrench');
    const hi = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now);
    const nextEv = (cal || []).filter((e) => new Date(e.span_to) > now).sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at))[0];
    const num = (v, l) => `<div class="cr-num"><strong>${esc(n(v))}</strong><span>${esc(l)}</span></div>`;
    const slides = [
      ['s1', `<div class="cr-main"><span class="cr-kicker">${icon('sparkles', 'i16')}${esc(hi)}</span><h2>สวัสดี ${esc(Store.profile.name || '')}</h2><p>TK-ONE SERVICE · กลุ่มบริหารงานทั่วไป · ทุกบริการในที่เดียว</p></div>
        <div class="cr-nums">${num(waits.length, 'รอคุณดำเนินการ')}</div>
        <div class="cr-acts"><a class="btn" href="#/new">${icon('square-pen')}แจ้งซ่อม</a><a class="btn out" href="#/svc/new">${icon('calendar-plus')}จองห้องประชุม</a><a class="btn out" href="#/veh/new">${icon('car-front')}ขอใช้รถ</a></div>`],
      ['s2', `<div class="cr-main"><span class="cr-kicker">${icon('wrench', 'i16')}แจ้งซ่อมอาคารสถานที่</span><h2>งานซ่อมที่กำลังดำเนินการ</h2><p>คิวงานทั้งโรงเรียน เรียงตามความเร่งด่วน</p></div>
        <div class="cr-nums">${num(openQ, 'งานกำลังซ่อม')}${num(mine.filter((x) => OPEN.includes(x.status)).length, 'ของฉันที่ยังไม่เสร็จ')}</div>
        <div class="cr-acts"><a class="btn" href="#/board">${icon('layout-dashboard')}ภาพรวมงานซ่อม</a><a class="btn out" href="#/mine">${icon('list')}คำร้องของฉัน</a></div>`],
      ...(svcOn ? [['s3', `<div class="cr-main"><span class="cr-kicker">${icon('calendar-check', 'i16')}จองห้องประชุม</span><h2>${nextEv ? `ถัดไป ${esc(t0(nextEv.starts_at))} น. · ${esc(nextEv.title)}` : 'วันนี้ไม่มีการจองห้องที่เหลือ'}</h2><p>${nextEv ? esc(nextEv.room_name || 'สถานที่อื่น') : 'จองห้องได้ตั้งแต่วันนี้'}</p></div>
        <div class="cr-nums">${num(cal ? cal.length : null, 'การจองวันนี้')}${num(cal ? rooms.filter((r) => !busy.has(r.id)).length : null, `ห้องว่างตอนนี้ / ${rooms.length}`)}</div>
        <div class="cr-acts"><a class="btn" href="#/svc">${icon('calendar-days')}ตารางห้อง</a><a class="btn out" href="#/svc/new">${icon('calendar-plus')}จองห้อง</a></div>`]] : []),
      ['s4', `<div class="cr-main"><span class="cr-kicker">${icon('car-front', 'i16')}ขอใช้รถโรงเรียน</span><h2>ขอใช้รถไปราชการ</h2><p>จองล่วงหน้า 3–30 วัน แนบบันทึกข้อความที่ผู้อำนวยการอนุมัติ ลงนามบนจอ พิมพ์ใบขออนุญาตเป็น PDF</p></div>
        <div class="cr-nums">${num(vehOn ? vehWait.length : null, 'รอคุณดำเนินการ')}${num(vehOn ? vehSoon.length : null, 'เที่ยวรถที่จะถึง')}</div>
        <div class="cr-acts"><a class="btn" href="#/veh/new">${icon('car-front')}ขอใช้รถ</a><a class="btn out" href="#/veh">${icon('calendar-days')}คิวการใช้รถ</a></div>`],
    ];
    // top of the home page like the owner's phone picture (11 Dec 2026): greeting · new-notice card · "แอปของฉัน" icon grid
    const hr = +new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: 'numeric', hour12: false }).format(now);
    const hello = hr < 12 ? 'สวัสดีตอนเช้า' : hr < 17 ? 'สวัสดีตอนบ่าย' : 'สวัสดีตอนเย็น';
    const app = (c, ic, label, href, n0) => `<a class="hm-app ${c}" href="${href}"><span class="hm-app-ic">${icon(ic)}${n0 ? `<em>${n0 > 99 ? '99+' : n0}</em>` : ''}</span><span>${esc(label)}</span></a>`;
    const apps = [
      app('a1', 'square-pen', 'แจ้งซ่อม', '#/new'),
      app('a2', 'layout-dashboard', 'ภาพรวมงานซ่อม', '#/board'),
      app('a3', 'calendar-plus', 'จองห้องประชุม', '#/svc/new'),
      app('a4', 'calendar-days', 'ตารางห้องประชุม', '#/svc'),
      app('a5', 'car-front', 'ขอใช้รถ', '#/veh/new'),
      app('a6', 'bus', 'คิวการใช้รถ', '#/veh'),
      app('a7', 'list', 'คำร้องแจ้งซ่อมของฉัน', '#/mine'),
      Store.has('approver') ? app('a8', 'stamp', 'รออนุมัติ', '#/approve', L.filter(canApprove).length) : '',
      Store.has('technician') ? app('a2', 'hammer', 'งานของช่าง', '#/work', L.filter((x) => x.assign_to === me() && ['assigned', 'in_progress'].includes(x.status)).length) : '',
      Store.staff() ? app('a4', 'package', 'คลังพัสดุ', '#/inv', low.length) : '',
      Store.isAdmin() ? app('a8', 'sliders-horizontal', 'จัดการระบบ', '#/sys') : '',
      Store.reportOk ? app('a2', 'table-2', 'รายงานข้อมูล', '#/report?t=repair') : '',
    ].join('');
    setPage('TK-ONE SERVICE', `<section class="hm-hi"><p>${esc(hello)}</p><h2>${esc(Store.profile.name || Store.profile.email || '')}</h2><p class="muted">${esc(hi)}</p></section>
      <button type="button" class="hm-notif" data-action="bell"><span><b>แจ้งเตือนใหม่ <span class="hm-notif-n">0</span> รายการ</b><small>กดเพื่อดูรายการใหม่</small></span><span class="hm-notif-ic">${icon('bell')}</span></button>
      <h3 class="hm-sec">แอปของฉัน</h3><div class="hm-apps">${apps}</div>
      ${window.Push ? Push.slot() : ''}
      ${carousel('hm-cr', slides.slice(1))}
      <div class="card hm-wait"><div class="card-head"><h3>${icon('bell-ring')} รอคุณดำเนินการ${waits.length ? ` <span class="badge b-danger">${waits.length}</span>` : ''}</h3></div><div class="card-body">
        ${waits.length ? waits.slice(0, 12).map((w) => `<a class="hm-row" href="${esc(w.href)}"><span class="hm-mod">${icon(w.ic, 'i16')}${esc(w.mod)}</span><span class="grow">${esc(w.text)}</span><span class="badge b-warning">${esc(w.st)}</span></a>`).join('')
          + (waits.length > 12 ? `<p class="muted small">และอีก ${waits.length - 12} รายการ (ดูในกระดิ่ง)</p>` : '') : `<div class="hm-ok">${icon('circle-check')} ไม่มีงานที่รอคุณ</div>`}</div></div>
      <div class="hm-two"><div class="card"><div class="card-head"><h3>${icon('calendar-days')} ห้องประชุมวันนี้</h3><a class="small" href="#/svc">ดูตารางห้อง →</a></div><div class="card-body">${roomsToday}</div></div>
        <div class="card"><div class="card-head"><h3>${icon('history')} คำร้องแจ้งซ่อมล่าสุดของฉัน</h3><a class="small" href="#/mine">ทั้งหมด →</a></div><div class="card-body">${myRepairs}</div></div></div>`);
    bindCarousel('hm-cr');
  }
  /* ---- ภาพรวมงานซ่อม (the old home, moved into the repair menu; owner, 9 Dec 2026).
     10 Dec 2026 (owner: "ปรับ card และส่วนที่แสดงภาพรวมงานซ่อม ให้อยู่ใน mood ของภาพรวมห้องประชุม"): same header, gradient number cards and white cards as #/svc ---- */
  function board() {
    if (Store.dash === undefined) Store.loadDash().then(() => { if (/^#\/board/.test(location.hash)) board(); });
    const L = Store.list, mine = L.filter((x) => x.requester_id === me());
    const st = (cls, ic, label, n, sub, href) => `<a class="svc-st ${cls}" href="#/${href}"><span class="svc-st-ic">${icon(ic)}</span><span><b>${esc(label)}</b><strong>${n}</strong><small>${esc(sub)}</small></span></a>`;
    const cards = [st('blue', 'list', 'คำร้องของฉัน', mine.filter((x) => OPEN.includes(x.status)).length, 'ที่ยังไม่เสร็จ', 'mine')];
    if (Store.has('approver')) cards.push(st('orange', 'stamp', 'รออนุมัติ', L.filter(canApprove).length, 'รอคุณลงนามอนุมัติ', 'approve'));
    if (Store.has('approver') || Store.has('admin')) cards.push(st('purple', 'user-plus', 'รอมอบหมายช่าง', L.filter((x) => x.status === 'approved').length, 'อนุมัติแล้ว', 'all?st=approved'));
    if (Store.has('technician')) cards.push(st('green', 'wrench', 'งานของฉัน (ช่าง)', L.filter((x) => x.assign_to === me() && ['assigned', 'in_progress', 'waiting_procurement'].includes(x.status)).length, 'ที่ต้องทำ', 'work'));
    if (Store.staff()) cards.push(st('teal', 'hammer', 'กำลังดำเนินการ', L.filter((x) => ['assigned', 'in_progress', 'waiting_procurement'].includes(x.status)).length, 'ทั้งหมดในระบบ', 'all?st=open'));
    if (Store.keeper()) cards.push(st('red', 'triangle-alert', 'พัสดุใกล้หมด / หมด', Store.items.filter(isLow).length, 'ควรสั่งซื้อ', 'inv?low=1'));
    const wait = L.filter(waitsOnMe);
    const today = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date());
    setPage('ภาพรวมงานซ่อม', `<div class="svc-dh"><div><h2>ภาพรวมงานซ่อม</h2><p class="muted">งานอาคารสถานที่และสาธารณูปโภค (${esc(today)})</p></div>
        <div class="actions"><a class="btn secondary" href="#/mine">${icon('list-checks')}คำร้องของฉัน</a><a class="btn primary" href="#/new">${icon('plus')}แจ้งซ่อม</a></div></div>
      <div class="svc-sts rp-sts">${cards.join('')}</div>
      ${window.Push ? Push.slot() : ''}
      ${dashHtml()}
      <div class="card"><div class="card-head"><h3>${icon('bell-ring')} รอคุณดำเนินการ</h3></div><div class="card-body">${table(wait, 'ไม่มีงานที่รอคุณ')}</div></div>
      <div class="card"><div class="card-head"><h3>${icon('history')} คำร้องล่าสุดของฉัน</h3></div><div class="card-body">${table(mine.slice(0, 20), 'ยังไม่มีคำร้อง · กด "แจ้งซ่อม" เพื่อเริ่ม')}</div></div>`);
  }
  function listPage(kind, q) {
    const L = Store.list;
    let list, title;
    if (kind === 'mine') { list = L.filter((x) => x.requester_id === me()); title = 'คำร้องของฉัน'; }
    else if (kind === 'approve') { list = L.filter(canApprove); title = 'รออนุมัติ'; }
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
    let photos = x ? (x.photos || []).slice(0, 1) : []; // one photo per request (owner, 8 Dec 2026); an older draft keeps its first
    const raw = (k, d = '') => (x ? (x[k] || '') : (li[k] || d));
    const v = (k, d = '') => esc(raw(k, d));
    const R = '<span class="req">*</span>';
    setPage(x ? 'แก้ไขร่างคำร้อง' : 'แจ้งซ่อม', `<form class="card" id="rq-form"><div class="card-body form-grid">
      <div class="field full"><div class="notice info">${icon('info', 'i16')}<span><b>แบบบันทึกแจ้งซ่อม งานอาคารสถานที่และงานสาธารณูปโภค</b> · ช่องที่มี <span class="req">*</span> ต้องกรอกก่อนส่ง</span></div></div>
      <div class="field full"><label>ประเภทงาน ${R}</label><div class="chips">${Object.entries(CAT).map(([k, c]) => `<label class="chip"><input type="radio" name="category" value="${k}" ${(x ? x.category : '') === k ? 'checked' : ''} required> ${icon(c[1], 'i16')} ${c[0]}</label>`).join('')}</div><div class="help" id="rq-wh"></div></div>
      <div class="field"><label>ชื่อ - นามสกุล ผู้แจ้งซ่อม</label><input class="input" value="${esc(x ? x.requester_name : Store.profile.name)}" disabled></div>
      <div class="field"><label>ชื่อ - นามสกุล หัวหน้าอาคาร / งาน ${R}</label><select class="select" name="building_head">${opts(HEADS, raw('building_head'))}</select></div>
      <div class="field"><label>ตำแหน่ง ${R}</label><select class="select" name="position">${opts(POSITIONS, raw('position'))}</select></div>
      <div class="field"><label>เบอร์โทรศัพท์มือถือ ${R}</label><input class="input" name="phone" ${UI.numAttrs('phone')} value="${esc(UI.numValue('phone', raw('phone')))}"><span class="help">ใช้เพื่อติดต่อนัดหมายเข้าดำเนินการเท่านั้น</span></div>
      <div class="field"><label>ฝ่ายบริหาร / กลุ่มสาระฯ / งาน ${R}</label><select class="select" name="department">${opts(DEPTS, raw('department'))}</select></div>
      <div class="field full"><label>รายการที่ประสงค์ให้ซ่อม ${R}</label><input class="input" name="item" maxlength="200" required value="${v('item')}" placeholder="เช่น หลอดไฟ 2 หลอด · แอร์ไม่เย็น 1 ตัว · สายฉีดชำระ 1"></div>
      <div class="field full"><label>รูปภาพแจ้งซ่อม ${R} <span class="muted small">(อัปโหลดรูปภาพการแจ้งซ่อม 1 รูป)</span></label><div class="rp-photos" id="rq-ph"></div>
        <label class="btn secondary sm" style="margin-top:8px;width:max-content">${icon('camera', 'i16')}<span id="rq-file-l">เลือกรูป</span><input type="file" accept="image/*" hidden id="rq-file"></label></div>
      <div class="field"><label>หมายเลขครุภัณฑ์ (ถ้ามี)</label><input class="input" name="asset_no" maxlength="60" value="${v('asset_no')}"></div>
      <div class="field"><label>หมายเลขห้อง ${R}</label><input class="input" name="room" maxlength="100" value="${v('room')}" placeholder="เช่น 238 / โรงฝึกงาน 3 / ชค.03"><span class="help">นอกอาคารห้องเรียน กรอก 000</span></div>
      <div class="field"><label>อาคาร ${R}</label><select class="select" name="building">${opts(BUILDINGS, raw('building'))}</select></div>
      <div class="field"><label>บริเวณสถานที่</label><input class="input" name="place" maxlength="200" value="${v('place')}"><span class="help">กรอกเฉพาะในกรณีที่ไม่ได้อยู่ในห้องเรียน</span></div>
      <div class="field full"><label>ลักษณะการชำรุด / เสียหาย ${R}</label><textarea class="input" name="symptom" rows="3" maxlength="2000" placeholder="แจ้งอาการเบื้องต้น เช่น ไฟกระพริบ, เปิดไฟหลอดไม่ติด, แอร์ไม่เย็น, น้ำหยด">${v('symptom')}</textarea></div>
      <div class="field"><label>ความเร่งด่วน</label><select class="select" name="urgency">${Object.entries(URG).map(([k, l]) => `<option value="${k}" ${(x ? x.urgency : 'normal') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      ${signField('ผู้ขอรับบริการ')}
      <div class="field full"><div class="notice warn" style="display:block"><b>ผู้ขอแบบแจ้งซ่อม งานอาคารสถานที่และงานสาธารณูปโภค เข้าใจดังนี้</b><br>
        1.) การแจ้งซ่อมจะมีทีมงานสาธารณูปโภคติดต่อนัดวัน เวลาผู้แจ้งซ่อมก่อนเข้าทำงาน<br>
        2.) ในระหว่างการซ่อม ผู้แจ้งซ่อม/ผู้ได้รับมอบหมาย ควรจะต้องอยู่ดูแลเพื่อป้องกันทรัพย์สินส่วนตัว<br>
        หลังเจ้าหน้าที่ตรวจอนุมัติ ท่านจะได้รับการแจ้งเตือนสถานะพร้อมเลขที่การแจ้งซ่อม ดูสถานะได้ที่ "คำร้องของฉัน"
        <label class="chip" style="margin-top:8px;width:max-content"><input type="checkbox" name="ack" value="1"> รับทราบ ${R}</label></div></div>
      <div class="field full"><div class="notice info">${icon('info', 'i16')} บันทึกร่างไว้แก้ทีหลังได้ · กด "ส่งคำร้อง" แล้วระบบออกเลขที่ และส่งให้ผู้อนุมัติ (แก้ไขไม่ได้อีก ยกเลิกได้ก่อนอนุมัติ)</div></div>
      <div class="actions full" style="justify-content:flex-end;flex-wrap:wrap"><a class="btn ghost" href="#/">ยกเลิก</a>
        <button type="button" class="btn secondary" id="rq-draft">${icon('save', 'i16')}บันทึกร่าง</button>
        <button type="submit" class="btn primary">${icon('send', 'i16')}ส่งคำร้อง</button></div>
    </div></form>`);
    const f = $('#rq-form'), pad = signPad(f);
    // the work head follows the type of job (shown here, printed on the form)
    const showWh = () => { const w = WORK_HEAD[f.category.value]; $('#rq-wh').textContent = w ? `หัวหน้างาน: ${w[0]} · ${w[1]}` : 'เลือกประเภทงานแล้วระบบเลือกหัวหน้างานให้อัตโนมัติ'; };
    f.querySelectorAll('input[name=category]').forEach((r) => r.addEventListener('change', showWh)); showWh();
    f.building_head.addEventListener('change', () => { const b = HEAD_BUILDING(f.building_head.value); if (b) f.building.value = b; });
    const drawPh = () => { $('#rq-ph').innerHTML = photos.map((p, i) => `<span class="rp-ph">${pic(p)}<button type="button" data-rm="${i}" aria-label="เอารูปออก">✕</button></span>`).join('') || '<span class="muted small">ยังไม่มีรูป</span>';
      $('#rq-ph').querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => { photos.splice(Number(b.dataset.rm), 1); drawPh(); })); UI.hydratePhotos($('#rq-ph'));
      $('#rq-file-l').textContent = photos.length ? 'เปลี่ยนรูป' : 'เลือกรูป'; };
    drawPh();
    $('#rq-file').addEventListener('change', async (e) => {
      const files = [...e.target.files].slice(0, 1); e.target.value = ''; // one photo only (owner, 8 Dec 2026): a new one replaces the old
      for (const file of files) {
        try { photos = [await Store.upload(id, 'photo', await UI.shrinkImage(file, 1280, 0.82))]; drawPh(); } catch (err) { UI.toast(err.message, 'error'); }
      }
    });
    const payload = (submit) => {
      const d = Object.fromEntries(new FormData(f));
      ls.set('rp-me', JSON.stringify({ position: d.position, phone: d.phone, department: d.department, building_head: d.building_head }));
      return { id, submit, category: d.category, item: d.item, position: d.position, phone: UI.numValue('phone', d.phone || ''), department: d.department, building_head: d.building_head,
        asset_no: d.asset_no, building: d.building, room: d.room, place: d.place, symptom: d.symptom, urgency: d.urgency, photos };
    };
    const busy = (on) => f.querySelectorAll('button').forEach((b) => { b.disabled = on; });
    $('#rq-draft').addEventListener('click', async () => {
      if (!f.category.value || !f.item.value.trim()) return UI.toast('เลือกประเภทงานและกรอกรายการที่ต้องการซ่อมก่อน', 'error');
      busy(true);
      try { await Store.save(payload(false)); await Store.loadNew(); UI.toast('บันทึกร่างแล้ว', 'success'); location.hash = '#/r/' + id; } catch (err) { UI.toast(err.message, 'error'); } finally { busy(false); }
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      // the form's required answers (the database checks the same on submit)
      const miss = [['building_head', 'หัวหน้าอาคาร / งาน'], ['position', 'ตำแหน่ง'], ['phone', 'เบอร์โทรศัพท์มือถือ'], ['department', 'ฝ่ายบริหาร / กลุ่มสาระฯ / งาน'],
        ['room', 'หมายเลขห้อง'], ['building', 'อาคาร'], ['symptom', 'ลักษณะการชำรุด / เสียหาย']].filter(([k]) => !String(f[k].value || '').trim()).map(([, l]) => l);
      if (!photos.length) miss.push('รูปภาพแจ้งซ่อม');
      if (miss.length) return UI.toast('กรอกให้ครบก่อนส่ง: ' + miss.join(', '), 'error');
      if (!f.phone.checkValidity()) { f.phone.reportValidity(); return; }
      if (pad.empty()) return UI.toast('ผู้ขอรับบริการต้องลงลายมือชื่อก่อนส่ง', 'error');
      if (!f.ack.checked) return UI.toast('ติ๊ก "รับทราบ" ข้อตกลงก่อนส่ง', 'error');
      if (!(await UI.confirm('ส่งคำร้องให้ผู้อนุมัติ? ส่งแล้วแก้ไขไม่ได้', { title: 'ส่งคำร้องแจ้งซ่อม', ok: 'ส่งคำร้อง' }))) return;
      busy(true);
      try {
        const p = payload(true);
        if (!x) await Store.save({ ...p, submit: false }); // the draft first, so the signature upload belongs to a request of this person
        p.sign = await Store.upload(id, 'sign-req', await pad.blob());
        const r = await Store.save(p); await Store.loadNew();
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
    // the saved picture is cut to the drawn strokes (+ a small margin), so it sits centred on the form's signature line (owner, 8 Dec 2026)
    const trimmed = () => {
      const w = c.width, h = c.height, px = g.getImageData(0, 0, w, h).data;
      let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const i = (y * w + x) * 4; if (px[i] < 200 || px[i + 1] < 200) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
      if (x1 < 0) return c;
      const m = Math.round(8 * (window.devicePixelRatio || 1)); x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
      const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
      const og = o.getContext('2d'); og.fillStyle = '#fff'; og.fillRect(0, 0, o.width, o.height); og.drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
      return o;
    };
    return { empty: () => !drawn, blob: () => new Promise((ok) => trimmed().toBlob(ok, 'image/jpeg', 0.9)) };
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
    if (canApprove(x)) btns.push(b('approve', 'อนุมัติ', 'primary', 'stamp'), b('reject', 'ไม่อนุมัติ', 'ghost', 'x'));
    if (['approved', 'assigned', 'in_progress', 'waiting_procurement'].includes(x.status) && (Store.has('approver') || Store.has('admin'))) btns.push(b('assign', x.assign_to ? 'เปลี่ยนช่าง' : 'มอบหมายช่าง', x.status === 'approved' ? 'primary' : 'secondary', 'user-plus'));
    if (x.assign_to === me() && x.status === 'assigned') btns.push(b('start', 'เริ่มดำเนินการ', 'primary', 'play'));
    if (x.assign_to === me() && x.status === 'in_progress') btns.push(b('done', 'บันทึกผลการซ่อม', 'primary', 'circle-check'));
    // ช่างภายในซ่อมไม่ได้ → จัดซื้อ-จ้าง → (ของมา / ผู้รับจ้างเสร็จ) กลับมาซ่อมต่อ หรือบันทึกผล
    if (['assigned', 'in_progress'].includes(x.status) && procOk(x)) btns.push(b('wait', 'ซ่อมไม่ได้ · ส่งจัดซื้อ-จ้าง', 'ghost', 'shopping-cart'));
    if (canHead(x)) btns.push(b('head', 'ลงนาม (หัวหน้าอาคาร/งาน)', 'primary', 'signature'));
    // จัดซื้อ-จ้าง (owner, 11 Dec 2026): the result is recorded first and the job STAYS in จัดซื้อ-จ้าง; later the technician closes it as ซ่อมเสร็จ / จัดซื้อจัดจ้างเสร็จแล้ว
    if (x.status === 'waiting_procurement' && procOk(x)) btns.push(...(x.proc_rec_at ? [] : [b('resume', 'กลับมาซ่อมต่อ', 'secondary', 'play')]),
      ...(x.proc_head_ok === true ? [b('done', x.proc_rec_at ? 'แก้ไขผลการดำเนินงาน' : 'บันทึกผลการดำเนินงาน', x.proc_rec_at ? 'secondary' : 'primary', 'clipboard-pen')] : []),
      ...(x.proc_rec_at ? [b('pclose', 'อัปเดตสถานะ: จัดซื้อ-จ้างเสร็จ / ซ่อมเสร็จ', 'primary', 'circle-check')] : []));
    if ((x.requester_id === me() && ['draft', 'pending_approval'].includes(x.status)) || (Store.has('admin') && !['completed', 'cancelled'].includes(x.status))) btns.push(b('cancel', 'ยกเลิกคำร้อง', 'ghost', 'ban'));
    if (x.status !== 'draft') btns.push(b('print', 'พิมพ์ / PDF', 'secondary', 'printer'));
    const jobInv = Store.staff() && !['draft', 'pending_approval', 'rejected', 'cancelled'].includes(x.status);
    const signImg = (p, who) => (p ? `<div><div class="muted small">${esc(who)}</div>${pic(p, `class="rp-sign-img" alt="ลายมือชื่อ${esc(who)}"`)}</div>` : '');
    setPage(x.doc_no || 'ร่างคำร้อง', `<div class="page-head acts-only"><div class="actions" style="flex-wrap:wrap">${btns.join('')}</div></div>
      <div class="card"><div class="card-head"><h3>${icon((CAT[x.category] || [])[1] || 'wrench')} ${esc(catText(x.category))} · ${esc(x.doc_no || 'ร่าง')}</h3>${badge(x.status)}</div><div class="card-body"><div class="rp-kv">
        ${kv('รายการ', esc(x.item))}${kv('หมายเลขครุภัณฑ์', esc(x.asset_no || ''))}${kv('สถานที่', esc([x.building && 'อาคาร ' + x.building, x.room && 'ห้อง ' + x.room, x.place].filter(Boolean).join(' · ')))}
        ${kv('อาการ', esc(x.symptom || ''))}${kv('ความเร่งด่วน', esc(URG[x.urgency] || ''))}
        ${kv('ผู้แจ้ง', esc([x.requester_name, x.position, x.department].filter(Boolean).join(' · ')))}${kv('หัวหน้าอาคาร / งาน', esc(x.building_head || ''))}${kv('เบอร์โทร', x.phone ? `<a href="tel:${esc(x.phone)}">${esc(x.phone)}</a>` : '')}
        ${kv('วันที่แจ้ง', x.submitted_at ? fmtDate(x.submitted_at, true) : '')}
        ${kv('ผลอนุมัติ', x.approve_at ? `${esc(x.status === 'rejected' ? 'ไม่อนุมัติ' : 'อนุมัติ')} โดย ${esc(x.approve_name)} · ${fmtDate(x.approve_at, true)}${x.approve_note ? '<br>' + esc(x.approve_note) : ''}` : '')}
        ${kv('ช่างผู้รับผิดชอบ', x.assign_name ? esc(x.assign_name) + ` <span class="muted small">(มอบหมายโดย ${esc(x.assign_by_name || '')})</span>` : '')}
        ${kv('จัดซื้อ-จ้าง', esc(x.wait_note || ''))}
        ${x.status === 'waiting_procurement' && !x.proc_head_at ? kv('หัวหน้าอาคาร/งาน', `<span class="badge b-warning">รอลงนามเห็นชอบ</span> ${esc(x.building_head || '')}<div class="muted small">บันทึกผลได้หลังหัวหน้าอาคาร/งานเห็นชอบ</div>`) : ''}
        ${x.status === 'waiting_procurement' && x.proc_rec_at ? kv('สถานะงาน', `<span class="badge b-info">บันทึกผลแล้ว · รอจัดซื้อ-จ้างเสร็จ</span> <span class="muted small">${fmtDate(x.proc_rec_at, true)}</span>`) : ''}
        ${x.proc_close ? kv('ปิดงานจัดซื้อ-จ้าง', `<span class="badge b-success">${esc(PCLOSE[x.proc_close] || '')}</span>${x.done_at ? ` <span class="muted small">${fmtDate(x.done_at, true)}</span>` : ''}`) : ''}
        ${x.proc_head_at ? kv('หัวหน้าอาคาร/งาน', `${x.proc_head_ok ? '<span class="badge b-success">เห็นชอบจัดซื้อ-จ้าง</span>' : '<span class="badge b-danger">ไม่เห็นชอบ</span>'} ${esc(x.proc_head_name || '')} · ${fmtDate(x.proc_head_at, true)}${x.proc_head_note ? '<br>' + esc(x.proc_head_note) : ''}`) : ''}
        ${kv('การดำเนินงาน', esc(x.work_note || ''))}${kv('ผลการซ่อม', esc(RES[x.result] || ''))}
        ${kv('วัสดุที่ใช้', (x.materials || []).map((m) => esc(`${m.name} ${m.qty} ${m.unit}${Number(m.cost) ? ' · ' + Number(m.cost).toLocaleString('th-TH') + ' บาท' : ''}`)).join('<br>'))}
        ${kv('ค่าใช้จ่ายจริง', x.cost != null ? Number(x.cost).toLocaleString('th-TH') + ' บาท' : '')}${kv('ยกเลิก', esc(x.status === 'cancelled' ? x.cancel_note || 'ผู้แจ้งยกเลิกเอง' : ''))}
      </div>
      ${(x.photos || []).length ? `<h4>รูปก่อนซ่อม</h4><div class="rp-photos">${x.photos.map((p) => pic(p)).join('')}</div>` : ''}
      ${(x.after_photos || []).length ? `<h4>รูปหลังซ่อม</h4><div class="rp-photos">${x.after_photos.map((p) => pic(p)).join('')}</div>` : ''}
      <div class="rp-photos" style="margin-top:12px;gap:24px">${signImg(x.requester_sign, 'ผู้ขอรับบริการ')}${signImg(x.approve_sign, 'ผู้อนุมัติ')}${signImg(x.proc_head_sign, 'หัวหน้าอาคาร/งาน')}${signImg(x.done_sign, 'ผู้ปฏิบัติงาน')}</div>
      </div></div>
      ${jobInv ? `<div class="card" id="job-inv"><div class="card-head"><h3>${icon('package')} พัสดุที่เบิกใช้ในงานนี้</h3></div><div class="card-body muted">กำลังโหลด…</div></div>` : ''}
      <div class="card"><div class="card-head"><h3>${icon('history')} ประวัติการดำเนินการ</h3></div><div class="card-body"><ul class="rp-log">
        ${(x.log || []).slice().reverse().map((l) => `<li><b>${esc(ACT[l.action] || l.action)}</b> · ${esc(l.name || '')} · <span class="muted small">${fmtDate(l.at, true)}</span>${l.note ? `<div class="muted">${esc(l.note)}</div>` : ''}</li>`).join('')}</ul></div></div>`);
    $('#content').querySelectorAll('[data-act]').forEach((el) => el.addEventListener('click', () => doAct(x, el.dataset.act)));
    if (jobInv) fillJobInv(x);
  }

  async function after(msg, id) { await Store.loadNew(); UI.toast(msg, 'success'); render(); }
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
      if (a === 'wait') {
        UI.dialog({ title: 'ส่งจัดซื้อ-จ้าง ' + x.doc_no, submitLabel: 'ส่งจัดซื้อ-จ้าง', submitClass: 'primary',
          body: `<div class="notice info">ใช้เมื่อช่างภายในซ่อมเองไม่ได้ ต้องซื้อวัสดุ / อะไหล่ หรือจ้างช่างภายนอก · ผู้แจ้งและผู้อนุมัติได้รับแจ้งเตือน</div>
            <div class="field full"><label>ประเภท <span class="req">*</span></label><select class="select" name="kind" required><option value="">— เลือก —</option><option>จัดซื้อวัสดุ / อะไหล่</option><option>จัดจ้างช่างภายนอก</option><option>จัดซื้อและจัดจ้าง</option></select></div>
            <div class="field full"><label>เหตุผลที่ซ่อมเองไม่ได้ และรายการที่ต้องจัดซื้อ-จ้าง <span class="req">*</span></label><textarea class="input" name="note" rows="3" maxlength="900" required minlength="3" placeholder="เช่น คอมเพรสเซอร์เสีย ต้องซื้อใหม่ 1 ตัว"></textarea></div>`,
          onSubmit: async (v) => { await Store.act(x.id, 'wait', { note: `${v.kind}: ${v.note}` }); await after('ส่งจัดซื้อ-จ้างแล้ว'); } });
        return;
      }
      if (a === 'head') {
        const d = UI.dialog({ title: 'หัวหน้าอาคาร/งาน · ' + x.doc_no, submitLabel: 'ลงนาม', submitClass: 'primary',
          body: `<div class="notice info">ช่างภายในซ่อมไม่ได้ ต้องจัดซื้อ-จ้าง: ${esc(x.wait_note || '')}</div><div class="muted">${esc(catText(x.category))} · ${esc(x.item)}</div>
            <div class="field full"><label>ความเห็น <span class="req">*</span></label><div class="chips"><label class="chip"><input type="radio" name="ok" value="1" required checked> เห็นชอบจัดซื้อ-จ้าง</label><label class="chip"><input type="radio" name="ok" value="0"> ไม่เห็นชอบ (กลับไปซ่อมต่อ)</label></div></div>
            <div class="field full"><label>หมายเหตุ (ต้องใส่เมื่อไม่เห็นชอบ)</label><textarea class="input" name="note" rows="2" maxlength="1000"></textarea></div>${signField('หัวหน้าอาคาร/งาน')}`,
          onSubmit: async (v) => {
            const ok = v.ok === '1';
            if (!ok && String(v.note || '').trim().length < 3) throw new Error('ใส่เหตุผลที่ไม่เห็นชอบ');
            if (pad.empty()) throw new Error('ลงลายมือชื่อก่อน');
            const sign = await Store.upload(x.id, 'sign-head', await pad.blob());
            await Store.act(x.id, 'proc_head', { ok, note: v.note || '', sign });
            return after(ok ? 'ลงนามเห็นชอบจัดซื้อ-จ้างแล้ว' : 'บันทึกไม่เห็นชอบแล้ว งานกลับไปซ่อมต่อ');
          } });
        const pad = signPad(d.form);
        return;
      }
      if (a === 'reject') {
        UI.dialog({ title: 'ไม่อนุมัติ ' + x.doc_no, submitLabel: 'ไม่อนุมัติ', submitClass: 'accent',
          body: `<div class="field full"><label>เหตุผลที่ไม่อนุมัติ <span class="req">*</span></label><textarea class="input" name="note" rows="3" maxlength="1000" required minlength="3"></textarea></div>`,
          onSubmit: async (v) => { await Store.act(x.id, a, { note: v.note }); await after('บันทึกไม่อนุมัติแล้ว'); } });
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
      if (a === 'pclose') {
        UI.dialog({ title: 'อัปเดตสถานะงานจัดซื้อ-จ้าง ' + x.doc_no, submitLabel: 'ปิดงาน', submitClass: 'primary',
          body: `<div class="notice info">ผลการดำเนินงานบันทึกไว้แล้ว · ปิดงานเมื่อการจัดซื้อ-จ้างเสร็จและซ่อมเรียบร้อย</div>
            <div class="field full"><label>สถานะ <span class="req">*</span></label><div class="chips"><label class="chip"><input type="radio" name="close" value="procured" required> จัดซื้อจัดจ้างเสร็จแล้ว</label><label class="chip"><input type="radio" name="close" value="fixed"> ซ่อมเสร็จ</label></div></div>
            <div class="field full"><label>หมายเหตุ (ไม่บังคับ)</label><textarea class="input" name="note" rows="2" maxlength="1000"></textarea></div>`,
          onSubmit: async (v) => { await Store.act(x.id, 'proc_close', { close: v.close, note: v.note || '' }); await after('ปิดงานแล้ว · ' + PCLOSE[v.close]); } });
        return;
      }
      if (a === 'done') {
        const rec = x.status === 'waiting_procurement';
        let after_photos = rec && x.proc_rec_at ? [...(x.after_photos || [])] : [];
        // what was withdrawn from the store for this job (minus returns) fills the materials list; free rows can be added
        let used = [];
        try { used = jobUsage(await Store.moves({ request: x.id, limit: 500 })); } catch (e) { /* the store may not be installed yet: free rows only */ }
        const r2 = (v) => String(Math.round(v * 100) / 100);
        const total = used.reduce((s, u) => s + u.value, 0);
        const row = (m = {}) => `<div class="row"><input class="input" data-k="name" maxlength="100" placeholder="วัสดุ" value="${esc(m.name || '')}"><input class="input" data-k="qty" inputmode="decimal" placeholder="จำนวน" value="${esc(m.qty || '')}"><input class="input" data-k="unit" maxlength="20" placeholder="หน่วย" value="${esc(m.unit || '')}"><input class="input" data-k="cost" inputmode="decimal" placeholder="บาท" value="${esc(m.cost || '')}"><button type="button" class="btn ghost sm" data-rmrow aria-label="ลบแถว">✕</button></div>`;
        const rows0 = rec && x.proc_rec_at && (x.materials || []).length ? x.materials.map((m) => row({ name: m.name, qty: String(m.qty), unit: m.unit, cost: String(m.cost) })).join('') : used.length ? used.map((u) => row({ name: (u.it ? u.it.name : 'พัสดุ').slice(0, 100), qty: r2(u.qty), unit: u.it ? u.it.unit : '', cost: u.value.toFixed(2) })).join('') : row();
        const d = UI.dialog({ title: (rec ? 'บันทึกผลการดำเนินงาน ' : 'บันทึกผลการซ่อม ') + x.doc_no, size: 'lg', submitLabel: rec ? 'บันทึกผล (งานยังอยู่ในจัดซื้อ-จ้าง)' : 'บันทึกผลและปิดงาน',
          body: `${rec ? '<div class="notice info">งานจัดซื้อ-จ้าง: บันทึกผลแล้วงานยังอยู่ในสถานะจัดซื้อ-จ้าง · เมื่อจัดซื้อ-จ้างเสร็จ กด "อัปเดตสถานะ" เพื่อปิดงาน</div>' : ''}<div class="form-grid">
            <div class="field full"><label>รายละเอียดการดำเนินงาน <span class="req">*</span></label><textarea class="input" name="work_note" rows="3" maxlength="2000" required minlength="3"></textarea></div>
            <div class="field"><label>ผลการซ่อม <span class="req">*</span></label><select class="select" name="result" required><option value="">— เลือก —</option>${Object.entries(RES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
            <div class="field"><label>ค่าใช้จ่ายจริง (บาท)</label><input class="input" name="cost" inputmode="decimal" pattern="[0-9]{1,8}(\\.[0-9]{1,2})?" value="${total > 0 ? total.toFixed(2) : ''}"></div>
            <div class="field full rp-mat"><label>รายการวัสดุที่ใช้</label>${used.length ? `<div class="help">เติมจากพัสดุที่เบิกในระบบให้แล้ว ${used.length} รายการ (มูลค่าตามราคาเฉลี่ยของคลัง) · แก้ไขหรือเพิ่มของที่ซื้อเองได้</div>` : ''}<div id="mat">${rows0}</div><button type="button" class="btn ghost sm" id="mat-add">${icon('plus', 'i16')}เพิ่มแถว</button></div>
            <div class="field full"><label>รูปหลังซ่อม (ไม่เกิน 5 รูป)</label><div class="rp-photos" id="af-ph"></div><label class="btn secondary sm" style="margin-top:8px;width:max-content">${icon('camera', 'i16')}เพิ่มรูป<input type="file" accept="image/*" multiple hidden id="af-file"></label></div>
            ${signField('ผู้ปฏิบัติงาน')}</div>`,
          onSubmit: async (v) => {
            if (pad.empty()) throw new Error('ลงลายมือชื่อผู้ปฏิบัติงานก่อน');
            const mats = [...d.form.querySelectorAll('#mat .row')].map((r) => Object.fromEntries([...r.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.value.trim()]))).filter((m) => m.name);
            if (mats.some((m) => (m.qty && !/^\d{1,7}(\.\d{1,2})?$/.test(m.qty)) || (m.cost && !/^\d{1,9}(\.\d{1,2})?$/.test(m.cost)))) throw new Error('จำนวน / ราคาวัสดุเป็นตัวเลขเท่านั้น');
            const sign = await Store.upload(x.id, 'sign-done', await pad.blob());
            await Store.act(x.id, 'done', { work_note: v.work_note, result: v.result, cost: v.cost || '', materials: mats.map((m) => ({ name: m.name, qty: m.qty || '0', unit: m.unit, cost: m.cost || '0' })), after_photos, sign });
            return after(rec ? 'บันทึกผลแล้ว · งานยังอยู่ในจัดซื้อ-จ้าง' : 'บันทึกผลการซ่อมแล้ว งานเสร็จสิ้น');
          } });
        if (rec && x.proc_rec_at) { d.form.work_note.value = x.work_note || ''; d.form.result.value = x.result || ''; if (x.cost != null) d.form.cost.value = String(x.cost); }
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
  /* the school's paper form "ใบคำร้องขอดำเนินการซ่อมงานอาคารสถานที่ และงานสาธารณูปโภค" (owner sent a filled example, 8 Dec 2026) */
  function formHtml(x) {
    const at = x.submitted_at ? new Date(x.submitted_at) : null;
    const th = (o) => (at ? at.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', ...o }) : '');
    // filled-in value; no dotted line any more (owner, 8 Dec 2026) except under the work report ('keep'); 'c' = centred in its space (the date)
    const dot = (v, w = '', cls = '') => `<span class="dot${cls ? ' ' + cls : ''}"${w ? ` style="min-width:${w}"` : ''}>${v ? esc(v) : '&nbsp;'}</span>`;
    const tick = (on) => `<span class="box">${on ? '✓' : ''}</span>`;
    const signAt = (p) => (p ? pic(p, 'alt=""') : '');
    const dr = at ? at.toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', hour12: false }).replace(',', '') : '';
    const mats = (x.materials || []).map((m) => `${m.name} ${m.qty} ${m.unit}`).join(', ');
    const report = [x.wait_note && 'จัดซื้อ-จ้าง: ' + x.wait_note, x.work_note, x.result && 'ผลการซ่อม: ' + (RES[x.result] || x.result), mats && 'วัสดุที่ใช้: ' + mats,
      x.cost != null && 'ค่าใช้จ่าย ' + Number(x.cost).toLocaleString('th-TH') + ' บาท', x.done_at && 'เสร็จเมื่อ ' + fmtDate(x.done_at, true)].filter(Boolean).join(' · ');
    const ok = x.approve_at && x.status !== 'rejected', no = x.status === 'rejected';
    return `<div class="rq rq2">
      <div class="fname">${esc(pdfName(x))}</div>
      <div class="docno">${esc(x.doc_no || 'ร่าง')}</div>
      <div class="logo"><img src="img/school-logo.png?v=20261208h" alt=""></div>
      <h2>ใบคำร้องขอดำเนินการซ่อมงานอาคารสถานที่ และงานสาธารณูปโภค<br>โรงเรียนธรรมศาสตร์คลองหลวงวิทยาคม</h2>
      <p class="r">วันที่ ${dot(th({ day: 'numeric' }), '50px', 'c')} เดือน ${dot(th({ month: 'long' }), '110px', 'c')} พ.ศ. ${dot(th({ year: 'numeric' }).replace(/[^0-9]/g, ''), '60px', 'c')}</p>
      <p>เรียน ผู้อำนวยการ โรงเรียนธรรมศาสตร์คลองหลวงวิทยาคม</p>
      <p class="ind">ข้าพเจ้า ${dot(x.requester_name, '160px')} ตำแหน่ง ${dot(x.position, '70px')} เบอร์โทรศัพท์ (มือถือ) ${dot(x.phone, '110px')}
        ฝ่ายบริหาร/กลุ่มสาระฯ/งาน ${dot(x.department, '220px')} มีความประสงค์ขอแจ้งรายการวัสดุ อุปกรณ์ ชำรุดเสียหาย เพื่อดำเนินการปรับปรุง แก้ไข ดังรายการต่อไปนี้</p>
      <table class="rqg"><tr><th>รายการที่ประสงค์ดำเนินการซ่อม</th><th>รายละเอียด</th></tr>
        <tr><td><p>${dot(x.item, '90%')}</p><p class="muted2">ประเภทงาน: ${esc(catText(x.category))}${x.urgency && x.urgency !== 'normal' ? ' · ' + esc(URG[x.urgency]) : ''}</p>
          <p>รูปภาพที่แจ้งซ่อม</p><div class="photo">${(x.photos || [])[0] ? pic(x.photos[0], 'alt=""') : ''}</div></td>
        <td><p>หมายเลขครุภัณฑ์ (ถ้ามี) ${dot(x.asset_no, '150px')}</p><p>หมายเลขห้อง ${dot(x.room, '60px')} อาคาร ${dot(x.building, '70px')}</p>
          <p>บริเวณสถานที่ ${dot(x.place, '170px')}</p><p>อาการที่ต้องแก้ไข</p><p>${dot(x.symptom, '95%')}</p></td></tr></table>
      <div class="two">
        <div class="sg">ลงชื่อ <span class="sl">${signAt(x.requester_sign)}</span> ผู้ขอรับบริการ<div>(${dot(x.requester_name, '180px')})</div>
          <div class="tiny">${dr ? 'DR : ' + esc(dr) : ''}</div></div>
        <div class="sg">ลงชื่อ <span class="sl">${x.proc_head_ok ? signAt(x.proc_head_sign) : ''}</span> หัวหน้าอาคาร/งาน<div>(${dot(x.building_head, '180px')})</div></div>
      </div>
      <p class="sec2">รายงานผลการดำเนินการแจ้งซ่อมงานอาคารสถานที่ และงานสาธารณูปโภค</p>
      <p>${dot(report, '100%', 'keep')}</p>
      <div class="two"><div></div>
        <div class="sg">ลงชื่อ <span class="sl">${x.status === 'completed' ? signAt(x.done_sign) : ''}</span><div>( ${esc((WORK_HEAD[x.category] || [''])[0])} )</div><div>หัวหน้างาน ${esc((WORK_HEAD[x.category] || ['', 'สาธารณูปโภค'])[1])}</div></div></div>
      <div class="two">
        <div class="sg l">ความเห็นรองผู้อำนวยการ<div>${tick(ok)} อนุมัติดำเนินการ</div><div>${tick(no)} ไม่อนุมัติ</div>${x.approve_note ? `<div class="muted2">${esc(x.approve_note)}</div>` : ''}</div>
        <div class="sg">ลงชื่อ <span class="sl"></span><div>( ${esc(DEPUTY[0])} )</div><div>${esc(DEPUTY[1])}</div></div></div>
      ${(x.after_photos || []).length ? `<div class="after"><p>รูปหลังซ่อม</p><div class="pics">${x.after_photos.map((p) => pic(p, 'alt=""')).join('')}</div></div>` : ''}
    </div>`;
  }
  // e.g. "ศิริชัยชาญ ณ สงขลา 08_12_2026 09_13_59" (Bangkok time of sending; characters a file name may not hold are removed)
  function pdfName(x) {
    const at = new Date(x.submitted_at || x.created_at || Date.now());
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      .formatToParts(at).map((q) => [q.type, q.value]));
    const name = String(x.requester_name || 'แจ้งซ่อม').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
    return `${name} ${p.day}_${p.month}_${p.year} ${p.hour === '24' ? '00' : p.hour}_${p.minute}_${p.second}`;
  }
  // a signature picture → the same picture cut to its strokes (+ margin); on any failure the original stays
  async function trimSignImg(img) {
    try {
      if (!img.src) return;
      const res = await fetch(img.src); if (!res.ok) return;
      const bm = await createImageBitmap(await res.blob());
      const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height;
      const g = c.getContext('2d'); g.drawImage(bm, 0, 0);
      const px = g.getImageData(0, 0, c.width, c.height).data;
      let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
      for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) { const i = (y * c.width + x) * 4; if (px[i] < 200 || px[i + 1] < 200) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
      if (x1 < 0) return;
      const m = 6; x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(c.width - 1, x1 + m); y1 = Math.min(c.height - 1, y1 + m);
      const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
      o.getContext('2d').drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
      await new Promise((ok) => { img.onload = img.onerror = ok; img.src = o.toDataURL('image/png'); });
    } catch (e) { /* keep the original */ }
  }
  async function printForm(x) {
    const html = formHtml(x);
    const sheet = $('#print-sheet');
    sheet.innerHTML = html;
    await UI.hydratePhotos(sheet);
    // signatures saved before 8 Dec 2026 still carry the empty canvas around them: cut each to its strokes so it sits centred on its line
    await Promise.all([...sheet.querySelectorAll('.sl img')].map(trimSignImg));
    await Promise.all([...sheet.querySelectorAll('img')].map((i) => (i.complete ? 0 : new Promise((ok) => { i.onload = i.onerror = ok; }))));
    // TH Sarabun New is loaded only for the form: wait for it so the print is not in the fallback font
    try { await Promise.all([document.fonts.load('16pt "TH Sarabun New"'), document.fonts.load('bold 16pt "TH Sarabun New"')]); } catch (e) { /* print anyway */ }
    // "Save as PDF" names the file after the page title: requester + request time, like the school's old files (owner, 8 Dec 2026)
    const title = document.title;
    document.title = pdfName(x);
    document.body.classList.add('printing-sheet');
    const done = () => { document.body.classList.remove('printing-sheet'); sheet.innerHTML = ''; document.title = title; window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  }

  /* ================= คลังพัสดุ (phase 2) =================
     Stock moves only through inv_move / inv_import in the database (row-locked, never below 0, every move logged).
     Read: anyone with a repair role + Student Life admins. Buttons follow Store.keeper() / the assigned technician; the DB checks again. */
  const ICAT = { ...CAT, GEN: ['วัสดุทั่วไป', 'package'] };
  const KIND = { in: ['รับเข้า', 'b-success'], out: ['เบิก', 'b-warning'], return: ['คืน', 'b-info'], adjust: ['ปรับยอด', 'b-neutral'] };
  const NUMRE = /^\d{1,9}(\.\d{1,2})?$/;
  const n2 = (v) => Number(v || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
  const baht = (v) => Number(v || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const isLow = (it) => it.active && Number(it.min_qty) > 0 && Number(it.qty) <= Number(it.min_qty);
  const itemOf = (id) => Store.items.find((i) => i.id === id);
  const docOf = (rid) => { const r = Store.list.find((x) => x.id === rid); return r ? r.doc_no || 'ร่าง' : 'งานซ่อม'; };
  const numIn = (v) => String(v || '').replace(/,/g, '').trim();
  const ymOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const monthRange = (ym) => { const [y, m] = ym.split('-').map(Number); return [new Date(y, m - 1, 1).toISOString(), new Date(y, m, 1).toISOString()]; };
  const monthOpts = (sel) => { const d = new Date(); d.setDate(1); const o = []; for (let i = 0; i < 12; i++) { const ym = ymOf(d); o.push(`<option value="${ym}" ${ym === sel ? 'selected' : ''}>${esc(d.toLocaleDateString('th-TH', { month: 'long', year: 'numeric' }))}</option>`); d.setMonth(d.getMonth() - 1); } return o.join(''); };
  const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\n');
  const canJobMove = (x) => (x.assign_to === me() && ['assigned', 'in_progress', 'waiting_procurement'].includes(x.status))
    || (Store.keeper() && ['approved', 'assigned', 'in_progress', 'waiting_procurement'].includes(x.status));

  // net use of one job per item (withdrawals minus returns), valued at the cost recorded on each move
  function jobUsage(mv) {
    const m = new Map();
    mv.filter((v) => v.kind === 'out' || v.kind === 'return').forEach((v) => {
      const r = m.get(v.item_id) || { item_id: v.item_id, qty: 0, value: 0 };
      r.qty -= Number(v.qty); r.value -= Number(v.qty) * Number(v.unit_cost);
      m.set(v.item_id, r);
    });
    return [...m.values()].filter((r) => r.qty > 0.004).map((r) => ({ ...r, value: Math.round(r.value * 100) / 100, it: itemOf(r.item_id) }));
  }

  function movesTable(mv, withItem = true) {
    if (!mv.length) return UI.empty('ยังไม่มีความเคลื่อนไหว', 'inbox');
    return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>วันที่</th>${withItem ? '<th>พัสดุ</th>' : ''}<th>รายการ</th><th>จำนวน</th><th>คงเหลือ</th><th>งานซ่อม</th><th>ผู้ทำรายการ</th><th>หมายเหตุ</th></tr></thead><tbody>
      ${mv.map((m) => { const it = itemOf(m.item_id) || {}; const q = Number(m.qty);
        return `<tr><td>${fmtDate(m.at, true)}</td>${withItem ? `<td>${esc(it.code || '')}<div class="muted small">${esc(it.name || '')}</div></td>` : ''}
        <td><span class="badge ${KIND[m.kind][1]}">${esc(KIND[m.kind][0])}</span></td><td>${q > 0 ? '+' : ''}${n2(q)} ${esc(it.unit || '')}</td><td>${n2(m.qty_after)}</td>
        <td>${m.request_id ? `<a href="#/r/${esc(m.request_id)}">${esc(docOf(m.request_id))}</a>` : '-'}</td><td>${esc(m.by_name || '')}</td>
        <td>${esc([m.ref, m.note].filter(Boolean).join(' · '))}</td></tr>`; }).join('')}</tbody></table></div>`;
  }

  let invSeq = 0;
  async function invPage(q) {
    if (!Store.staff()) return setPage('คลังพัสดุ', `<div class="card"><div class="card-body">${UI.empty('เฉพาะผู้ที่มีบทบาทในระบบแจ้งซ่อม', 'lock')}</div></div>`);
    const seq = ++invSeq, tab = q.get('tab') || 'items', I = Store.items, act = I.filter((i) => i.active), k = Store.keeper();
    const value = act.reduce((s, i) => s + Number(i.qty) * Number(i.avg_cost), 0);
    const head = `<div class="page-head acts-only"><div class="actions" style="flex-wrap:wrap">
        ${k ? `<button class="btn primary" data-inv="add">${icon('plus', 'i16')}เพิ่มพัสดุ</button><button class="btn green" data-inv="import">${icon('file-spreadsheet', 'i16')}นำเข้าจาก Excel</button><button class="btn amber" data-inv="general">${icon('package-minus', 'i16')}เบิกใช้ทั่วไป</button>` : ''}
        <button class="btn blue" data-inv="csv">${icon('download', 'i16')}ส่งออกยอดคงเหลือ (CSV)</button></div></div>
      <div class="cards-row">${card('รายการพัสดุ', act.length, 'inv', 'tone-navy', 'package')}${card('ใกล้หมด (ถึงจุดสั่งซื้อ)', act.filter(isLow).length, 'inv?low=1', 'tone-amber', 'triangle-alert')}
        ${card('หมดคลัง', act.filter((i) => Number(i.qty) === 0).length, 'inv?out=1', 'tone-red', 'package-x')}${card('มูลค่าคงคลัง (บาท)', Math.round(value).toLocaleString('th-TH'), 'inv?tab=report', 'tone-green', 'wallet')}</div>
      <div class="tabs" role="tablist">${[['items', 'รายการพัสดุ', ''], ['moves', 'ความเคลื่อนไหว', '?tab=moves'], ['report', 'รายงานประจำเดือน', '?tab=report']]
        .map(([t, l, h]) => `<button type="button" role="tab" class="${tab === t ? 'on' : ''}" data-href="#/inv${h}">${l}</button>`).join('')}</div>`;
    const bind = () => $('#content').querySelectorAll('[data-inv]').forEach((b) => b.addEventListener('click', () => invAct(b.dataset.inv, b.dataset.id)));

    if (tab === 'items') {
      const s = (q.get('q') || '').trim().toLowerCase(), cat = q.get('cat') || '', all = q.get('all') === '1';
      let L = I.filter((i) => all || i.active);
      if (cat) L = L.filter((i) => i.category === cat);
      if (q.get('low') === '1') L = L.filter(isLow);
      if (q.get('out') === '1') L = L.filter((i) => i.active && Number(i.qty) === 0);
      if (s) L = L.filter((i) => [i.code, i.name, i.place, i.note].join(' ').toLowerCase().includes(s));
      setPage('คลังพัสดุ', `${head}<div class="card"><div class="card-body"><form class="toolbar" id="iflt">
          <div class="field grow"><label>ค้นหา</label><input class="input" name="q" value="${esc(q.get('q') || '')}" placeholder="รหัส ชื่อ ที่เก็บ"></div>
          <div class="field"><label>ประเภท</label><select class="select" name="cat"><option value="">ทุกประเภท</option>${Object.entries(ICAT).map(([c, v]) => `<option value="${c}" ${c === cat ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></div>
          <label class="chip" style="align-self:flex-end"><input type="checkbox" name="all" value="1" ${all ? 'checked' : ''}> แสดงที่เลิกใช้</label>
        </form>${!I.length ? UI.empty(k ? 'ยังไม่มีพัสดุ · กด "เพิ่มพัสดุ" หรือ "นำเข้าจาก Excel"' : 'ยังไม่มีพัสดุในคลัง', 'package') : !L.length ? UI.empty('ไม่พบรายการ', 'search-x')
          : `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>รหัส</th><th>ชื่อพัสดุ</th><th>ประเภท</th><th>คงเหลือ</th><th>จุดสั่งซื้อ</th><th>ที่เก็บ</th><th>ราคาเฉลี่ย</th><th></th></tr></thead><tbody>
          ${L.map((i) => `<tr><td>${esc(i.code)}</td><td>${esc(i.name)}${i.active ? '' : ' <span class="badge b-neutral">เลิกใช้</span>'}</td><td>${esc(ICAT[i.category][0])}</td>
            <td><b class="${isLow(i) ? 'inv-low' : ''}">${n2(i.qty)}</b> ${esc(i.unit)}${isLow(i) ? ` <span class="badge ${Number(i.qty) === 0 ? 'b-danger' : 'b-warning'}">${Number(i.qty) === 0 ? 'หมด' : 'ใกล้หมด'}</span>` : ''}</td>
            <td>${Number(i.min_qty) ? n2(i.min_qty) : '-'}</td><td>${esc(i.place || '')}</td><td>${baht(i.avg_cost)}</td>
            <td><button class="btn secondary sm" data-inv="view" data-id="${esc(i.id)}">${icon('eye', 'i16')}ดู</button></td></tr>`).join('')}</tbody></table></div>`}</div></div>`);
      const f = $('#iflt');
      const go = () => { const p = new URLSearchParams(); ['q', 'cat'].forEach((n) => { if (f[n].value) p.set(n, f[n].value); }); if (f.all.checked) p.set('all', '1'); ['low', 'out'].forEach((n) => { if (q.get(n)) p.set(n, q.get(n)); }); location.hash = `#/inv${p.toString() ? '?' + p : ''}`; };
      f.cat.addEventListener('change', go); f.all.addEventListener('change', go);
      f.addEventListener('submit', (e) => { e.preventDefault(); go(); });
      return bind();
    }

    // moves / report: one month at a time, read when the tab opens
    const ym = /^\d{4}-\d{2}$/.test(q.get('m') || '') ? q.get('m') : ymOf(new Date()), kind = KIND[q.get('k')] ? q.get('k') : '';
    const bar = `<form class="toolbar" id="mflt"><div class="field"><label>เดือน</label><select class="select" name="m">${monthOpts(ym)}</select></div>
      ${tab === 'moves' ? `<div class="field"><label>รายการ</label><select class="select" name="k"><option value="">ทุกรายการ</option>${Object.entries(KIND).map(([c, v]) => `<option value="${c}" ${c === kind ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></div>` : ''}
      <button type="button" class="btn blue" data-inv="csvmoves" style="align-self:flex-end">${icon('download', 'i16')}ส่งออกเดือนนี้ (CSV)</button></form>`;
    setPage('คลังพัสดุ', `${head}<div class="card"><div class="card-body">${bar}<div class="muted">กำลังโหลด…</div></div></div>`);
    let mv;
    try { const [from, to] = monthRange(ym); mv = await Store.moves({ from, to }); } catch (e) { if (seq === invSeq) UI.toast('โหลดไม่สำเร็จ: ' + e.message, 'error'); return; }
    if (seq !== invSeq) return; // the person moved on
    invPage.month = mv;
    let body;
    if (tab === 'moves') body = movesTable(kind ? mv.filter((m) => m.kind === kind) : mv);
    else {
      const val = (m) => Number(m.qty) * Number(m.unit_cost);
      const ins = mv.filter((m) => m.kind === 'in'), use = mv.filter((m) => m.kind === 'out' || m.kind === 'return');
      const inVal = ins.reduce((s, m) => s + val(m), 0), useVal = -use.reduce((s, m) => s + val(m), 0);
      const byCat = {}; Object.keys(ICAT).forEach((c) => { byCat[c] = { inV: 0, useV: 0, stock: 0, n: 0 }; });
      mv.forEach((m) => { const it = itemOf(m.item_id); if (!it) return; if (m.kind === 'in') byCat[it.category].inV += val(m); if (m.kind === 'out' || m.kind === 'return') byCat[it.category].useV -= val(m); });
      act.forEach((i) => { byCat[i.category].stock += Number(i.qty) * Number(i.avg_cost); byCat[i.category].n += 1; });
      const per = new Map(); use.forEach((m) => { const r = per.get(m.item_id) || { q: 0, v: 0 }; r.q -= Number(m.qty); r.v -= val(m); per.set(m.item_id, r); });
      const top = [...per.entries()].filter(([, r]) => r.q > 0).sort((a, b) => b[1].v - a[1].v).slice(0, 10);
      const jobs = new Set(use.filter((m) => m.request_id).map((m) => m.request_id));
      body = `<div class="inv-sum"><div>รับเข้า<b>${baht(inVal)}</b><span class="muted small">${ins.length} ครั้ง · บาท</span></div><div>เบิกใช้ (สุทธิ)<b>${baht(useVal)}</b><span class="muted small">บาท</span></div>
          <div>งานซ่อมที่เบิกพัสดุ<b>${jobs.size}</b><span class="muted small">งาน</span></div><div>มูลค่าคงคลังวันนี้<b>${baht(value)}</b><span class="muted small">บาท</span></div></div>
        <h4>แยกตามประเภท</h4><div class="tbl-wrap"><table class="tbl" data-no-page><thead><tr><th>ประเภท</th><th>รายการ</th><th>รับเข้า (บาท)</th><th>เบิกใช้ (บาท)</th><th>คงคลัง (บาท)</th></tr></thead><tbody>
          ${Object.entries(byCat).map(([c, r]) => `<tr><td>${esc(ICAT[c][0])}</td><td>${r.n}</td><td>${baht(r.inV)}</td><td>${baht(r.useV)}</td><td>${baht(r.stock)}</td></tr>`).join('')}</tbody></table></div>
        <h4>พัสดุที่เบิกใช้มากที่สุด (ตามมูลค่า)</h4>${top.length ? `<div class="tbl-wrap"><table class="tbl" data-no-page><thead><tr><th>พัสดุ</th><th>จำนวน</th><th>มูลค่า (บาท)</th></tr></thead><tbody>
          ${top.map(([id, r]) => { const it = itemOf(id) || {}; return `<tr><td>${esc(it.code || '')} · ${esc(it.name || '')}</td><td>${n2(r.q)} ${esc(it.unit || '')}</td><td>${baht(r.v)}</td></tr>`; }).join('')}</tbody></table></div>` : UI.empty('เดือนนี้ยังไม่มีการเบิก', 'inbox')}`;
    }
    setPage('คลังพัสดุ', `${head}<div class="card"><div class="card-body">${bar}${body}</div></div>`);
    const f = $('#mflt');
    const go = () => { const p = new URLSearchParams({ tab }); p.set('m', f.m.value); if (f.k && f.k.value) p.set('k', f.k.value); location.hash = '#/inv?' + p; };
    f.m.addEventListener('change', go); if (f.k) f.k.addEventListener('change', go);
    bind();
  }

  async function invAct(a, id) {
    try {
      if (a === 'view') return openItem(id);
      if (a === 'add') return itemForm(null);
      if (a === 'edit') return itemForm(itemOf(id));
      if (a === 'import') return importDialog();
      if (a === 'in' || a === 'adjust') return moveDialog(a, itemOf(id));
      if (a === 'general') return moveDialog('general', id ? itemOf(id) : null);
      const day = new Date().toISOString().slice(0, 10);
      if (a === 'csv') {
        return UI.download(`คลังพัสดุ-${day}.csv`, csv([['รหัส', 'ชื่อพัสดุ', 'ประเภท', 'หน่วย', 'คงเหลือ', 'จุดสั่งซื้อ', 'ราคาเฉลี่ย', 'มูลค่า', 'ที่เก็บ', 'สถานะ'],
          ...Store.items.map((i) => [i.code, i.name, ICAT[i.category][0], i.unit, i.qty, i.min_qty, i.avg_cost, (Number(i.qty) * Number(i.avg_cost)).toFixed(2), i.place || '', i.active ? (isLow(i) ? 'ใกล้หมด' : 'ปกติ') : 'เลิกใช้'])]));
      }
      if (a === 'csvmoves') {
        const mv = invPage.month || [];
        return UI.download(`ความเคลื่อนไหวพัสดุ-${day}.csv`, csv([['วันที่', 'รหัส', 'ชื่อพัสดุ', 'รายการ', 'จำนวน', 'หน่วย', 'ราคาต่อหน่วย', 'คงเหลือหลังทำรายการ', 'งานซ่อม', 'อ้างอิง', 'หมายเหตุ', 'ผู้ทำรายการ'],
          ...mv.map((m) => { const it = itemOf(m.item_id) || {}; return [fmtDate(m.at, true), it.code, it.name, KIND[m.kind][0], m.qty, it.unit, m.unit_cost, m.qty_after, m.request_id ? docOf(m.request_id) : '', m.ref || '', m.note || '', m.by_name || '']; })]));
      }
    } catch (err) { UI.toast(err.message, 'error'); }
  }

  async function openItem(id) {
    const it = itemOf(id);
    if (!it) return;
    const k = Store.keeper(), kv = (l, v) => (v ? `<div>${esc(l)}</div><div>${v}</div>` : '');
    const btn = (a, l, cls, ic) => `<button type="button" class="btn ${cls} sm" data-inv="${a}" data-id="${esc(it.id)}">${icon(ic, 'i16')}${l}</button>`;
    const d = UI.dialog({ title: `${it.code} · ${it.name}`, size: 'lg', cancelLabel: 'ปิด',
      body: `<div class="rp-kv">${kv('ประเภท', esc(ICAT[it.category][0]))}${kv('คงเหลือ', `<b class="${isLow(it) ? 'inv-low' : ''}">${n2(it.qty)}</b> ${esc(it.unit)}`)}
        ${kv('จุดสั่งซื้อ', Number(it.min_qty) ? `${n2(it.min_qty)} ${esc(it.unit)}` : 'ไม่ได้ตั้ง')}${kv('ราคาเฉลี่ย', baht(it.avg_cost) + ' บาท / ' + esc(it.unit))}
        ${kv('มูลค่าคงคลัง', baht(Number(it.qty) * Number(it.avg_cost)) + ' บาท')}${kv('ที่เก็บ', esc(it.place || ''))}${kv('หมายเหตุ', esc(it.note || ''))}${kv('สถานะ', it.active ? 'ใช้งาน' : 'เลิกใช้')}</div>
        ${k ? `<div class="actions" style="flex-wrap:wrap;margin:12px 0">${btn('in', 'รับเข้า', 'green', 'package-plus')}${btn('general', 'เบิกใช้ทั่วไป', 'amber', 'package-minus')}${btn('adjust', 'ปรับยอด (ตรวจนับ)', 'blue', 'clipboard-check')}${btn('edit', 'แก้ไขข้อมูล', 'secondary', 'pencil')}</div>` : ''}
        <h4>ประวัติ (200 รายการล่าสุด)</h4><div id="inv-hist" class="muted">กำลังโหลด…</div>` });
    d.form.querySelectorAll('[data-inv]').forEach((b) => b.addEventListener('click', () => invAct(b.dataset.inv, it.id)));
    try {
      const mv = await Store.moves({ item: it.id, limit: 200 });
      const h = d.form.querySelector('#inv-hist');
      if (h) { h.classList.remove('muted'); h.innerHTML = movesTable(mv, false); UI.refreshIcons(); }
    } catch (e) { const h = d.form.querySelector('#inv-hist'); if (h) h.textContent = 'โหลดประวัติไม่สำเร็จ: ' + e.message; }
  }

  function itemForm(it) {
    UI.dialog({ title: it ? `แก้ไขพัสดุ ${it.code}` : 'เพิ่มรายการพัสดุ', submitLabel: 'บันทึก',
      body: `<div class="form-grid">
        <div class="field full"><label>ชื่อพัสดุ <span class="req">*</span></label><input class="input" name="name" maxlength="150" required value="${esc(it ? it.name : '')}" placeholder="เช่น หลอดไฟ LED 18W"></div>
        <div class="field"><label>หน่วยนับ <span class="req">*</span></label><input class="input" name="unit" maxlength="20" required value="${esc(it ? it.unit : '')}" placeholder="เช่น หลอด ม้วน ชิ้น"></div>
        <div class="field"><label>ประเภท</label><select class="select" name="category">${Object.entries(ICAT).map(([c, v]) => `<option value="${c}" ${(it ? it.category : 'GEN') === c ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></div>
        <div class="field"><label>ที่เก็บ</label><input class="input" name="place" maxlength="100" value="${esc(it ? it.place || '' : '')}" placeholder="เช่น ห้องเก็บของ ชั้น 2"></div>
        <div class="field"><label>จุดสั่งซื้อ (เหลือเท่านี้แล้วเตือน)</label><input class="input" name="min_qty" inputmode="decimal" pattern="[0-9,]{1,11}(\\.[0-9]{1,2})?" value="${esc(it && Number(it.min_qty) ? it.min_qty : '')}"></div>
        <div class="field full"><label>หมายเหตุ</label><input class="input" name="note" maxlength="500" value="${esc(it ? it.note || '' : '')}"></div>
        ${it ? `<label class="chip full"><input type="checkbox" name="active" ${it.active ? 'checked' : ''}> ยังใช้งานอยู่ (เอาติ๊กออก = เลิกใช้ ประวัติยังอยู่)</label>`
          : `<div class="field full"><div class="notice info">${icon('info', 'i16')} ระบบออกรหัสให้เอง · ยอดเริ่มต้นเป็น 0 ใช้ "รับเข้า" หรือ "ปรับยอด" เพื่อใส่จำนวน</div></div>`}</div>`,
      onSubmit: async (v) => {
        await Store.invSave({ id: it ? it.id : '', name: v.name, unit: v.unit, category: v.category, place: v.place, min_qty: numIn(v.min_qty), note: v.note, active: it ? v.active === 'on' : true });
        await Store.loadItems(); UI.toast('บันทึกพัสดุแล้ว', 'success'); render();
      } });
  }

  /* in / adjust (one item), general withdrawal, or out / return for a repair job (item picker) */
  function moveDialog(kind, it, job, used) {
    const ret = kind === 'return', out = kind === 'out' || kind === 'general';
    const opts = ret ? (used || []).filter((u) => u.it).map((u) => [u.it, `เบิกไป ${n2(u.qty)} ${u.it.unit}`])
      : Store.items.filter((i) => i.active && (!out || Number(i.qty) > 0)).map((i) => [i, `เหลือ ${n2(i.qty)} ${i.unit}`]);
    const picker = it ? `<div class="field full"><label>พัสดุ</label><div><b>${esc(it.code)} · ${esc(it.name)}</b> <span class="muted">คงเหลือ ${n2(it.qty)} ${esc(it.unit)}</span></div><input type="hidden" name="item_id" value="${esc(it.id)}"></div>`
      : `<div class="field full inv-pick"><label>พัสดุ <span class="req">*</span></label>${opts.length > 8 ? '<input class="input" id="pk-f" placeholder="พิมพ์ค้นหา รหัส / ชื่อ">' : ''}
        <select class="select" name="item_id" required size="${Math.min(8, Math.max(3, opts.length))}">${opts.map(([i, l]) => `<option value="${esc(i.id)}" data-s="${esc((i.code + ' ' + i.name).toLowerCase())}">${esc(i.code)} · ${esc(i.name)} (${esc(l)})</option>`).join('')}</select>
        ${opts.length ? '' : `<div class="muted small">${ret ? 'งานนี้ยังไม่ได้เบิกพัสดุ' : 'ไม่มีพัสดุที่เบิกได้ (คงเหลือ 0 หรือยังไม่มีรายการ)'}</div>`}</div>`;
    const T = { in: 'รับพัสดุเข้าคลัง', adjust: 'ปรับยอด (ตรวจนับ)', general: 'เบิกใช้ทั่วไป', out: `เบิกพัสดุสำหรับงาน ${job ? job.doc_no || '' : ''}`, return: `คืนพัสดุจากงาน ${job ? job.doc_no || '' : ''}` }[kind];
    const qtyL = { in: 'จำนวนที่รับเข้า', adjust: 'ยอดที่นับได้จริง', general: 'จำนวนที่เบิก', out: 'จำนวนที่เบิก', return: 'จำนวนที่คืน' }[kind];
    const num = (n, l, req, val = '') => `<div class="field"><label>${l} ${req ? '<span class="req">*</span>' : ''}</label><input class="input" name="${n}" inputmode="decimal" ${req ? 'required' : ''} value="${esc(val)}" pattern="[0-9,]{1,11}(\\.[0-9]{1,2})?"></div>`;
    const d = UI.dialog({ title: T, submitLabel: { in: 'รับเข้า', adjust: 'บันทึกยอดใหม่', general: 'เบิก', out: 'เบิก', return: 'คืนเข้าคลัง' }[kind],
      body: `<div class="form-grid">${picker}${num('qty', qtyL, true, kind === 'adjust' && it ? String(Number(it.qty)) : '')}
        ${kind === 'in' ? `${num('unit_cost', 'ราคาต่อหน่วย (บาท)', false)}<div class="field full"><label>เลขที่ใบส่งของ / ผู้ขาย</label><input class="input" name="ref" maxlength="100"></div>` : ''}
        <div class="field full"><label>${kind === 'adjust' ? 'เหตุผล (เช่น ตรวจนับประจำเดือน ของชำรุด)' : kind === 'general' ? 'เบิกไปใช้ทำอะไร' : 'หมายเหตุ'} ${kind === 'adjust' || kind === 'general' ? '<span class="req">*</span>' : ''}</label>
          <textarea class="input" name="note" rows="2" maxlength="500" ${kind === 'adjust' || kind === 'general' ? 'required minlength="3"' : ''}></textarea></div></div>`,
      onSubmit: async (v) => {
        if (!v.item_id) throw new Error('เลือกพัสดุ');
        const qty = numIn(v.qty), cost = numIn(v.unit_cost);
        if (!NUMRE.test(qty)) throw new Error('จำนวนเป็นตัวเลขเท่านั้น (ทศนิยมได้ 2 ตำแหน่ง)');
        if (cost && !NUMRE.test(cost)) throw new Error('ราคาต่อหน่วยเป็นตัวเลขเท่านั้น');
        const r = await Store.invMove({ item_id: v.item_id, kind: kind === 'general' ? 'out' : kind, qty, unit_cost: cost, ref: v.ref || '', note: v.note || '', request_id: job ? job.id : '' });
        await Store.loadItems();
        const i2 = itemOf(v.item_id);
        UI.toast(`บันทึกแล้ว · คงเหลือ ${n2(r.qty_after)} ${i2 ? i2.unit : ''}`, 'success'); render();
      } });
    const f = d.form.querySelector('#pk-f');
    if (f) f.addEventListener('input', () => { const s = f.value.trim().toLowerCase(); d.form.querySelectorAll('select[name=item_id] option').forEach((o) => { o.hidden = !!s && !o.dataset.s.includes(s); }); });
  }

  async function fillJobInv(x) {
    const box = $('#job-inv');
    let mv;
    try { mv = await Store.moves({ request: x.id, limit: 500 }); } catch (e) { if (box) box.querySelector('.card-body').textContent = 'โหลดไม่สำเร็จ: ' + e.message; return; }
    const b2 = $('#job-inv');
    if (!b2 || !location.hash.includes(x.id)) return;
    const use = jobUsage(mv), can = canJobMove(x), total = use.reduce((s, u) => s + u.value, 0);
    const body = b2.querySelector('.card-body');
    body.classList.remove('muted');
    body.innerHTML = `${can ? `<div class="actions" style="flex-wrap:wrap;margin-bottom:12px"><button type="button" class="btn amber" data-jinv="out">${icon('package-minus', 'i16')}เบิกพัสดุ</button>${use.length ? `<button type="button" class="btn blue" data-jinv="return">${icon('undo-2', 'i16')}คืนพัสดุ</button>` : ''}</div>` : ''}
      ${use.length ? `<div class="tbl-wrap"><table class="tbl" data-no-page><thead><tr><th>พัสดุ</th><th>ใช้สุทธิ</th><th>มูลค่า (บาท)</th></tr></thead><tbody>
        ${use.map((u) => `<tr><td>${esc(u.it ? `${u.it.code} · ${u.it.name}` : 'พัสดุ')}</td><td>${n2(u.qty)} ${esc(u.it ? u.it.unit : '')}</td><td>${baht(u.value)}</td></tr>`).join('')}
        <tr><td><b>รวม</b></td><td></td><td><b>${baht(total)}</b></td></tr></tbody></table></div>` : `<div class="muted">ยังไม่ได้เบิกพัสดุจากคลังสำหรับงานนี้</div>`}
      ${mv.length ? `<details style="margin-top:10px"><summary>ประวัติการเบิก / คืน (${mv.length})</summary>${movesTable(mv, true)}</details>` : ''}`;
    body.querySelectorAll('[data-jinv]').forEach((bt) => bt.addEventListener('click', () => moveDialog(bt.dataset.jinv, null, x, use)));
    UI.refreshIcons();
  }

  /* Excel import: header row found in the first 10 rows; any bad row = nothing is imported (the DB checks again) */
  const ALIAS = { name: ['ชื่อพัสดุ', 'ชื่อวัสดุ', 'รายการพัสดุ', 'รายการ', 'ชื่อ', 'name'], unit: ['หน่วยนับ', 'หน่วย', 'unit'], category: ['ประเภท', 'หมวด', 'หมวดหมู่', 'category'],
    place: ['ที่เก็บ', 'สถานที่เก็บ', 'place'], min_qty: ['จุดสั่งซื้อ', 'ขั้นต่ำ', 'จำนวนขั้นต่ำ', 'min'], qty: ['คงเหลือ', 'จำนวนคงเหลือ', 'ยอดคงเหลือ', 'จำนวน', 'qty'],
    unit_cost: ['ราคาต่อหน่วย', 'ราคา/หน่วย', 'ราคา', 'unit_cost'] };
  const norm = (s) => String(s ?? '').replace(/\s+/g, '').toLowerCase();
  const catOf = (s) => (/แอร์|ปรับอากาศ|^air$/i.test(s) ? 'AIR' : /ไฟฟ้า|^elec$/i.test(s) ? 'ELEC' : /ประปา|^plumb$/i.test(s) ? 'PLUMB' : /สถานที่|อาคาร|^place$/i.test(s) ? 'PLACE' : 'GEN');
  const fixNum = (v) => { const s = numIn(v); return /^\d+(\.\d+)?$/.test(s) ? String(Math.round(Number(s) * 100) / 100) : s; };
  function parseInv(sheet) {
    for (let h = 0; h < Math.min(10, sheet.length); h++) {
      const hd = (sheet[h] || []).map(norm), col = {};
      Object.entries(ALIAS).forEach(([key, al]) => { const i = hd.findIndex((c) => al.map(norm).includes(c)); if (i >= 0) col[key] = i; });
      if (col.name == null || col.unit == null) continue;
      const ok = [], bad = [], seen = new Set();
      let skip = 0, dup = 0;
      for (let r = h + 1; r < sheet.length; r++) {
        const cell = (key) => (col[key] == null ? '' : String(sheet[r][col[key]] ?? '').trim());
        const name = cell('name');
        if (!name) { if ((sheet[r] || []).some((c) => String(c ?? '').trim())) skip++; continue; }
        const row = { name, unit: cell('unit'), category: catOf(cell('category')), place: cell('place'), min_qty: fixNum(cell('min_qty')), qty: fixNum(cell('qty')) || '0', unit_cost: fixNum(cell('unit_cost')) };
        const err = [];
        if (!row.unit) err.push('ไม่มีหน่วยนับ');
        if (name.length > 150) err.push('ชื่อยาวเกิน 150 ตัวอักษร');
        if (row.unit.length > 20) err.push('หน่วยยาวเกิน 20 ตัวอักษร');
        [['qty', 'คงเหลือ'], ['min_qty', 'จุดสั่งซื้อ'], ['unit_cost', 'ราคา']].forEach(([key, l]) => { if (row[key] && !NUMRE.test(row[key])) err.push(`${l} "${row[key]}" ไม่ใช่ตัวเลข`); });
        const kk = norm(name) + '|' + norm(row.unit);
        if (seen.has(kk)) dup++; seen.add(kk);
        if (err.length) bad.push({ r: r + 1, name, err }); else ok.push(row);
      }
      return { ok, bad, skip, dup, header: h + 1 };
    }
    return null;
  }
  function importDialog() {
    let res = null;
    const d = UI.dialog({ title: 'นำเข้ารายการพัสดุจาก Excel', size: 'lg', submitLabel: 'นำเข้า',
      body: `<div class="notice info">${icon('info', 'i16')} อ่านคอลัมน์: <b>ชื่อพัสดุ</b>, <b>หน่วย</b> (จำเป็น), ประเภท, ที่เก็บ, จุดสั่งซื้อ, คงเหลือ, ราคาต่อหน่วย ·
          ชื่อ + หน่วยตรงกับที่มีอยู่แล้ว = ปรับยอดคงเหลือเป็นตามไฟล์ (บันทึกเป็น "ปรับยอด · นำเข้าจาก Excel") · ถ้ามีแถวผิดแม้แถวเดียว จะไม่นำเข้าเลย</div>
        <div class="actions" style="flex-wrap:wrap;margin-top:12px"><label class="btn green">${icon('file-spreadsheet', 'i16')}เลือกไฟล์ (.xlsx .xls .csv)<input type="file" id="imp-f" accept=".xlsx,.xls,.csv" hidden></label>
          <button type="button" class="btn secondary" id="imp-t">${icon('download', 'i16')}ดาวน์โหลดแม่แบบ</button></div><div id="imp-r" style="margin-top:12px"></div>`,
      onSubmit: async () => {
        if (!res) throw new Error('เลือกไฟล์ก่อน');
        if (res.bad.length) throw new Error('แก้แถวที่ผิดในไฟล์ก่อน แล้วเลือกไฟล์ใหม่');
        if (!res.ok.length) throw new Error('ไม่มีแถวที่นำเข้าได้');
        if (res.ok.length > 3000) throw new Error('นำเข้าได้ครั้งละไม่เกิน 3,000 แถว');
        const r = await Store.invImport(res.ok);
        await Store.loadItems();
        UI.toast(`นำเข้าแล้ว · เพิ่มใหม่ ${r.added} รายการ · ปรับยอด ${r.updated} รายการ`, 'success'); render();
      } });
    const out = d.form.querySelector('#imp-r');
    d.form.querySelector('#imp-t').addEventListener('click', () => UI.download('แม่แบบนำเข้าพัสดุ.csv', csv([['ชื่อพัสดุ', 'หน่วย', 'ประเภท', 'ที่เก็บ', 'จุดสั่งซื้อ', 'คงเหลือ', 'ราคาต่อหน่วย'], ['หลอดไฟ LED 18W', 'หลอด', 'ไฟฟ้า', 'ห้องเก็บของ', '10', '25', '65']])));
    d.form.querySelector('#imp-f').addEventListener('change', async (e) => {
      const file = e.target.files[0]; e.target.value = '';
      if (!file) return;
      out.innerHTML = '<div class="muted">กำลังอ่านไฟล์…</div>'; res = null;
      try {
        const sheets = await UI.readSheets(file, true);
        let p = null, sheetName = '';
        for (const s of sheets) { p = parseInv(s.rows); if (p) { sheetName = s.name; break; } }
        if (!p) { out.innerHTML = `<div class="notice warn">ไม่พบหัวตาราง "ชื่อพัสดุ" และ "หน่วย" ใน 10 แถวแรกของไฟล์นี้ (ใช้แม่แบบได้)</div>`; return; }
        res = p;
        const known = new Set(Store.items.map((i) => norm(i.name) + '|' + norm(i.unit)));
        const old = p.ok.filter((r) => known.has(norm(r.name) + '|' + norm(r.unit))).length;
        out.innerHTML = `<div class="inv-sum"><div>พร้อมนำเข้า<b>${p.ok.length}</b><span class="muted small">ใหม่ ${p.ok.length - old} · มีอยู่แล้ว ${old}</span></div>
            <div>แถวที่ผิด<b class="${p.bad.length ? 'inv-low' : ''}">${p.bad.length}</b></div><div>ชื่อซ้ำในไฟล์<b>${p.dup}</b><span class="muted small">ใช้แถวล่าสุด</span></div><div>แถวไม่มีชื่อ (ข้าม)<b>${p.skip}</b></div></div>
          <div class="muted small">ชีต "${esc(sheetName)}" · หัวตารางแถวที่ ${p.header}</div>
          ${p.bad.length ? `<div class="notice warn" style="margin-top:8px">แก้แถวเหล่านี้ในไฟล์ก่อน แล้วเลือกไฟล์ใหม่:<ul>${p.bad.slice(0, 20).map((b) => `<li>แถวที่ ${b.r} · ${esc(b.name)} · ${esc(b.err.join(', '))}</li>`).join('')}</ul>${p.bad.length > 20 ? `และอีก ${p.bad.length - 20} แถว` : ''}</div>` : ''}
          ${p.ok.length ? `<h4>ตัวอย่าง 5 แถวแรก</h4><div class="tbl-wrap"><table class="tbl" data-no-page><thead><tr><th>ชื่อพัสดุ</th><th>หน่วย</th><th>ประเภท</th><th>คงเหลือ</th><th>ราคา</th></tr></thead><tbody>
            ${p.ok.slice(0, 5).map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.unit)}</td><td>${esc(ICAT[r.category][0])}</td><td>${esc(r.qty)}</td><td>${esc(r.unit_cost || '-')}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
      } catch (err) { out.innerHTML = `<div class="notice warn">${esc(err.message)}</div>`; }
    });
  }

  /* admin: who holds which repair role (THK-Repair admins only; the database checks) */
  async function rolesPage() {
    if (!Store.isAdmin()) return setPage('ผู้ใช้และสิทธิ์', `<div class="card"><div class="card-body">${UI.empty('เฉพาะผู้ดูแลระบบแจ้งซ่อม', 'lock')}</div></div>`);
    setPage('ผู้ใช้และสิทธิ์', `<div class="card"><div class="card-body">กำลังโหลด…</div></div>`);
    const [{ data: staff, error }, { data: rr }] = await Promise.all([
      sb.rpc('repair_staff_list'),
      sb.from('repair_roles').select('user_id,role')]);
    if (error) return UI.toast(error.message, 'error');
    const has = (u, r) => (rr || []).some((x) => x.user_id === u && x.role === r);
    const R = [['approver', 'ผู้อนุมัติ'], ['technician', 'ช่าง'], ['storekeeper', 'เจ้าหน้าที่พัสดุ'], ['bhead', 'หัวหน้าอาคาร/งาน'], ['admin', 'ผู้ดูแลระบบแจ้งซ่อม']];
    setPage('ผู้ใช้และสิทธิ์', `<div class="card"><div class="card-body"><div class="notice info">${icon('info', 'i16')} บัญชีเดียวกับ Student Life · ทุกคนแจ้งซ่อมได้ · ติ๊กบทบาทเพิ่มแล้วกดบันทึกในแถวนั้น · ผู้ดูแลระบบแจ้งซ่อมแยกจากผู้ดูแล Student Life และทำได้ทุกบทบาท · ต้องมีผู้ดูแลอย่างน้อย 1 คน</div>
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
  // a notice's link ('#/repair/r/<id>', '#/repair/inv?…', '#/repair') → this site's own route; anything else → home
  const noticeHref = (u) => { const m = typeof u === 'string' && u.match(/^#\/repair(\/[\w\-/?=&.]*|\?[\w=&]*)?$/); return m ? '#' + ((m[1] || '/').replace(/^\?/, '/?')) : '#/'; };
  // when the bell was last opened (per person, per device): notices after it count in the red number
  const seenKey = () => 'rp-bell-seen:' + (Store.profile ? Store.profile.id : '');
  const seenAt = () => ls.get(seenKey()) || '';
  function bell() {
    const items = Store.list.filter(waitsOnMe), btn = $('.bell-btn'), box = $('#bell-box');
    const low = Store.keeper() ? Store.items.filter(isLow) : [];
    const seen = seenAt(), unread = Store.notices.filter((x) => x.at > seen);
    // จองห้องประชุม: requests waiting on my unit's opinion or my approval (loaded with the module)
    const svcWait = window.Svc && Svc.loaded ? Svc.waiting() : [];
    const vehWait = window.Veh && Veh.loaded ? Veh.waiting() : [];
    const n = items.length + (low.length ? 1 : 0) + unread.length + svcWait.length + vehWait.length;
    btn.querySelector('.bell-n').textContent = n ? String(n) : '';
    document.querySelectorAll('.hm-notif-n').forEach((el) => { el.textContent = String(n); });
    document.querySelectorAll('.bn-n').forEach((el) => { el.textContent = n ? (n > 99 ? '99+' : String(n)) : ''; });
    if (window.Push) Push.badge(n);
    box.innerHTML = `<div class="bell-head">รอคุณดำเนินการ</div>${low.length ? `<a class="bell-item" href="#/inv?low=1">${icon('triangle-alert', 'i16')}<span>พัสดุใกล้หมด / หมด ${low.length} รายการ · ควรสั่งซื้อ</span></a>` : ''}
      ${items.slice(0, 30).map((x) => `<a class="bell-item" href="#/r/${esc(x.id)}">${icon('wrench', 'i16')}<span>${esc(x.doc_no || 'ร่าง')} · ${esc(ST[x.status][0])} · ${esc(x.item)}</span></a>`).join('')}
      ${svcWait.slice(0, 20).map((x) => `<a class="bell-item" href="#/svc/r/${esc(x.id)}">${icon('calendar-check', 'i16')}<span>${esc(x.doc_no || '')} · ${esc(x.status === 'ready_for_approval' ? 'รออนุมัติ' : 'รอความเห็นฝ่าย')} · ${esc(x.title)}</span></a>`).join('')}
      ${vehWait.slice(0, 20).map((x) => `<a class="bell-item" href="#/veh/r/${esc(x.id)}">${icon('car-front', 'i16')}<span>${esc(x.doc_no || '')} · ${esc(Veh.waitText(x))} · ${esc(x.destination || '')}</span></a>`).join('')}
      ${items.length || low.length || svcWait.length || vehWait.length ? '' : '<div class="bell-empty muted small">ไม่มีรายการที่รอคุณ</div>'}
      ${Store.notices.length ? `<div class="bell-head">ที่ได้รับล่าสุด (30 วัน)</div>${Store.notices.map((x) => `<a class="bell-item${x.at > seen ? ' unread' : ''}" href="${esc(noticeHref(x.url))}">${icon('bell-ring', 'i16')}<span><b>${esc(x.title)}</b>${x.body ? ` · ${esc(x.body)}` : ''}<br><span class="muted small">${fmtDate(x.at)}</span></span></a>`).join('')}` : ''}`;
  }
  // new notices since the last check pop up as a toast (the device's own push does the same when the page is closed)
  let lastNotice = null;
  async function checkNotices() {
    try { await Store.loadNotices(); } catch (e) { return; }
    const top = Store.notices[0];
    if (lastNotice !== null && top && top.at > lastNotice) {
      const fresh = Store.notices.filter((x) => x.at > lastNotice);
      UI.toast(fresh.length === 1 ? `${fresh[0].title}${fresh[0].body ? ' · ' + fresh[0].body : ''}` : `มีการแจ้งเตือนใหม่ ${fresh.length} รายการ`);
    }
    lastNotice = top ? top.at : (lastNotice || '');
    bell(); UI.refreshIcons();
  }

  /* ---- จัดการระบบ (owner, 10 Dec 2026): close each service's new requests apart, and a maintenance mode that keeps everyone but
     TK-ONE admins out while the site is being changed. State in private.tk_switch via tk_status() / tk_set_status(); private.tk_gate refuses
     new requests in the database (admins may still test). ---- */
  const TKS = { repair: ['แจ้งซ่อม', 'wrench'], svc: ['จองห้องประชุม', 'calendar-check'], veh: ['ขอใช้รถ', 'car-front'] };
  Store.tk = null;
  Store.loadTk = async () => { const { data, error } = await Store.sb.rpc('tk_status'); if (!error && data) Store.tk = data; return Store.tk; };
  const tkClosed = (k) => !!(Store.tk && (Store.tk.maintenance || Store.tk[k] === false));
  function tkBanner() {
    const s = Store.tk;
    if (!s || !Store.isAdmin()) return '';
    const off = Object.keys(TKS).filter((k) => s[k] === false).map((k) => TKS[k][0]);
    if (!s.maintenance && !off.length) return '';
    return `<div class="notice warn tk-banner">${icon('construction', 'i16')}<span>${s.maintenance ? '<b>โหมดปิดปรับปรุงเปิดอยู่</b> · ผู้ใช้อื่นเห็นหน้าปิดปรับปรุง คุณ (ผู้ดูแล) ใช้และทดสอบได้ตามปกติ' : ''}${s.maintenance && off.length ? ' · ' : ''}${off.length ? `ปิดรับคำขอ: ${esc(off.join(', '))}` : ''} · <a href="#/sys">จัดการระบบ</a></span></div>`;
  }
  function closedPage(k) {
    const s = Store.tk || {};
    setPage(TKS[k][0], `<div class="card tk-closed"><div class="card-body"><span class="tk-closed-ic">${icon(s.maintenance ? 'construction' : 'circle-pause')}</span>
      <h2>${s.maintenance ? 'ระบบปิดปรับปรุงชั่วคราว' : `งาน${esc(TKS[k][0])} ปิดรับคำขอชั่วคราว`}</h2>
      <p class="muted">${s.note ? esc(s.note) : 'ผู้ดูแลกำลังปรับปรุงและทดสอบระบบ กรุณาลองใหม่ภายหลัง'}</p><a class="btn primary" href="#/">${icon('house')}กลับหน้าแรก</a></div></div>`);
  }
  async function sysPage() {
    if (!Store.isAdmin()) return setPage('จัดการระบบ', `<div class="card"><div class="card-body">${UI.empty('เฉพาะผู้ดูแลระบบ TK-ONE', 'lock')}</div></div>`);
    setPage('จัดการระบบ', '<div class="card"><div class="card-body muted">กำลังโหลด…</div></div>');
    await Store.loadTk();
    const s = Store.tk;
    if (!s) return setPage('จัดการระบบ', '<div class="notice warn">โหลดสถานะระบบไม่สำเร็จ (ต้องติดตั้ง tk_status ในฐานข้อมูลก่อน)</div>');
    const sw = (k, label, sub, ic, on, danger) => `<div class="tk-sw${danger ? ' danger' : ''}"><span class="tk-sw-ic">${icon(ic)}</span><div class="grow"><b>${esc(label)}</b><small>${esc(sub)}</small></div>
      <span class="badge ${on ? (danger ? 'b-danger' : 'b-success') : (danger ? 'b-neutral' : 'b-danger')}">${danger ? (on ? 'เปิดอยู่' : 'ปิดอยู่') : (on ? 'เปิดรับคำขอ' : 'ปิดรับคำขอ')}</span>
      <label class="switch"><input type="checkbox" data-tk="${k}" ${on ? 'checked' : ''} aria-label="${esc(label)}"><span></span></label></div>`;
    setPage('จัดการระบบ', `<div class="svc-dh"><div><h2>จัดการระบบ</h2><p class="muted">เปิด / ปิดการรับคำขอของแต่ละบริการ และปิดปรับปรุงทั้งระบบชั่วคราว</p></div></div>
      <div class="card"><div class="card-head"><h3>${icon('toggle-right')} การรับคำขอใช้บริการ</h3></div><div class="card-body tk-sws">
        ${Object.entries(TKS).map(([k, [l, ic]]) => sw(k, l, s[k] ? 'ทุกคนยื่นคำขอใหม่ได้' : 'ผู้ใช้ยื่นคำขอใหม่ไม่ได้ (คำขอเดิมยังดำเนินการต่อได้) · ผู้ดูแลยังทดสอบได้', ic, s[k], false)).join('')}
      </div></div>
      <div class="card"><div class="card-head"><h3>${icon('construction')} ปิดปรับปรุงระบบชั่วคราว</h3></div><div class="card-body tk-sws">
        ${sw('maintenance', 'โหมดปิดปรับปรุง (Maintenance)', 'เปิดแล้วผู้ใช้ทุกคนเห็นหน้า "ปิดปรับปรุงชั่วคราว" และยื่นคำขอไม่ได้ · เฉพาะผู้ดูแลระบบ TK-ONE เข้าใช้และทดสอบได้', 'construction', s.maintenance, true)}
        <label class="field"><span class="label">ข้อความถึงผู้ใช้ (แสดงในหน้าปิดปรับปรุง / ปิดรับคำขอ)</span>
          <div class="tk-note"><input class="input" id="tk-note" maxlength="300" value="${esc(s.note || '')}" placeholder="เช่น ปรับปรุงระบบ เปิดใช้อีกครั้ง 14:00 น."><button type="button" class="btn secondary" id="tk-note-save">${icon('save', 'i16')}บันทึกข้อความ</button></div></label>
        <div class="notice info">${icon('info', 'i16')}<span>การแก้หน้าเว็บขึ้นออนไลน์ทันทีที่ส่งขึ้น GitHub จึงใช้โหมดนี้แทนการหยุด deploy: เปิดโหมดก่อนแก้ ทดสอบด้วยบัญชีผู้ดูแล แล้วปิดเมื่อพร้อม</span></div>
        ${s.by_name ? `<p class="muted small">เปลี่ยนล่าสุดโดย ${esc(s.by_name)} · ${esc(fmtDate(s.updated_at, true))}</p>` : ''}
      </div></div>`);
    const save = async (patch, msg) => {
      const { data, error } = await Store.sb.rpc('tk_set_status', { p: patch });
      if (error) { UI.toast('บันทึกไม่สำเร็จ: ' + error.message, 'error'); return sysPage(); }
      Store.tk = data; UI.toast(msg, 'success'); sysPage();
    };
    document.querySelectorAll('[data-tk]').forEach((cb) => cb.addEventListener('change', async () => {
      const k = cb.dataset.tk, on = cb.checked;
      const text = k === 'maintenance' ? (on ? 'เปิดโหมดปิดปรับปรุง? ผู้ใช้ที่เปิดเว็บอยู่จะเห็นหน้าปิดปรับปรุงภายใน 1 นาที' : 'ปิดโหมดปิดปรับปรุง? ผู้ใช้ทุกคนกลับมาใช้ระบบได้')
        : (on ? `เปิดรับคำขอ${TKS[k][0]}อีกครั้ง?` : `ปิดรับคำขอ${TKS[k][0]}ชั่วคราว? ผู้ใช้จะยื่นคำขอใหม่ไม่ได้ (ผู้ดูแลยังทดสอบได้)`);
      if (!(await UI.confirm(text, { title: 'จัดการระบบ', ok: 'ยืนยัน', tone: on === (k === 'maintenance') ? 'warn' : 'info' }))) { cb.checked = !on; return; }
      save({ [k]: on }, 'บันทึกแล้ว');
    }));
    $('#tk-note-save').addEventListener('click', () => save({ note: $('#tk-note').value }, 'บันทึกข้อความแล้ว'));
  }
  function maintenanceScreen() {
    const s = Store.tk || {};
    redraw = null;
    authPage(`<div class="tk-mt">${welcomeHtml('ปิดปรับปรุงระบบชั่วคราว', 'TK-ONE SERVICE · กลุ่มบริหารงานทั่วไป')}
      ${noticeHtml('construction', s.note ? esc(s.note) : 'ผู้ดูแลกำลังปรับปรุงและทดสอบระบบ กรุณาลองใหม่ภายหลัง', 'warn')}
      <div class="tk-mt-acts"><button type="button" class="btn primary" id="tk-retry">${icon('refresh-cw', 'i16')}ลองอีกครั้ง</button><button type="button" class="btn secondary" id="tk-out">${icon('log-out', 'i16')}ออกจากระบบ</button></div></div>`);
    $('#tk-retry').addEventListener('click', () => location.reload());
    $('#tk-out').addEventListener('click', () => sb.auth.signOut().then(() => location.reload()));
  }

  // admins: authenticator-app code (TOTP). No verified factor yet → enrol (QR + secret) then verify; otherwise a 6-digit challenge.
  // "use without admin rights" keeps this tab going as an ordinary user (the database refuses admin work at aal1 anyway).
  async function mfaScreen(err = '') {
    redraw = null;
    let fac = null, enrol = null, msg = err;
    try {
      const { data, error } = await sb.auth.mfa.listFactors();
      if (error) throw error;
      fac = (data.totp || []).find((f) => f.status === 'verified') || null;
      if (!fac) {
        for (const f of (data.all || []).filter((f) => f.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: f.id }).catch(() => null);
        const r = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'TK-ONE ' + new Date().toISOString().slice(0, 16) });
        if (r.error) throw r.error;
        enrol = r.data;
      }
    } catch (e) { msg = 'เปิดการยืนยันสองขั้นตอนไม่สำเร็จ: ' + (e.message || e); }
    const qr = enrol && enrol.totp ? enrol.totp.qr_code : '', secret = enrol && enrol.totp ? enrol.totp.secret : '';
    const factorId = fac ? fac.id : enrol ? enrol.id : '';
    authPage(`<form class="login auth-form tk-mfa" id="mfa" novalidate>${welcomeHtml(enrol ? 'ตั้งค่าการยืนยันสองขั้นตอน' : 'ยืนยันสองขั้นตอน', 'บัญชีผู้ดูแลระบบ TK-ONE SERVICE')}
      ${msg ? noticeHtml('alert-triangle', esc(msg), 'warn') : ''}
      ${enrol ? `${noticeHtml('smartphone', 'ติดตั้งแอป <b>Google Authenticator</b> หรือ <b>Microsoft Authenticator</b> ในมือถือ → กด + → สแกน QR นี้ → กรอกรหัส 6 หลักที่แอปแสดง (ทำครั้งเดียว)')}
        <div class="tk-mfa-qr">${qr ? `<img src="${esc(qr)}" alt="QR สำหรับแอปยืนยันตัวตน" width="200" height="200">` : ''}</div>
        <details class="tk-mfa-key"><summary>สแกนไม่ได้? กรอกรหัสลับเอง</summary><code>${esc(secret)}</code></details>`
        : fac ? noticeHtml('smartphone', 'เปิดแอปยืนยันตัวตนในมือถือ แล้วกรอกรหัส 6 หลักของ <b>TK-ONE</b> (เปลี่ยนทุก 30 วินาที)') : ''}
      ${factorId ? `<div class="field"><label>รหัส 6 หลัก <span class="req">*</span></label>${fieldIc('key-round', '<input class="input" name="code" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="123456">')}</div>
      ${submitBtn('ยืนยัน')}` : ''}
      <div class="tk-mt-acts"><button type="button" class="btn secondary" id="mfa-skip">${icon('user', 'i16')}ใช้งานต่อโดยไม่ใช้สิทธิ์ผู้ดูแล</button><button type="button" class="btn secondary" id="mfa-out">${icon('log-out', 'i16')}ออกจากระบบ</button></div>
      <p class="muted small">มือถือหาย / ลบแอปไปแล้ว: ให้ผู้ดูแล Supabase ลบปัจจัยยืนยัน (Authentication → Users → บัญชีนี้ → MFA) แล้วเข้าระบบเพื่อตั้งค่าใหม่</p>
    </form>`);
    $('#mfa-skip').addEventListener('click', () => { ss.set('tk-mfa-skip', '1'); boot(); });
    $('#mfa-out').addEventListener('click', () => sb.auth.signOut().then(() => location.reload()));
    const f = $('#mfa');
    if (!factorId) return;
    f.code.addEventListener('input', () => { f.code.value = f.code.value.replace(/\D/g, '').slice(0, 6); });
    f.code.focus();
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!/^[0-9]{6}$/.test(f.code.value)) { f.code.setCustomValidity('กรอกตัวเลข 6 หลัก'); f.reportValidity(); f.code.setCustomValidity(''); return; }
      const b = f.querySelector('button[type=submit]');
      busy(b, true);
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code: f.code.value });
      if (error) { busy(b, false, 'ยืนยัน'); f.code.value = ''; f.code.focus(); return UI.toast(/invalid|expired/i.test(error.message) ? 'รหัสไม่ถูกต้องหรือหมดเวลา ลองรหัสใหม่จากแอป' : 'ยืนยันไม่สำเร็จ: ' + error.message, 'error'); }
      if (enrol) UI.toast('เปิดการยืนยันสองขั้นตอนแล้ว', 'success');
      boot();
    });
  }

  /* ค้นหา (phone bar, 11 Dec 2026): over what is already loaded (repair 500 newest, bookings / vehicle trips of 60 days + open) — no new request */
  function searchPage(q) {
    const s0 = q.get('q') || '';
    setPage('ค้นหา', `<div class="card"><div class="card-body"><div class="field"><label for="sq">ค้นหาเลขที่ / รายการ / สถานที่ / ชื่อ</label>
      <input class="input" id="sq" type="search" autocomplete="off" value="${esc(s0)}" placeholder="เช่น ELEC-2569 หรือ แอร์ อาคาร 2"></div>
      <p class="muted small">ค้นจากคำร้องแจ้งซ่อม การจองห้องประชุม และคำขอใช้รถที่คุณเห็นได้</p><div id="sr"></div></div></div>`);
    const box = $('#sr'), inp = $('#sq');
    const draw = () => {
      const s = inp.value.trim().toLowerCase();
      try { history.replaceState(null, '', location.href.split('#')[0] + '#/search' + (s ? '?q=' + encodeURIComponent(inp.value.trim()) : '')); } catch (e) { /* keep the address as is */ }
      if (s.length < 2) { box.innerHTML = '<p class="muted">พิมพ์อย่างน้อย 2 ตัวอักษร</p>'; return; }
      const hit = (...v) => v.filter(Boolean).join(' ').toLowerCase().includes(s);
      const rows = [
        ...Store.list.filter((x) => hit(x.doc_no, x.item, x.building, x.room, x.place, x.requester_name, x.symptom)).map((x) => [`#/r/${x.id}`, 'wrench', 'แจ้งซ่อม', `${x.doc_no || 'ร่าง'} · ${x.item || ''}`, ST[x.status] ? ST[x.status][0] : '']),
        ...(window.Svc && Svc.loaded ? Svc.list : []).filter((x) => hit(x.doc_no, x.title, x.requester_name)).map((x) => [`#/svc/r/${x.id}`, 'calendar-check', 'ห้องประชุม', `${x.doc_no || 'ร่าง'} · ${x.title || ''}`, '']),
        ...(window.Veh && Veh.loaded ? Veh.list : []).filter((x) => hit(x.doc_no, x.destination, x.purpose, x.requester_name)).map((x) => [`#/veh/r/${x.id}`, 'car-front', 'ขอใช้รถ', `${x.doc_no || 'ร่าง'} · ${x.destination || ''}`, '']),
      ];
      box.innerHTML = rows.length ? rows.slice(0, 60).map(([h, ic, m, t, st]) => `<a class="hm-row" href="${esc(h)}"><span class="hm-mod">${icon(ic, 'i16')}${esc(m)}</span><span class="grow">${esc(t)}</span>${st ? `<span class="badge b-neutral">${esc(st)}</span>` : ''}</a>`).join('')
        + (rows.length > 60 ? `<p class="muted small">แสดง 60 จาก ${rows.length} รายการ · พิมพ์ให้ละเอียดขึ้น</p>` : '') : UI.empty('ไม่พบรายการ', 'search-x');
      UI.refreshIcons();
    };
    let tm; inp.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(draw, 200); });
    draw(); inp.focus();
  }
  /* ฉัน: own account, roles, notifications, two-step sign-in, sign out */
  function mePage() {
    const RL = { approver: 'ผู้อนุมัติงานซ่อม', technician: 'ช่าง', storekeeper: 'เจ้าหน้าที่พัสดุ', bhead: 'หัวหน้าอาคาร/งาน', admin: 'ผู้ดูแลระบบ TK-ONE' };
    const VR = { head: 'หัวหน้าหน่วยงาน', officer: 'เจ้าหน้าที่ยานพาหนะ', deputy: 'รองผู้อำนวยการ', director: 'ผู้อำนวยการ', admin: 'ผู้ดูแล' };
    const SR = { staff: 'เจ้าหน้าที่ฝ่าย', lead: 'หัวหน้าฝ่าย', approver: 'ผู้อนุมัติ', override: 'อนุมัติข้ามเงื่อนไข' };
    const roles = [...new Set([...Store.roles].map((r) => RL[r] || r)
      .concat(window.Veh && Veh.loaded ? Veh.myRoles.map((r) => 'ขอใช้รถ: ' + (VR[r] || r)) : [])
      .concat(window.Svc && Svc.loaded ? Svc.myRoles.map((r) => 'ห้องประชุม: ' + (SR[r.role] || r.role || '')) : []))];
    const p = Store.profile;
    setPage('ฉัน', `<div class="card"><div class="card-body me-card"><span class="me-av">${esc((p.name || p.email || '?').trim().charAt(0))}</span>
      <div class="grow"><h2>${esc(p.name || '')}</h2><p class="muted">${esc(p.email || '')}</p></div></div></div>
      <div class="card"><div class="card-head"><h3>${icon('shield-check')} บทบาทในระบบ</h3></div><div class="card-body">
        ${roles.length ? `<div class="chips">${roles.map((r) => `<span class="badge b-info">${esc(r)}</span>`).join(' ')}</div>` : '<p class="muted">ผู้ใช้ทั่วไป · แจ้งซ่อม จองห้อง ขอใช้รถได้</p>'}</div></div>
      ${window.Push ? Push.slot() : ''}
      <div class="card"><div class="card-head"><h3>${icon('key-round')} การยืนยันสองขั้นตอน</h3></div><div class="card-body" id="me-mfa"><p class="muted">กำลังตรวจ…</p></div></div>
      <div class="card"><div class="card-body me-acts"><a class="btn secondary" href="../Student-Affairs---Thk/">${icon('external-link')}ไปที่ Student Life</a>
        <button type="button" class="btn accent" data-action="logout">${icon('log-out')}ออกจากระบบ</button></div></div>`);
    sb.auth.mfa.listFactors().then(({ data }) => {
      const el = $('#me-mfa'); if (!el) return;
      const on = data && (data.totp || []).some((f) => f.status === 'verified');
      el.innerHTML = on ? `<p>${icon('circle-check', 'i16')} เปิดแล้ว (แอปยืนยันตัวตน)</p>` : '<p class="muted">ยังไม่เปิด · ผู้ดูแลระบบต้องเปิดเมื่อเข้าระบบ</p>';
      UI.refreshIcons();
    }).catch(() => { const el = $('#me-mfa'); if (el) el.innerHTML = '<p class="muted">ตรวจไม่ได้</p>'; });
    if (window.Push) Push.fillAll($('#content'));
  }

  function render() {
    const h = location.hash.replace(/^#\/?/, ''), [path, qs] = h.split('?'), q = new URLSearchParams(qs || '');
    route = h;
    $('#bell-box').hidden = true;
    if (path.startsWith('r/')) return detail(path.slice(2));
    if (path.startsWith('edit/')) { const x = Store.list.find((r) => r.id === path.slice(5) && r.status === 'draft' && r.requester_id === me()); return x ? form(x) : detail(path.slice(5)); }
    // a service switched off (or maintenance): its request forms are closed for everyone but TK-ONE admins; the database refuses too (private.tk_gate)
    const svcKey = /^(new|edit\/)/.test(path) ? 'repair' : /^svc\/(new|edit\/)/.test(path) ? 'svc' : /^veh\/(new|edit\/)/.test(path) ? 'veh' : '';
    if (svcKey && tkClosed(svcKey) && !Store.isAdmin()) return closedPage(svcKey);
    if (path === 'sys') return sysPage();
    if (path === 'new') return form(null);
    if (['mine', 'approve', 'work', 'all'].includes(path)) return listPage(path, q);
    if (path === 'roles') return rolesPage();
    if (path === 'inv') return invPage(q);
    if (path === 'board') return board();
    if (path === 'search') return searchPage(q);
    if (path === 'me') return mePage();
    if (path === 'report' && window.Rep) return Rep.page(q);
    // ขอใช้รถโรงเรียน (js/veh.js)
    if ((path === 'veh' || path.startsWith('veh/')) && window.Veh) return Veh.route(path.slice(4), q);
    // จองห้องประชุม (js/svc.js)
    if ((path === 'svc' || path.startsWith('svc/')) && window.Svc) return Svc.route(path.slice(4), q);
    return home();
  }

  /* ---- start: sign-in page in the Student Life look (owner, 8 Dec 2026: "เปลี่ยนหน้า login ให้เป็นแบบในภาพ"); staff only, so no student tab ---- */
  const SL_URL = 'https://student69-debug.github.io/Student-Affairs---Thk/';
  const SCHOOL_TH = 'ร.ร.ธรรมศาสตร์คลองหลวงวิทยาคม', SCHOOL_EN = 'Thammasat Klongluang Wittayakom School';
  const LT = {
    th: { secure: 'ข้อมูลเข้ารหัส · เห็นเฉพาะส่วนที่มีสิทธิ์', welcome: 'ยินดีต้อนรับกลับ', welcomeSub: 'เข้าสู่ระบบแจ้งซ่อมอาคารสถานที่ · ' + SCHOOL_TH,
      email: 'อีเมล', password: 'รหัสผ่าน', forgot: 'ลืมรหัสผ่าน?', remember: 'จดจำฉัน 30 วัน', rememberHint: 'ถ้าปิด ระบบจะออกจากระบบเมื่อปิดเบราว์เซอร์ (เหมาะกับเครื่องที่ใช้ร่วมกัน)',
      signIn: 'เข้าสู่ระบบ', working: 'กำลังดำเนินการ…', or: 'หรือ', google: 'เข้าสู่ระบบด้วยบัญชี Google', googleGo: 'กำลังเปิด Google…',
      slAlt: 'ไปที่ Student Life (ระบบกิจการนักเรียน)', noAcct: 'ยังไม่มีบัญชี?', signUp: 'สมัครใช้งาน', approveNote: 'สมัครที่ Student Life แล้วรอผู้ดูแลอนุมัติ',
      showPw: 'แสดงรหัสผ่าน', hidePw: 'ซ่อนรหัสผ่าน', foot: '© 2569 TK-ONE SERVICE · กลุ่มบริหารงานทั่วไป · ' + SCHOOL_TH, langLabel: 'ภาษา',
      forgotT: 'ตั้งรหัสผ่านใหม่', forgotSub: 'กรอกอีเมลที่ใช้สมัคร ระบบจะส่งลิงก์ตั้งรหัสผ่านใหม่ (ตั้งรหัสที่หน้า Student Life แล้วกลับมาเข้าที่นี่)',
      sendLink: 'ส่งลิงก์ตั้งรหัสผ่าน', back: 'กลับไปหน้าเข้าสู่ระบบ',
      sent: (m) => `ถ้า <b>${m}</b> มีบัญชีอยู่ ระบบส่งลิงก์ไปแล้ว เปิดอีเมลแล้วกดลิงก์ภายใน 1 ชั่วโมง · ถ้าไม่เจอ ให้ดูในโฟลเดอร์จดหมายขยะ`,
      errLogin: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง', errNet: 'เชื่อมต่ออินเทอร์เน็ตไม่ได้ กรุณาลองใหม่', errRate: 'มีการส่งคำขอบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่', errOther: 'ดำเนินการไม่สำเร็จ: ' },
    en: { secure: 'Encrypted · you see only what your role allows', welcome: 'Welcome back', welcomeSub: 'Sign in to TK-ONE SERVICE · ' + SCHOOL_EN,
      email: 'Email', password: 'Password', forgot: 'Forgot password?', remember: 'Remember me for 30 days', rememberHint: 'If off, you are signed out when the browser closes (good for shared computers)',
      signIn: 'Sign in', working: 'Working…', or: 'or', google: 'Sign in with Google', googleGo: 'Opening Google…',
      slAlt: 'Go to Student Life', noAcct: 'No account yet?', signUp: 'Sign up', approveNote: 'sign up at Student Life, an administrator approves it',
      showPw: 'Show password', hidePw: 'Hide password', foot: '© 2026 TK-ONE SERVICE · ' + SCHOOL_EN, langLabel: 'Language',
      forgotT: 'Reset your password', forgotSub: 'Enter the email you signed up with. We send a link to set a new password (set it on Student Life, then sign in here).',
      sendLink: 'Send reset link', back: 'Back to sign in',
      sent: (m) => `If <b>${m}</b> has an account, a reset link is on its way. Use it within 1 hour · look in Junk if you cannot find it.`,
      errLogin: 'Wrong email or password', errNet: 'No internet connection. Please try again', errRate: 'Too many requests. Wait a moment and try again', errOther: 'Something went wrong: ' },
  };
  let lang = ls.get('sa-lang') === 'en' ? 'en' : 'th'; // shared with Student Life
  const t = (k) => (LT[lang][k] !== undefined ? LT[lang][k] : LT.th[k]);
  const authErr = (m = '') => (/Invalid login/i.test(m) ? t('errLogin') : /Failed to fetch|NetworkError|network/i.test(m) ? t('errNet')
    : /rate limit|too many|security purposes/i.test(m) ? t('errRate') : t('errOther') + m);
  const GOOGLE_G = '<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
  const welcomeHtml = (title, sub) => `<div class="auth-welcome"><div class="auth-logo"><img src="img/logo.png?v=20261208l" alt=""></div><h2>${title}</h2><p class="muted">${sub}</p></div>`;
  const fieldIc = (ic, inner, eye = false) => `<div class="input-ic">${icon(ic, 'i16')}${inner}${eye ? `<button type="button" class="eye" data-eye aria-label="${t('showPw')}">${icon('eye', 'i16')}</button>` : ''}</div>`;
  const noticeHtml = (ic, html, cls = '') => `<div class="notice ${cls}">${icon(ic, 'i16')}<span>${html}</span></div>`;
  const submitBtn = (label) => `<button class="btn primary" type="submit">${esc(label)} ${icon('arrow-right', 'i16')}</button>`;
  const busy = (btn, on, label) => { btn.disabled = on; btn.innerHTML = on ? esc(t('working')) : `${esc(label)} ${icon('arrow-right', 'i16')}`; if (!on) UI.refreshIcons(); };
  let redraw = null;
  function authPage(formHtml) {
    const g = $('#gate');
    document.documentElement.lang = lang;
    g.hidden = false; g.classList.add('auth-mode'); document.querySelector('.shell').hidden = true;
    g.innerHTML = `<div class="auth auth-solo"><section class="auth-side">
      <div class="auth-side-top">${icon('shield-check', 'i16')}<span>${esc(t('secure'))}</span>
        <div class="lang-switch" role="group" aria-label="${esc(t('langLabel'))}"><button type="button" data-lang="th" class="${lang === 'th' ? 'on' : ''}" aria-pressed="${lang === 'th'}" lang="th">TH</button><button type="button" data-lang="en" class="${lang === 'en' ? 'on' : ''}" aria-pressed="${lang === 'en'}" lang="en">EN</button></div></div>
      <div class="auth-form-wrap">${formHtml}</div>
      <div class="auth-foot">${esc(t('foot'))}</div></section></div>`;
    UI.refreshIcons();
    g.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.lang === lang) return;
      lang = b.dataset.lang; ls.set('sa-lang', lang);
      if (redraw) redraw();
      const again = $(`#gate [data-lang="${lang}"]`); if (again) again.focus();
    }));
    g.querySelectorAll('[data-eye]').forEach((b) => b.addEventListener('click', () => {
      const inp = b.parentElement.querySelector('input'), on = inp.type === 'password';
      inp.type = on ? 'text' : 'password'; b.setAttribute('aria-label', t(on ? 'hidePw' : 'showPw'));
      b.innerHTML = icon(on ? 'eye-off' : 'eye', 'i16'); UI.refreshIcons();
    }));
  }
  function signInScreen(msg, email = '') {
    redraw = () => signInScreen(msg, ($('#si') && $('#si').email.value) || email);
    authPage(`<form class="login auth-form" id="si" novalidate>${welcomeHtml(esc(t('welcome')), esc(t('welcomeSub')))}
      ${msg ? noticeHtml('info', esc(msg), 'warn') : ''}
      <div class="field"><label>${esc(t('email'))} <span class="req">*</span></label>${fieldIc('mail', `<input class="input" type="email" name="email" required autocomplete="email" placeholder="name@thk.ac.th" value="${esc(email)}">`)}</div>
      <div class="field"><div class="field-head"><label>${esc(t('password'))} <span class="req">*</span></label><a href="#" data-forgot>${esc(t('forgot'))}</a></div>${fieldIc('lock', '<input class="input" type="password" name="password" required autocomplete="current-password" placeholder="••••••••">', true)}</div>
      <label class="auth-remember" title="${esc(t('rememberHint'))}"><input type="checkbox" name="remember" ${remembers() ? 'checked' : ''}><span class="sw" aria-hidden="true"></span><span>${esc(t('remember'))}</span></label>
      ${submitBtn(t('signIn'))}
      <div class="auth-or"><span>${esc(t('or'))}</span></div><button type="button" class="btn auth-google" data-google><span class="g">${GOOGLE_G}</span><span>${esc(t('google'))}</span></button>
      <a href="${SL_URL}" class="auth-alt">${icon('graduation-cap', 'i16')} ${esc(t('slAlt'))}</a>
      <div class="muted small" style="text-align:center">${esc(t('noAcct'))} <a href="${SL_URL}">${esc(t('signUp'))}</a> · ${esc(t('approveNote'))}</div>
    </form>`);
    const f = $('#si');
    if (email) f.password.focus();
    f.querySelector('[data-forgot]').addEventListener('click', (e) => { e.preventDefault(); forgotScreen('', f.email.value.trim()); });
    f.querySelector('[data-google]').addEventListener('click', (e) => {
      const b = e.currentTarget; b.disabled = true; b.querySelector('span:last-child').textContent = t('googleGo');
      ls.set('sa-remember', f.remember.checked ? '1' : '0'); ls.set('sa-login-at', String(Date.now()));
      sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } })
        .then(({ error }) => { if (error) { b.disabled = false; b.querySelector('span:last-child').textContent = t('google'); UI.toast(authErr(error.message), 'error'); } });
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!f.checkValidity()) { f.reportValidity(); return; }
      const b = f.querySelector('button[type=submit]');
      busy(b, true);
      ls.set('sa-remember', f.remember.checked ? '1' : '0'); // the same switch Student Life reads
      const { error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
      if (error) { busy(b, false, t('signIn')); return UI.toast(authErr(error.message), 'error'); }
      ls.set('sa-login-at', String(Date.now())); redraw = null; boot();
    });
  }
  // forgot password: Supabase e-mails a link; it opens Student Life, which has the "set a new password" screen
  function forgotScreen(sentTo = '', email = '') {
    redraw = () => forgotScreen(sentTo, email);
    authPage(`<form class="login auth-form" id="fp" novalidate>${welcomeHtml(esc(t('forgotT')), esc(t('forgotSub')))}
      ${sentTo ? noticeHtml('mail-check', t('sent')(esc(sentTo))) : ''}
      <div class="field"><label>${esc(t('email'))} <span class="req">*</span></label>${fieldIc('mail', `<input class="input" type="email" name="email" required autocomplete="email" placeholder="name@thk.ac.th" value="${esc(sentTo || email)}">`)}</div>
      ${submitBtn(t('sendLink'))}
      <a href="#" class="auth-alt" data-back>${icon('arrow-left', 'i16')} ${esc(t('back'))}</a>
    </form>`);
    const f = $('#fp');
    f.email.focus();
    f.querySelector('[data-back]').addEventListener('click', (e) => { e.preventDefault(); signInScreen('', f.email.value.trim()); });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!f.checkValidity()) { f.reportValidity(); return; }
      const b = f.querySelector('button[type=submit]'), m = f.email.value.trim();
      busy(b, true);
      const { error } = await sb.auth.resetPasswordForEmail(m, { redirectTo: SL_URL });
      if (error) { busy(b, false, t('sendLink')); return UI.toast(authErr(error.message), 'error'); }
      forgotScreen(m);
    });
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
      // admins need a second factor (TOTP): the database counts an admin row only in an aal2 session (private.repair_has / veh_has)
      const { data: va } = await sb.from('veh_roles').select('role').eq('user_id', session.user.id).eq('role', 'admin').limit(1);
      if (Store.roles.has('admin') || (va && va.length)) {
        if (ss.get('tk-mfa-skip') === '1') Store.roles.delete('admin');
        else { const { data: l } = await sb.auth.mfa.getAuthenticatorAssuranceLevel(); if (!l || l.currentLevel !== 'aal2') return mfaScreen(); }
      }
      // maintenance mode: only TK-ONE admins get in (before the switch exists in the database, tk_status fails and everything is open)
      await Store.loadTk().catch(() => null);
      if (Store.tk && Store.tk.maintenance && !Store.isAdmin()) return maintenanceScreen();
      // the store list only for people with a repair role; a failure (e.g. before the inventory migration) leaves it empty
      await Promise.all([Store.load(), Store.staff() ? Store.loadItems().catch(() => { Store.items = []; }) : null,
        window.Svc ? Svc.init().then(() => Svc.loadList()).catch(() => { /* the module may be unavailable: the rest works */ }) : null,
        window.Veh ? Veh.init().then(() => Veh.loadList()).catch(() => { /* same for vehicles */ }) : null,
        // รายงานข้อมูล: TK-ONE admins (two-step sign-in) and deputy directors only — the database decides (tk_report_access)
        sb.rpc('tk_report_access').then(({ data }) => { Store.reportOk = data === true; }, () => { Store.reportOk = false; })]);
      $('#gate').hidden = true; document.querySelector('.shell').hidden = false;
      if (ls.get('tk-nav-mini') === '1') document.querySelector('.shell').classList.add('nav-mini');
      $('#user-name').textContent = Store.profile.name;
      if (window.Push) Push.register();
      await checkNotices();
      render();
    } catch (e) { signInScreen('เชื่อมต่อฐานข้อมูลไม่ได้: ' + (e.message || e)); }
  }
  // a link inside a dialog (e.g. a job in an item's history) leaves the dialog behind: close it on every page change
  window.addEventListener('hashchange', () => { $('#dialog-root').innerHTML = ''; document.body.classList.remove('modal-open'); render(); });
  document.addEventListener('click', (e) => {
    const tab = e.target.closest('.tabs [data-href]');
    if (tab) { location.hash = tab.dataset.href; return; }
    const t = e.target.closest('[data-action]');
    // phones / tablets: slide the menu in; computers: narrow the sidebar to icons and back
    if (t && t.dataset.action === 'toggle-nav') {
      const sh = document.querySelector('.shell');
      if (matchMedia('(max-width:820px)').matches || t.classList.contains('nav-scrim')) sh.classList.toggle('nav-open');
      else { sh.classList.toggle('nav-mini'); ls.set('tk-nav-mini', sh.classList.contains('nav-mini') ? '1' : '0'); }
    }
    const fb = e.target.closest('[data-fold]');
    if (fb) {
      const f = navFold(), id = fb.dataset.fold;
      // in the narrow sidebar a group button opens the full sidebar instead of folding
      if (document.querySelector('.shell').classList.contains('nav-mini')) { document.querySelector('.shell').classList.remove('nav-mini'); ls.set('tk-nav-mini', '0'); if (!f.has(id)) return; }
      f.has(id) ? f.delete(id) : f.add(id); ls.set('tk-nav-fold', [...f].join(','));
      fb.parentElement.classList.toggle('folded', f.has(id)); fb.setAttribute('aria-expanded', String(!f.has(id)));
      return;
    }
    if (t && t.dataset.action === 'bell') {
      e.stopPropagation();
      const box = $('#bell-box');
      box.hidden = !box.hidden;
      // opened: the notices shown count as seen (bold stays until the next redraw)
      if (!box.hidden && Store.notices[0]) { ls.set(seenKey(), Store.notices[0].at); const keep = box.innerHTML; bell(); box.innerHTML = keep; }
      return;
    }
    if (t && t.dataset.action === 'logout') { sb.auth.signOut().then(() => location.reload()); return; }
    if (!e.target.closest('.bell-wrap')) $('#bell-box').hidden = true;
  });
  // new work from other people: reload the list every 60 s while the tab is shown, redraw when nothing is being typed
  setInterval(async () => {
    if (document.hidden || !Store.profile) return;
    // the switches: maintenance turned on → the maintenance screen; turned off while it shows → start again
    const wasMaint = !!(Store.tk && Store.tk.maintenance), tkBefore = JSON.stringify(Store.tk);
    await Store.loadTk().catch(() => null);
    const maint = !!(Store.tk && Store.tk.maintenance);
    if (!Store.isAdmin() && maint) { if ($('#gate').hidden && !$('#dialog-root').innerHTML && !/^#\/(new|edit|svc\/(new|edit)|veh\/(new|edit))/.test(location.hash)) maintenanceScreen(); return; }
    if (!Store.isAdmin() && wasMaint && !maint) return location.reload();
    const tkChanged = JSON.stringify(Store.tk) !== tkBefore;
    if ($('#dialog-root').innerHTML || location.hash.match(/^#\/(new|edit|veh\/new|veh\/edit|veh\/admin)/)) return;
    const sig = () => JSON.stringify([Store.list.map((x) => [x.id, x.status, x.updated_at]), Store.items.map((i) => [i.id, i.qty, i.updated_at]),
      window.Veh && Veh.loaded ? Veh.list.map((x) => [x.id, x.status, x.updated_at]) : 0]);
    const before = sig();
    // the store list only while its page or a job is open (other people's withdrawals); the bell uses what was loaded last
    const inv = Store.staff() && /^#\/(inv|r\/)/.test(location.hash);
    // the dashboard only while the home page is shown
    const onHome = isHome() || /^#\/board/.test(location.hash);
    const dashKey = () => JSON.stringify(Store.dash ? { ...Store.dash, at: 0 } : null), dashBefore = dashKey();
    try { await Promise.all([Store.loadNew(), inv ? Store.loadItems() : null, checkNotices(), onHome ? Store.loadDash() : null,
      window.Veh && Veh.loaded ? (Veh.loadNew || Veh.loadList)().catch(() => {}) : null]); } catch (e) { return; }
    if (onHome && dashKey() !== dashBefore) return render();
    // the portal's "today" room list is re-read by home() itself (at most once a minute)
    if (isHome() && window.Svc && Svc.loaded) { Svc.loadList().then(() => { if (isHome()) home(); }).catch(() => {}); return; }
    // the moves / report tabs and the รายงานข้อมูล pages read their own data: leave them alone
    if ((tkChanged || sig() !== before) && !/tab=(moves|report)|^#\/report/.test(location.hash)) render();
  }, 60000);
  sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') location.reload(); });
  // shared with js/svc.js (จองห้องประชุม)
  window.TK = { Store, setPage, me, DEPTS, render, CAT, ST, RES, PCLOSE, URG, signPad, signField, trimSignImg, donut, kpiHead, monthGrid, thMonth, addMonth, monthRange: monthDays, PAL, calOnce };
  window.Repair = { _test: { waitsOnMe, CAT, ST, parseInv, jobUsage, isLow, formHtml, pdfName, HEAD_BUILDING } };
  boot();
})();
