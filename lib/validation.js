const path = require('path');
const { isSafeAiEndpoint } = require('./security');

function validateRendererSnapshot(next) {
  if (!next || typeof next !== 'object' || Array.isArray(next)) return 'Invalid save payload.';
  const arrayFields = ['courses', 'notes', 'terms', 'watchLater', 'flashcards', 'askMuse', 'quizzes', 'quizAttempts', 'commands', 'interview', 'captureInbox'];
  for (const key of arrayFields) {
    if (next[key] !== undefined && !Array.isArray(next[key])) return 'Invalid save payload. ' + key + ' must be a list.';
    if ((next[key] || []).length > 100000) return 'Save payload exceeds the supported limit.';
  }
  for (const course of next.courses || []) {
    if (!course || typeof course.id !== 'string' || !course.id || typeof course.name !== 'string' || typeof course.rootPath !== 'string' || !path.isAbsolute(course.rootPath)) return 'Invalid course data or root path.';
    if (!Array.isArray(course.items || [])) return 'Invalid course lessons.';
    for (const item of course.items || []) {
      if (!item || typeof item.id !== 'string' || typeof item.title !== 'string') return 'Invalid lesson data.';
      if (item.path && (typeof item.path !== 'string' || !path.isAbsolute(item.path))) return 'Invalid lesson path.';
      if (item.transcript && typeof item.transcript.text === 'string' && item.transcript.text.length > 5000000) return 'Transcript exceeds the supported size.';
    }
  }
  const settings = next.settings || {};
  for (const key of ['backupFolder', 'captureInboxFile']) {
    if (settings[key] && (typeof settings[key] !== 'string' || settings[key].length > 4096 || !path.isAbsolute(settings[key]))) return 'Invalid setting path: ' + key;
  }
  const whisper = settings.whisper || {};
  if (whisper.localBin && (typeof whisper.localBin !== 'string' || whisper.localBin.length > 4096 || !path.isAbsolute(whisper.localBin))) return 'Invalid Whisper executable path.';
  if (whisper.localModel && (typeof whisper.localModel !== 'string' || whisper.localModel.length > 4096 || !path.isAbsolute(whisper.localModel))) return 'Invalid Whisper model path.';
  const ai = settings.ai || {};
  if (ai.openaiBaseUrl && !isSafeAiEndpoint(ai.openaiBaseUrl)) return 'AI endpoints must use HTTPS or localhost.';
  return null;
}

module.exports = { validateRendererSnapshot };
