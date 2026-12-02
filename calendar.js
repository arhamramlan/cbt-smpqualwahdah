// calendar.js — kalender jadwal ujian untuk semua pengguna (admin & guru melihat semua; siswa hanya ujian miliknya)
import { db, collection, query, where } from './firebase-config.js';
import { $, esc, fmtStart } from './util.js';

const { listen, stopListen, getSession } = window.CBT;
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const cal = { y: new Date().getFullYear(), m: new Date().getMonth(), sel: null, a: [], b: [] };
const keyOf = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

function events() {
  const u = getSession(), map = new Map(), mine = u.role === 'siswa';
  [...cal.a, ...cal.b].forEach((s) => {
    if (s.active === false || !s.startAt) return;
    if (mine && s.targetUids && !s.targetUids.includes(u.uid)) return;           // remedial/susulan hanya untuk siswa terpilih
    map.set(s.id, s);
  });
  return [...map.values()].sort((a, b) => a.startAt - b.startAt);
}
const tone = (s, now = Date.now()) => {
  const end = s.startAt + ((s.duration || 0) + (s.lateTolerance || 0)) * 60000;
  return now > end ? ['bg-slate-200 text-slate-600', 'Selesai'] : now >= s.startAt ? ['bg-emerald-100 text-emerald-800', 'Berlangsung'] : ['bg-blue-100 text-blue-800', 'Akan datang'];
};
const chip = (s) => `<div class="rounded px-1 py-0.5 text-[9px] leading-tight font-semibold truncate ${tone(s)[0]}" title="${esc(s.title)}">${esc(new Date(s.startAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }))} ${esc(s.title)}</div>`;

function draw() {
  const ev = events(), by = {}; ev.forEach((s) => (by[keyOf(new Date(s.startAt))] ||= []).push(s));
  $('calTitle').innerText = `${MONTHS[cal.m]} ${cal.y}`;
  const first = (new Date(cal.y, cal.m, 1).getDay() + 6) % 7, days = new Date(cal.y, cal.m + 1, 0).getDate(), today = keyOf(new Date());
  let cells = ''; for (let i = 0; i < first; i++) cells += '<div></div>';
  for (let d = 1; d <= days; d++) {
    const k = `${cal.y}-${cal.m}-${d}`, list = by[k] || [], isToday = k === today, isSel = cal.sel === k;
    cells += `<button onclick="calPick('${k}')" class="text-left rounded-lg border p-1 min-h-[3.75rem] md:min-h-[5.5rem] flex flex-col gap-0.5 overflow-hidden hover:border-blue-400 ${isSel ? 'ring-2 ring-blue-600' : ''} ${isToday ? 'border-blue-600 bg-blue-50/60' : 'bg-white'}">
      <span class="text-[11px] font-bold ${isToday ? 'text-blue-700' : 'text-slate-600'}">${d}</span>
      ${list.slice(0, 2).map(chip).join('')}${list.length > 2 ? `<span class="text-[9px] text-slate-500 font-semibold">+${list.length - 2} lagi</span>` : ''}</button>`;
  }
  $('calGrid').innerHTML = cells;
  const detail = cal.sel ? (by[cal.sel] || []) : ev.filter((s) => s.startAt >= Date.now() - 36e5).slice(0, 6);
  $('calDetailTitle').innerText = cal.sel ? `Ujian pada ${cal.sel.split('-').reverse().map((x, i) => (i === 1 ? +x + 1 : x)).join('/')}` : 'Ujian mendatang';
  $('calDetail').innerHTML = detail.length ? detail.map((s) => { const [cls, lbl] = tone(s); return `<div class="border rounded-lg p-2.5 text-xs flex flex-wrap justify-between gap-2">
    <div class="min-w-0"><strong class="text-slate-800">${esc(s.title)}</strong>${s.kind ? ` <span class="text-[10px] text-violet-700 font-bold">${s.kind === 'remedial' ? 'Remedial' : 'Susulan'}</span>` : ''}
      <p class="text-[11px] text-slate-500">${esc(s.subject || '')} • ${esc(fmtStart(s))} • ${s.duration} menit • Kelas ${esc((s.classes || []).join(', ') || '-')}</p></div>
    <span class="px-2 py-0.5 rounded text-[10px] font-bold self-start ${cls}">${lbl}</span></div>`; }).join('') : '<p class="text-xs text-slate-400 p-2">Tidak ada ujian.</p>';
}
const move = (d) => { const x = new Date(cal.y, cal.m + d, 1); cal.y = x.getFullYear(); cal.m = x.getMonth(); cal.sel = null; draw(); };
window.calPrev = () => move(-1); window.calNext = () => move(1);
window.calToday = () => { const n = new Date(); cal.y = n.getFullYear(); cal.m = n.getMonth(); cal.sel = keyOf(n); draw(); };
window.calPick = (k) => { cal.sel = cal.sel === k ? null : k; draw(); };

// ---- feed data: dimulai saat login (dipakai kalender penuh & widget di panel kanan), dilepas otomatis saat logout ----
const subs = []; let feedUid = null;
function notify() { subs.forEach((f) => { try { f(); } catch (e) { /* abaikan */ } }); if (!$('modalCalendar').classList.contains('hidden')) draw(); }
window.startCalendarFeed = function () {
  const u = getSession(); if (!u || feedUid === u.uid) return; feedUid = u.uid;
  const mapDocs = (s) => s.docs.map((d) => ({ id: d.id, ...d.data() }));
  if (u.role === 'siswa') {
    if (u.class) listen('calClass', query(collection(db, 'examList'), where('classes', 'array-contains', u.class)), (s) => { cal.a = mapDocs(s); notify(); });
    listen('calUid', query(collection(db, 'examList'), where('targetUids', 'array-contains', u.uid)), (s) => { cal.b = mapDocs(s); notify(); });
  } else listen('calAll', collection(db, 'examList'), (s) => { cal.a = mapDocs(s); cal.b = []; notify(); });
};
window.CBTCal = { events, onChange: (fn) => subs.push(fn), key: keyOf, tone };

window.openCalendar = function (dateKey) {
  if (!getSession()) return;
  window.startCalendarFeed();
  const n = new Date(); cal.y = n.getFullYear(); cal.m = n.getMonth(); cal.sel = null;
  if (typeof dateKey === 'string' && /^\d+-\d+-\d+$/.test(dateKey)) { const [y, m] = dateKey.split('-').map(Number); cal.y = y; cal.m = m; cal.sel = dateKey; }
  $('modalCalendar').classList.remove('hidden'); draw();
};
window.closeCalendar = () => $('modalCalendar').classList.add('hidden');
