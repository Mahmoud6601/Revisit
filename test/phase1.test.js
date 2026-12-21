const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { scanCourseFolder, naturalCompare, idFor, relIdFor } = require('../lib/scan');
const { removeCourseFromData, setLessonTranscript } = require('../lib/course-ops');
const { parseTranscriptText } = require('../lib/transcript');
const { parseInboxLines } = require('../lib/inbox');
const { isSafeAiEndpoint, BLOCKED_EXEC_EXTS, stripUserProfilePathsForBackup, expandUserProfilePaths } = require('../lib/security');
const { validateRendererSnapshot } = require('../lib/validation');

test('AI endpoint validation only accepts HTTPS or local HTTP endpoints', () => {
  assert.equal(isSafeAiEndpoint('https://api.example.test/v1'), true);
  assert.equal(isSafeAiEndpoint('http://localhost:11434/v1'), true);
  assert.equal(isSafeAiEndpoint('http://127.0.0.1:1234'), true);
  assert.equal(isSafeAiEndpoint('http://api.example.test'), false);
  assert.equal(isSafeAiEndpoint('file:///tmp/endpoint'), false);
  assert.equal(isSafeAiEndpoint('not a url'), false);
  assert.equal(isSafeAiEndpoint(''), true);
});

test('blocked local file types cover script, installer, disk-image, and macro-enabled formats', () => {
  for (const ext of ['.jar', '.msc', '.chm', '.url', '.appref-ms', '.iso', '.vhd', '.vhdx', '.docm', '.xlsm', '.pptm', '.settingcontent-ms', '.psm1', '.msix']) {
    assert.ok(BLOCKED_EXEC_EXTS.has(ext), ext + ' must be blocked');
  }
});

test('backup paths redact the local Windows profile and expand for the importing user', () => {
  const source = { courses: [{ rootPath: 'C:\\Users\\mahmoud\\Courses', items: [{ path: 'C:\\Users\\mahmoud\\Courses\\Day 1\\a.mp4' }] }], notes: [{ text: 'C:\\Users\\mahmoud\\private note' }] };
  const redacted = stripUserProfilePathsForBackup(source, 'C:\\Users\\mahmoud');
  assert.equal(redacted.courses[0].rootPath, '%USERPROFILE%\\Courses');
  assert.equal(redacted.courses[0].items[0].path, '%USERPROFILE%\\Courses\\Day 1\\a.mp4');
  assert.equal(source.courses[0].rootPath, 'C:\\Users\\mahmoud\\Courses');
  const expanded = expandUserProfilePaths(redacted, 'D:\\Users\\recipient');
  assert.equal(expanded.courses[0].rootPath, 'D:\\Users\\recipient\\Courses');
});

test('main-process snapshot validation rejects malformed collections, paths, endpoints, and oversized transcripts', () => {
  assert.equal(validateRendererSnapshot({ courses: 'not-an-array' }), 'Invalid save payload. courses must be a list.');
  assert.equal(validateRendererSnapshot({ courses: [{ id: 'c1', name: 'Course', rootPath: 'relative' }] }), 'Invalid course data or root path.');
  assert.equal(validateRendererSnapshot({ settings: { ai: { openaiBaseUrl: 'http://api.example.test' } } }), 'AI endpoints must use HTTPS or localhost.');
  const longText = 'x'.repeat(5_000_001);
  const oversized = { courses: [{ id: 'c1', name: 'Course', rootPath: path.resolve('course'), items: [{ id: 'i1', title: 'Lesson', transcript: { text: longText } }] }] };
  assert.equal(validateRendererSnapshot(oversized), 'Transcript exceeds the supported size.');
  assert.equal(validateRendererSnapshot({ courses: [{ id: 'c1', name: 'Course', rootPath: path.resolve('course'), items: [] }] }), null);
});

