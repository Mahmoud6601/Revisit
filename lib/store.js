// SQLite + FTS5 storage engine for Revisit (uses built-in node:sqlite in Node 22+ / Electron 38).
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { encryptAiKeysForStorage, decryptAiKeysInPlace } = require('./security');
const { localDateKey } = require('./sm2');

function parseJson(raw, fallback) {
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch (_) { return fallback; }
}

function calcStreak(minutesPerDay, goalMinutes = 30, todayKey = '') {
  const days = minutesPerDay || {};
  const threshold = Math.max(1, Number(goalMinutes) || 30) * 60;
  let streak = 0;
  const d = todayKey ? new Date(String(todayKey) + 'T12:00:00') : new Date();
  if (Number.isNaN(d.getTime())) return 0;
  // A streak remains current during today's unfinished day.
  if ((days[localDateKey(d)] || 0) < threshold) d.setDate(d.getDate() - 1);
  while ((days[localDateKey(d)] || 0) >= threshold) {
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

class RevisitStore {
  constructor(dbPath, opts = {}) {
    this.dbPath = dbPath;
    this.cryptoAdapter = opts.cryptoAdapter || null;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
    `);
    this._initSchema();
  }

  _initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS courses (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        root_path TEXT NOT NULL,
        name_locked INTEGER DEFAULT 0,
        missing INTEGER DEFAULT 0,
        online_links_json TEXT NOT NULL DEFAULT '[]',
        sort_order INTEGER DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS lessons (
        id TEXT PRIMARY KEY,
        course_id TEXT NOT NULL,
        day TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        path TEXT,
        url TEXT,
        file_name TEXT,
        size INTEGER DEFAULT 0,
        duration INTEGER DEFAULT 0,
        position_sec INTEGER DEFAULT 0,
        completed INTEGER DEFAULT 0,
        last_opened_at TEXT,
        pdf_page INTEGER DEFAULT 1,
        sort_order INTEGER DEFAULT 0,
        FOREIGN KEY(course_id) REFERENCES courses(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS transcripts (
        lesson_id TEXT PRIMARY KEY,
        course_id TEXT NOT NULL,
        text TEXT NOT NULL,
        source TEXT,
        date TEXT,
        file_name TEXT,
        segments_json TEXT NOT NULL DEFAULT '[]',
        FOREIGN KEY(lesson_id) REFERENCES lessons(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        course_id TEXT,
        item_id TEXT,
        timestamp_sec INTEGER DEFAULT 0,
        text TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        links_json TEXT NOT NULL DEFAULT '[]',
        images_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT
      );
      CREATE TABLE IF NOT EXISTS terms (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        brief_json TEXT NOT NULL DEFAULT '{}',
        muse_answer TEXT,
        status TEXT NOT NULL DEFAULT 'new',
        created_at TEXT,
        last_reviewed_at TEXT
      );
      CREATE TABLE IF NOT EXISTS watch_later (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        url TEXT,
        path TEXT,
        kind TEXT DEFAULT 'link',
        category TEXT DEFAULT 'General',
        added_at TEXT
      );
      CREATE TABLE IF NOT EXISTS flashcards (
        id TEXT PRIMARY KEY,
        front TEXT NOT NULL,
        back TEXT NOT NULL,
        source TEXT,
        course_id TEXT,
        known INTEGER DEFAULT 0,
        ease REAL DEFAULT 2.5,
        interval INTEGER DEFAULT 0,
        repetitions INTEGER DEFAULT 0,
        stability REAL DEFAULT 0,
        difficulty REAL DEFAULT 5,
        lapses INTEGER DEFAULT 0,
        due TEXT,
        last_reviewed TEXT,
        created_at TEXT
      );
      CREATE TABLE IF NOT EXISTS ask_muse (
        id TEXT PRIMARY KEY,
        question TEXT,
        context_label TEXT,
        prompt TEXT,
        answer TEXT,
        status TEXT DEFAULT 'waiting',
        course_id TEXT,
        item_id TEXT,
        term_id TEXT,
        created_at TEXT,
        saved_note_id TEXT
      );
      CREATE TABLE IF NOT EXISTS quizzes (
        id TEXT PRIMARY KEY,
        course_id TEXT,
        title TEXT,
        created_at TEXT,
        source TEXT,
        questions_json TEXT NOT NULL DEFAULT '[]'
      );
      CREATE TABLE IF NOT EXISTS quiz_attempts (
        id TEXT PRIMARY KEY,
        quiz_id TEXT,
        course_id TEXT,
        title TEXT,
        score INTEGER,
        total INTEGER,
        weak_topics_json TEXT NOT NULL DEFAULT '[]',
        date TEXT,
        answers_json TEXT NOT NULL DEFAULT '[]'
      );
      CREATE TABLE IF NOT EXISTS commands (
        id TEXT PRIMARY KEY,
        command TEXT NOT NULL,
        description TEXT DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        source_course_id TEXT,
        source_item_id TEXT,
        source_note_id TEXT,
        created_at TEXT
      );
      CREATE TABLE IF NOT EXISTS interview (
        id TEXT PRIMARY KEY,
        question TEXT NOT NULL,
        answer TEXT NOT NULL,
        topic TEXT,
        source TEXT,
        confidence TEXT,
        course_id TEXT,
        created_at TEXT
      );
      CREATE TABLE IF NOT EXISTS capture_inbox (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        kind TEXT DEFAULT 'term',
        title TEXT,
        status TEXT DEFAULT 'pending',
        source TEXT,
        created_at TEXT
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
        kind UNINDEXED,
        ref_id UNINDEXED,
        course_id UNINDEXED,
        item_id UNINDEXED,
        title,
        body,
        tokenize='unicode61'
      );
    `);
    const trCols = this.db.prepare('PRAGMA table_info(transcripts)').all().map((c) => c.name);
    if (!trCols.includes('segments_json')) {
      this.db.exec("ALTER TABLE transcripts ADD COLUMN segments_json TEXT NOT NULL DEFAULT '[]'");
    }
    const cmdCols = this.db.prepare('PRAGMA table_info(commands)').all().map((c) => c.name);
    if (!cmdCols.includes('source_note_id')) this.db.exec('ALTER TABLE commands ADD COLUMN source_note_id TEXT');
    const fcCols = this.db.prepare('PRAGMA table_info(flashcards)').all().map((c) => c.name);
    if (!fcCols.includes('stability')) this.db.exec('ALTER TABLE flashcards ADD COLUMN stability REAL DEFAULT 0');
    if (!fcCols.includes('difficulty')) this.db.exec('ALTER TABLE flashcards ADD COLUMN difficulty REAL DEFAULT 5');
    if (!fcCols.includes('lapses')) this.db.exec('ALTER TABLE flashcards ADD COLUMN lapses INTEGER DEFAULT 0');
  }

  _runTx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const res = fn();
      this.db.exec('COMMIT');
      return res;
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }
  }

  _getKv(key, fallback = null) {
    const row = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key);
    return row ? parseJson(row.value, fallback) : fallback;
  }

  _setKv(key, value) {
    this.db.prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)').run(key, JSON.stringify(value));
  }

  migrateFromLegacyJson(legacyJsonPath, defaultDataFn) {
    const already = this._getKv('migrated_v1', null);
    const courseCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM courses').get().cnt;
    if (already || courseCount > 0) return { migrated: false };
    if (!legacyJsonPath || !fs.existsSync(legacyJsonPath)) {
      this._setKv('migrated_v1', 1);
      return { migrated: false };
    }
    let parsed = null;
    let restoredFromBackup = false;
    try {
      parsed = JSON.parse(fs.readFileSync(legacyJsonPath, 'utf8'));
    } catch (_) {
      const bak = legacyJsonPath + '.bak';
      if (fs.existsSync(bak)) {
        try {
          parsed = JSON.parse(fs.readFileSync(bak, 'utf8'));
          restoredFromBackup = true;
        } catch (__) { /* fall through */ }
      }
    }
    if (!parsed || typeof parsed !== 'object') {
      this._setKv('migrated_v1', 1);
      return { migrated: false };
    }
    const base = defaultDataFn();
    const merged = { ...base, ...parsed };
    merged.settings = { ...base.settings, ...(parsed.settings || {}) };
    merged.settings.ai = { ...base.settings.ai, ...((parsed.settings || {}).ai || {}) };
    merged.stats = { ...base.stats, ...(parsed.stats || {}) };
    decryptAiKeysInPlace(merged, this.cryptoAdapter);
    this.saveFullSnapshot(merged);
    this._setKv('migrated_v1', 1);
    try {
      const preBak = legacyJsonPath + '.pre-sqlite.bak';
      if (!fs.existsSync(preBak)) fs.copyFileSync(legacyJsonPath, preBak);
    } catch (_) { /* best effort */ }
    return { migrated: true, restoredFromBackup };
  }

  loadAll(defaultDataFn) {
    const data = defaultDataFn();
    const savedSettings = this._getKv('settings', null);
    if (savedSettings && typeof savedSettings === 'object') {
      data.settings = { ...data.settings, ...savedSettings };
      data.settings.ai = { ...data.settings.ai, ...(savedSettings.ai || {}) };
      data.settings.whisper = { ...(data.settings.whisper || {}), ...(savedSettings.whisper || {}) };
    }
    const savedStats = this._getKv('stats', null);
    if (savedStats && typeof savedStats === 'object') {
      data.stats = { ...data.stats, ...savedStats };
      data.stats.minutesPerDay = { ...(data.stats.minutesPerDay || {}), ...(savedStats.minutesPerDay || {}) };
      data.stats.reviewsPerDay = { ...(data.stats.reviewsPerDay || {}), ...(savedStats.reviewsPerDay || {}) };
    }
    decryptAiKeysInPlace(data, this.cryptoAdapter);

    const courseRows = this.db.prepare('SELECT * FROM courses ORDER BY sort_order, rowid').all();
    const lessonRows = this.db.prepare('SELECT * FROM lessons ORDER BY sort_order, rowid').all();
    const trRows = this.db.prepare('SELECT * FROM transcripts').all();
    const trMap = new Map();
    for (const t of trRows) {
      const segs = parseJson(t.segments_json, []);
      trMap.set(t.lesson_id, {
        text: t.text,
        source: t.source || 'import',
        date: t.date || '',
        ...(t.file_name ? { fileName: t.file_name } : {}),
        segments: Array.isArray(segs) ? segs : [],
      });
    }
    const lessonsByCourse = new Map();
    for (const l of lessonRows) {
      const item = {
        id: l.id,
        day: l.day,
        title: l.title,
        kind: l.kind,
        duration: l.duration || 0,
        positionSec: l.position_sec || 0,
        completed: !!l.completed,
        lastOpenedAt: l.last_opened_at || null,
        pdfPage: l.pdf_page || 1,
        transcript: trMap.get(l.id) || null,
      };
      if (l.path != null) item.path = l.path;
      if (l.url != null) item.url = l.url;
      if (l.file_name != null) item.fileName = l.file_name;
      if (l.size) item.size = l.size;
      if (!lessonsByCourse.has(l.course_id)) lessonsByCourse.set(l.course_id, []);
      lessonsByCourse.get(l.course_id).push(item);
    }

    data.courses = courseRows.map((c) => ({
      id: c.id,
      name: c.name,
      rootPath: c.root_path,
      ...(c.name_locked ? { nameLocked: true } : {}),
      missing: !!c.missing,
      onlineLinks: parseJson(c.online_links_json, []),
      items: lessonsByCourse.get(c.id) || [],
    }));

    data.notes = this.db.prepare('SELECT * FROM notes ORDER BY rowid').all().map((n) => ({
      id: n.id,
      courseId: n.course_id || null,
      itemId: n.item_id || null,
      timestampSec: n.timestamp_sec || 0,
      text: n.text,
      tags: parseJson(n.tags_json, []),
      links: parseJson(n.links_json, []),
      images: parseJson(n.images_json, []),
      createdAt: n.created_at || '',
    }));

    data.terms = this.db.prepare('SELECT * FROM terms ORDER BY rowid').all().map((t) => ({
      id: t.id,
      name: t.name,
      brief: parseJson(t.brief_json, {}),
      ...(t.muse_answer ? { museAnswer: t.muse_answer } : {}),
      status: t.status || 'new',
      createdAt: t.created_at || '',
      lastReviewedAt: t.last_reviewed_at || null,
    }));

    data.watchLater = this.db.prepare('SELECT * FROM watch_later ORDER BY rowid').all().map((w) => ({
      id: w.id,
      title: w.title,
      ...(w.url != null ? { url: w.url } : {}),
      ...(w.path != null ? { path: w.path } : {}),
      kind: w.kind || 'link',
      category: w.category || 'General',
      addedAt: w.added_at || '',
    }));

    data.flashcards = this.db.prepare('SELECT * FROM flashcards ORDER BY rowid').all().map((f) => ({
      id: f.id,
      front: f.front,
      back: f.back,
      source: f.source || 'note',
      courseId: f.course_id || null,
      known: !!f.known,
      ease: typeof f.ease === 'number' ? f.ease : 2.5,
      interval: typeof f.interval === 'number' ? f.interval : 0,
      repetitions: typeof f.repetitions === 'number' ? f.repetitions : 0,
      stability: typeof f.stability === 'number' ? f.stability : (typeof f.interval === 'number' ? f.interval : 0),
      difficulty: typeof f.difficulty === 'number' ? f.difficulty : 5,
      lapses: typeof f.lapses === 'number' ? f.lapses : 0,
      due: f.due || localDateKey(),
      lastReviewed: f.last_reviewed || null,
      createdAt: f.created_at || '',
    }));

    data.askMuse = this.db.prepare('SELECT * FROM ask_muse ORDER BY rowid').all().map((h) => ({
      id: h.id,
      question: h.question || '',
      contextLabel: h.context_label || '',
      prompt: h.prompt || '',
      answer: h.answer || '',
      status: h.status || 'waiting',
      courseId: h.course_id || null,
      itemId: h.item_id || null,
      termId: h.term_id || null,
      createdAt: h.created_at || '',
      savedNoteId: h.saved_note_id || null,
    }));

    data.quizzes = this.db.prepare('SELECT * FROM quizzes ORDER BY rowid').all().map((q) => ({
      id: q.id,
      courseId: q.course_id || null,
      title: q.title || '',
      createdAt: q.created_at || '',
      source: q.source || 'offline',
      questions: parseJson(q.questions_json, []),
    }));

    data.quizAttempts = this.db.prepare('SELECT * FROM quiz_attempts ORDER BY rowid').all().map((a) => ({
      id: a.id,
      quizId: a.quiz_id || null,
      courseId: a.course_id || null,
      title: a.title || '',
      score: a.score || 0,
      total: a.total || 0,
      weakTopics: parseJson(a.weak_topics_json, []),
      date: a.date || '',
      answers: parseJson(a.answers_json, []),
    }));
    const liveQuizIds = new Set((data.quizzes || []).map((q) => q.id));
    data.quizAttempts = data.quizAttempts.filter((a) => !a.quizId || liveQuizIds.has(a.quizId));
    this.db.prepare('DELETE FROM quiz_attempts WHERE quiz_id IS NOT NULL AND quiz_id NOT IN (SELECT id FROM quizzes)').run();

    data.commands = this.db.prepare('SELECT * FROM commands ORDER BY rowid').all().map((c) => ({
      id: c.id,
      command: c.command,
      description: c.description || '',
      tags: parseJson(c.tags_json, []),
      sourceCourseId: c.source_course_id || null,
      sourceItemId: c.source_item_id || null,
      sourceNoteId: c.source_note_id || null,
      createdAt: c.created_at || '',
    }));

    data.interview = this.db.prepare('SELECT * FROM interview ORDER BY rowid').all().map((q) => ({
      id: q.id,
      question: q.question,
      answer: q.answer,
      topic: q.topic || '',
      source: q.source || 'bank',
      confidence: q.confidence || null,
      courseId: q.course_id || null,
      createdAt: q.created_at || '',
    }));

    data.captureInbox = this.db.prepare('SELECT * FROM capture_inbox ORDER BY rowid').all().map((x) => ({
      id: x.id,
      text: x.text,
      kind: x.kind || 'term',
      title: x.title || x.text,
      status: x.status || 'pending',
      source: x.source || '',
      createdAt: x.created_at || '',
    }));

    return data;
  }

  saveFullSnapshot(data) {
    const d = data || {};
    this._runTx(() => {
      const settingsToPersist = {
        ...(d.settings || {}),
        ai: encryptAiKeysForStorage(d, this.cryptoAdapter),
      };
      this._setKv('settings', settingsToPersist);
      this._setKv('stats', d.stats || { minutesPerDay: {}, streak: 0, lastActiveDate: '' });

      this.db.exec(`
        DELETE FROM transcripts;
        DELETE FROM lessons;
        DELETE FROM courses;
        DELETE FROM notes;
        DELETE FROM terms;
        DELETE FROM watch_later;
        DELETE FROM flashcards;
        DELETE FROM ask_muse;
        DELETE FROM quizzes;
        DELETE FROM quiz_attempts;
        DELETE FROM commands;
        DELETE FROM interview;
        DELETE FROM capture_inbox;
      `);

      const insCourse = this.db.prepare('INSERT INTO courses (id, name, root_path, name_locked, missing, online_links_json, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)');
      const insLesson = this.db.prepare('INSERT INTO lessons (id, course_id, day, title, kind, path, url, file_name, size, duration, position_sec, completed, last_opened_at, pdf_page, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      const insTr = this.db.prepare('INSERT INTO transcripts (lesson_id, course_id, text, source, date, file_name, segments_json) VALUES (?, ?, ?, ?, ?, ?, ?)');

      (d.courses || []).forEach((c, ci) => {
        insCourse.run(c.id, c.name || '', c.rootPath || '', c.nameLocked ? 1 : 0, c.missing ? 1 : 0, JSON.stringify(c.onlineLinks || []), ci);
        (c.items || []).forEach((it, ii) => {
          insLesson.run(it.id, c.id, it.day || 'General', it.title || '', it.kind || 'video', it.path ?? null, it.url ?? null, it.fileName ?? null, it.size || 0, it.duration || 0, it.positionSec || 0, it.completed ? 1 : 0, it.lastOpenedAt || null, it.pdfPage || 1, ii);
          if (it.transcript && it.transcript.text) {
            insTr.run(
              it.id, c.id, it.transcript.text, it.transcript.source || 'import',
              it.transcript.date || '', it.transcript.fileName || null,
              JSON.stringify(Array.isArray(it.transcript.segments) ? it.transcript.segments : [])
            );
          }
        });
      });

      const insNote = this.db.prepare('INSERT INTO notes (id, course_id, item_id, timestamp_sec, text, tags_json, links_json, images_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const n of d.notes || []) {
        insNote.run(n.id, n.courseId || null, n.itemId || null, n.timestampSec || 0, n.text || '', JSON.stringify(n.tags || []), JSON.stringify(n.links || []), JSON.stringify(n.images || []), n.createdAt || '');
      }

      const insTerm = this.db.prepare('INSERT INTO terms (id, name, brief_json, muse_answer, status, created_at, last_reviewed_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const t of d.terms || []) {
        insTerm.run(t.id, t.name || '', JSON.stringify(t.brief || {}), t.museAnswer || null, t.status || 'new', t.createdAt || '', t.lastReviewedAt || null);
      }

      const insWl = this.db.prepare('INSERT INTO watch_later (id, title, url, path, kind, category, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const w of d.watchLater || []) {
        insWl.run(w.id, w.title || '', w.url ?? null, w.path ?? null, w.kind || 'link', w.category || 'General', w.addedAt || '');
      }

      const insCard = this.db.prepare('INSERT INTO flashcards (id, front, back, source, course_id, known, ease, interval, repetitions, stability, difficulty, lapses, due, last_reviewed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const f of d.flashcards || []) {
        insCard.run(f.id, f.front || '', f.back || '', f.source || 'note', f.courseId || null, f.known ? 1 : 0, typeof f.ease === 'number' ? f.ease : 2.5, f.interval || 0, f.repetitions || 0, typeof f.stability === 'number' ? f.stability : (f.interval || 0), typeof f.difficulty === 'number' ? f.difficulty : 5, f.lapses || 0, f.due || localDateKey(), f.lastReviewed || null, f.createdAt || '');
      }

      const insMuse = this.db.prepare('INSERT INTO ask_muse (id, question, context_label, prompt, answer, status, course_id, item_id, term_id, created_at, saved_note_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const h of d.askMuse || []) {
        insMuse.run(h.id, h.question || '', h.contextLabel || '', h.prompt || '', h.answer || '', h.status || 'waiting', h.courseId || null, h.itemId || null, h.termId || null, h.createdAt || '', h.savedNoteId || null);
      }

      const insQuiz = this.db.prepare('INSERT INTO quizzes (id, course_id, title, created_at, source, questions_json) VALUES (?, ?, ?, ?, ?, ?)');
      for (const q of d.quizzes || []) {
        insQuiz.run(q.id, q.courseId || null, q.title || '', q.createdAt || '', q.source || 'offline', JSON.stringify(q.questions || []));
      }

      const insQa = this.db.prepare('INSERT INTO quiz_attempts (id, quiz_id, course_id, title, score, total, weak_topics_json, date, answers_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const a of d.quizAttempts || []) {
        insQa.run(a.id, a.quizId || null, a.courseId || null, a.title || '', a.score || 0, a.total || 0, JSON.stringify(a.weakTopics || []), a.date || '', JSON.stringify(a.answers || []));
      }

      const insCmd = this.db.prepare('INSERT INTO commands (id, command, description, tags_json, source_course_id, source_item_id, source_note_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      for (const c of d.commands || []) {
        insCmd.run(c.id, c.command || '', c.description || '', JSON.stringify(c.tags || []), c.sourceCourseId || null, c.sourceItemId || null, c.sourceNoteId || null, c.createdAt || '');
      }

      const insIv = this.db.prepare('INSERT INTO interview (id, question, answer, topic, source, confidence, course_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      for (const q of d.interview || []) {
        insIv.run(q.id, q.question || '', q.answer || '', q.topic || '', q.source || 'bank', q.confidence || null, q.courseId || null, q.createdAt || '');
      }

      const insCap = this.db.prepare('INSERT INTO capture_inbox (id, text, kind, title, status, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const x of d.captureInbox || []) {
        insCap.run(x.id, x.text || '', x.kind || 'term', x.title || x.text || '', x.status || 'pending', x.source || '', x.createdAt || '');
      }

      this._rebuildSearchIndexInTx();
    });
    return { ok: true };
  }

  _rebuildSearchIndexInTx() {
    this.db.exec('DELETE FROM search_fts');
    const ins = this.db.prepare('INSERT INTO search_fts (kind, ref_id, course_id, item_id, title, body) VALUES (?, ?, ?, ?, ?, ?)');

    const lessons = this.db.prepare('SELECT l.id, l.course_id, l.day, l.title, c.name AS course_name FROM lessons l JOIN courses c ON c.id = l.course_id').all();
    for (const l of lessons) {
      ins.run('lesson', l.id, l.course_id, l.id, `${l.course_name} — ${l.title}`, `${l.day} ${l.title} ${l.course_name}`);
    }
    const trs = this.db.prepare('SELECT t.lesson_id, t.course_id, t.text, l.title, c.name AS course_name FROM transcripts t JOIN lessons l ON l.id = t.lesson_id JOIN courses c ON c.id = t.course_id').all();
    for (const t of trs) {
      ins.run('transcript', t.lesson_id, t.course_id, t.lesson_id, `${t.course_name} / ${t.title}`, t.text);
    }
    const notes = this.db.prepare('SELECT id, course_id, item_id, text, tags_json FROM notes').all();
    for (const n of notes) {
      const tags = parseJson(n.tags_json, []).join(' ');
      ins.run('note', n.id, n.course_id || '', n.item_id || '', 'Note', `${n.text} ${tags}`.trim());
    }
    const terms = this.db.prepare('SELECT id, name, brief_json FROM terms').all();
    for (const t of terms) {
      const brief = parseJson(t.brief_json, {});
      const body = [brief.definition, brief.usedFor, brief.example, brief.whenToLearn, brief.whereToLearn].filter(Boolean).join(' ');
      ins.run('term', t.id, '', '', t.name, `${t.name} ${body}`.trim());
    }
    const wl = this.db.prepare('SELECT id, title, url, path, category FROM watch_later').all();
    for (const w of wl) {
      ins.run('watchlater', w.id, '', '', w.title, `${w.title} ${w.url || w.path || ''} ${w.category || ''}`.trim());
    }
    const cmds = this.db.prepare('SELECT id, command, description, tags_json, source_course_id, source_item_id FROM commands').all();
    for (const c of cmds) {
      const tags = parseJson(c.tags_json, []).join(' ');
      ins.run('command', c.id, c.source_course_id || '', c.source_item_id || '', c.command, `${c.command} ${c.description || ''} ${tags}`.trim());
    }
    const askMuse = this.db.prepare('SELECT id, question, answer, context_label, course_id, item_id FROM ask_muse').all();
    for (const a of askMuse) {
      ins.run('askmuse', a.id, a.course_id || '', a.item_id || '', a.question || 'Ask Muse', `${a.question || ''} ${a.answer || ''} ${a.context_label || ''}`.trim());
    }
    const quizzes = this.db.prepare('SELECT id, course_id, title, source, questions_json FROM quizzes').all();
    for (const q of quizzes) {
      ins.run('quiz', q.id, q.course_id || '', '', q.title || 'Quiz', `${q.title || ''} ${q.source || ''} ${q.questions_json || ''}`.trim());
    }
    const attempts = this.db.prepare('SELECT id, quiz_id, course_id, title, score, total, weak_topics_json FROM quiz_attempts').all();
    for (const a of attempts) {
      ins.run('quizAttempt', a.id, a.course_id || '', '', a.title || 'Quiz attempt', `${a.title || ''} ${a.score || 0}/${a.total || 0} ${a.weak_topics_json || ''}`.trim());
    }
    const interview = this.db.prepare('SELECT id, question, answer, topic, source, course_id FROM interview').all();
    for (const q of interview) {
      ins.run('interview', q.id, q.course_id || '', '', q.question || 'Interview question', `${q.question || ''} ${q.answer || ''} ${q.topic || ''} ${q.source || ''}`.trim());
    }
    const captures = this.db.prepare('SELECT id, text, kind, title, status, source FROM capture_inbox').all();
    for (const x of captures) {
      ins.run('capture', x.id, '', '', x.title || x.text || 'Capture', `${x.text || ''} ${x.kind || ''} ${x.status || ''} ${x.source || ''}`.trim());
    }
  }

  _upsertSearchDoc(kind, refId, courseId, itemId, title, body) {
    this.db.prepare('DELETE FROM search_fts WHERE kind = ? AND ref_id = ?').run(kind, refId);
    this.db.prepare('INSERT INTO search_fts (kind, ref_id, course_id, item_id, title, body) VALUES (?, ?, ?, ?, ?, ?)').run(kind, refId, courseId || '', itemId || '', title || '', body || '');
  }

  _deleteSearchDoc(kind, refId) {
    this.db.prepare('DELETE FROM search_fts WHERE kind = ? AND ref_id = ?').run(kind, refId);
  }

  // ---- Granular mutations ----
  updateLessonProgress({ courseId, itemId, positionSec, duration, completed, lastOpenedAt, pdfPage, watchDeltaSec, todayKey }) {
    return this._runTx(() => {
      if (itemId && courseId) {
        const sets = [];
        const params = [];
        if (typeof positionSec === 'number') { sets.push('position_sec = ?'); params.push(Math.max(0, Math.floor(positionSec))); }
        if (typeof duration === 'number' && duration > 0) { sets.push('duration = ?'); params.push(Math.floor(duration)); }
        if (typeof completed === 'boolean') { sets.push('completed = ?'); params.push(completed ? 1 : 0); }
        if (lastOpenedAt) { sets.push('last_opened_at = ?'); params.push(lastOpenedAt); }
        if (typeof pdfPage === 'number' && pdfPage >= 1) { sets.push('pdf_page = ?'); params.push(Math.floor(pdfPage)); }
        if (sets.length) {
          params.push(itemId, courseId);
          this.db.prepare(`UPDATE lessons SET ${sets.join(', ')} WHERE id = ? AND course_id = ?`).run(...params);
        }
      }
      const stats = this._getKv('stats', { minutesPerDay: {}, streak: 0, lastActiveDate: '' });
      if (typeof watchDeltaSec === 'number' && watchDeltaSec > 0) {
        const key = todayKey || localDateKey();
        stats.minutesPerDay = stats.minutesPerDay || {};
        stats.minutesPerDay[key] = (stats.minutesPerDay[key] || 0) + watchDeltaSec;
        const settings = this._getKv('settings', {});
        stats.streak = calcStreak(stats.minutesPerDay, settings.goalMinutesPerDay, key);
        stats.lastActiveDate = key;
        this._setKv('stats', stats);
      }
      return { ok: true, stats };
    });
  }

  recordStudyMinutes(minutes, todayKey) {
    return this._runTx(() => {
      const stats = this._getKv('stats', { minutesPerDay: {}, reviewsPerDay: {}, streak: 0, lastActiveDate: '' });
      const key = todayKey || localDateKey();
      stats.minutesPerDay = stats.minutesPerDay || {};
      stats.minutesPerDay[key] = (stats.minutesPerDay[key] || 0) + Math.max(0, Number(minutes) || 0) * 60;
      const settings = this._getKv('settings', {});
        stats.streak = calcStreak(stats.minutesPerDay, settings.goalMinutesPerDay, key);
      stats.lastActiveDate = key;
      this._setKv('stats', stats);
      return { ok: true, stats };
    });
  }

  recordFlashcardReview(todayKey) {
    return this._runTx(() => {
      const stats = this._getKv('stats', { minutesPerDay: {}, reviewsPerDay: {}, streak: 0, lastActiveDate: '' });
      const key = todayKey || localDateKey();
      stats.reviewsPerDay = stats.reviewsPerDay || {};
      stats.reviewsPerDay[key] = (stats.reviewsPerDay[key] || 0) + 1;
      this._setKv('stats', stats);
      return { ok: true, stats };
    });
  }

  setLessonCompleted(courseId, itemId, completed) {
    this.db.prepare('UPDATE lessons SET completed = ? WHERE id = ? AND course_id = ?').run(completed ? 1 : 0, itemId, courseId);
    return { ok: true };
  }

  upsertTranscript(courseId, itemId, transcript) {
    return this._runTx(() => {
      this.db.prepare('INSERT OR REPLACE INTO transcripts (lesson_id, course_id, text, source, date, file_name, segments_json) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        itemId, courseId, transcript.text, transcript.source || 'import', transcript.date || '', transcript.fileName || null,
        JSON.stringify(Array.isArray(transcript.segments) ? transcript.segments : [])
      );
      const meta = this.db.prepare('SELECT l.title, c.name AS course_name FROM lessons l JOIN courses c ON c.id = l.course_id WHERE l.id = ?').get(itemId);
      const label = meta ? `${meta.course_name} / ${meta.title}` : itemId;
      this._upsertSearchDoc('transcript', itemId, courseId, itemId, label, transcript.text);
      return { ok: true };
    });
  }

  addNote(note) {
    return this._runTx(() => {
      this.db.prepare('INSERT OR REPLACE INTO notes (id, course_id, item_id, timestamp_sec, text, tags_json, links_json, images_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        note.id, note.courseId || null, note.itemId || null, note.timestampSec || 0, note.text || '',
        JSON.stringify(note.tags || []), JSON.stringify(note.links || []), JSON.stringify(note.images || []), note.createdAt || ''
      );
      this._upsertSearchDoc('note', note.id, note.courseId || '', note.itemId || '', 'Note', `${note.text || ''} ${(note.tags || []).join(' ')}`.trim());
      return { ok: true };
    });
  }

  deleteNote(noteId) {
    return this._runTx(() => {
      this.db.prepare('DELETE FROM notes WHERE id = ?').run(noteId);
      this._deleteSearchDoc('note', noteId);
      return { ok: true };
    });
  }

  deleteCommandsForNote(noteId) {
    return this._runTx(() => {
      const rows = this.db.prepare('SELECT id FROM commands WHERE source_note_id = ?').all(noteId);
      this.db.prepare('DELETE FROM commands WHERE source_note_id = ?').run(noteId);
      for (const row of rows) this._deleteSearchDoc('command', row.id);
      return { ok: true, deleted: rows.length };
    });
  }

  addCommands(cmds) {
    if (!cmds || !cmds.length) return { ok: true };
    return this._runTx(() => {
      const stmt = this.db.prepare('INSERT OR REPLACE INTO commands (id, command, description, tags_json, source_course_id, source_item_id, source_note_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      for (const c of cmds) {
        stmt.run(c.id, c.command || '', c.description || '', JSON.stringify(c.tags || []), c.sourceCourseId || null, c.sourceItemId || null, c.sourceNoteId || null, c.createdAt || '');
        this._upsertSearchDoc('command', c.id, c.sourceCourseId || '', c.sourceItemId || '', c.command, `${c.command} ${c.description || ''} ${(c.tags || []).join(' ')}`.trim());
      }
      return { ok: true };
    });
  }

  deleteCommand(id) {
    return this._runTx(() => {
      this.db.prepare('DELETE FROM commands WHERE id = ?').run(id);
      this._deleteSearchDoc('command', id);
      return { ok: true };
    });
  }

  getDeletedCommandKeys() {
    return this._getKv('deleted_command_keys', []);
  }

  markCommandDeleted(command) {
    const key = command && command.sourceNoteId ? `${command.sourceNoteId}\u0000${String(command.command || '').trim().toLowerCase()}` : '';
    if (!key) return { ok: true };
    const keys = this.getDeletedCommandKeys();
    if (!keys.includes(key)) keys.push(key);
    this._setKv('deleted_command_keys', keys.slice(-5000));
    return { ok: true };
  }

  clearCommandDeleted(command) {
    const key = command && command.sourceNoteId ? `${command.sourceNoteId}\u0000${String(command.command || '').trim().toLowerCase()}` : '';
    if (!key) return { ok: true };
    this._setKv('deleted_command_keys', this.getDeletedCommandKeys().filter((x) => x !== key));
    return { ok: true };
  }

  upsertFlashcard(card) {
    this.db.prepare('INSERT OR REPLACE INTO flashcards (id, front, back, source, course_id, known, ease, interval, repetitions, stability, difficulty, lapses, due, last_reviewed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      card.id, card.front || '', card.back || '', card.source || 'note', card.courseId || null, card.known ? 1 : 0,
      typeof card.ease === 'number' ? card.ease : 2.5, card.interval || 0, card.repetitions || 0,
      typeof card.stability === 'number' ? card.stability : (card.interval || 0),
      typeof card.difficulty === 'number' ? card.difficulty : 5,
      card.lapses || 0, card.due || localDateKey(),
      card.lastReviewed || null, card.createdAt || ''
    );
    return { ok: true };
  }

  updateFlashcardSchedule(card) {
    this.db.prepare('UPDATE flashcards SET known = ?, ease = ?, interval = ?, repetitions = ?, stability = ?, difficulty = ?, lapses = ?, due = ?, last_reviewed = ? WHERE id = ?').run(
      card.known ? 1 : 0, card.ease, card.interval, card.repetitions,
      typeof card.stability === 'number' ? card.stability : (card.interval || 0),
      typeof card.difficulty === 'number' ? card.difficulty : 5,
      card.lapses || 0, card.due, card.lastReviewed || null, card.id
    );
    return { ok: true };
  }

  addCaptureItem(item) {
    return this._runTx(() => {
      this.db.prepare('INSERT OR REPLACE INTO capture_inbox (id, text, kind, title, status, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        item.id, item.text || '', item.kind || 'term', item.title || item.text || '', item.status || 'pending', item.source || '', item.createdAt || ''
      );
      this._upsertSearchDoc('capture', item.id, '', '', item.title || item.text || 'Capture', `${item.text || ''} ${item.kind || ''} ${item.status || 'pending'} ${item.source || ''}`.trim());
      return { ok: true };
    });
  }

  setCaptureStatus(id, status) {
    this.db.prepare('UPDATE capture_inbox SET status = ? WHERE id = ?').run(status, id);
    const item = this.db.prepare('SELECT text, kind, title, source FROM capture_inbox WHERE id = ?').get(id);
    if (item) this._upsertSearchDoc('capture', id, '', '', item.title || item.text || 'Capture', `${item.text || ''} ${item.kind || ''} ${status || ''} ${item.source || ''}`.trim());
    return { ok: true };
  }

  getDeletedCaptureKeys() { return this._getKv('deleted_capture_keys', []); }

  markCaptureDeleted(item) {
    const key = item ? `${String(item.kind || 'term').toLowerCase()}\u0000${String(item.text || '').trim().toLowerCase()}` : '';
    if (!key) return { ok: true };
    const keys = this.getDeletedCaptureKeys();
    if (!keys.includes(key)) keys.push(key);
    this._setKv('deleted_capture_keys', keys.slice(-5000));
    return { ok: true };
  }

  deleteCaptureItem(id) {
    return this._runTx(() => {
      const item = this.db.prepare('SELECT text, kind FROM capture_inbox WHERE id = ?').get(id);
      if (item) this.markCaptureDeleted(item);
      this.db.prepare('DELETE FROM capture_inbox WHERE id = ?').run(id);
      this._deleteSearchDoc('capture', id);
      return { ok: true };
    });
  }

  upsertTerm(term) {
    return this._runTx(() => {
      this.db.prepare('INSERT OR REPLACE INTO terms (id, name, brief_json, muse_answer, status, created_at, last_reviewed_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        term.id, term.name || '', JSON.stringify(term.brief || {}), term.museAnswer || null, term.status || 'new', term.createdAt || '', term.lastReviewedAt || null
      );
      const b = term.brief || {};
      const body = [term.name, b.definition, b.usedFor, b.example, b.whenToLearn, b.whereToLearn].filter(Boolean).join(' ');
      this._upsertSearchDoc('term', term.id, '', '', term.name, body);
      return { ok: true };
    });
  }

  addWatchLater(w) {
    return this._runTx(() => {
      this.db.prepare('INSERT OR REPLACE INTO watch_later (id, title, url, path, kind, category, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        w.id, w.title || '', w.url ?? null, w.path ?? null, w.kind || 'link', w.category || 'General', w.addedAt || ''
      );
      this._upsertSearchDoc('watchlater', w.id, '', '', w.title, `${w.title} ${w.url || w.path || ''} ${w.category || ''}`.trim());
      return { ok: true };
    });
  }

  saveSettings(settings) {
    const toPersist = {
      ...(settings || {}),
      ai: encryptAiKeysForStorage({ settings }, this.cryptoAdapter),
    };
    this._setKv('settings', toPersist);
    return { ok: true };
  }

  syncCourse(course) {
    return this._runTx(() => {
      const maxOrder = this.db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM courses').get().m;
      const existingCourse = this.db.prepare('SELECT sort_order FROM courses WHERE id = ?').get(course.id);
      const sortOrder = existingCourse ? existingCourse.sort_order : maxOrder + 1;

      this.db.prepare('INSERT INTO courses (id, name, root_path, name_locked, missing, online_links_json, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, root_path=excluded.root_path, name_locked=excluded.name_locked, missing=excluded.missing, online_links_json=excluded.online_links_json, sort_order=excluded.sort_order').run(
        course.id, course.name || '', course.rootPath || '', course.nameLocked ? 1 : 0, course.missing ? 1 : 0, JSON.stringify(course.onlineLinks || []), sortOrder
      );

      // Remove lessons that no longer exist on disk (cascades transcripts for removed lessons only).
      const currentIds = new Set((course.items || []).map((i) => i.id));
      const existingLessons = this.db.prepare('SELECT id FROM lessons WHERE course_id = ?').all(course.id);
      const delLesson = this.db.prepare('DELETE FROM lessons WHERE id = ?');
      for (const row of existingLessons) {
        if (!currentIds.has(row.id)) {
          delLesson.run(row.id);
          this._deleteSearchDoc('lesson', row.id);
          this._deleteSearchDoc('transcript', row.id);
        }
      }

      const upsLesson = this.db.prepare('INSERT INTO lessons (id, course_id, day, title, kind, path, url, file_name, size, duration, position_sec, completed, last_opened_at, pdf_page, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET course_id=excluded.course_id, day=excluded.day, title=excluded.title, kind=excluded.kind, path=excluded.path, url=excluded.url, file_name=excluded.file_name, size=excluded.size, duration=excluded.duration, position_sec=excluded.position_sec, completed=excluded.completed, last_opened_at=excluded.last_opened_at, pdf_page=excluded.pdf_page, sort_order=excluded.sort_order');
      const upsTr = this.db.prepare('INSERT INTO transcripts (lesson_id, course_id, text, source, date, file_name, segments_json) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(lesson_id) DO UPDATE SET course_id=excluded.course_id, text=excluded.text, source=excluded.source, date=excluded.date, file_name=excluded.file_name, segments_json=excluded.segments_json');

      (course.items || []).forEach((it, ii) => {
        upsLesson.run(
          it.id, course.id, it.day || 'General', it.title || '', it.kind || 'video',
          it.path ?? null, it.url ?? null, it.fileName ?? null, it.size || 0,
          it.duration || 0, it.positionSec || 0, it.completed ? 1 : 0, it.lastOpenedAt || null, it.pdfPage || 1, ii
        );
        this._upsertSearchDoc('lesson', it.id, course.id, it.id, `${course.name} — ${it.title}`, `${it.day || ''} ${it.title} ${course.name}`);
        if (it.transcript && it.transcript.text) {
          upsTr.run(
            it.id, course.id, it.transcript.text, it.transcript.source || 'import',
            it.transcript.date || '', it.transcript.fileName || null,
            JSON.stringify(Array.isArray(it.transcript.segments) ? it.transcript.segments : [])
          );
          this._upsertSearchDoc('transcript', it.id, course.id, it.id, `${course.name} / ${it.title}`, it.transcript.text);
        }
      });

      return { ok: true };
    });
  }

  removeCourse(courseId) {
    return this._runTx(() => {
      this.db.prepare('DELETE FROM search_fts WHERE course_id = ?').run(courseId);
      this.db.prepare('DELETE FROM courses WHERE id = ?').run(courseId);
      this.db.prepare('DELETE FROM notes WHERE course_id = ?').run(courseId);
      this.db.prepare('DELETE FROM flashcards WHERE course_id = ?').run(courseId);
      this.db.prepare('DELETE FROM quizzes WHERE course_id = ?').run(courseId);
      this.db.prepare('DELETE FROM quiz_attempts WHERE course_id = ?').run(courseId);
      this.db.prepare('UPDATE ask_muse SET course_id = NULL, item_id = NULL WHERE course_id = ?').run(courseId);
      this.db.prepare('UPDATE commands SET source_course_id = NULL, source_item_id = NULL WHERE source_course_id = ?').run(courseId);
      const detachedCommands = this.db.prepare('SELECT id, command, description, tags_json FROM commands WHERE source_course_id IS NULL').all();
      for (const c of detachedCommands) {
        const body = [c.command, c.description || '', ...parseJson(c.tags_json, [])].join(' ').trim();
        this._upsertSearchDoc('command', c.id, '', '', c.command, body);
      }
      this.db.prepare('UPDATE interview SET course_id = NULL WHERE course_id = ?').run(courseId);
      return { ok: true };
    });
  }

  resetAll(keepSettings) {
    return this._runTx(() => {
      this.db.exec(`
        DELETE FROM search_fts;
        DELETE FROM transcripts;
        DELETE FROM lessons;
        DELETE FROM courses;
        DELETE FROM notes;
        DELETE FROM terms;
        DELETE FROM watch_later;
        DELETE FROM flashcards;
        DELETE FROM ask_muse;
        DELETE FROM quizzes;
        DELETE FROM quiz_attempts;
        DELETE FROM commands;
        DELETE FROM interview;
        DELETE FROM capture_inbox;
      `);
      this.saveSettings(keepSettings);
      this._setKv('stats', { minutesPerDay: {}, reviewsPerDay: {}, streak: 0, lastActiveDate: '' });
      this._setKv('migrated_v1', 1);
      return { ok: true };
    });
  }

  search(rawQuery, limit = 60) {
    const q = String(rawQuery || '').trim();
    if (q.length < 2) return [];
    const tokens = q.match(/[a-zA-Z0-9\u0600-\u06FF]+/g) || [];
    let rows = [];
    if (tokens.length && !/[+#./\\:]/.test(q)) {
      const ftsQuery = tokens.map((t) => `"${t.replace(/"/g, '""')}"*`).join(' ');
      try {
        rows = this.db.prepare('SELECT kind, ref_id, course_id, item_id, title, body FROM search_fts WHERE search_fts MATCH ? ORDER BY bm25(search_fts) LIMIT ?').all(ftsQuery, limit);
      } catch (_) {
        rows = [];
      }
    }
    if (!rows.length) {
      rows = this.db.prepare("SELECT kind, ref_id, course_id, item_id, title, body FROM search_fts WHERE LOWER(title) LIKE '%' || LOWER(?) || '%' OR LOWER(body) LIKE '%' || LOWER(?) || '%' LIMIT ?").all(q, q, limit);
    }
    return rows.map((r) => ({
      kind: r.kind,
      refId: r.ref_id,
      courseId: r.course_id || null,
      itemId: r.item_id || null,
      title: r.title || '',
      body: r.body || '',
    }));
  }

  close() {
    if (this.db) {
      try { this.db.close(); } catch (_) {}
      this.db = null;
    }
  }
}

module.exports = { RevisitStore, calcStreak };
