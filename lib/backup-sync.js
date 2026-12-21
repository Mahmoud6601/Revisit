// Smart non-destructive backup merge, auto-backup retention pruning & schedule check (Phase 9)
const fs = require('fs');
const path = require('path');

function isBackupDue(lastAutoBackupAt, frequency, nowMs = Date.now()) {
  const freq = String(frequency || 'off').toLowerCase();
  if (freq !== 'daily' && freq !== 'weekly') return false;
  if (!lastAutoBackupAt) return true;
  const prev = Date.parse(lastAutoBackupAt);
  if (!Number.isFinite(prev)) return true;
  const intervalMs = freq === 'weekly' ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  return (nowMs - prev) >= intervalMs;
}

function pruneOldBackups(folder, retentionCount = 7) {
  const keep = Math.max(1, Math.min(100, Number(retentionCount) || 7));
  if (!folder || !fs.existsSync(folder)) return { removed: 0, kept: 0 };
  const files = fs.readdirSync(folder)
    .filter((f) => /^revisit-backup-.*\.json$/i.test(f))
    .map((f) => {
      const full = path.join(folder, f);
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(full).mtimeMs; } catch (_) {}
      return { name: f, full, mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));

  let removed = 0;
  for (let i = keep; i < files.length; i++) {
    try {
      fs.unlinkSync(files[i].full);
      removed++;
    } catch (_) {}
  }
  return { removed, kept: Math.min(keep, files.length) };
}

function mergeById(existingArr, incomingArr, mergeFn) {
  const out = [];
  const byId = new Map();
  for (const item of existingArr || []) {
    if (!item || !item.id) continue;
    const copy = { ...item };
    byId.set(copy.id, copy);
    out.push(copy);
  }
  for (const inc of incomingArr || []) {
    if (!inc || !inc.id) continue;
    const prev = byId.get(inc.id);
    if (!prev) {
      const copy = { ...inc };
      byId.set(copy.id, copy);
      out.push(copy);
    } else if (mergeFn) {
      const merged = mergeFn(prev, inc);
      const idx = out.indexOf(prev);
      if (idx !== -1) out[idx] = merged;
      byId.set(inc.id, merged);
    }
  }
  return out;
}

function mergeLessonItem(prev, inc) {
  const newerOpen = (!prev.lastOpenedAt || (inc.lastOpenedAt && inc.lastOpenedAt > prev.lastOpenedAt))
    ? inc.lastOpenedAt
    : prev.lastOpenedAt;
  const transcript = (prev.transcript && prev.transcript.text && (!inc.transcript || (prev.transcript.segments || []).length >= (inc.transcript.segments || []).length))
    ? prev.transcript
    : (inc.transcript || prev.transcript || null);
  return {
    ...inc,
    ...prev,
    duration: Math.max(Number(prev.duration) || 0, Number(inc.duration) || 0),
    positionSec: Math.max(Number(prev.positionSec) || 0, Number(inc.positionSec) || 0),
    completed: !!(prev.completed || inc.completed),
    pdfPage: Math.max(Number(prev.pdfPage) || 1, Number(inc.pdfPage) || 1),
    lastOpenedAt: newerOpen || null,
    transcript,
  };
}

