// help.js — guru & murid mengirim pesan bantuan langsung ke admin; admin membalas/menandai selesai (real-time)
import { db, collection, addDoc, updateDoc, deleteDoc, doc, query, where } from './firebase-config.js';
import { $, esc, fmtDT } from './util.js';

const { listen, runChunks, getSession, log: logActivity } = window.CBT;
const CATS = ['Kendala login / akun', 'Masalah saat ujian', 'Soal / jadwal ujian', 'Nilai / hasil', 'Lainnya'];
const ST = { baru: ['Terkirim', 'bg-amber-100 text-amber-800'], dibaca: ['Dibaca admin', 'bg-sky-100 text-sky-800'], dibalas: ['Dibalas', 'bg-emerald-100 text-emerald-800'], selesai: ['Selesai', 'bg-slate-200 text-slate-600'] };
const ROLE = { guru: 'Guru', siswa: 'Murid', admin: 'Admin' };
let mine = [], all = [], started = null, filter = 'aktif';
const sortDesc = (a) => a.sort((x, y) => (y.ts || 0) - (x.ts || 0));
const notify = () => document.dispatchEvent(new Event('cbt-msgs'));

window.CBT.unreadHelp = () => mine.filter((r) => r.reply && r.replySeen === false).length;     // balasan admin yang belum dilihat
window.CBT.newHelp = () => all.filter((r) => r.status === 'baru').length;                         // pesan baru untuk admin

window.startHelpFeed = function (u) {
  if (!u || started === u.uid) return; started = u.uid;
  const map = (s) => s.docs.map((d) => ({ id: d.id, ...d.data() }));
  if (u.role === 'admin') {
    listen('helpAll', collection(db, 'helpRequests'), (s) => { all = sortDesc(map(s)); badge(); if (!$('adminTabHelp').classList.contains('hidden')) drawAdmin(); notify(); });
  } else {
    listen('helpMine', query(collection(db, 'helpRequests'), where('fromUid', '==', u.uid)), (s) => { mine = sortDesc(map(s)); badge(); if (!$('modalHelp').classList.contains('hidden')) drawMine(); notify(); });
  }
};
function badge() {
  const n = window.CBT.newHelp(), m = window.CBT.unreadHelp();
  const a = $('helpBadge'); if (a) { a.innerText = n; a.classList.toggle('hidden', !n); }
  document.querySelectorAll('[data-help-badge]').forEach((b) => { b.innerText = m; b.classList.toggle('hidden', !m); });
}

// ---------------- pengirim (guru / murid) ----------------
function drawMine() {
  $('helpHistory').innerHTML = mine.length ? mine.map((r) => `<div class="border rounded-xl p-2.5 space-y-1.5 text-xs">
    <div class="flex flex-wrap justify-between items-center gap-1"><span class="text-[10px] text-slate-400">${esc(fmtDT(r.ts))} • ${esc(r.category || '')}</span>
      <span class="px-2 py-0.5 rounded text-[10px] font-bold ${(ST[r.status] || ST.baru)[1]}">${(ST[r.status] || ST.baru)[0]}</span></div>
    <p class="whitespace-pre-wrap">${esc(r.text)}</p>
    ${r.reply ? `<div class="bg-amber-50 border border-amber-200 rounded-lg p-2"><b class="text-[11px]"><i class="fa-solid fa-reply mr-1"></i>Balasan ${esc(r.replyBy || 'Admin')}</b><p class="whitespace-pre-wrap">${esc(r.reply)}</p></div>` : ''}</div>`).join('')
    : '<p class="text-xs text-slate-400 text-center py-3">Belum ada pesan. Tulis kendala Anda di atas.</p>';
}
window.openHelp = function () {
  const u = getSession(); if (!u) return;
  $('helpCategory').innerHTML = CATS.map((c) => `<option>${esc(c)}</option>`).join('');
  $('helpText').value = ''; drawMine(); $('modalHelp').classList.remove('hidden');
  const unseen = mine.filter((r) => r.reply && r.replySeen === false);                         // anggap sudah dilihat saat modal dibuka
  if (unseen.length) runChunks(unseen, (r) => updateDoc(doc(db, 'helpRequests', r.id), { replySeen: true }), 10).then(() => { unseen.forEach((r) => (r.replySeen = true)); badge(); notify(); });
};
window.closeHelp = () => $('modalHelp').classList.add('hidden');
window.handleSendHelp = async function (e) {
  e.preventDefault();
  const u = getSession(), text = $('helpText').value.trim(); if (!text) return alert('Tulis pesan Anda terlebih dahulu.');
  const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
  try {
    await addDoc(collection(db, 'helpRequests'), { fromUid: u.uid, fromName: u.name || u.username, fromRole: u.role, fromClass: u.class || '', category: $('helpCategory').value, text, ts: Date.now(), status: 'baru', replySeen: true });
    $('helpText').value = ''; logActivity(`Mengirim pesan bantuan ke admin (${$('helpCategory').value}).`); alert('Pesan terkirim ke admin. Balasan akan muncul di sini.');
  } catch (err) { alert('Gagal mengirim pesan: ' + err.message); }
  finally { btn.disabled = false; }
};

