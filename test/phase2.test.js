const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  KEY_MASK_SENTINEL,
  ENC_PREFIX,
  isSafeExternalUrl,
  isAllowedLocalPath,
  encryptAiKeysForStorage,
  decryptAiKeysInPlace,
  stripSecretsForBackup,
  maskSecretsForRenderer,
  restoreMaskedSecrets,
} = require('../lib/security');

const fakeCrypto = {
  isAvailable: () => true,
  encrypt: (s) => Buffer.from('ENC:' + s, 'utf8').toString('base64'),
  decrypt: (b) => {
    const dec = Buffer.from(b, 'base64').toString('utf8');
    if (!dec.startsWith('ENC:')) throw new Error('bad cipher');
    return dec.slice(4);
  },
};

test('isSafeExternalUrl: allows http/https and blocks dangerous protocols', () => {
  assert.equal(isSafeExternalUrl('https://muse.ai'), true);
  assert.equal(isSafeExternalUrl('http://localhost:8080/test'), true);
  assert.equal(isSafeExternalUrl('  https://example.com/a?b=1  '), true);

  assert.equal(isSafeExternalUrl('file:///C:/Windows/win.ini'), false);
  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
  assert.equal(isSafeExternalUrl('ms-msdt:/id PCWDiagnostic'), false);
  assert.equal(isSafeExternalUrl('smb://evil/share'), false);
  assert.equal(isSafeExternalUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeExternalUrl(''), false);
  assert.equal(isSafeExternalUrl(null), false);
});

test('isAllowedLocalPath: validates paths against registered courses/watchLater and blocks executables', () => {
  const root = path.resolve(path.join(process.cwd(), 'test-course-root'));
  const backup = path.resolve(path.join(process.cwd(), 'test-backup'));
  const data = {
    courses: [{
      id: 'c1',
      rootPath: root,
      items: [
        { id: 'i1', path: path.join(root, 'Day 01', 'lesson.mp4') },
        { id: 'i2', path: path.join(root, 'Day 01', 'evil.exe') },
      ],
    }],
    watchLater: [
      { id: 'w1', path: path.join(process.cwd(), 'standalone.mp4') },
      { id: 'w2', url: 'https://youtube.com/watch?v=123' },
    ],
    settings: {
      backupFolder: backup,
      captureInboxFile: path.join(backup, 'revisit-capture.txt'),
    },
  };

  assert.equal(isAllowedLocalPath(path.join(root, 'Day 01', 'lesson.mp4'), data), true);
  assert.equal(isAllowedLocalPath(path.join(root, 'Day 02', 'other.pdf'), data), true);
  assert.equal(isAllowedLocalPath(path.join(process.cwd(), 'standalone.mp4'), data), true);
  assert.equal(isAllowedLocalPath(path.join(backup, 'revisit-capture.txt'), data), true);

  assert.equal(isAllowedLocalPath(path.join(root, 'Day 01', 'evil.exe'), data, { allowExecutables: false }), false);
  assert.equal(isAllowedLocalPath(path.join(root, 'Day 01', 'script.ps1'), data, { allowExecutables: false }), false);
  assert.equal(isAllowedLocalPath(path.join(root, 'Day 01', 'evil.exe'), data, { allowExecutables: true }), true);
  assert.equal(isAllowedLocalPath(path.join(root, '..', 'outside.mp4'), data), false);
  assert.equal(isAllowedLocalPath('C:\\Windows\\System32\\cmd.exe', data), false);
  assert.equal(isAllowedLocalPath('', data), false);
});

test('stripSecretsForBackup: zeroes out all API keys without mutating source data', () => {
  const src = {
    courses: [{ id: 'c1' }],
    settings: {
      theme: 'dark',
      ai: { provider: 'openai-compatible', openaiKey: 'sk-secret', geminiKey: 'gm-secret', anthropicKey: 'ant-secret', model: 'gpt-4o-mini' },
    },
  };
  const stripped = stripSecretsForBackup(src);
  assert.equal(stripped.settings.ai.openaiKey, '');
  assert.equal(stripped.settings.ai.geminiKey, '');
  assert.equal(stripped.settings.ai.anthropicKey, '');
  assert.equal(stripped.settings.ai.model, 'gpt-4o-mini');
  assert.equal(src.settings.ai.openaiKey, 'sk-secret');
});

