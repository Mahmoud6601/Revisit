// Pure helpers for per-course Rename + Remove (v1.0.1).
// Dependency-free so `npm test` can exercise them without Electron.
// Rename changes the DISPLAY NAME ONLY — never the folder on disk.
// Remove deletes only the app's index entry + its notes/flashcards.
// Course files on disk are NEVER deleted here (no fs calls at all).
function renameCourseInData(data, courseId, newName) {
  const name = String(newName || '').trim();
  if (!name) return { ok: false, error: 'Name cannot be empty.' };
  const c = (data.courses || []).find((x) => x.id === courseId);
  if (!c) return { ok: false, error: 'Course not found.' };
  const oldName = c.name;
  c.name = name;
  c.nameLocked = true; // rescan must not overwrite a renamed course
  return { ok: true, course: c, oldName, newName: name };
}

// Returns the display name to use after a rescan: a renamed course keeps
// its display name; any other course takes the scanned folder name.
function applyScannedName(course, scannedName) {
  if (!course) return scannedName;
  return course.nameLocked ? course.name : scannedName;
}

function removeCourseFromData(data, courseId) {
  const courses = data.courses || [];
  const idx = courses.findIndex((x) => x.id === courseId);
  if (idx === -1) return { ok: false, error: 'Course not found.' };
  const removed = courses[idx];
  const notesBefore = (data.notes || []).length;
  const cardsBefore = (data.flashcards || []).length;
  courses.splice(idx, 1);
  data.notes = (data.notes || []).filter((n) => n.courseId !== courseId);
  // Flashcards generated from this course's notes carry courseId.
  data.flashcards = (data.flashcards || []).filter((f) => f.courseId !== courseId);
  // Ask Muse history for this course keeps the question but loses its link;
  // keep the entries (they are the user's own Q&A) but detach the course.
  for (const h of data.askMuse || []) {
    if (h.courseId === courseId) { h.courseId = null; h.itemId = null; }
  }
  // Clean up orphaned quizzes/attempts and detach commands/interview items.
  data.quizzes = (data.quizzes || []).filter((q) => q.courseId !== courseId);
  data.quizAttempts = (data.quizAttempts || []).filter((a) => a.courseId !== courseId);
  for (const cmd of data.commands || []) {
    if (cmd.sourceCourseId === courseId) { cmd.sourceCourseId = null; cmd.sourceItemId = null; }
  }
  for (const q of data.interview || []) {
    if (q.courseId === courseId) q.courseId = null;
  }
  return {
    ok: true,
    removedName: removed.name,
    removedCourseId: courseId,
    notesRemoved: notesBefore - data.notes.length,
    flashcardsRemoved: cardsBefore - data.flashcards.length,
  };
}

function setLessonTranscript(data, courseId, itemId, transcript) {
  const course = (data && data.courses || []).find((c) => c.id === courseId);
  const item = course && (course.items || []).find((i) => i.id === itemId);
  if (!item) return null;
  item.transcript = transcript;
  return { course, item };
}

module.exports = { renameCourseInData, removeCourseFromData, applyScannedName, setLessonTranscript };
