const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const { gradeCard, fsrsGradeCard, getDueCardsWithLimit, migrateCard, localDateKey } = require('../lib/sm2');
const { ROADMAP_PRESETS, getPresetStages, parsePresetJson } = require('../lib/roadmap');
const { INTERVIEW_BANK, BANK_TOPICS } = require('../lib/interview');
const { isBackupDue, pruneOldBackups, mergeBackupData, readLatestValidBackup } = require('../lib/backup-sync');
const { RevisitStore } = require('../lib/store');
const { calcStreak } = require('../lib/store');
const productivity = require('../renderer/src/components/productivity');

test('Phase 9: streak uses the configured daily goal and remains current until today ends', () => {
  const days = { '2026-11-23': 30 * 60, '2026-11-24': 30 * 60 };
  assert.equal(calcStreak(days, 30, '2026-11-25'), 2);
  assert.equal(calcStreak({ ...days, '2026-11-25': 29 * 60 }, 30, '2026-11-25'), 2);
  assert.equal(calcStreak({ ...days, '2026-11-25': 30 * 60 }, 30, '2026-11-25'), 3);
  assert.equal(calcStreak({ '2026-11-24': 45 * 60 }, 45, '2026-11-25'), 1);
});

test('Phase 9: FSRS scheduling updates stability/difficulty/lapses & enforces daily limit', () => {
  const card = migrateCard({ id: 'f1', front: 'Q', back: 'A' });
  assert.equal(card.stability, 0);
  assert.equal(card.difficulty, 5);

  fsrsGradeCard(card, 'good');
  assert.equal(card.interval, 1);
  assert.equal(card.repetitions, 1);
  assert.ok(card.stability >= 1);

  fsrsGradeCard(card, 'good');
  assert.equal(card.interval, 6);
  assert.equal(card.repetitions, 2);

  fsrsGradeCard(card, 'easy');
  assert.ok(card.interval > 6);
  assert.ok(card.difficulty < 5);

  fsrsGradeCard(card, 'again');
  assert.equal(card.interval, 0);
  assert.equal(card.lapses, 1);
  assert.equal(card.known, false);

  const today = localDateKey();
  const deck = Array.from({ length: 10 }, (_, i) => ({ id: 'c' + i, due: today }));
  const limited = getDueCardsWithLimit(deck, 4, 1, today);
  assert.equal(limited.allDue.length, 10);
  assert.equal(limited.deck.length, 3);
  assert.equal(limited.capped, true);
});

test('Phase 9: RevisitStore migrates legacy flashcards table with FSRS columns & logs Pomodoro/reviews', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-p9-db-'));
  const dbPath = path.join(tmp, 'revisit.db');
  try {
    const seed = new DatabaseSync(dbPath);
    seed.exec(`CREATE TABLE flashcards (id TEXT PRIMARY KEY, front TEXT NOT NULL, back TEXT NOT NULL, source TEXT, course_id TEXT, known INTEGER DEFAULT 0, ease REAL DEFAULT 2.5, interval INTEGER DEFAULT 0, repetitions INTEGER DEFAULT 0, due TEXT, last_reviewed TEXT, created_at TEXT);`);
    seed.close();

    const store = new RevisitStore(dbPath);
    const cols = store.db.prepare('PRAGMA table_info(flashcards)').all().map((c) => c.name);
    assert.ok(cols.includes('stability'));
    assert.ok(cols.includes('difficulty'));
    assert.ok(cols.includes('lapses'));

    const card = { id: 'c1', front: 'F', back: 'B', due: localDateKey() };
    gradeCard(card, 'easy');
    store.upsertFlashcard(card);
    const s1 = store.recordStudyMinutes(25, localDateKey());
    const s2 = store.recordFlashcardReview(localDateKey());
    assert.ok(s1.stats.minutesPerDay[localDateKey()] >= 1500);
    assert.equal(s2.stats.reviewsPerDay[localDateKey()], 1);

    const loaded = store.loadAll(() => ({
      courses: [], notes: [], terms: [], watchLater: [], flashcards: [], askMuse: [],
      quizzes: [], quizAttempts: [], commands: [], interview: [], captureInbox: [],
      settings: { ai: {}, whisper: {} }, stats: { minutesPerDay: {}, reviewsPerDay: {}, streak: 0, lastActiveDate: '' },
    }));
    assert.equal(loaded.flashcards[0].stability, card.stability);
    store.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Phase 9: Multi-track Roadmap Presets, JSON parser & expanded Interview Bank', () => {
  assert.deepEqual(Object.keys(ROADMAP_PRESETS).sort(), ['ai-engineering', 'backend', 'cloud-sre', 'devops', 'frontend']);
  assert.ok(getPresetStages('backend').some((s) => s.id === 'sql'));
  assert.ok(BANK_TOPICS.includes('Backend / SQL'));
  assert.ok(INTERVIEW_BANK['AI Engineering / RAG'].length >= 3);

  const parsed = parsePresetJson({ name: 'Custom', stages: [{ name: 'Rust Core', keywords: ['rust', 'cargo'] }] });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.stages[0].name, 'Rust Core');
  assert.equal(parsePresetJson({ stages: [] }).ok, false);
});