test('encryptAiKeysForStorage & decryptAiKeysInPlace: round-trip encryption', () => {
  const data = {
    settings: {
      ai: { provider: 'gemini', openaiKey: 'sk-123', geminiKey: 'gm-456', anthropicKey: '' },
    },
  };
  const encryptedAi = encryptAiKeysForStorage(data, fakeCrypto);
  assert.ok(encryptedAi.openaiKey.startsWith(ENC_PREFIX));
  assert.ok(encryptedAi.geminiKey.startsWith(ENC_PREFIX));
  assert.equal(encryptedAi.anthropicKey, '');
  assert.equal(data.settings.ai.openaiKey, 'sk-123', 'source object should not be mutated');

  // Re-encrypting already encrypted keys should be idempotent.
  const reEncrypted = encryptAiKeysForStorage({ settings: { ai: encryptedAi } }, fakeCrypto);
  assert.equal(reEncrypted.openaiKey, encryptedAi.openaiKey);

  const loaded = { settings: { ai: { ...encryptedAi } } };
  decryptAiKeysInPlace(loaded, fakeCrypto);
  assert.equal(loaded.settings.ai.openaiKey, 'sk-123');
  assert.equal(loaded.settings.ai.geminiKey, 'gm-456');
  assert.equal(loaded.settings.ai.anthropicKey, '');
});

test('maskSecretsForRenderer & restoreMaskedSecrets: masks non-empty keys and preserves on round-trip', () => {
  const mainData = {
    settings: {
      ai: { provider: 'openai-compatible', openaiKey: 'sk-real', geminiKey: '', anthropicKey: 'ant-real' },
    },
  };
  const masked = maskSecretsForRenderer(mainData);
  assert.equal(masked.settings.ai.openaiKey, KEY_MASK_SENTINEL);
  assert.equal(masked.settings.ai.geminiKey, '');
  assert.equal(masked.settings.ai.anthropicKey, KEY_MASK_SENTINEL);
  assert.equal(mainData.settings.ai.openaiKey, 'sk-real');

  // Renderer returns sentinel for unchanged key, new key for gemini, and clears anthropic.
  const fromRenderer = {
    settings: {
      ai: { provider: 'openai-compatible', openaiKey: KEY_MASK_SENTINEL, geminiKey: 'gm-new', anthropicKey: '' },
    },
  };
  restoreMaskedSecrets(fromRenderer, mainData);
  assert.equal(fromRenderer.settings.ai.openaiKey, 'sk-real');
  assert.equal(fromRenderer.settings.ai.geminiKey, 'gm-new');
  assert.equal(fromRenderer.settings.ai.anthropicKey, '');
});

function collectRendererJsFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...collectRendererJsFiles(full));
    else if (e.isFile() && e.name.endsWith('.js')) out.push(full);
  }
  return out;
}

test('static audit: zero inline event handlers remain in index.html or renderer JS files', () => {
  const appDir = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(appDir, 'renderer', 'index.html'), 'utf8');
  const inlineRe = /\bon(click|change|input|submit|keydown|keyup|keypress)\s*=/i;
  assert.equal(inlineRe.test(html), false, 'index.html must not contain inline event handlers');
  const jsFiles = collectRendererJsFiles(path.join(appDir, 'renderer'));
  assert.ok(jsFiles.length >= 9, 'expected modular renderer JS files');
  for (const file of jsFiles) {
    const js = fs.readFileSync(file, 'utf8');
    assert.equal(inlineRe.test(js), false, `${file} must not contain inline event handlers`);
    assert.equal(js.includes("setAttribute('onclick'"), false, `${file} must not call setAttribute(onclick)`);
  }
});
