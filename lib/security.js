// Security helpers for Revisit — pure Node, dependency-free, unit-tested.
const path = require('path');

const AI_SECRET_KEYS = ['openaiKey', 'geminiKey', 'anthropicKey'];
const ENC_PREFIX = 'enc:v1:';
const KEY_MASK_SENTINEL = '__REVISIT_SAVED_KEY__';
const BLOCKED_EXEC_EXTS = new Set([
  '.exe', '.bat', '.cmd', '.com', '.msi', '.ps1', '.vbs', '.vbe',
  '.js', '.jse', '.wsf', '.wsh', '.scr', '.pif', '.hta', '.reg',
  '.lnk', '.cpl', '.dll', '.jar', '.msc', '.chm', '.url', '.appref-ms',
  '.iso', '.vhd', '.vhdx', '.docm', '.xlsm', '.pptm', '.settingcontent-ms',
  '.psm1', '.psd1', '.sh', '.bash', '.zsh', '.command', '.dmg', '.pkg',
  '.deb', '.rpm', '.appx', '.msix', '.msixbundle', '.gadget', '.application',
  '.xll', '.xlam', '.dotm', '.potm', '.ppam', '.sct', '.wsc'
]);

function isSafeExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch (_) {
    return false;
  }
}

function isSafeAiEndpoint(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return true;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'https:') return true;
    const host = parsed.hostname.toLowerCase();
    return parsed.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost'));
  } catch (_) { return false; }
}

