const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { validatePngDataUrl, isAllowedLocalPath } = require('../lib/security');
const { SPEED_STEPS, stepPlaybackRate, computeLoopTarget, getAdjacentLessons } = require('../renderer/src/utils');

test('validatePngDataUrl: accepts valid PNG and rejects invalid payloads', () => {
  const validPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const okRes = validatePngDataUrl('data:image/png;base64,' + validPng.toString('base64'));
  assert.equal(okRes.ok, true);
  assert.equal(okRes.buffer.subarray(0, 4).toString('hex'), '89504e47');

  assert.equal(validatePngDataUrl('data:image/jpeg;base64,/9j/4AAQ').ok, false);
  assert.equal(validatePngDataUrl('data:image/png;base64,' + Buffer.from('not-a-png').toString('base64')).ok, false);
  assert.equal(validatePngDataUrl('data:image/png;base64,' + validPng.toString('base64'), 10).ok, false);
  assert.equal(validatePngDataUrl(null).ok, false);
});

test('isAllowedLocalPath: extraDirs allows saved attachments PNG while blocking executables and outside paths', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-att-'));
  try {
    const attachmentsDir = path.join(tmp, 'attachments');
    const shotPath = path.join(attachmentsDir, 'shot-1.png');
    const exePath = path.join(attachmentsDir, 'evil.exe');
    const outsidePath = path.join(tmp, 'other.png');

    assert.equal(isAllowedLocalPath(shotPath, {}, { allowExecutables: false, extraDirs: [attachmentsDir] }), true);
    assert.equal(isAllowedLocalPath(exePath, {}, { allowExecutables: false, extraDirs: [attachmentsDir] }), false);
    assert.equal(isAllowedLocalPath(outsidePath, {}, { allowExecutables: false, extraDirs: [attachmentsDir] }), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('stepPlaybackRate: steps cleanly within SPEED_STEPS and clamps at bounds', () => {
  assert.deepEqual(SPEED_STEPS, [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5]);
  assert.equal(stepPlaybackRate(1, 1), 1.25);
  assert.equal(stepPlaybackRate(1, -1), 0.75);
  assert.equal(stepPlaybackRate(0.75, -1), 0.75);
  assert.equal(stepPlaybackRate(2.5, 1), 2.5);
  assert.equal(stepPlaybackRate(1.5, 1), 1.75);
});

test('computeLoopTarget: loops back to A only when B > A + 0.25 and currentTime >= B', () => {
  assert.equal(computeLoopTarget(15, 5, 12), 5);
  assert.equal(computeLoopTarget(12, 5, 12), 5);
  assert.equal(computeLoopTarget(10, 5, 12), null);
  assert.equal(computeLoopTarget(10, 5, null), null);
  assert.equal(computeLoopTarget(10, 5, 5.1), null);
});

test('getAdjacentLessons: returns natural-sorted prev and next lessons with null at boundaries', () => {
  const items = [
    { id: 'c', day: 'Day 10', title: '01 - Deploy' },
    { id: 'a', day: 'Day 1', title: '01 - Intro' },
    { id: 'b', day: 'Day 2', title: '01 - Pipelines' },
  ];

  const first = getAdjacentLessons(items, 'a');
  assert.equal(first.prev, null);
  assert.equal(first.next.id, 'b');
  assert.equal(first.index, 0);
  assert.equal(first.total, 3);

  const mid = getAdjacentLessons(items, 'b');
  assert.equal(mid.prev.id, 'a');
  assert.equal(mid.next.id, 'c');

  const last = getAdjacentLessons(items, 'c');
  assert.equal(last.prev.id, 'b');
  assert.equal(last.next, null);
});