function mergeBackupData(currentData, incomingBackup, defaultDataFn) {
  const base = defaultDataFn ? defaultDataFn() : {};
  const cur = currentData || base;
  const inc = incomingBackup || {};

  const merged = {
    ...base,
    ...cur,
    courses: mergeById(cur.courses, inc.courses, (pc, ic) => ({
      ...ic,
      ...pc,
      name: pc.nameLocked ? pc.name : (ic.nameLocked ? ic.name : (pc.name || ic.name)),
      nameLocked: !!(pc.nameLocked || ic.nameLocked),
      onlineLinks: mergeById(
        (pc.onlineLinks || []).map((l) => ({ ...l, id: l.url })),
        (ic.onlineLinks || []).map((l) => ({ ...l, id: l.url }))
      ).map(({ id: _drop, ...rest }) => rest),
      items: mergeById(pc.items, ic.items, mergeLessonItem),
    })),
    notes: mergeById(cur.notes, inc.notes),
    terms: mergeById(cur.terms, inc.terms, (pt, it) => ({
      ...it,
      ...pt,
      brief: (pt.brief && pt.brief.definition) ? pt.brief : (it.brief || pt.brief || {}),
      museAnswer: pt.museAnswer || it.museAnswer || undefined,
    })),
    watchLater: mergeById(cur.watchLater, inc.watchLater),
    flashcards: mergeById(cur.flashcards, inc.flashcards, (pf, ifc) => {
      const prevReview = Date.parse(pf.lastReviewed || '');
      const incomingReview = Date.parse(ifc.lastReviewed || '');
      const hasPrevReview = Number.isFinite(prevReview);
      const hasIncomingReview = Number.isFinite(incomingReview);
      const pickIncoming = hasPrevReview && hasIncomingReview && incomingReview !== prevReview
        ? incomingReview > prevReview
        : (ifc.repetitions || 0) > (pf.repetitions || 0);
      return pickIncoming ? { ...pf, ...ifc } : { ...ifc, ...pf };
    }),
    askMuse: mergeById(cur.askMuse, inc.askMuse, (pa, ia) => (pa.answer ? pa : ia)),
    quizzes: mergeById(cur.quizzes, inc.quizzes),
    quizAttempts: mergeById(cur.quizAttempts, inc.quizAttempts),
    commands: mergeById(cur.commands, inc.commands),
    interview: mergeById(cur.interview, inc.interview, (pi, ii) => (pi.confidence ? pi : ii)),
    captureInbox: mergeById(cur.captureInbox, inc.captureInbox, (px, ix) => (px.status === 'done' || ix.status === 'done' ? { ...px, status: 'done' } : px)),
    settings: {
      ...(base.settings || {}),
      ...(inc.settings || {}),
      ...(cur.settings || {}),
      // Never overwrite local AI keys or whisper binaries from a backup
      ai: { ...((base.settings && base.settings.ai) || {}), ...((cur.settings && cur.settings.ai) || {}) },
      whisper: { ...((base.settings && base.settings.whisper) || {}), ...((cur.settings && cur.settings.whisper) || {}) },
    },
    stats: {
      ...(base.stats || {}),
      minutesPerDay: { ...((inc.stats && inc.stats.minutesPerDay) || {}), ...((cur.stats && cur.stats.minutesPerDay) || {}) },
      reviewsPerDay: { ...((inc.stats && inc.stats.reviewsPerDay) || {}), ...((cur.stats && cur.stats.reviewsPerDay) || {}) },
      streak: Math.max((cur.stats && cur.stats.streak) || 0, (inc.stats && inc.stats.streak) || 0),
      lastActiveDate: [cur.stats && cur.stats.lastActiveDate, inc.stats && inc.stats.lastActiveDate].filter(Boolean).sort().pop() || '',
    },
  };

  for (const k of Object.keys((inc.stats && inc.stats.minutesPerDay) || {})) {
    const a = Number((cur.stats && cur.stats.minutesPerDay && cur.stats.minutesPerDay[k]) || 0);
    const b = Number(inc.stats.minutesPerDay[k] || 0);
    merged.stats.minutesPerDay[k] = Math.max(a, b);
  }
  for (const k of Object.keys((inc.stats && inc.stats.reviewsPerDay) || {})) {
    const a = Number((cur.stats && cur.stats.reviewsPerDay && cur.stats.reviewsPerDay[k]) || 0);
    const b = Number(inc.stats.reviewsPerDay[k] || 0);
    merged.stats.reviewsPerDay[k] = Math.max(a, b);
  }

  return merged;
}

function readLatestValidBackup(folders, validate, defaultDataFn) {
  const candidates = [];
  for (const folder of new Set(folders || [])) {
    try {
      for (const name of fs.readdirSync(folder)) {
        if (!/^revisit-backup-.*\.json$/i.test(name)) continue;
        const full = path.join(folder, name);
        candidates.push({ full, time: fs.statSync(full).mtimeMs });
      }
    } catch (_) {}
  }
  candidates.sort((a, b) => b.time - a.time);
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate.full, 'utf8'));
      const base = defaultDataFn();
      const restored = { ...base, ...parsed, settings: { ...(base.settings || {}), ...(parsed.settings || {}) } };
      restored.settings.ai = { ...((base.settings && base.settings.ai) || {}), ...((parsed.settings || {}).ai || {}) };
      restored.settings.whisper = { ...((base.settings && base.settings.whisper) || {}), ...((parsed.settings || {}).whisper || {}) };
      if (validate(restored)) continue;
      return restored;
    } catch (_) {}
  }
  return null;
}

module.exports = {
  isBackupDue,
  pruneOldBackups,
  mergeBackupData,
  readLatestValidBackup,
};