test('Phase 9: Backup retention pruning, schedule check & non-destructive Smart Merge', () => {
  const now = Date.UTC(2026, 10, 25, 12, 0, 0);
  assert.equal(isBackupDue('', 'daily', now), true);
  assert.equal(isBackupDue(new Date(now - 2 * 3600 * 1000).toISOString(), 'daily', now), false);
  assert.equal(isBackupDue(new Date(now - 25 * 3600 * 1000).toISOString(), 'daily', now), true);
  assert.equal(isBackupDue('', 'off', now), false);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-p9-bak-'));
  try {
    for (let i = 1; i <= 5; i++) {
      const f = path.join(tmp, `revisit-backup-2026-11-2${i}-100000.json`);
      fs.writeFileSync(f, '{}', 'utf8');
      fs.utimesSync(f, now / 1000 + i * 10, now / 1000 + i * 10);
    }
    const pr = pruneOldBackups(tmp, 2);
    assert.equal(pr.removed, 3);
    assert.equal(pr.kept, 2);
    assert.equal(fs.readdirSync(tmp).length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  const def = () => ({
    courses: [], notes: [], terms: [], watchLater: [], flashcards: [], askMuse: [],
    quizzes: [], quizAttempts: [], commands: [], interview: [], captureInbox: [],
    settings: { ai: { openaiKey: 'local-secret' }, whisper: {} },
    stats: { minutesPerDay: {}, reviewsPerDay: {}, streak: 0, lastActiveDate: '' },
  });
  const cur = {
    ...def(),
    courses: [{ id: 'c1', name: 'Docker', items: [{ id: 'l1', positionSec: 40, completed: false }] }],
    notes: [{ id: 'n1', text: 'Local note' }],
    stats: { minutesPerDay: { '2026-11-24': 600 }, reviewsPerDay: { '2026-11-24': 3 }, streak: 2, lastActiveDate: '2026-11-24' },
  };
  const inc = {
    courses: [{ id: 'c1', name: 'Docker', items: [{ id: 'l1', positionSec: 120, completed: true }] }],
    notes: [{ id: 'n2', text: 'Remote note' }],
    settings: { ai: { openaiKey: 'should-not-overwrite' } },
    stats: { minutesPerDay: { '2026-11-24': 1800, '2026-11-23': 900 }, reviewsPerDay: { '2026-11-24': 7 }, streak: 4, lastActiveDate: '2026-11-24' },
  };
  const merged = mergeBackupData(cur, inc, def);
  assert.equal(merged.courses[0].items[0].positionSec, 120);
  assert.equal(merged.courses[0].items[0].completed, true);
  assert.equal(merged.notes.length, 2);
  assert.equal(merged.settings.ai.openaiKey, 'local-secret');
  assert.equal(merged.stats.minutesPerDay['2026-11-24'], 1800);
  assert.equal(merged.stats.reviewsPerDay['2026-11-24'], 7);
});

test('Smart Merge keeps the newer Again review even when an older card has more repetitions', () => {
  const card = { id: 'f1', front: 'Q', back: 'new answer', repetitions: 1, lastReviewed: '2026-12-20T10:00:00.000Z' };
  const merged = mergeBackupData(
    { flashcards: [card], settings: {}, stats: {} },
    { flashcards: [{ id: 'f1', front: 'Q', back: 'stale answer', repetitions: 8, lastReviewed: '2026-12-19T10:00:00.000Z' }] },
    () => ({ settings: {}, stats: {}, flashcards: [] })
  );
  assert.equal(merged.flashcards[0].back, 'new answer');
  assert.equal(merged.flashcards[0].repetitions, 1);
});

test('automatic recovery selects the newest valid metadata backup and skips corrupt or invalid files', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-recovery-'));
  try {
    const older = path.join(tmp, 'revisit-backup-older.json');
    const invalid = path.join(tmp, 'revisit-backup-invalid.json');
    const corrupt = path.join(tmp, 'revisit-backup-corrupt.json');
    fs.writeFileSync(older, JSON.stringify({ courses: [{ id: 'c1' }] }));
    fs.writeFileSync(invalid, JSON.stringify({ courses: 'bad' }));
    fs.writeFileSync(corrupt, '{');
    const baseTime = Date.now() / 1000;
    fs.utimesSync(older, baseTime - 3, baseTime - 3);
    fs.utimesSync(invalid, baseTime - 2, baseTime - 2);
    fs.utimesSync(corrupt, baseTime - 1, baseTime - 1);
    const restored = readLatestValidBackup([tmp], (d) => !Array.isArray(d.courses), () => ({ courses: [], settings: {} }));
    assert.equal(restored.courses[0].id, 'c1');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Phase 9: Activity Heatmap & package.json v2.0.0 asar readiness', () => {
  const html = productivity.heatmapHtml({ [localDateKey()]: 1800 }, 8);
  assert.ok(html.includes('heatmap-grid'));
  assert.ok(html.includes('hm-3'));
  assert.ok(html.includes('30 min'));

  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.version, '2.0.0');
  assert.equal(pkg.build.asar, true);
});
