// ui-feedback.js — pengganti alert() bawaan browser: pesan singkat jadi "toast", pesan panjang/berbaris jadi kotak dialog di dalam halaman.
// Tidak memindahkan fokus jendela (aman saat ujian) dan tidak memblokir halaman. confirm() tetap bawaan karena butuh jawaban langsung.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kindOf = (m) => (/gagal|error|ditolak|kesalahan/i.test(m) ? 'err'
  : /belum|harus|wajib|minimal|maksimal|kosong|pilih |tulis |isi |masukkan|centang|tidak (bisa|valid|dapat|boleh|ada)|sudah (dipakai|ada)|salah|terlambat|lewat/i.test(m) ? 'warn'
  : /berhasil|tersimpan|terkirim|diperbarui|ditambahkan|diterbitkan|dihapus|dipulihkan|diizinkan|dikumpulkan|✔/i.test(m) ? 'ok' : 'info');
const ICON = { ok: 'fa-circle-check', warn: 'fa-triangle-exclamation', err: 'fa-circle-xmark', info: 'fa-circle-info' };

function host() {
  let h = document.getElementById('toastHost');
  if (!h) { h = Object.assign(document.createElement('div'), { id: 'toastHost' }); h.setAttribute('aria-live', 'polite'); document.body.appendChild(h); }
  return h;
}
function toast(msg) {
  const k = kindOf(msg), t = document.createElement('div');
  t.className = `toast toast-${k}`; t.innerHTML = `<i class="fa-solid ${ICON[k]}"></i><span>${esc(msg)}</span>`;
  const close = () => { t.classList.add('out'); setTimeout(() => t.remove(), 200); };
  t.onclick = close; host().appendChild(t); setTimeout(close, k === 'err' ? 7000 : 4500);
  while (host().children.length > 4) host().firstChild.remove();
}

const queue = []; let open = false;
function dialog(msg) {
  return new Promise((resolve) => { queue.push([String(msg), resolve]); if (!open) next(); });
}
function next() {
  const item = queue.shift(); if (!item) { open = false; return; }
  open = true; const [msg, resolve] = item, k = kindOf(msg);
  const wrap = Object.assign(document.createElement('div'), { className: 'dlg-wrap' });
  wrap.innerHTML = `<div class="dlg" role="alertdialog" aria-modal="true"><div class="dlg-head dlg-${k}"><i class="fa-solid ${ICON[k]}"></i></div>
    <div class="dlg-body">${esc(msg)}</div><button class="btn btn-blue dlg-ok">OK</button></div>`;
  const done = () => { document.removeEventListener('keydown', onKey, true); wrap.remove(); resolve(); next(); };
  const onKey = (e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(); } };
  wrap.querySelector('.dlg-ok').onclick = done; document.addEventListener('keydown', onKey, true);
  document.body.appendChild(wrap); wrap.querySelector('.dlg-ok').focus();
}

window.__nativeAlert = window.alert.bind(window);
window.alert = (msg) => { const m = String(msg ?? ''); (m.length > 130 || m.includes('\n')) ? dialog(m) : toast(m); };
window.alertAsync = dialog;                                 // untuk alur yang harus menunggu OK (mis. sebelum memuat ulang halaman)
window.toast = toast;