// ---------------- admin ----------------
function drawAdmin() {
  const list = all.filter((r) => filter === 'semua' || (filter === 'selesai' ? r.status === 'selesai' : r.status !== 'selesai'));
  $('helpAdminList').innerHTML = list.length ? list.map((r) => `<div class="border rounded-xl p-3 space-y-2 text-xs ${r.status === 'baru' ? 'border-amber-400 bg-amber-50/40' : ''}">
    <div class="flex flex-wrap justify-between items-start gap-2"><div><b class="text-sm">${esc(r.fromName)}</b>
      <span class="ml-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">${esc(ROLE[r.fromRole] || r.fromRole)}${r.fromClass ? ' • ' + esc(r.fromClass) : ''}</span>
      <p class="text-[10px] text-slate-400">${esc(fmtDT(r.ts))} • ${esc(r.category || '')}</p></div>
      <span class="px-2 py-0.5 rounded text-[10px] font-bold ${(ST[r.status] || ST.baru)[1]}">${(ST[r.status] || ST.baru)[0]}</span></div>
    <p class="whitespace-pre-wrap">${esc(r.text)}</p>
    ${r.reply ? `<div class="bg-slate-50 border rounded-lg p-2"><b class="text-[11px]">Balasan Anda</b><p class="whitespace-pre-wrap">${esc(r.reply)}</p></div>` : ''}
    ${r.status !== 'selesai' ? `<textarea id="reply_${r.id}" rows="2" maxlength="500" placeholder="Tulis balasan…" class="inp"></textarea>` : ''}
    <div class="flex flex-wrap gap-2">${r.status !== 'selesai' ? `<button onclick="replyHelp('${r.id}')" class="btn btn-blue">Kirim Balasan</button><button onclick="doneHelp('${r.id}')" class="btn btn-green">Tandai Selesai</button>` : `<button onclick="reopenHelp('${r.id}')" class="btn btn-gray">Buka Kembali</button>`}
      <button onclick="deleteHelp('${r.id}')" class="btn btn-red">Hapus</button></div></div>`).join('') : '<p class="text-xs text-slate-400 p-4 text-center">Tidak ada pesan.</p>';
}
window.initAdminHelp = function () {
  drawAdmin();
  const fresh = all.filter((r) => r.status === 'baru');                                         // membuka tab = menandai "dibaca"
  if (fresh.length) runChunks(fresh, (r) => updateDoc(doc(db, 'helpRequests', r.id), { status: 'dibaca' }), 10);
};
window.helpFilter = (v) => { filter = v; drawAdmin(); };
window.replyHelp = async (id) => {
  const t = $(`reply_${id}`)?.value.trim(); if (!t) return alert('Tulis balasan terlebih dahulu.');
  await updateDoc(doc(db, 'helpRequests', id), { reply: t, replyBy: getSession().name || 'Admin', replyTs: Date.now(), status: 'dibalas', replySeen: false });
  logActivity('Membalas pesan bantuan.');
};
window.doneHelp = (id) => updateDoc(doc(db, 'helpRequests', id), { status: 'selesai' });
window.reopenHelp = (id) => updateDoc(doc(db, 'helpRequests', id), { status: 'dibaca' });
window.deleteHelp = async (id) => { if (confirm('Hapus pesan ini?')) await deleteDoc(doc(db, 'helpRequests', id)); };
