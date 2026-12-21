// Pure AI RAG, SSE parsing, provider presets, Map-Reduce splitting & flashcard JSON helpers.
// Zero Electron dependencies — testable in plain node --test.

const AI_PRESETS = {
  ollama: {
    provider: 'ollama',
    openaiBaseUrl: 'http://127.0.0.1:11434/v1',
    model: 'llama3.2',
    requiresKey: false,
  },
  'lm-studio': {
    provider: 'lm-studio',
    openaiBaseUrl: 'http://127.0.0.1:1234/v1',
    model: 'local-model',
    requiresKey: false,
  },
  'openai-compatible': {
    provider: 'openai-compatible',
    openaiBaseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    requiresKey: true,
  },
  gemini: {
    provider: 'gemini',
    model: 'gemini-2.0-flash',
    requiresKey: true,
  },
  anthropic: {
    provider: 'anthropic',
    model: 'claude-sonnet-4-20250514',
    requiresKey: true,
  },
};

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was', 'one', 'our',
  'out', 'has', 'have', 'what', 'when', 'where', 'which', 'who', 'why', 'how', 'with', 'this', 'that',
  'from', 'they', 'been', 'will', 'would', 'could', 'should', 'into', 'about', 'there', 'their',
  'في', 'من', 'على', 'إلى', 'عن', 'مع', 'هذا', 'هذه', 'ما', 'كيف', 'لماذا', 'أين', 'هل', 'هو', 'هي',
]);

function isAiConfigured(ai) {
  if (!ai) return false;
  if (ai.provider === 'ollama' || ai.provider === 'lm-studio') return true;
  if (ai.provider === 'gemini') return !!String(ai.geminiKey || '').trim();
  if (ai.provider === 'anthropic') return !!String(ai.anthropicKey || '').trim();
  return !!String(ai.openaiKey || '').trim();
}

function resolveOpenAIEndpoint(ai) {
  const cfg = ai || {};
  const preset = AI_PRESETS[cfg.provider] || AI_PRESETS['openai-compatible'];
  const baseUrl = String((cfg.baseUrls && cfg.baseUrls[cfg.provider]) || cfg.openaiBaseUrl || preset.openaiBaseUrl || 'https://api.openai.com/v1').trim().replace(/\/$/, '');
  const model = String((cfg.models && cfg.models[cfg.provider]) || cfg.model || preset.model || 'gpt-4o-mini').trim();
  const apiKey = String(cfg.openaiKey || '').trim();
  return { baseUrl, model, apiKey };
}

function extractProviderError(status, rawBody, providerName = 'AI provider') {
  const raw = String(rawBody || '').trim();
  let detail = '';
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      detail = (parsed && parsed.error && (parsed.error.message || parsed.error.status)) || parsed.message || parsed.detail || '';
    } catch (_) {
      detail = raw.replace(/\s+/g, ' ');
    }
  }
  const cleanDetail = String(detail || '').trim().slice(0, 220);
  return cleanDetail
    ? `${providerName} HTTP ${status}: ${cleanDetail}`
    : `${providerName} returned HTTP ${status}`;
}

function splitTextForMapReduce(text, maxChunkChars = 8000, overlapChars = 350) {
  const src = String(text || '').trim();
  if (!src) return [];
  const cap = Math.max(500, Number(maxChunkChars) || 8000);
  const overlap = Math.max(0, Math.min(Math.floor(cap / 3), Number(overlapChars) || 0));
  if (src.length <= cap) return [src];

  const chunks = [];
  let start = 0;
  while (start < src.length) {
    let end = Math.min(src.length, start + cap);
    if (end < src.length) {
      const minBreak = start + Math.floor(cap * 0.55);
      const paraBreak = src.lastIndexOf('\n\n', end);
      const lineBreak = src.lastIndexOf('\n', end);
      const sentBreak = src.lastIndexOf('. ', end);
      const spaceBreak = src.lastIndexOf(' ', end);
      if (paraBreak >= minBreak) end = paraBreak + 2;
      else if (lineBreak >= minBreak) end = lineBreak + 1;
      else if (sentBreak >= minBreak) end = sentBreak + 2;
      else if (spaceBreak >= minBreak) end = spaceBreak + 1;
    }
    const piece = src.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= src.length) break;
    const nextStart = Math.max(start + 1, end - overlap);
    start = nextStart;
  }
  return chunks;
}

