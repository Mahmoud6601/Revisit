const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { RevisitStore } = require('../lib/store');
const { scanCourseFolder, scanCourseFolderAsync } = require('../lib/scan');
const { gradeCard, localDateKey } = require('../lib/sm2');

function defaultData() {
  return {
    version: 1,
    courses: [],
    notes: [],
    terms: [],
    watchLater: [],
    flashcards: [],
    askMuse: [],
    quizzes: [],
    quizAttempts: [],
    commands: [],
    interview: [],
    captureInbox: [],
    settings: {
      theme: 'light',
      goalMinutesPerDay: 30,
      ai: { provider: 'openai-compatible', openaiBaseUrl: '', openaiKey: '', geminiKey: '', anthropicKey: '', model: '' },
      backupFolder: '',
      captureInboxFile: '',
      roadmapGoal: 'senior',
      roadmapStages: null,
    },
    stats: { minutesPerDay: {}, streak: 0, lastActiveDate: '' },
  };
}

const fakeCrypto = {
  isAvailable: () => true,
  encrypt: (s) => Buffer.from('ENC:' + s, 'utf8').toString('base64'),
  decrypt: (b) => {
    const raw = Buffer.from(b, 'base64').toString('utf8');
    if (!raw.startsWith('ENC:')) throw new Error('invalid cipher');
    return raw.slice(4);
  },
};

