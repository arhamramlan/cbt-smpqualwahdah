// shell.js — kerangka aplikasi: menu samping (laci di layar kecil), sapaan, dan panel kanan (profil, mini kalender, jadwal, pengingat)
import { $, esc, fmtStart } from './util.js';

const { getSession } = window.CBT;
const ROLE = { admin: 'Administrator', guru: 'Guru', siswa: 'Murid' };
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const setAvatar = (el, u) => { if (!el) return; el.style.overflow = 'hidden'; el.innerHTML = u.photo ? `<img src="${u.photo}" alt="" style="width:100%;height:100%;object-fit:cover">` : esc((u.name || u.username || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()); };
const mini = { y: new Date().getFullYear(), m: new Date().getMonth() };
let timer = null;

window.toggleSidebar = (force) => {
  const sb = $('sidebar'), open = typeof force === 'boolean' ? force : !sb.classList.contains('open');
  sb.classList.toggle('open', open); $('sidebarBackdrop').classList.toggle('hidden', !open);
};
// panel kanan: layar lebar = di samping (bisa disembunyikan, diingat); layar kecil = laci dari kanan
try { if (localStorage.getItem('cbt_rp_hidden') === '1') document.body?.classList.add('rp-hidden'); } catch (e) { /* abaikan */ }
window.togglePanel = (force) => {
  if (innerWidth >= 1536) {
    const hide = typeof force === 'boolean' ? !force : !document.body.classList.contains('rp-hidden');
    document.body.classList.toggle('rp-hidden', hide); try { localStorage.setItem('cbt_rp_hidden', hide ? '1' : '0'); } catch (e) { /* abaikan */ } return;
  }
  const rp = $('rightPanel'), open = typeof force === 'boolean' ? force : !rp.classList.contains('open');
  rp.classList.toggle('open', open); $('panelBackdrop').classList.toggle('hidden', !open);
};
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { window.toggleSidebar(false); if (innerWidth < 1536) window.togglePanel(false); } });
document.addEventListener('click', (e) => { if (innerWidth < 1024 && e.target.closest?.('#sidebar button')) window.toggleSidebar(false); });   // tutup laci setelah memilih menu

window.applyShell = function (s) {
  $('appShell').classList.toggle('authed', !!s);
  ['menuAdmin', 'menuTeacher', 'menuStudent'].forEach((id) => $(id).classList.add('hidden'));
  if (!s) { window.toggleSidebar(false); clearInterval(timer); return; }
  $({ admin: 'menuAdmin', guru: 'menuTeacher', siswa: 'menuStudent' }[s.role] || 'menuStudent').classList.remove('hidden');
  const name = s.name || s.username || 'Pengguna', words = name.trim().split(/\s+/), first = words[0];
  $('topHello').innerText = `Halo, ${first} 👋`;
  $('topSub').innerText = new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  setAvatar($('rpAvatar'), s); setAvatar($('sideAvatar'), s); setAvatar($('topAvatar'), s);
  $('rpName').innerText = name; $('rpRole').innerText = ROLE[s.role] || s.role;
  $('rpMeta').innerText = s.role === 'siswa' ? `Kelas ${s.class || '-'}${s.nisn ? ' • NISN ' + s.nisn : ''}` : `@${s.username || ''}`;
  $('sideUserName').innerText = name; $('sideUserRole').innerText = ROLE[s.role] || s.role;
  mini.y = new Date().getFullYear(); mini.m = new Date().getMonth();
  window.startCalendarFeed?.(); window.startHelpFeed?.(s); window.CBTCal?.onChange(drawWidgets);
  $('btnHelpOpen').classList.toggle('hidden', s.role === 'admin');
  drawWidgets(); clearInterval(timer); timer = setInterval(drawWidgets, 60000);
};

