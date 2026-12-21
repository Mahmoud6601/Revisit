(() => {
  'use strict';
  const R = (globalThis.__Revisit = globalThis.__Revisit || {});
  const { $, esc, uid, fmtTime, toFileUrl, showNotice, getAdjacentLessons } = R.utils;
  const { state, save } = R;
  const courseActions = {
    async addCourse() {
      const folder = await window.revisit.pickFolder();
      if (!folder) return;
      const r = await window.revisit.addCourse(folder);
      if (!r.ok) { showNotice('Could not add course: ' + (r.error || 'unknown error')); return; }
      state.DB = await window.revisit.getData();
      R.router.go('course', r.course.id);
      showNotice('Course added: ' + r.course.name + ' — ' + (r.course.items || []).length + ' lessons found.');
    },
    async createDemo() {
      const r = await window.revisit.createDemoCourse();
      if (r.ok) { state.DB = await window.revisit.getData(); R.router.render(); showNotice('Demo course created — open it from Courses.'); }
    },
    async rescanAll() {
      for (const c of state.DB.courses || []) await window.revisit.rescanCourse(c.id);
      state.DB = await window.revisit.getData();
      R.router.render();
      showNotice('All courses rescanned.');
    },
    async locateCourse(id) {
      const folder = await window.revisit.pickFolder();
      if (!folder) return;
      const c = (state.DB.courses || []).find((x) => x.id === id);
      if (!c) return;
      c.rootPath = folder; c.missing = false; await save();
      const r = await window.revisit.rescanCourse(id);
      if (r.ok) { state.DB = await window.revisit.getData(); R.router.render(); showNotice('Folder located and rescanned.'); }
    },
    async renameCourse(id, newName) {
      const r = await window.revisit.renameCourse(id, newName);
      if (!r.ok) { showNotice('Could not rename: ' + (r.error || 'unknown error')); return false; }
      state.DB = await window.revisit.getData();
      R.router.render();
      showNotice('Renamed to ' + r.newName);
      return true;
    },
    renameCoursePrompt(id) {
      const c = (state.DB.courses || []).find((x) => x.id === id);
      if (!c) return;
      R.modals.showConfirmModal({
        title: 'Rename course',
        message: 'Rename "' + c.name + '"? This changes only the name shown in Revisit — your course folder on disk keeps its name.',
        showInput: true, inputValue: c.name, confirmLabel: 'Rename',
        onConfirm: async (val) => { await R.actions.renameCourse(id, val); },
      });
    },
    async removeCourse(id) {
      const r = await window.revisit.removeCourse(id);
      if (!r.ok) { showNotice('Could not remove: ' + (r.error || 'unknown error')); return false; }
      const wasOpen = state.currentCourseId === id;
      state.DB = await window.revisit.getData();
      if (wasOpen) { state.currentCourseId = null; state.currentItemId = null; state.view = 'courses'; }
      R.router.render();
      showNotice('Removed "' + r.removedName + '" from Revisit. Your course files on disk were NOT deleted.' + (r.notesRemoved ? ' (' + r.notesRemoved + ' note' + (r.notesRemoved === 1 ? '' : 's') + ' removed.)' : ''));
      return true;
    },
    removeCoursePrompt(id) {
      const c = (state.DB.courses || []).find((x) => x.id === id);
      if (!c) return;
      R.modals.showConfirmModal({
        title: 'Remove course?',
        message: 'Remove ' + c.name + ' from Revisit? This removes its progress, notes and flashcards from the app. Your course files on disk are NOT deleted.',
        showInput: false, confirmLabel: 'Remove from Revisit',
        onConfirm: async () => { await R.actions.removeCourse(id); },
      });
    },
    openItem(courseId, itemId) {
      if (state.currentPersistFn) { try { state.currentPersistFn(); } catch (_) {} R.cleanupPlayerBindings(); }
      state.view = 'course';
      state.currentCourseId = courseId;
      state.currentItemId = itemId;
      state.pendingNoteImages = [];
      state.trQuery = '';
      state.activeTrIndex = -1;
      document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === 'courses'));
      const c = (state.DB.courses || []).find((x) => x.id === courseId);
      const it = c && (c.items || []).find((i) => i.id === itemId);
      if (it) {
        it.lastOpenedAt = new Date().toISOString();
        window.revisit.updateLessonProgress({ courseId, itemId, lastOpenedAt: it.lastOpenedAt }).catch(() => {});
      }
      R.router.render();
    },
    playPrevLesson() {
      const c = (state.DB.courses || []).find((x) => x.id === state.currentCourseId);
      if (!c) return;
      const adj = getAdjacentLessons(c.items || [], state.currentItemId);
      if (adj.prev) R.actions.openItem(c.id, adj.prev.id);
    },
    playNextLesson() {
      const c = (state.DB.courses || []).find((x) => x.id === state.currentCourseId);
      if (!c) return;
      const adj = getAdjacentLessons(c.items || [], state.currentItemId);
      if (adj.next) R.actions.openItem(c.id, adj.next.id);
    },
    jumpToNote(itemId, sec) {
      const t = Math.max(0, Number(sec) || 0);
      const p = $('#player');
      if (state.currentItemId === itemId && p) { p.currentTime = t; p.play().catch(() => {}); return; }
      state.pendingSeekSec = t;
      R.actions.openItem(state.currentCourseId, itemId);
    },
    async markDone(courseId, itemId, done) {
      const c = (state.DB.courses || []).find((x) => x.id === courseId);
      const it = c && (c.items || []).find((i) => i.id === itemId);
      if (!it) return;
      it.completed = done;
      state.completionSuppressedItemId = done ? null : itemId;
      const r = await window.revisit.setLessonCompleted(courseId, itemId, done);
      if (r && r._roadmap) state.DB._roadmap = r._roadmap;
      if (state.view === 'course' && state.currentCourseId === courseId && state.currentItemId === itemId && $('#player')) {
        R.views.courses.updateMarkDoneInPlace(c, it, done);
        return;
      }
      R.router.render();
    },
    async pdfPage(courseId, itemId, delta) {
      const c = (state.DB.courses || []).find((x) => x.id === courseId);
      const it = c && (c.items || []).find((i) => i.id === itemId);
      if (!it) return;
      return this.pdfPageSet(courseId, itemId, (it.pdfPage || 1) + delta);
    },
    async pdfPageSet(courseId, itemId, pageNum) {
      const c = (state.DB.courses || []).find((x) => x.id === courseId);
      const it = c && (c.items || []).find((i) => i.id === itemId);
      if (!it) return;
      let pageCount = Number(it.pdfPageCount || state.pdfPageCount || 0);
      if (!pageCount) {
        const result = await window.revisit.getPdfPageCount(courseId, itemId);
        if (result && result.ok) pageCount = Number(result.numPages) || 1;
        it.pdfPageCount = pageCount;
        state.pdfPageCount = pageCount;
      }
      it.pdfPage = R.utils.clampPdfPage(pageNum, pageCount || 1);
      it.lastOpenedAt = new Date().toISOString();
      await window.revisit.updateLessonProgress({ courseId, itemId, pdfPage: it.pdfPage, lastOpenedAt: it.lastOpenedAt });
      const f = $('.pdf-frame');
      if (f) {
        try { f.contentWindow.location.hash = 'page=' + it.pdfPage; }
        catch (_) { f.src = toFileUrl(it.path) + '#page=' + it.pdfPage; }
      }
      const l = $('#pdfPageLabel'); if (l) l.textContent = it.pdfPage;
      const inp = $('#pdfPageInput'); if (inp) inp.value = it.pdfPage;
    },
    async addOnlineLink(courseId) {
      const title = $('#onlineTitle').value.trim(), url = $('#onlineUrl').value.trim();
      if (!title || !url) { showNotice('Enter a title and a URL first.'); return; }
      const c = (state.DB.courses || []).find((x) => x.id === courseId);
      if (!c) return;
      c.onlineLinks = c.onlineLinks || [];
      c.onlineLinks.push({ title, url, day: 'Online' });
      await save();
      await window.revisit.rescanCourse(courseId);
      state.DB = await window.revisit.getData();
      R.router.render();
      showNotice('Online lesson added.');
    },
    captureTimestamp() {
      const p = $('#player');
      const t = p ? Math.floor(p.currentTime) : 0;
      $('#stampLabel').textContent = 'at ' + fmtTime(t) + ' — video keeps playing ✓';
      $('#noteText').dataset.ts = t;
      $('#noteText').focus();
    },
    async saveNote() {
      const rawText = $('#noteText').value.trim();
      const images = (state.pendingNoteImages || []).slice();
      if (!rawText && !images.length) { showNotice('Write the note first.'); return; }
      const p = $('#player');
      const ts = Number($('#noteText').dataset.ts || (p ? Math.floor(p.currentTime) : 0));
      const text = rawText || ('📸 Video frame @ ' + fmtTime(ts));
      const tags = $('#noteTags').value.split(',').map((s) => s.trim()).filter(Boolean);
      const links = $('#noteLinks').value.trim() ? [$('#noteLinks').value.trim()] : [];
      const c = (state.DB.courses || []).find((x) => x.id === state.currentCourseId);
      const item = c && (c.items || []).find((i) => i.id === state.currentItemId);
      const r = await window.revisit.createNote({ courseId: state.currentCourseId, itemId: item ? item.id : null, timestampSec: ts, text, tags, links, images });
      if (!r || !r.ok) { showNotice('⚠ ' + ((r && r.error) || 'Could not save note.')); return; }
      state.DB.notes.push(r.note);
      state.pendingNoteImages = [];
      const cmds = r.commandsAdded || [];
      if (cmds.length) { state.DB.commands = state.DB.commands || []; state.DB.commands.push(...cmds); }
      if (state.view === 'course' && $('#notesList')) R.views.courses.refreshNotesPanel();
      else R.router.render();
      showNotice('Note saved at ' + fmtTime(ts) + (item ? ' — ' + item.title : '') + (cmds.length ? ` · ${cmds.length} command(s) added to Tools → Commands.` : ''));
    },
    async deleteNote(id) {
      state.DB.notes = (state.DB.notes || []).filter((n) => n.id !== id);
      await window.revisit.deleteNote(id);
      if (state.view === 'course' && $('#notesList')) R.views.courses.refreshNotesPanel({ preserveDraft: true });
      else R.router.render();
    },
    async summariseNotes() {
      const c = (state.DB.courses || []).find((x) => x.id === state.currentCourseId);
      const text = (state.DB.notes || []).filter((n) => n.courseId === c.id).map((n) => n.text).join('\n');
      if (!text.trim()) { showNotice('No notes for this course yet.'); return; }
      const box = $('#notesSummary'); box.innerHTML = '<p class="muted">Summarising…</p>';
      const r = await window.revisit.aiSummarize(text);
      box.innerHTML = R.views.dashboard.summaryHtml(r, text);
    },
    async extractPdfCurrent(courseId, itemId) {
      const box = $('#pdfTextBox');
      if (box) box.innerHTML = '<span class="muted small">Extracting text from PDF…</span>';
      const r = await window.revisit.extractPdfText(courseId, itemId);
      if (r && r.ok) {
        state.DB = await window.revisit.getData();
        if (box) box.innerHTML = `<span class="small muted">✓ Extracted ${r.numPages} page(s) · ${r.words} words — searchable via FTS5 &amp; Chat</span>`;
        showNotice(`PDF extracted — ${r.words} words across ${r.numPages} page(s).`);
      } else {
        const msg = (r && r.error) || 'Could not extract PDF text.';
        if (box) box.innerHTML = `<div class="notice">⚠ ${esc(msg)}</div>`;
        showNotice('⚠ ' + msg);
      }
      return r;
    },
    async summarisePdf(courseId, itemId) {
      const c = (state.DB.courses || []).find((x) => x.id === courseId);
      let it = c && (c.items || []).find((i) => i.id === itemId);
      if (!c || !it) return;
      const box = $('#pdfSummary') || $('#notesSummary') || $('#videoSummary');
      if (box) box.innerHTML = '<p class="muted">Extracting &amp; summarising PDF…</p>';
      if (!(it.transcript && it.transcript.text)) {
        const ex = await window.revisit.extractPdfText(courseId, itemId);
        if (ex && ex.ok) {
          state.DB = await window.revisit.getData();
          const fc = (state.DB.courses || []).find((x) => x.id === courseId);
          it = (fc && (fc.items || []).find((i) => i.id === itemId)) || it;
          const tb = $('#pdfTextBox');
          if (tb) tb.innerHTML = `<span class="small muted">✓ Extracted ${ex.numPages} page(s) · ${ex.words} words</span>`;
        }
      }
      const notesText = (state.DB.notes || []).filter((n) => n.itemId === itemId).map((n) => n.text).join('\n');
      const sourceText = (it.transcript && it.transcript.text) || notesText;
      if (!sourceText.trim()) {
        if (box) box.innerHTML = '<div class="notice">⚠ No selectable text found in this PDF and no notes written yet.</div>';
        return;
      }
      const r = await window.revisit.aiSummarize(sourceText);
      if (box) box.innerHTML = R.views.dashboard.summaryHtml(r, sourceText);
    },
    async exportCourseMarkdown(courseId) {
      const r = await window.revisit.exportCourseMarkdown(courseId);
      if (r && r.ok) showNotice(`Exported ${r.filesWritten} Markdown file(s) to ${r.dir}`);
      else if (r && !r.canceled) showNotice('⚠ ' + (r.error || 'Markdown export failed.'));
    },
    jumpToTerm(termId) {
      state.highlightTermId = termId || null;
      R.router.go('terms');
      setTimeout(() => {
        const card = document.querySelector(`.term-card[data-term-id="${CSS.escape(String(termId))}"]`);
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
    },
    async summariseCurrent() {
      const box = $('#videoSummary'); if (!box) return;
      const c = (state.DB.courses || []).find((x) => x.id === state.currentCourseId);
      const it = c && (c.items || []).find((i) => i.id === state.currentItemId);
      const sourceText = it && it.transcript ? it.transcript.text : (state.DB.notes || []).filter((n) => n.courseId === c.id && (!it || n.itemId === it.id)).map((n) => n.text).join('\n');
      if (!sourceText.trim()) { box.innerHTML = '<p class="muted">Nothing to summarise yet — add a transcript (Transcribe / Import / Paste above) or write a note for this lesson first.</p>'; return; }
      box.innerHTML = '<p class="muted">Summarising…</p>';
      const r = await window.revisit.aiSummarize(sourceText.slice(0, 12000));
      box.innerHTML = R.views.dashboard.summaryHtml(r, sourceText) + (it && it.transcript ? '<p class="small muted">Source: transcript (' + esc(it.transcript.source) + ').</p>' : '<p class="small muted">Source: your notes for this lesson. Add a transcript for a fuller summary.</p>');
      state.lastSummaryText = r.ok ? r.summary : (r.offline || []).join('\n');
      state.lastSummaryKey = state.currentCourseId + ':' + state.currentItemId;
    },
    async listenSummary() {
      if ('speechSynthesis' in window && window.speechSynthesis.speaking) {
        window.speechSynthesis.cancel();
        showNotice('Stopped listening.');
        return;
      }
      const c = (state.DB.courses || []).find((x) => x.id === state.currentCourseId);
      const it = c && (c.items || []).find((i) => i.id === state.currentItemId);
      const box = $('#videoSummary');
      const key = state.currentCourseId + ':' + state.currentItemId;
      let summaryText = (state.lastSummaryKey === key && state.lastSummaryText) ? state.lastSummaryText : '';
      let text = '';
      let summaryRes = null;
      if (!summaryText) {
        if (it && it.transcript) text = it.transcript.text;
        else text = (state.DB.notes || []).filter((n) => n.courseId === c.id).map((n) => n.text).join(' ');
        if (!text.trim()) { showNotice('Nothing to listen to yet — add a transcript or some notes first.'); return; }
        summaryRes = await window.revisit.aiSummarize(text.slice(0, 6000));
        summaryText = summaryRes.ok ? summaryRes.summary : (summaryRes.offline || []).join(' ');
        state.lastSummaryText = summaryText;
        state.lastSummaryKey = key;
      }
      try {
        if (!('speechSynthesis' in window)) {
          if (box && summaryRes) box.innerHTML = '<div class="notice">⚠ This browser cannot speak (speechSynthesis unavailable). The summary text is shown below.</div>' + R.views.dashboard.summaryHtml(summaryRes, text);
          return;
        }
        state.speakUtterance = new SpeechSynthesisUtterance(summaryText);
        state.speakUtterance.lang = /[\u0600-\u06FF]/.test(summaryText) ? 'ar-SA' : 'en-US';
        state.speakUtterance.rate = 1.0;
        window.speechSynthesis.speak(state.speakUtterance);
        if (box) {
          const baseHtml = summaryRes ? R.views.dashboard.summaryHtml(summaryRes, text) : box.innerHTML.replace(/<p class="small muted">🔊[\s\S]*?<\/p>/, '');
          box.innerHTML = baseHtml + '<p class="small muted">🔊 Playing the summary (built-in voice, free). Press “Listen to summary” again to stop. Speed/voice: use your system voice settings.</p>';
        }
      } catch (e) { showNotice('Could not play audio summary: ' + e.message); }
    },
    toggleFit() {
      const p = $('#player'); if (!p) return;
      p.classList.toggle('fit-original');
      showNotice(p.classList.contains('fit-original') ? 'Original size — scroll to see the full video. Press again to fit the panel.' : 'Fitted to the panel.');
    },
    async transcribeCurrent() {
      const c = (state.DB.courses || []).find((x) => x.id === state.currentCourseId);
      const it = c && (c.items || []).find((i) => i.id === state.currentItemId);
      if (!it) return;
      const box = $('#transcriptBox');
      if (R.transcript) R.transcript.setProgress({ stage: 'checking', pct: 5, message: 'Checking ffmpeg and Whisper settings…' });
      const ws = await window.revisit.whisperStatus();
      if (!ws.ffmpeg) {
        if (R.transcript) R.transcript.setProgress({ stage: 'done' });
        if (box) box.innerHTML = '<div id="transcriptStatus"></div><div class="notice">⚠ ffmpeg is not installed, so audio cannot be extracted. Install it with <span class="kbd">winget install Gyan.FFmpeg</span> (then restart Revisit), or use “Import transcript” / “Paste transcript” — those work right now, no ffmpeg needed.</div>';
        return;
      }
      showNotice('Transcribing ' + it.title + '…');
      const r = await window.revisit.transcribeLesson(c.id, it.id);
      if (r.ok) {
        state.DB = await window.revisit.getData();
        state.activeTrIndex = -1;
        const freshC = (state.DB.courses || []).find((x) => x.id === state.currentCourseId);
        const freshIt = freshC && (freshC.items || []).find((i) => i.id === state.currentItemId);
        const meta = $('#trMetaLabel');
        if (meta && freshIt && freshIt.transcript) meta.innerHTML = `<b>Transcript:</b> ✓ ${esc(freshIt.transcript.source)} · ${r.words} words · ${esc(freshIt.transcript.date || '')}`;
        if (R.transcript) R.transcript.refreshTranscriptBox();
        showNotice('Transcript saved — ' + r.words + ' words. Summaries now use it automatically.');
      } else {
        if (R.transcript) R.transcript.setProgress({ stage: 'done' });
        if (box && !r.canceled) box.innerHTML = '<div id="transcriptStatus"></div><div class="notice">⚠ ' + esc(r.hint || r.error || 'Transcription failed.') + '</div>';
      }
    },
    async cancelTranscribe() {
      await window.revisit.cancelTranscribe();
    },
    async importTranscriptCurrent() {
      const c = (state.DB.courses || []).find((x) => x.id === state.currentCourseId);
      const it = c && (c.items || []).find((i) => i.id === state.currentItemId);
      if (!it) return;
      const r = await window.revisit.importTranscript(c.id, it.id);
      if (r.ok) {
        state.DB = await window.revisit.getData();
        state.trQuery = '';
        state.activeTrIndex = -1;
        const freshC = (state.DB.courses || []).find((x) => x.id === state.currentCourseId);
        const freshIt = freshC && (freshC.items || []).find((i) => i.id === state.currentItemId);
        const meta = $('#trMetaLabel');
        if (meta && freshIt && freshIt.transcript) meta.innerHTML = `<b>Transcript:</b> ✓ ${esc(freshIt.transcript.source)} · ${r.words} words · ${esc(freshIt.transcript.date || '')}`;
        if (R.transcript) R.transcript.refreshTranscriptBox();
        else R.router.render();
        showNotice('Transcript imported — ' + r.words + ' words.');
      } else if (!r.canceled) showNotice('⚠ ' + (r.error || 'Import failed.'));
    },
    pasteTranscriptCurrent() {
      const c = (state.DB.courses || []).find((x) => x.id === state.currentCourseId);
      const it = c && (c.items || []).find((i) => i.id === state.currentItemId);
      if (!it) return;
      R.modals.showConfirmModal({
        title: 'Paste transcript',
        message: 'Paste the transcript text for "' + it.title + '" (.srt, .vtt, [MM:SS] lines, or plain text). Timestamps become clickable & synced subtitles!',
        showInput: true, multiline: true, inputValue: '', confirmLabel: 'Save transcript',
        onConfirm: async (val) => {
          const r = await window.revisit.saveTranscriptText(c.id, it.id, val);
          if (r.ok) {
            state.DB = await window.revisit.getData();
            state.trQuery = '';
            state.activeTrIndex = -1;
            const freshC = (state.DB.courses || []).find((x) => x.id === state.currentCourseId);
            const freshIt = freshC && (freshC.items || []).find((i) => i.id === state.currentItemId);
            const meta = $('#trMetaLabel');
            if (meta && freshIt && freshIt.transcript) meta.innerHTML = `<b>Transcript:</b> ✓ ${esc(freshIt.transcript.source)} · ${r.words} words · ${esc(freshIt.transcript.date || '')}`;
            if (R.transcript) R.transcript.refreshTranscriptBox();
            else R.router.render();
            showNotice('Transcript saved — ' + r.words + ' words.');
          } else showNotice('⚠ ' + (r.error || 'Could not save transcript.'));
        },
      });
    },
    openAskMuse(ctx) {
      state.askCtx = { courseId: (ctx && ctx.courseId) || null, itemId: (ctx && ctx.itemId) || null, termId: (ctx && ctx.termId) || null };
      state.askPrompt = '';
      R.router.go('askmuse');
    },
    askCourseChanged() {
      state.askCtx.courseId = $('#askCourse').value || null;
      state.askCtx.itemId = null;
      state.askCtx.termId = $('#askTerm') ? ($('#askTerm').value || null) : state.askCtx.termId;
      state.askPrompt = '';
      R.router.render();
    },
    askItemChanged() {
      state.askCtx.itemId = $('#askItem').value || null;
      state.askPrompt = '';
      R.router.render();
    },
    askTermChanged() {
      state.askCtx.termId = $('#askTerm').value || null;
      if (state.askCtx.termId) { state.askCtx.courseId = null; state.askCtx.itemId = null; }
      state.askPrompt = '';
      R.router.render();
    },
    async buildAskMusePromptUI() {
      const q = ($('#askQuestion').value || '').trim();
      const r = await window.revisit.buildAskMusePrompt({ courseId: state.askCtx.courseId, itemId: state.askCtx.itemId, termId: state.askCtx.termId, question: q });
      if (!r.ok) { showNotice('Could not build the prompt.'); return; }
      state.askPrompt = r.prompt;
      const box = $('#askPrompt'); if (box) box.value = state.askPrompt;
      const lbl = $('#askPromptLabel'); if (lbl) lbl.textContent = 'Prompt ready — ' + r.label + ' (' + state.askPrompt.length + ' characters)';
    },
    async copyAndOpenMuse() {
      if (!state.askPrompt) await R.actions.buildAskMusePromptUI();
      if (!state.askPrompt) return;
      try { await navigator.clipboard.writeText(state.askPrompt); } catch (_) { const box = $('#askPrompt'); if (box) { box.select(); document.execCommand('copy'); } }
      const q = ($('#askQuestion').value || '').trim();
      state.DB.askMuse = state.DB.askMuse || [];
      state.DB.askMuse.unshift({ id: uid('am'), question: q || '(explain this topic)', contextLabel: R.views.terms.askMuseContextLabel(), prompt: state.askPrompt, answer: '', status: 'waiting', courseId: state.askCtx.courseId, itemId: state.askCtx.itemId, termId: state.askCtx.termId, createdAt: new Date().toISOString(), savedNoteId: null });
      await save(); R.router.render();
      await window.revisit.openMuse();
      showNotice('Prompt copied — paste it in Muse, then come back here and paste Muse\'s answer below.');
    },
    async saveAskMuseAnswer(entryId) {
      const answer = ($('#askAnswer').value || '').trim();
      if (!answer) { showNotice('Paste Muse\'s answer in the box first.'); return; }
      const entry = (state.DB.askMuse || []).find((h) => h.id === entryId) || (state.DB.askMuse || [])[0];
      if (!entry) { showNotice('Build a prompt and copy it to Muse first.'); return; }
      entry.answer = answer; entry.status = 'saved';
      let savedWhere = '';
      if (entry.termId) {
        const t = (state.DB.terms || []).find((x) => x.id === entry.termId);
        if (t) { t.museAnswer = answer; t.lastReviewedAt = new Date().toISOString(); savedWhere = 'saved as the answer on term "' + t.name + '"'; }
      } else if (entry.courseId) {
        const c = (state.DB.courses || []).find((x) => x.id === entry.courseId);
        const it = c && (c.items || []).find((i) => i.id === entry.itemId);
        const note = { id: uid('n'), courseId: entry.courseId, itemId: it ? it.id : null, timestampSec: it ? (it.positionSec || 0) : 0, text: '💬 Muse answer — ' + entry.question + '\n\n' + answer, tags: ['muse', 'ask-muse'], links: [], images: [], createdAt: new Date().toISOString() };
        state.DB.notes.push(note); entry.savedNoteId = note.id;
        savedWhere = 'saved as a note on "' + (c ? c.name : 'course') + '"' + (it ? ' at ' + fmtTime(it.positionSec || 0) + ' — ' + it.title : '');
      } else {
        savedWhere = 'saved in your Ask Muse history';
      }
      await save(); R.router.render();
      showNotice('Muse\'s answer ' + savedWhere + '.');
    },
    async deleteAskMuseEntry(id) {
      state.DB.askMuse = (state.DB.askMuse || []).filter((h) => h.id !== id);
      await save(); R.router.render();
    },
  };
  R.actions = Object.assign(R.actions || {}, courseActions);
})();
