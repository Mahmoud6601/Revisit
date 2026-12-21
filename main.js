// Revisit — main process.
// Responsibilities: window, data store (JSON + .bak before every write),
// course scanning + chokidar watching, file dialogs, AI provider calls
// (keys come only from the user's own Settings — never hardcoded),
// external links, backup export/import (metadata only, never videos).
const { app, BrowserWindow, screen, ipcMain, dialog, shell, safeStorage, Tray, Menu, nativeImage, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFile } = require('child_process');
const chokidar = require('chokidar');
const { scanCourseFolder, scanCourseFolderAsync, idFor } = require('./lib/scan');
const { offlineSummary } = require('./lib/summarize');
const { renameCourseInData, removeCourseFromData, applyScannedName } = require('./lib/course-ops');
const { buildAskMusePrompt, contextLabel } = require('./lib/ask-muse');
const { parseTranscriptText, parseWhisperVerboseJson } = require('./lib/transcript');
const { parseInboxLines } = require('./lib/inbox');
const { generateOfflineQuiz } = require('./lib/quiz');
const { extractCommandsFromText } = require('./lib/commands');
const { INTERVIEW_BANK, BANK_TOPICS } = require('./lib/interview');
const { gradeCard, migrateCard, localDateKey } = require('./lib/sm2');
const { DEFAULT_STAGES, ROADMAP_PRESETS, getPresetStages, parsePresetJson, mapCoursesToStages, nextStep } = require('./lib/roadmap');
const { isBackupDue, pruneOldBackups, mergeBackupData } = require('./lib/backup-sync');
const { RevisitStore } = require('./lib/store');
const { extractPdfText } = require('./lib/pdf-extract');
const { exportCourseToObsidianVault, buildAnkiCsv, buildAnkiApkgBuffer, sanitizeFileName } = require('./lib/export');
const {
  isAiConfigured,
  resolveOpenAIEndpoint,
  extractProviderError,
  splitTextForMapReduce,
  parseSseBuffer,
  retrieveCourseContext,
  buildRagMessages,
  formatOfflineRagReply,
  parseAiFlashcardsJson,
} = require('./lib/ai-rag');
const {
  AI_SECRET_KEYS,
  isSafeExternalUrl,
  isSafeAiEndpoint,
  isAllowedLocalPath,
  validatePngDataUrl,
  decryptAiKeysInPlace,
  stripSecretsForBackup,
  maskSecretsForRenderer,
  restoreMaskedSecrets,
} = require('./lib/security');

// v1.0.2 — video quality: the player plays the ORIGINAL file directly
// (no transcoding anywhere in the app). Chromium can still downscale a
// large video to the panel width, so ask for the GPU blocklist to be
// ignored and rasterization on, and show the real resolution in the UI.
try {
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
  app.commandLine.appendSwitch('enable-gpu-rasterization');
  app.commandLine.appendSwitch('enable-zero-copy');
} catch (_) { /* best-effort: software rendering still works */ }

const ALLOW_SMOKE = process.argv.includes('--smoke-test') && process.env.REVISIT_ALLOW_SMOKE_TEST === '1';
if (ALLOW_SMOKE) {
  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-smoke-ud-')));
}
const LEGACY_JSON_FILE = path.join(app.getPath('userData'), 'revisit-data.json');
const DB_FILE = path.join(app.getPath('userData'), 'revisit.db');
const ATTACHMENTS_DIR = path.join(app.getPath('userData'), 'attachments');

const safeCrypto = {
  isAvailable: () => {
    try { return safeStorage.isEncryptionAvailable(); } catch (_) { return false; }
  },
  encrypt: (s) => safeStorage.encryptString(String(s)).toString('base64'),
  decrypt: (b) => safeStorage.decryptString(Buffer.from(String(b), 'base64')),
};

function localTodayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function defaultData() {
  return {
    version: 1,
    courses: [],       // {id,name,rootPath,onlineLinks[],items:[{id,day,title,kind,path|url,duration,positionSec,completed,lastOpenedAt}],missing}
    notes: [],         // {id,courseId,itemId,timestampSec,text,tags[],links[],images[],createdAt}
    terms: [],         // {id,name,brief:{definition,usedFor,example,whenToLearn,whereToLearn},status,createdAt,lastReviewedAt}
    watchLater: [],    // {id,title,url,path,kind,category,addedAt}
    flashcards: [],    // {id,front,back,source,courseId,known,createdAt, ease,interval,repetitions,due,lastReviewed} — SM-2 (v1.0.2)
    askMuse: [],       // {id,question,contextLabel,prompt,answer,status:'waiting'|'saved',courseId,itemId,termId,createdAt,savedNoteId}
    // v1.0.2
    quizzes: [],       // {id,courseId,title,createdAt,source:'ai'|'offline',questions:[{id,type,topic,question,choices,answer,explanation}]}
    quizAttempts: [],  // {id,quizId,courseId,score,total,weakTopics[],date,answers:[{q,chosen,correct}]}
    commands: [],      // {id,command,description,tags[],sourceCourseId,sourceItemId,createdAt} — copy only, never run
    interview: [],     // {id,question,answer,topic,source:'bank'|'ai'|'pdf',confidence:'know'|'unsure'|'dont'|null,courseId,createdAt}
    captureInbox: [],  // {id,text,kind:'term'|'link'|'note',title,status:'pending'|'done',source,createdAt}
    settings: {
      theme: 'light', goalMinutesPerDay: 30,
      ai: { provider: 'openai-compatible', openaiBaseUrl: '', openaiKey: '', geminiKey: '', anthropicKey: '', model: '' },
      backupFolder: '',
      captureInboxFile: '', // plain text file in the backup/Drive folder; phone adds one line per item
      roadmapGoal: 'senior', // 'senior' | 'freelance'
      roadmapPreset: 'devops',
      roadmapStages: null, // null = built-in preset stages; array = custom stages
      playbackRate: 1,
      autoNext: true,
      dailyReviewLimit: 30,
      globalShortcut: 'CommandOrControl+Shift+Space',
      minimizeToTray: false,
      autoBackupFrequency: 'off', // 'off' | 'daily' | 'weekly'
      backupRetention: 7,
      lastAutoBackupAt: '',
      whisper: { mode: 'cloud', localBin: '', localModel: '', language: '' },
    },
    stats: { minutesPerDay: {}, reviewsPerDay: {}, streak: 0, lastActiveDate: '' }
  };
}

let data = defaultData();
let store = null;
let watchers = new Map(); // courseId -> { watcher, timer }
let tray = null;
let isQuitting = false;
let autoBackupTimer = null;
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) app.quit();
else app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

function computeRoadmap() {
  const presetId = (data.settings && data.settings.roadmapPreset) || 'devops';
  const stages = (data.settings && Array.isArray(data.settings.roadmapStages) && data.settings.roadmapStages.length)
    ? data.settings.roadmapStages
    : getPresetStages(presetId);
  const mapped = mapCoursesToStages(data.courses || [], stages);
  const next = nextStep(mapped);
  const presets = Object.values(ROADMAP_PRESETS).map((p) => ({ id: p.id, name: p.name }));
  return { stages: mapped, next, preset: presetId, presets };
}

function getRendererState() {
  return { ...maskSecretsForRenderer(data), _roadmap: computeRoadmap(), _interviewTopics: BANK_TOPICS };
}

function validateRendererSnapshot(next) {
  if (!next || typeof next !== 'object' || Array.isArray(next)) return 'Invalid save payload.';
  const arrayFields = ['courses', 'notes', 'terms', 'watchLater', 'flashcards', 'askMuse', 'quizzes', 'quizAttempts', 'commands', 'interview', 'captureInbox'];
  for (const key of arrayFields) {
    if (next[key] !== undefined && !Array.isArray(next[key])) return 'Invalid save payload. ' + key + ' must be a list.';
    if ((next[key] || []).length > 100000) return 'Save payload exceeds the supported limit.';
  }
  for (const course of next.courses || []) {
    if (!course || typeof course.id !== 'string' || !course.id || typeof course.name !== 'string' || typeof course.rootPath !== 'string' || !path.isAbsolute(course.rootPath)) return 'Invalid course data or root path.';
    if (!Array.isArray(course.items || [])) return 'Invalid course lessons.';
    for (const item of course.items || []) {
      if (!item || typeof item.id !== 'string' || typeof item.title !== 'string') return 'Invalid lesson data.';
      if (item.path && (typeof item.path !== 'string' || !path.isAbsolute(item.path))) return 'Invalid lesson path.';
      if (item.transcript && typeof item.transcript.text === 'string' && item.transcript.text.length > 5_000_000) return 'Transcript exceeds the supported size.';
    }
  }
  const settings = next.settings || {};
  for (const key of ['backupFolder', 'captureInboxFile']) {
    if (settings[key] && (typeof settings[key] !== 'string' || settings[key].length > 4096 || !path.isAbsolute(settings[key]))) return 'Invalid setting path: ' + key;
  }
  const whisper = settings.whisper || {};
  if (whisper.localBin && (typeof whisper.localBin !== 'string' || whisper.localBin.length > 4096 || !path.isAbsolute(whisper.localBin))) return 'Invalid Whisper executable path.';
  if (whisper.localModel && (typeof whisper.localModel !== 'string' || whisper.localModel.length > 4096 || !path.isAbsolute(whisper.localModel))) return 'Invalid Whisper model path.';
  const ai = settings.ai || {};
  if (ai.openaiBaseUrl && !isSafeAiEndpoint(ai.openaiBaseUrl)) return 'AI endpoints must use HTTPS or localhost.';
  return null;
}

function loadData() {
  try {
    store = new RevisitStore(DB_FILE, { cryptoAdapter: safeCrypto });
    const mig = store.migrateFromLegacyJson(LEGACY_JSON_FILE, defaultData);
    data = store.loadAll(defaultData);
    for (const f of data.flashcards || []) migrateCard(f);
    return { ok: true, restoredFromBackup: !!mig.restoredFromBackup };
  } catch (e) {
    data = defaultData();
    return { ok: false, error: String(e && e.message || e) };
  }
}

