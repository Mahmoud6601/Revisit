const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const utils = require('../renderer/src/utils');

const EXPECTED_MODULES = [
  'src/utils.js',
  'src/state.js',
  'src/components/modals.js',
  'src/components/player.js',
  'src/components/transcript.js',
  'src/components/chat.js',
  'src/components/markdown.js',
  'src/components/productivity.js',
  'src/views/dashboard.js',
  'src/views/courses.js',
  'src/views/terms.js',
  'src/views/review.js',
  'src/views/tools.js',
  'src/actions/courses.js',
  'src/actions/study.js',
  'src/main.js',
];

test('modular frontend structure: obsolete app.js removed, all src modules present and bounded in size', () => {
  const rendererDir = path.join(__dirname, '..', 'renderer');
  assert.equal(fs.existsSync(path.join(rendererDir, 'app.js')), false, 'monolithic renderer/app.js should be removed');

  for (const rel of EXPECTED_MODULES) {
    const full = path.join(rendererDir, rel);
    assert.equal(fs.existsSync(full), true, `missing module ${rel}`);
    const lines = fs.readFileSync(full, 'utf8').split('\n').length;
    assert.ok(lines <= 470, `${rel} should stay modular (got ${lines} lines)`);
  }
});

test('global scope hygiene: zero window.<name> assignments in renderer/src', () => {
  const rendererSrc = path.join(__dirname, '..', 'renderer', 'src');
  const walk = (dir) => {
    const out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) out.push(...walk(full));
      else if (e.isFile() && e.name.endsWith('.js')) out.push(full);
    }
    return out;
  };
  for (const f of walk(rendererSrc)) {
    const code = fs.readFileSync(f, 'utf8');
    assert.equal(/\bwindow\.[a-zA-Z0-9_]+\s*=/.test(code), false, `${f} must not assign globals to window`);
  }
});

test('renderer/src/utils.js: escaping, formatting, naturalCompare, and toFileUrl', () => {
  assert.equal(utils.normalizeDailyReviewLimit(0), 0);
  assert.equal(utils.normalizeDailyReviewLimit(7), 7);
  assert.equal(utils.normalizeDailyReviewLimit(undefined), 30);
  assert.equal(utils.shouldAutoCompleteAtEnd('i1', false, null), true);
  assert.equal(utils.shouldAutoCompleteAtEnd('i1', false, 'i1'), false);
  assert.equal(utils.shouldAutoCompleteAtEnd('i1', true, null), false);
  assert.equal(utils.clampPdfPage(99, 12), 12);
  assert.equal(utils.clampPdfPage(0, 12), 1);
  assert.equal(utils.esc(`<script>"a"&'b'</script>`), '&lt;script&gt;&quot;a&quot;&amp;&#39;b&#39;&lt;/script&gt;');
  assert.equal(utils.fmtTime(65), '1:05');
  assert.equal(utils.fmtTime(3661), '1:01:01');
  assert.ok(utils.naturalCompare('Day 2', 'Day 10') < 0);
  assert.equal(utils.isRtl('مرحبا Docker'), true);
  assert.equal(utils.isRtl('Docker only'), false);
  const url = utils.toFileUrl("D:\\Courses\\C# & Node's 100%\\01 - Intro?.mp4");
  assert.equal(url.startsWith('file:///D:/Courses/'), true);
  assert.equal(url.includes('%23'), true);
  assert.equal(url.includes('%3F'), true);
  assert.equal(url.includes('%25'), true);
});

test('preload.js: IPC event subscriptions return cleanup functions', () => {
  const preload = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  assert.equal(preload.includes('removeListener'), true);
});
