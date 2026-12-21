(() => {
  'use strict';
  const R = (globalThis.__Revisit = globalThis.__Revisit || {});
  const { $, $$, esc } = R.utils;
  const { state } = R;
  const { dueCards, reviewDeckInfo } = R.selectors;

  function flashCardAreaHtml(due) {
    const cards = state.DB.flashcards || [];
    const info = reviewDeckInfo();
    const deck = info.capped ? [] : (info.deck.length ? info.deck : (due.length ? due : cards));
    if (!state.flashDeck.length || !deck.some((f) => f.id === (state.flashDeck[state.flashIndex] || {}).id)) {
      state.flashDeck = deck.slice();
      state.flashIndex = 0;
      state.flashFlipped = false;
    }
    const fd = state.flashDeck;
    const cur = fd[state.flashIndex];
    const limitBadge = `Today: ${info.reviewedToday}/${info.dailyLimit || '∞'}`;
    return `
    <div class="row" style="margin-bottom:14px"><select id="flashCourse" title="Scope flashcards to a course"><option value="">All courses</option>${((state.DB && state.DB.courses) || []).map((c) => `<option value="${esc(c.id)}" ${state.flashCourseId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select><button class="btn primary" data-action="generate-flashcards">✨ Generate from my notes</button>
    <button class="btn" data-action="generate-flashcards-ai">🤖 Generate with AI</button>
    <button class="btn" data-action="export-anki-apkg">📦 Export Anki (.apkg)</button>
    <button class="btn" data-action="export-anki-csv">📄 Export CSV</button>
    <button class="btn" data-action="shuffle-flash">Shuffle</button><span class="muted small">${fd.length ? (state.flashIndex + 1) + ' / ' + fd.length : ''} · ${due.length} due · ${limitBadge} · ${cards.length} total</span></div>
    ${info.capped ? `<div class="card"><h3>🎉 Daily review limit reached (${info.reviewedToday}/${info.dailyLimit})</h3><p class="muted">You hit your daily goal! ${due.length} more card(s) are waiting for tomorrow, or review extra now.</p><button class="btn primary" data-action="bypass-daily-limit">Review more anyway</button></div>`
      : fd.length && cur ? `<div class="card flash" data-action="flip-flash"><div class="small muted">${state.flashFlipped ? 'ANSWER — click to flip back' : 'QUESTION — click to reveal'}</div>
      <div class="q" style="margin-top:14px">${esc(state.flashFlipped ? cur.back : cur.front)}</div>
      <div class="small muted" style="margin-top:10px">Due: ${esc(cur.due || 'today')} · Interval: ${cur.interval || 0}d · Stability: ${cur.stability || 0}d · Difficulty: ${cur.difficulty || 5}/10</div></div>
      <div class="row" style="justify-content:center;margin-top:14px">
        <button class="btn danger" data-action="grade-flashcard" data-id="${esc(cur.id)}" data-grade="again">↺ Again</button>
        <button class="btn" data-action="grade-flashcard" data-id="${esc(cur.id)}" data-grade="hard">Hard</button>
        <button class="btn primary" data-action="grade-flashcard" data-id="${esc(cur.id)}" data-grade="good">Good</button>
        <button class="btn" data-action="grade-flashcard" data-id="${esc(cur.id)}" data-grade="easy">Easy</button>
      </div>
      <div class="row" style="justify-content:center;margin-top:8px"><button class="btn ghost" data-action="flash-prev">← Prev</button><button class="btn ghost" data-action="flash-next">Next →</button></div>`
    : '<div class="empty">No flashcards yet. Write some notes first, then press “Generate from my notes”.</div>'}`;
  }

  function renderFlashcardAreaOnly() {
    const area = $('#flashCardArea');
    if (!area) return false;
    area.innerHTML = flashCardAreaHtml(dueCards());
    return true;
  }

  function reviewFlashcardsHtml(due) {
    const cards = state.DB.flashcards || [];
    return `<p class="muted">Smart review (FSRS): memory-stability scheduling prioritizes due cards up to your daily limit. Again resets, Easy pushes weeks away.</p>
    <div id="flashCardArea">${flashCardAreaHtml(due)}</div>
    <h2>All cards (${cards.length})</h2>
    ${cards.slice(0, 20).map((f) => `<div class="note"><b>${esc(f.front)}</b><div class="muted small">${esc(f.back)}</div><span class="badge ${f.known ? 'done' : 'doing'}">${f.known ? 'Known' : 'Learning'}</span> <span class="small muted">due ${esc(f.due || 'today')} · ${f.interval || 0}d</span></div>`).join('') || '<p class="muted">None yet.</p>'}`;
  }

  function reviewQuizHtml() {
    const DB = state.DB;
    const courses = DB.courses || [];
    const qs = state.quizState;
    const quiz = qs && qs.quiz;
    const attempts = (DB.quizAttempts || []).slice().reverse().slice(0, 5);
    let body = '';
    if (quiz && !qs.submitted) {
      body = `<div class="card"><h3>${esc(quiz.title)} <span class="small muted">(${esc(quiz.source === 'ai' ? 'AI-generated' : 'Offline — from your notes')})</span></h3>
      ${quiz.questions.map((q, i) => `<div style="margin:14px 0"><b>${i + 1}. ${esc(q.question)}</b><div class="row" style="margin-top:6px">${q.choices.map((ch, ci) => `<button class="btn ${qs.answers[q.id] === ch ? 'primary' : ''}" data-action="answer-quiz" data-qid="${esc(q.id)}" data-choice-index="${ci}">${esc(ch)}</button>`).join('')}</div></div>`).join('')}
      <button class="btn primary" data-action="submit-quiz">Submit — see my score</button></div>`;
    } else if (quiz && qs.submitted) {
      const res = qs.result;
      body = `<div class="card"><h3>Result: ${res.score} / ${res.total} (${Math.round((res.score / res.total) * 100)}%)</h3>
      <p class="muted">Weak topics: ${res.weakTopics.length ? res.weakTopics.map(esc).join(', ') : 'none — nice work 🎉'}</p>
      ${res.weakTopics.length ? '<button class="btn primary" data-action="retry-weak-quiz">Retry weak topics only</button> ' : ''}
      <button class="btn" data-action="new-quiz">Take a new quiz</button>
      ${quiz.questions.map((q, i) => { const a = res.answers.find((x) => x.q === q.id); const ok = a && a.correct; return `<div class="note"><b>${i + 1}. ${esc(q.question)}</b><div>Your answer: <b>${esc(a ? a.chosen : '—')}</b> ${ok ? '✅' : '❌ — correct: <b>' + esc(q.answer) + '</b>'}</div><div class="small muted">${esc(q.explanation || '')}</div></div>`; }).join('')}</div>`;
    }
    return `<p class="muted">Questions are built from your notes, transcripts and terms. With an AI key they are richer; without one, Revisit blanks out key terms from your own sentences (offline).</p>
    <div class="row" style="margin-bottom:14px"><select id="quizCourse">${courses.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>
    <button class="btn primary" data-action="start-quiz">✨ Generate quiz for this course</button></div>
    ${body}
    <h2>Recent attempts</h2>
    ${attempts.length ? attempts.map((a) => `<div class="note"><b>${esc(a.title || 'Quiz')}</b> — ${a.score}/${a.total} · ${(a.date || '').slice(0, 10)} · Weak: ${esc((a.weakTopics || []).join(', ') || 'none')}</div>`).join('') : '<p class="muted small">No attempts yet.</p>'}`;
  }

  function updateQuizChoiceInPlace(qid, chosenIndex) {
    const btns = $$(`button[data-action="answer-quiz"][data-qid="${CSS.escape(qid)}"]`);
    if (!btns.length) return false;
    for (const b of btns) b.classList.toggle('primary', Number(b.dataset.choiceIndex) === chosenIndex);
    return true;
  }

  function reviewInterviewHtml() {
    const DB = state.DB;
    const topics = (DB._interviewTopics && DB._interviewTopics.length) ? DB._interviewTopics : ['Jenkins', 'Docker', 'Kubernetes', 'Terraform', 'Linux', 'Git'];
    const list = state.interviewList.length ? state.interviewList : (DB.interview || []).filter((q) => q.topic === state.interviewTopic);
    const weak = (DB.interview || []).filter((q) => q.confidence === 'dont').length;
    return `<p class="muted">Three honest sources, labelled: <b>Curated bank</b> (built-in, real questions + model answers), <b>AI</b> (generated live with your key), <b>PDF</b> (generated from text you paste from a PDF you add). Revisit does not browse the live internet itself — the “from the internet” part is the AI provider when a key is set.</p>
    <div class="row" style="margin-bottom:14px"><select id="ivTopic">${topics.map((t) => `<option ${t === state.interviewTopic ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <button class="btn primary" data-action="load-interview">Load questions</button>
    <button class="btn" data-action="generate-interview-pdf">✨ Generate from a PDF / pasted text</button>
    <span class="small muted">${weak} marked “Don't know” — review those first.</span></div>
    <textarea id="ivPaste" placeholder="Optional: paste text from a PDF (or a job description) here, then press “Generate from a PDF / pasted text”. Without an AI key, only the curated bank is used."></textarea>
    ${list.length ? list.map((q) => `<div class="note"><b>${esc(q.question)}</b> <span class="tag">${esc(q.source || 'bank')}</span> <span class="tag">${esc(q.topic || '')}</span>
      ${state.interviewShowAnswer[q.id] ? `<div style="margin-top:8px" class="${/[\u0600-\u06FF]/.test(q.answer || '') ? 'rtl' : ''}">${esc(q.answer || '')}</div>` : `<button class="btn ghost small" style="margin-top:6px" data-action="toggle-interview-answer" data-id="${esc(q.id)}">Show model answer</button>`}
      <div class="row" style="margin-top:8px"><span class="small muted">How confident are you?</span>
      ${['know', 'unsure', 'dont'].map((cf) => `<button class="btn small ${q.confidence === cf ? 'primary' : ''}" data-action="set-interview-confidence" data-id="${esc(q.id)}" data-confidence="${cf}">${cf === 'know' ? '✓ Know it' : cf === 'unsure' ? '? Unsure' : '✗ Don\'t know'}</button>`).join('')}</div></div>`).join('') : '<div class="empty">Pick a topic and press “Load questions”.</div>'}`;
  }

  function viewReview() {
    const due = dueCards();
    const tabs = [['flashcards', '🃏 Flashcards'], ['quiz', '📝 Quiz'], ['interview', '🎤 Interview']];
    let body = '';
    if (state.reviewTab === 'quiz') body = reviewQuizHtml();
    else if (state.reviewTab === 'interview') body = reviewInterviewHtml();
    else body = reviewFlashcardsHtml(due);
    return `<h1>📚 Review</h1><p class="muted">Everything that makes it stick — in one place. <b>${due.length} card${due.length === 1 ? '' : 's'} due today.</b></p>
    <div class="row" style="margin-bottom:14px">${tabs.map(([t, l]) => `<button class="btn ${state.reviewTab === t ? 'primary' : ''}" data-action="set-review-tab" data-tab="${t}">${l}</button>`).join('')}</div>
    ${body}`;
  }

  R.views = R.views || {};
  R.views.review = { viewReview, renderFlashcardAreaOnly, updateQuizChoiceInPlace };
})();