test('scanCourseFolder: relative-path id stability across moved folders & subfolder day grouping', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-scan-'));
  try {
    const rootA = path.join(tmp, 'locationA', 'JenkinsCourse');
    const rootB = path.join(tmp, 'locationB', 'JenkinsCourse');
    for (const root of [rootA, rootB]) {
      fs.mkdirSync(path.join(root, 'Day 1', 'Slides'), { recursive: true });
      fs.mkdirSync(path.join(root, 'Day 2'), { recursive: true });
      fs.mkdirSync(path.join(root, 'Day 10'), { recursive: true });
      fs.writeFileSync(path.join(root, 'Day 1', '01-intro.mp4'), 'v1');
      fs.writeFileSync(path.join(root, 'Day 1', 'Slides', 'deck.pdf'), '%PDF');
      fs.writeFileSync(path.join(root, 'Day 2', '02-pipelines.mp4'), 'v2');
      fs.writeFileSync(path.join(root, 'Day 10', '10-deploy.mp4'), 'v10');
      fs.writeFileSync(path.join(root, 'readme.pdf'), '%PDF');
    }

    const scanA = scanCourseFolder(rootA);
    const scanB = scanCourseFolder(rootB);

    assert.equal(scanA.items.length, 5);
    assert.deepEqual(
      scanA.items.map((i) => i.id),
      scanB.items.map((i) => i.id),
      'IDs should remain identical when course folder is moved'
    );

    const slide = scanA.items.find((i) => i.fileName === 'deck.pdf');
    assert.equal(slide.day, path.join('Day 1', 'Slides'), 'Nested subfolder should retain its relative grouping');
    assert.equal(slide.id, relIdFor(rootA, path.join(rootA, 'Day 1', 'Slides', 'deck.pdf')));
    assert.notEqual(slide.id, idFor(path.join(rootA, 'Day 1', 'Slides', 'deck.pdf')));

    const daysInOrder = scanA.items.map((i) => i.day);
    assert.ok(daysInOrder.indexOf('Day 1') < daysInOrder.indexOf('Day 2'));
    assert.ok(daysInOrder.indexOf('Day 2') < daysInOrder.indexOf('Day 10'));
    assert.ok(naturalCompare('Day 2', 'Day 10') < 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('removeCourseFromData: removes notes, flashcards, quizzes, quizAttempts and detaches askMuse/commands/interview', () => {
  const data = {
    courses: [{ id: 'c1', name: 'Jenkins' }, { id: 'c2', name: 'Docker' }],
    notes: [{ id: 'n1', courseId: 'c1' }, { id: 'n2', courseId: 'c2' }],
    flashcards: [{ id: 'f1', courseId: 'c1' }, { id: 'f2', courseId: 'c2' }],
    askMuse: [{ id: 'a1', courseId: 'c1', itemId: 'i1' }, { id: 'a2', courseId: 'c2', itemId: 'i2' }],
    quizzes: [{ id: 'q1', courseId: 'c1' }, { id: 'q2', courseId: 'c2' }],
    quizAttempts: [{ id: 'qa1', courseId: 'c1' }, { id: 'qa2', courseId: 'c2' }],
    commands: [{ id: 'cmd1', sourceCourseId: 'c1', sourceItemId: 'i1' }, { id: 'cmd2', sourceCourseId: 'c2', sourceItemId: 'i2' }],
    interview: [{ id: 'iv1', courseId: 'c1' }, { id: 'iv2', courseId: 'c2' }],
  };

  const res = removeCourseFromData(data, 'c1');
  assert.equal(res.ok, true);
  assert.equal(data.courses.length, 1);
  assert.deepEqual(data.notes.map((x) => x.id), ['n2']);
  assert.deepEqual(data.flashcards.map((x) => x.id), ['f2']);
  assert.deepEqual(data.quizzes.map((x) => x.id), ['q2']);
  assert.deepEqual(data.quizAttempts.map((x) => x.id), ['qa2']);
  assert.equal(data.askMuse[0].courseId, null);
  assert.equal(data.askMuse[0].itemId, null);
  assert.equal(data.askMuse[1].courseId, 'c2');
  assert.equal(data.commands[0].sourceCourseId, null);
  assert.equal(data.commands[0].sourceItemId, null);
  assert.equal(data.commands[1].sourceCourseId, 'c2');
  assert.equal(data.interview[0].courseId, null);
  assert.equal(data.interview[1].courseId, 'c2');
});

test('transcription results bind to the current course and lesson after a state replacement', () => {
  const oldCourse = { id: 'c1', items: [{ id: 'i1', transcript: null }] };
  const data = { courses: [{ id: 'c1', items: [{ id: 'i1', transcript: null }] }] };
  const transcript = { text: 'latest result', segments: [] };
  const updated = setLessonTranscript(data, oldCourse.id, oldCourse.items[0].id, transcript);
  assert.equal(updated.item, data.courses[0].items[0]);
  assert.equal(updated.item.transcript.text, 'latest result');
  assert.equal(oldCourse.items[0].transcript, null);
  assert.equal(setLessonTranscript({ courses: [] }, 'c1', 'i1', transcript), null);
});

test('parseTranscriptText: parses multi-line .srt and .vtt transcripts', () => {
  const srt = `1\n00:00:01,000 --> 00:00:04,000\nWelcome to Jenkins.\n\n2\n00:00:05,000 --> 00:00:08,000\n<b>Declarative</b> pipelines use a Jenkinsfile.\n`;
  const r1 = parseTranscriptText(srt, 'lesson.srt');
  assert.equal(r1.ok, true);
  assert.equal(r1.text, 'Welcome to Jenkins. Declarative pipelines use a Jenkinsfile.');

  const vtt = `WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nDocker containers package apps cleanly.\n\nNOTE comment line\n\n00:00:05.000 --> 00:00:08.000\nImages are built from layers.\n`;
  const r2 = parseTranscriptText(vtt, 'lesson.vtt');
  assert.equal(r2.ok, true);
  assert.equal(r2.text, 'Docker containers package apps cleanly. Images are built from layers.');
});

test('parseInboxLines & duplicate detection', () => {
  const raw = `# comment\nterm: ArgoCD\nhttps://example.com/video\nlink: https://docs.k8s.io\nnote: Check pod logs with kubectl\nHelm\n`;
  const parsed = parseInboxLines(raw);
  assert.equal(parsed.length, 5);
  assert.deepEqual(parsed.map((x) => x.kind), ['term', 'link', 'link', 'note', 'term']);

  const existingDone = [{ text: 'ArgoCD', kind: 'term', status: 'done' }];
  const newOnly = parsed.filter((p) => !existingDone.some((x) => x.text === p.text && x.kind === p.kind));
  assert.equal(newOnly.length, 4, 'Already done item should not be re-imported');
});