test('RevisitStore: WAL mode, JSON migration, granular progress/notes, and FTS5 search', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-store-'));
  const jsonPath = path.join(tmp, 'revisit-data.json');
  const dbPath = path.join(tmp, 'revisit.db');
  let store = null;
  try {
    const legacy = {
      ...defaultData(),
      courses: [{
        id: 'c1',
        name: 'Kubernetes Mastery',
        rootPath: path.join(tmp, 'k8s'),
        onlineLinks: [],
        items: [{
          id: 'it1',
          day: 'Day 01',
          title: 'Pods and Deployments',
          kind: 'video',
          path: path.join(tmp, 'k8s', 'Day 01', 'pods.mp4'),
          fileName: 'pods.mp4',
          duration: 600,
          positionSec: 120,
          completed: false,
          transcript: { text: 'Kubernetes pods schedule containers. Use kubectl get pods and c++ tools or ci/cd pipelines. شرح بالعربي بايبلاين', source: 'import', date: '2026-11-24' },
        }],
      }],
      notes: [{ id: 'n1', courseId: 'c1', itemId: 'it1', timestampSec: 45, text: 'Run kubectl apply -f deploy.yaml', tags: ['k8s'], links: [], images: [], createdAt: '2026-11-24T10:00:00Z' }],
      terms: [{ id: 't1', name: 'ArgoCD', brief: { definition: 'Declarative GitOps continuous delivery tool' }, status: 'new', createdAt: '2026-11-24T10:00:00Z' }],
      commands: [{ id: 'cmd1', command: 'kubectl get pods -A', description: 'List all pods', tags: ['kubectl'], sourceCourseId: 'c1', sourceItemId: 'it1', createdAt: '2026-11-24T10:00:00Z' }],
      settings: {
        ...defaultData().settings,
        ai: { provider: 'openai-compatible', openaiBaseUrl: '', openaiKey: 'sk-legacy-secret', geminiKey: '', anthropicKey: '', model: '' },
      },
    };
    fs.writeFileSync(jsonPath, JSON.stringify(legacy), 'utf8');

    store = new RevisitStore(dbPath, { cryptoAdapter: fakeCrypto });
    const mode = store.db.prepare('PRAGMA journal_mode').get().journal_mode;
    assert.equal(String(mode).toLowerCase(), 'wal');

    const mig = store.migrateFromLegacyJson(jsonPath, defaultData);
    assert.equal(mig.migrated, true);
    assert.equal(fs.existsSync(jsonPath + '.pre-sqlite.bak'), true);

    // Second migration call is a no-op
    const mig2 = store.migrateFromLegacyJson(jsonPath, defaultData);
    assert.equal(mig2.migrated, false);

    // Verify AI key was encrypted in SQLite kv table, and decrypted on loadAll
    const rawSettings = JSON.parse(store.db.prepare("SELECT value FROM kv WHERE key = 'settings'").get().value);
    assert.ok(rawSettings.ai.openaiKey.startsWith('enc:v1:'));

    const loaded = store.loadAll(defaultData);
    assert.equal(loaded.courses.length, 1);
    assert.equal(loaded.courses[0].items[0].transcript.source, 'import');
    assert.equal(loaded.settings.ai.openaiKey, 'sk-legacy-secret');

    // Granular lesson progress update does not clobber transcript
    const today = localDateKey();
    const progRes = store.updateLessonProgress({
      courseId: 'c1',
      itemId: 'it1',
      positionSec: 580,
      duration: 600,
      completed: true,
      lastOpenedAt: '2026-11-24T12:00:00Z',
      watchDeltaSec: 30 * 60,
      todayKey: today,
    });
    assert.equal(progRes.ok, true);
    assert.equal(progRes.stats.streak, 1);
    assert.equal(progRes.stats.minutesPerDay[today], 30 * 60);

    const afterProg = store.loadAll(defaultData);
    assert.equal(afterProg.courses[0].items[0].positionSec, 580);
    assert.equal(afterProg.courses[0].items[0].completed, true);
    assert.ok(afterProg.courses[0].items[0].transcript.text.includes('Kubernetes'));

    // FTS5 search: English, prefix, Arabic, and special characters fallback
    assert.ok(store.search('kubectl').some((r) => r.kind === 'command' || r.kind === 'note'));
    assert.ok(store.search('GitOps').some((r) => r.kind === 'term'));
    assert.ok(store.search('بايبلاين').some((r) => r.kind === 'transcript'));
    assert.ok(store.search('c++').some((r) => r.kind === 'transcript'));
    assert.ok(store.search('ci/cd').some((r) => r.kind === 'transcript'));

    // Note delete updates FTS5
    store.deleteNote('n1');
    assert.equal(store.search('deploy.yaml').filter((r) => r.kind === 'note').length, 0);

    // Reset keeps settings & clears courses
    store.resetAll(loaded.settings);
    const afterReset = store.loadAll(defaultData);
    assert.equal(afterReset.courses.length, 0);
    assert.equal(afterReset.settings.ai.openaiKey, 'sk-legacy-secret');
  } finally {
    if (store) store.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('RevisitStore: searches capture, quiz, interview, and Ask Muse and preserves deletion tombstones', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-search-all-'));
  const store = new RevisitStore(path.join(tmp, 'data.db'));
  try {
    const data = { ...defaultData(),
      courses: [{ id: 'c1', name: 'Course One', items: [] }],
      askMuse: [{ id: 'am1', question: 'Why is canary deploy useful?', answer: 'Safer rollout', contextLabel: 'Course One', courseId: 'c1', itemId: null }],
      quizzes: [{ id: 'q1', courseId: 'c1', title: 'Canary quiz', questions: [{ question: 'Canary?', choices: ['safe'], answer: 'safe' }] }],
      quizAttempts: [{ id: 'qa1', quizId: 'q1', courseId: 'c1', title: 'Canary quiz', score: 1, total: 1, weakTopics: [], answers: [] }],
      interview: [{ id: 'iv1', question: 'Explain canary deployment', answer: 'Gradual rollout', topic: 'DevOps', source: 'AI', courseId: 'c1' }],
      captureInbox: [{ id: 'cap1', text: 'Canary deployment', kind: 'term', title: 'Canary deployment', status: 'pending', source: 'file' }],
    };
    store.saveFullSnapshot(data);
    for (const kind of ['askmuse', 'quiz', 'quizAttempt', 'interview', 'capture']) {
      assert.ok(store.search('canary').some((row) => row.kind === kind), `missing ${kind} search row`);
    }
    store.deleteCaptureItem('cap1');
    assert.equal(store.search('canary').some((row) => row.kind === 'capture'), false);
    assert.ok(store.getDeletedCaptureKeys().includes('term\u0000canary deployment'));
    store.addCommands([{ id: 'cmd-note', command: 'kubectl apply -f x.yaml', sourceCourseId: 'c1', sourceItemId: 'lesson1', sourceNoteId: 'n-command' }]);
    store.deleteCommandsForNote('n-command');
    assert.equal(store.search('kubectl').some((row) => row.kind === 'command'), false);
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('course scans report child read errors instead of returning a destructive partial snapshot', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-partial-scan-'));
  const root = path.join(tmp, 'course');
  const child = path.join(root, 'Day 01');
  fs.mkdirSync(child, { recursive: true });
  fs.writeFileSync(path.join(child, 'lesson.mp4'), 'video');
  const originalSync = fs.readdirSync;
  const originalAsync = fs.promises.readdir;
  try {
    fs.readdirSync = function (target, ...args) {
      if (path.resolve(String(target)) === path.resolve(child)) throw Object.assign(new Error('temporary read failure'), { code: 'EACCES' });
      return originalSync.call(this, target, ...args);
    };
    const syncResult = scanCourseFolder(root);
    assert.equal(syncResult.error, 'partial');
    assert.deepEqual(syncResult.items, []);

    fs.promises.readdir = async function (target, ...args) {
      if (path.resolve(String(target)) === path.resolve(child)) throw Object.assign(new Error('temporary read failure'), { code: 'EACCES' });
      return originalAsync.call(this, target, ...args);
    };
    const asyncResult = await scanCourseFolderAsync(root);
    assert.equal(asyncResult.error, 'partial');
    assert.deepEqual(asyncResult.items, []);
  } finally {
    fs.readdirSync = originalSync;
    fs.promises.readdir = originalAsync;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('scanCourseFolderAsync matches scanCourseFolder output', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-async-scan-'));
  try {
    const root = path.join(tmp, 'DockerCourse');
    fs.mkdirSync(path.join(root, 'Day 1', 'Extras'), { recursive: true });
    fs.mkdirSync(path.join(root, 'Day 10'), { recursive: true });
    fs.writeFileSync(path.join(root, 'Day 1', '01-intro.mp4'), 'video1');
    fs.writeFileSync(path.join(root, 'Day 1', 'Extras', 'notes.pdf'), '%PDF');
    fs.writeFileSync(path.join(root, 'Day 10', '10-swarm.mp4'), 'video10');
    fs.writeFileSync(path.join(root, 'overview.pdf'), '%PDF');

    const syncRes = scanCourseFolder(root);
    const asyncRes = await scanCourseFolderAsync(root);
    assert.deepEqual(asyncRes, syncRes);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('P0: same relative lesson path stays isolated per course through sync and reload', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-course-isolation-'));
  const store = new RevisitStore(path.join(tmp, 'revisit.db'));
  try {
    const itemA = { id: 'course-a:shared-hash', day: 'Day 01', title: '01', kind: 'video', path: 'a/Day 01/01.mp4', positionSec: 31, completed: true, pdfPage: 1, transcript: { text: 'alpha transcript content', segments: [] } };
    const itemB = { id: 'course-b:shared-hash', day: 'Day 01', title: '01', kind: 'video', path: 'b/Day 01/01.mp4', positionSec: 72, completed: false, pdfPage: 1, transcript: { text: 'beta transcript content', segments: [] } };
    const a = { id: 'course-a', name: 'A', rootPath: 'a', items: [itemA] };
    const b = { id: 'course-b', name: 'B', rootPath: 'b', items: [itemB] };
    store.syncCourse(a);
    store.syncCourse(b);
    const snapshot = { ...defaultData(), courses: [a, b] };
    store.saveFullSnapshot(snapshot);
    const loaded = store.loadAll(defaultData);
    assert.equal(loaded.courses.length, 2);
    assert.deepEqual(loaded.courses.map((c) => c.items[0].positionSec), [31, 72]);
    assert.deepEqual(loaded.courses.map((c) => c.items[0].transcript.text), ['alpha transcript content', 'beta transcript content']);
  } finally {
    store.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('lib/sm2.js: localDateKey and gradeCard progression', () => {
  const c = { ease: 2.5, interval: 0, repetitions: 0, due: localDateKey() };
  gradeCard(c, 'good');
  assert.equal(c.interval, 1);
  assert.equal(c.repetitions, 1);
  gradeCard(c, 'good');
  assert.equal(c.interval, 6);
  assert.equal(c.repetitions, 2);
  gradeCard(c, 'again');
  assert.equal(c.interval, 0);
  assert.equal(c.repetitions, 0);
  assert.equal(c.known, false);
});

function collectRendererJs(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...collectRendererJs(full));
    else if (e.isFile() && e.name.endsWith('.js')) out.push(full);
  }
  return out;
}

test('Single Source of Truth audit: renderer modules do not duplicate lib logic', () => {
  const files = collectRendererJs(path.join(__dirname, '..', 'renderer'));
  assert.ok(files.length >= 9);
  for (const f of files) {
    const js = fs.readFileSync(f, 'utf8');
    assert.equal(js.includes('extractCommandsFromNoteText'), false, `${f} duplicated commands extraction`);
    assert.equal(js.includes('function mapRoadmap('), false, `${f} duplicated roadmap mapping`);
    assert.equal(js.includes('ease = Math.max(1.3, ease - 0.2)'), false, `${f} duplicated SM-2 math`);
  }
});
