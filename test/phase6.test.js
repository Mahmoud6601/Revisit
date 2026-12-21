const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const {
  parseTranscriptText,
  segmentsToVtt,
  parseWhisperVerboseJson,
} = require('../lib/transcript');
const { RevisitStore } = require('../lib/store');

test('Phase 6: parseTranscriptText preserves timed segments for .srt', () => {
  const srt = `1
00:00:01,500 --> 00:00:04,200
Welcome to <b>Jenkins</b> pipelines in this module.

2
00:00:05,000 --> 00:00:09,000
Stages run builds, tests, and deployments cleanly.`;

  const res = parseTranscriptText(srt, 'lesson.srt');
  assert.equal(res.ok, true);
  assert.equal(res.segments.length, 2);
  assert.equal(res.segments[0].start, 1.5);
  assert.equal(res.segments[0].end, 4.2);
  assert.match(res.segments[0].text, /^Welcome to Jenkins pipelines/);
  assert.equal(res.segments[1].start, 5);
  assert.equal(res.segments[1].end, 9);
});

test('Phase 6: parseTranscriptText preserves timed segments for .vtt and ignores NOTE', () => {
  const vtt = `WEBVTT

NOTE intro comment

00:10.500 --> 00:14.000
Containers package application dependencies together.

00:15.000 --> 00:19.250
Kubernetes schedules those containers across nodes.`;

  const res = parseTranscriptText(vtt, 'lesson.vtt');
  assert.equal(res.ok, true);
  assert.equal(res.segments.length, 2);
  assert.equal(res.segments[0].start, 10.5);
  assert.equal(res.segments[0].end, 14);
  assert.equal(res.segments[1].start, 15);
  assert.equal(res.segments[1].end, 19.25);
});

test('Phase 6: parseTranscriptText auto-detects pasted SRT & timestamped .txt', () => {
  const pastedSrt = `1
00:01:00,000 --> 00:01:04,000
This pasted subtitle should retain its timing cues.`;
  const r1 = parseTranscriptText(pastedSrt, 'pasted.txt');
  assert.equal(r1.ok, true);
  assert.equal(r1.segments.length, 1);
  assert.equal(r1.segments[0].start, 60);

  const txt = `[00:05] First concept explained clearly in plain lines.\n[00:18] Second concept follows right after the first.`;
  const r2 = parseTranscriptText(txt, 'pasted.txt');
  assert.equal(r2.ok, true);
  assert.equal(r2.segments.length, 2);
  assert.equal(r2.segments[0].start, 5);
  assert.equal(r2.segments[0].end, 18);

  const plain = 'This is a normal plain-text transcript without any timestamps at all.';
  const r3 = parseTranscriptText(plain, 'plain.txt');
  assert.equal(r3.ok, true);
  assert.deepEqual(r3.segments, []);
});

test('Phase 6: segmentsToVtt & parseWhisperVerboseJson handle chunk offsets and whisper.cpp format', () => {
  const vtt = segmentsToVtt([{ start: 65.5, end: 70, text: 'Deploying to staging' }]);
  assert.match(vtt, /^WEBVTT/);
  assert.match(vtt, /00:01:05\.500 --> 00:01:10\.000/);

  const cloud = parseWhisperVerboseJson({
    text: 'Chunk two text.',
    segments: [{ start: 1.25, end: 4.75, text: ' Chunk two text. ' }],
  }, 1200);
  assert.equal(cloud.segments.length, 1);
  assert.equal(cloud.segments[0].start, 1201.25);
  assert.equal(cloud.segments[0].end, 1204.75);

  const cpp = parseWhisperVerboseJson({
    transcription: [{ offsets: { from: 2500, to: 6000 }, text: ' Local offline segment.' }],
  }, 0);
  assert.equal(cpp.segments.length, 1);
  assert.equal(cpp.segments[0].start, 2.5);
  assert.equal(cpp.segments[0].end, 6);
  assert.equal(cpp.text, 'Local offline segment.');
});

test('Phase 6: RevisitStore migrates legacy transcripts table and persists segments', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-p6-'));
  const dbPath = path.join(tmpDir, 'revisit.db');
  try {
    // Seed a Phase 3-5 schema without segments_json
    const seed = new DatabaseSync(dbPath);
    seed.exec(`
      CREATE TABLE transcripts (
        lesson_id TEXT PRIMARY KEY,
        course_id TEXT NOT NULL,
        text TEXT NOT NULL,
        source TEXT,
        date TEXT,
        file_name TEXT
      );
    `);
    seed.close();

    const defaultDataFn = () => ({
      courses: [], notes: [], terms: [], watchLater: [], flashcards: [], askMuse: [],
      quizzes: [], quizAttempts: [], commands: [], interview: [], captureInbox: [],
      settings: { theme: 'light', ai: {}, whisper: { mode: 'cloud', localBin: '', localModel: '', language: '' } },
      stats: { minutesPerDay: {}, streak: 0, lastActiveDate: '' },
    });

    const store = new RevisitStore(dbPath);
    const cols = store.db.prepare('PRAGMA table_info(transcripts)').all().map((c) => c.name);
    assert.ok(cols.includes('segments_json'));

    const d = defaultDataFn();
    d.courses.push({
      id: 'c1',
      name: 'Docker',
      rootPath: tmpDir,
      items: [{ id: 'l1', day: 'Day 01', title: 'Intro', kind: 'video', path: path.join(tmpDir, 'a.mp4') }],
    });
    store.saveFullSnapshot(d);
    const segs = [{ start: 2, end: 6, text: 'Hello Docker containers' }];
    store.upsertTranscript('c1', 'l1', { text: 'Hello Docker containers', source: 'local-whisper', date: '2026-11-24', segments: segs });

    const loaded = store.loadAll(defaultDataFn);
    assert.deepEqual(loaded.courses[0].items[0].transcript.segments, segs);
    assert.equal(loaded.courses[0].items[0].transcript.source, 'local-whisper');
    store.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