// menu murid: gulir ke bagian yang dipilih
window.studentGo = (where, btn) => {
  if (where === 'calendar') return window.openCalendar();
  document.querySelectorAll('#menuStudent .side-btn').forEach((b) => b.classList.remove('active-tab')); btn?.classList.add('active-tab');
  const el = $({ list: 'studentExamList', rules: 'studentRulesBox', token: 'studentTokenBox' }[where]); if (!el) return;
  if (el.tagName === 'DETAILS') el.open = true;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

const rel = (ms) => { const m = Math.round(ms / 60000); if (m <= 0) return 'sedang berlangsung'; if (m < 60) return `${m} menit lagi`; const h = Math.floor(m / 60); return h < 24 ? `${h} jam${m % 60 ? ` ${m % 60} menit` : ''} lagi` : `${Math.floor(h / 24)} hari lagi`; };
document.addEventListener('cbt-msgs', () => drawWidgets());   // jumlah pesan belum dibaca berubah
window.miniCalMove = (d) => { const x = new Date(mini.y, mini.m + d, 1); mini.y = x.getFullYear(); mini.m = x.getMonth(); drawWidgets(); };

function drawWidgets() {
  if (!getSession() || !$('miniCal')) return;
  const ev = window.CBTCal?.events() || [], key = window.CBTCal?.key, now = Date.now(), has = new Set(ev.map((s) => key(new Date(s.startAt))));
  // mini kalender
  $('miniCalTitle').innerText = `${MONTHS[mini.m]} ${mini.y}`;
  const first = (new Date(mini.y, mini.m, 1).getDay() + 6) % 7, days = new Date(mini.y, mini.m + 1, 0).getDate(), today = key(new Date());
  let cells = '<span></span>'.repeat(first);
  for (let d = 1; d <= days; d++) {
    const k = `${mini.y}-${mini.m}-${d}`, t = k === today, e = has.has(k);
    cells += `<button onclick="openCalendar('${k}')" class="mini-day ${t ? 'today' : ''} ${e ? 'has' : ''}" title="${e ? 'Ada ujian' : ''}">${d}</button>`;
  }
  $('miniCal').innerHTML = cells;
  // jadwal terdekat
  const upcoming = ev.filter((s) => s.startAt + ((s.duration || 0) + (s.lateTolerance || 0)) * 60000 >= now).slice(0, 3);
  $('rpSchedule').innerHTML = upcoming.length ? upcoming.map((s) => `<div><p class="text-[10px] text-slate-400 mb-0.5">${esc(new Date(s.startAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'long' }))}</p>
    <div class="sched-card"><span class="font-extrabold text-sm">${esc(new Date(s.startAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace('.', ':'))}</span>
      <div class="min-w-0"><p class="font-bold text-xs truncate">${esc(s.title)}</p><p class="text-[10px] text-slate-500 truncate">${esc(s.subject || '')} • Kelas ${esc((s.classes || []).join(', '))}</p></div></div></div>`).join('')
    : '<p class="text-xs text-slate-400">Belum ada jadwal ujian mendatang.</p>';
  // pengingat
  const nxt = upcoming[0], unread = window.CBT.unreadMessages?.() || 0, helpR = window.CBT.unreadHelp?.() || 0, helpN = window.CBT.newHelp?.() || 0, items = [];
  if (nxt) items.push(`<i class="fa-solid fa-clock text-amber-600"></i><div class="min-w-0"><p class="font-bold text-xs truncate">${esc(nxt.title)}</p><p class="text-[10px] text-slate-500">${nxt.startAt > now ? 'Mulai ' + rel(nxt.startAt - now) : 'Sedang berlangsung'} • ${esc(fmtStart(nxt))}</p></div>`);
  if (unread) items.push(`<i class="fa-solid fa-envelope text-blue-600"></i><div><p class="font-bold text-xs">${unread} pesan belum dibaca</p><p class="text-[10px] text-slate-500">Lihat di dashboard</p></div>`);
  if (helpR) items.push(`<i class="fa-solid fa-life-ring text-emerald-600"></i><div><p class="font-bold text-xs">${helpR} balasan dari admin</p><p class="text-[10px] text-slate-500">Buka "Bantuan Admin"</p></div>`);
  if (helpN) items.push(`<i class="fa-solid fa-life-ring text-rose-600"></i><div><p class="font-bold text-xs">${helpN} pesan bantuan baru</p><p class="text-[10px] text-slate-500">Buka tab Pesan Bantuan</p></div>`);
  $('rpReminders').innerHTML = items.length ? items.map((x) => `<div class="remind">${x}</div>`).join('') : '<p class="text-xs text-slate-400">Tidak ada pengingat.</p>';
}
