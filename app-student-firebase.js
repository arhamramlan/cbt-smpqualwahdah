// app-student-firebase.js — mesin ujian murid: token, soal (termasuk bacaan & menjodohkan), timer, simpan otomatis, pelanggaran, pengumuman
import { db, collection, doc, getDoc, getDocs, setDoc, updateDoc, query, where } from './firebase-config.js';
import { LETTERS, EXAM_HINT, LIMITS, DEFAULT_MIN_SUBMIT_PCT } from './constants.js';
import { toArr, computeResult, resultFields, buildOrder, buildOptOrder, isFilled, minSubmitMs, submitLockLeft } from './scoring.js';
import { $, esc, clock, arCls, fmtStart } from './util.js';

const { listen, stopListen, log: logActivity, getSession } = window.CBT;
const coarse = matchMedia('(pointer:coarse)').matches;       // HP/tablet: blur & fullscreen tidak dihitung pelanggaran
let ex = null;                                                // { sched, ref, sess, qs, passages, cur, timer, saveT, lastViol, fsOk, lastAnnounce }

window.CBT.unreadMessages = () => msgs.filter((m) => !m.read).length;
window.CBT.examActive = () => !!ex && ex.sess.status !== 'Selesai';          // dipakai core: tidak boleh logout saat ujian berjalan
window.initStudentView = (u) => {
  const w = $('studentWelcome'); if (w) w.innerText = `${u.name} • Kelas ${u.class || '-'}`;
  const d = $('studentTodayLabel'); if (d) d.innerText = new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  startStudentList(u); startMsgListener(u);
};

// ------------------------------------------------------------------
// DAFTAR UJIAN HARI INI. Dibaca dari salinan ringan `examList` (tanpa soal/kunci), bukan dari dokumen jadwal.
// ------------------------------------------------------------------
const stu = { u: null, byClass: [], byUid: [], sessions: {}, timer: null, tok: {} };
function startStudentList(u) {
  stu.u = u; const mapDocs = (s) => s.docs.map((d) => ({ id: d.id, ...d.data() }));
  if (u.class) listen('stuExamClass', query(collection(db, 'examList'), where('classes', 'array-contains', u.class)), (s) => { stu.byClass = mapDocs(s); drawExamList(); });
  listen('stuExamUid', query(collection(db, 'examList'), where('targetUids', 'array-contains', u.uid)), (s) => { stu.byUid = mapDocs(s); drawExamList(); });
  listen('stuSessions', query(collection(db, 'sessions'), where('uid', '==', u.uid)), (s) => { stu.sessions = Object.fromEntries(s.docs.map((d) => [d.data().schedId, d.data()])); drawExamList(); });
  clearInterval(stu.timer); stu.timer = setInterval(drawExamList, 30000);              // segarkan status (mulai/terlambat) tiap 30 detik
}
// ---- pesan pribadi dari guru/pengawas: tampil sebagai banner saat ujian, atau kotak pesan di dashboard ----
let msgs = [];
function startMsgListener(u) {
  listen('stuMsgs', query(collection(db, 'messages'), where('toUid', '==', u.uid)), (snap) => {
    msgs = snap.docs.map((d) => ({ id: d.id, ref: d.ref, ...d.data() })).sort((a, b) => b.ts - a.ts); showMessages(); window.CBTCal && document.dispatchEvent(new Event('cbt-msgs'));
  });
}
const markRead = (m) => { if (m.read) return; m.read = true; updateDoc(m.ref, { read: true }).catch(() => {}); };
function showMessages() {
  const unread = msgs.filter((m) => !m.read);
  if (ex) {                                                         // sedang ujian: banner (tetap tampil sampai ditutup)
    if (!unread.length) return;
    $('examAnnounceText').innerText = unread.map((m) => `✉ ${m.fromName}: ${m.text}`).join('  •  ');
    $('examAnnounce').classList.remove('hidden'); navigator.vibrate?.(200); unread.forEach(markRead); return;
  }
  const box = $('studentMessages'); if (!box) return;
  box.classList.toggle('hidden', !unread.length);
  box.innerHTML = unread.map((m) => `<div class="flex items-start gap-2 bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs">
    <i class="fa-solid fa-envelope text-amber-600 mt-0.5"></i><div class="flex-1"><b>${esc(m.fromName)}</b> <span class="text-slate-400">• ${new Date(m.ts).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span><p class="whitespace-pre-wrap">${esc(m.text)}</p></div>
    <button onclick="readMessage('${m.id}')" class="btn btn-sm btn-gray">Tutup</button></div>`).join('');
}
window.readMessage = (id) => { const m = msgs.find((x) => x.id === id); if (m) { markRead(m); showMessages(); } };
function stopStudentList() { ['stuExamClass', 'stuExamUid', 'stuSessions'].forEach(stopListen); clearInterval(stu.timer); }

