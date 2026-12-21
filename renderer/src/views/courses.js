(() => {
  'use strict';
  const R = (globalThis.__Revisit = globalThis.__Revisit || {});
  const { $, esc, fmtTime, naturalCompare, toFileUrl, isRtl, SPEED_STEPS, getAdjacentLessons } = R.utils;
  const { state } = R;
  const { courseProgress, statusBadge, lastItem } = R.selectors;

  function courseCard(c) {
    const p = courseProgress(c);
    const li = lastItem(c);
    return `<div class="card course-card" data-action="go" data-view="course" data-arg="${esc(c.id)}">
      <div class="row" style="justify-content:space-between"><strong>${esc(c.name)}</strong>${statusBadge(c)}</div>
      ${c.missing ? `<div class="badge warn" style="margin-top:6px">⚠ Folder missing — <a href="#" data-action="locate-course" data-id="${esc(c.id)}" data-stop="1">Locate folder</a></div>` : ''}
      <div class="progress"><i style="width:${p}%"></i></div>
      <div class="small muted">${p}% complete · ${(c.items || []).length} lessons${li ? ' · Last: ' + esc(li.title) + (li.positionSec ? ' @ ' + fmtTime(li.positionSec) : '') : ''}</div>
      <div class="row" style="margin-top:8px"><button class="btn ghost small" data-action="rename-course" data-id="${esc(c.id)}" data-stop="1">✏️ Rename</button>
      <button class="btn ghost small danger" data-action="remove-course" data-id="${esc(c.id)}" data-stop="1">🗑 Remove</button></div>
    </div>`;
  }

  function viewCourses() {
    const courses = state.DB.courses || [];
    return `<h1>📚 Courses</h1><p class="muted">${courses.length} course${courses.length === 1 ? '' : 's'} · folders are watched — add a file to a course folder and it appears here automatically.</p>
    <div class="row" style="margin-bottom:14px"><button class="btn primary" data-action="add-course">+ Add course folder</button>
    <button class="btn" data-action="create-demo">Try the demo course</button>
    <button class="btn" data-action="rescan-all">↻ Rescan all</button></div>
    ${courses.length ? `<div class="grid c2">${courses.map(courseCard).join('')}</div>` : '<div class="empty">No courses yet. Add a folder like <span class="kbd">D:\\Courses\\Jenkins</span> with <span class="kbd">Day 01</span>, <span class="kbd">Day 02</span>… inside.</div>'}`;
  }

  function notesHtml(c, notes) {
    if (!notes.length) return '<p class="muted small">No notes for this course yet.</p>';
    return notes.slice().reverse().map((n) => {
      const it = (c.items || []).find((i) => i.id === n.itemId);
      return `<div class="note ${isRtl(n.text) ? 'rtl' : ''}">
        <div class="row" style="justify-content:space-between"><span>${it ? `<button class="ts" data-action="jump-to-note" data-item-id="${esc(n.itemId)}" data-sec="${n.timestampSec || 0}">⏱ ${fmtTime(n.timestampSec || 0)} — ${esc(it.title)}</button>` : '<span class="muted small">General note</span>'}</span>
        <span class="small muted">${(n.createdAt || '').slice(0, 10)}</span></div>
        <div class="note-md" style="margin-top:6px">${R.markdown ? R.markdown.renderNoteMarkdown(n.text, state.DB.terms || []) : esc(n.text)}</div>
        ${(n.tags || []).map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}
        ${(n.links || []).map((l) => `<div><a href="#" data-action="open-external" data-url="${esc(l)}">${esc(l)}</a></div>`).join('')}
        ${(n.images || []).map((im) => `<img src="${toFileUrl(im)}" data-action="preview-image" data-src="${toFileUrl(im)}" alt="note screenshot" title="Click to view full size">`).join('')}
        <div class="row" style="margin-top:6px"><button class="btn ghost small" data-action="delete-note" data-id="${esc(n.id)}">Delete</button></div>
      </div>`;
    }).join('');
  }

  function pendingImagesHtml() {
    const imgs = state.pendingNoteImages || [];
    if (!imgs.length) return '';
    return imgs.map((im, idx) => `<div class="pending-shot">
      <img src="${toFileUrl(im)}" data-action="preview-image" data-src="${toFileUrl(im)}" alt="captured frame">
      <button type="button" title="Remove screenshot" data-action="remove-pending-image" data-index="${idx}">×</button>
    </div>`).join('');
  }

  function refreshPendingImages() {
    const el = $('#pendingImages');
    if (el) el.innerHTML = pendingImagesHtml();
  }

  function playerHtml(c, item) {
    const fileUrl = toFileUrl(item.path);
    const adj = getAdjacentLessons(c.items || [], item.id);
    const rate = (state.DB.settings && state.DB.settings.playbackRate) || 1;
    const autoNext = state.DB.settings && state.DB.settings.autoNext !== false;
    const head = `<div class="row" style="justify-content:space-between"><h3 style="margin:0">${esc(item.title)}</h3><span id="lessonStatusBadge" class="badge ${item.completed ? 'done' : 'doing'}">${item.completed ? '✓ Completed' : '▶ In progress'}</span></div>
    <p class="small muted">${esc(item.day || '')} · ${item.kind}${item.path ? ' · ' + esc(item.fileName || '') : ''}${adj.total ? ` · Lesson ${adj.index + 1} of ${adj.total}` : ''}</p>`;
    if (item.kind === 'link') return head + `<div class="card"><p>This is an online lesson. YouTube / Facebook embeds are blocked, so it opens in your browser.</p><div class="row"><button class="btn primary" data-action="open-external" data-url="${esc(item.url)}">↗ Open in browser</button><button class="btn" id="markDoneBtn" data-action="mark-done" data-course-id="${esc(c.id)}" data-item-id="${esc(item.id)}" data-done="${!item.completed}">${item.completed ? 'Mark not done' : 'Mark done'}</button></div></div>`;
    if (item.kind === 'document') return head + `<div class="card notice"><p>This file format is indexed as a course item but cannot be previewed inside Revisit yet. Open it with the default Windows application.</p><button class="btn primary" data-action="open-file-external" data-path="${esc(item.path)}">↗ Open externally</button></div>`;
    if (item.kind === 'pdf') return head + `
      <iframe class="pdf-frame" src="${fileUrl}#page=${item.pdfPage || 1}"></iframe>
      <div class="row" style="margin-top:8px"><button class="btn" data-action="pdf-page" data-course-id="${esc(c.id)}" data-item-id="${esc(item.id)}" data-delta="-1">← Prev page</button><span>Page <b id="pdfPageLabel">${item.pdfPage || 1}</b></span><input id="pdfPageInput" type="number" min="1" value="${item.pdfPage || 1}" data-action="pdf-page-set" data-course-id="${esc(c.id)}" data-item-id="${esc(item.id)}" style="width:68px" title="Jump to page"><button class="btn" data-action="pdf-page" data-course-id="${esc(c.id)}" data-item-id="${esc(item.id)}" data-delta="1">Next page →</button>
      <button class="btn" data-action="extract-pdf" data-course-id="${esc(c.id)}" data-item-id="${esc(item.id)}">📄 Extract PDF text</button>
      <button class="btn" data-action="summarise-pdf" data-course-id="${esc(c.id)}" data-item-id="${esc(item.id)}">✨ Summarise this PDF</button>
      <button class="btn" id="markDoneBtn" data-action="mark-done" data-course-id="${esc(c.id)}" data-item-id="${esc(item.id)}" data-done="${!item.completed}">${item.completed ? 'Mark not done' : 'Mark done'}</button></div>
      <div id="pdfTextBox" style="margin-top:6px">${item.transcript && item.transcript.text ? `<span class="small muted">✓ PDF text indexed (${item.transcript.text.split(/\s+/).length} words — searchable via FTS5 &amp; Chat)</span>` : '<span class="small muted">Tip: PageUp/PageDown navigates pages; “Extract PDF text” makes this PDF searchable &amp; AI-ready.</span>'}</div>
      <div id="pdfSummary" style="margin-top:10px"></div>`;
    if (item.kind === 'video' || item.kind === 'audio') {
      const tag = item.kind === 'video' ? 'video' : 'audio';
      const tr = item.transcript;
      const sizeMb = item.size ? (item.size / 1048576).toFixed(1) + ' MB' : '';
      return head + `
      <${tag} id="player" controls preload="metadata" src="${fileUrl}"></${tag}>
      <div id="autoNextBanner" class="auto-next-banner hidden"></div>
      <div class="player-toolbar">
        <button class="btn small" data-action="prev-lesson" ${adj.prev ? '' : 'disabled'}>⏮ Prev</button>
        <button class="btn small" data-action="next-lesson" ${adj.next ? '' : 'disabled'}>⏭ Next</button>
        <select id="speedSelect" data-action="set-playback-rate" title="Playback speed">${SPEED_STEPS.map((s) => `<option value="${s}" ${Number(rate) === s ? 'selected' : ''}>${s}×</option>`).join('')}</select>
        ${item.kind === 'video' ? '<button class="btn small" data-action="toggle-pip" title="Picture-in-Picture (P)">🗗 PiP</button>' : ''}
        <button class="btn small ${state.alwaysOnTop ? 'primary' : ''}" id="pinWindowBtn" data-action="toggle-pin" title="Keep Revisit on top of other windows">📌 Pin</button>
        ${item.kind === 'video' ? '<button class="btn small" data-action="capture-screenshot" title="Save current video frame to note (S)">📸 Snap frame</button>' : ''}
        <button class="btn small" data-action="loop-a" title="Set loop start A">🔁 A</button>
        <button class="btn small" data-action="loop-b" title="Set loop end B">B</button>
        <button class="btn small ghost" data-action="loop-clear" title="Clear A-B loop">✕</button>
        <span id="loopStatus" class="small muted"></span>
        <button class="btn small ${autoNext ? 'primary' : ''}" id="autoNextBtn" data-action="toggle-auto-next" title="Automatically open next lesson when video ends">${autoNext ? '⏭ Auto-Next: ON' : '⏭ Auto-Next: OFF'}</button>
      </div>
      <div class="row" style="margin-top:8px"><span class="small muted" id="posLabel">Resuming at ${fmtTime(item.positionSec || 0)}${item.duration ? ' / ' + fmtTime(item.duration) : ''}</span>
      <span class="small muted" id="videoRes">${item.kind === 'video' ? 'Resolution loads with the video…' : ''}</span>
      ${sizeMb ? `<span class="small muted">File: ${sizeMb} — played as-is, never re-encoded.</span>` : ''}
      <button class="btn small" data-action="toggle-fit">⤢ Fit / Original size</button>
      <button class="btn" id="markDoneBtn" data-action="mark-done" data-course-id="${esc(c.id)}" data-item-id="${esc(item.id)}" data-done="${!item.completed}">${item.completed ? 'Mark not done' : 'Mark done'}</button></div>
      <details class="small muted" style="margin-top:6px"><summary>⌨️ Keyboard shortcuts</summary><div style="margin-top:4px"><span class="kbd">Space</span>/<span class="kbd">K</span> Play/Pause · <span class="kbd">J</span>/<span class="kbd">L</span> ±10s · <span class="kbd">←</span>/<span class="kbd">→</span> ±5s · <span class="kbd">&lt;</span>/<span class="kbd">&gt;</span> Speed · <span class="kbd">M</span> Stamp time · <span class="kbd">S</span> Snap frame · <span class="kbd">P</span> PiP · <span class="kbd">F</span> Fullscreen</div></details>
      <div class="row" style="margin-top:8px"><span class="small" id="trMetaLabel"><b>Transcript:</b> ${tr ? `✓ ${esc(tr.source)} · ${tr.text.split(/\s+/).length} words · ${esc(tr.date || '')}` : 'none yet'}</span>
      <button class="btn" data-action="transcribe-current">🎙 Transcribe</button>
      <button class="btn" data-action="import-transcript">📄 Import .srt / .vtt / .txt</button>
      <button class="btn" data-action="paste-transcript">✏️ Paste transcript</button></div>
      <div id="transcriptBox" style="margin-top:8px">${R.transcript ? R.transcript.transcriptBoxHtml(tr) : ''}</div>
      <div class="row" style="margin-top:8px"><button class="btn" data-action="summarise-current">✨ Summarise this lesson</button>
      <button class="btn" data-action="listen-summary">🔊 Listen to summary</button></div>
      <div id="videoSummary" style="margin-top:10px"></div>
      <p class="small muted">Video quality: Revisit plays your original file directly — it never transcodes or re-encodes it. If it looks softer here than in VLC, use “Fit / Original size” above, or “Open externally”. The resolution badge (once the video loads) shows the file's real size.</p>
      <div class="row"><button class="btn" data-action="open-file-external" data-path="${esc(item.path || '')}">↗ Open externally</button>
      <button class="btn" data-action="show-in-folder" data-path="${esc(item.path || '')}">Show in folder</button></div>`;
    }
    return head + '<div class="empty">Unsupported item.</div>';
  }

  function viewCourse() {
    const DB = state.DB;
    const c = DB.courses.find((x) => x.id === state.currentCourseId);
    if (!c) return '<div class="empty">Course not found. <button class="btn" data-action="go" data-view="courses">Back to courses</button></div>';
    const item = (c.items || []).find((i) => i.id === state.currentItemId) || lastItem(c);
    if (!state.currentItemId && item) state.currentItemId = item.id;
    const days = {};
    for (const it of c.items || []) { (days[it.day] = days[it.day] || []).push(it); }
    const notes = DB.notes.filter((n) => n.courseId === c.id);
    return `<div class="row"><button class="btn ghost" data-action="go" data-view="courses">← Courses</button><h1 style="flex:1">${esc(c.name)}</h1><span id="courseStatusBadge">${statusBadge(c)}</span>
    <button class="btn" data-action="rename-course" data-id="${esc(c.id)}">✏️ Rename</button>
    <button class="btn danger" data-action="remove-course" data-id="${esc(c.id)}">🗑 Remove</button>
    <button class="btn" data-action="export-course-md" data-course-id="${esc(c.id)}">📤 Export Markdown</button>
    <button class="btn" data-action="chat-with-course" data-course-id="${esc(c.id)}">🤖 Chat with Course</button>
    <button class="btn primary" data-action="open-ask-muse" data-course-id="${esc(c.id)}" data-item-id="${esc(item ? item.id : '')}">💬 Ask Muse</button></div>
    <p class="muted small">${esc(c.rootPath)} ${c.missing ? `· <span class="badge warn">⚠ Folder missing</span> <button class="btn" data-action="locate-course" data-id="${esc(c.id)}">Locate folder</button>` : ''} ${c.scanWarning ? `<span class="badge warn" title="${esc(c.scanWarning)}">⚠ Scan incomplete. Existing lesson data was kept.</span>` : ''}</p>
    <div class="progress"><i id="courseProgressBar" style="width:${courseProgress(c)}%"></i></div>
    <div class="small muted" id="courseProgressText">${courseProgress(c)}% complete · ${(c.items || []).filter((i) => i.completed).length}/${(c.items || []).length} lessons done</div>
    <div class="row" style="margin:12px 0"><input id="onlineTitle" placeholder="Online lesson title (e.g. Jenkins on YouTube)" style="flex:1"><input id="onlineUrl" placeholder="https://…" style="flex:2"><button class="btn" data-action="add-online-link" data-course-id="${esc(c.id)}">+ Add online lesson</button></div>
    <div class="player-layout">
      <div>
        ${item ? playerHtml(c, item) : '<div class="empty">This course has no playable lessons yet.</div>'}
        <h2>Lessons</h2>
        ${Object.keys(days).sort(naturalCompare).map((d) => `<h3>${esc(d)}</h3>` + days[d].map((it) => `
          <div class="lesson ${item && it.id === item.id ? 'current' : ''}" data-item-id="${esc(it.id)}" data-action="open-item" data-course-id="${esc(c.id)}">
            <span>${it.kind === 'video' ? '🎬' : it.kind === 'audio' ? '🎧' : it.kind === 'pdf' ? '📄' : '🔗'}</span>
            <span class="grow"><span class="t">${esc(it.title)}</span><br><span class="small muted">${it.kind}${it.positionSec ? ' · stopped at ' + fmtTime(it.positionSec) : ''}${it.pdfPage && it.pdfPage > 1 ? ' · page ' + it.pdfPage : ''}</span></span>
            <span class="lesson-status-badge">${it.completed ? '<span class="badge done">✓</span>' : '<span class="badge todo">○</span>'}</span>
          </div>`).join('')).join('') || '<div class="empty">No lessons found in this folder.</div>'}
      </div>
      <div class="card" id="notesPanel">
        <h3>📝 Notes <span class="small muted" id="notesCount">— ${notes.length}</span></h3>
        <p class="small muted">Write while watching — the video keeps playing. The note is stamped with the exact minute.</p>
        <div class="row"><button class="btn primary" data-action="capture-timestamp">⏱ Stamp current time</button><button class="btn sm ${state.notePreviewMode ? 'primary' : ''}" id="notePreviewBtn" data-action="toggle-note-preview">👁 Preview</button><span class="small" id="stampLabel">${item && (item.kind === 'video' || item.kind === 'audio') ? 'at ' + fmtTime(item.positionSec || 0) : '—'}</span></div>
        <textarea id="noteText" placeholder="Write Markdown notes, code blocks, or paste/drop images… (Ctrl+Enter to save)"></textarea>
        <div id="notePreviewBox" class="note ${state.notePreviewMode ? '' : 'hidden'}"></div>
        <div id="pendingImages" class="pending-shots">${pendingImagesHtml()}</div>
        <input id="noteTags" placeholder="tags, comma separated" style="width:100%;margin-top:6px">
        <input id="noteLinks" placeholder="link (optional) — https://…" style="width:100%;margin-top:6px">
        <div class="row" style="margin-top:8px"><button class="btn primary" data-action="save-note">Save note</button>
        <button class="btn" data-action="summarise-notes">✨ Summarise my notes</button></div>
        <div id="notesSummary" style="margin-top:10px"></div>
        <div id="notesList" style="margin-top:12px">${notesHtml(c, notes)}</div>
      </div>
    </div>`;
  }

  function refreshNotesPanel({ preserveDraft = false } = {}) {
    const c = state.DB.courses.find((x) => x.id === state.currentCourseId);
    if (!c) return;
    const notes = state.DB.notes.filter((n) => n.courseId === c.id);
    const listEl = $('#notesList'); if (listEl) listEl.innerHTML = notesHtml(c, notes);
    const cntEl = $('#notesCount'); if (cntEl) cntEl.textContent = '— ' + notes.length;
    if (!preserveDraft) {
      const nt = $('#noteText'); if (nt) { nt.value = ''; delete nt.dataset.ts; }
      const tg = $('#noteTags'); if (tg) tg.value = '';
      const ln = $('#noteLinks'); if (ln) ln.value = '';
      state.notePreviewMode = false;
      const pb = $('#notePreviewBtn'); if (pb) pb.classList.remove('primary');
    }
    const px = $('#notePreviewBox'); if (px) { px.classList.add('hidden'); px.innerHTML = ''; }
    state.pendingNoteImages = [];
    refreshPendingImages();
  }

  function updateMarkDoneInPlace(c, it, done) {
    const pct = courseProgress(c);
    const doneCount = (c.items || []).filter((i) => i.completed).length;
    const totalCount = (c.items || []).length;
    const csb = $('#courseStatusBadge'); if (csb) csb.innerHTML = statusBadge(c);
    const bar = $('#courseProgressBar'); if (bar) bar.style.width = pct + '%';
    const txt = $('#courseProgressText'); if (txt) txt.textContent = `${pct}% complete · ${doneCount}/${totalCount} lessons done`;
    const lsb = $('#lessonStatusBadge');
    if (lsb) {
      lsb.className = 'badge ' + (done ? 'done' : 'doing');
      lsb.textContent = done ? '✓ Completed' : '▶ In progress';
    }
    const btn = $('#markDoneBtn');
    if (btn) {
      btn.textContent = done ? 'Mark not done' : 'Mark done';
      btn.dataset.done = String(!done);
    }
    const rowBadge = document.querySelector(`.lesson[data-item-id="${CSS.escape(String(it.id))}"] .lesson-status-badge`);
    if (rowBadge) rowBadge.innerHTML = done ? '<span class="badge done">✓</span>' : '<span class="badge todo">○</span>';
  }

  R.views = R.views || {};
  R.views.courses = { courseCard, viewCourses, viewCourse, playerHtml, notesHtml, refreshPendingImages, refreshNotesPanel, updateMarkDoneInPlace };
})();
