// Transcript parsing — pure, no network, no Electron.
// Supports .srt / .vtt / timestamped .txt / Whisper verbose_json,
// preserving timed segments [{ start, end, text }] alongside plain text.

function stripTags(s) {
  return String(s || '').replace(/<[^>]*>/g, '').replace(/\{[^}]*\}/g, '').trim();
}

function parseTimestampToSec(ts) {
  const m = String(ts || '').trim().replace(/^\[|\]$/g, '').match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?(?:[.,](\d{1,3}))?$/);
  if (!m) return null;
  let hours = 0;
  let mins = 0;
  let secs = 0;
  if (m[3] !== undefined) {
    hours = Number(m[1]);
    mins = Number(m[2]);
    secs = Number(m[3]);
  } else {
    mins = Number(m[1]);
    secs = Number(m[2]);
  }
  const ms = m[4] ? Number(m[4].padEnd(3, '0').slice(0, 3)) : 0;
  const total = hours * 3600 + mins * 60 + secs + ms / 1000;
  return Number.isFinite(total) ? Math.round(total * 1000) / 1000 : null;
}

function formatVttTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const totalMs = Math.round(s * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const secs = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const mins = totalMin % 60;
  const hours = Math.floor(totalMin / 60);
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function normalizeSegments(segments) {
  const out = [];
  for (let i = 0; i < (segments || []).length; i++) {
    const seg = segments[i];
    if (!seg) continue;
    const text = stripTags(String(seg.text || '')).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const start = Math.max(0, Number(seg.start) || 0);
    let end = Number(seg.end);
    if (!Number.isFinite(end) || end <= start) {
      const next = segments[i + 1];
      const nextStart = next && Number.isFinite(Number(next.start)) ? Number(next.start) : null;
      end = nextStart !== null && nextStart > start ? nextStart : start + 4;
    }
    out.push({
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
      text,
    });
  }
  return out;
}

function parseSrtWithSegments(text) {
  const blocks = String(text || '').replace(/\r\n/g, '\n').replace(/^\uFEFF/, '').split(/\n\s*\n/);
  const segments = [];
  const plainLines = [];
  const arrowRe = /(\d{1,3}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,3}:\d{2}(?::\d{2})?[.,]\d{1,3})/;

  for (const block of blocks) {
    const ls = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!ls.length) continue;
    let timeIdx = -1;
    let start = null;
    let end = null;
    for (let i = 0; i < ls.length; i++) {
      const m = ls[i].match(arrowRe);
      if (m) {
        timeIdx = i;
        start = parseTimestampToSec(m[1]);
        end = parseTimestampToSec(m[2]);
        break;
      }
    }
    const bodyLines = ls
      .filter((l, idx) => idx !== timeIdx && !/^\d+$/.test(l) && !/-->/.test(l))
      .map(stripTags)
      .filter(Boolean);
    if (!bodyLines.length) continue;
    const body = bodyLines.join(' ').replace(/\s+/g, ' ').trim();
    if (!body) continue;
    plainLines.push(body);
    if (start !== null) {
      segments.push({ start, end: end !== null && end > start ? end : start + 4, text: body });
    }
  }
  return { text: plainLines.join(' ').replace(/\s+/g, ' ').trim(), segments: normalizeSegments(segments) };
}

function parseVttWithSegments(text) {
  const raw = String(text || '').replace(/\r\n/g, '\n').replace(/^\uFEFF/, '');
  const blocks = raw.split(/\n\s*\n/);
  const segments = [];
  const plainLines = [];
  const arrowRe = /(\d{1,3}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,3}:\d{2}(?::\d{2})?[.,]\d{1,3})/;

  for (const block of blocks) {
    const ls = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!ls.length) continue;
    if (/^WEBVTT/i.test(ls[0]) && !ls.some((l) => arrowRe.test(l))) continue;
    if (/^(NOTE|STYLE|REGION)\b/i.test(ls[0])) continue;

    let timeIdx = -1;
    let start = null;
    let end = null;
    for (let i = 0; i < ls.length; i++) {
      const m = ls[i].match(arrowRe);
      if (m) {
        timeIdx = i;
        start = parseTimestampToSec(m[1]);
        end = parseTimestampToSec(m[2]);
        break;
      }
    }
    const bodyLines = ls
      .filter((l, idx) => {
        if (idx === timeIdx) return false;
        if (timeIdx > 0 && idx === 0 && /^\d+$/.test(l)) return false;
        if (/^WEBVTT/i.test(l) || /^NOTE\b/i.test(l) || /-->/.test(l)) return false;
        return true;
      })
      .map(stripTags)
      .filter(Boolean);
    if (!bodyLines.length) continue;
    const body = bodyLines.join(' ').replace(/\s+/g, ' ').trim();
    if (!body) continue;
    plainLines.push(body);
    if (start !== null) {
      segments.push({ start, end: end !== null && end > start ? end : start + 4, text: body });
    }
  }
  return { text: plainLines.join(' ').replace(/\s+/g, ' ').trim(), segments: normalizeSegments(segments) };
}