function examState(s, sess) {
  const now = Date.now(), u = stu.u;
  if (sess?.status === 'Selesai') return { key: 'done', label: '✔ Selesai', cls: 'bg-emerald-100 text-emerald-800' };
  if (sess?.status === 'Terkunci') return { key: 'locked', label: '🔒 Terkunci — hubungi pengawas', cls: 'bg-rose-100 text-rose-800' };
  if (sess?.status === 'Mengerjakan') return { key: 'resume', label: 'Sedang dikerjakan', cls: 'bg-blue-100 text-blue-800' };
  if (s.startAt && now < s.startAt) return { key: 'wait', label: `Mulai ${new Date(s.startAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`, cls: 'bg-slate-100 text-slate-700' };
  if (s.startAt && s.lateTolerance > 0 && now > s.startAt + s.lateTolerance * 60000 && !(s.allowLate || []).includes(u.uid)) return { key: 'late', label: 'Terlambat — minta izin pengawas', cls: 'bg-amber-100 text-amber-800' };
  return { key: 'ready', label: 'Siap dikerjakan', cls: 'bg-emerald-100 text-emerald-800' };
}
function drawExamList() {
  const box = $('studentExamList'); if (!box || ex || !stu.u || $('viewStudent').classList.contains('hidden')) return;
  const now = Date.now(), today = new Date().toDateString(), all = new Map();
  [...stu.byClass, ...stu.byUid].forEach((s) => all.set(s.id, s));
  const list = [...all.values()].filter((s) => {
    if (s.active === false || (s.targetUids && !s.targetUids.includes(stu.u.uid))) return false;      // remedial/susulan hanya untuk murid yang dipilih
    const sess = stu.sessions[s.id], st = s.startAt || 0, end = st + ((s.duration || 0) + (s.lateTolerance || 0)) * 60000;
    return sess?.status === 'Mengerjakan' || !st || new Date(st).toDateString() === today || (now >= st && now <= end);
  }).sort((a, b) => (a.startAt || 0) - (b.startAt || 0));
  const focusId = document.activeElement?.id;
  box.innerHTML = list.length ? list.map((s) => {
    const sess = stu.sessions[s.id], stt = examState(s, sess), needTok = s.requireToken !== false;
    const minMin = Math.round(minSubmitMs(s.duration, s.minSubmitPct ?? DEFAULT_MIN_SUBMIT_PCT) / 60000);
    const action = stt.key === 'ready' ? `<div class="flex gap-2 items-center">${needTok ? `<input id="tok_${s.id}" data-tok="${s.id}" value="${esc(stu.tok[s.id] || '')}" maxlength="8" placeholder="Token" autocomplete="off" class="inp w-28 text-center font-mono font-bold uppercase tracking-widest" onkeydown="if(event.key==='Enter')startFromList('${s.id}')">` : ''}
        <button onclick="startFromList('${s.id}')" class="btn btn-green py-2 px-4">Mulai</button></div>`
      : stt.key === 'resume' ? `<button onclick="startFromList('${s.id}')" class="btn btn-blue py-2 px-4">Lanjutkan</button>` : '';
    return `<div class="border rounded-xl p-3 space-y-2 ${stt.key === 'ready' || stt.key === 'resume' ? 'border-emerald-300 bg-emerald-50/40' : ''}">
      <div class="flex flex-wrap justify-between items-start gap-2"><div class="min-w-0"><h4 class="font-bold text-sm text-slate-800">${esc(s.title)}</h4>
        <p class="text-[11px] text-slate-500">${esc(s.subject || '')} • ${esc(fmtStart(s))} • ${s.duration} menit${minMin ? ` • boleh kumpul setelah ${minMin} menit` : ''}${s.kind ? ` • ${s.kind === 'remedial' ? 'Remedial' : 'Susulan'}` : ''}</p></div>
        <span class="px-2 py-0.5 rounded text-[10px] font-bold ${stt.cls}">${stt.label}</span></div>${action}</div>`;
  }).join('') : '<p class="text-xs text-slate-500 bg-slate-50 rounded-xl p-4 text-center">Belum ada ujian yang terjadwal hari ini untuk Anda.<br><span class="text-slate-400">Daftar ini diperbarui otomatis. Jika pengawas memberi token khusus, gunakan kolom token manual di bawah.</span></div>';
  box.querySelectorAll('[data-tok]').forEach((i) => (i.oninput = () => (stu.tok[i.dataset.tok] = i.value.toUpperCase())));
  if (focusId?.startsWith('tok_')) { const el = $(focusId); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
}

// mulai dari daftar: token (bila diwajibkan) dicek terhadap jadwal; melanjutkan sesi yang berjalan tidak perlu token lagi
window.startFromList = async function (id) {
  if (!$('studentAgree').checked) return alert('Centang kotak "Saya sudah membaca tata tertib ujian" terlebih dahulu.');
  const resume = stu.sessions[id]?.status === 'Mengerjakan', tok = (stu.tok[id] || '').trim().toUpperCase();
  try {
    const snap = await getDoc(doc(db, 'schedules', id)); if (!snap.exists()) return alert('Jadwal ujian tidak ditemukan.');
    const s = { id, ...snap.data() };
    if (!resume && s.requireToken !== false && tok !== String(s.token || '').toUpperCase()) return alert(tok ? 'Token salah. Tanyakan token kepada pengawas.' : 'Masukkan token ujian dari pengawas.');
    await beginExam(s);
  } catch (err) { alert('Gagal memulai ujian: ' + err.message); }
};

// token manual (cadangan): cari jadwal lewat token
window.validateStudentToken = async function () {
  const u = getSession(), token = $('studentTokenInput').value.trim().toUpperCase();
  if (!token) return alert('Masukkan token ujian!');
  if (!$('studentAgree').checked) return alert('Centang kotak "Saya sudah membaca tata tertib ujian" terlebih dahulu.');
  const btn = $('btnStartExam'); btn.disabled = true;
  try {
    const snap = await getDocs(query(collection(db, 'schedules'), where('token', '==', token)));
    const s = snap.docs.map((d) => ({ id: d.id, ...d.data() })).find((x) => x.active !== false && (x.targetUids ? x.targetUids.includes(u.uid) : (x.classes || []).includes(u.class)));
    if (!s) return alert('Token tidak valid, ujian tidak aktif, atau bukan untuk Anda.');
    await beginExam(s);
  } catch (err) { alert('Gagal memulai ujian: ' + err.message); }
  finally { btn.disabled = false; }
};

// pemeriksaan waktu, pembuatan/penerusan sesi, lalu masuk ruang ujian (dipakai kedua jalur di atas)
async function beginExam(s) {
  const u = getSession();
  if (s.active === false || !(s.targetUids ? s.targetUids.includes(u.uid) : (s.classes || []).includes(u.class))) return alert('Ujian ini tidak tersedia untuk Anda.');
  const now = Date.now(), ref = doc(db, 'sessions', `${s.id}_${u.uid}`), got = await getDoc(ref);
  if (got.exists() && got.data().status === 'Selesai') return alert('Anda sudah menyelesaikan ujian ini. Hubungi guru/pengawas bila perlu mengulang.');
  if (!got.exists()) {
    if (s.startAt && now < s.startAt) return alert(`Ujian belum dimulai. Mulai: ${fmtStart(s)}`);
    if (s.startAt && s.lateTolerance > 0 && now > s.startAt + s.lateTolerance * 60000 && !(s.allowLate || []).includes(u.uid)) return alert('Waktu masuk ujian telah lewat (melebihi toleransi keterlambatan). Mintalah pengawas/guru untuk mengizinkan Anda masuk, lalu coba lagi.');
  }
  const qs = s.packageSnapshot?.questions || [];
  if (!qs.length) return alert('Soal ujian ini belum tersedia. Hubungi guru.');
  let sess = got.data();
  if (!sess) {
    sess = { schedId: s.id, uid: u.uid, username: u.username, name: u.name, class: u.class || '', nisn: u.nisn || '', status: 'Mengerjakan', answers: {}, doubt: {}, answeredCount: 0,
      violations: 0, startedAt: now, extraMs: 0, order: buildOrder(qs, s.randomizeQuestions, Math.random, s.groupByType !== false), optOrder: buildOptOrder(qs, s.randomizeOptions), needsGrading: false };
    await setDoc(ref, sess);
    logActivity(`Memulai ujian: ${s.title}`);
  }
  startExam(s, ref, sess);
}

function startExam(sched, ref, sess) {
  stopStudentList();
  setTimeout(showMessages, 300);                                    // pesan yang belum dibaca ikut tampil di ruang ujian
  ex = { sched, ref, sess: { answers: {}, doubt: {}, optOrder: {}, ...sess }, cur: 0, lastViol: 0, fsOk: false, lastAnnounce: 0, qs: sched.packageSnapshot?.questions || [],
    passages: Object.fromEntries((sched.packageSnapshot?.passages || []).map((p) => [p.id, p])) };
  $('viewStudent').classList.add('hidden'); $('viewExam').classList.remove('hidden'); $('examOverlay').classList.add('hidden'); $('examAnnounce').classList.add('hidden');
  $('examTitle').innerText = sched.title; $('examStudentInfo').innerText = `${sess.name} • Kelas ${sess.class}`;
  $('btnPrevQ').onclick = () => goTo(ex.cur - 1); $('btnNextQ').onclick = () => goTo(ex.cur + 1);
  $('btnDoubt').onclick = () => { const q = ex.sess.order[ex.cur]; ex.sess.doubt[q] = !ex.sess.doubt[q]; markDirty(); drawNav(); drawQuestion(); };
  $('btnFinishExam').onclick = () => finishExam(false);
  ex.minPct = sched.minSubmitPct ?? DEFAULT_MIN_SUBMIT_PCT;
  $('btnToggleNav').onclick = () => $('examNavBox').classList.toggle('hidden');
  $('btnCloseAnnounce').onclick = () => $('examAnnounce').classList.add('hidden');
  if (!coarse) document.documentElement.requestFullscreen?.().then(() => (ex.fsOk = true)).catch(() => {});
  window.addEventListener('beforeunload', warnLeave);
  document.addEventListener('visibilitychange', onVisibility); window.addEventListener('blur', onBlur); document.addEventListener('fullscreenchange', onFs);
  ['copy', 'cut', 'paste', 'contextmenu'].forEach((t) => document.addEventListener(t, blockEvt));

  listen('mySession', ref, (snap) => {
    if (!ex) return;
    if (!snap.exists()) { ex.finishing = true; alert('Sesi ujian Anda direset oleh guru.'); return leaveExam(); }
    if (snap.metadata.hasPendingWrites) return;
    const d = snap.data(); ex.sess.extraMs = d.extraMs || 0; ex.sess.violations = d.violations || 0;
    if (d.status === 'Selesai' && ex.sess.status !== 'Selesai') { ex.sess.status = 'Selesai'; clearInterval(ex.timer); return showResult(d); }
    if (d.status !== ex.sess.status) { ex.sess.status = d.status; d.status === 'Terkunci' ? showLocked() : $('examOverlay').classList.add('hidden'); }
    drawViolations();
  });
  listen('mySched', doc(db, 'schedules', sched.id), (snap) => {                    // pengumuman pengawas real-time
    const a = snap.data()?.announcement;
    if (!ex || !a || a.ts <= ex.lastAnnounce) return;
    ex.lastAnnounce = a.ts; $('examAnnounceText').innerText = `${a.by || 'Pengawas'}: ${a.text}`; $('examAnnounce').classList.remove('hidden'); navigator.vibrate?.(200);
  });
  ex.timer = setInterval(tick, 1000); tick(); updateFinishLock();
  if (sess.status === 'Terkunci') showLocked();
  drawNav(); drawQuestion(); drawViolations();
}
const warnLeave = (e) => { if (ex && ex.sess.status !== 'Selesai') { e.preventDefault(); e.returnValue = ''; } };
const blockEvt = (e) => { if (ex) e.preventDefault(); };
const deadline = () => ex.sess.startedAt + ex.sched.duration * 60000 + (ex.sess.extraMs || 0);
function tick() {
  if (!ex || ex.sess.status === 'Selesai') return;
  const left = deadline() - Date.now();
  $('examTimer').innerText = clock(left); $('examTimer').classList.toggle('bg-rose-600', left < 300000);
  updateFinishLock();
  if (left <= 0) finishExam(true);
}
// tombol Selesai terkunci sampai batas minimal waktu pengerjaan (default setengah durasi) tercapai
const lockLeft = () => submitLockLeft(ex.sess.startedAt, Date.now(), ex.sched.duration, ex.minPct);
function updateFinishLock() {
  if (!ex) return;
  const left = lockLeft(), btn = $('btnFinishExam'), locked = left > 0, mins = Math.round(minSubmitMs(ex.sched.duration, ex.minPct) / 60000);
  btn.disabled = locked;
  btn.innerHTML = locked ? `<i class="fa-solid fa-lock mr-1"></i><span class="text-[11px] sm:text-xs">${clock(left)}</span>` : '<i class="fa-solid fa-check-double mr-1"></i><span class="hidden sm:inline">Selesai</span>';
  $('examMinInfo').innerText = locked ? `🔒 Tombol Selesai aktif dalam ${clock(left)} (minimal ${mins} menit pengerjaan).` : '';
}
const isAnswered = (qi) => isFilled(ex.sess.answers[qi]);
function goTo(i) { if (i < 0 || i >= ex.qs.length) return; flushSave(); ex.cur = i; drawQuestion(); drawNav(); $('examScroll').scrollTo(0, 0); $('examNavBox').classList.add('hidden'); }
window.examGo = (p) => goTo(p);
function drawNav() {
  $('examNav').innerHTML = ex.sess.order.map((qi, pos) => `<button class="nav-q ${isAnswered(qi) ? 'answered' : ''} ${ex.sess.doubt[qi] ? 'doubt' : ''} ${pos === ex.cur ? 'current' : ''}" onclick="examGo(${pos})">${pos + 1}</button>`).join('');
  $('examProgress').innerText = `${ex.sess.order.filter(isAnswered).length}/${ex.qs.length} terjawab`;
}

function drawQuestion() {
  const qi = ex.sess.order[ex.cur], q = ex.qs[qi], a = ex.sess.answers[qi], total = ex.qs.length, p = q.passageId ? ex.passages[q.passageId] : null;
  $('examQNo').innerText = `Soal ${ex.cur + 1} dari ${total}`;
  $('examQMeta').innerText = `${EXAM_HINT[q.type]} • Bobot ${q.score}`;
  $('btnDoubt').classList.toggle('btn-gray', !ex.sess.doubt[qi]); $('btnDoubt').classList.toggle('btn-amber', !!ex.sess.doubt[qi]);
  $('btnPrevQ').disabled = ex.cur === 0; $('btnNextQ').disabled = ex.cur === total - 1;
  $('examPassage').classList.toggle('hidden', !p);
  $('examPassage').innerHTML = p ? `<div class="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-2 max-h-72 overflow-y-auto"><div class="text-[11px] font-bold text-amber-800">📖 ${esc(p.title)}</div>
    <p dir="auto" class="exam-text whitespace-pre-wrap leading-relaxed ${arCls(p.text)}">${esc(p.text)}</p>${p.image ? `<img src="${p.image}" class="max-h-56 rounded border" alt="">` : ''}</div>` : '';
  let body = `<p dir="auto" class="exam-text font-medium whitespace-pre-wrap leading-relaxed ${arCls(q.text)}">${esc(q.text)}</p>${q.image ? `<img src="${q.image}" class="max-h-64 max-w-full rounded border" alt="">` : ''}`;
  if (q.type === 'PG' || q.type === 'PGK') {
    const ord = ex.sess.optOrder?.[qi] || q.options.map((_, k) => k), sel = toArr(a ?? []);
    body += ord.map((orig, pos) => `<div class="opt-row ${sel.includes(LETTERS[orig]) ? 'picked' : ''}" onclick="examPick('${LETTERS[orig]}')"><span class="font-bold w-6 shrink-0">${LETTERS[pos]}.</span><span dir="auto" class="exam-text flex-1 ${arCls(q.options[orig])}">${esc(q.options[orig])}</span></div>`).join('');
  } else if (q.type === 'BS') {
    body += ['BENAR', 'SALAH'].map((v) => `<div class="opt-row ${a === v ? 'picked' : ''}" onclick="examPick('${v}')"><span class="exam-text flex-1 font-bold">${v === 'BENAR' ? 'Benar' : 'Salah'}</span></div>`).join('');
  } else if (q.type === 'JODOH') {
    const ord = ex.sess.optOrder?.[qi] || q.pairs.map((_, k) => k), cur = Array.isArray(a) ? a : [];
    body += q.pairs.map((pr, i) => `<div class="border rounded-xl p-2.5 flex flex-col sm:flex-row gap-2 sm:items-center bg-white"><span dir="auto" class="exam-text flex-1 ${arCls(pr.left)}"><b>${i + 1}.</b> ${esc(pr.left)}</span>
      <select class="inp sm:w-1/2 exam-text py-2" onchange="examMatch(${i},this.value)"><option value="">— pilih pasangan —</option>${ord.map((k) => `<option value="${k}" ${String(cur[i]) === String(k) ? 'selected' : ''}>${esc(q.pairs[k].right)}</option>`).join('')}</select></div>`).join('');
  } else if (q.type === 'ISIAN') body += `<input id="examText" dir="auto" class="inp exam-text py-2" placeholder="Ketik jawaban…" value="${esc(a || '')}" autocomplete="off">`;
  else body += `<textarea id="examText" dir="auto" rows="8" class="inp exam-text" placeholder="Tulis jawaban Anda…">${esc(a || '')}</textarea>`;
  $('examQBody').innerHTML = body;
  const t = $('examText'); if (t) t.oninput = () => setAnswer(qi, t.value);
}
window.examPick = function (val) {
  const qi = ex.sess.order[ex.cur], q = ex.qs[qi];
  if (q.type === 'PGK') { const s = new Set(toArr(ex.sess.answers[qi] ?? [])); s.has(val) ? s.delete(val) : s.add(val); setAnswer(qi, [...s].sort()); }
  else setAnswer(qi, val);
  drawQuestion();
};
window.examMatch = function (i, v) {
  const qi = ex.sess.order[ex.cur], n = ex.qs[qi].pairs.length, cur = Array.isArray(ex.sess.answers[qi]) ? ex.sess.answers[qi] : [];
  setAnswer(qi, Array.from({ length: n }, (_, k) => (k === i ? v : cur[k] ?? '')));      // tanpa redraw agar pilihan tidak tertutup
};
function setAnswer(qi, v) {
  if (!isFilled(v)) delete ex.sess.answers[qi]; else ex.sess.answers[qi] = v;
  markDirty(); drawNav();
}
function markDirty() { $('examSaveState').innerText = 'Menyimpan…'; clearTimeout(ex.saveT); ex.saveT = setTimeout(flushSave, LIMITS.saveDebounceMs); }
async function flushSave() {
  if (!ex || ex.sess.status === 'Selesai') return;
  clearTimeout(ex.saveT);
  try { await updateDoc(ex.ref, { answers: ex.sess.answers, doubt: ex.sess.doubt, answeredCount: ex.sess.order.filter(isAnswered).length, lastSeen: Date.now() }); $('examSaveState').innerText = `Tersimpan ${new Date().toLocaleTimeString('id-ID')}`; }
  catch (err) { $('examSaveState').innerText = '⚠ Gagal menyimpan — periksa koneksi internet'; }
}

// ---- Pelanggaran ----
const onVisibility = () => { if (document.hidden) violation('Berpindah tab/aplikasi'); };
const onBlur = () => { if (!coarse) violation('Jendela ujian kehilangan fokus'); };
const onFs = () => { if (!coarse && ex?.fsOk && !document.fullscreenElement) violation('Keluar dari layar penuh'); };
async function violation(reason) {
  if (!ex || ex.finishing || ex.sess.status !== 'Mengerjakan' || Date.now() - ex.lastViol < LIMITS.violationThrottleMs) return;
  ex.lastViol = Date.now(); ex.sess.violations = (ex.sess.violations || 0) + 1;
  const max = ex.sched.maxViolations || 3, lock = ex.sess.violations >= max;
  if (lock) ex.sess.status = 'Terkunci';
  if (ex.finishing) return;                                       // murid baru menekan "Kumpulkan": jangan tulis status Terkunci
  try { await updateDoc(ex.ref, { violations: ex.sess.violations, lastViolation: reason, ...(lock ? { status: 'Terkunci' } : {}) }); } catch (e) { /* abaikan */ }
  drawViolations();
  if (lock) { showLocked(); logActivity(`Ujian ${ex.sched.title} terkunci (${reason})`); }
  else notice(`⚠ PELANGGARAN ${ex.sess.violations}/${max}: ${reason}. Ujian akan terkunci bila melewati batas.`);
}
function drawViolations() {
  if (!ex) return; const el = $('examViolations');
  el.classList.toggle('hidden', !ex.sess.violations); el.innerText = `Pelanggaran ${ex.sess.violations}/${ex.sched.maxViolations || 3}`;
}
function notice(msg) {
  $('examAnnounceText').innerText = msg; $('examAnnounce').classList.remove('hidden'); navigator.vibrate?.(200);
  clearTimeout(ex.noticeT); ex.noticeT = setTimeout(() => $('examAnnounce').classList.add('hidden'), 8000);
}
function askConfirm(title, html, yes) {                           // pengganti confirm() — tetap di dalam halaman
  return new Promise((resolve) => {
    overlay(`<h3 class="font-bold text-base text-slate-800">${title}</h3><div class="text-xs text-left text-slate-600 space-y-1">${html}</div>
      <div class="flex gap-2 pt-1"><button id="cfNo" class="btn btn-gray flex-1 py-2.5">Batal</button><button id="cfYes" class="btn btn-green flex-1 py-2.5">${yes}</button></div>`);
    const done = (v) => { $('examOverlay').classList.add('hidden'); resolve(v); };
    $('cfYes').onclick = () => done(true); $('cfNo').onclick = () => done(false);
  });
}
function overlay(html) { $('examOverlayBox').innerHTML = html; $('examOverlay').classList.remove('hidden'); }
function showLocked() { overlay('<i class="fa-solid fa-lock text-4xl text-rose-600"></i><h3 class="font-bold text-lg">Ujian Terkunci</h3><p class="text-xs text-slate-600">Terlalu banyak pelanggaran. Jawaban Anda aman. Panggil pengawas/guru untuk membuka kunci.</p>'); }

// ---- Selesai ----
async function finishExam(auto) {
  if (!ex || ex.finishing || ex.sess.status === 'Selesai') return;
  if (!auto && lockLeft() > 0) { notice(`Belum bisa mengumpulkan: tunggu ${clock(lockLeft())} lagi (minimal ${Math.round(minSubmitMs(ex.sched.duration, ex.minPct) / 60000)} menit pengerjaan).`); return; }
  ex.finishing = true;                                            // selama proses kumpul, fokus/layar tidak dihitung pelanggaran
  if (!auto) {
    const blank = ex.qs.length - ex.sess.order.filter(isAnswered).length, dbt = Object.values(ex.sess.doubt).filter(Boolean).length;
    const ok = await askConfirm('Kumpulkan jawaban sekarang?', `<p>Setelah dikumpulkan, jawaban tidak bisa diubah.</p>${blank ? `<p class="text-rose-600 font-semibold">• ${blank} soal belum dijawab.</p>` : ''}${dbt ? `<p class="text-amber-600 font-semibold">• ${dbt} soal masih ditandai ragu-ragu.</p>` : ''}`, 'Ya, Kumpulkan');
    if (!ok) { ex.finishing = false; return; }
  }
  clearInterval(ex.timer); clearTimeout(ex.saveT);
  const fields = { answers: ex.sess.answers, doubt: ex.sess.doubt, answeredCount: ex.sess.order.filter(isAnswered).length, status: 'Selesai', finishedAt: Date.now(), ...resultFields(computeResult(ex.qs, ex.sess.answers, {})) };
  try { await updateDoc(ex.ref, fields); ex.sess.status = 'Selesai'; logActivity(`Menyelesaikan ujian: ${ex.sched.title}`); showResult(fields); }
  catch (err) {
    overlay(`<i class="fa-solid fa-wifi text-3xl text-rose-600"></i><h3 class="font-bold">Gagal mengirim jawaban</h3><p class="text-xs text-slate-600">${esc(err.message)}<br>Periksa koneksi internet lalu coba lagi. Jawaban Anda tidak hilang.</p>
      <button id="cfRetry" class="btn btn-blue w-full py-2">Coba Lagi</button>`);
    $('cfRetry').onclick = () => { $('examOverlay').classList.add('hidden'); ex.finishing = false; ex.timer = setInterval(tick, 1000); finishExam(true); };
  }
}
function showResult(d) {
  overlay(`<i class="fa-solid fa-circle-check text-4xl text-emerald-600"></i><h3 class="font-bold text-lg">Ujian Selesai</h3>
    ${ex.sched.showResult ? `<p class="text-3xl font-extrabold text-blue-900">${Number(d.pct || 0).toFixed(1)}<span class="text-sm font-bold text-slate-400"> / 100</span></p><p class="text-[11px] text-slate-500">Skor ${+((d.scoreAuto || 0) + (d.scoreManualPts || 0)).toFixed(1)} dari ${+(d.maxScore || 0).toFixed(1)}</p><p class="text-xs text-slate-500">${d.needsGrading ? 'Nilai sementara — soal uraian menunggu koreksi guru.' : (d.pct >= ex.sched.kkm ? 'Tuntas' : 'Belum tuntas')}</p>` : '<p class="text-xs text-slate-600">Jawaban Anda telah tersimpan. Nilai akan diumumkan oleh guru.</p>'}
    <button onclick="leaveExam()" class="btn btn-blue w-full py-2">Keluar</button>`);
}
function leaveExam() {
  if (ex) clearInterval(ex.timer);
  stopListen('mySession'); stopListen('mySched');
  window.removeEventListener('beforeunload', warnLeave); document.removeEventListener('visibilitychange', onVisibility);
  window.removeEventListener('blur', onBlur); document.removeEventListener('fullscreenchange', onFs);
  ['copy', 'cut', 'paste', 'contextmenu'].forEach((t) => document.removeEventListener(t, blockEvt));
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  ex = null; $('studentTokenInput').value = ''; $('studentAgree').checked = false; stu.tok = {};
  $('viewExam').classList.add('hidden'); $('examOverlay').classList.add('hidden'); $('viewStudent').classList.remove('hidden');
  window.initStudentView(getSession());
}
window.leaveExam = leaveExam;
