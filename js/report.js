/* รายงานข้อมูล (owner, 11 Dec 2026): data tables + pivot tables for
   1) แจ้งซ่อม — budget for spare parts and procurement, 2) ขอใช้รถ — trip statistics and allowance days on weekends / public holidays,
   3) ห้องประชุม — use per room and free weekdays for a maintenance plan.
   Only TK-ONE admins (two-step sign-in) and deputy directors: the database refuses everyone else (tk_report_*, private.tk_report_ok).
   Everything is computed in the page from one call per tab and date range; nothing is stored. */
(function () {
  const T = () => window.TK;
  const esc = (s) => UI.esc(s), icon = (n, c) => UI.icon(n, c);
  const sb = () => T().Store.sb;
  const $ = (s, r = document) => r.querySelector(s);
  const R = window.Rep = { cache: {}, holidays: [] };

  /* ---- dates (Bangkok) ---- */
  const ymd = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(d);
  const today = () => ymd(new Date());
  const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dayStart = (s) => new Date(s + 'T00:00:00+07:00');
  const wd = (s) => new Date(s + 'T00:00:00Z').getUTCDay();
  const WD = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
  const monthTh = (s) => new Intl.DateTimeFormat('th-TH', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(s.slice(0, 7) + '-01T00:00:00Z'));
  const dateTh = (s) => new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(s + 'T00:00:00Z'));
  const fiscalStart = () => { const t = today(), y = +t.slice(0, 4), m = +t.slice(5, 7); return `${m >= 10 ? y : y - 1}-10-01`; };
  const num = (v, d = 0) => Number(v || 0).toLocaleString('th-TH', { minimumFractionDigits: d, maximumFractionDigits: d });
  const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\n');

  async function load(t, from, to) {
    const k = `${t}|${from}|${to}`;
    if (R.cache[k] && Date.now() - R.cache[k].at < 60000) return R.cache[k].data;
    const { data, error } = await sb().rpc('tk_report_' + t, { p_from: from, p_to: to });
    if (error) throw error;
    R.cache[k] = { at: Date.now(), data };
    return data;
  }

  /* ---- generic pivot: rows × columns, value = count or a sum ---- */
  // fields: { key: label } for dimensions, sums: { key: label } for numbers; state kept per tab so a redraw keeps the choice
  const PV = {};
  function pivotHtml(id, rows, dims, sums, def) {
    const s = PV[id] = PV[id] || { ...def };
    const opt = (o, v) => Object.entries(o).map(([k, l]) => `<option value="${esc(k)}" ${k === v ? 'selected' : ''}>${esc(l)}</option>`).join('');
    const val = (r) => (s.v === 'count' ? 1 : Number(r[s.v] || 0));
    const rk = [...new Set(rows.map((r) => String(r[s.r] ?? '—')))].sort((a, b) => a.localeCompare(b, 'th'));
    const ck = s.c ? [...new Set(rows.map((r) => String(r[s.c] ?? '—')))].sort((a, b) => a.localeCompare(b, 'th')) : [];
    const cell = {}, rt = {}, ct = {}; let all = 0;
    rows.forEach((r) => { const a = String(r[s.r] ?? '—'), b = s.c ? String(r[s.c] ?? '—') : '', v = val(r);
      cell[a + '\u0001' + b] = (cell[a + '\u0001' + b] || 0) + v; rt[a] = (rt[a] || 0) + v; ct[b] = (ct[b] || 0) + v; all += v; });
    const dec = s.v === 'count' ? 0 : (sums[s.v] || {}).d || 0;
    const f = (v) => (v ? num(v, dec) : '<span class="muted">–</span>');
    rk.sort((a, b) => rt[b] - rt[a]);
    R['pv_' + id] = [[dims[s.r], ...(s.c ? ck : []), 'รวม'], ...rk.map((a) => [a, ...(s.c ? ck.map((b) => cell[a + '\u0001' + b] || 0) : []), rt[a]]), ['รวม', ...(s.c ? ck.map((b) => ct[b]) : []), all]];
    return `<div class="rpt-pv-ctl" data-pv="${esc(id)}">
        <div class="field"><label>แถว</label><select class="select" data-k="r">${opt(dims, s.r)}</select></div>
        <div class="field"><label>คอลัมน์</label><select class="select" data-k="c"><option value="">— ไม่แยก —</option>${opt(dims, s.c)}</select></div>
        <div class="field"><label>ค่า</label><select class="select" data-k="v">${opt({ count: 'จำนวน (นับ)', ...Object.fromEntries(Object.entries(sums).map(([k, o]) => [k, 'รวม ' + o.l])) }, s.v)}</select></div>
        <button type="button" class="btn green" data-pvcsv="${esc(id)}">${icon('download', 'i16')}CSV</button></div>
      <div class="tbl-wrap"><table class="tbl rpt-pv" data-no-page><thead><tr><th>${esc(dims[s.r])}${s.c ? ` \\ ${esc(dims[s.c])}` : ''}</th>${ck.map((b) => `<th class="n">${esc(b)}</th>`).join('')}<th class="n">รวม</th></tr></thead>
        <tbody>${rk.map((a) => `<tr><td>${esc(a)}</td>${ck.map((b) => `<td class="n">${f(cell[a + '\u0001' + b])}</td>`).join('')}<td class="n"><b>${f(rt[a])}</b></td></tr>`).join('') || `<tr><td colspan="${ck.length + 2}" class="muted">ไม่มีข้อมูลในช่วงนี้</td></tr>`}</tbody>
        <tfoot><tr><th>รวม</th>${ck.map((b) => `<th class="n">${f(ct[b])}</th>`).join('')}<th class="n">${f(all)}</th></tr></tfoot></table></div>`;
  }
  function bindPivot(root, redraw) {
    root.querySelectorAll('.rpt-pv-ctl select').forEach((el) => el.addEventListener('change', () => {
      const id = el.closest('[data-pv]').dataset.pv; PV[id][el.dataset.k] = el.value; redraw();
    }));
    root.querySelectorAll('[data-pvcsv]').forEach((b) => b.addEventListener('click', () => UI.download(`pivot-${b.dataset.pvcsv}-${today()}.csv`, csv(R['pv_' + b.dataset.pvcsv] || []))));
  }

  /* ---- data table with search + CSV (search draws a new table, so the 5-row pager starts again) ---- */
  const tblHtml = (id, rows, cols) => `<div class="tbl-wrap" id="tw-${esc(id)}"><table class="tbl"><thead><tr>${cols.map(([, l, n]) => `<th${n ? ' class="n"' : ''}>${esc(l)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${cols.map(([k, , n]) => `<td${n ? ' class="n"' : ''}>${esc(n && r[k] != null && r[k] !== '' ? num(r[k], n === 2 ? 2 : 0) : r[k] ?? '')}</td>`).join('')}</tr>`).join('')
        || `<tr><td colspan="${cols.length}" class="muted">ไม่มีข้อมูล</td></tr>`}</tbody></table></div>`;
  function tableHtml(id, rows, cols) {
    return `<div class="toolbar"><div class="field grow"><label>ค้นหาในตาราง</label><input class="input" data-tq="${esc(id)}" placeholder="เลขที่ / ชื่อ / สถานที่ …"></div>
        <button type="button" class="btn green" data-tcsv="${esc(id)}" style="align-self:flex-end">${icon('download', 'i16')}ส่งออกทั้งหมด (CSV)</button></div>
      ${tblHtml(id, rows, cols)}`;
  }
  function bindTable(root, id, rows, cols) {
    const inp = root.querySelector(`[data-tq="${id}"]`);
    let tm;
    if (inp) inp.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => {
      const s = inp.value.trim().toLowerCase(), list = s ? rows.filter((r) => cols.some(([k]) => String(r[k] ?? '').toLowerCase().includes(s))) : rows;
      const w = root.querySelector('#tw-' + id); if (!w) return;
      w.outerHTML = tblHtml(id, list, cols); UI.paginate(root);
    }, 200); });
    const b = root.querySelector(`[data-tcsv="${id}"]`);
    if (b) b.addEventListener('click', () => UI.download(`${id}-${today()}.csv`, csv([cols.map((c) => c[1]), ...rows.map((r) => cols.map(([k]) => r[k] ?? ''))])));
  }
  const card = (cls, ic, label, n, sub) => `<div class="svc-st ${cls}"><span class="svc-st-ic">${icon(ic)}</span><span><b>${esc(label)}</b><strong>${esc(n)}</strong><small>${esc(sub)}</small></span></div>`;

  /* ---- 1) แจ้งซ่อม ---- */
  function repairView(raw, box, redraw) {
    const { CAT, ST, RES, PCLOSE, URG } = T();
    const scope = PV.rscope || (PV.rscope = 'proc');
    const all = raw.map((r) => { const d = r.submitted_at ? ymd(new Date(r.submitted_at)) : ''; return {
      doc: r.doc_no, date: d, month: d ? monthTh(d) : '', cat: (CAT[r.category] || [r.category])[0], status: (ST[r.status] || [r.status])[0], urg: URG[r.urgency] || r.urgency || '',
      item: r.item, building: r.building || '—', room: r.room || '', dept: r.department || '—', req: r.requester, tech: r.tech || '—',
      proc: r.proc ? 'จัดซื้อ-จ้าง' : 'ซ่อมเอง', pkind: r.proc ? (r.proc_kind || 'ไม่ระบุ') : '—', head: r.proc ? (r.proc_head_ok === true ? 'เห็นชอบ' : r.proc_head_ok === false ? 'ไม่เห็นชอบ' : 'รอลงนาม') : '—',
      result: RES[r.result] || '—', close: PCLOSE[r.proc_close] || (r.status === 'completed' ? 'ซ่อมเสร็จ' : '—'),
      cost: r.cost != null ? Number(r.cost) : null, mat: Number(r.mat_cost || 0), matn: r.mat_n || 0, done: r.done_at ? ymd(new Date(r.done_at)) : '' }; });
    const rows = scope === 'proc' ? all.filter((r) => r.proc === 'จัดซื้อ-จ้าง') : all;
    const pr = all.filter((r) => r.proc === 'จัดซื้อ-จ้าง'), sum = (l, k) => l.reduce((s, r) => s + (Number(r[k]) || 0), 0);
    const dims = { cat: 'ประเภทงาน', pkind: 'ประเภทจัดซื้อ-จ้าง', building: 'อาคาร', dept: 'ฝ่าย / กลุ่มสาระ', month: 'เดือน', status: 'สถานะ', close: 'การปิดงาน', head: 'หัวหน้าอาคารลงนาม', tech: 'ช่าง', urg: 'ความเร่งด่วน', proc: 'ซ่อมเอง / จัดซื้อ-จ้าง' };
    const sums = { cost: { l: 'ค่าใช้จ่ายจริง (บาท)', d: 2 }, mat: { l: 'มูลค่าวัสดุ (บาท)', d: 2 } };
    const cols = [['doc', 'เลขที่'], ['date', 'วันที่แจ้ง'], ['cat', 'ประเภทงาน'], ['item', 'รายการ'], ['building', 'อาคาร'], ['room', 'ห้อง'], ['dept', 'ฝ่าย'], ['urg', 'ความเร่งด่วน'],
      ['status', 'สถานะ'], ['proc', 'ซ่อมเอง / จัดซื้อ'], ['pkind', 'ประเภทจัดซื้อ-จ้าง'], ['head', 'หัวหน้าอาคาร'], ['tech', 'ช่าง'], ['result', 'ผลการซ่อม'], ['close', 'ปิดงาน'],
      ['matn', 'วัสดุ (รายการ)', 1], ['mat', 'มูลค่าวัสดุ', 2], ['cost', 'ค่าใช้จ่ายจริง', 2], ['done', 'วันที่เสร็จ'], ['req', 'ผู้แจ้ง']];
    box.innerHTML = `<div class="svc-sts rp-sts">${card('blue', 'clipboard-list', 'คำร้องทั้งหมด', num(all.length), 'ในช่วงวันที่ที่เลือก')}${card('orange', 'shopping-cart', 'งานจัดซื้อ-จ้าง', num(pr.length), `ปิดงานแล้ว ${num(pr.filter((r) => r.close !== '—').length)}`)}
        ${card('purple', 'wallet', 'ค่าใช้จ่ายงานจัดซื้อ-จ้าง', num(sum(pr, 'cost'), 2), 'บาท (ค่าใช้จ่ายจริง)')}${card('green', 'package', 'มูลค่าวัสดุทุกงาน', num(sum(all, 'mat'), 2), 'บาท (ตามรายการวัสดุที่ใช้)')}</div>
      <div class="card"><div class="card-head"><h3>${icon('table-2')} ตารางสรุป (Pivot)</h3><div class="chips"><label class="chip"><input type="radio" name="rscope" value="proc" ${scope === 'proc' ? 'checked' : ''}> เฉพาะงานจัดซื้อ-จ้าง</label><label class="chip"><input type="radio" name="rscope" value="all" ${scope === 'all' ? 'checked' : ''}> ทุกงาน</label></div></div>
        <div class="card-body">${pivotHtml('repair', rows, dims, sums, { r: 'cat', c: 'pkind', v: 'cost' })}</div></div>
      <div class="card"><div class="card-head"><h3>${icon('list')} ข้อมูลรายงาน (${num(rows.length)} รายการ)</h3></div><div class="card-body">${tableHtml('repair', rows, cols)}</div></div>`;
    box.querySelectorAll('input[name=rscope]').forEach((el) => el.addEventListener('change', () => { PV.rscope = el.value; redraw(); }));
    bindPivot(box, redraw); bindTable(box, 'repair', rows, cols);
  }

  /* ---- 2) ขอใช้รถ: trips + one row per trip-day (for allowance) ---- */
  const USED = ['approved', 'returned', 'done'];
  function vehView(data, from, to, box, redraw) {
    const VST = { pending_head: 'รอหัวหน้ากลุ่มฯ/งาน', pending_officer: 'รอจัดรถ', pending_deputy: 'รอรองผู้อำนวยการ', pending_director: 'รอผู้อำนวยการ', approved: 'อนุญาตแล้ว', returned: 'คืนรถแล้ว', done: 'เสร็จสิ้น', needs_revision: 'ส่งกลับแก้ไข', rejected: 'ไม่อนุญาต', cancelled: 'ยกเลิก' };
    const hol = new Map((data.holidays || []).map((h) => [h.day, h.name])); R.holidays = data.holidays || [];
    const only = PV.vscope || (PV.vscope = 'used');
    const trips = (data.rows || []).filter((q) => only === 'all' || USED.includes(q.status)).map((q) => ({ ...q,
      s: ymd(new Date(q.starts_at)), e: ymd(new Date(q.ends_at)), drv: q.driver || (q.mode === 'school' ? 'ไม่ระบุ' : '(ไม่ใช้รถโรงเรียน)'),
      car: q.plate ? `${q.plate}${q.kind ? ' · ' + q.kind : ''}` : '—', st: VST[q.status] || q.status }));
    const days = [];
    trips.forEach((q) => { for (let d = q.s < from ? from : q.s; d <= q.e && d <= to; d = addDays(d, 1)) {
      const w = wd(d), h = hol.get(d);
      days.push({ doc: q.doc_no, date: d, month: monthTh(d), wday: WD[w], type: h ? 'วันหยุดนักขัตฤกษ์' : (w === 0 || w === 6) ? 'เสาร์-อาทิตย์' : 'วันทำการ', hname: h || '',
        drv: q.drv, car: q.car, req: q.requester, dept: q.dept || '—', prov: q.province || '—', mode: q.mode || '—', st: q.st }); } });
    const off = days.filter((d) => d.type !== 'วันทำการ');
    const dims = { drv: 'พนักงานขับรถ', type: 'ประเภทวัน', car: 'รถ', month: 'เดือน', req: 'ผู้ขอใช้รถ', dept: 'ฝ่าย / งาน', prov: 'จังหวัด', wday: 'วันในสัปดาห์', st: 'สถานะ' };
    const cols = [['doc', 'เลขที่'], ['date', 'วันที่'], ['wday', 'วัน'], ['type', 'ประเภทวัน'], ['hname', 'วันหยุด'], ['drv', 'พนักงานขับรถ'], ['car', 'รถ'], ['req', 'ผู้ขอใช้รถ'], ['dept', 'ฝ่าย / งาน'], ['prov', 'จังหวัด'], ['st', 'สถานะ']];
    const byDrv = {}; off.forEach((d) => { const o = byDrv[d.drv] = byDrv[d.drv] || { we: 0, ho: 0, dates: [] }; if (d.type === 'วันหยุดนักขัตฤกษ์') o.ho++; else o.we++; o.dates.push(d.date); });
    const yrs = [...new Set([from.slice(0, 4), to.slice(0, 4)])];
    box.innerHTML = `<div class="svc-sts rp-sts">${card('blue', 'car-front', 'เที่ยวรถ', num(trips.length), only === 'used' ? 'ที่อนุญาตแล้ว / คืนรถแล้ว' : 'ทุกสถานะ')}${card('teal', 'calendar-days', 'วันใช้รถรวม', num(days.length), 'นับวันตามปฏิทิน')}
        ${card('orange', 'calendar-x', 'วันหยุด (ส.-อา. + นักขัตฤกษ์)', num(off.length), 'วัน · ใช้คิดเบี้ยเลี้ยง')}${card('purple', 'fuel', 'ค่าน้ำมัน', num(trips.reduce((s, q) => s + Number(q.fuel_baht || 0), 0), 2), 'บาท (ที่บันทึกตอนคืนรถ)')}</div>
      <div class="card"><div class="card-head"><h3>${icon('hand-coins')} เบี้ยเลี้ยงวันหยุด (ต่อพนักงานขับรถ)</h3></div><div class="card-body">
        <div class="tbl-wrap"><table class="tbl" data-no-page><thead><tr><th>พนักงานขับรถ</th><th class="n">เสาร์-อาทิตย์</th><th class="n">นักขัตฤกษ์</th><th class="n">รวม (วัน)</th><th>วันที่</th></tr></thead><tbody>
        ${Object.entries(byDrv).sort((a, b) => (b[1].we + b[1].ho) - (a[1].we + a[1].ho)).map(([k, o]) => `<tr><td>${esc(k)}</td><td class="n">${o.we}</td><td class="n">${o.ho}</td><td class="n"><b>${o.we + o.ho}</b></td><td class="small">${esc([...new Set(o.dates)].map(dateTh).join(', '))}</td></tr>`).join('')
          || '<tr><td colspan="5" class="muted">ไม่มีการใช้รถในวันหยุดช่วงนี้</td></tr>'}</tbody></table></div>
        <p class="muted small">วันหยุดนักขัตฤกษ์ที่ใช้คำนวณ: ${num((data.holidays || []).length)} วัน · แก้ไขได้ด้านล่าง · ส.-อา. คิดให้อัตโนมัติ</p></div></div>
      <div class="card"><div class="card-head"><h3>${icon('table-2')} ตารางสรุป (Pivot) · นับเป็นวัน</h3><div class="chips"><label class="chip"><input type="radio" name="vscope" value="used" ${only === 'used' ? 'checked' : ''}> ที่อนุญาตแล้ว</label><label class="chip"><input type="radio" name="vscope" value="all" ${only === 'all' ? 'checked' : ''}> ทุกสถานะ</label></div></div>
        <div class="card-body">${pivotHtml('veh', days, dims, {}, { r: 'drv', c: 'type', v: 'count' })}</div></div>
      <div class="card"><div class="card-head"><h3>${icon('list')} ข้อมูลรายวัน (${num(days.length)} วัน-เที่ยว)</h3></div><div class="card-body">${tableHtml('veh', days, cols)}</div></div>
      <div class="card"><div class="card-head"><h3>${icon('calendar-heart')} วันหยุดนักขัตฤกษ์</h3></div><div class="card-body">
        <p class="help">หนึ่งบรรทัดต่อหนึ่งวัน: <b>ปปปป-ดด-วว ชื่อวันหยุด</b> (ปี ค.ศ.) เช่น 2026-12-10 วันรัฐธรรมนูญ · วันหยุดตามจันทรคติ (มาฆบูชา วิสาขบูชา อาสาฬหบูชา เข้าพรรษา) และวันหยุดชดเชย ต้องเพิ่มเองตามประกาศ</p>
        <textarea class="input" id="hol" rows="8">${esc((data.holidays || []).map((h) => `${h.day} ${h.name}`).join('\n'))}</textarea>
        <div class="actions" style="margin-top:10px;flex-wrap:wrap"><button type="button" class="btn secondary" id="hol-fix">${icon('wand-sparkles', 'i16')}เติมวันหยุดที่วันที่คงที่ (ปี ${esc(yrs.join(', '))})</button><button type="button" class="btn primary" id="hol-save">${icon('save', 'i16')}บันทึกวันหยุด</button></div></div></div>`;
    box.querySelectorAll('input[name=vscope]').forEach((el) => el.addEventListener('change', () => { PV.vscope = el.value; redraw(); }));
    bindPivot(box, redraw); bindTable(box, 'veh', days, cols);
    const ta = $('#hol', box);
    $('#hol-fix', box).addEventListener('click', () => {
      const FIX = [['01-01', 'วันขึ้นปีใหม่'], ['04-06', 'วันจักรี'], ['04-13', 'วันสงกรานต์'], ['04-14', 'วันสงกรานต์'], ['04-15', 'วันสงกรานต์'], ['05-01', 'วันแรงงานแห่งชาติ'], ['05-04', 'วันฉัตรมงคล'],
        ['06-03', 'วันเฉลิมพระชนมพรรษาสมเด็จพระราชินี'], ['07-28', 'วันเฉลิมพระชนมพรรษา ร.10'], ['08-12', 'วันแม่แห่งชาติ'], ['10-13', 'วันนวมินทรมหาราช'], ['10-23', 'วันปิยมหาราช'],
        ['12-05', 'วันพ่อแห่งชาติ'], ['12-10', 'วันรัฐธรรมนูญ'], ['12-31', 'วันสิ้นปี']];
      const have = new Set(ta.value.split('\n').map((l) => l.trim().slice(0, 10)));
      const add = yrs.flatMap((y) => FIX.map(([md, n]) => `${y}-${md} ${n}`)).filter((l) => !have.has(l.slice(0, 10)));
      ta.value = [...ta.value.split('\n').filter((l) => l.trim()), ...add].sort().join('\n');
      UI.toast(`เติม ${add.length} วัน · ตรวจแล้วกดบันทึก`);
    });
    $('#hol-save', box).addEventListener('click', async (e) => {
      const lines = ta.value.split('\n').map((l) => l.trim()).filter(Boolean);
      const bad = lines.filter((l) => !/^\d{4}-\d{2}-\d{2}\s+\S/.test(l));
      if (bad.length) return UI.toast('รูปแบบไม่ถูกต้อง: ' + bad[0].slice(0, 40), 'error');
      e.currentTarget.disabled = true;
      const { data: n, error } = await sb().rpc('tk_set_holidays', { p: lines.map((l) => ({ day: l.slice(0, 10), name: l.slice(10).trim().slice(0, 100) })) });
      e.currentTarget.disabled = false;
      if (error) return UI.toast(error.message, 'error');
      R.cache = {}; UI.toast(`บันทึกวันหยุด ${n} วันแล้ว`, 'success'); redraw(true);
    });
  }

  /* ---- 3) ห้องประชุม: hours per room per day + free weekdays (maintenance windows) ---- */
  const SUSED = ['approved', 'in_preparation', 'ready', 'done'];
  function svcView(data, from, to, box, redraw) {
    const rooms = data.rooms || [], only = PV.sscope || (PV.sscope = 'used');
    const bk = (data.rows || []).filter((b) => only === 'all' || SUSED.includes(b.status));
    const days = [], used = {};
    bk.forEach((b) => { const s = new Date(b.starts_at), e = new Date(b.ends_at);
      for (let d = ymd(s) < from ? from : ymd(s); d <= ymd(e) && d <= to; d = addDays(d, 1)) {
        const a = Math.max(+s, +dayStart(d)), z = Math.min(+e, +dayStart(addDays(d, 1))), h = Math.max(0, (z - a) / 36e5);
        if (!h) continue;
        days.push({ doc: b.doc_no, date: d, month: monthTh(d), wday: WD[wd(d)], room: b.room || '—', unit: b.unit || '—', title: b.title, req: b.requester, ppl: b.attendees || 0, hours: Math.round(h * 100) / 100 });
        if (b.room_id) (used[b.room_id] = used[b.room_id] || new Set()).add(d);
      } });
    // free weekdays from today (or the start of the range) to its end, per active room; runs of consecutive weekdays
    const st = from > today() ? from : today(), runs = [];
    let workDays = 0; for (let d = from; d <= to; d = addDays(d, 1)) if (wd(d) % 6) workDays++;
    rooms.forEach((r) => { let run = null; const u = used[r.id] || new Set();
      for (let d = st; d <= to; d = addDays(d, 1)) { if (!(wd(d) % 6)) continue;
        if (!u.has(d)) { if (run && addDays(run.end, wd(run.end) === 5 ? 3 : 1) === d) { run.end = d; run.n++; } else { run = { room: r.name, start: d, end: d, n: 1 }; runs.push(run); } } else run = null; } });
    runs.sort((a, b) => b.n - a.n || a.start.localeCompare(b.start));
    const hrs = (id) => days.filter((d) => d.room === (rooms.find((r) => r.id === id) || {}).name).reduce((s, d) => s + d.hours, 0);
    const dims = { room: 'ห้อง', month: 'เดือน', wday: 'วันในสัปดาห์', unit: 'หน่วยงานผู้จอง' };
    const sums = { hours: { l: 'ชั่วโมงใช้งาน', d: 1 }, ppl: { l: 'ผู้เข้าร่วม (คน-วัน)', d: 0 } };
    const cols = [['doc', 'เลขที่'], ['date', 'วันที่'], ['wday', 'วัน'], ['room', 'ห้อง'], ['title', 'เรื่อง'], ['unit', 'หน่วยงาน'], ['req', 'ผู้จอง'], ['ppl', 'ผู้เข้าร่วม', 1], ['hours', 'ชั่วโมง', 2]];
    box.innerHTML = `<div class="svc-sts rp-sts">${card('blue', 'calendar-check', 'การจอง', num(bk.length), only === 'used' ? 'ที่อนุมัติแล้ว' : 'ทุกสถานะ')}${card('teal', 'clock', 'ชั่วโมงใช้งานรวม', num(days.reduce((s, d) => s + d.hours, 0), 1), 'ชั่วโมง')}
        ${card('green', 'calendar-days', 'วันทำการในช่วง', num(workDays), 'จันทร์–ศุกร์')}${card('orange', 'wrench', 'ช่วงห้องว่างยาวที่สุด', runs[0] ? num(runs[0].n) + ' วัน' : '–', runs[0] ? runs[0].room : 'ไม่มี')}</div>
      <div class="card"><div class="card-head"><h3>${icon('wrench')} ช่วงห้องว่างสำหรับบำรุงรักษา (วันทำการติดกัน ตั้งแต่ ${esc(dateTh(st))})</h3></div><div class="card-body">
        <div class="tbl-wrap"><table class="tbl" data-no-page><thead><tr><th>ห้อง</th><th class="n">ใช้งาน (ชม.) ทั้งช่วง</th><th>ช่วงว่างที่ยาวที่สุด 3 ช่วง</th></tr></thead><tbody>
        ${rooms.map((r) => { const rr = runs.filter((x) => x.room === r.name).slice(0, 3); return `<tr><td>${esc(r.name)}</td><td class="n">${num(hrs(r.id), 1)}</td><td>${rr.map((x) => `<span class="badge b-success">${esc(dateTh(x.start))}${x.n > 1 ? ' – ' + esc(dateTh(x.end)) : ''} · ${x.n} วัน</span>`).join(' ') || '<span class="muted">ไม่มีวันว่าง</span>'}</td></tr>`; }).join('')}</tbody></table></div>
        <p class="muted small">นับเฉพาะวันจันทร์–ศุกร์ที่ไม่มีการจอง${only === 'used' ? 'ที่อนุมัติแล้ว' : ''} · ไม่รวมวันหยุดนักขัตฤกษ์ (ตรวจปฏิทินโรงเรียนก่อนวางแผน)</p></div></div>
      <div class="card"><div class="card-head"><h3>${icon('table-2')} ตารางสรุป (Pivot)</h3><div class="chips"><label class="chip"><input type="radio" name="sscope" value="used" ${only === 'used' ? 'checked' : ''}> ที่อนุมัติแล้ว</label><label class="chip"><input type="radio" name="sscope" value="all" ${only === 'all' ? 'checked' : ''}> ทุกสถานะ</label></div></div>
        <div class="card-body">${pivotHtml('svc', days, dims, sums, { r: 'room', c: 'month', v: 'hours' })}</div></div>
      <div class="card"><div class="card-head"><h3>${icon('list')} ข้อมูลรายวัน (${num(days.length)} ห้อง-วัน)</h3></div><div class="card-body">${tableHtml('svc', days, cols)}</div></div>`;
    box.querySelectorAll('input[name=sscope]').forEach((el) => el.addEventListener('change', () => { PV.sscope = el.value; redraw(); }));
    bindPivot(box, redraw); bindTable(box, 'svc', days, cols);
  }

  /* ---- page ---- */
  R.page = function (q) {
    const S = T().Store;
    if (!S.reportOk) return T().setPage('รายงานข้อมูล', `<div class="card"><div class="card-body">${UI.empty('เฉพาะผู้ดูแลระบบ (ยืนยันสองขั้นตอน) และรองผู้อำนวยการ', 'lock')}</div></div>`);
    const t = ['repair', 'veh', 'svc'].includes(q.get('t')) ? q.get('t') : 'repair';
    const okd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
    const from = okd(q.get('from')) ? q.get('from') : fiscalStart(), to = okd(q.get('to')) ? q.get('to') : today();
    const href = (o) => '#/report?' + new URLSearchParams({ t, from, to, ...o }).toString();
    const TABS = [['repair', 'งานแจ้งซ่อม · งบประมาณ'], ['veh', 'การใช้รถ · เบี้ยเลี้ยง'], ['svc', 'ห้องประชุม · แผนบำรุงรักษา']];
    const m0 = today().slice(0, 8) + '01';
    T().setPage('รายงานข้อมูล', `<div class="tabs">${TABS.map(([k, l]) => `<button type="button" class="tab ${t === k ? 'active' : ''}" data-href="${esc('#/report?' + new URLSearchParams({ t: k, from, to }).toString())}">${esc(l)}</button>`).join('')}</div>
      <div class="card"><div class="card-body"><form class="toolbar rpt-range" id="rpt-f">
        <div class="field"><label>ตั้งแต่</label><input class="input" type="date" name="from" value="${esc(from)}" required></div>
        <div class="field"><label>ถึง</label><input class="input" type="date" name="to" value="${esc(to)}" required></div>
        <button class="btn primary" type="submit" style="align-self:flex-end">${icon('search', 'i16')}แสดง</button>
        <div class="chips" style="align-self:flex-end"><a class="chip" href="${esc(href({ from: fiscalStart(), to: today() }))}">ปีงบประมาณนี้</a><a class="chip" href="${esc(href({ from: m0, to: today() }))}">เดือนนี้</a>
          <a class="chip" href="${esc(href({ from: addDays(today(), -364), to: today() }))}">12 เดือนล่าสุด</a>${t === 'svc' ? `<a class="chip" href="${esc(href({ from: today(), to: addDays(today(), 90) }))}">90 วันข้างหน้า</a>` : ''}</div></form>
        <p class="muted small">ข้อมูลนี้เห็นเฉพาะผู้ดูแลระบบและรองผู้อำนวยการ · ช่วงวันที่ไม่เกิน 2 ปี</p></div></div>
      <div id="rpt-box"><div class="card"><div class="card-body muted">กำลังโหลด…</div></div></div>`);
    $('#rpt-f').addEventListener('submit', (e) => { e.preventDefault(); const f = e.target; if (f.to.value < f.from.value) return UI.toast('วันที่สิ้นสุดต้องไม่ก่อนวันเริ่ม', 'error'); location.hash = href({ from: f.from.value, to: f.to.value }); });
    const box = $('#rpt-box');
    const draw = async (fresh) => {
      if (fresh) R.cache = {};
      try {
        const data = await load(t, from, to);
        if (!document.body.contains(box)) return;
        const again = (f) => draw(f);
        if (t === 'repair') repairView(data || [], box, again); else if (t === 'veh') vehView(data || {}, from, to, box, again); else svcView(data || {}, from, to, box, again);
        UI.refreshIcons(); UI.paginate(box);
      } catch (err) { box.innerHTML = `<div class="card"><div class="card-body">${UI.empty('โหลดข้อมูลไม่สำเร็จ: ' + (err.message || ''), 'triangle-alert')}</div></div>`; UI.refreshIcons(); }
    };
    draw();
  };
})();