function parseTimestampedTxt(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').replace(/^\uFEFF/, '').split('\n');
  const tsLineRe = /^\s*\[?(\d{1,3}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\]?(?:\s*[-–—:]\s*|\s+)(.+)$/;
  const plain = [];
  const rawSegs = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const m = trimmed.match(tsLineRe);
    if (m) {
      const start = parseTimestampToSec(m[1]);
      const body = stripTags(m[2]).replace(/\s+/g, ' ').trim();
      if (body) {
        plain.push(body);
        if (start !== null) rawSegs.push({ start, end: null, text: body });
      }
    } else {
      const cleanLine = stripTags(trimmed.replace(/^\s*\[?\d{1,3}:\d{2}(?::\d{2})?\]?\s*/, '')).trim();
      if (cleanLine) plain.push(cleanLine);
    }
  }
  return { text: plain.join(' ').replace(/\s+/g, ' ').trim(), segments: normalizeSegments(rawSegs) };
}

function parseSrt(text) {
  return parseSrtWithSegments(text).text;
}

function parseVtt(text) {
  return parseVttWithSegments(text).text;
}

function parseTranscriptText(text, fileName) {
  const raw = String(text || '');
  if (!raw.trim()) return { ok: false, error: 'Empty transcript file.' };
  const name = String(fileName || '').toLowerCase();
  const hasArrowCues = /\d{1,3}:\d{2}(?::\d{2})?[.,]\d{1,3}\s*-->\s*\d{1,3}:\d{2}/.test(raw);
  const hasWebVtt = /^\s*WEBVTT\b/im.test(raw);

  let parsed;
  if (name.endsWith('.vtt') || (!name.endsWith('.srt') && hasWebVtt)) {
    parsed = parseVttWithSegments(raw);
  } else if (name.endsWith('.srt') || hasArrowCues) {
    parsed = parseSrtWithSegments(raw);
  } else {
    parsed = parseTimestampedTxt(raw);
  }

  const cleaned = String(parsed.text || '').replace(/\s+/g, ' ').trim();
  if (cleaned.length < 20) return { ok: false, error: 'Transcript looks empty after removing timestamps.' };
  return {
    ok: true,
    text: cleaned,
    words: cleaned.split(/\s+/).length,
    segments: parsed.segments || [],
  };
}

function segmentsToVtt(segments) {
  const segs = normalizeSegments(segments);
  if (!segs.length) return 'WEBVTT\n\n';
  return 'WEBVTT\n\n' + segs.map((s) => `${formatVttTime(s.start)} --> ${formatVttTime(s.end)}\n${s.text}`).join('\n\n') + '\n';
}

function parseWhisperVerboseJson(json, offsetSec = 0) {
  const off = Number(offsetSec) || 0;
  const obj = typeof json === 'string' ? JSON.parse(json) : (json || {});
  const rawSegs = [];

  if (Array.isArray(obj.segments)) {
    for (const s of obj.segments) {
      if (!s) continue;
      const t = stripTags(s.text || '').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      const start = Math.max(0, (Number(s.start) || 0) + off);
      const end = Math.max(start + 0.5, (Number(s.end) || 0) + off);
      rawSegs.push({ start, end, text: t });
    }
  } else if (Array.isArray(obj.transcription)) {
    // whisper.cpp -oj JSON format
    for (const s of obj.transcription) {
      if (!s) continue;
      const t = stripTags(s.text || '').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      let start = null;
      let end = null;
      if (s.offsets && Number.isFinite(Number(s.offsets.from))) {
        start = Number(s.offsets.from) / 1000;
        end = Number.isFinite(Number(s.offsets.to)) ? Number(s.offsets.to) / 1000 : start + 4;
      } else if (s.timestamps) {
        start = parseTimestampToSec(s.timestamps.from);
        end = parseTimestampToSec(s.timestamps.to);
      }
      if (start !== null) {
        rawSegs.push({
          start: Math.max(0, start + off),
          end: Math.max(start + off + 0.5, (end !== null ? end : start + 4) + off),
          text: t,
        });
      }
    }
  }

  const segments = normalizeSegments(rawSegs);
  const text = (String(obj.text || '').trim() || segments.map((s) => s.text).join(' ')).replace(/\s+/g, ' ').trim();
  return { text, segments };
}

module.exports = {
  parseTimestampToSec,
  formatVttTime,
  parseSrtWithSegments,
  parseVttWithSegments,
  parseTimestampedTxt,
  parseSrt,
  parseVtt,
  parseTranscriptText,
  segmentsToVtt,
  parseWhisperVerboseJson,
};