function saveData() {
  try {
    if (!store) return { ok: false, error: 'Store not initialized.' };
    return store.saveFullSnapshot(data);
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
}

function applyScanToCourse(course, scanned) {
  if (scanned.error) {
    if (scanned.error === 'missing') course.missing = true;
    else course.scanWarning = scanned.error;
    return { course, migratedRefs: false };
  }
  course.missing = false;
  delete course.scanWarning;
  course.name = applyScannedName(course, scanned.name);
  const oldItems = course.items || [];
  const old = new Map(oldItems.map((i) => [i.id, i]));
  const dayFileCounts = new Map();
  for (const i of oldItems) {
    const k = (i.day || '') + '\0' + (i.fileName || '');
    dayFileCounts.set(k, (dayFileCounts.get(k) || 0) + 1);
  }
  const oldByDayFile = new Map();
  for (const i of oldItems) {
    const k = (i.day || '') + '\0' + (i.fileName || '');
    if (dayFileCounts.get(k) === 1) oldByDayFile.set(k, i);
  }
  let migratedRefs = false;
  course.items = scanned.items.map((it) => {
    const itemId = course.id + ':' + it.id;
    const prev = old.get(itemId) || old.get(it.id) || old.get(idFor(it.path)) || oldByDayFile.get((it.day || '') + '\0' + (it.fileName || '')) || {};
    if (prev.id && prev.id !== itemId) {
      migratedRefs = true;
      for (const n of data.notes || []) {
        if (n.courseId === course.id && n.itemId === prev.id) n.itemId = itemId;
      }
      for (const h of data.askMuse || []) {
        if (h.courseId === course.id && h.itemId === prev.id) h.itemId = itemId;
      }
      for (const cmd of data.commands || []) {
        if (cmd.sourceCourseId === course.id && cmd.sourceItemId === prev.id) cmd.sourceItemId = itemId;
      }
    }
    return { ...it, id: itemId, duration: prev.duration || 0, positionSec: prev.positionSec || 0, completed: !!prev.completed, lastOpenedAt: prev.lastOpenedAt || null, pdfPage: prev.pdfPage || 1, transcript: prev.transcript || null };
  });
  for (const link of course.onlineLinks || []) {
    const linkId = 'link-' + course.id + '-' + link.url;
    if (!course.items.some((i) => i.id === linkId)) {
      const prevLink = old.get(linkId) || {};
      course.items.push({ id: linkId, day: link.day || 'Online', title: link.title || link.url, kind: 'link', url: link.url, duration: 0, positionSec: 0, completed: !!prevLink.completed, lastOpenedAt: prevLink.lastOpenedAt || null });
    }
  }
  return { course, migratedRefs };
}

function rescanCourse(course, notify = true) {
  const scanned = scanCourseFolder(course.rootPath);
  applyScanToCourse(course, scanned);
  if (notify && mainWindow) mainWindow.webContents.send('data-changed');
  return course;
}

async function rescanCourseAsync(course, notify = true) {
  const scanned = await scanCourseFolderAsync(course.rootPath);
  const { migratedRefs } = applyScanToCourse(course, scanned);
  if (store) {
    if (migratedRefs) store.saveFullSnapshot(data);
    else store.syncCourse(course);
  }
  if (notify && mainWindow) mainWindow.webContents.send('data-changed');
  return course;
}

function closeWatcher(courseId) {
  const entry = watchers.get(courseId);
  if (!entry) return;
  if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
  try { entry.watcher.close(); } catch (_) {}
  watchers.delete(courseId);
}

function closeAllWatchers() {
  for (const cid of Array.from(watchers.keys())) closeWatcher(cid);
}

function watchCourse(course) {
  try {
    closeWatcher(course.id);
    if (!fs.existsSync(course.rootPath)) return;
    const w = chokidar.watch(course.rootPath, { ignoreInitial: true, depth: 4, awaitWriteFinish: { stabilityThreshold: 800 } });
    const entry = { watcher: w, timer: null };
    const onChange = () => {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = setTimeout(() => {
        entry.timer = null;
        const currentCourse = (data.courses || []).find((c) => c.id === course.id);
        if (!currentCourse) return;
        rescanCourseAsync(currentCourse, true).catch((err) => {
          currentCourse.scanWarning = String(err && err.message || err);
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('data-changed');
        });
      }, 1000);
    };
    w.on('add', onChange).on('change', onChange).on('unlink', onChange).on('addDir', onChange).on('unlinkDir', onChange);
    w.on('error', (err) => {
      const currentCourse = (data.courses || []).find((c) => c.id === course.id);
      if (currentCourse) currentCourse.scanWarning = String(err && err.message || err);
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('data-changed');
    });
    watchers.set(course.id, entry);
  } catch (_) { /* watching is best-effort; manual Rescan always works */ }
}

let mainWindow = null;
function createWindow() {
  const workArea = (screen && screen.getPrimaryDisplay && screen.getPrimaryDisplay().workAreaSize) || { width: 1280, height: 820 };
  const initW = Math.min(1280, Math.max(880, workArea.width - 32));
  const initH = Math.min(820, Math.max(580, workArea.height - 28));
  mainWindow = new BrowserWindow({
    width: initW,
    height: initH,
    minWidth: Math.min(840, workArea.width),
    minHeight: Math.min(540, workArea.height),
    autoHideMenuBar: true,
    title: 'Revisit — Learn. Resume. Remember.',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  const indexUrl = 'file:///' + path.join(__dirname, 'renderer', 'index.html').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  mainWindow.webContents.on('will-navigate', (e, url) => {
    let decoded = String(url || '').toLowerCase();
    try { decoded = decodeURI(decoded); } catch (_) { /* keep raw */ }
    if (decoded !== indexUrl) {
      e.preventDefault();
      if (isSafeExternalUrl(url)) shell.openExternal(url);
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Headless smoke test: gated by REVISIT_ALLOW_SMOKE_TEST=1 and isolated userData.
  if (ALLOW_SMOKE) {
    mainWindow.webContents.on('console-message', (_e, _level, msg) => { if (/Uncaught|TypeError|ReferenceError/.test(msg)) console.error('SMOKE CONSOLE ERROR:', msg); });
    mainWindow.webContents.once('did-finish-load', () => setTimeout(async () => {
      try {
        const len = await mainWindow.webContents.executeJavaScript("document.querySelector('#view').innerHTML.length + '|' + document.title");
        console.log('SMOKE OK view-length|title =', len);
        const globals = await mainWindow.webContents.executeJavaScript("(typeof window.saveNote === 'undefined' && typeof window.addCourse === 'undefined' && !!window.__Revisit) ? 'GLOBALS OK clean' : 'GLOBALS FAIL'");
        console.log('SMOKE', globals);
        const demo = await mainWindow.webContents.executeJavaScript("(async () => { const { state, actions, router } = window.__Revisit; await actions.createDemo(); router.go('courses'); await new Promise(r2 => setTimeout(r2, 500)); return (state.DB.courses.length ? 'DEMO OK ' : 'DEMO FAIL ') + document.querySelector('#view').innerHTML.length; })()");
        console.log('SMOKE', demo);
        const rename = await mainWindow.webContents.executeJavaScript("(async () => { const { state, actions } = window.__Revisit; const c = state.DB.courses[state.DB.courses.length-1]; if (!c) return 'RENAME FAIL no course'; const ok = await actions.renameCourse(c.id, 'Renamed Demo Course'); const after = state.DB.courses.find(x => x.id === c.id); return (ok && after && after.name === 'Renamed Demo Course' && after.rootPath === c.rootPath) ? 'RENAME OK ' + after.name : 'RENAME FAIL ok=' + ok + ' name=' + (after && after.name); })()");
        console.log('SMOKE', rename);
        const ask = await mainWindow.webContents.executeJavaScript("(async () => { const { state, router } = window.__Revisit; const c = state.DB.courses[state.DB.courses.length-1]; const r = await window.revisit.buildAskMusePrompt({ courseId: c ? c.id : null, question: 'What is a pipeline?' }); const ok = r.ok && r.prompt.includes('Renamed Demo Course') && r.prompt.includes('What is a pipeline?'); router.go('askmuse'); await new Promise(r2 => setTimeout(r2, 300)); return (ok && document.querySelector('#view').innerHTML.includes('Ask Muse')) ? 'ASKMUSE OK prompt-len=' + r.prompt.length : 'ASKMUSE FAIL ' + JSON.stringify(r).slice(0, 300); })()");
        console.log('SMOKE', ask);
        const saveAns = await mainWindow.webContents.executeJavaScript("(async () => { const { state, actions } = window.__Revisit; const c = state.DB.courses[state.DB.courses.length-1]; actions.openAskMuse({ courseId: c.id, itemId: (c.items||[])[0] ? c.items[0].id : null }); await new Promise(r2 => setTimeout(r2, 300)); document.querySelector('#askQuestion').value = 'What is a pipeline?'; await actions.buildAskMusePromptUI(); await actions.copyAndOpenMuse(); const h = state.DB.askMuse[0]; if (!h) return 'ASKSAVE FAIL no history entry'; document.querySelector('#askAnswer').value = 'Test answer from Muse: pipelines have stages.'; await actions.saveAskMuseAnswer(h.id); const note = state.DB.notes.find(n => (n.tags||[]).includes('ask-muse')); return (state.DB.askMuse[0].status === 'saved' && note) ? 'ASKSAVE OK note-saved-on=' + note.courseId + ' ts=' + note.timestampSec + 's' : 'ASKSAVE FAIL status=' + state.DB.askMuse[0].status + ' notes=' + state.DB.notes.length; })()");
        console.log('SMOKE', saveAns);
        const remove = await mainWindow.webContents.executeJavaScript("(async () => { const { state, actions, router } = window.__Revisit; const c = state.DB.courses[state.DB.courses.length-1]; if (!c) return 'REMOVE FAIL no course'; router.go('course', c.id); await new Promise(r2 => setTimeout(r2, 200)); const n = state.DB.courses.length; const notesBefore = state.DB.notes.length; const ok = await actions.removeCourse(c.id); return (ok && state.DB.courses.length === n - 1 && state.view === 'courses' && state.DB.notes.length === 0 && notesBefore === 1) ? 'REMOVE OK removed=' + c.name + ' navigated-back-to-courses muse-note-removed-with-course' : 'REMOVE FAIL ok=' + ok + ' len=' + state.DB.courses.length + ' view=' + state.view + ' notes=' + state.DB.notes.length; })()");
        console.log('SMOKE', remove);
        const tr = await mainWindow.webContents.executeJavaScript("(async () => { const { state, actions } = window.__Revisit; if (!state.DB.courses.length) await actions.createDemo(); const c = state.DB.courses[state.DB.courses.length-1]; const it = (c.items||[])[0]; if (!it) return 'TRANSCRIPT FAIL no item'; const srt = '1\\n00:00:01,000 --> 00:00:04,000\\nJenkins is an automation server.\\n\\n2\\n00:00:05,000 --> 00:00:09,000\\nIt runs pipelines defined in a Jenkinsfile on build agents.'; const r = await window.revisit.saveTranscriptText(c.id, it.id, srt); state.DB = await window.revisit.getData(); const after = state.DB.courses.find(x=>x.id===c.id).items[0]; return (r.ok && after.transcript && Array.isArray(after.transcript.segments) && after.transcript.segments.length === 2 && after.transcript.text.includes('Jenkinsfile')) ? 'TRANSCRIPT OK words=' + r.words + ' segs=' + after.transcript.segments.length : 'TRANSCRIPT FAIL ' + JSON.stringify(r).slice(0,200); })()");
        console.log('SMOKE', tr);
        const surgicalCourse = await mainWindow.webContents.executeJavaScript("(async () => { const { state, actions, router, player } = window.__Revisit; const c = state.DB.courses[state.DB.courses.length-1]; router.go('course', c.id); await new Promise(r2 => setTimeout(r2, 250)); const hasPro = !!(document.querySelector('#speedSelect') && document.querySelector('#pinWindowBtn') && document.querySelector('#autoNextBtn') && document.querySelector('#loopStatus')); const trSegsBefore = document.querySelectorAll('#transcriptList .tr-seg').length; const trInBefore = document.querySelector('#trSearchInput'); if (trInBefore) { trInBefore.value = 'Jenkinsfile'; trInBefore.dispatchEvent(new Event('input', { bubbles: true })); } const trInAfter = document.querySelector('#trSearchInput'); const trSegsAfter = document.querySelectorAll('#transcriptList .tr-seg').length; await player.applyPlaybackRate(1.5, true); const videoBefore = document.querySelector('#player'); document.querySelector('#noteText').value = '$ kubectl get pods -n prod\\nUsing Jenkins Pipeline with stages:\\n```js\\nconst stage = 1;\\n```\\nA Jenkinsfile defines the pipeline. Agents execute the work on nodes.'; await actions.saveNote(); const videoAfter = document.querySelector('#player'); const notesHtmlStr = document.querySelector('#notesList').innerHTML; const hasMd = !!(document.querySelector('#notesList .md-code .hl-kw') && document.querySelector('#notesList .term-pill')); return (hasPro && hasMd && trSegsBefore === 2 && trSegsAfter === 1 && trInBefore && trInBefore === trInAfter && state.DB.settings.playbackRate === 1.5 && videoBefore && videoBefore === videoAfter && notesHtmlStr.includes('Jenkinsfile')) ? 'SURGICAL COURSE OK video-preserved pro-player interactive-transcript markdown-terms' : 'SURGICAL COURSE FAIL hasMd=' + hasMd + ' trBefore=' + trSegsBefore + ' trAfter=' + trSegsAfter; })()");
        console.log('SMOKE', surgicalCourse);
        const termJump = await mainWindow.webContents.executeJavaScript("(async () => { const { state } = window.__Revisit; const pill = document.querySelector('#notesList .term-pill'); if (!pill) return 'TERMJUMP FAIL no pill'; pill.click(); await new Promise(r2 => setTimeout(r2, 200)); return (state.view === 'terms' && !!state.highlightTermId && !!document.querySelector('.term-card.highlighted')) ? 'TERMJUMP OK highlighted=' + state.highlightTermId : 'TERMJUMP FAIL view=' + state.view; })()");
        console.log('SMOKE', termJump);
        const quiz = await mainWindow.webContents.executeJavaScript("(async () => { const { state, router } = window.__Revisit; const c = state.DB.courses[state.DB.courses.length-1]; const r = await window.revisit.generateQuiz(c.id); if (!r.ok) return 'QUIZ FAIL ' + (r.error||''); state.DB = await window.revisit.getData(); router.go('review'); await new Promise(r2=>setTimeout(r2,300)); return (r.quiz && r.quiz.questions.length && document.querySelector('#view').innerHTML.includes('Review')) ? 'QUIZ OK q=' + r.quiz.questions.length + ' source=' + r.quiz.source : 'QUIZ FAIL view=' + state.view; })()");
        console.log('SMOKE', quiz);
        const tools = await mainWindow.webContents.executeJavaScript("(async () => { const { router } = window.__Revisit; router.go('tools'); await new Promise(r2=>setTimeout(r2,300)); const html = document.querySelector('#view').innerHTML; const inpBefore = document.querySelector('#cmdSearch'); inpBefore.value = 'kubectl'; inpBefore.dispatchEvent(new Event('input', { bubbles: true })); const inpAfter = document.querySelector('#cmdSearch'); return (html.includes('Commands') && html.includes('Roadmap') && inpBefore === inpAfter && document.querySelector('#cmdList').innerHTML.includes('kubectl')) ? 'TOOLS OK surgical-cmd-search' : 'TOOLS FAIL'; })()");
        console.log('SMOKE', tools);
        const sm2 = await mainWindow.webContents.executeJavaScript("(async () => { const { state, actions } = window.__Revisit; await actions.generateFlashcards(); const card = state.DB.flashcards[0]; if (!card) return 'SM2 FAIL no cards'; const before = card.interval; await actions.gradeFlashcard(card.id, 'easy'); state.DB = await window.revisit.getData(); const after = state.DB.flashcards.find(f=>f.id===card.id); return (after && after.interval > before) ? 'SM2 OK interval ' + before + ' -> ' + after.interval + ' due=' + after.due : 'SM2 FAIL before=' + before + ' after=' + JSON.stringify(after).slice(0,200); })()");
        console.log('SMOKE', sm2);
        const chatRag = await mainWindow.webContents.executeJavaScript("(async () => { const { state, router, chat } = window.__Revisit; const c = state.DB.courses[state.DB.courses.length-1]; router.go('dashboard'); await new Promise(r2=>setTimeout(r2,250)); const hasHeat = !!document.querySelector('.heatmap-grid'); const hasPomo = !!document.querySelector('#pomodoroBox #pomoDisplay'); const sel = document.querySelector('#chatCourseSelect'); if (sel && c) { sel.value = c.id; sel.dispatchEvent(new Event('change', { bubbles: true })); } document.querySelector('#chatInput').value = 'Jenkinsfile'; await chat.sendChat(); await new Promise(r2=>setTimeout(r2,250)); const cites = document.querySelectorAll('#chatLog .cite-btn'); const logTxt = document.querySelector('#chatLog').textContent; if (!hasHeat || !hasPomo || !cites.length || !logTxt.includes('Jenkinsfile')) return 'CHATRAG FAIL heat=' + hasHeat + ' pomo=' + hasPomo + ' cites=' + cites.length; cites[0].click(); await new Promise(r2=>setTimeout(r2,250)); return (state.view === 'course' && state.currentCourseId === c.id) ? 'CHATRAG OK cites=' + cites.length + ' jumped-to-course heatmap-pomodoro' : 'CHATRAG FAIL view=' + state.view; })()");
        console.log('SMOKE', chatRag);
        const phase9 = await mainWindow.webContents.executeJavaScript("(async () => { const { state, actions, router, productivity } = window.__Revisit; const info = await window.revisit.getAppInfo(); const ivCount = (state.DB._interviewTopics || []).length; productivity.togglePomodoro(); const running = state.pomoRunning; productivity.resetPomodoro(); router.go('tools'); actions.setToolsTab('roadmap'); await new Promise(r2=>setTimeout(r2,200)); await actions.setRoadmapPreset('backend'); const trackName = (state.DB._roadmap && state.DB._roadmap.preset) || ''; return (info.ok && info.version === '2.0.0' && ivCount === 10 && running && !state.pomoRunning && trackName === 'backend') ? 'PHASE9 OK v=' + info.version + ' track=' + trackName + ' ivTopics=' + ivCount : 'PHASE9 FAIL info=' + JSON.stringify(info) + ' track=' + trackName + ' ivCount=' + ivCount; })()");
        console.log('SMOKE', phase9);
        app.exit(0);
      } catch (err) { console.error('SMOKE FAIL', err); app.exit(1); }
    }, 4000));
  }
  mainWindow.on('close', (e) => {
    if (!isQuitting && !ALLOW_SMOKE && data.settings && data.settings.minimizeToTray && tray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

function createTrayIcon() {
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const border = x === 0 || y === 0 || x === 15 || y === 15;
      const mark = (x >= 4 && x <= 11 && (y === 4 || y === 11)) || (x === 4 && y >= 4 && y <= 11);
      buf[i] = mark ? 255 : (border ? 29 : 37);
      buf[i + 1] = mark ? 255 : (border ? 78 : 99);
      buf[i + 2] = mark ? 255 : (border ? 216 : 235);
      buf[i + 3] = 255;
    }
  }
  return nativeImage.createFromBuffer(buf, { width: size, height: size });
}

function registerCaptureShortcut() {
  if (ALLOW_SMOKE) return false;
  try { globalShortcut.unregisterAll(); } catch (_) {}
  const accel = String((data.settings && data.settings.globalShortcut) || '').trim();
  if (!accel) return false;
  try {
    return globalShortcut.register(accel, () => {
      if (!mainWindow || mainWindow.isDestroyed()) createWindow();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      mainWindow.webContents.send('open-quick-capture');
    });
  } catch (_) { return false; }
}

function exportBackupToFolder(folder, retentionCount) {
  const target = folder || (data.settings && data.settings.backupFolder) || app.getPath('documents');
  fs.mkdirSync(target, { recursive: true });
  const now = new Date();
  const stamp = `${localTodayKey(now)}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  const out = path.join(target, `revisit-backup-${stamp}.json`);
  const tmpOut = out + '.tmp-' + process.pid;
  const safeData = stripSecretsForBackup(data);
  const payload = { ...safeData, exportedAt: now.toISOString(), note: 'Metadata only — course video/audio/PDF files and API keys are NOT included in this backup.' };
  fs.writeFileSync(tmpOut, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmpOut, out);
  pruneOldBackups(target, retentionCount || (data.settings && data.settings.backupRetention) || 7);
  return out;
}

function runAutoBackupIfDue() {
  if (ALLOW_SMOKE || !data || !data.settings) return;
  const s = data.settings;
  if (!s.backupFolder || !isBackupDue(s.lastAutoBackupAt, s.autoBackupFrequency)) return;
  try {
    exportBackupToFolder(s.backupFolder, s.backupRetention || 7);
    s.lastAutoBackupAt = new Date().toISOString();
    if (store) store.saveSettings(s);
  } catch (_) {}
}

function setupTray() {
  if (ALLOW_SMOKE || tray) return;
  try {
    tray = new Tray(createTrayIcon());
    tray.setToolTip('Revisit — Learn. Resume. Remember.');
    const showWin = () => {
      if (!mainWindow || mainWindow.isDestroyed()) createWindow();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    };
    const menu = Menu.buildFromTemplate([
      { label: 'Open Revisit', click: showWin },
      { label: 'Quick Capture', click: () => { showWin(); mainWindow.webContents.send('open-quick-capture'); } },
      { label: 'Toggle Pomodoro', click: () => { showWin(); mainWindow.webContents.send('toggle-pomodoro'); } },
      { label: 'Backup Now', click: () => { try { const out = exportBackupToFolder(); if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('notice', 'Backup saved: ' + out); } catch (_) {} } },
      { type: 'separator' },
      { label: 'Quit Revisit', click: () => { isQuitting = true; app.quit(); } },
    ]);
    tray.setContextMenu(menu);
    tray.on('double-click', showWin);
  } catch (_) { tray = null; }
}

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  const loadInfo = loadData();
  createWindow();
  setupTray();
  registerCaptureShortcut();
  if (!ALLOW_SMOKE) {
    setTimeout(runAutoBackupIfDue, 15000);
    autoBackupTimer = setInterval(runAutoBackupIfDue, 60 * 60 * 1000);
  }
  // Non-blocking startup: render UI immediately, then scan courses asynchronously.
  (async () => {
    for (const c of data.courses) {
      await rescanCourseAsync(c, false);
      watchCourse(c);
    }
    if (data.courses.length && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('data-changed');
    }
  })().catch(() => {});
  if (loadInfo.restoredFromBackup && mainWindow) {
    mainWindow.webContents.once('did-finish-load', () => mainWindow.webContents.send('notice', 'Your data file was corrupt, so Revisit restored it from the automatic backup (.bak).'));
  }
  if (!loadInfo.ok && mainWindow) {
    mainWindow.webContents.once('did-finish-load', () => mainWindow.webContents.send('notice', 'Database could not be opened. Revisit is in read-only recovery mode. ' + loadInfo.error));
  }
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('before-quit', () => {
  isQuitting = true;
  if (autoBackupTimer) { clearInterval(autoBackupTimer); autoBackupTimer = null; }
  try { globalShortcut.unregisterAll(); } catch (_) {}
  if (tray) { try { tray.destroy(); } catch (_) {} tray = null; }
  closeAllWatchers();
  if (store) store.close();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && (!tray || !(data.settings && data.settings.minimizeToTray) || isQuitting || ALLOW_SMOKE)) app.quit();
});

// ---- IPC: data ----
ipcMain.handle('get-data', () => getRendererState());
ipcMain.handle('save-data', (_e, next) => {
  if (!store) return { ok: false, error: 'The database is unavailable. Changes were not saved.' };
  const invalid = validateRendererSnapshot(next);
  if (invalid) return { ok: false, error: invalid };
  if (next && typeof next === 'object') {
    delete next._roadmap;
    delete next._interviewTopics;
    next.settings = { ...defaultData().settings, ...(next.settings || {}) };
    next.settings.ai = { ...defaultData().settings.ai, ...((next.settings || {}).ai || {}) };
    next.settings.whisper = { ...defaultData().settings.whisper, ...((next.settings || {}).whisper || {}) };
    restoreMaskedSecrets(next, data);
    const oldTranscripts = new Map();
    for (const c of data.courses || []) {
      for (const it of c.items || []) {
        if (it.transcript) oldTranscripts.set(c.id + '\0' + it.id, it.transcript);
      }
    }
    for (const c of next.courses || []) {
      for (const it of c.items || []) {
        if (it.transcript == null) {
          const preserved = oldTranscripts.get(c.id + '\0' + it.id);
          if (preserved) it.transcript = preserved;
        }
      }
    }
    data = next;
    for (const cid of Array.from(watchers.keys())) {
      if (!(data.courses || []).some((c) => c.id === cid)) closeWatcher(cid);
    }
    for (const course of data.courses || []) watchCourse(course);
  }
  return saveData();
});
ipcMain.handle('reset-all', () => {
  closeAllWatchers();
  const keepSettings = data.settings;
  if (store) store.resetAll(keepSettings);
  data = store ? store.loadAll(defaultData) : { ...defaultData(), settings: keepSettings };
  return { ok: true, data: getRendererState() };
});

// ---- Granular IPC mutations (SQLite-backed, sub-ms, Single Source of Truth) ----
ipcMain.handle('lesson-progress', (_e, payload) => {
  const { courseId, itemId, positionSec, duration, completed, lastOpenedAt, pdfPage, watchDeltaSec } = payload || {};
  const c = (data.courses || []).find((x) => x.id === courseId);
  const it = c && (c.items || []).find((i) => i.id === itemId);
  if (it) {
    if (typeof positionSec === 'number') it.positionSec = Math.max(0, Math.floor(positionSec));
    if (typeof duration === 'number' && duration > 0) it.duration = Math.floor(duration);
    if (typeof completed === 'boolean') it.completed = completed;
    if (lastOpenedAt) it.lastOpenedAt = lastOpenedAt;
    if (typeof pdfPage === 'number' && pdfPage >= 1) it.pdfPage = Math.floor(pdfPage);
  }
  const today = localTodayKey();
  const res = store.updateLessonProgress({
    courseId, itemId, positionSec, duration, completed, lastOpenedAt, pdfPage,
    watchDeltaSec: (typeof watchDeltaSec === 'number' && watchDeltaSec > 0) ? watchDeltaSec : 0,
    todayKey: today,
  });
  if (res.stats) data.stats = res.stats;
  return { ok: true, stats: data.stats, _roadmap: computeRoadmap() };
});

ipcMain.handle('lesson-completed', (_e, courseId, itemId, completed) => {
  const c = (data.courses || []).find((x) => x.id === courseId);
  const it = c && (c.items || []).find((i) => i.id === itemId);
  if (!it) return { ok: false, error: 'Lesson not found.' };
  it.completed = !!completed;
  store.setLessonCompleted(courseId, itemId, it.completed);
  return { ok: true, _roadmap: computeRoadmap() };
});

ipcMain.handle('note-create', (_e, input) => {
  const text = String((input && input.text) || '').trim();
  if (!text) return { ok: false, error: 'Write the note first.' };
  const courseId = (input && input.courseId) || null;
  const itemId = (input && input.itemId) || null;
  const note = {
    id: 'n-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    courseId,
    itemId,
    timestampSec: Number((input && input.timestampSec) || 0),
    text,
    tags: Array.isArray(input && input.tags) ? input.tags : [],
    links: Array.isArray(input && input.links) ? input.links : [],
    images: Array.isArray(input && input.images) ? input.images : [],
    createdAt: new Date().toISOString(),
  };
  data.notes = data.notes || [];
  data.notes.push(note);
  store.addNote(note);

  const extracted = extractCommandsFromText(text, { courseId, itemId });
  const existingSet = new Set((data.commands || []).map((c) => c.command));
  const addedCmds = [];
  data.commands = data.commands || [];
  for (const ex of extracted) {
    if (!existingSet.has(ex.command)) {
      const cmd = {
        id: 'cmd-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        command: ex.command,
        description: ex.description || '',
        tags: ex.tags || [],
        sourceCourseId: ex.sourceCourseId || null,
        sourceItemId: ex.sourceItemId || null,
        createdAt: new Date().toISOString(),
      };
      data.commands.push(cmd);
      existingSet.add(cmd.command);
      addedCmds.push(cmd);
    }
  }
  if (addedCmds.length) store.addCommands(addedCmds);
  return { ok: true, note, commandsAdded: addedCmds };
});

ipcMain.handle('note-delete', (_e, noteId) => {
  data.notes = (data.notes || []).filter((n) => n.id !== noteId);
  store.deleteNote(noteId);
  return { ok: true };
});

ipcMain.handle('flashcard-grade', (_e, cardId, grade) => {
  const card = (data.flashcards || []).find((f) => f.id === cardId);
  if (!card) return { ok: false, error: 'Flashcard not found.' };
  gradeCard(card, grade);
  store.updateFlashcardSchedule(card);
  const stRes = store.recordFlashcardReview(localDateKey());
  if (stRes && stRes.stats) data.stats = stRes.stats;
  return { ok: true, card, stats: data.stats };
});

ipcMain.handle('flashcards-generate', async (_e, opts) => {
  const mode = opts && opts.mode === 'ai' ? 'ai' : 'offline';
  const targetCourseId = (opts && opts.courseId) || null;
  let generated = [];
  let usedMode = 'offline';

  if (mode === 'ai') {
    const ai = data.settings.ai || {};
    if (!isAiConfigured(ai)) {
      return { ok: false, error: 'Configure an AI key (or select Ollama / LM Studio) in Settings first.' };
    }
    const notesText = (data.notes || [])
      .filter((n) => !targetCourseId || n.courseId === targetCourseId)
      .map((n) => n.text)
      .join('\n');
    const trText = (data.courses || [])
      .filter((c) => !targetCourseId || c.id === targetCourseId)
      .flatMap((c) => c.items || [])
      .map((i) => (i.transcript && i.transcript.text) || '')
      .filter(Boolean)
      .join('\n');
    const termText = (data.terms || [])
      .filter((t) => t.brief && t.brief.definition)
      .map((t) => `${t.name}: ${t.brief.definition}`)
      .join('\n');
    const material = [notesText, trText, termText].filter(Boolean).join('\n\n');
    if (material.trim().length < 60) {
      return { ok: false, error: 'Add some notes, transcripts, or terms before generating AI flashcards.' };
    }
    try {
      const prompt = 'Create 8 to 12 concise study flashcards as a JSON array ONLY (no markdown fences). Each item: {"front":"clear question or concept","back":"concise accurate answer"}. Focus on key technical facts.\n\nStudy material:\n' + material.slice(0, 10000);
      const raw = await aiText(ai, prompt);
      const aiCards = parseAiFlashcardsJson(raw);
      if (aiCards.length) {
        generated = aiCards.map((c) => ({ front: c.front, back: c.back, source: 'ai', courseId: targetCourseId }));
        usedMode = 'ai';
      }
    } catch (err) {
      return { ok: false, error: String(err && err.message || err) };
    }
  }

  if (!generated.length) {
    for (const n of data.notes || []) {
      const parts = String(n.text || '').split(/[.!?\n]/).map((s) => s.trim()).filter((s) => s.length > 10);
      if (parts.length >= 2) generated.push({ front: parts[0] + '?', back: parts.slice(1).join('. '), source: 'note', courseId: n.courseId || null });
      else if (parts.length === 1) generated.push({ front: 'What does this note mean: "' + parts[0].slice(0, 80) + '"?', back: n.text, source: 'note', courseId: n.courseId || null });
    }
    for (const t of data.terms || []) {
      if (t.brief && t.brief.definition) {
        generated.push({ front: 'What is ' + t.name + '?', back: t.brief.definition + (t.brief.example ? ' Example: ' + t.brief.example : ''), source: 'term', courseId: null });
      }
    }
  }
  if (!generated.length) return { ok: false, error: 'No notes or terms to build cards from yet.' };
  data.flashcards = data.flashcards || [];
  const byFront = new Map(data.flashcards.map((f) => [String(f.front || '').trim().toLowerCase(), f]));
  let added = 0;
  const today = localDateKey();
  for (const g of generated) {
    const key = String(g.front || '').trim().toLowerCase();
    const existing = byFront.get(key);
    if (existing) {
      if (g.back && existing.back !== g.back) {
        existing.back = g.back;
        store.upsertFlashcard(existing);
      }
    } else {
      const card = {
        id: 'f-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        front: g.front,
        back: g.back,
        source: g.source,
        courseId: g.courseId,
        known: false,
        createdAt: new Date().toISOString(),
        ease: 2.5,
        interval: 0,
        repetitions: 0,
        due: today,
      };
      data.flashcards.push(card);
      byFront.set(key, card);
      store.upsertFlashcard(card);
      added++;
    }
  }
  return { ok: true, added, total: data.flashcards.length, flashcards: data.flashcards, mode: usedMode };
});

ipcMain.handle('commands-rescan', () => {
  data.commands = data.commands || [];
  const seen = new Set(data.commands.map((c) => c.command));
  const addedCmds = [];
  for (const n of data.notes || []) {
    const found = extractCommandsFromText(n.text, { courseId: n.courseId, itemId: n.itemId });
    for (const f of found) {
      if (!seen.has(f.command)) {
        const cmd = {
          id: 'cmd-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          command: f.command,
          description: f.description || '',
          tags: f.tags || [],
          sourceCourseId: f.sourceCourseId || null,
          sourceItemId: f.sourceItemId || null,
          createdAt: new Date().toISOString(),
        };
        data.commands.push(cmd);
        seen.add(cmd.command);
        addedCmds.push(cmd);
      }
    }
  }
  if (addedCmds.length) store.addCommands(addedCmds);
  return { ok: true, added: addedCmds.length, commands: data.commands };
});

ipcMain.handle('command-add', (_e, input) => {
  const cmdText = String((input && input.command) || '').trim();
  if (!cmdText) return { ok: false, error: 'Type a command first.' };
  const cmd = {
    id: 'cmd-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    command: cmdText,
    description: String((input && input.description) || '').trim(),
    tags: Array.isArray(input && input.tags) ? input.tags : [],
    sourceCourseId: null,
    sourceItemId: null,
    createdAt: new Date().toISOString(),
  };
  data.commands = data.commands || [];
  data.commands.push(cmd);
  store.addCommands([cmd]);
  return { ok: true, command: cmd, commands: data.commands };
});

ipcMain.handle('command-delete', (_e, id) => {
  data.commands = (data.commands || []).filter((c) => c.id !== id);
  store.deleteCommand(id);
  return { ok: true };
});

ipcMain.handle('capture-add-text', (_e, text, source = 'quick') => {
  const parsed = parseInboxLines(text);
  data.captureInbox = data.captureInbox || [];
  let added = 0;
  for (const p of parsed) {
    if (!data.captureInbox.some((x) => x.text === p.text && x.kind === p.kind)) {
      const item = {
        id: 'cap-' + Date.now().toString(36) + '-' + added + Math.random().toString(36).slice(2, 5),
        text: p.text,
        kind: p.kind,
        title: p.title,
        status: 'pending',
        source,
        createdAt: new Date().toISOString(),
      };
      data.captureInbox.push(item);
      store.addCaptureItem(item);
      added++;
    }
  }
  return { ok: true, added, captureInbox: data.captureInbox };
});

ipcMain.handle('capture-confirm', (_e, id, kind) => {
  const item = (data.captureInbox || []).find((x) => x.id === id);
  if (!item) return { ok: false, error: 'Inbox item not found.' };
  if (kind === 'term') {
    const t = {
      id: 't-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: item.text,
      brief: { definition: '', usedFor: '', example: '', whenToLearn: '', whereToLearn: '' },
      status: 'new',
      createdAt: new Date().toISOString(),
      lastReviewedAt: null,
    };
    data.terms = data.terms || [];
    data.terms.push(t);
    store.upsertTerm(t);
  } else if (kind === 'link') {
    const w = {
      id: 'w-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      title: item.text,
      url: item.text,
      kind: 'link',
      category: 'Learn later',
      addedAt: new Date().toISOString(),
    };
    data.watchLater = data.watchLater || [];
    data.watchLater.push(w);
    store.addWatchLater(w);
  } else {
    const n = {
      id: 'n-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      courseId: null,
      itemId: null,
      timestampSec: 0,
      text: item.text,
      tags: ['capture'],
      links: [],
      images: [],
      createdAt: new Date().toISOString(),
    };
    data.notes = data.notes || [];
    data.notes.push(n);
    store.addNote(n);
  }
  item.status = 'done';
  store.setCaptureStatus(id, 'done');
  return { ok: true, data: getRendererState() };
});

ipcMain.handle('capture-dismiss', (_e, id) => {
  const item = (data.captureInbox || []).find((x) => x.id === id);
  if (item) {
    item.status = 'done';
    store.setCaptureStatus(id, 'done');
  }
  return { ok: true };
});

ipcMain.handle('search-all', (_e, query) => {
  if (!store) return { ok: true, results: [] };
  return { ok: true, results: store.search(query, 60) };
});

ipcMain.handle('save-settings', (_e, partial) => {
  if (!store) return { ok: false, error: 'The database is unavailable. Settings were not saved.' };
  if (!partial || typeof partial !== 'object' || Array.isArray(partial)) return { ok: false, error: 'Invalid settings payload.' };
  const nextSettings = { ...defaultData().settings, ...(data.settings || {}), ...(partial || {}) };
  if (partial && partial.ai) {
    nextSettings.ai = { ...defaultData().settings.ai, ...((data.settings && data.settings.ai) || {}), ...partial.ai };
  }
  if (partial && partial.whisper) {
    nextSettings.whisper = { ...defaultData().settings.whisper, ...((data.settings && data.settings.whisper) || {}), ...partial.whisper };
  }
  if (nextSettings.ai.openaiBaseUrl && !isSafeAiEndpoint(nextSettings.ai.openaiBaseUrl)) return { ok: false, error: 'AI endpoints must use HTTPS or localhost.' };
  for (const key of ['backupFolder', 'captureInboxFile']) {
    if (nextSettings[key] && (typeof nextSettings[key] !== 'string' || nextSettings[key].length > 4096 || !path.isAbsolute(nextSettings[key]))) return { ok: false, error: 'Invalid setting path: ' + key };
  }
  for (const key of ['localBin', 'localModel']) {
    const value = nextSettings.whisper && nextSettings.whisper[key];
    if (value && (typeof value !== 'string' || value.length > 4096 || !path.isAbsolute(value))) return { ok: false, error: 'Invalid Whisper path: ' + key };
  }
  const tmpWrap = { settings: nextSettings };
  restoreMaskedSecrets(tmpWrap, data);
  data.settings = tmpWrap.settings;
  store.saveSettings(data.settings);
  if (partial && 'globalShortcut' in partial) registerCaptureShortcut();
  return { ok: true, settings: getRendererState().settings, _roadmap: computeRoadmap() };
});
ipcMain.handle('pick-folder', async () => {
  const r = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('pick-file', async (_e, filters) => {
  const r = await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: filters || [{ name: 'All files', extensions: ['*'] }] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('add-course', async (_e, rootPath) => {
  const scanned = await scanCourseFolderAsync(rootPath);
  if (scanned.error) return { ok: false, error: 'Folder not found or unreadable: ' + rootPath };
  const course = { id: 'c-' + Date.now().toString(36), name: scanned.name, rootPath, onlineLinks: [], items: [], missing: false };
  applyScanToCourse(course, scanned);
  data.courses.push(course);
  if (store) store.syncCourse(course);
  watchCourse(course);
  return { ok: true, course };
});
ipcMain.handle('rescan-course', async (_e, courseId) => {
  const c = data.courses.find((x) => x.id === courseId);
  if (!c) return { ok: false };
  await rescanCourseAsync(c, true);
  return { ok: true, course: c };
});
// v1.0.1 — Rename: display name only, never touches the folder on disk.
ipcMain.handle('rename-course', (_e, courseId, newName) => {
  const r = renameCourseInData(data, courseId, newName);
  if (!r.ok) return r;
  if (store) store.syncCourse(r.course);
  return { ok: true, course: r.course, oldName: r.oldName, newName: r.newName };
});
// v1.0.1 — Remove: deletes only the app's index entry + its notes and
// flashcards linked to it. Course files on disk are NEVER deleted.
ipcMain.handle('remove-course', (_e, courseId) => {
  const r = removeCourseFromData(data, courseId);
  if (!r.ok) return r;
  closeWatcher(courseId);
  if (store) store.removeCourse(courseId);
  return r;
});
// v1.0.1 — Ask Muse: opens Muse in the DEFAULT browser (never an in-app
// webview, so the user's Muse login is never swallowed by the app).
ipcMain.handle('open-muse', () => { shell.openExternal('https://muse.ai'); return { ok: true }; });
// v1.0.1 — Build the full Ask Muse prompt from the stored context.
ipcMain.handle('build-ask-muse-prompt', (_e, ctx) => {
  const course = (data.courses || []).find((x) => x.id === (ctx && ctx.courseId)) || null;
  const lesson = course ? (course.items || []).find((i) => i.id === (ctx && ctx.itemId)) || null : null;
  const term = (data.terms || []).find((t) => t.id === (ctx && ctx.termId)) || null;
  const notes = course ? (data.notes || []).filter((n) => n.courseId === course.id && (!lesson || n.itemId === lesson.id)) : [];
  const prompt = buildAskMusePrompt({ course, lesson, notes, term, question: ctx && ctx.question });
  return { ok: true, prompt, label: contextLabel({ course, lesson, term }) };
});
ipcMain.handle('open-external', (_e, url) => {
  if (!isSafeExternalUrl(url)) return { ok: false, error: 'Blocked unsafe URL protocol (only http/https allowed).' };
  shell.openExternal(String(url).trim());
  return { ok: true };
});
ipcMain.handle('open-file-external', (_e, p) => {
  if (!isAllowedLocalPath(p, data, { allowExecutables: false, extraDirs: [ATTACHMENTS_DIR] })) return { ok: false, error: 'Blocked file path outside registered courses/Watch Later or disallowed file type.' };
  shell.openPath(path.resolve(String(p)));
  return { ok: true };
});
ipcMain.handle('show-in-folder', (_e, p) => {
  if (!isAllowedLocalPath(p, data, { allowExecutables: true, extraDirs: [ATTACHMENTS_DIR] })) return { ok: false, error: 'Blocked path outside registered courses/Watch Later.' };
  shell.showItemInFolder(path.resolve(String(p)));
  return { ok: true };
});
ipcMain.handle('save-attachment-image', (_e, dataUrl) => {
  const v = validatePngDataUrl(dataUrl);
  if (!v.ok) return { ok: false, error: v.error };
  try {
    fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });
    const name = `shot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.png`;
    const outPath = path.join(ATTACHMENTS_DIR, name);
    fs.writeFileSync(outPath, v.buffer);
    return { ok: true, path: outPath };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});
ipcMain.handle('toggle-always-on-top', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
  const next = !mainWindow.isAlwaysOnTop();
  mainWindow.setAlwaysOnTop(next);
  return { ok: true, alwaysOnTop: mainWindow.isAlwaysOnTop() };
});
ipcMain.handle('get-always-on-top', () => ({ ok: true, alwaysOnTop: !!(mainWindow && !mainWindow.isDestroyed() && mainWindow.isAlwaysOnTop()) }));
ipcMain.handle('get-data-path', () => DB_FILE);

// ---- Demo course (Settings button): creates a small local fixture so the
// user can see every feature working before adding a real course. ----
ipcMain.handle('create-demo-course', async () => {
  const dir = path.join(app.getPath('userData'), 'demo-course');
  const existing = (data.courses || []).find((c) => path.resolve(c.rootPath || '').toLowerCase() === path.resolve(dir).toLowerCase());
  if (existing) {
    await rescanCourseAsync(existing, false);
    watchCourse(existing);
    if (mainWindow) mainWindow.webContents.send('data-changed');
    return { ok: true, course: existing, existing: true };
  }
  const day1 = path.join(dir, 'Day 01'), day2 = path.join(dir, 'Day 02');
  fs.mkdirSync(day1, { recursive: true }); fs.mkdirSync(day2, { recursive: true });
  // Tiny placeholder files (not real video): the player shows a clear
  // "demo placeholder — add a real video file" message for these.
  fs.writeFileSync(path.join(day1, '01 - Welcome to Jenkins.mp4'), 'DEMO PLACEHOLDER - replace with a real video file', 'utf8');
  fs.writeFileSync(path.join(day1, '02 - Pipelines overview.mp4'), 'DEMO PLACEHOLDER - replace with a real video file', 'utf8');
  fs.writeFileSync(path.join(day2, '01 - Declarative pipeline.pdf'), '%PDF-1.4 demo placeholder', 'utf8');
  const scanned = scanCourseFolder(dir);
  const course = { id: 'c-demo-' + Date.now().toString(36), name: 'Demo Course — Jenkins Basics', rootPath: dir, onlineLinks: [{ title: 'Jenkins — Getting Started (YouTube)', url: 'https://www.youtube.com/results?search_query=jenkins+getting+started', day: 'Online' }], items: [], missing: false };
  rescanCourse(course, false);
  course.name = 'Demo Course — Jenkins Basics'; // rescan uses the folder name; keep the friendly demo name
  course.nameLocked = true;
  data.courses.push(course);
  if (!data.terms.some((t) => t.name === 'Jenkins Pipeline')) {
    data.terms.push({ id: 't-demo', name: 'Jenkins Pipeline', brief: { definition: 'A Jenkins Pipeline is a suite of plugins that lets you define a CI/CD workflow as code in a Jenkinsfile.', usedFor: 'Automating build, test and deploy steps so every change goes through the same repeatable pipeline.', example: 'A declarative pipeline that checks out code, runs tests, then deploys to staging.', whenToLearn: 'When you start automating deployments instead of running them by hand.', whereToLearn: 'Jenkins official docs — Pipeline section; the demo course Day 02.' }, status: 'new', createdAt: new Date().toISOString(), lastReviewedAt: null });
  }
  if (!data.watchLater.some((w) => w.title.includes('Jenkins'))) {
    data.watchLater.push({ id: 'w-demo', title: 'Jenkins in 20 minutes (YouTube)', url: 'https://www.youtube.com/results?search_query=jenkins+tutorial', kind: 'link', category: 'Must watch', addedAt: new Date().toISOString() });
  }
  saveData(); watchCourse(course);
  if (mainWindow) mainWindow.webContents.send('data-changed');
  return { ok: true, course };
});

// ---- Backup: metadata ONLY. Videos and API keys are never copied or uploaded. ----
ipcMain.handle('export-backup', async (_e, folder) => {
  try {
    const out = exportBackupToFolder(folder);
    data.settings.lastAutoBackupAt = new Date().toISOString();
    if (store) store.saveSettings(data.settings);
    return { ok: true, path: out };
  } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});
ipcMain.handle('import-backup', async (_e, opts) => {
  const r = await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: [{ name: 'Revisit backup', extensions: ['json'] }] });
  if (r.canceled) return { ok: false, canceled: true };
  try {
    const next = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
    if (!next || typeof next !== 'object' || !Array.isArray(next.courses)) return { ok: false, error: 'Not a Revisit backup file.' };
    const normalizedBackup = { ...defaultData(), ...next, settings: { ...defaultData().settings, ...(next.settings || {}) } };
    normalizedBackup.settings.ai = { ...defaultData().settings.ai, ...((next.settings || {}).ai || {}) };
    normalizedBackup.settings.whisper = { ...defaultData().settings.whisper, ...((next.settings || {}).whisper || {}) };
    const invalidBackup = validateRendererSnapshot(normalizedBackup);
    if (invalidBackup) return { ok: false, error: 'Backup validation failed. ' + invalidBackup };
    const mode = opts && opts.mode === 'replace' ? 'replace' : 'merge';
    if (mode === 'replace') closeAllWatchers();
    exportBackupToFolder();
    if (mode === 'merge') {
      data = mergeBackupData(data, next, defaultData);
    } else {
      const prevAi = { ...((data.settings && data.settings.ai) || {}) };
      const prevWhisper = { ...((data.settings && data.settings.whisper) || {}) };
      data = { ...defaultData(), ...next };
      data.settings = { ...defaultData().settings, ...(data.settings || {}) };
      data.settings.ai = { ...defaultData().settings.ai, ...((data.settings || {}).ai || {}) };
      data.settings.whisper = { ...defaultData().settings.whisper, ...((data.settings || {}).whisper || {}) };
      data.settings.whisper = prevWhisper;
      decryptAiKeysInPlace(data, safeCrypto);
      data.settings.ai = { ...data.settings.ai, ...prevAi };
    }
    saveData();
    for (const c of data.courses) { await rescanCourseAsync(c, false); watchCourse(c); }
    return { ok: true, mode };
  } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});

// ---- v1.0.2: transcription, quiz, interview, capture inbox ----
// ffmpeg is used ONLY to extract audio for transcription — never for
// playback. Playback always plays the original file directly.
function ffmpegPath() {
  return new Promise((resolve) => {
    execFile('ffmpeg', ['-version'], { timeout: 3000, windowsHide: true }, (err) => resolve(!err));
  });
}
ipcMain.handle('ffmpeg-status', async () => ({ ok: true, available: await ffmpegPath() }));

function probeBinaryHelp(bin) {
  return new Promise((resolve) => {
    if (!bin) return resolve(null);
    execFile(bin, ['--help'], { timeout: 3000, windowsHide: true }, (err, stdout, stderr) => {
      if (err && (err.code === 'ENOENT' || err.code === 'EACCES')) return resolve(null);
      const out = String(stdout || '') + '\n' + String(stderr || '');
      const base = path.basename(bin).toLowerCase();
      let kind = 'whisper-cpp';
      if (/--output_format|openai-whisper/i.test(out) || (/^whisper(\.exe)?$/.test(base) && !/-oj\b|--output-json/i.test(out))) {
        kind = 'python-whisper';
      }
      resolve({ available: true, bin, kind });
    });
  });
}

async function detectLocalWhisper(customBin) {
  const candidates = [];
  const pushUnique = (b) => {
    const clean = String(b || '').trim();
    if (clean && !candidates.includes(clean)) candidates.push(clean);
  };
  pushUnique(customBin);
  for (const b of ['whisper-cli', 'whisper-cpp', 'main', 'whisper']) pushUnique(b);
  for (const bin of candidates) {
    const found = await probeBinaryHelp(bin);
    if (found) return found;
  }
  return { available: false, bin: '', kind: '' };
}

let activeTranscription = null;
function sendTranscribeProgress(payload) {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('transcribe-progress', payload);
    }
  } catch (_) {}
}

ipcMain.handle('whisper-status', async () => {
  const w = (data.settings && data.settings.whisper) || {};
  const [ffmpeg, local] = await Promise.all([ffmpegPath(), detectLocalWhisper(w.localBin)]);
  const localModel = String(w.localModel || '').trim();
  const modelExists = !!(localModel && fs.existsSync(localModel));
  return { ok: true, ffmpeg, local, mode: w.mode || 'cloud', localModel, modelExists };
});

ipcMain.handle('cancel-transcribe', () => {
  if (!activeTranscription) return { ok: true, active: false };
  activeTranscription.canceled = true;
  try { activeTranscription.abortController.abort(); } catch (_) {}
  if (activeTranscription.child) {
    try { activeTranscription.child.kill(); } catch (_) {}
  }
  sendTranscribeProgress({ stage: 'canceled', pct: 0, message: 'Transcription canceled.' });
  return { ok: true, active: true };
});

function spawnTracked(cmd, args, task) {
  return new Promise((resolve, reject) => {
    if (task && task.canceled) return reject(new Error('Transcription canceled.'));
    const p = spawn(cmd, args, { shell: false, windowsHide: true });
    if (task) task.child = p;
    let errTail = '';
    if (p.stderr) {
      p.stderr.on('data', (chunk) => { errTail = (errTail + chunk.toString()).slice(-800); });
    }
    p.on('error', (err) => {
      if (task && task.child === p) task.child = null;
      reject(err);
    });
    p.on('close', (code) => {
      if (task && task.child === p) task.child = null;
      if (task && task.canceled) return reject(new Error('Transcription canceled.'));
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited with code ${code}${errTail ? ': ' + errTail.trim().split('\n').pop() : ''}`));
    });
  });
}

ipcMain.handle('transcribe-lesson', async (_e, courseId, itemId) => {
  if (activeTranscription) return { ok: false, error: 'A transcription is already running.' };
  const ai = data.settings.ai || {};
  const w = (data.settings && data.settings.whisper) || {};
  const mode = w.mode === 'local' ? 'local' : 'cloud';
  const c = data.courses.find((x) => x.id === courseId);
  const it = c && (c.items || []).find((i) => i.id === itemId);
  if (!it || !it.path) return { ok: false, error: 'Lesson not found.' };
  if (!isAllowedLocalPath(it.path, data, { allowExecutables: false })) return { ok: false, error: 'Blocked lesson path.' };
  if (mode === 'cloud' && !ai.openaiKey) {
    return { ok: false, error: 'no-key', hint: 'Cloud Whisper needs an OpenAI-compatible API key in Settings — or switch Whisper mode to Local Offline Whisper, or Import / Paste a transcript.' };
  }
  const hasFfmpeg = await ffmpegPath();
  if (!hasFfmpeg) {
    return { ok: false, error: 'ffmpeg-missing', hint: 'ffmpeg is not installed on this computer, so Revisit cannot extract the audio. Install it (Windows: winget install Gyan.FFmpeg), or use “Import transcript” / “Paste transcript”.' };
  }
  let local = null;
  if (mode === 'local') {
    local = await detectLocalWhisper(w.localBin);
    if (!local.available) {
      return { ok: false, error: 'local-whisper-missing', hint: 'Local Whisper binary not found (checked whisper-cli, whisper-cpp, whisper and your custom path in Settings).' };
    }
    if (local.kind === 'whisper-cpp' && (!w.localModel || !fs.existsSync(w.localModel))) {
      return { ok: false, error: 'local-model-missing', hint: 'Select or enter a valid GGML model file (.bin) in Settings -> Whisper Transcription.' };
    }
  }

  const stamp = Date.now();
  const tempDir = app.getPath('temp');
  const tmpMp3 = path.join(tempDir, 'revisit-transcribe-' + stamp + '.mp3');
  const tmpWav = path.join(tempDir, 'revisit-transcribe-' + stamp + '.wav');
  const outPrefix = path.join(tempDir, 'revisit-whisper-' + stamp);
  const outPyDir = path.join(tempDir, 'revisit-whisper-py-' + stamp);
  const chunkFiles = [];
  const task = { canceled: false, abortController: new AbortController(), child: null };
  activeTranscription = task;

  const transcribeChunkCloud = async (filePath, offsetSec) => {
    if (task.canceled) throw new Error('Transcription canceled.');
    const base = (ai.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(filePath)], { type: 'audio/mpeg' }), 'audio.mp3');
    form.append('model', (ai.model && /whisper/i.test(ai.model)) ? ai.model : 'whisper-1');
    form.append('response_format', 'verbose_json');
    if (w.language) form.append('language', w.language);
    const res = await fetch(base + '/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + ai.openaiKey },
      body: form,
      signal: task.abortController.signal,
    });
    if (!res.ok) throw new Error('Transcription provider returned HTTP ' + res.status);
    const j = await res.json();
    return parseWhisperVerboseJson(j, offsetSec);
  };

  try {
    let text = '';
    let segments = [];
    if (mode === 'local') {
      sendTranscribeProgress({ courseId, itemId, stage: 'extracting', pct: 15, message: 'Extracting 16kHz WAV audio with ffmpeg…' });
      await spawnTracked('ffmpeg', ['-y', '-i', it.path, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', tmpWav], task);
      sendTranscribeProgress({ courseId, itemId, stage: 'transcribing', pct: 45, message: `Running local Whisper (${local.kind})…` });
      let jsonOutPath = '';
      if (local.kind === 'whisper-cpp') {
        const args = ['-m', String(w.localModel).trim(), '-f', tmpWav, '-oj', '-of', outPrefix];
        if (w.language) args.push('-l', String(w.language).trim());
        await spawnTracked(local.bin, args, task);
        jsonOutPath = outPrefix + '.json';
      } else {
        fs.mkdirSync(outPyDir, { recursive: true });
        const args = [tmpWav, '--output_format', 'json', '--output_dir', outPyDir];
        if (w.localModel) args.push('--model', String(w.localModel).trim());
        if (w.language) args.push('--language', String(w.language).trim());
        await spawnTracked(local.bin, args, task);
        jsonOutPath = path.join(outPyDir, path.basename(tmpWav, '.wav') + '.json');
      }
      if (!fs.existsSync(jsonOutPath)) throw new Error('Local Whisper did not produce JSON output.');
      const parsed = parseWhisperVerboseJson(JSON.parse(fs.readFileSync(jsonOutPath, 'utf8')), 0);
      text = parsed.text;
      segments = parsed.segments;
    } else {
      sendTranscribeProgress({ courseId, itemId, stage: 'extracting', pct: 15, message: 'Extracting audio with ffmpeg…' });
      await spawnTracked('ffmpeg', ['-y', '-i', it.path, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', '-f', 'mp3', tmpMp3], task);
      const size = fs.statSync(tmpMp3).size;
      if (size > 24 * 1024 * 1024) {
        const chunkPrefix = path.join(tempDir, 'revisit-chunk-' + stamp + '-');
        await spawnTracked('ffmpeg', ['-y', '-i', tmpMp3, '-f', 'segment', '-segment_time', '1200', '-c', 'copy', chunkPrefix + '%03d.mp3'], task);
        const basePrefix = 'revisit-chunk-' + stamp + '-';
        const parts = fs.readdirSync(tempDir).filter((f) => f.startsWith(basePrefix) && f.endsWith('.mp3')).sort();
        for (const f of parts) chunkFiles.push(path.join(tempDir, f));
        const texts = [];
        for (let idx = 0; idx < chunkFiles.length; idx++) {
          const pct = 30 + Math.round(((idx + 1) / Math.max(1, chunkFiles.length)) * 60);
          sendTranscribeProgress({ courseId, itemId, stage: 'transcribing', pct, message: `Transcribing chunk ${idx + 1}/${chunkFiles.length}…` });
          const resChunk = await transcribeChunkCloud(chunkFiles[idx], idx * 1200);
          if (resChunk.text) texts.push(resChunk.text);
          if (resChunk.segments.length) segments.push(...resChunk.segments);
        }
        text = texts.join(' ').trim();
      } else {
        sendTranscribeProgress({ courseId, itemId, stage: 'transcribing', pct: 50, message: 'Sending audio to Cloud Whisper…' });
        const res = await transcribeChunkCloud(tmpMp3, 0);
        text = res.text;
        segments = res.segments;
      }
    }

    if (text.length < 20) return { ok: false, error: 'Transcription came back empty.' };
    it.transcript = { text, source: mode === 'local' ? 'local-whisper' : 'ai', date: localTodayKey(), segments };
    if (store) store.upsertTranscript(c.id, it.id, it.transcript);
    sendTranscribeProgress({ courseId, itemId, stage: 'done', pct: 100, message: 'Transcript saved!' });
    return { ok: true, text, words: text.split(/\s+/).length, segments };
  } catch (err) {
    const msg = task.canceled ? 'Transcription canceled.' : String(err && err.message || err);
    return { ok: false, canceled: task.canceled, error: msg };
  } finally {
    if (activeTranscription === task) activeTranscription = null;
    for (const p of [tmpMp3, tmpWav, outPrefix + '.json', ...chunkFiles]) {
      try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (_) {}
    }
    try { if (fs.existsSync(outPyDir)) fs.rmSync(outPyDir, { recursive: true, force: true }); } catch (_) {}
  }
});

ipcMain.handle('import-transcript', async (_e, courseId, itemId) => {
  const r = await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: [{ name: 'Transcript', extensions: ['srt', 'vtt', 'txt'] }] });
  if (r.canceled) return { ok: false, canceled: true };
  try {
    const file = r.filePaths[0];
    const parsed = parseTranscriptText(fs.readFileSync(file, 'utf8'), file);
    if (!parsed.ok) return parsed;
    const c = data.courses.find((x) => x.id === courseId);
    const it = c && (c.items || []).find((i) => i.id === itemId);
    if (!it) return { ok: false, error: 'Lesson not found.' };
    it.transcript = { text: parsed.text, source: 'import', date: localTodayKey(), fileName: path.basename(file), segments: parsed.segments || [] };
    if (store) store.upsertTranscript(c.id, it.id, it.transcript);
    return { ok: true, text: parsed.text, words: parsed.words, segments: it.transcript.segments };
  } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});

ipcMain.handle('save-transcript-text', async (_e, courseId, itemId, text) => {
  const parsed = parseTranscriptText(text, 'pasted.txt');
  if (!parsed.ok) return parsed;
  const c = data.courses.find((x) => x.id === courseId);
  const it = c && (c.items || []).find((i) => i.id === itemId);
  if (!it) return { ok: false, error: 'Lesson not found.' };
  it.transcript = { text: parsed.text, source: 'paste', date: localTodayKey(), segments: parsed.segments || [] };
  if (store) store.upsertTranscript(c.id, it.id, it.transcript);
  return { ok: true, text: parsed.text, words: parsed.words, segments: it.transcript.segments };
});

ipcMain.handle('extract-pdf-text', async (_e, courseId, itemId) => {
  const c = data.courses.find((x) => x.id === courseId);
  const it = c && (c.items || []).find((i) => i.id === itemId);
  if (!it || !it.path) return { ok: false, error: 'PDF lesson not found.' };
  if (!isAllowedLocalPath(it.path, data, { allowExecutables: false })) {
    return { ok: false, error: 'Blocked PDF path outside registered courses.' };
  }
  const res = await extractPdfText(it.path);
  if (!res.ok) return res;
  it.transcript = {
    text: res.text,
    source: 'pdf',
    date: localTodayKey(),
    fileName: it.fileName || path.basename(it.path),
    segments: [],
  };
  if (store) store.upsertTranscript(c.id, it.id, it.transcript);
  return { ok: true, text: res.text, numPages: res.numPages, words: res.words };
});

ipcMain.handle('export-course-markdown', async (_e, courseId) => {
  const c = data.courses.find((x) => x.id === courseId);
  if (!c) return { ok: false, error: 'Course not found.' };
  const pick = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose folder for Obsidian / Markdown export',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (pick.canceled || !pick.filePaths[0]) return { ok: false, canceled: true };
  try {
    return exportCourseToObsidianVault(pick.filePaths[0], c, {
      notes: data.notes || [],
      terms: data.terms || [],
      commands: data.commands || [],
    });
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('export-flashcards-anki', async (_e, format = 'apkg') => {
  const cards = data.flashcards || [];
  if (!cards.length) return { ok: false, error: 'No flashcards to export yet.' };
  const fmt = format === 'csv' ? 'csv' : 'apkg';
  const saveDlg = await dialog.showSaveDialog(mainWindow, {
    title: fmt === 'csv' ? 'Export flashcards to CSV' : 'Export flashcards to Anki (.apkg)',
    defaultPath: path.join(app.getPath('documents'), `revisit-flashcards.${fmt}`),
    filters: fmt === 'csv'
      ? [{ name: 'CSV', extensions: ['csv'] }]
      : [{ name: 'Anki Deck Package', extensions: ['apkg'] }],
  });
  if (saveDlg.canceled || !saveDlg.filePath) return { ok: false, canceled: true };
  try {
    const outPath = saveDlg.filePath;
    const tmpPath = outPath + '.tmp-' + process.pid;
    if (fmt === 'csv') {
      fs.writeFileSync(tmpPath, buildAnkiCsv(cards, data.courses || []), 'utf8');
    } else {
      const buf = buildAnkiApkgBuffer(cards, 'Revisit Flashcards', app.getPath('temp'));
      fs.writeFileSync(tmpPath, buf);
    }
    fs.renameSync(tmpPath, outPath);
    return { ok: true, path: outPath, count: cards.length, format: fmt };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

// ---- Phase 9: Pomodoro stats, Roadmap JSON Presets & Auto-Updater ----
ipcMain.handle('record-pomodoro-session', (_e, minutes = 25) => {
  const res = store.recordStudyMinutes(minutes, localDateKey());
  if (res && res.stats) data.stats = res.stats;
  return { ok: true, stats: data.stats };
});

ipcMain.handle('export-roadmap-preset', async (_e, presetId) => {
  const rm = computeRoadmap();
  const saveDlg = await dialog.showSaveDialog(mainWindow, {
    title: 'Export Roadmap Preset (JSON)',
    defaultPath: path.join(app.getPath('documents'), `revisit-roadmap-${sanitizeFileName(presetId || rm.preset || 'custom')}.json`),
    filters: [{ name: 'Roadmap JSON', extensions: ['json'] }],
  });
  if (saveDlg.canceled || !saveDlg.filePath) return { ok: false, canceled: true };
  try {
    const stages = (data.settings && Array.isArray(data.settings.roadmapStages) && data.settings.roadmapStages.length)
      ? data.settings.roadmapStages
      : getPresetStages(presetId || rm.preset);
    fs.writeFileSync(saveDlg.filePath, JSON.stringify({ name: presetId || rm.preset, stages }, null, 2), 'utf8');
    return { ok: true, path: saveDlg.filePath };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('import-roadmap-preset', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Import Roadmap JSON Preset',
    properties: ['openFile'],
    filters: [{ name: 'Roadmap JSON', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
  try {
    const parsed = parsePresetJson(fs.readFileSync(r.filePaths[0], 'utf8'));
    if (!parsed.ok) return parsed;
    data.settings.roadmapStages = parsed.stages;
    if (store) store.saveSettings(data.settings);
    return { ok: true, settings: getRendererState().settings, _roadmap: computeRoadmap(), count: parsed.stages.length };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('get-app-info', () => ({ ok: true, version: app.getVersion(), packaged: app.isPackaged }));

ipcMain.handle('check-updates', async () => {
  if (!app.isPackaged) {
    return { ok: true, packaged: false, version: app.getVersion(), message: 'Running unpackaged build — packaged NSIS releases check GitHub Releases via electron-updater.' };
  }
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = false;
    const info = await autoUpdater.checkForUpdates();
    const nextVer = info && info.updateInfo && info.updateInfo.version;
    return {
      ok: true,
      packaged: true,
      version: app.getVersion(),
      available: !!(nextVer && nextVer !== app.getVersion()),
      nextVersion: nextVer || app.getVersion(),
      message: nextVer && nextVer !== app.getVersion() ? `Update ${nextVer} is available!` : `You are on the latest version (${app.getVersion()}).`,
    };
  } catch (err) {
    return { ok: false, error: 'Updater check skipped: ' + String((err && err.message) || err) };
  }
});

// Quiz generation: AI when a key is set, offline cloze questions otherwise.
ipcMain.handle('generate-quiz', async (_e, courseId) => {
  const c = data.courses.find((x) => x.id === courseId);
  if (!c) return { ok: false, error: 'Course not found.' };
  const notesText = (data.notes || []).filter((n) => n.courseId === courseId).map((n) => n.text).join('\n');
  const transcriptText = (c.items || []).map((i) => (i.transcript && i.transcript.text) || '').filter(Boolean).join('\n');
  const termText = (data.terms || []).filter((t) => t.brief && t.brief.definition).map((t) => t.name + ': ' + t.brief.definition).join('\n');
  const sourceText = [notesText, transcriptText, termText].filter(Boolean).join('\n');
  if (sourceText.trim().length < 100) return { ok: false, error: 'Not enough material yet — write a few notes or add a transcript first, then generate a quiz.' };
  let questions = [];
  let source = 'offline';
  const ai = data.settings.ai || {};
  if (aiConfigured(ai)) {
    try {
      const raw = await aiText(ai, 'Write 5 multiple-choice quiz questions (JSON array only, no markdown fences) from this study material. Each item: {"question":"...","choices":["a","b","c","d"],"answer":"exact correct choice","topic":"short topic","explanation":"one sentence"}. Material:\n\n' + sourceText.slice(0, 9000));
      const m = raw.match(/\[[\s\S]*\]/);
      const parsed = m ? JSON.parse(m[0]) : [];
      if (Array.isArray(parsed) && parsed.length) {
        questions = parsed.filter((q) => q && q.question && Array.isArray(q.choices) && q.choices.length >= 3 && q.answer).map((q, i) => ({ id: 'q-' + i, type: 'mcq', topic: q.topic || 'General', question: q.question, choices: q.choices, answer: q.answer, explanation: q.explanation || '' }));
        source = 'ai';
      }
    } catch (_) { /* fall through to offline */ }
  }
  if (!questions.length) questions = generateOfflineQuiz(sourceText, c.name, 5);
  if (!questions.length) return { ok: false, error: 'Could not build questions from this material — add more notes first.' };
  const quiz = { id: 'quiz-' + Date.now().toString(36), courseId, title: 'Quiz — ' + c.name, createdAt: new Date().toISOString(), source, questions };
  data.quizzes = (data.quizzes || []).filter((q) => q.courseId !== courseId);
  data.quizzes.push(quiz);
  saveData();
  return { ok: true, quiz };
});

// Interview questions: curated bank, AI generation, or a user PDF (pasted text).
ipcMain.handle('get-interview-bank', () => ({ ok: true, bank: INTERVIEW_BANK }));
ipcMain.handle('generate-interview', async (_e, topic, pastedText) => {
  const ai = data.settings.ai || {};
  const oldConf = new Map((data.interview || []).map((q) => [q.question, q.confidence]));
  const bank = (INTERVIEW_BANK[topic] || []).map((q, i) => ({ id: 'iv-bank-' + topic + '-' + i, question: q.q, answer: q.a, topic, source: 'bank', confidence: oldConf.get(q.q) ?? null, courseId: null, createdAt: new Date().toISOString() }));
  let generated = [];
  if (pastedText && pastedText.trim().length > 100 && aiConfigured(ai)) {
    try {
      const raw = await aiText(ai, 'Write 5 interview questions with model answers (JSON array only, no markdown fences) from this material about ' + topic + '. Each item: {"question":"...","answer":"short model answer"}. Material:\n\n' + String(pastedText).slice(0, 9000));
      const m = raw.match(/\[[\s\S]*\]/);
      const parsed = m ? JSON.parse(m[0]) : [];
      generated = (Array.isArray(parsed) ? parsed : []).filter((q) => q && q.question && q.answer).map((q, i) => ({ id: 'iv-ai-' + Date.now().toString(36) + '-' + i, question: q.question, answer: q.answer, topic, source: pastedText ? 'pdf' : 'ai', confidence: oldConf.get(q.question) ?? null, courseId: null, createdAt: new Date().toISOString() }));
    } catch (_) { /* bank still returned below */ }
  } else if (pastedText && pastedText.trim().length > 100) {
    return { ok: true, bank, generated: [], note: 'No AI key configured, so no questions were generated from your pasted text — the curated bank below is ready to use. Add a key in Settings to generate from a PDF.' };
  }
  const all = [...generated, ...bank.filter((b) => !generated.some((g) => g.question === b.question))];
  data.interview = (data.interview || []).filter((q) => !(q.topic === topic && q.source === 'bank'));
  for (const q of all) {
    const existing = data.interview.find((x) => x.question === q.question);
    if (!existing) data.interview.push(q);
    else if (existing.confidence == null && q.confidence != null) existing.confidence = q.confidence;
  }
  saveData();
  return { ok: true, bank, generated, note: generated.length ? 'Generated ' + generated.length + ' questions from your text with AI.' : null };
});

// Capture inbox: read the plain-text inbox file (in the backup/Drive folder).
ipcMain.handle('read-capture-inbox', async () => {
  const file = data.settings.captureInboxFile;
  if (!file) return { ok: false, error: 'no-file', hint: 'No inbox file chosen yet. In Settings → Capture inbox, pick (or create) a file like revisit-capture.txt inside your Google Drive folder.' };
  if (!fs.existsSync(file)) return { ok: false, error: 'File not found: ' + file + ' — create it in the Drive app on your phone, or pick the right file in Settings.' };
  try {
    const parsed = parseInboxLines(fs.readFileSync(file, 'utf8'));
    let added = 0;
    data.captureInbox = data.captureInbox || [];
    for (const p of parsed) {
      if (!data.captureInbox.some((x) => x.text === p.text && x.kind === p.kind)) {
        const capItem = { id: 'cap-' + Date.now().toString(36) + '-' + added, text: p.text, kind: p.kind, title: p.title, status: 'pending', source: 'file', createdAt: new Date().toISOString() };
        data.captureInbox.push(capItem);
        if (store) store.addCaptureItem(capItem);
        added++;
      }
    }
    return { ok: true, added, total: parsed.length };
  } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});
ipcMain.handle('pick-capture-file', async () => {
  const r = await dialog.showOpenDialog(mainWindow, { properties: ['openFile', 'createDirectory'], filters: [{ name: 'Text file', extensions: ['txt'] }] });
  if (r.canceled) return { ok: false, canceled: true };
  data.settings.captureInboxFile = r.filePaths[0]; saveData();
  return { ok: true, path: r.filePaths[0] };
});
ipcMain.handle('create-capture-file', async () => {
  const folder = data.settings.backupFolder || app.getPath('documents');
  try {
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, 'revisit-capture.txt');
    if (!fs.existsSync(file)) fs.writeFileSync(file, '# Revisit capture inbox — add one item per line from your phone (Drive app).\n# term: ArgoCD\n# https://www.youtube.com/watch?v=...\n# note: Jenkins pipelines run in stages\n', 'utf8');
    data.settings.captureInboxFile = file; saveData();
    return { ok: true, path: file };
  } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});

// ---- AI (main process, keys from user Settings or local Ollama/LM Studio) ----
async function callOpenAICompatible(ai, messages, maxTokens = 1200, signal = null) {
  const { baseUrl, model, apiKey } = resolveOpenAIEndpoint(ai);
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
  const res = await fetch(baseUrl + '/chat/completions', {
    method: 'POST',
    headers,
    body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.3 }),
    signal: signal || AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(extractProviderError(res.status, await res.text(), ai.provider || 'OpenAI-compatible'));
  const j = await res.json();
  return (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
}
async function callGemini(ai, prompt, signal = null) {
  const model = ai.model || 'gemini-2.0-flash';
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': ai.geminiKey },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    signal: signal || AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(extractProviderError(res.status, await res.text(), 'Gemini'));
  const j = await res.json();
  return (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts || []).map((p) => p.text || '').join('\n');
}
async function callAnthropic(ai, prompt, signal = null) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': ai.anthropicKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: ai.model || 'claude-sonnet-4-20250514', max_tokens: 1200, messages: [{ role: 'user', content: prompt }] }),
    signal: signal || AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(extractProviderError(res.status, await res.text(), 'Anthropic'));
  const j = await res.json();
  return (j.content || []).map((c) => c.text || '').join('\n');
}
function aiConfigured(ai) {
  return isAiConfigured(ai);
}
async function aiText(ai, prompt) {
  if (!aiConfigured(ai)) throw new Error('No AI key configured. Add one in Settings, select Ollama/LM Studio, or use offline mode.');
  if (ai.provider === 'gemini') return callGemini(ai, prompt);
  if (ai.provider === 'anthropic') return callAnthropic(ai, prompt);
  return callOpenAICompatible(ai, [{ role: 'user', content: prompt }]);
}

ipcMain.handle('ai-summarize', async (_e, text) => {
  const ai = data.settings.ai || {};
  const src = String(text || '').trim();
  const bilingualInstruction = 'Summarise the following in BOTH Arabic and English. Short bullet lines only, max 8 bullets per language. Put the Arabic section first under "العربية:" then English under "English:".\n\n';
  try {
    if (aiConfigured(ai) && src.length > 9000) {
      const chunks = splitTextForMapReduce(src, 8000, 350).slice(0, 10);
      const partials = [];
      for (let i = 0; i < chunks.length; i++) {
        const p = await aiText(ai, `Extract the key technical facts, commands, and takeaways from part ${i + 1} of ${chunks.length} as concise bullet points:\n\n` + chunks[i]);
        if (p && p.trim()) partials.push(p.trim());
      }
      const combined = partials.join('\n\n').slice(0, 12000);
      const out = await aiText(ai, bilingualInstruction + combined);
      return { ok: true, summary: out, mode: 'ai-map-reduce', chunks: chunks.length };
    }
    const out = await aiText(ai, bilingualInstruction + src.slice(0, 12000));
    return { ok: true, summary: out, mode: 'ai' };
  } catch (err) {
    const lines = offlineSummary(text, 6);
    return { ok: false, error: String(err && err.message || err), offline: lines, mode: 'offline', hint: 'Offline summary — add an AI key or Ollama/LM Studio in Settings for a full bilingual AI summary.' };
  }
});
ipcMain.handle('ai-term-brief', async (_e, termName) => {
  const ai = data.settings.ai || {};
  const prompt = `Explain the technical term "${termName}" as JSON only, no markdown fences: {"definition":"one simple sentence","usedFor":"what it is used for","example":"a short real example","whenToLearn":"when someone should learn it","whereToLearn":"where to learn it from (official docs / well-known course)"}. Keep every value short.`;
  try {
    const raw = await aiText(ai, prompt);
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('AI did not return JSON.');
    return { ok: true, brief: JSON.parse(m[0]), mode: 'ai' };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err), mode: 'offline', hint: 'No AI key configured. Fill the brief in manually, or add a key / Ollama in Settings.' };
  }
});
ipcMain.handle('ai-chat', async (_e, messages) => {
  const ai = data.settings.ai || {};
  try {
    let out;
    if (ai.provider === 'gemini') out = await callGemini(ai, messages.map((m) => m.role + ': ' + m.content).join('\n'));
    else if (ai.provider === 'anthropic') out = await callAnthropic(ai, messages.map((m) => m.content).join('\n'));
    else out = await callOpenAICompatible(ai, messages);
    return { ok: true, reply: out };
  } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});

let activeChatTask = null;
function sendAiChatEvent(payload) {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('ai-chat-event', payload);
    }
  } catch (_) {}
}

ipcMain.handle('ai-chat-stop', () => {
  if (!activeChatTask) return { ok: true, active: false };
  activeChatTask.stopped = true;
  try { activeChatTask.controller.abort(); } catch (_) {}
  return { ok: true, active: true };
});

ipcMain.handle('ai-chat-stream', async (_e, payload) => {
  const req = payload || {};
  const requestId = String(req.requestId || Date.now());
  const messages = Array.isArray(req.messages) ? req.messages : [];
  const courseId = req.courseId || null;
  const lastUser = [...messages].reverse().find((m) => m && m.role === 'user');
  const query = String((lastUser && lastUser.content) || '').trim();

  if (activeChatTask) {
    activeChatTask.stopped = true;
    try { activeChatTask.controller.abort(); } catch (_) {}
  }

  const citations = retrieveCourseContext({ query, data, store, courseId, maxCitations: 5 });
  sendAiChatEvent({ requestId, type: 'citations', citations });

  const ai = data.settings.ai || {};
  if (!aiConfigured(ai)) {
    const reply = formatOfflineRagReply(query, citations);
    sendAiChatEvent({ requestId, type: 'delta', text: reply });
    sendAiChatEvent({ requestId, type: 'done', mode: 'offline', reply, citations });
    return { ok: true, mode: 'offline', reply, citations };
  }

  const ragMessages = buildRagMessages(messages, query, citations);
  const controller = new AbortController();
  const timeoutTimer = setTimeout(() => { try { controller.abort(); } catch (_) {} }, 60000);
  const task = { requestId, controller, stopped: false };
  activeChatTask = task;

  let fullReply = '';
  try {
    let url = '';
    let headers = { 'Content-Type': 'application/json' };
    let bodyObj = {};
    const provider = ai.provider || 'openai-compatible';

    if (provider === 'gemini') {
      const model = ai.model || 'gemini-2.0-flash';
      url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
      headers['x-goog-api-key'] = ai.geminiKey;
      const sys = ragMessages[0].content;
      const contents = ragMessages.slice(1).map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));
      bodyObj = { systemInstruction: { parts: [{ text: sys }] }, contents };
    } else if (provider === 'anthropic') {
      url = 'https://api.anthropic.com/v1/messages';
      headers['x-api-key'] = ai.anthropicKey;
      headers['anthropic-version'] = '2023-06-01';
      bodyObj = {
        model: ai.model || 'claude-sonnet-4-20250514',
        max_tokens: 1400,
        stream: true,
        system: ragMessages[0].content,
        messages: ragMessages.slice(1),
      };
    } else {
      const ep = resolveOpenAIEndpoint(ai);
      url = ep.baseUrl + '/chat/completions';
      if (ep.apiKey) headers.Authorization = 'Bearer ' + ep.apiKey;
      bodyObj = { model: ep.model, messages: ragMessages, max_tokens: 1400, temperature: 0.3, stream: true };
    }

    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(bodyObj), signal: controller.signal });
    if (!res.ok) {
      throw new Error(extractProviderError(res.status, await res.text(), provider));
    }

    const ctype = String(res.headers.get('content-type') || '').toLowerCase();
    if (!ctype.includes('text/event-stream') || !res.body || typeof res.body.getReader !== 'function') {
      const rawText = await res.text();
      let reply = rawText;
      try {
        const j = JSON.parse(rawText);
        if (provider === 'gemini') reply = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts || []).map((p) => p.text || '').join('\n');
        else if (provider === 'anthropic') reply = (j.content || []).map((c) => c.text || '').join('\n');
        else reply = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || rawText;
      } catch (_) {}
      fullReply = String(reply || '');
      if (fullReply) sendAiChatEvent({ requestId, type: 'delta', text: fullReply });
      sendAiChatEvent({ requestId, type: 'done', mode: 'ai', reply: fullReply, citations });
      return { ok: true, mode: 'ai', reply: fullReply, citations };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
      const parsed = parseSseBuffer(sseBuf, provider);
      sseBuf = parsed.rest;
      for (const delta of parsed.deltas) {
        fullReply += delta;
        sendAiChatEvent({ requestId, type: 'delta', text: delta });
      }
      if (parsed.done) break;
    }
    if (sseBuf.trim()) {
      const tail = parseSseBuffer(sseBuf + '\n', provider);
      for (const delta of tail.deltas) {
        fullReply += delta;
        sendAiChatEvent({ requestId, type: 'delta', text: delta });
      }
    }
    sendAiChatEvent({ requestId, type: 'done', mode: 'ai', reply: fullReply, citations });
    return { ok: true, mode: 'ai', reply: fullReply, citations };
  } catch (err) {
    const msg = task.stopped ? 'Stopped by user.' : String(err && err.message || err);
    if (task.stopped) {
      sendAiChatEvent({ requestId, type: 'done', mode: 'stopped', reply: fullReply, citations, stopped: true });
      return { ok: true, stopped: true, reply: fullReply, citations };
    }
    sendAiChatEvent({ requestId, type: 'error', error: msg, citations });
    return { ok: false, error: msg, citations };
  } finally {
    clearTimeout(timeoutTimer);
    if (activeChatTask === task) activeChatTask = null;
  }
});
ipcMain.handle('offline-summary', (_e, text) => ({ ok: true, lines: offlineSummary(text, 6) }));
