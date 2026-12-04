// scoring.js — fungsi murni (tanpa Firebase/DOM) agar mudah diuji: node scoring.test.js
import { LETTERS } from './constants.js';

export const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
export const toArr = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[,;\s]+/).filter(Boolean)).map((x) => String(x).toUpperCase());
export function shuffle(a, rnd = Math.random) {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
// apakah jawaban terisi (string, array PGK, atau array pasangan JODOH)
export function isFilled(a) {
  if (Array.isArray(a)) return a.some((x) => x !== '' && x != null);
  return a != null && String(a).trim() !== '';
}

// skor satu butir (0..bobot). Uraian tidak dinilai otomatis (selalu 0 di sini).
export function scoreItem(q, ans) {
  const max = +q.score || 0;
  if (!isFilled(ans)) return 0;
  switch (q.type) {
    case 'PG': return String(ans).toUpperCase() === String(q.key).toUpperCase() ? max : 0;
    case 'BS': return norm(ans) === norm(q.key) ? max : 0;
    case 'PGK': {
      const keys = toArr(q.key), sel = toArr(ans), hit = sel.filter((k) => keys.includes(k)).length;
      return keys.length ? Math.max(0, (hit - (sel.length - hit)) / keys.length) * max : 0;
    }
    case 'ISIAN': return String(q.key).split('|').map(norm).includes(norm(ans)) ? max : 0;
    case 'JODOH': {
      const n = (q.pairs || []).length; if (!n) return 0;
      const right = (Array.isArray(ans) ? ans : []).filter((v, i) => String(v) === String(i)).length;
      return (right / n) * max;
    }
    default: return 0;
  }
}

export function computeResult(questions, answers = {}, manual = {}) {
  let auto = 0, man = 0, max = 0, pending = 0;
  questions.forEach((q, i) => {
    max += +q.score || 0;
    const m = manual[i];
    if (m != null) man += +m;
    else if (q.type === 'URAIAN') { if (isFilled(answers[i])) pending++; }
    else auto += scoreItem(q, answers[i]);
  });
  return { auto, man, max, pending, pct: max ? Math.round(((auto + man) / max) * 1000) / 10 : 0 };
}
export const resultFields = (r) => ({ scoreAuto: r.auto, scoreManualPts: r.man, maxScore: r.max, pct: r.pct, needsGrading: r.pending > 0 });
export const sessResult = (sched, s) => computeResult(sched.packageSnapshot?.questions || [], s.answers, s.scoreManual);

// urutan soal.
//  • Soal sebuah bacaan (passageId sama) selalu satu blok berurutan — juga tanpa pengacakan.
//  • Saat diacak, soal SEJENIS tetap bersama (PG dengan PG, uraian dengan uraian): urutan jenis mengikuti kemunculan pertama
//    di paket, lalu blok di dalam tiap jenis diacak. Blok bacaan dihitung menurut jenis soal pertamanya.
//    groupByType=false mengembalikan pengacakan campur seperti sebelumnya.
//  • Blok bertanda `fixed` tetap di posisinya; blok lain mengalir mengisi posisi sisanya.
export function buildOrder(qs, randomize, rnd = Math.random, groupByType = true) {
  const blocks = [], byPassage = new Map();
  qs.forEach((q, i) => {
    const p = q.passageId;
    if (p) { if (!byPassage.has(p)) { const b = []; byPassage.set(p, b); blocks.push(b); } byPassage.get(p).push(i); }
    else blocks.push([i]);
  });
  if (!randomize) return blocks.flat();
  const fixed = blocks.map((b) => b.some((i) => qs[i].fixed)), free = blocks.filter((_, k) => !fixed[k]);
  let sequence;
  if (groupByType) {
    const groups = new Map();                                         // jenis → blok bebas (Map menjaga urutan kemunculan pertama)
    free.forEach((b) => { const t = qs[b[0]].type; if (!groups.has(t)) groups.set(t, []); groups.get(t).push(b); });
    sequence = [...groups.values()].flatMap((g) => shuffle(g, rnd));
  } else sequence = shuffle(free, rnd);
  let f = 0;
  return blocks.flatMap((b, k) => (fixed[k] ? b : sequence[f++]));
}
// urutan opsi per soal: PG/PGK diacak bila diminta; JODOH (kolom kanan) selalu diacak
export function buildOptOrder(qs, randomizeOptions, rnd = Math.random) {
  const out = {};
  qs.forEach((q, i) => {
    if ((randomizeOptions && (q.type === 'PG' || q.type === 'PGK')) && q.options?.length) out[i] = shuffle(q.options.map((_, k) => k), rnd);
    if (q.type === 'JODOH' && q.pairs?.length) out[i] = shuffle(q.pairs.map((_, k) => k), rnd);
  });
  return out;
}
export const optionLetter = (k) => LETTERS[k];

// skala ulang bobot agar totalnya tepat `target` (default 100), perbandingan antar soal tetap.
// Memakai metode sisa terbesar pada ketelitian 0,01 sehingga jumlahnya selalu pas.
export function scaleWeights(scores, target = 100) {
  const w = scores.map((x) => Math.max(0, +x || 0)), total = w.reduce((a, b) => a + b, 0);
  if (!w.length || total <= 0) return scores.map(Number);
  const units = target * 100, raw = w.map((x) => (x / total) * units), base = raw.map(Math.floor);
  let left = units - base.reduce((a, b) => a + b, 0);
  raw.map((r, i) => [r - base[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { base[i]++; left--; } });
  base.forEach((b, i) => { if (b < 1 && w[i] > 0) { base[i] = 1; base[base.indexOf(Math.max(...base))]--; } });      // tidak boleh 0
  return base.map((b) => b / 100);
}

// batas minimal waktu pengerjaan sebelum murid boleh mengumpulkan (persen dari durasi terjadwal)
export const minSubmitMs = (durationMin, pct = 50) => Math.round((+durationMin || 0) * 60000 * Math.min(100, Math.max(0, +(pct ?? 50))) / 100);
export const submitLockLeft = (startedAt, now, durationMin, pct = 50) => Math.max(0, minSubmitMs(durationMin, pct) - (now - startedAt));