function normPath(p) {
  const resolved = path.resolve(String(p));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isAllowedLocalPath(filePath, data, opts = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) return false;
  let resolved;
  try {
    resolved = path.resolve(filePath);
  } catch (_) {
    return false;
  }
  if (!opts.allowExecutables) {
    const ext = path.extname(resolved).toLowerCase();
    if (BLOCKED_EXEC_EXTS.has(ext)) return false;
  }
  const target = normPath(resolved);
  const d = data || {};
  const exactPaths = [];
  const rootDirs = [];

  for (const c of d.courses || []) {
    if (c && c.rootPath) rootDirs.push(c.rootPath);
    for (const it of (c && c.items) || []) {
      if (it && it.path) exactPaths.push(it.path);
    }
  }
  for (const w of d.watchLater || []) {
    if (!w) continue;
    if (w.path) exactPaths.push(w.path);
    if (w.url && !/^https?:\/\//i.test(String(w.url).trim())) exactPaths.push(w.url);
  }
  if (d.settings && d.settings.captureInboxFile) exactPaths.push(d.settings.captureInboxFile);
  if (d.settings && d.settings.backupFolder) rootDirs.push(d.settings.backupFolder);
  for (const extra of opts.extraDirs || []) {
    if (extra) rootDirs.push(extra);
  }

  for (const ep of exactPaths) {
    try {
      if (target === normPath(ep)) return true;
    } catch (_) { /* ignore malformed entry */ }
  }
  for (const rd of rootDirs) {
    try {
      const nRoot = normPath(rd);
      if (target === nRoot) return true;
      const prefix = nRoot.endsWith(path.sep) ? nRoot : nRoot + path.sep;
      if (target.startsWith(prefix)) return true;
    } catch (_) { /* ignore malformed entry */ }
  }
  return false;
}

function encryptAiKeysForStorage(data, cryptoAdapter) {
  const ai = (data && data.settings && data.settings.ai) || {};
  const out = { ...ai };
  if (cryptoAdapter && cryptoAdapter.isAvailable()) {
    for (const k of AI_SECRET_KEYS) {
      const v = out[k];
      if (typeof v === 'string' && v && !v.startsWith(ENC_PREFIX) && v !== KEY_MASK_SENTINEL) {
        out[k] = ENC_PREFIX + cryptoAdapter.encrypt(v);
      }
    }
  }
  return out;
}

function decryptAiKeysInPlace(data, cryptoAdapter) {
  if (!data || !data.settings || !data.settings.ai) return data;
  if (!cryptoAdapter || !cryptoAdapter.isAvailable()) return data;
  const ai = data.settings.ai;
  for (const k of AI_SECRET_KEYS) {
    const v = ai[k];
    if (typeof v === 'string' && v.startsWith(ENC_PREFIX)) {
      try {
        ai[k] = cryptoAdapter.decrypt(v.slice(ENC_PREFIX.length));
      } catch (_) {
        ai[k] = '';
      }
    }
  }
  return data;
}

function stripSecretsForBackup(data) {
  const d = data || {};
  const settings = { ...(d.settings || {}) };
  const ai = { ...(settings.ai || {}) };
  for (const k of AI_SECRET_KEYS) ai[k] = '';
  settings.ai = ai;
  return { ...d, settings };
}

function mapProfilePathStrings(value, userProfile, replacement) {
  if (typeof value === 'string') {
    if (!userProfile) return value;
    const escaped = String(userProfile).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return value.replace(new RegExp(escaped, 'gi'), replacement);
  }
  if (Array.isArray(value)) return value.map((item) => mapProfilePathStrings(item, userProfile, replacement));
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = mapProfilePathStrings(item, userProfile, replacement);
  return out;
}

function stripUserProfilePathsForBackup(data, userProfile = process.env.USERPROFILE) {
  return mapProfilePathStrings(data, userProfile, '%USERPROFILE%');
}

function expandUserProfilePaths(data, userProfile = process.env.USERPROFILE) {
  return mapProfilePathStrings(data, '%USERPROFILE%', userProfile || '%USERPROFILE%');
}

function maskSecretsForRenderer(data) {
  const d = data || {};
  const settings = { ...(d.settings || {}) };
  const ai = { ...(settings.ai || {}) };
  for (const k of AI_SECRET_KEYS) ai[k] = ai[k] ? KEY_MASK_SENTINEL : '';
  settings.ai = ai;
  return { ...d, settings };
}

function restoreMaskedSecrets(nextData, currentData) {
  if (!nextData || !nextData.settings || !nextData.settings.ai) return nextData;
  const curAi = (currentData && currentData.settings && currentData.settings.ai) || {};
  for (const k of AI_SECRET_KEYS) {
    if (nextData.settings.ai[k] === KEY_MASK_SENTINEL) {
      nextData.settings.ai[k] = curAi[k] || '';
    }
  }
  return nextData;
}

function validatePngDataUrl(dataUrl, maxBytes = 8 * 1024 * 1024) {
  if (typeof dataUrl !== 'string') return { ok: false, error: 'Invalid image payload.' };
  const prefix = 'data:image/png;base64,';
  if (!dataUrl.startsWith(prefix)) return { ok: false, error: 'Only PNG data URLs are allowed.' };
  const b64 = dataUrl.slice(prefix.length).trim();
  if (!b64 || !/^[A-Za-z0-9+/=]+$/.test(b64)) return { ok: false, error: 'Invalid base64 PNG data.' };
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length || buf.length > maxBytes) return { ok: false, error: 'PNG size out of allowed bounds.' };
  const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_MAGIC)) {
    return { ok: false, error: 'Invalid PNG signature.' };
  }
  return { ok: true, buffer: buf };
}

module.exports = {
  AI_SECRET_KEYS,
  ENC_PREFIX,
  KEY_MASK_SENTINEL,
  BLOCKED_EXEC_EXTS,
  isSafeExternalUrl,
  isSafeAiEndpoint,
  isAllowedLocalPath,
  validatePngDataUrl,
  encryptAiKeysForStorage,
  decryptAiKeysInPlace,
  stripSecretsForBackup,
  stripUserProfilePathsForBackup,
  expandUserProfilePaths,
  maskSecretsForRenderer,
  restoreMaskedSecrets,
};
