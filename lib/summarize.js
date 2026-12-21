// Offline extractive summariser (no key, no network).
// Picks the most informative sentences; used when no AI key is configured.
// Pure JS so it is unit-testable in Node.
function splitSentences(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 25 && s.length < 400);
}

function offlineSummary(text, maxLines = 6) {
  const sentences = splitSentences(text);
  if (sentences.length === 0) return [];
  const stop = new Set('the a an and or of to in is are was were be been it its this that with for on as at by from'.split(' '));
  const freq = {};
  for (const s of sentences) {
    for (const w of s.toLowerCase().replace(/[^a-z0-9\u0600-\u06FF ]/g, '').split(/\s+/)) {
      if (w && !stop.has(w)) freq[w] = (freq[w] || 0) + 1;
    }
  }
  const scored = sentences.map((s, i) => {
    const words = s.toLowerCase().replace(/[^a-z0-9\u0600-\u06FF ]/g, '').split(/\s+/).filter(Boolean);
    let sum = 0;
    for (const w of words) sum += freq[w] || 0;
    // Average per word (not total) so long filler sentences don't win by length.
    let score = words.length ? sum / words.length : 0;
    score += Math.max(0, 3 - i * 0.2);
    return { s, score, i };
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, maxLines)
    .sort((a, b) => a.i - b.i).map((x) => x.s);
}

function notesToText(notes) {
  return (notes || []).map((n) => n.text || '').filter(Boolean).join('\n');
}

module.exports = { offlineSummary, splitSentences, notesToText };
