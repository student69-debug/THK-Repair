/* THK-Repair as an installable app with Web Push (owner, 8 Dec 2026). Copied from Student Life's js/push.js and reworded.
   Push.register() after sign-in, Push.slot() puts a one-line box on the home page, Push.fill(box) shows what this device can
   do: turn on, or why it can't (iPhone not installed, blocked). The database decides who is told (repair_save / repair_action
   → private.push_notify); this file only registers the device (push_subscribe, the same list Student Life uses). */
(function () {
  const { icon } = UI;
  const sb = () => window.Store.sb;
  const framed = () => { try { return window.top !== window.self; } catch (e) { return true; } };
  const ios = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const able = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  let reg = null, listening = false;
  const BRAVE = 'brave-push-off';
  const BRAVE_HTML = '<b>เบราว์เซอร์ Brave ปิดบริการแจ้งเตือนไว้</b> · พิมพ์ <code>brave://settings/privacy</code> ในช่องที่อยู่เว็บ → เปิด <b>"Use Google services for push messaging"</b> → ปิดแล้วเปิด Brave ใหม่ แล้วกดเปิดการแจ้งเตือนอีกครั้ง (หรือใช้ Chrome / Edge)';

  async function rpc(name, args) { const { data, error } = await sb().rpc(name, args); if (error) throw error; return data; }

  async function register() {
    if (!('serviceWorker' in navigator) || framed()) return null;
    try { reg = await navigator.serviceWorker.register('sw.js'); } catch (e) { reg = null; }
    if (!listening) {
      listening = true;
      // a tapped notification asks an open tab to go to its page
      navigator.serviceWorker.addEventListener('message', (e) => { const go = e.data && e.data.go; if (typeof go === 'string' && /^#\//.test(go)) location.hash = go; });
    }
    return reg;
  }
  async function sub() {
    const r = reg || (await navigator.serviceWorker.getRegistration());
    return r ? r.pushManager.getSubscription() : null;
  }
  async function state() {
    if (framed()) return 'framed';
    if (ios() && !standalone()) return 'ios';
    if (!able()) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    return Notification.permission === 'granted' && (await sub()) ? 'on' : 'off';
  }
  const bytes = (b64) => { const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
  async function enable() {
    const r = reg || (await register());
    if (!r) throw new Error('เบราว์เซอร์นี้ใช้การแจ้งเตือนไม่ได้');
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('ยังไม่ได้อนุญาตการแจ้งเตือน');
    const key = await rpc('push_public_key');
    if (!key) throw new Error('ระบบแจ้งเตือนยังไม่พร้อม ลองใหม่ภายหลัง');
    await navigator.serviceWorker.ready;
    let s = await r.pushManager.getSubscription();
    if (!s) {
      try { s = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }); } catch (e) {
        if (navigator.brave || /push service error/i.test(e.message || '')) throw new Error(BRAVE);
        throw e;
      }
    }
    const j = s.toJSON();
    await rpc('push_subscribe', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_ua: navigator.userAgent.slice(0, 300) });
  }

  const slot = () => '<div class="push-slot" data-push-slot></div>';
  async function fill(box) {
    if (!box) return;
    const st = await state().catch(() => 'unsupported');
    const line = (ic, tone, html, btns = '') => `<div class="notice ${tone} push-line">${icon(ic, 'i16')}<span>${html}</span>${btns ? `<span class="push-btns">${btns}</span>` : ''}</div>`;
    const btn = (label) => `<button type="button" class="btn primary sm" data-push="on">${label}</button>`;
    // turned on = nothing shown (same as Student Life); the line stays until the person allows notifications
    if (st === 'unsupported' || st === 'on') { box.innerHTML = ''; return; }
    box.innerHTML = st === 'off' ? line('bell', 'info', '<b>รับการแจ้งเตือนบนเครื่องนี้</b> · เด้งเตือนทันทีเมื่อมีงานแจ้งซ่อมรอคุณ หรือคำร้องของคุณเปลี่ยนสถานะ แม้ไม่ได้เปิดเว็บ', btn('เปิดการแจ้งเตือน'))
      : st === 'framed' ? line('bell', 'info', '<b>การแจ้งเตือน</b> เปิดได้เมื่อเข้าระบบจากลิงก์หลัก', '<a class="btn primary sm" href="' + UI.esc(location.origin + location.pathname) + '" target="_blank" rel="noopener">เปิดลิงก์หลัก</a>')
      : st === 'ios' ? line('smartphone', 'info', `<b>iPhone / iPad:</b> กดปุ่มแชร์ ${icon('share', 'i16')} → <b>เพิ่มไปยังหน้าจอโฮม</b> แล้วเปิด TK-ONE SERVICE จากไอคอนนั้น จึงเปิดการแจ้งเตือนได้ (iOS 16.4 ขึ้นไป)`)
      : line('bell-off', 'warn', '<b>เบราว์เซอร์บล็อกการแจ้งเตือนไว้</b> · เปิดได้ที่การตั้งค่าเว็บไซต์ (รูปแม่กุญแจข้างที่อยู่เว็บ) → การแจ้งเตือน → อนุญาต แล้วโหลดหน้าใหม่');
    UI.refreshIcons();
    box.querySelectorAll('[data-push]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await enable();
        UI.toast('เปิดการแจ้งเตือนแล้ว · ระบบส่งการแจ้งเตือนทดสอบให้ 1 ครั้ง', 'success');
        rpc('push_test').catch(() => {});
      } catch (e) {
        if (e.message === BRAVE) { box.innerHTML = line('bell-off', 'warn', BRAVE_HTML, btn('ลองอีกครั้ง')); UI.refreshIcons(); box.querySelector('[data-push]').addEventListener('click', () => fill(box)); return; }
        UI.toast(e.message || String(e), 'error');
      }
      fill(box);
    }));
  }
  const fillAll = (root) => (root || document).querySelectorAll('[data-push-slot]').forEach(fill);

  // the red number on the installed app's icon = the bell's count; the worker adds 1 per notification while the app is closed
  let lastBadge = -1;
  function badge(n) {
    n = Math.max(0, Number(n) || 0);
    if (n === lastBadge) return;
    lastBadge = n;
    try { if (navigator.setAppBadge) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {}); } catch (e) { /* not supported */ }
    try { if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ badge: n }); } catch (e) { /* no worker */ }
  }
  window.Push = { register, state, enable, slot, fill, fillAll, badge };
})();
