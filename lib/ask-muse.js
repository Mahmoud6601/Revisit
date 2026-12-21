// Ask Muse prompt builder (v1.0.1) — pure function, no network, no Electron.
// Muse has no public API key / provider endpoint to paste in Settings like
// OpenAI, Gemini or Anthropic — it lives in the Muse app/chat. So Revisit
// builds a complete prompt, the user copies it, asks Muse in the browser,
// and pastes Muse's answer back. This builder is what makes that loop work.
function fmtTime(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

function buildAskMusePrompt(input) {
  const { course, lesson, notes, term, question } = input || {};
  const q = String(question || '').trim();
  const lines = [];
  lines.push('I am studying with an app called Revisit. Please help me with this:');
  lines.push('');
  if (course) {
    lines.push(`Course: ${course.name}`);
    if (course.rootPath) lines.push(`Course folder: ${course.rootPath}`);
  }
  if (lesson) {
    let l = `Lesson: ${lesson.day ? lesson.day + ' — ' : ''}${lesson.title} (${lesson.kind || 'lesson'})`;
    if (lesson.kind === 'video' || lesson.kind === 'audio') l += ` — I stopped at ${fmtTime(lesson.positionSec || 0)}`;
    if (lesson.kind === 'pdf') l += ` — I stopped at page ${lesson.pdfPage || 1}`;
    lines.push(l);
  }
  if (term) {
    lines.push(`Term I heard at work: ${term.name}`);
    if (term.brief && term.brief.definition) lines.push(`What I know so far: ${term.brief.definition}`);
  }
  const noteText = (notes || []).map((n) => n.text || '').filter(Boolean).join('\n');
  if (noteText) {
    lines.push('');
    lines.push('My notes on this:');
    lines.push(noteText.slice(0, 4000));
  }
  lines.push('');
  lines.push('My question:');
  lines.push(q || '(no question typed yet — please explain the topic above simply, with an example.)');
  lines.push('');
  lines.push('Please answer in Arabic and English, short and practical, with a small example I can apply at work.');
  return lines.join('\n');
}

function contextLabel(input) {
  const { course, lesson, term } = input || {};
  if (term) return `Term: ${term.name}`;
  if (course && lesson) return `${course.name} — ${lesson.title}`;
  if (course) return course.name;
  return 'General question';
}

module.exports = { buildAskMusePrompt, contextLabel, fmtTime };
