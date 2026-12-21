// Revisit — preload. Safe, minimal bridge: renderer never touches Node/Electron directly.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('revisit', {
  getData: () => ipcRenderer.invoke('get-data'),
  saveData: (data) => ipcRenderer.invoke('save-data', data),
  resetAll: () => ipcRenderer.invoke('reset-all'),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  pickFile: (filters) => ipcRenderer.invoke('pick-file', filters),
  addCourse: (rootPath) => ipcRenderer.invoke('add-course', rootPath),
  rescanCourse: (id) => ipcRenderer.invoke('rescan-course', id),
  renameCourse: (id, newName) => ipcRenderer.invoke('rename-course', id, newName),
  removeCourse: (id) => ipcRenderer.invoke('remove-course', id),
  openMuse: () => ipcRenderer.invoke('open-muse'),
  buildAskMusePrompt: (ctx) => ipcRenderer.invoke('build-ask-muse-prompt', ctx),
  createDemoCourse: () => ipcRenderer.invoke('create-demo-course'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  openFileExternal: (p) => ipcRenderer.invoke('open-file-external', p),
  showInFolder: (p) => ipcRenderer.invoke('show-in-folder', p),
  getDataPath: () => ipcRenderer.invoke('get-data-path'),
  exportBackup: (folder) => ipcRenderer.invoke('export-backup', folder),
  importBackup: (opts) => ipcRenderer.invoke('import-backup', opts),
  aiSummarize: (text) => ipcRenderer.invoke('ai-summarize', text),
  aiTermBrief: (name) => ipcRenderer.invoke('ai-term-brief', name),
  aiChat: (messages) => ipcRenderer.invoke('ai-chat', messages),
  aiChatStream: (payload) => ipcRenderer.invoke('ai-chat-stream', payload),
  aiChatStop: () => ipcRenderer.invoke('ai-chat-stop'),
  onAiChatEvent: (fn) => {
    const listener = (_e, payload) => fn(payload);
    ipcRenderer.on('ai-chat-event', listener);
    return () => ipcRenderer.removeListener('ai-chat-event', listener);
  },
  offlineSummary: (text) => ipcRenderer.invoke('offline-summary', text),
  // v1.0.2
  ffmpegStatus: () => ipcRenderer.invoke('ffmpeg-status'),
  transcribeLesson: (courseId, itemId) => ipcRenderer.invoke('transcribe-lesson', courseId, itemId),
  importTranscript: (courseId, itemId) => ipcRenderer.invoke('import-transcript', courseId, itemId),
  saveTranscriptText: (courseId, itemId, text) => ipcRenderer.invoke('save-transcript-text', courseId, itemId, text),
  generateQuiz: (courseId) => ipcRenderer.invoke('generate-quiz', courseId),
  getInterviewBank: () => ipcRenderer.invoke('get-interview-bank'),
  generateInterview: (topic, pastedText) => ipcRenderer.invoke('generate-interview', topic, pastedText),
  readCaptureInbox: () => ipcRenderer.invoke('read-capture-inbox'),
  pickCaptureFile: () => ipcRenderer.invoke('pick-capture-file'),
  createCaptureFile: () => ipcRenderer.invoke('create-capture-file'),
  // v1.1 (Phase 3): granular SQLite-backed IPC mutations & FTS5 search
  updateLessonProgress: (payload) => ipcRenderer.invoke('lesson-progress', payload),
  setLessonCompleted: (courseId, itemId, completed) => ipcRenderer.invoke('lesson-completed', courseId, itemId, completed),
  createNote: (input) => ipcRenderer.invoke('note-create', input),
  deleteNote: (id) => ipcRenderer.invoke('note-delete', id),
  gradeFlashcard: (id, grade) => ipcRenderer.invoke('flashcard-grade', id, grade),
  generateFlashcards: (opts) => ipcRenderer.invoke('flashcards-generate', opts),
  rescanCommands: () => ipcRenderer.invoke('commands-rescan'),
  addCommand: (input) => ipcRenderer.invoke('command-add', input),
  deleteCommand: (id) => ipcRenderer.invoke('command-delete', id),
  captureAddText: (text, source) => ipcRenderer.invoke('capture-add-text', text, source),
  confirmCapture: (id, kind) => ipcRenderer.invoke('capture-confirm', id, kind),
  dismissCapture: (id) => ipcRenderer.invoke('capture-dismiss', id),
  searchAll: (query) => ipcRenderer.invoke('search-all', query),
  saveSettings: (partial) => ipcRenderer.invoke('save-settings', partial),
  // v1.2 (Phase 5): Pro Learning Player attachments & pin window
  saveAttachmentImage: (dataUrl) => ipcRenderer.invoke('save-attachment-image', dataUrl),
  toggleAlwaysOnTop: () => ipcRenderer.invoke('toggle-always-on-top'),
  getAlwaysOnTop: () => ipcRenderer.invoke('get-always-on-top'),
  // v1.2 (Phase 6): Whisper status, cancel & progress events
  whisperStatus: () => ipcRenderer.invoke('whisper-status'),
  cancelTranscribe: () => ipcRenderer.invoke('cancel-transcribe'),
  onTranscribeProgress: (fn) => {
    const listener = (_e, payload) => fn(payload);
    ipcRenderer.on('transcribe-progress', listener);
    return () => ipcRenderer.removeListener('transcribe-progress', listener);
  },
  // v1.2 (Phase 8): PDF extraction & Obsidian / Anki export
  extractPdfText: (courseId, itemId) => ipcRenderer.invoke('extract-pdf-text', courseId, itemId),
  getPdfPageCount: (courseId, itemId) => ipcRenderer.invoke('get-pdf-page-count', courseId, itemId),
  exportCourseMarkdown: (courseId) => ipcRenderer.invoke('export-course-markdown', courseId),
  exportFlashcardsAnki: (format) => ipcRenderer.invoke('export-flashcards-anki', format),
  // v2.0 (Phase 9): Pomodoro, Roadmap JSON presets, App info & Auto-updater
  recordPomodoroSession: (minutes) => ipcRenderer.invoke('record-pomodoro-session', minutes),
  exportRoadmapPreset: (presetId) => ipcRenderer.invoke('export-roadmap-preset', presetId),
  importRoadmapPreset: () => ipcRenderer.invoke('import-roadmap-preset'),
  getAppInfo: () => ipcRenderer.invoke('get-app-info'),
  checkUpdates: () => ipcRenderer.invoke('check-updates'),
  onOpenQuickCapture: (fn) => {
    const listener = () => fn();
    ipcRenderer.on('open-quick-capture', listener);
    return () => ipcRenderer.removeListener('open-quick-capture', listener);
  },
  onTogglePomodoro: (fn) => {
    const listener = () => fn();
    ipcRenderer.on('toggle-pomodoro', listener);
    return () => ipcRenderer.removeListener('toggle-pomodoro', listener);
  },
  onDataChanged: (fn) => {
    const listener = () => fn();
    ipcRenderer.on('data-changed', listener);
    return () => ipcRenderer.removeListener('data-changed', listener);
  },
  onNotice: (fn) => {
    const listener = (_e, msg) => fn(msg);
    ipcRenderer.on('notice', listener);
    return () => ipcRenderer.removeListener('notice', listener);
  }
});
