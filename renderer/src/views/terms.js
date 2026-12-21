(() => {
  'use strict';
  const R = (globalThis.__Revisit = globalThis.__Revisit || {});
  const { esc, isRtl } = R.utils;
  const { state } = R;

  function askMuseContextLabel() {
    const DB = state.DB;
    const c = (DB.courses || []).find((x) => x.id === state.askCtx.courseId);
    const t = (DB.terms || []).find((x) => x.id === state.askCtx.termId);
    if (t) return 'Term: ' + t.name;
    if (c) {
      const it = (c.items || []).find((i) => i.id === state.askCtx.itemId);
      return it ? c.name + ' — ' + it.title : c.name;
    }
    return 'General question';
  }

  function viewAskMuse() {
    const DB = state.DB;
    const courses = DB.courses || [];
    const terms = DB.terms || [];
    const c = courses.find((x) => x.id === state.askCtx.courseId);
    const items = c ? (c.items || []) : [];
    const history = DB.askMuse || [];
    const latest = history[0];
    return `<h1>💬 Ask Muse</h1>
    <div class="card" style="margin-bottom:16px">
      <p class="muted"><b>Why Muse isn't a Settings provider:</b> Muse has no public API key or provider endpoint to paste in Settings like OpenAI, Gemini or Anthropic — it lives in the Muse app/chat. So Revisit builds the full prompt for you, you ask Muse in your browser, and you paste the answer back here. No key needed, nothing to configure. The in-app assistant is <b>not</b> Muse and never claims to be.</p>
      <p class="muted">How it works: <b>1.</b> Pick what you're asking about and type your question. <b>2.</b> Press “Copy prompt &amp; open Muse” — the prompt is copied and Muse opens in your browser. <b>3.</b> Paste Muse's answer below and press “Save answer” — it is saved as a note on your course/lesson (or on the term).</p>
      <div class="row"><label>Course</label><select id="askCourse" data-action="ask-course-change"><option value="">— General question —</option>${courses.map((x) => `<option value="${esc(x.id)}" ${state.askCtx.courseId === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
      <label>Lesson</label><select id="askItem" data-action="ask-item-change"><option value="">— Whole course —</option>${items.map((it) => `<option value="${esc(it.id)}" ${state.askCtx.itemId === it.id ? 'selected' : ''}>${esc(it.day || '')} — ${esc(it.title)}</option>`).join('')}</select>
      <label>Term</label><select id="askTerm" data-action="ask-term-change"><option value="">— No term —</option>${terms.map((t) => `<option value="${esc(t.id)}" ${state.askCtx.termId === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
      <p class="small muted" style="margin-top:8px">Context: <b>${esc(askMuseContextLabel())}</b>${c && items.length ? ' · your notes on this lesson are included automatically' : ''}</p>
      <textarea id="askQuestion" placeholder="Your question for Muse… e.g. Explain declarative vs scripted pipelines simply, with an example."></textarea>
      <div class="row" style="margin-top:8px"><button class="btn primary" data-action="build-ask-muse">✨ Build prompt</button>
      <button class="btn primary" data-action="copy-open-muse">📋 Copy prompt &amp; open Muse ↗</button></div>
      <p class="small muted" id="askPromptLabel">${state.askPrompt ? 'Prompt ready' : 'The prompt will appear here — it includes what you are studying, where you stopped, your notes, and your question.'}</p>
      <textarea id="askPrompt" readonly style="min-height:140px" placeholder="Your full prompt will appear here…">${esc(state.askPrompt)}</textarea>
    </div>
    <div class="card" style="margin-bottom:16px">
      <h3>📥 Paste Muse's answer back</h3>
      <p class="small muted">After Muse answers in your browser, copy the answer and paste it here.</p>
      <textarea id="askAnswer" placeholder="Paste Muse's answer here…"></textarea>
      <div class="row" style="margin-top:8px"><button class="btn primary" data-action="save-ask-muse" data-id="${esc(latest ? latest.id : '')}">💾 Save answer in Revisit</button>
      <span class="small muted">${latest ? 'Saving attaches it to: ' + esc(latest.contextLabel) : 'Copy a prompt to Muse first, then save its answer here.'}</span></div>
    </div>
    <h2>History (${history.length})</h2>
    ${history.length ? history.map((h) => `<div class="note">
      <div class="row" style="justify-content:space-between"><b>${esc(h.question)}</b><span class="badge ${h.status === 'saved' ? 'done' : 'doing'}">${h.status === 'saved' ? '✓ Answer saved' : '⏳ Waiting for answer'}</span></div>
      <div class="small muted">${esc(h.contextLabel || '')} · ${(h.createdAt || '').slice(0, 10)}</div>
      ${h.answer ? `<div style="margin-top:8px;white-space:pre-wrap" class="${isRtl(h.answer) ? 'rtl' : ''}">${esc(h.answer)}</div>` : '<p class="muted small">No answer pasted back yet — press “Copy prompt &amp; open Muse” above, ask Muse, then paste the answer.</p>'}
      <div class="row" style="margin-top:6px"><button class="btn ghost small" data-action="copy-ask-prompt" data-id="${esc(h.id)}">Copy prompt again</button>
      <button class="btn ghost small danger" data-action="delete-ask-muse" data-id="${esc(h.id)}">Delete</button></div>
    </div>`).join('') : '<p class="muted">No Ask Muse exchanges yet.</p>'}`;
  }

  function captureInboxHtml() {
    const DB = state.DB;
    const pending = (DB.captureInbox || []).filter((x) => x.status === 'pending');
    const file = (DB.settings && DB.settings.captureInboxFile) || '';
    return `<div class="card" style="margin-bottom:16px"><h3>📥 Capture Inbox ${pending.length ? `<span class="badge warn">${pending.length} waiting</span>` : ''}</h3>
    <p class="small muted">Caught something on your phone? It lands here. <b>How the phone flow works:</b> open <span class="kbd">${esc(file || 'revisit-capture.txt')}</span> in the Google Drive app on your phone, add one item per line — <span class="kbd">term: ArgoCD</span>, a bare <span class="kbd">https://…</span> link, or <span class="kbd">note: …</span> — save, then press “Check inbox” here. Drive syncs the file; Revisit never needs a server or a new account.</p>
    <div class="row"><button class="btn primary" data-action="check-inbox">↻ Check inbox now</button>
    <button class="btn" data-action="create-capture-file">Create inbox file in backup folder</button>
    <span class="small muted">${file ? 'File: ' + esc(file) : 'No inbox file chosen yet — set one in Settings → Capture inbox, or press “Create inbox file”.'}</span></div>
    <textarea id="capturePaste" placeholder="Or paste captures here — one per line: a term, a https:// link, or note: …"></textarea>
    <div class="row" style="margin-top:6px"><button class="btn" data-action="paste-capture">+ Add pasted captures to inbox</button></div>
    ${pending.length ? pending.map((x) => `<div class="note"><b>${x.kind === 'link' ? '🔗' : x.kind === 'note' ? '📝' : '💡'} ${esc(x.text)}</b> <span class="small muted">(${esc(x.source || '')} · ${(x.createdAt || '').slice(0, 10)})</span>
      <div class="row" style="margin-top:6px"><button class="btn primary small" data-action="confirm-capture" data-id="${esc(x.id)}" data-kind="term">→ Terms</button>
      <button class="btn small" data-action="confirm-capture" data-id="${esc(x.id)}" data-kind="link">→ Watch Later</button>
      <button class="btn small" data-action="confirm-capture" data-id="${esc(x.id)}" data-kind="note">→ Notes</button>
      <button class="btn ghost small danger" data-action="dismiss-capture" data-id="${esc(x.id)}">Dismiss</button></div></div>`).join('') : '<p class="small muted">Inbox is empty. Use the floating <b>+ Capture</b> button (bottom-right) on this computer, or the Drive file on your phone.</p>'}
    </div>`;
  }

  function viewTerms() {
    const DB = state.DB;
    const groups = ['new', 'reading', 'learning', 'applied'];
    const label = { new: '🆕 New', reading: '📖 Reading', learning: '📚 Learning', applied: '✅ Applied' };
    return `<h1>💡 Terms inbox</h1><p class="muted">Heard a name at work you don't know? Capture it in seconds — Revisit builds the brief, and reminds you daily to review it.</p>
    <div class="row" style="margin-bottom:14px"><input id="termNameInput" placeholder="New term name… e.g. ArgoCD" style="flex:1"><button class="btn primary" data-action="add-term">+ Add term</button></div>
    ${captureInboxHtml()}
    ${groups.map((g) => {
      const list = (DB.terms || []).filter((t) => t.status === g);
      return `<h2>${label[g]} (${list.length})</h2>` + (list.length ? list.slice().reverse().map((t) => `
      <div class="card term-card${state.highlightTermId === t.id ? ' highlighted' : ''}" data-term-id="${esc(t.id)}" style="margin-bottom:10px">
        <div class="row" style="justify-content:space-between"><h3>${esc(t.name)}</h3><span class="small muted">added ${(t.createdAt || '').slice(0, 10)}${t.lastReviewedAt ? ' · reviewed ' + t.lastReviewedAt.slice(0, 10) : ''}</span></div>
        ${t.brief && t.brief.definition ? `<div class="${isRtl(t.brief.definition) ? 'rtl' : ''}">
          <p><b>What it is:</b> ${esc(t.brief.definition)}</p>
          <p><b>Used for:</b> ${esc(t.brief.usedFor || '—')}</p>
          <p><b>Example:</b> ${esc(t.brief.example || '—')}</p>
          <p><b>When to learn it:</b> ${esc(t.brief.whenToLearn || '—')}</p>
          <p><b>Where to learn it:</b> ${esc(t.brief.whereToLearn || '—')}</p></div>`
        : '<p class="muted">No brief yet.</p>'}
        ${t.museAnswer ? `<div class="summary-box" style="margin-top:8px"><b>💬 Muse's answer:</b><div style="white-space:pre-wrap" class="${isRtl(t.museAnswer) ? 'rtl' : ''}">${esc(t.museAnswer)}</div></div>` : ''}
        <div class="row"><select data-action="set-term-status" data-id="${esc(t.id)}">${groups.map((x) => `<option value="${x}" ${t.status === x ? 'selected' : ''}>${label[x]}</option>`).join('')}</select>
        <button class="btn" data-action="generate-brief" data-id="${esc(t.id)}">✨ Generate brief with AI</button>
        <button class="btn primary" data-action="open-ask-muse" data-term-id="${esc(t.id)}">💬 Ask Muse</button>
        <button class="btn" data-action="mark-reviewed" data-id="${esc(t.id)}">Mark reviewed</button>
        <button class="btn danger" data-action="delete-term" data-id="${esc(t.id)}">Delete</button></div>
      </div>`).join('') : '<p class="muted small">Nothing here.</p>');
    }).join('')}`;
  }

  function viewWatchLater() {
    const DB = state.DB;
    const defaultCats = ['Must watch', 'Learn later', 'Fun / inspiration'];
    const extraCats = Array.from(new Set((DB.watchLater || []).map((w) => w.category || 'General').filter((c) => !defaultCats.includes(c))));
    const cats = [...defaultCats, ...extraCats];
    return `<h1>⏱ Watch Later</h1><p class="muted">YouTube, Facebook or any web link — plus local files. Links open in your browser (embeds are blocked by those sites).</p>
    <div class="card" style="margin-bottom:14px"><div class="row"><input id="wlTitle" placeholder="Title" style="flex:1"><input id="wlUrl" placeholder="https://… or pick a local file" style="flex:2"><select id="wlCat">${defaultCats.map((c) => `<option>${c}</option>`).join('')}</select></div>
    <div class="row" style="margin-top:8px"><button class="btn primary" data-action="add-watch">+ Add to Watch Later</button><button class="btn" data-action="pick-watch-file">📁 Pick a local file</button></div></div>
    ${cats.map((cat) => {
      const list = (DB.watchLater || []).filter((w) => (w.category || 'General') === cat);
      return `<h2>${esc(cat)} (${list.length})</h2>` + (list.length ? list.map((w) => `
      <div class="lesson"><span>⏱</span><span class="grow"><span class="t">${esc(w.title)}</span><br><span class="small muted">${esc(w.url || w.path || '')}</span></span>
      <button class="btn primary" data-action="open-watch" data-id="${esc(w.id)}">Open</button><button class="btn danger" data-action="delete-watch" data-id="${esc(w.id)}">Delete</button></div>`).join('') : '<p class="muted small">Empty.</p>');
    }).join('')}`;
  }

  R.views = R.views || {};
  R.views.terms = { askMuseContextLabel, viewAskMuse, captureInboxHtml, viewTerms, viewWatchLater };
})();
