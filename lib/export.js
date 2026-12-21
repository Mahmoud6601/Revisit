// Obsidian / Markdown vault exporter & Anki (.apkg + .csv) exporter — pure Node.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { DatabaseSync } = require('node:sqlite');

function sanitizeFileName(name) {
  const clean = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 80);
  return clean || 'untitled';
}

function uniqueOutputPath(dir, fileName, used) {
  const ext = path.extname(fileName);
  const stem = path.basename(fileName, ext);
  let candidate = path.join(dir, fileName);
  let suffix = 1;
  while (used.has(candidate.toLowerCase()) || fs.existsSync(candidate)) {
    suffix++;
    candidate = path.join(dir, stem + ' (' + suffix + ')' + ext);
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function escapeRegExp(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fmtSec(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function naturalCompare(a, b) {
  return String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });
}

function linkTermsAsWikilinks(text, terms) {
  const src = String(text || '');
  const list = (Array.isArray(terms) ? terms : [])
    .map((t) => String(t && t.name || '').trim())
    .filter((name) => name.length >= 2)
    .sort((a, b) => b.length - a.length)
    .filter((name, index, all) => all.findIndex((candidate) => candidate.toLowerCase() === name.toLowerCase()) === index);
  if (!src || !list.length) return src;

  // Mask code, inline code, and existing wikilinks before matching.
  const protectedParts = [];
  const masked = src.replace(/(```[\s\S]*?```|`[^`\n]+`|\[\[[^\]]+\]\])/g, (part) => {
    const token = '\u0000' + protectedParts.length + '\u0000';
    protectedParts.push(part);
    return token;
  });
  const byLower = new Map(list.map((name) => [name.toLowerCase(), name]));
  const re = new RegExp('(?<![\\w\[])(?:' + list.map(escapeRegExp).join('|') + ')(?![\\w\]])', 'gi');
  const linked = masked.replace(re, (match) => '[[' + (byLower.get(match.toLowerCase()) || match) + ']]');
  return linked.replace(/\u0000(\d+)\u0000/g, (_, index) => protectedParts[Number(index)]);
}
function buildCourseMarkdown(course, { notes = [], terms = [], commands = [] } = {}) {
  const c = course || {};
  const items = c.items || [];
  const doneCount = items.filter((i) => i.completed).length;
  const pct = items.length ? Math.round((doneCount / items.length) * 100) : 0;
  const courseNotes = (notes || []).filter((n) => n.courseId === c.id);
  const courseCmds = (commands || []).filter((cmd) => cmd.sourceCourseId === c.id);

  const lines = [
    '---',
    `title: "${String(c.name || 'Course').replace(/"/g, '\\"')}"`,
    'type: course',
    `progress: ${pct}`,
    `lessons_done: ${doneCount}`,
    `lessons_total: ${items.length}`,
    `exported: "${new Date().toISOString().slice(0, 10)}"`,
    'tags: [revisit, course]',
    '---',
    '',
    `# ${c.name || 'Course'}`,
    '',
    `- **Progress:** ${pct}% (${doneCount}/${items.length} lessons)`,
    c.rootPath ? `- **Folder:** \`${c.rootPath}\`` : '',
    '',
    '## Lessons',
    '',
  ].filter((x) => x !== undefined);

  const byDay = {};
  for (const it of items) {
    (byDay[it.day || 'General'] = byDay[it.day || 'General'] || []).push(it);
  }
  for (const day of Object.keys(byDay).sort(naturalCompare)) {
    lines.push(`### ${day}`, '');
    for (const it of byDay[day]) {
      const mark = it.completed ? 'x' : ' ';
      const extra = it.positionSec ? ` *(at ${fmtSec(it.positionSec)})*` : (it.pdfPage > 1 ? ` *(page ${it.pdfPage})*` : '');
      lines.push(`- [${mark}] ${it.title} \`${it.kind}\`${extra}`);
    }
    lines.push('');
  }

  if (courseNotes.length) {
    lines.push('## Notes', '');
    for (const n of courseNotes) {
      const it = items.find((i) => i.id === n.itemId);
      const header = it ? `**${it.title}** @ \`${fmtSec(n.timestampSec || 0)}\`` : '**General Note**';
      const tags = (n.tags || []).map((t) => `#${String(t).replace(/\s+/g, '-')}`).join(' ');
      lines.push(`- ${header}${tags ? ' ' + tags : ''}`);
      lines.push('');
      lines.push(linkTermsAsWikilinks(n.text || '', terms));
      lines.push('');
    }
  }

  if (courseCmds.length) {
    lines.push('## Commands', '');
    for (const cmd of courseCmds) {
      lines.push(`- \`${cmd.command}\`${cmd.description ? ' — ' + cmd.description : ''}`);
    }
    lines.push('');
  }

  const withTr = items.filter((i) => i.transcript && i.transcript.text);
  if (withTr.length) {
    lines.push('## Transcripts', '');
    for (const it of withTr) {
      lines.push(`### ${it.title}`, '', linkTermsAsWikilinks(it.transcript.text, terms), '');
    }
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

function exportCourseToObsidianVault(targetDir, course, { notes = [], terms = [], commands = [] } = {}) {
  const base = String(targetDir || '').trim();
  if (!base) return { ok: false, error: 'Target folder is required.' };
  const c = course || {};
  let courseDir = path.join(base, sanitizeFileName(c.name || 'Course'));
  let courseSuffix = 1;
  while (fs.existsSync(courseDir)) { courseSuffix++; courseDir = path.join(base, sanitizeFileName(c.name || 'Course') + ' (' + courseSuffix + ')'); }
  const lessonsDir = path.join(courseDir, 'Lessons');
  const termsDir = path.join(courseDir, 'Terms');
  fs.mkdirSync(lessonsDir, { recursive: true });
  fs.mkdirSync(termsDir, { recursive: true });

  let filesWritten = 0;
  const usedPaths = new Set();
  const indexMd = buildCourseMarkdown(c, { notes, terms, commands });
  fs.writeFileSync(path.join(courseDir, 'index.md'), indexMd, 'utf8');
  filesWritten++;

  const courseNotes = (notes || []).filter((n) => n.courseId === c.id);
  for (const it of c.items || []) {
    const itemNotes = courseNotes.filter((n) => n.itemId === it.id);
    const hasTr = it.transcript && it.transcript.text;
    if (!itemNotes.length && !hasTr) continue;
    const lessonLines = [
      '---',
      `title: "${String(it.title || 'Lesson').replace(/"/g, '\\"')}"`,
      `course: ${JSON.stringify('[[' + (c.name || 'Course') + ']]')}`,
      `day: "${String(it.day || 'General').replace(/"/g, '\\"')}"`,
      `kind: ${it.kind || 'video'}`,
      '---',
      '',
      `# ${it.title}`,
      '',
    ];
    if (itemNotes.length) {
      lessonLines.push('## Notes', '');
      for (const n of itemNotes) {
        lessonLines.push(`### ⏱ ${fmtSec(n.timestampSec || 0)}`, '', linkTermsAsWikilinks(n.text || '', terms), '');
      }
    }
    if (hasTr) {
      lessonLines.push('## Transcript', '', linkTermsAsWikilinks(it.transcript.text, terms), '');
    }
    fs.writeFileSync(uniqueOutputPath(lessonsDir, sanitizeFileName(it.title) + '.md', usedPaths), lessonLines.join('\n'), 'utf8');
    filesWritten++;
  }

  for (const t of terms || []) {
    if (!t || !t.name) continue;
    const b = t.brief || {};
    const termMd = [
      '---',
      `term: "${String(t.name).replace(/"/g, '\\"')}"`,
      `status: ${t.status || 'new'}`,
      'tags: [revisit, term]',
      '---',
      '',
      `# ${t.name}`,
      '',
      b.definition ? `- **Definition:** ${b.definition}` : '',
      b.usedFor ? `- **Used for:** ${b.usedFor}` : '',
      b.example ? `- **Example:** ${b.example}` : '',
      b.whenToLearn ? `- **When to learn:** ${b.whenToLearn}` : '',
      b.whereToLearn ? `- **Where to learn:** ${b.whereToLearn}` : '',
      t.museAnswer ? `\n## Muse Answer\n\n${t.museAnswer}` : '',
    ].filter(Boolean).join('\n') + '\n';
    fs.writeFileSync(uniqueOutputPath(termsDir, sanitizeFileName(t.name) + '.md', usedPaths), termMd, 'utf8');
    filesWritten++;
  }

  return { ok: true, dir: courseDir, filesWritten };
}

function csvEscape(v) {
  let s = String(v == null ? '' : v).replace(/\r\n/g, '\n');
  if (/^\s*[=+@-]/.test(s)) s = "'" + s;
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildAnkiCsv(flashcards, courses = []) {
  const courseMap = new Map((courses || []).map((c) => [c.id, sanitizeFileName(c.name).replace(/\s+/g, '_')]));
  const rows = ['Front,Back,Tags'];
  for (const f of flashcards || []) {
    const tags = ['revisit', f.source || 'note'];
    if (f.courseId && courseMap.has(f.courseId)) tags.push(courseMap.get(f.courseId));
    rows.push([csvEscape(f.front || ''), csvEscape(f.back || ''), csvEscape(tags.join(' '))].join(','));
  }
  return rows.join('\r\n') + '\r\n';
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function buildZipBuffer(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const ent of entries) {
    const nameBuf = Buffer.from(ent.name, 'utf8');
    const raw = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(String(ent.data || ''), 'utf8');
    const comp = zlib.deflateRawSync(raw);
    const crc = crc32(raw);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034B50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014B50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    locals.push(local, comp);
    centrals.push(central);
    offset += local.length + comp.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054B50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuf, eocd]);
}

function buildAnkiApkgBuffer(flashcards, deckName = 'Revisit Flashcards', tempDir = os.tmpdir()) {
  const workDir = fs.mkdtempSync(path.join(tempDir, 'revisit-anki-'));
  const dbFile = path.join(workDir, 'collection.anki2');
  let db = null;
  try {
    db = new DatabaseSync(dbFile);
    db.exec(`
      CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null);
      CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
      CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
      CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null);
      CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
    `);

    const nowSec = Math.floor(Date.now() / 1000);
    const nowMs = Date.now();
    const modelId = 1600000000001;
    const deckId = 1600000000002;
    const models = {
      [modelId]: {
        id: modelId,
        name: 'Basic',
        type: 0,
        mod: nowSec,
        usn: -1,
        sortf: 0,
        did: deckId,
        tmpls: [{ name: 'Card 1', ord: 0, qfmt: '{{Front}}', afmt: '{{FrontSide}}<hr id=answer>{{Back}}', bqfmt: '', bafmt: '' }],
        flds: [{ name: 'Front', ord: 0, sticky: false, rtl: false, font: 'Arial', size: 20 }, { name: 'Back', ord: 1, sticky: false, rtl: false, font: 'Arial', size: 20 }],
        css: '.card{font-family:arial;font-size:20px;text-align:center;}',
        tags: [],
      },
    };
    const decks = {
      1: { id: 1, name: 'Default', mod: nowSec, usn: 0, desc: '' },
      [deckId]: { id: deckId, name: String(deckName || 'Revisit'), mod: nowSec, usn: -1, desc: 'Exported from Revisit' },
    };
    const dconf = { 1: { id: 1, name: 'Default', mod: 0, usn: 0, maxTaken: 60 } };
    const conf = { activeDecks: [deckId], curDeck: deckId, newSpread: 0, collapseTime: 1200, timeLim: 0, estTimes: true, dueCounts: true, curModel: String(modelId) };

    db.prepare('INSERT INTO col VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      1, nowSec, nowMs, nowMs, 11, 0, 0, 0,
      JSON.stringify(conf), JSON.stringify(models), JSON.stringify(decks), JSON.stringify(dconf), '{}'
    );

    const insNote = db.prepare('INSERT INTO notes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const insCard = db.prepare('INSERT INTO cards VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');

    (flashcards || []).forEach((f, idx) => {
      const nid = nowMs + idx * 2;
      const cid = nid + 1;
      const front = String(f.front || '').trim();
      const back = String(f.back || '').trim();
      const flds = `${front}\x1f${back}`;
      const tags = ` revisit ${f.source || 'note'} `;
      const csum = parseInt(crypto.createHash('sha1').update(front, 'utf8').digest('hex').slice(0, 8), 16);
      insNote.run(nid, `rv-${idx}-${nid.toString(36)}`, modelId, nowSec, -1, tags, flds, front, csum, 0, '');
      const factor = Math.max(1300, Math.round((Number(f.ease) || 2.5) * 1000));
      const ivl = Math.max(0, Number(f.interval) || 0);
      const reps = Math.max(0, Number(f.repetitions) || 0);
      const dueDate = f.due ? new Date(String(f.due) + 'T00:00:00Z') : new Date();
      const dueDays = Number.isFinite(dueDate.getTime()) ? Math.max(1, Math.floor(dueDate.getTime() / 86400000)) : idx + 1;
      insCard.run(cid, nid, deckId, 0, nowSec, -1, ivl > 0 ? 2 : 0, ivl > 0 ? 2 : 0, ivl > 0 ? dueDays : idx + 1, ivl, factor, reps, 0, 0, 0, 0, 0, '');
    });

    db.close();
    db = null;
    const sqliteBytes = fs.readFileSync(dbFile);
    return buildZipBuffer([
      { name: 'collection.anki2', data: sqliteBytes },
      { name: 'media', data: '{}' },
    ]);
  } finally {
    if (db) { try { db.close(); } catch (_) {} }
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

module.exports = {
  sanitizeFileName,
  linkTermsAsWikilinks,
  buildCourseMarkdown,
  exportCourseToObsidianVault,
  buildAnkiCsv,
  buildZipBuffer,
  buildAnkiApkgBuffer,
};
