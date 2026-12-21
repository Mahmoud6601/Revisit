(() => {
  'use strict';
  const R = (globalThis.__Revisit = globalThis.__Revisit || {});
  const { $, esc, uid, showNotice, normalizeDailyReviewLimit } = R.utils;
  const { state, save, applyTheme } = R;
  const { dueCards } = R.selectors;

  const studyActions = {
    async addTerm() {
      const name = ($('#termNameInput') || $('#quickTermInput')).value.trim();
      if (!name) return;
      await R.actions.addTermByName(name);
    },
    async addTermByName(name, brief) {
      const b = brief || { definition: '', usedFor: '', example: '', whenToLearn: '', whereToLearn: '' };
      const t = { id: uid('t'), name, brief: b, status: 'new', createdAt: new Date().toISOString(), lastReviewedAt: null };
      state.DB.terms.push(t); await save(); R.router.render(); showNotice('Term saved: ' + name); return t;
    },
    async setTermStatus(id, s) {
      const t = (state.DB.terms || []).find((x) => x.id === id);
      if (t) { t.status = s; if (s !== 'new') t.lastReviewedAt = new Date().toISOString(); await save(); R.router.render(); }
    },
    async markReviewed(id) {
      const t = (state.DB.terms || []).find((x) => x.id === id);
      if (t) { t.lastReviewedAt = new Date().toISOString(); if (t.status === 'new') t.status = 'reading'; await save(); R.router.render(); }
    },
    async deleteTerm(id) {
      state.DB.terms = (state.DB.terms || []).filter((t) => t.id !== id);
      await save(); R.router.render();
    },
    async generateBrief(id) {
      const t = (state.DB.terms || []).find((x) => x.id === id); if (!t) return;
      showNotice('Generating brief for ' + t.name + '…');
      const r = await window.revisit.aiTermBrief(t.name);
      if (r.ok && r.brief) { t.brief = r.brief; await save(); R.router.render(); showNotice('Brief ready for ' + t.name); }
      else showNotice('⚠ ' + (r.hint || r.error || 'Could not generate brief.'));
    },
    async addWatch() {
      const title = $('#wlTitle').value.trim(), url = $('#wlUrl').value.trim(), cat = $('#wlCat').value;
      if (!title || !url) { showNotice('Enter a title and a link first.'); return; }
      state.DB.watchLater.push({ id: uid('w'), title, url, kind: 'link', category: cat, addedAt: new Date().toISOString() });
      await save(); R.router.render();
    },
    async pickWatchFile() {
      const p = await window.revisit.pickFile([{ name: 'Media', extensions: ['mp4', 'mkv', 'mp3', 'webm'] }]);
      if (p) { $('#wlUrl').value = p; $('#wlTitle').value = $('#wlTitle').value || p.split(/[/\\]/).pop(); }
    },
    async openWatch(id) {
      const w = (state.DB.watchLater || []).find((x) => x.id === id); if (!w) return;
      const r = (w.path || (w.url && !w.url.startsWith('http')))
        ? await window.revisit.openFileExternal(w.path || w.url)
        : await window.revisit.openExternal(w.url);
      if (r && !r.ok) showNotice('⚠ ' + (r.error || 'Blocked item.'));
    },
    async deleteWatch(id) {
      state.DB.watchLater = (state.DB.watchLater || []).filter((w) => w.id !== id);
      await save(); R.router.render();
    },
    setReviewTab(t) { state.reviewTab = t; R.router.render(); },
    async generateFlashcards(mode) {
      if (mode === 'ai') showNotice('Generating flashcards with AI…');
      const courseId = ($('#flashCourse') || {}).value || '';
      state.flashCourseId = courseId;
      const r = await window.revisit.generateFlashcards({ mode: mode === 'ai' ? 'ai' : 'offline', courseId: courseId || null });
      if (!r || !r.ok) { showNotice((r && r.error) || 'No notes or terms to build cards from yet.'); return; }
      state.DB.flashcards = r.flashcards || [];
      state.flashDeck = dueCards().length ? dueCards().slice() : state.DB.flashcards.slice();
      state.flashIndex = 0; state.flashFlipped = false; R.router.render();
      showNotice(r.added ? `${r.added} new flashcard(s) added (${r.total} total — ${r.mode === 'ai' ? 'AI' : 'SM-2 kept'}).` : `All ${r.total} flashcards are already up to date.`);
    },
    async exportFlashcardsAnki(format) {
      const r = await window.revisit.exportFlashcardsAnki(format);
      if (r && r.ok) showNotice(`Exported ${r.count} flashcard(s) to ${r.path}`);
      else if (r && !r.canceled) showNotice('⚠ ' + (r.error || 'Export failed.'));
    },
    shuffleFlash() {
      state.flashDeck = (state.DB.flashcards || []).slice().sort(() => Math.random() - 0.5);
      state.flashIndex = 0; state.flashFlipped = false;
      if (!R.views.review.renderFlashcardAreaOnly()) R.router.render();
    },
    flipFlash() {
      state.flashFlipped = !state.flashFlipped;
      if (!R.views.review.renderFlashcardAreaOnly()) R.router.render();
    },
    flashNext() {
      if (!state.flashDeck.length) return;
      state.flashIndex = (state.flashIndex + 1) % state.flashDeck.length;
      state.flashFlipped = false;
      if (!R.views.review.renderFlashcardAreaOnly()) R.router.render();
    },
    flashPrev() {
      if (!state.flashDeck.length) return;
      state.flashIndex = (state.flashIndex - 1 + state.flashDeck.length) % state.flashDeck.length;
      state.flashFlipped = false;
      if (!R.views.review.renderFlashcardAreaOnly()) R.router.render();
    },
    async gradeFlashcard(id, grade) {
      const r = await window.revisit.gradeFlashcard(id, grade);
      if (!r || !r.ok || !r.card) return;
      const idx = (state.DB.flashcards || []).findIndex((x) => x.id === id);
      if (idx !== -1) state.DB.flashcards[idx] = r.card;
      if (r.stats) state.DB.stats = r.stats;
      const info = R.selectors.reviewDeckInfo();
      state.flashDeck = info.deck.length ? info.deck.slice() : state.DB.flashcards.slice();
      state.flashIndex = 0; state.flashFlipped = false; R.router.render();
      showNotice(grade === 'again' ? 'Back in today\'s pile.' : `FSRS: next review in ${r.card.interval} day${r.card.interval === 1 ? '' : 's'} (${r.card.due}).`);
    },
    async startQuiz() {
      const courseId = $('#quizCourse') ? $('#quizCourse').value : ((state.DB.courses || [])[0] || {}).id;
      if (!courseId) { showNotice('Add a course first.'); return; }
      showNotice('Generating quiz…');
      const r = await window.revisit.generateQuiz(courseId);
      if (!r.ok) { showNotice('⚠ ' + (r.error || 'Could not generate quiz.')); return; }
      state.quizState = { quiz: r.quiz, answers: {}, submitted: false, result: null };
      R.router.render();
    },
    answerQuiz(qid, choice, choiceIndex) {
      if (!state.quizState) return;
      state.quizState.answers[qid] = choice;
      if (typeof choiceIndex !== 'number' || !R.views.review.updateQuizChoiceInPlace(qid, choiceIndex)) {
        R.router.render();
      }
    },
    async submitQuiz() {
      if (!state.quizState) return;
      const q = state.quizState.quiz;
      let score = 0; const weak = []; const answers = [];
      for (const item of q.questions) {
        const chosen = state.quizState.answers[item.id] || '';
        const correct = chosen === item.answer;
        if (correct) score++; else if (item.topic && !weak.includes(item.topic)) weak.push(item.topic);
        answers.push({ q: item.id, chosen, correct });
      }
      state.DB.quizAttempts = state.DB.quizAttempts || [];
      state.DB.quizAttempts.push({ id: uid('qa'), quizId: q.id, courseId: q.courseId, title: q.title, score, total: q.questions.length, weakTopics: weak, date: new Date().toISOString(), answers });
      state.quizState.submitted = true;
      state.quizState.result = { score, total: q.questions.length, weakTopics: weak, answers };
      await save(); R.router.render();
      showNotice(`Quiz done: ${score}/${q.questions.length}` + (weak.length ? ' — weak: ' + weak.join(', ') : ' — no weak topics 🎉'));
    },
    retryWeakQuiz() {
      if (!state.quizState || !state.quizState.result) return;
      const weak = state.quizState.result.weakTopics;
      const qs = state.quizState.quiz.questions.filter((x) => weak.includes(x.topic));
      if (!qs.length) { showNotice('No weak topics to retry.'); return; }
      state.quizState = { quiz: { ...state.quizState.quiz, title: state.quizState.quiz.title + ' — weak only', questions: qs }, answers: {}, submitted: false, result: null };
      R.router.render();
    },
    async loadInterview() {
      state.interviewTopic = $('#ivTopic') ? $('#ivTopic').value : state.interviewTopic;
      const r = await window.revisit.getInterviewBank();
      const bank = (r.bank && r.bank[state.interviewTopic]) || [];
      state.interviewList = bank.map((q, i) => ({ id: 'iv-bank-' + state.interviewTopic + '-' + i, question: q.q, answer: q.a, topic: state.interviewTopic, source: 'bank', confidence: ((state.DB.interview || []).find((x) => x.question === q.q) || {}).confidence || null }));
      R.router.render();
    },
    toggleInterviewAnswer(id) { state.interviewShowAnswer[id] = !state.interviewShowAnswer[id]; R.router.render(); },
    async setInterviewConfidence(id, cf) {
      const q = state.interviewList.find((x) => x.id === id) || (state.DB.interview || []).find((x) => x.id === id);
      if (!q) return;
      let entry = (state.DB.interview || []).find((x) => x.question === q.question);
      if (!entry) { entry = { id: uid('iv'), question: q.question, answer: q.answer, topic: q.topic, source: q.source || 'bank', confidence: cf, courseId: null, createdAt: new Date().toISOString() }; state.DB.interview.push(entry); }
      else entry.confidence = cf;
      q.confidence = cf;
      await save(); R.router.render();
    },
    async generateInterviewFromPdf() {
      state.interviewTopic = $('#ivTopic') ? $('#ivTopic').value : state.interviewTopic;
      const pasted = $('#ivPaste') ? $('#ivPaste').value.trim() : '';
      if (!pasted) { showNotice('Paste text from your PDF into the box first (select the PDF text, copy, paste here). Without an AI key, only the curated bank is used.'); return; }
      showNotice('Generating interview questions from your text…');
      const r = await window.revisit.generateInterview(state.interviewTopic, pasted);
      if (r.ok) {
        state.DB = await window.revisit.getData();
        const bankArr = Array.isArray(r.bank) ? r.bank : ((r.bank && r.bank[state.interviewTopic]) || []).map((q, i) => ({ id: 'iv-bank-' + state.interviewTopic + '-' + i, question: q.q, answer: q.a, topic: state.interviewTopic, source: 'bank', confidence: null }));
        state.interviewList = [...(r.generated || []), ...bankArr.filter((b) => !(r.generated || []).some((g) => g.question === b.question))];
        if (r.note) showNotice(r.note);
        R.router.render();
      } else showNotice('⚠ ' + (r.error || 'Could not generate.'));
    },
    setToolsTab(t) { state.toolsTab = t; R.router.render(); },
    async addCommand() {
      const cmd = $('#cmdText').value.trim();
      if (!cmd) { showNotice('Type a command first.'); return; }
      const r = await window.revisit.addCommand({ command: cmd, description: $('#cmdDesc').value.trim(), tags: $('#cmdTags').value.split(',').map((s) => s.trim()).filter(Boolean) });
      if (r && r.ok) { state.DB.commands = r.commands || []; R.router.render(); showNotice('Command added to your library (copy only — never run automatically).'); }
    },
    async deleteCommand(id) {
      state.DB.commands = (state.DB.commands || []).filter((c) => c.id !== id);
      await window.revisit.deleteCommand(id);
      if (!R.views.tools.renderCommandsListOnly()) R.router.render();
    },
    async rescanCommands() {
      const r = await window.revisit.rescanCommands();
      if (r && r.ok) {
        state.DB.commands = r.commands || [];
        R.router.render();
        showNotice(r.added ? r.added + ' command(s) extracted from your notes.' : 'No new commands found in your notes.');
      }
    },
    async setRoadmapGoal(g) {
      state.DB.settings.roadmapGoal = g;
      const r = await window.revisit.saveSettings({ roadmapGoal: g });
      if (r && r.ok) { state.DB.settings = r.settings; state.DB._roadmap = r._roadmap; }
      R.router.render();
    },
    async setRoadmapPreset(preset) {
      state.DB.settings.roadmapPreset = preset;
      state.DB.settings.roadmapStages = null;
      const r = await window.revisit.saveSettings({ roadmapPreset: preset, roadmapStages: null });
      if (r && r.ok) { state.DB.settings = r.settings; state.DB._roadmap = r._roadmap; }
      R.router.render();
      showNotice('Roadmap track updated.');
    },
    async exportRoadmapPreset(presetId) {
      const r = await window.revisit.exportRoadmapPreset(presetId);
      if (r && r.ok) showNotice('Roadmap preset exported to ' + r.path);
      else if (r && !r.canceled) showNotice('⚠ ' + (r.error || 'Export failed.'));
    },
    async importRoadmapPreset() {
      const r = await window.revisit.importRoadmapPreset();
      if (r && r.ok) {
        state.DB.settings = r.settings;
        state.DB._roadmap = r._roadmap;
        R.router.render();
        showNotice(`Imported ${r.count} roadmap stage(s).`);
      } else if (r && !r.canceled) showNotice('⚠ ' + (r.error || 'Import failed.'));
    },
    async checkCaptureInbox() {
      const r = await window.revisit.readCaptureInbox();
      if (r.ok) { state.DB = await window.revisit.getData(); R.router.render(); showNotice(r.added ? r.added + ' new item(s) from your phone inbox.' : 'Inbox checked — nothing new.'); }
      else showNotice('⚠ ' + (r.hint || r.error || 'Could not read the inbox file.'));
    },
    async createCaptureFileUI() {
      const r = await window.revisit.createCaptureFile();
      if (r.ok) { state.DB = await window.revisit.getData(); R.router.render(); showNotice('Inbox file created: ' + r.path + ' — open it in the Drive app on your phone.'); }
      else showNotice('⚠ ' + (r.error || 'Could not create file.'));
    },
    async confirmCapture(id, kind) {
      const r = await window.revisit.confirmCapture(id, kind);
      if (r && r.ok) {
        state.DB = r.data || await window.revisit.getData();
        R.router.render();
        showNotice('Saved to ' + (kind === 'term' ? 'Terms' : kind === 'link' ? 'Watch Later' : 'Notes') + '.');
      }
    },
    async dismissCapture(id) {
      const item = (state.DB.captureInbox || []).find((x) => x.id === id);
      if (item) item.status = 'done';
      await window.revisit.dismissCapture(id);
      R.router.render();
    },
    async pasteCapture() {
      const text = ($('#capturePaste') || {}).value || '';
      if (!text.trim()) { showNotice('Paste one item per line first.'); return; }
      const r = await window.revisit.captureAddText(text, 'paste');
      if (r && r.ok) {
        state.DB.captureInbox = r.captureInbox || [];
        R.router.render();
        showNotice(r.added + ' item(s) added to your Capture Inbox.');
      }
    },
    async saveCaptureModal() {
      const text = $('#captureInput').value.trim(); if (!text) return;
      const r = await window.revisit.captureAddText(text, 'quick');
      $('#captureInput').value = ''; R.modals.closeCaptureModal();
      if (r && r.ok) {
        state.DB.captureInbox = r.captureInbox || [];
        R.router.render();
        showNotice('Captured — find it in Terms → Capture Inbox, and confirm it into Terms / Watch Later / Notes.');
      }
    },
    doSearch() {
      const raw = ($('#searchInput').value || '').trim();
      const box = $('#searchResults');
      if (!box) return;
      if (raw.length < 2) { clearTimeout(state.searchTimer); box.innerHTML = '<p class="muted">Type at least 2 characters.</p>'; return; }
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(async () => {
        const r = await window.revisit.searchAll(raw);
        if ((($('#searchInput') || {}).value || '').trim() !== raw) return;
        const rows = (r && r.results) || [];
        const ql = raw.toLowerCase();
        const open = (row, label = 'Open') => `<button class="btn ghost" data-action="open-search-result" data-kind="${esc(row.kind)}" data-ref-id="${esc(row.refId || '')}" data-course-id="${esc(row.courseId || '')}" data-item-id="${esc(row.itemId || '')}">${label}</button>`;
        const hits = rows.map((row) => {
          if (row.kind === 'lesson') return `📚 <b>${esc(row.title)}</b> ${open(row)}`;
          if (row.kind === 'transcript') {
            const idx = row.body.toLowerCase().indexOf(ql);
            const start = idx >= 0 ? Math.max(0, idx - 40) : 0;
            return `🎙 Transcript — <b>${esc(row.title)}</b>: …${esc(row.body.slice(start, start + 160))}… ${open(row)}`;
          }
          if (row.kind === 'note') return `📝 Note: ${esc(row.body.slice(0, 140))} ${open(row)}`;
          if (row.kind === 'term') return `💡 Term: <b>${esc(row.title)}</b> — ${esc(row.body.slice(0, 140))} ${open(row)}`;
          if (row.kind === 'watchlater') return `⏱ Watch Later: ${esc(row.title)} ${open(row)}`;
          if (row.kind === 'command') return `⌨️ Command: <code>${esc(row.title)}</code> ${open(row)}`;
          return `${esc(row.title || row.body)} ${open(row)}`;
        });
        box.innerHTML = hits.length ? `<p><b>${hits.length}</b> result${hits.length === 1 ? '' : 's'}</p>` + hits.map((h) => `<div class="note">${h}</div>`).join('') : '<div class="empty">No results for “' + esc(raw) + '”.</div>';
      }, 120);
    },
    async saveSettings() {
      const partial = {};
      if ($('#setTheme')) partial.theme = $('#setTheme').value;
      if ($('#setGoal')) partial.goalMinutesPerDay = Number($('#setGoal').value) || 30;
      if ($('#setReviewLimit')) partial.dailyReviewLimit = Math.max(0, Number($('#setReviewLimit').value) || 0);
      if ($('#setGlobalShortcut')) partial.globalShortcut = $('#setGlobalShortcut').value.trim();
      if ($('#setMinimizeTray')) partial.minimizeToTray = !!$('#setMinimizeTray').checked;
      if ($('#autoBackupFreq')) partial.autoBackupFrequency = $('#autoBackupFreq').value;
      if ($('#backupRetention')) partial.backupRetention = Math.max(1, Number($('#backupRetention').value) || 7);
      if ($('#aiProvider')) { const provider = $('#aiProvider').value; partial.ai = { provider, openaiBaseUrl: $('#aiBase').value.trim(), openaiKey: $('#aiKey').value.trim(), geminiKey: $('#aiGemini').value.trim(), anthropicKey: $('#aiAnthropic').value.trim(), model: $('#aiModel').value.trim(), models: { ...(((state.DB.settings || {}).ai || {}).models || {}), [provider]: $('#aiModel').value.trim() }, baseUrls: { ...(((state.DB.settings || {}).ai || {}).baseUrls || {}), [provider]: $('#aiBase').value.trim() } }; }
      if ($('#whisperMode')) partial.whisper = { mode: $('#whisperMode').value, localBin: ($('#whisperBin') || {}).value.trim() || '', localModel: ($('#whisperModel') || {}).value.trim() || '', language: ($('#whisperLang') || {}).value.trim() || '' };
      if ($('#backupFolder')) partial.backupFolder = $('#backupFolder').value.trim();
      if ($('#captureInboxFile')) partial.captureInboxFile = $('#captureInboxFile').value.trim();
      if ($('#roadmapStagesText')) {
        const stages = $('#roadmapStagesText').value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
          const [name, kw] = l.split(':');
          return { id: 'custom-' + name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: name.trim(), keywords: (kw || name).split(',').map((s) => s.trim()).filter(Boolean) };
        });
        partial.roadmapStages = stages.length ? stages : null;
      }
      const r = await window.revisit.saveSettings(partial);
      if (r && r.ok) { state.DB.settings = r.settings; state.DB._roadmap = r._roadmap; }
      applyTheme(); R.router.render(); showNotice('Settings saved.');
    },
    openSearchResult(kind, courseId, itemId, refId) {
      if (kind === 'lesson' || kind === 'transcript' || kind === 'note') {
        if (courseId && itemId) return R.actions.openItem(courseId, itemId);
      }
      if (kind === 'term') { state.highlightTermId = refId || ''; return R.router.go('terms'); }
      if (kind === 'watchlater') return R.router.go('watchlater');
      if (kind === 'command') { state.toolsTab = 'commands'; return R.router.go('tools'); }
      if (kind === 'askmuse') { return R.router.go('askmuse'); }
      if (kind === 'quiz' || kind === 'quizAttempt') { state.reviewTab = 'quiz'; return R.router.go('review'); }
      if (kind === 'interview') { state.reviewTab = 'interview'; return R.router.go('review'); }
      if (kind === 'capture') return R.router.go('terms');
      if (courseId && itemId) return R.actions.openItem(courseId, itemId);
      showNotice('This result is available in its section.');
    },
    applyAiPreset(preset) {
      if (!$('#aiProvider')) return;
      if (preset === 'ollama') {
        $('#aiProvider').value = 'ollama';
        if ($('#aiBase')) $('#aiBase').value = 'http://127.0.0.1:11434/v1';
        if ($('#aiModel')) $('#aiModel').value = 'llama3.2';
        showNotice('Ollama preset applied — click Save AI settings to store.');
      } else if (preset === 'lm-studio') {
        $('#aiProvider').value = 'lm-studio';
        if ($('#aiBase')) $('#aiBase').value = 'http://127.0.0.1:1234/v1';
        if ($('#aiModel')) $('#aiModel').value = 'local-model';
        showNotice('LM Studio preset applied — click Save AI settings to store.');
      }
    },
    async pickBackupFolder() { const f = await window.revisit.pickFolder(); if (f) $('#backupFolder').value = f; },
    async pickCaptureFileUI() {
      const r = await window.revisit.pickCaptureFile();
      if (r.ok) { state.DB = await window.revisit.getData(); R.router.render(); showNotice('Inbox file set: ' + r.path); }
      else if (!r.canceled) showNotice('⚠ ' + (r.error || 'Could not pick file.'));
    },
    async exportBackup() {
      const r = await window.revisit.exportBackup($('#backupFolder') ? $('#backupFolder').value.trim() : '');
      const m = $('#backupMsg');
      if (m) m.textContent = r.ok ? '✅ Backup saved to ' + r.path + ' (metadata only — no videos).' : '⚠ ' + (r.error || 'Export failed.');
    },
    async importBackup(mode = 'merge') {
      const r = await window.revisit.importBackup({ mode });
      if (r.ok) { state.DB = await window.revisit.getData(); R.router.render(); showNotice(mode === 'merge' ? 'Backup smart-merged cleanly.' : 'Backup imported.'); }
      else if (!r.canceled) showNotice('⚠ ' + (r.error || 'Import failed.'));
    },
    async checkUpdates() {
      const msgEl = $('#updateStatusMsg');
      if (msgEl) msgEl.textContent = 'Checking for updates…';
      const r = await window.revisit.checkUpdates();
      const txt = (r && r.ok) ? r.message : ('⚠ ' + ((r && r.error) || 'Update check failed.'));
      if (msgEl) msgEl.textContent = txt;
      showNotice(txt);
    },
    async resetAll() {
      if (!confirm('Delete ALL Revisit data (courses, notes, terms, progress)? This cannot be undone. Export a backup first if you need it.')) return;
      const r = await window.revisit.resetAll();
      if (r && r.ok) {
        state.DB = r.data;
        state.currentCourseId = null; state.currentItemId = null;
        state.flashDeck = []; state.quizState = null; state.interviewList = [];
        R.router.render();
        showNotice('All data reset.');
      }
    },
  };

  R.actions = Object.assign(R.actions || {}, studyActions);
})();

