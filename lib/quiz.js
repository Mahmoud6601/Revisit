// Offline quiz generator — cloze-deletion MCQs from the user's own notes.
// Pure, unit-tested. With an AI key the app generates richer questions via
// the configured provider (main.js); without a key this is the fallback.
const STOP = new Set('the a an and or of to in is are was were be been it its this that with for on as at by from you your we our they their he she his her not no yes if then than so such into about over under'.split(' '));

function keyTerms(text, limit) {
  const freq = {};
  for (const w of String(text || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06FF\- ]/g, ' ').split(/\s+/)) {
    if (w && w.length > 3 && !STOP.has(w)) freq[w] = (freq[w] || 0) + 1;
  }
  return Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, limit || 12).map((e) => e[0]);
}

function sentencesOf(text) {
  return String(text || '').replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 30 && s.length < 220);
}

// Build up to `count` MCQs: blank out a key term in a real sentence from the
// user's notes/transcript; distractors are other key terms from the same text.
function generateOfflineQuiz(sourceText, courseName, count) {
  const sentences = sentencesOf(sourceText);
  const terms = keyTerms(sourceText, 20);
  const questions = [];
  for (const s of sentences) {
    if (questions.length >= (count || 5)) break;
    const hit = terms.find((t) => new RegExp('\\b' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(s));
    if (!hit) continue;
    const blanked = s.replace(new RegExp('\\b' + hit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i'), '______');
    if (blanked === s) continue;
    const distractors = terms.filter((t) => t.toLowerCase() !== hit.toLowerCase()).slice(0, 3);
    if (distractors.length < 3) continue;
    const choices = [...distractors, hit].sort(() => 0.5 - Math.random());
    questions.push({
      id: 'q-' + questions.length,
      type: 'mcq',
      topic: hit,
      question: `Fill in the blank (from your notes on ${courseName || 'this course'}):\n"${blanked}"`,
      choices,
      answer: hit,
      explanation: 'Original sentence: ' + s,
    });
  }
  return questions;
}
module.exports = { generateOfflineQuiz, keyTerms, sentencesOf };
