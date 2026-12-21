(() => {
  'use strict';
  const R = (globalThis.__Revisit = globalThis.__Revisit || {});
  const { $, $$, todayKey, showNotice } = R.utils;
  const { state, applyTheme, cleanupPlayerBindings, actions, views, modals } = R;
  const { dueCards, lastItem, todayMinutes } = R.selectors;

  function go(v, arg) {
    if (state.currentPersistFn) {
      try { state.currentPersistFn(); } catch (_) {}
      cleanupPlayerBindings();
    }
    state.view = v;
    if (v === 'course') {
      state.currentCourseId = arg;
      state.pendingNoteImages = [];
      const c = ((state.DB && state.DB.courses) || []).find((x) => x.id === arg);
      const li = c ? lastItem(c) : null;
      state.currentItemId = li ? li.id : null;
    }
    if (v === 'askmuse' && arg && typeof arg === 'object') {
      state.askCtx = { courseId: arg.courseId || null, itemId: arg.itemId || null, termId: arg.termId || null };
      state.askPrompt = '';
    }
    $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === (v === 'course' ? 'courses' : v)));
    if (v === 'flashcards') { state.view = 'review'; state.reviewTab = 'flashcards'; }
    render();
  }

  function render() {
    const DB = state.DB;
    if (!DB) return;
    const sameView = state.lastRenderedView === state.view;
    const prevScrollY = sameView ? window.scrollY : 0;

    $('#navCourseCount').textContent = (DB.courses || []).length || '';
    $('#navTermCount').textContent = (DB.terms || []).filter((t) => t.status === 'new').length || '';
    $('#navWatchCount').textContent = (DB.watchLater || []).length || '';
    const inboxPending = (DB.captureInbox || []).filter((x) => x.status === 'pending').length;
    const inboxEl = $('#navInboxCount'); if (inboxEl) inboxEl.textContent = inboxPending || '';
    const dueEl = $('#navDueCount'); if (dueEl) dueEl.textContent = dueCards().length || '';
    const goalMin = (DB.settings && DB.settings.goalMinutesPerDay) || 30;
    $('#goalText').textContent = `${todayMinutes()} / ${goalMin} min`;
    $('#streakText').textContent = `🔥 ${(DB.stats && DB.stats.streak) || 0}-day streak${todayMinutes() >= goalMin ? ' — goal reached! 🎉' : ''}`;

    const v = $('#view');
    if (state.view === 'dashboard') v.innerHTML = views.dashboard.viewDashboard();
    else if (state.view === 'courses') v.innerHTML = views.courses.viewCourses();
    else if (state.view === 'course') v.innerHTML = views.courses.viewCourse();
    else if (state.view === 'askmuse') v.innerHTML = views.terms.viewAskMuse();
    else if (state.view === 'terms') v.innerHTML = views.terms.viewTerms();
    else if (state.view === 'watchlater') v.innerHTML = views.terms.viewWatchLater();
    else if (state.view === 'review') v.innerHTML = views.review.viewReview();
    else if (state.view === 'tools') v.innerHTML = views.tools.viewTools();
    else if (state.view === 'flashcards') v.innerHTML = views.review.viewReview();
    else if (state.view === 'search') v.innerHTML = views.tools.viewSearch();
    else if (state.view === 'settings') v.innerHTML = views.tools.viewSettings();

    state.lastRenderedView = state.view;
    if (!sameView) window.scrollTo(0, 0);
    else if (prevScrollY > 0) window.scrollTo(0, prevScrollY);

    if (state.view === 'settings') {
      window.revisit.getDataPath().then((p) => { const el = $('#dataPath'); if (el) el.textContent = p; });
    }
    R.player.bindPlayer(actions);
    if (state.view === 'flashcards' && !state.flashDeck.length && (DB.flashcards || []).length) {
      state.flashDeck = DB.flashcards.slice();
    }
  }

  async function load() {
    state.DB = await window.revisit.getData();
    if (!Array.isArray(state.DB.askMuse)) state.DB.askMuse = [];
    if (!Array.isArray(state.DB.flashcards)) state.DB.flashcards = [];
    for (const k of ['quizzes', 'quizAttempts', 'commands', 'interview', 'captureInbox']) {
      if (!Array.isArray(state.DB[k])) state.DB[k] = [];
    }
    for (const f of state.DB.flashcards) {
      if (typeof f.ease !== 'number') f.ease = 2.5;
      if (typeof f.interval !== 'number') f.interval = 0;
      if (typeof f.repetitions !== 'number') f.repetitions = 0;
      if (!f.due) f.due = todayKey();
    }
    if (!state.DB.settings) state.DB.settings = {};
    if (!state.DB.settings.captureInboxFile) state.DB.settings.captureInboxFile = '';
    if (!state.DB.settings.roadmapGoal) state.DB.settings.roadmapGoal = 'senior';
    const topRes = await window.revisit.getAlwaysOnTop();
    if (topRes && topRes.ok) state.alwaysOnTop = !!topRes.alwaysOnTop;
    if (R.productivity) R.productivity.mountPomodoro();
    applyTheme();
    render();
  }

  // Sidebar & theme controls
  $('#nav').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]');
    if (b) go(b.dataset.view);
  });
  const pomoBox = $('#pomodoroBox');
  if (pomoBox) {
    pomoBox.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn || !R.productivity) return;
      if (btn.dataset.action === 'pomo-toggle') R.productivity.togglePomodoro();
      else if (btn.dataset.action === 'pomo-reset') R.productivity.resetPomodoro();
      else if (btn.dataset.action === 'pomo-mode') R.productivity.switchPomodoroMode(btn.dataset.mode);
    });
  }
  $('#themeToggle').addEventListener('click', async () => {
    state.DB.settings.theme = state.DB.settings.theme === 'dark' ? 'light' : 'dark';
    applyTheme();
    await window.revisit.saveSettings({ theme: state.DB.settings.theme });
  });

  // Modals
  modals.bindModals(actions);

  // Delegated event handling for #view (no inline onclick/onchange/oninput)
  $('#view').addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    if (el.tagName === 'SELECT' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return;
    if (el.dataset.busy === '1') { e.preventDefault(); return; }
    const asyncAction = /^(add-course|create-demo|rescan-all|locate-course|add-online-link|save-note|summarise-notes|delete-note|open-external|open-file-external|show-in-folder|mark-done|pdf-page|extract-pdf|summarise-pdf|export-course-md|generate-flashcards|generate-flashcards-ai|start-quiz|submit-quiz|save-settings|send-chat|stop-chat|check-inbox|paste-capture|save-ask-muse|delete-ask-muse|confirm-capture|dismiss-capture)$/.test(action);
    if (asyncAction) { el.dataset.busy = '1'; el.setAttribute('aria-busy', 'true'); }
    if (el.tagName === 'A' || el.dataset.stop) e.preventDefault();
    if (el.dataset.stop) e.stopPropagation();

    try { switch (action) {
      case 'go': go(el.dataset.view, el.dataset.arg || undefined); break;
      case 'go-review-quiz': state.reviewTab = 'quiz'; go('review'); break;
      case 'add-course': await actions.addCourse(); break;
      case 'create-demo': await actions.createDemo(); break;
      case 'rescan-all': await actions.rescanAll(); break;
      case 'locate-course': await actions.locateCourse(el.dataset.id); break;
      case 'rename-course': actions.renameCoursePrompt(el.dataset.id); break;
      case 'remove-course': actions.removeCoursePrompt(el.dataset.id); break;
      case 'open-item': actions.openItem(el.dataset.courseId, el.dataset.itemId); break;
      case 'open-search-result': actions.openSearchResult(el.dataset.kind, el.dataset.courseId, el.dataset.itemId, el.dataset.refId); break;
      case 'open-ask-muse': actions.openAskMuse({ courseId: el.dataset.courseId || null, itemId: el.dataset.itemId || null, termId: el.dataset.termId || null }); break;
      case 'add-online-link': await actions.addOnlineLink(el.dataset.courseId); break;
      case 'capture-timestamp': actions.captureTimestamp(); break;
      case 'save-note': await actions.saveNote(); break;
      case 'summarise-notes': await actions.summariseNotes(); break;
      case 'delete-note': await actions.deleteNote(el.dataset.id); break;
      case 'jump-to-note': actions.jumpToNote(el.dataset.itemId, Number(el.dataset.sec || 0)); break;
      case 'open-external': {
        const r = await window.revisit.openExternal(el.dataset.url || '');
        if (r && !r.ok) showNotice('⚠ ' + (r.error || 'Blocked link.'));
        break;
      }
      case 'open-file-external': {
        const r = await window.revisit.openFileExternal(el.dataset.path || '');
        if (r && !r.ok) showNotice('⚠ ' + (r.error || 'Blocked file path.'));
        break;
      }
      case 'show-in-folder': {
        const r = await window.revisit.showInFolder(el.dataset.path || '');
        if (r && !r.ok) showNotice('⚠ ' + (r.error || 'Blocked path.'));
        break;
      }
      case 'mark-done': await actions.markDone(el.dataset.courseId, el.dataset.itemId, el.dataset.done === 'true'); break;
      case 'pdf-page': await actions.pdfPage(el.dataset.courseId, el.dataset.itemId, Number(el.dataset.delta || 0)); break;
      case 'extract-pdf': await actions.extractPdfCurrent(el.dataset.courseId, el.dataset.itemId); break;
      case 'summarise-pdf': await actions.summarisePdf(el.dataset.courseId, el.dataset.itemId); break;
      case 'export-course-md': await actions.exportCourseMarkdown(el.dataset.courseId); break;
      case 'toggle-note-preview': if (R.markdown) R.markdown.toggleNotePreview(); break;
      case 'copy-code-block': {
        const codeEl = el.closest('.md-code-wrap') && el.closest('.md-code-wrap').querySelector('pre code');
        if (codeEl) {
          await navigator.clipboard.writeText(codeEl.textContent || '');
          el.textContent = 'Copied ✓';
          setTimeout(() => { el.textContent = 'Copy'; }, 1200);
        }
        break;
      }
      case 'jump-term': actions.jumpToTerm(el.dataset.termId); break;
      case 'toggle-fit': actions.toggleFit(); break;
      case 'prev-lesson': actions.playPrevLesson(); break;
      case 'next-lesson': actions.playNextLesson(); break;
      case 'toggle-pip': await R.player.togglePip(); break;
      case 'toggle-pin': await R.player.togglePinWindow(); break;
      case 'capture-screenshot': await R.player.captureScreenshot(actions); break;
      case 'loop-a': R.player.setLoopPoint('a'); break;
      case 'loop-b': R.player.setLoopPoint('b'); break;
      case 'loop-clear': R.player.setLoopPoint('clear'); break;
      case 'toggle-auto-next': await R.player.toggleAutoNext(); break;
      case 'auto-next-now':
        R.player.cancelAutoNext();
        state.autoPlayPending = true;
        actions.openItem(el.dataset.courseId, el.dataset.itemId);
        break;
      case 'auto-next-cancel': R.player.cancelAutoNext(); break;
      case 'remove-pending-image': {
        const idx = Number(el.dataset.index);
        if (!Number.isNaN(idx) && state.pendingNoteImages) {
          state.pendingNoteImages.splice(idx, 1);
          views.courses.refreshPendingImages();
        }
        break;
      }
      case 'preview-image': modals.openLightbox(el.dataset.src || el.getAttribute('src')); break;
      case 'transcribe-current': await actions.transcribeCurrent(); break;
      case 'cancel-transcribe': await actions.cancelTranscribe(); break;
      case 'import-transcript': await actions.importTranscriptCurrent(); break;
      case 'paste-transcript': actions.pasteTranscriptCurrent(); break;
      case 'seek-transcript': if (R.transcript) R.transcript.seekTo(el.dataset.sec); break;
      case 'toggle-captions': if (R.transcript) R.transcript.toggleCaptions(); break;
      case 'toggle-tr-autoscroll': if (R.transcript) R.transcript.toggleAutoScroll(); break;
      case 'summarise-current': await actions.summariseCurrent(); break;
      case 'listen-summary': await actions.listenSummary(); break;
      case 'copy-summary-prompt': {
        const p = state.summaryPromptCache.get(el.dataset.promptId || '') || '';
        if (p) { await navigator.clipboard.writeText(p); el.textContent = 'Copied — paste it to Muse ✓'; }
        break;
      }
      case 'send-chat': if (R.chat) await R.chat.sendChat(); break;
      case 'stop-chat': if (R.chat) await R.chat.stopChat(); break;
      case 'clear-chat': if (R.chat) await R.chat.clearChat(); break;
      case 'jump-citation': if (R.chat) R.chat.jumpToCitation(el.dataset.courseId, el.dataset.itemId, el.dataset.sec); break;
      case 'chat-with-course': if (R.chat) R.chat.openCourseChat(el.dataset.courseId); break;
      case 'build-ask-muse': await actions.buildAskMusePromptUI(); break;
      case 'copy-open-muse': await actions.copyAndOpenMuse(); break;
      case 'save-ask-muse': await actions.saveAskMuseAnswer(el.dataset.id || ''); break;
      case 'copy-ask-prompt': {
        const h = (state.DB.askMuse || []).find((x) => x.id === el.dataset.id);
        if (h && h.prompt) { await navigator.clipboard.writeText(h.prompt); showNotice('Prompt copied.'); }
        break;
      }
      case 'delete-ask-muse': await actions.deleteAskMuseEntry(el.dataset.id); break;
      case 'check-inbox': await actions.checkCaptureInbox(); break;
      case 'create-capture-file': await actions.createCaptureFileUI(); break;
      case 'paste-capture': await actions.pasteCapture(); break;
      case 'confirm-capture': await actions.confirmCapture(el.dataset.id, el.dataset.kind); break;
      case 'dismiss-capture': await actions.dismissCapture(el.dataset.id); break;
      case 'add-term': await actions.addTerm(); break;
      case 'generate-brief': await actions.generateBrief(el.dataset.id); break;
      case 'mark-reviewed': await actions.markReviewed(el.dataset.id); break;
      case 'delete-term': await actions.deleteTerm(el.dataset.id); break;
      case 'add-watch': await actions.addWatch(); break;
      case 'pick-watch-file': await actions.pickWatchFile(); break;
      case 'open-watch': await actions.openWatch(el.dataset.id); break;
      case 'delete-watch': await actions.deleteWatch(el.dataset.id); break;
      case 'set-review-tab': actions.setReviewTab(el.dataset.tab); break;
      case 'generate-flashcards': await actions.generateFlashcards(); break;
      case 'generate-flashcards-ai': await actions.generateFlashcards('ai'); break;
      case 'export-anki-apkg': await actions.exportFlashcardsAnki('apkg'); break;
      case 'export-anki-csv': await actions.exportFlashcardsAnki('csv'); break;
      case 'shuffle-flash': actions.shuffleFlash(); break;
      case 'flip-flash': actions.flipFlash(); break;
      case 'grade-flashcard': await actions.gradeFlashcard(el.dataset.id, el.dataset.grade); break;
      case 'flash-prev': actions.flashPrev(); break;
      case 'flash-next': actions.flashNext(); break;
      case 'bypass-daily-limit': state.ignoreDailyLimit = true; state.flashDeck = []; render(); break;
      case 'start-quiz': await actions.startQuiz(); break;
      case 'answer-quiz': {
        const qid = el.dataset.qid;
        const ci = Number(el.dataset.choiceIndex);
        const q = state.quizState && state.quizState.quiz && (state.quizState.quiz.questions || []).find((x) => x.id === qid);
        if (q && q.choices && q.choices[ci] !== undefined) actions.answerQuiz(qid, q.choices[ci], ci);
        break;
      }
      case 'submit-quiz': await actions.submitQuiz(); break;
      case 'retry-weak-quiz': actions.retryWeakQuiz(); break;
      case 'new-quiz': state.quizState = null; render(); break;
      case 'load-interview': await actions.loadInterview(); break;
      case 'generate-interview-pdf': await actions.generateInterviewFromPdf(); break;
      case 'toggle-interview-answer': actions.toggleInterviewAnswer(el.dataset.id); break;
      case 'set-interview-confidence': await actions.setInterviewConfidence(el.dataset.id, el.dataset.confidence); break;
      case 'set-tools-tab': actions.setToolsTab(el.dataset.tab); break;
      case 'rescan-commands': await actions.rescanCommands(); break;
      case 'add-command': await actions.addCommand(); break;
      case 'copy-command': {
        const cmd = (state.DB.commands || []).find((x) => x.id === el.dataset.id);
        if (cmd) { await navigator.clipboard.writeText(cmd.command); showNotice('Copied: ' + cmd.command.slice(0, 60)); }
        break;
      }
      case 'delete-command': await actions.deleteCommand(el.dataset.id); break;
      case 'save-settings': await actions.saveSettings(); break;
      case 'apply-ai-preset': actions.applyAiPreset(el.dataset.preset); break;
      case 'pick-backup-folder': await actions.pickBackupFolder(); break;
      case 'export-backup': await actions.exportBackup(); break;
      case 'import-backup-merge': await actions.importBackup('merge'); break;
      case 'import-backup': await actions.importBackup('replace'); break;
      case 'export-roadmap-preset': await actions.exportRoadmapPreset(el.dataset.preset); break;
      case 'import-roadmap-preset': await actions.importRoadmapPreset(); break;
      case 'check-updates': await actions.checkUpdates(); break;
      case 'pick-capture-file': await actions.pickCaptureFileUI(); break;
      case 'reset-all': await actions.resetAll(); break;
    } } finally { if (asyncAction) { delete el.dataset.busy; el.removeAttribute('aria-busy'); } }
  });

  $('#view').addEventListener('change', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    switch (el.dataset.action) {
      case 'ask-course-change': actions.askCourseChanged(); break;
      case 'ask-item-change': actions.askItemChanged(); break;
      case 'ask-term-change': actions.askTermChanged(); break;
      case 'set-term-status': await actions.setTermStatus(el.dataset.id, el.value); break;
      case 'set-roadmap-preset': await actions.setRoadmapPreset(el.value); break;
      case 'set-roadmap-goal': await actions.setRoadmapGoal(el.value); break;
      case 'set-playback-rate': await R.player.applyPlaybackRate(el.value, true); break;
      case 'pdf-page-set': await actions.pdfPageSet(el.dataset.courseId, el.dataset.itemId, Number(el.value)); break;
      case 'chat-course-change': state.chatCourseId = el.value; break;
    }
  });

  $('#view').addEventListener('keydown', (e) => {
    if (e.target && e.target.id === 'chatInput' && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (R.chat) R.chat.sendChat();
    }
  });

  $('#view').addEventListener('input', (e) => {
    if (e.target && e.target.id === 'noteText' && state.notePreviewMode && R.markdown) {
      R.markdown.updatePreview();
    }
    const el = e.target.closest('[data-action]');
    if (!el) return;
    if (el.dataset.action === 'search-commands') {
      state.cmdQuery = el.value;
      views.tools.renderCommandsListOnly();
    } else if (el.dataset.action === 'search-transcript') {
      state.trQuery = el.value;
      if (R.transcript) R.transcript.renderTranscriptListOnly();
    } else if (el.dataset.action === 'search-everything') {
      actions.doSearch();
    }
  });

  $('#view').addEventListener('paste', (e) => {
    if (!e.target || e.target.id !== 'noteText' || !R.markdown) return;
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (const it of items) {
      if (it.kind === 'file' && String(it.type || '').startsWith('image/')) {
        e.preventDefault();
        R.markdown.attachImageFileToNote(it.getAsFile());
        break;
      }
    }
  });
  $('#view').addEventListener('dragover', (e) => {
    if (e.target && e.target.id === 'noteText') e.preventDefault();
  });
  $('#view').addEventListener('drop', (e) => {
    if (!e.target || e.target.id !== 'noteText' || !R.markdown) return;
    const files = (e.dataTransfer && e.dataTransfer.files) || [];
    for (const f of files) {
      if (String(f.type || '').startsWith('image/')) {
        e.preventDefault();
        R.markdown.attachImageFileToNote(f);
      }
    }
  });

  const unsubData = window.revisit.onDataChanged(async () => {
    state.DB = await window.revisit.getData();
    if (state.view === 'courses' || state.view === 'dashboard') render();
  });
  const unsubNotice = window.revisit.onNotice((msg) => showNotice(msg));
  const unsubTr = window.revisit.onTranscribeProgress((payload) => {
    if (R.transcript) R.transcript.setProgress(payload);
  });
  const unsubChat = window.revisit.onAiChatEvent((payload) => {
    if (R.chat) R.chat.handleChatEvent(payload);
  });
  const unsubCapture = window.revisit.onOpenQuickCapture(() => modals.openCaptureModal());
  const unsubPomo = window.revisit.onTogglePomodoro(() => { if (R.productivity) R.productivity.togglePomodoro(); });
  window.addEventListener('beforeunload', () => {
    if (typeof unsubData === 'function') unsubData();
    if (typeof unsubNotice === 'function') unsubNotice();
    if (typeof unsubTr === 'function') unsubTr();
    if (typeof unsubChat === 'function') unsubChat();
    if (typeof unsubCapture === 'function') unsubCapture();
    if (typeof unsubPomo === 'function') unsubPomo();
    if (R.productivity) R.productivity.cleanup();
  }, { once: true });

  R.router = { go, render, load };
  load();
})();
