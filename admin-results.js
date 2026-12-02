// admin-results.js — admin melihat hasil setiap ujian (semua guru): ringkasan, rata-rata per kelas, tabel nilai, ekspor Excel
import { db, collection, query, where } from './firebase-config.js';
import { sessResult } from './scoring.js';
import { $, esc, empty, fmtDT, slug } from './util.js';

const { listen, stopListen } = window.CBT;
let scheds = [], cur = null, sessions = [];

window.initAdminResults = function () {
  listen('admSchedules', collection(db, 'schedules'), (s) => {
    scheds = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.startAt || b.createdAt || 0) - (a.startAt || a.createdAt || 0));
    const keep = $('adminResExam').value;
    $('adminResExam').innerHTML = '<option value="">-- Pilih ujian --</option>' + scheds.map((x) => `<option value="${x.id}">${esc(x.title)} — ${esc(x.createdByName || 'guru')} (${esc(x.startAt ? new Date(x.startAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '-')})</option>`).join('');
    if (keep && scheds.some((x) => x.id === keep)) $('adminResExam').value = keep;
  });
};

window.renderAdminResults = function () {
  cur = scheds.find((x) => x.id === $('adminResExam').value);
  if (!cur) { stopListen('admSessions'); sessions = []; return draw(); }
  const f = $('adminResClass'), keep = f.value;
  f.innerHTML = '<option value="">Semua Kelas</option>' + (cur.classes || []).map((c) => `<option>${esc(c)}</option>`).join('');
  if ((cur.classes || []).includes(keep)) f.value = keep;
  listen('admSessions', query(collection(db, 'sessions'), where('schedId', '==', cur.id)), (s) => { sessions = s.docs.map((d) => ({ id: d.id, ...d.data() })); draw(); });
};
window.redrawAdminResults = () => draw();

const rowsNow = () => {
  const cls = $('adminResClass').value;
  return sessions.filter((x) => !cls || x.class === cls).map((x) => ({ x, r: x.status === 'Selesai' ? sessResult(cur, x) : null }))
    .sort((a, b) => ((a.x.class || '') + (a.x.name || '')).localeCompare((b.x.class || '') + (b.x.name || '')));
};
function draw() {
  if (!cur) { $('adminResSummary').innerHTML = ''; $('adminResBody').innerHTML = empty(7, 'Pilih ujian untuk melihat hasilnya.'); $('adminResClasses').innerHTML = ''; return; }
  const rows = rowsNow(), done = rows.filter((o) => o.r), pcts = done.map((o) => o.r.pct), n = done.length, kkm = cur.kkm || 0;
  const card = (l, v) => `<div class="bg-slate-50 border rounded-lg p-2"><span class="block text-[10px] text-slate-500 font-bold uppercase">${l}</span><strong class="text-lg text-blue-900">${v}</strong></div>`;
  $('adminResSummary').innerHTML = card('Terdaftar Sesi', rows.length) + card('Selesai', n) + card('Rata-rata', n ? (pcts.reduce((a, b) => a + b, 0) / n).toFixed(1) : '-') +
    card('Tertinggi', n ? Math.max(...pcts).toFixed(1) : '-') + card('Terendah', n ? Math.min(...pcts).toFixed(1) : '-') + card('Tuntas', n ? Math.round(done.filter((o) => o.r.pct >= kkm).length / n * 100) + '%' : '-');
  const byC = {}; done.forEach((o) => (byC[o.x.class || '-'] ||= []).push(o.r.pct));
  $('adminResClasses').innerHTML = Object.keys(byC).length ? `<h4 class="font-bold text-xs text-slate-700 pt-2">Rata-rata per Kelas</h4><div class="flex flex-wrap gap-2">${Object.entries(byC).sort().map(([c, a]) =>
    `<div class="border rounded-lg px-3 py-1.5 text-xs"><b>${esc(c)}</b>: ${(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1)} <span class="text-slate-400">(${a.length} murid)</span></div>`).join('')}</div>` : '';
  $('adminResBody').innerHTML = rows.length ? rows.map(({ x, r }) => `<tr class="border-b text-xs"><td class="p-2.5 font-bold">${esc(x.name || x.username)}</td><td class="p-2.5">${esc(x.class || '-')}</td>
    <td class="p-2.5">${esc(x.status)}</td><td class="p-2.5">${x.violations || 0}x</td>
    <td class="p-2.5 font-bold text-blue-900">${r ? r.pct.toFixed(1) : '-'}${r?.pending ? ' <span class="text-amber-600 font-normal">(uraian belum dikoreksi)</span>' : ''}</td>
    <td class="p-2.5">${r ? `<span class="px-2 py-0.5 rounded font-bold ${r.pct >= kkm ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}">${r.pct >= kkm ? 'TUNTAS' : 'REMEDIAL'}</span>` : '-'}</td>
    <td class="p-2.5 text-[11px] text-slate-500">${esc(fmtDT(x.finishedAt))}</td></tr>`).join('') : empty(7, 'Belum ada murid yang masuk ujian ini.');
}
window.exportAdminResults = function () {
  if (!cur || !sessions.length) return alert('Pilih ujian yang sudah memiliki data terlebih dahulu.');
  if (typeof XLSX === 'undefined') return alert('Pustaka XLSX belum dimuat. Muat ulang halaman.');
  const rows = [['No', 'Nama', 'NISN', 'Kelas', 'Status', 'Pelanggaran', 'Nilai', 'Keterangan', 'Selesai']].concat(rowsNow().map(({ x, r }, i) =>
    [i + 1, x.name || x.username, x.nisn || '', x.class || '', x.status, x.violations || 0, r ? +r.pct.toFixed(1) : '', r ? (r.pct >= (cur.kkm || 0) ? 'TUNTAS' : 'REMEDIAL') : '', x.finishedAt ? fmtDT(x.finishedAt) : '']));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Hasil'); XLSX.writeFile(wb, `Hasil_${slug(cur.title)}.xlsx`);
};
