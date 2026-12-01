// teacher-messages.js — guru/pengawas mengirim pesan pribadi ke siswa tertentu (tampil real-time di layar siswa)
import { db, collection, addDoc } from './firebase-config.js';
import { me, schedOf } from './teacher-state.js';
import { getRoster } from './teacher-exams.js';
import { $, esc } from './util.js';

const { runChunks, log: logActivity } = window.CBT;
let roster = [];

window.openMessageModal = async function (uid) {
  const s = schedOf($('monitorExamSelect').value);
  if (!s) return alert('Pilih ujian di tab Monitoring terlebih dahulu.');
  roster = (await getRoster()).filter((u) => (s.targetUids ? s.targetUids.includes(u.uid) : (s.classes || []).includes(u.class))).sort((a, b) => (a.class + a.name).localeCompare(b.class + b.name));
  $('msgExamInfo').innerText = `Ujian: ${s.title}`; $('msgText').value = ''; $('msgSearch').value = ''; $('msgCount').innerText = '0';
  $('msgRecipients').innerHTML = roster.length ? roster.map((u) => `<label data-name="${esc((u.name || u.username).toLowerCase())}" class="flex items-center gap-2 text-xs py-1 px-1 rounded hover:bg-slate-50">
    <input type="checkbox" name="msgTo" value="${u.uid}" ${u.uid === uid ? 'checked' : ''} onchange="msgCountChanged()"><span class="flex-1">${esc(u.name || u.username)} <span class="text-slate-400">(${esc(u.class || '-')})</span></span></label>`).join('')
    : '<p class="text-xs text-slate-400 p-2">Tidak ada siswa pada ujian ini.</p>';
  window.msgCountChanged(); $('modalMessage').classList.remove('hidden');
};
window.closeMessageModal = () => $('modalMessage').classList.add('hidden');
window.msgCountChanged = () => { $('msgCount').innerText = document.querySelectorAll('input[name="msgTo"]:checked').length; };
window.msgFilter = () => { const q = $('msgSearch').value.toLowerCase().trim(); document.querySelectorAll('#msgRecipients label').forEach((l) => l.classList.toggle('hidden', !!q && !l.dataset.name.includes(q))); };
window.msgSelectAll = (on) => { document.querySelectorAll('#msgRecipients label:not(.hidden) input[name="msgTo"]').forEach((c) => (c.checked = on)); window.msgCountChanged(); };

window.handleSendMessage = async function (e) {
  e.preventDefault();
  const to = [...document.querySelectorAll('input[name="msgTo"]:checked')].map((c) => c.value), text = $('msgText').value.trim();
  if (!to.length) return alert('Pilih minimal satu penerima!');
  if (!text) return alert('Tulis isi pesan terlebih dahulu.');
  const names = Object.fromEntries(roster.map((u) => [u.uid, u.name || u.username])), sid = schedOf($('monitorExamSelect').value)?.id || '';
  const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
  try {
    await runChunks(to, (uid) => addDoc(collection(db, 'messages'), { toUid: uid, toName: names[uid] || '', fromUid: me.uid, fromName: me.name || me.username || 'Pengawas', text, ts: Date.now(), read: false, schedId: sid }), 15);
    logActivity(`Mengirim pesan pribadi ke ${to.length} siswa: ${text.slice(0, 60)}`);
    window.closeMessageModal(); alert(`Pesan terkirim ke ${to.length} siswa.`);
  } catch (err) { alert('Gagal mengirim pesan: ' + err.message); }
  finally { btn.disabled = false; }
};
