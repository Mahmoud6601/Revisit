// Pure-Node helpers for Revisit: folder scanning, natural sort, progress.
// Kept dependency-free so `npm test` can exercise them without Electron.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.webm', '.mov', '.avi', '.wmv', '.m4v', '.mpg', '.mpeg', '.ts']);
const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.opus', '.m4b', '.flac', '.aac']);
const PDF_EXTS = new Set(['.pdf']);
const DOCUMENT_EXTS = new Set(['.epub', '.pptx', '.docx', '.srt', '.vtt', '.ass', '.ssa']);

function kindFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (PDF_EXTS.has(ext)) return 'pdf';
  if (DOCUMENT_EXTS.has(ext)) return 'document';
  return null;
}

/** Natural sort: Day 2 < Day 10, Lesson 1 < Lesson 10. */
function naturalCompare(a, b) {
  const ax = String(a), bx = String(b);
  const re = /(\d+)|(\D+)/g;
  const am = ax.match(re) || [], bm = bx.match(re) || [];
  for (let i = 0; i < Math.max(am.length, bm.length); i++) {
    if (am[i] === undefined) return -1;
    if (bm[i] === undefined) return 1;
    const an = Number(am[i]), bn = Number(bm[i]);
    if (!Number.isNaN(an) && !Number.isNaN(bn) && /^\d+$/.test(am[i]) && /^\d+$/.test(bm[i])) {
      if (an !== bn) return an - bn;
    } else {
      const c = am[i].localeCompare(bm[i]);
      if (c !== 0) return c;
    }
  }
  return 0;
}

function idFor(p) { return crypto.createHash('sha1').update(p).digest('hex').slice(0, 16); }

/** Stable ID based on path relative to the course root so moving a folder preserves progress. */
function relIdFor(rootPath, fullPath) {
  const rel = path.relative(rootPath, fullPath).replace(/\\/g, '/');
  return idFor(rel);
}

function titleFrom(fileName) {
  return path.basename(fileName, path.extname(fileName)).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Scan a course root folder.
 * Layout expected: <root>/Day 01/video.mp4, <root>/Day 02/..., files directly
 * in the root are grouped under day "General". Sub-folders that are not
 * day-like are still treated as a group named after the folder.
 * Returns { name, items: [{id, day, title, kind, path, fileName}] }.
 * Missing folder -> { error: 'missing', name } (never throws for that case).
 */
function scanCourseFolder(rootPath) {
  const name = path.basename(rootPath);
  if (!fs.existsSync(rootPath)) return { name, error: 'missing', items: [] };
  const items = [];
  let readError = null;
  const walkDir = (dir, day) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch (e) { readError = readError || { path: dir, message: e.message }; return; }
    entries.sort((a, b) => naturalCompare(a.name, b.name));
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        // One level of grouping; deeper nesting is flattened into the same day.
        walkDir(full, path.join(day, e.name));
      } else if (e.isFile()) {
        const kind = kindFor(full);
        if (!kind) continue;
        let size = 0;
        try { size = fs.statSync(full).size; }
        catch (e) { readError = readError || { path: full, message: e.message }; continue; }
        items.push({ id: relIdFor(rootPath, full), day, title: titleFrom(e.name), kind, path: full, fileName: e.name, size });
      }
    }
  };
  // Top-level: each sub-folder is a day/group; loose files are "General".
  let top;
  try { top = fs.readdirSync(rootPath, { withFileTypes: true }); }
  catch (e) { return { name, error: 'unreadable', items: [] }; }
  top.sort((a, b) => naturalCompare(a.name, b.name));
  for (const e of top) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(rootPath, e.name);
    if (e.isDirectory()) walkDir(full, e.name);
    else if (e.isFile() && kindFor(full)) {
      let size = 0;
      try { size = fs.statSync(full).size; }
      catch (e) { readError = readError || { path: full, message: e.message }; continue; }
      items.push({ id: relIdFor(rootPath, full), day: 'General', title: titleFrom(e.name), kind: kindFor(full), path: full, fileName: e.name, size });
    }
  }
  items.sort((a, b) => naturalCompare(a.day, b.day) || naturalCompare(a.title, b.title));
  if (readError) return { name, error: 'partial', details: readError, items: [] };
  return { name, items };
}

/** Progress: completed items / total items. Empty course = 0%. */
function progressPercent(items) {
  if (!items || items.length === 0) return 0;
  const done = items.filter((i) => i.completed).length;
  return Math.round((done / items.length) * 100);
}

function progressByDay(items) {
  const groups = {};
  for (const it of items || []) {
    groups[it.day] = groups[it.day] || { day: it.day, total: 0, done: 0 };
    groups[it.day].total++;
    if (it.completed) groups[it.day].done++;
  }
  return Object.values(groups)
    .sort((a, b) => naturalCompare(a.day, b.day))
    .map((g) => ({ ...g, percent: g.total ? Math.round((g.done / g.total) * 100) : 0 }));
}

async function scanCourseFolderAsync(rootPath) {
  const name = path.basename(rootPath);
  try {
    await fs.promises.access(rootPath);
  } catch (_) {
    return { name, error: 'missing', items: [] };
  }
  const items = [];
  let readError = null;
  const walkDir = async (dir, day) => {
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
    catch (e) { readError = readError || { path: dir, message: e.message }; return; }
    entries.sort((a, b) => naturalCompare(a.name, b.name));
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await walkDir(full, path.join(day, e.name));
      } else if (e.isFile()) {
        const kind = kindFor(full);
        if (!kind) continue;
        let size = 0;
        try { size = (await fs.promises.stat(full)).size; }
        catch (e) { readError = readError || { path: full, message: e.message }; continue; }
        items.push({ id: relIdFor(rootPath, full), day, title: titleFrom(e.name), kind, path: full, fileName: e.name, size });
      }
    }
  };
  let top;
  try { top = await fs.promises.readdir(rootPath, { withFileTypes: true }); }
  catch (_) { return { name, error: 'unreadable', items: [] }; }
  top.sort((a, b) => naturalCompare(a.name, b.name));
  for (const e of top) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(rootPath, e.name);
    if (e.isDirectory()) await walkDir(full, e.name);
    else if (e.isFile() && kindFor(full)) {
      let size = 0;
      try { size = (await fs.promises.stat(full)).size; }
      catch (e) { readError = readError || { path: full, message: e.message }; continue; }
      items.push({ id: relIdFor(rootPath, full), day: 'General', title: titleFrom(e.name), kind: kindFor(full), path: full, fileName: e.name, size });
    }
  }
  items.sort((a, b) => naturalCompare(a.day, b.day) || naturalCompare(a.title, b.title));
  if (readError) return { name, error: 'partial', details: readError, items: [] };
  return { name, items };
}

module.exports = { scanCourseFolder, scanCourseFolderAsync, naturalCompare, progressPercent, progressByDay, kindFor, titleFrom, idFor, relIdFor };