function parseSseBuffer(buffer, provider = 'openai-compatible') {
  const normalized = String(buffer || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const rest = lines.pop() || '';
  const deltas = [];
  let done = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload) continue;
    if (payload === '[DONE]') {
      done = true;
      continue;
    }
    try {
      const j = JSON.parse(payload);
      if (provider === 'gemini') {
        const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
        const txt = parts.map((p) => p.text || '').join('');
        if (txt) deltas.push(txt);
      } else if (provider === 'anthropic') {
        if (j.type === 'content_block_delta' && j.delta && typeof j.delta.text === 'string' && j.delta.text) {
          deltas.push(j.delta.text);
        } else if (j.type === 'message_stop') {
          done = true;
        }
      } else {
        const c0 = j.choices && j.choices[0];
        const txt = (c0 && c0.delta && c0.delta.content) || (j.message && j.message.content) || '';
        if (typeof txt === 'string' && txt) deltas.push(txt);
      }
    } catch (_) {
      // Ignore non-JSON or malformed SSE keepalive payloads cleanly
    }
  }
  return { deltas, rest, done };
}

function tokenizeQuery(query) {
  const all = String(query || '').toLowerCase().match(/[a-z0-9\u0600-\u06FF._-]{2,}/g) || [];
  const filtered = all.filter((w) => !STOP_WORDS.has(w));
  return filtered.length ? Array.from(new Set(filtered)) : Array.from(new Set(all));
}

function scoreText(text, tokens, fullQueryLower) {
  const lower = String(text || '').toLowerCase();
  if (!lower) return 0;
  let score = 0;
  for (const tok of tokens) {
    if (lower.includes(tok)) score += 3;
  }
  if (fullQueryLower && fullQueryLower.length >= 4 && lower.includes(fullQueryLower)) {
    score += 4;
  }
  return score;
}

function retrieveCourseContext({ query, data, store = null, courseId = null, maxCitations = 5 } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  const tokens = tokenizeQuery(q);
  if (!tokens.length) return [];
  const qLower = q.toLowerCase();
  const limit = Math.max(1, Number(maxCitations) || 5);

  const ftsBoostIds = new Set();
  if (store && typeof store.search === 'function') {
    try {
      for (const hit of store.search(q, 40) || []) {
        if (hit.itemId) ftsBoostIds.add(hit.itemId);
        if (hit.refId) ftsBoostIds.add(hit.refId);
      }
    } catch (_) {}
  }

  const courses = (data && Array.isArray(data.courses) ? data.courses : [])
    .filter((c) => !courseId || c.id === courseId);
  const courseById = new Map(courses.map((c) => [c.id, c]));
  const candidates = [];

  for (const c of courses) {
    for (const it of c.items || []) {
      const ftsBonus = ftsBoostIds.has(it.id) ? 1.5 : 0;
      const tr = it.transcript;
      if (!tr || !tr.text) continue;
      const segs = Array.isArray(tr.segments) ? tr.segments : [];
      if (segs.length) {
        for (let i = 0; i < segs.length; i++) {
          const base = scoreText(segs[i].text, tokens, qLower);
          if (!base) continue;
          const prev = i > 0 ? segs[i - 1].text : '';
          const next = i + 1 < segs.length ? segs[i + 1].text : '';
          const snippet = [prev, segs[i].text, next].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 280);
          candidates.push({
            kind: 'transcript',
            courseId: c.id,
            courseName: c.name,
            itemId: it.id,
            lessonTitle: it.title || it.fileName || 'Lesson',
            timestampSec: Math.max(0, Math.floor(Number(segs[i].start) || 0)),
            snippet,
            score: base + ftsBonus,
          });
        }
      } else {
        const txt = String(tr.text);
        let bestScore = 0;
        let bestSnippet = '';
        for (let off = 0; off < txt.length; off += 260) {
          const win = txt.slice(off, off + 340);
          const sc = scoreText(win, tokens, qLower);
          if (sc > bestScore) {
            bestScore = sc;
            bestSnippet = win.replace(/\s+/g, ' ').trim().slice(0, 280);
          }
        }
        if (bestScore > 0) {
          candidates.push({
            kind: 'transcript',
            courseId: c.id,
            courseName: c.name,
            itemId: it.id,
            lessonTitle: it.title || it.fileName || 'Lesson',
            timestampSec: 0,
            snippet: bestSnippet,
            score: bestScore + ftsBonus,
          });
        }
      }
    }
  }

  for (const n of (data && Array.isArray(data.notes) ? data.notes : [])) {
    if (courseId && n.courseId !== courseId) continue;
    const c = courseById.get(n.courseId);
    if (!c && courseId) continue;
    const combined = `${n.text || ''} ${(n.tags || []).join(' ')}`.trim();
    const base = scoreText(combined, tokens, qLower);
    if (!base) continue;
    const it = c && (c.items || []).find((i) => i.id === n.itemId);
    candidates.push({
      kind: 'note',
      courseId: n.courseId || (c ? c.id : ''),
      courseName: c ? c.name : 'General Note',
      itemId: n.itemId || null,
      lessonTitle: it ? it.title : 'Course note',
      timestampSec: Math.max(0, Math.floor(Number(n.timestampSec) || 0)),
      snippet: String(n.text || '').replace(/\s+/g, ' ').trim().slice(0, 260),
      score: base + (ftsBoostIds.has(n.id) ? 1.5 : 0) + 0.5,
    });
  }

  const deduped = new Map();
  for (const cand of candidates) {
    const bucket = Math.floor((cand.timestampSec || 0) / 15);
    const key = `${cand.kind}:${cand.courseId || ''}:${cand.itemId || ''}:${bucket}`;
    const prev = deduped.get(key);
    if (!prev || cand.score > prev.score) deduped.set(key, cand);
  }

  return Array.from(deduped.values())
    .sort((a, b) => b.score - a.score || (a.timestampSec || 0) - (b.timestampSec || 0))
    .slice(0, limit)
    .map((c, idx) => ({ ...c, index: idx + 1 }));
}

