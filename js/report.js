/* รายงานข้อมูล (owner, 11 Dec 2026): data tables + pivot tables for
   1) แจ้งซ่อม — budget for spare parts and procurement, 2) ขอใช้รถ — trip statistics and allowance days on weekends / public holidays,
   3) ห้องประชุม — use per room and free weekdays for a maintenance plan.
   Only TK-ONE admins (two-step sign-in) and deputy directors: the database refuses everyone else (private.tk_report_ok).
   Totals are made in the database (owner: "ทำข้อรวม pivot ในฐานข้อมูลเลย"): tk_report_sum = cards + small side tables,
   tk_report_pivot = cells {r, c, v}, tk_report_list = one page of 25 rows (search in the database, ≤ 5000 for CSV).
   The database sends codes; this page puts the Thai labels on. Answers are kept 60 s per set of arguments. */
(function () {
  const T = () => window.TK;
  const esc = (s) => UI.esc(s), icon = (n, c) => UI.icon(n, c);
  const sb = () => T().Store.sb;
  const $ = (s, r = document) => r.querySelector(s);
  const R = window.Rep = { cache: {} };
  const PAGE = 25;

  /* ---- dates (Bangkok) ---- */
  const ymd = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(d);
  const today = () => ymd(new Date());
  const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const wd = (s) => new Date(s + 'T00:00:00Z').getUTCDay();
  const WD = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
  const monthTh = (s) => new Intl.DateTimeFormat('th-TH', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(s.slice(0, 7) + '-01T00:00:00Z'));
  const dateTh = (s) => new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(s + 'T00:00:00Z'));
  const fiscalStart = () => { const t = today(), y = +t.slice(0, 4), m = +t.slice(5, 7); return `${m >= 10 ? y : y - 1}-10-01`; };
  const num = (v, d = 0) => Number(v || 0).toLocaleString('th-TH', { minimumFractionDigits: d, maximumFractionDigits: d });
  const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\n');

  async function call(fn, args, fresh) {
    const k = fn + JSON.stringify(args);
    if (!fresh && R.cache[k] && Date.now() - R.cache[k].at < 60000) return R.cache[k].data;
    const { data, error } = await sb().rpc(fn, args);
    if (error) throw error;
    R.cache[k] = { at: Date.now(), data };
    return data;
  }

  /* ---- labels for the codes the database sends ---- */
  const VST = { pending_head: 'รอหัวหน้ากลุ่มฯ/งาน', pending_officer: 'รอจัดรถ', pending_deputy: 'รอรองผู้อำนวยการ', pending_director: 'รอผู้อำนวยการ', approved: 'อนุญาตแล้ว', returned: 'คืนรถแล้ว', done: 'เสร็จสิ้น', needs_revision: 'ส่งกลับแก้ไข', rejected: 'ไม่อนุญาต', cancelled: 'ยกเลิก' };
  const DTYPE = { work: 'วันทำการ', we: 'เสาร์-อาทิตย์', hol: 'วันหยุดนักขัตฤกษ์' };
  const HEAD = { ok: 'เห็นชอบ', no: 'ไม่เห็นชอบ', wait: 'รอลงนาม' };
  const PROC = { 1: 'จัดซื้อ-จ้าง', 0: 'ซ่อมเอง' };
  function lab(k, v) {
    if (v == null || v === '') return '';
    if (v === '—') return '—';
    const { CAT, ST, RES, PCLOSE, URG } = T();
    switch (k) {
      case 'cat': return (CAT[v] || [v])[0];
      case 'status': return (ST[v] || [v])[0];
      case 'urg': return URG[v] || v;
      case 'result': return RES[v] || v;
      case 'close': return PCLOSE[v] || v;
      case 'head': return HEAD[v] || v;
      case 'proc': return PROC[v] || v;
      case 'type': return DTYPE[v] || v;
      case 'st': return VST[v] || v;
      case 'wday': return WD[+v] || v;
      case 'month': return /^\d{4}-\d{2}$/.test(v) ? monthTh(v) : v;
      default: return v;
    }
  }
  const ORDERED = ['month', 'wday', 'date'];   // keep these in calendar order, not by size / name

  /* ---- report definitions ---- */
  const DEF = {
    repair: {
      scope: ['proc', [['proc', 'เฉพาะงานจัดซื้อ-จ้าง'], ['all', 'ทุกงาน']]],
      dims: { cat: 'ประเภทงาน', pkind: 'ประเภทจัดซื้อ-จ้าง', building: 'อาคาร', dept: 'ฝ่าย / กลุ่มสาระ', month: 'เดือน', status: 'สถานะ', close: 'การปิดงาน', head: 'หัวหน้าอาคารลงนาม', tech: 'ช่าง', urg: 'ความเร่งด่วน', proc: 'ซ่อมเอง / จัดซื้อ-จ้าง' },
      sums: { cost: { l: 'ค่าใช้จ่ายจริง (บาท)', d: 2 }, mat: { l: 'มูลค่าวัสดุ (บาท)', d: 2 } },
      def: { r: 'cat', c: 'pkind', v: 'cost' },
      cols: [['doc', 'เลขที่'], ['date', 'วันที่แจ้ง'], ['cat', 'ประเภทงาน'], ['item', 'รายการ'], ['building', 'อาคาร'], ['room', 'ห้อง'], ['dept', 'ฝ่าย'], ['urg', 'ความเร่งด่วน'],
        ['status', 'สถานะ'], ['proc', 'ซ่อมเอง / จัดซื้อ'], ['pkind', 'ประเภทจัดซื้อ-จ้าง'], ['head', 'หัวหน้าอาคาร'], ['tech', 'ช่าง'], ['result', 'ผลการซ่อม'], ['close', 'ปิดงาน'],
        ['matn', 'วัสดุ (รายการ)', 1], ['mat', 'มูลค่าวัสดุ', 2], ['cost', 'ค่าใช้จ่ายจริง', 2], ['done', 'วันที่เสร็จ'], ['req', 'ผู้แจ้ง']],
      listTitle: 'ข้อมูลรายงาน', unit: 'รายการ',
    },
    veh: {
      scope: ['used', [['used', 'ที่อนุญาตแล้ว'], ['all', 'ทุกสถานะ']]],
      dims: { drv: 'พนักงานขับรถ', type: 'ประเภทวัน', car: 'รถ', month: 'เดือน', req: 'ผู้ขอใช้รถ', dept: 'ฝ่าย / งาน', prov: 'จังหวัด', wday: 'วันในสัปดาห์', st: 'สถานะ' },
      sums: {}, def: { r: 'drv', c: 'type', v: 'count' }, pvNote: ' · นับเป็นวัน',
      cols: [['doc', 'เลขที่'], ['date', 'วันที่'], ['wday', 'วัน'], ['type', 'ประเภทวัน'], ['hname', 'วันหยุด'], ['drv', 'พนักงานขับรถ'], ['car', 'รถ'], ['req', 'ผู้ขอใช้รถ'], ['dept', 'ฝ่าย / งาน'], ['prov', 'จังหวัด'], ['st', 'สถานะ']],
      listTitle: 'ข้อมูลรายวัน', unit: 'วัน-เที่ยว',
    },
    svc: {
      scope: ['used', [['used', 'ที่อนุมัติแล้ว'], ['all', 'ทุกสถานะ']]],
      dims: { room: 'ห้อง', month: 'เดือน', wday: 'วันในสัปดาห์', unit: 'หน่วยงานผู้จอง' },
      sums: { hours: { l: 'ชั่วโมงใช้งาน', d: 1 }, ppl: { l: 'ผู้เข้าร่วม (คน-วัน)', d: 0 } },
      def: { r: 'room', c: 'month', v: 'hours' },
      cols: [['doc', 'เลขที่'], ['date', 'วันที่'], ['wday', 'วัน'], ['room', 'ห้อง'], ['title', 'เรื่อง'], ['unit', 'หน่วยงาน'], ['req', 'ผู้จอง'], ['ppl', 'ผู้เข้าร่วม', 1], ['hours', 'ชั่วโมง', 2]],
      listTitle: 'ข้อมูลรายวัน', unit: 'ห้อง-วัน',
    },
  };
  const PV = {}, SCOPE = {}, LIST = {};   // choices survive redraws (per report)

  const card = (cls, ic, label, n, sub) => `<div class="svc-st ${cls}"><span class="svc-st-ic">${icon(ic)}</span><span><b>${esc(label)}</b><strong>${esc(n)}</strong><small>${esc(sub)}</small></span></div>`;
  const loading = '<p class="muted">กำลังโหลด…</p>';
  const failed = (e) => `<p class="muted">${esc('โหลดไม่สำเร็จ: ' + ((e && e.message) || ''))}</p>`;

  /* ---- pivot (cells from the database) ---- */
  function pivotTable(t, cells) {
    const D = DEF[t], s = PV[t];
    const dec = s.v === 'count' ? 0 : (D.sums[s.v] || {}).d || 0;
    const f = (v) => (v ? num(v, dec) : '<span class="muted">–</span>');
    const cell = {}, rt = {}, ct = {}; let all = 0;
    cells.forEach((x) => { const v = Number(x.v) || 0; cell[x.r + '\u0001' + x.c] = v; rt[x.r] = (rt[x.r] || 0) + v; ct[x.c] = (ct[x.c] || 0) + v; all += v; });
    const keySort = (k) => (k === 'type' ? (a, b) => ['work', 'we', 'hol'].indexOf(a) - ['work', 'we', 'hol'].indexOf(b) : ORDERED.includes(k) ? (a, b) => (a === '—') - (b === '—') || (k === 'wday' ? (+a + 6) % 7 - (+b + 6) % 7 : a.localeCompare(b))
      : (a, b) => lab(k, a).localeCompare(lab(k, b), 'th'));
    const rk = Object.keys(rt).sort(ORDERED.includes(s.r) ? keySort(s.r) : (a, b) => rt[b] - rt[a] || lab(s.r, a).localeCompare(lab(s.r, b), 'th'));
    const ck = s.c ? Object.keys(ct).sort(keySort(s.c)) : [];
    R['pv_' + t] = [[D.dims[s.r] + (s.c ? ' \\ ' + D.dims[s.c] : ''), ...ck.map((b) => lab(s.c, b)), 'รวม'],
      ...rk.map((a) => [lab(s.r, a), ...ck.map((b) => cell[a + '\u0001' + b] || 0), rt[a]]), ['รวม', ...ck.map((b) => ct[b]), all]];
    return `<div class="tbl-wrap"><table class="tbl rpt-pv" data-no-page><thead><tr><th>${esc(D.dims[s.r])}${s.c ? ` \\ ${esc(D.dims[s.c])}` : ''}</th>${ck.map((b) => `<th class="n">${esc(lab(s.c, b))}</th>`).join('')}<th class="n">รวม</th></tr></thead>
        <tbody>${rk.map((a) => `<tr><td>${esc(lab(s.r, a))}</td>${ck.map((b) => `<td class="n">${f(cell[a + '\u0001' + b])}</td>`).join('')}<td class="n"><b>${f(rt[a])}</b></td></tr>`).join('') || `<tr><td colspan="${ck.length + 2}" class="muted">ไม่มีข้อมูลในช่วงนี้</td></tr>`}</tbody>
        <tfoot><tr><th>รวม</th>${ck.map((b) => `<th class="n">${f(ct[b])}</th>`).join('')}<th class="n">${f(all)}</th></tr></tfoot></table></div>`;
  }
  function pivotCard(t) {
    const D = DEF[t], s = PV[t] = PV[t] || { ...D.def }, sc = SCOPE[t];
    const opt = (o, v) => Object.entries(o).map(([k, l]) => `<option value="${esc(k)}" ${k === v ? 'selected' : ''}>${esc(l)}</option>`).join('');
    return `<div class="card"><div class="card-head"><h3>${icon('table-2')} ตารางสรุป (Pivot)${esc(D.pvNote || '')}</h3><div class="chips">${D.scope[1].map(([k, l]) => `<label class="chip"><input type="radio" name="scope" value="${esc(k)}" ${sc === k ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div></div>
      <div class="card-body"><div class="rpt-pv-ctl">
        <div class="field"><label>แถว</label><select class="select" data-k="r">${opt(D.dims, s.r)}</select></div>
        <div class="field"><label>คอลัมน์</label><select class="select" data-k="c"><option value="">— ไม่แยก —</option>${opt(D.dims, s.c)}</select></div>
        <div class="field"><label>ค่า</label><select class="select" data-k="v">${opt({ count: 'จำนวน (นับ)', ...Object.fromEntries(Object.entries(D.sums).map(([k, o]) => [k, 'รวม ' + o.l])) }, s.v)}</select></div>
        <button type="button" class="btn green" id="pv-csv">${icon('download', 'i16')}CSV</button></div>
        <div id="pv-box">${loading}</div></div></div>`;
  }
  async function drawPivot(ctx) {
    const { t, box } = ctx, s = PV[t], el = $('#pv-box', box);
    if (!el) return;
    try {
      const cells = await call('tk_report_pivot', { ...ctx.args(), p_r: s.r, p_c: s.c || null, p_v: s.v });
      if (document.body.contains(el)) el.innerHTML = pivotTable(t, cells || []);
    } catch (e) { el.innerHTML = failed(e); }
  }

  /* ---- data table: one page from the database ---- */
  const cellText = (k, v, n) => (n ? (v == null || v === '' ? '' : num(v, n === 2 ? 2 : 0)) : k === 'date' || k === 'done' ? (v ? dateTh(v) : '') : lab(k, v));
  function listCard(t) {
    const D = DEF[t], L = LIST[t];
    return `<div class="card"><div class="card-head"><h3>${icon('list')} ${esc(D.listTitle)} <span id="ls-n" class="muted small"></span></h3></div><div class="card-body">
      <div class="toolbar"><div class="field grow"><label>ค้นหาในตาราง</label><input class="input" id="ls-q" maxlength="100" value="${esc(L.q)}" placeholder="เลขที่ / ชื่อ / สถานที่ …"></div>
        <button type="button" class="btn green" id="ls-csv" style="align-self:flex-end">${icon('download', 'i16')}ส่งออกทั้งหมด (CSV)</button></div>
      <div id="ls-box">${loading}</div></div></div>`;
  }
  async function drawList(ctx) {
    const { t, box } = ctx, D = DEF[t], L = LIST[t], el = $('#ls-box', box);
    if (!el) return;
    try {
      const d = await call('tk_report_list', { ...ctx.args(), p_q: L.q || null, p_limit: PAGE, p_offset: L.off });
      if (!document.body.contains(el)) return;
      const rows = d.rows || [], n = d.total || 0, a = n ? L.off + 1 : 0, z = L.off + rows.length;
      const nEl = $('#ls-n', box); if (nEl) nEl.textContent = `(${num(n)} ${D.unit})`;
      el.innerHTML = `<div class="tbl-wrap"><table class="tbl" data-no-page><thead><tr>${D.cols.map(([, l, nn]) => `<th${nn ? ' class="n"' : ''}>${esc(l)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map((r) => `<tr>${D.cols.map(([k, , nn]) => `<td${nn ? ' class="n"' : ''}>${esc(cellText(k, r[k], nn))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${D.cols.length}" class="muted">ไม่มีข้อมูล</td></tr>`}</tbody></table></div>
        <div class="pager"><span class="muted small">แสดง ${num(a)}–${num(z)} จาก ${num(n)}</span>
          <button type="button" class="btn ghost sm" data-pg="-1" ${L.off <= 0 ? 'disabled' : ''}>‹ ก่อนหน้า</button>
          <button type="button" class="btn ghost sm" data-pg="1" ${z >= n ? 'disabled' : ''}>ถัดไป ›</button></div>`;
      el.querySelectorAll('[data-pg]').forEach((b) => b.addEventListener('click', () => { L.off = Math.max(0, L.off + PAGE * +b.dataset.pg); drawList(ctx); }));
    } catch (e) { el.innerHTML = failed(e); }
  }
  async function listCsv(ctx, btn) {
    const D = DEF[ctx.t], L = LIST[ctx.t];
    btn.disabled = true;
    try {
      const d = await call('tk_report_list', { ...ctx.args(), p_q: L.q || null, p_limit: 5000, p_offset: 0 });
      UI.download(`${ctx.t}-${today()}.csv`, csv([D.cols.map((c) => c[1]), ...(d.rows || []).map((r) => D.cols.map(([k, , nn]) => (nn ? r[k] ?? '' : k === 'date' || k === 'done' ? r[k] ?? '' : lab(k, r[k]))))]));
      if ((d.total || 0) > 5000) UI.toast(`ส่งออก 5,000 แถวแรกจาก ${num(d.total)} · เลือกช่วงวันที่ให้สั้นลงเพื่อได้ครบ`, 'info');
    } catch (e) { UI.toast('ส่งออกไม่สำเร็จ: ' + (e.message || ''), 'error'); }
    btn.disabled = false;
  }

  /* ---- summary cards + side tables ---- */
  function sumHtml(t, s, from, to) {
    if (t === 'repair') return `<div class="svc-sts rp-sts">${card('blue', 'clipboard-list', 'คำร้องทั้งหมด', num(s.all), 'ในช่วงวันที่ที่เลือก')}${card('orange', 'shopping-cart', 'งานจัดซื้อ-จ้าง', num(s.proc), `ปิดงานแล้ว ${num(s.proc_closed)}`)}
        ${card('purple', 'wallet', 'ค่าใช้จ่ายงานจัดซื้อ-จ้าง', num(s.proc_cost, 2), 'บาท (ค่าใช้จ่ายจริง)')}${card('green', 'package', 'มูลค่าวัสดุทุกงาน', num(s.mat, 2), 'บาท (ตามรายการวัสดุที่ใช้)')}</div>`;
    if (t === 'veh') {
      const yrs = [...new Set([from.slice(0, 4), to.slice(0, 4)])];
      return `<div class="svc-sts rp-sts">${card('blue', 'car-front', 'เที่ยวรถ', num(s.trips), SCOPE.veh === 'used' ? 'ที่อนุญาตแล้ว / คืนรถแล้ว' : 'ทุกสถานะ')}${card('teal', 'calendar-days', 'วันใช้รถรวม', num(s.days), 'นับวันตามปฏิทิน')}
        ${card('orange', 'calendar-x', 'วันหยุด (ส.-อา. + นักขัตฤกษ์)', num(s.off), 'วัน · ใช้คิดเบี้ยเลี้ยง')}${card('purple', 'fuel', 'ค่าน้ำมัน', num(s.fuel, 2), 'บาท (ที่บันทึกตอนคืนรถ)')}</div>
      <div class="card"><div class="card-head"><h3>${icon('hand-coins')} เบี้ยเลี้ยงวันหยุด (ต่อพนักงานขับรถ)</h3></div><div class="card-body">
        <div class="tbl-wrap"><table class="tbl" data-no-page><thead><tr><th>พนักงานขับรถ</th><th class="n">เสาร์-อาทิตย์</th><th class="n">นักขัตฤกษ์</th><th class="n">รวม (วัน)</th><th>วันที่</th></tr></thead><tbody>
        ${(s.drivers || []).map((o) => `<tr><td>${esc(o.drv)}</td><td class="n">${num(o.we)}</td><td class="n">${num(o.ho)}</td><td class="n"><b>${num(o.we + o.ho)}</b></td><td class="small">${esc((o.dates || []).map(dateTh).join(', '))}</td></tr>`).join('')
          || '<tr><td colspan="5" class="muted">ไม่มีการใช้รถในวันหยุดช่วงนี้</td></tr>'}</tbody></table></div>
        <p class="muted small">วันหยุดนักขัตฤกษ์ที่ใช้คำนวณ: ${num((s.holidays || []).length)} วัน · แก้ไขได้ด้านล่าง · ส.-อา. คิดให้อัตโนมัติ</p></div></div>
      <div class="card" id="hol-card"><div class="card-head"><h3>${icon('calendar-heart')} วันหยุดนักขัตฤกษ์</h3></div><div class="card-body">
        <p class="help">หนึ่งบรรทัดต่อหนึ่งวัน: <b>ปปปป-ดด-วว ชื่อวันหยุด</b> (ปี ค.ศ.) เช่น 2026-12-10 วันรัฐธรรมนูญ · วันหยุดตามจันทรคติ (มาฆบูชา วิสาขบูชา อาสาฬหบูชา เข้าพรรษา) และวันหยุดชดเชย ต้องเพิ่มเองตามประกาศ</p>
        <textarea class="input" id="hol" rows="8">${esc((s.holidays || []).map((h) => `${h.day} ${h.name}`).join('\n'))}</textarea>
        <div class="actions" style="margin-top:10px;flex-wrap:wrap"><button type="button" class="btn secondary" id="hol-fix" data-yrs="${esc(yrs.join(','))}">${icon('wand-sparkles', 'i16')}เติมวันหยุดที่วันที่คงที่ (ปี ${esc(yrs.join(', '))})</button><button type="button" class="btn primary" id="hol-save">${icon('save', 'i16')}บันทึกวันหยุด</button></div></div></div>`;
    }
    // svc: free weekdays per room from today (or the start of the range) to its end; runs of consecutive weekdays
    const st = from > today() ? from : today(), runs = [];
    (s.rooms || []).forEach((r) => { let run = null; const u = new Set(r.used || []);
      for (let d = st; d <= to; d = addDays(d, 1)) { if (!(wd(d) % 6)) continue;
        if (!u.has(d)) { if (run && addDays(run.end, wd(run.end) === 5 ? 3 : 1) === d) { run.end = d; run.n++; } else { run = { room: r.name, start: d, end: d, n: 1 }; runs.push(run); } } else run = null; } });
    runs.sort((a, b) => b.n - a.n || a.start.localeCompare(b.start));
    return `<div class="svc-sts rp-sts">${card('blue', 'calendar-check', 'การจอง', num(s.bookings), SCOPE.svc === 'used' ? 'ที่อนุมัติแล้ว' : 'ทุกสถานะ')}${card('teal', 'clock', 'ชั่วโมงใช้งานรวม', num(s.hours, 1), 'ชั่วโมง')}
        ${card('green', 'calendar-days', 'วันทำการในช่วง', num(s.workdays), 'จันทร์–ศุกร์')}${card('orange', 'wrench', 'ช่วงห้องว่างยาวที่สุด', runs[0] ? num(runs[0].n) + ' วัน' : '–', runs[0] ? runs[0].room : 'ไม่มี')}</div>
      <div class="card"><div class="card-head"><h3>${icon('wrench')} ช่วงห้องว่างสำหรับบำรุงรักษา (วันทำการติดกัน ตั้งแต่ ${esc(dateTh(st))})</h3></div><div class="card-body">
        <div class="tbl-wrap"><table class="tbl" data-no-page><thead><tr><th>ห้อง</th><th class="n">ใช้งาน (ชม.) ทั้งช่วง</th><th>ช่วงว่างที่ยาวที่สุด 3 ช่วง</th></tr></thead><tbody>
        ${(s.rooms || []).map((r) => { const rr = runs.filter((x) => x.room === r.name).slice(0, 3); return `<tr><td>${esc(r.name)}</td><td class="n">${num(r.hours, 1)}</td><td>${rr.map((x) => `<span class="badge b-success">${esc(dateTh(x.start))}${x.n > 1 ? ' – ' + esc(dateTh(x.end)) : ''} · ${x.n} วัน</span>`).join(' ') || '<span class="muted">ไม่มีวันว่าง</span>'}</td></tr>`; }).join('')}</tbody></table></div>
        <p class="muted small">นับเฉพาะวันจันทร์–ศุกร์ที่ไม่มีการจอง${SCOPE.svc === 'used' ? 'ที่อนุมัติแล้ว' : ''} · ไม่รวมวันหยุดนักขัตฤกษ์ (ตรวจปฏิทินโรงเรียนก่อนวางแผน)</p></div></div>`;
  }
  function bindHolidays(box, redraw) {
    const ta = $('#hol', box); if (!ta) return;
    $('#hol-fix', box).addEventListener('click', (e) => {
      const yrs = e.currentTarget.dataset.yrs.split(',');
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
      const b = e.currentTarget; b.disabled = true;
      const { data: n, error } = await sb().rpc('tk_set_holidays', { p: lines.map((l) => ({ day: l.slice(0, 10), name: l.slice(10).trim().slice(0, 100) })) });
      b.disabled = false;
      if (error) return UI.toast(error.message, 'error');
      R.cache = {}; UI.toast(`บันทึกวันหยุด ${n} วันแล้ว`, 'success'); redraw();
    });
  }

  /* ---- one report tab: 3 calls at once (summary, pivot, first page) ---- */
  function view(t, from, to, box) {
    const D = DEF[t];
    if (!SCOPE[t]) SCOPE[t] = D.scope[0];
    if (!LIST[t]) LIST[t] = { q: '', off: 0 };
    PV[t] = PV[t] || { ...D.def };
    const ctx = { t, box, args: () => ({ p_t: t, p_from: from, p_to: to, p_scope: SCOPE[t] }) };
    const redraw = () => view(t, from, to, box);
    box.innerHTML = `<div id="sum-box"><div class="card"><div class="card-body">${loading}</div></div></div>${pivotCard(t)}${listCard(t)}`;
    UI.refreshIcons();
    // summary (repair cards are always "all"; the scope only narrows the pivot and the table)
    call('tk_report_sum', { ...ctx.args(), p_scope: t === 'repair' ? 'all' : SCOPE[t] }).then((s) => {
      const el = $('#sum-box', box); if (!el || !document.body.contains(el)) return;
      el.innerHTML = sumHtml(t, s || {}, from, to); UI.refreshIcons(); bindHolidays(box, () => { R.cache = {}; redraw(); });
      if (t === 'veh') { const hc = $('#hol-card', el); if (hc) box.appendChild(hc); }   // holiday editor sits at the bottom
    }, (e) => { const el = $('#sum-box', box); if (el) el.innerHTML = `<div class="card"><div class="card-body">${failed(e)}</div></div>`; });
    drawPivot(ctx); drawList(ctx);
    box.querySelectorAll('input[name=scope]').forEach((el) => el.addEventListener('change', () => { SCOPE[t] = el.value; LIST[t].off = 0; redraw(); }));
    box.querySelectorAll('.rpt-pv-ctl select').forEach((el) => el.addEventListener('change', () => { PV[t][el.dataset.k] = el.value; drawPivot(ctx); }));
    $('#pv-csv', box).addEventListener('click', () => UI.download(`pivot-${t}-${today()}.csv`, csv(R['pv_' + t] || [])));
    let tm; $('#ls-q', box).addEventListener('input', (e) => { clearTimeout(tm); tm = setTimeout(() => { LIST[t].q = e.target.value.trim().slice(0, 100); LIST[t].off = 0; drawList(ctx); }, 350); });
    $('#ls-csv', box).addEventListener('click', (e) => listCsv(ctx, e.currentTarget));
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
    if (R.range !== from + to) { R.range = from + to; Object.values(LIST).forEach((L) => { L.off = 0; }); }
    T().setPage('รายงานข้อมูล', `<div class="tabs">${TABS.map(([k, l]) => `<button type="button" class="tab ${t === k ? 'active' : ''}" data-href="${esc('#/report?' + new URLSearchParams({ t: k, from, to }).toString())}">${esc(l)}</button>`).join('')}</div>
      <div class="card"><div class="card-body"><form class="toolbar rpt-range" id="rpt-f">
        <div class="field"><label>ตั้งแต่</label><input class="input" type="date" name="from" value="${esc(from)}" required></div>
        <div class="field"><label>ถึง</label><input class="input" type="date" name="to" value="${esc(to)}" required></div>
        <button class="btn primary" type="submit" style="align-self:flex-end">${icon('search', 'i16')}แสดง</button>
        <div class="chips" style="align-self:flex-end"><a class="chip" href="${esc(href({ from: fiscalStart(), to: today() }))}">ปีงบประมาณนี้</a><a class="chip" href="${esc(href({ from: m0, to: today() }))}">เดือนนี้</a>
          <a class="chip" href="${esc(href({ from: addDays(today(), -364), to: today() }))}">12 เดือนล่าสุด</a>${t === 'svc' ? `<a class="chip" href="${esc(href({ from: today(), to: addDays(today(), 90) }))}">90 วันข้างหน้า</a>` : ''}</div></form>
        <p class="muted small">ข้อมูลนี้เห็นเฉพาะผู้ดูแลระบบและรองผู้อำนวยการ · ช่วงวันที่ไม่เกิน 2 ปี · สรุปผลในฐานข้อมูล</p></div></div>
      <div id="rpt-box"></div>`);
    $('#rpt-f').addEventListener('submit', (e) => { e.preventDefault(); const f = e.target; if (f.to.value < f.from.value) return UI.toast('วันที่สิ้นสุดต้องไม่ก่อนวันเริ่ม', 'error'); location.hash = href({ from: f.from.value, to: f.to.value }); });
    view(t, from, to, $('#rpt-box'));
  };
})();
