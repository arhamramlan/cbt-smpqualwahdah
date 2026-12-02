// app-exam-firebase.js — pintu masuk modul ujian. Dimuat oleh index.html; memuat modul lain:
//   constants.js · scoring.js (murni, ada tesnya) · card-layout.js · util.js · teacher-state.js
//   teacher-questions.js (paket, bacaan, bank, impor) · teacher-exams.js (jadwal, monitoring, koreksi, laporan)
//   help.js (pesan bantuan ke admin) · shell.js (menu samping, panel kanan) · teacher-messages.js (pesan pribadi) · admin-results.js (hasil ujian untuk admin) · calendar.js (kalender untuk semua)
//   app-student-firebase.js (mesin ujian murid)
import { startTeacher } from './teacher-state.js';
import './teacher-questions.js';
import './teacher-exams.js';
import './teacher-messages.js';
import './admin-results.js';
import './calendar.js';
import './help.js';
import './shell.js';
import './app-student-firebase.js';

window.initTeacherFirebaseDashboard = (user) => startTeacher(user);