function fmtSecShort(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function buildRagMessages(history, userQuestion, citations) {
  const excerpts = (citations || []).length
    ? citations.map((c) => `[${c.index}] (${c.kind}) ${c.courseName} — ${c.lessonTitle} @ ${fmtSecShort(c.timestampSec)}: ${c.snippet}`).join('\n')
    : 'No direct transcript or note matches were found for this question.';
  const sysPrompt =
    'You are Revisit AI, a helpful study companion. Answer clearly in the language of the user (Arabic or English). ' +
    'Cite matching course sources inline using [1], [2], etc. whenever relevant, and never invent citations.\n\n' +
    'Course context excerpts:\n' + excerpts;

  const cleanHistory = (Array.isArray(history) ? history : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && String(m.content || '').trim())
    .slice(-10)
    .map((m) => ({ role: m.role, content: String(m.content).slice(0, 4000) }));

  const q = String(userQuestion || '').trim();
  if (!cleanHistory.length || cleanHistory[cleanHistory.length - 1].role !== 'user' || cleanHistory[cleanHistory.length - 1].content !== q) {
    cleanHistory.push({ role: 'user', content: q });
  }
  return [{ role: 'system', content: sysPrompt }, ...cleanHistory];
}

function formatOfflineRagReply(question, citations) {
  if (!citations || !citations.length) {
    return `No matching transcripts or notes were found for "${String(question || '').trim()}". Add lesson transcripts or notes, or configure an AI provider / Ollama in Settings.`;
  }
  const lines = citations.map((c) => `[${c.index}] ${c.lessonTitle} @ ${fmtSecShort(c.timestampSec)}: ${c.snippet}`);
  return `Offline course search (no AI provider active) — found ${citations.length} relevant excerpt${citations.length === 1 ? '' : 's'}:\n\n` + lines.join('\n\n');
}

function parseAiFlashcardsJson(raw) {
  const txt = String(raw || '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const match = txt.match(/\[[\s\S]*\]/);
  if (!match) return [];
  try {
    const arr = JSON.parse(match[0]);
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    const out = [];
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const front = String(item.front || item.question || '').trim();
      const back = String(item.back || item.answer || '').trim();
      if (front.length < 4 || back.length < 4) continue;
      const key = front.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ front: front.slice(0, 300), back: back.slice(0, 800) });
      if (out.length >= 20) break;
    }
    return out;
  } catch (_) {
    return [];
  }
}

module.exports = {
  AI_PRESETS,
  isAiConfigured,
  resolveOpenAIEndpoint,
  extractProviderError,
  splitTextForMapReduce,
  parseSseBuffer,
  retrieveCourseContext,
  buildRagMessages,
  formatOfflineRagReply,
  parseAiFlashcardsJson,
};
