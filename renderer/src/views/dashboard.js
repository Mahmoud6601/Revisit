(() => {
  'use strict';
  const R = (globalThis.__Revisit = globalThis.__Revisit || {});
  const { esc, fmtTime, todayKey, isRtl } = R.utils;
  const { state } = R;
  const { dueCards, getRoadmap, courseProgress, statusBadge, lastCourse, lastItem, todayMinutes } = R.selectors;

  function summaryHtml(r, originalText) {
    if (r.ok) return `<div class="summary-box ${isRtl(r.summary) ? 'rtl' : ''}">${esc(r.summary)}</div><p class="small muted">✨ AI summary (${esc(r.mode || 'ai')})</p>`;
    const lines = (r.offline || []).map((l) => '• ' + l).join('\n');
    const prompt = 'Summarise this in Arabic and English, short bullet lines:\n\n' + String(originalText || '').slice(0, 4000);
    const pid = 'sp-' + (++state.summaryPromptSeq);
    state.summaryPromptCache.set(pid, prompt);
    return `<div class="summary-box">${esc(lines || 'No text to summarise yet.')}</div>
    <p class="small muted">⚠ ${esc(r.hint || r.error || 'Offline summary.')}</p>
    <button class="btn" data-action="copy-summary-prompt" data-prompt-id="${pid}">📋 Copy prompt for Muse</button>`;
  }

  function viewDashboard() {
    const DB = state.DB;
    const c = lastCourse();
    const li = c ? lastItem(c) : null;
    const newTerms = (DB.terms || []).filter((t) => t.status === 'new');
    const unreadOld = newTerms.filter((t) => (t.createdAt || '').slice(0, 10) !== todayKey());
    const wl = (DB.watchLater || []).slice(0, 5);
    const rm = getRoadmap();
    const goalMin = (DB.settings && DB.settings.goalMinutesPerDay) || 30;
    return `
    <h1>Good to see you back 👋</h1>
    <p class="muted">Pick up exactly where you stopped — no searching, no guessing.</p>
    ${unreadOld.length ? `<div class="notice">💡 You have ${unreadOld.length} term${unreadOld.length > 1 ? 's' : ''} you haven't reviewed yet. <a href="#" data-action="go" data-view="terms">Review them now →</a></div>` : ''}
    ${!c ? `<div class="empty"><h3>No courses yet</h3><p>Add a course folder and Revisit will read its Days, videos and PDFs automatically.</p>
      <div class="row" style="justify-content:center"><button class="btn primary" data-action="add-course">+ Add your first course</button>
      <button class="btn" data-action="create-demo">Try the demo course</button></div></div>`
    : `<div class="card" style="border:2px solid var(--accent)">
        <div class="small muted">CONTINUE WHERE YOU LEFT OFF</div>
        <h2 style="margin:6px 0">${esc(c.name)}</h2>
        ${li ? `<p>${esc(li.day || '')} · ${esc(li.title)}${li.kind === 'video' || li.kind === 'audio' ? ' — stopped at <b>' + fmtTime(li.positionSec) + '</b>' : li.kind === 'pdf' ? ' — page <b>' + (li.pdfPage || 1) + '</b>' : ''}</p>` : '<p class="muted">Not started yet.</p>'}
        <div class="progress"><i style="width:${courseProgress(c)}%"></i></div>
        <div class="small muted">${courseProgress(c)}% complete · ${statusBadge(c)}</div>
        <div class="row" style="margin-top:12px"><button class="btn primary" data-action="go" data-view="course" data-arg="${esc(c.id)}">▶ Continue — ${esc(li ? li.title : c.name)}</button>
        <button class="btn" data-action="go" data-view="courses">All courses</button></div>
      </div>`}
    <div class="grid c3" style="margin-top:16px">
      <div class="card"><h3>💡 New terms <span class="badge warn">${newTerms.length} new</span></h3>
        ${newTerms.length ? newTerms.slice(0, 4).map((t) => `<div class="small" style="margin:6px 0">• <a href="#" data-action="go" data-view="terms">${esc(t.name)}</a> <span class="muted">— ${esc((t.brief && t.brief.definition) || 'no brief yet')}</span></div>`).join('') : '<p class="muted small">Nothing new. Heard a name at work? Hit <b>+ Term</b> bottom-right.</p>'}
        <button class="btn" data-action="go" data-view="terms">Open Terms</button></div>
      <div class="card"><h3>⏱ Watch Later</h3>
        ${wl.length ? wl.map((w) => `<div class="small" style="margin:6px 0">• <a href="#" data-action="open-watch" data-id="${esc(w.id)}">${esc(w.title)}</a> <span class="tag">${esc(w.category || 'General')}</span></div>`).join('') : '<p class="muted small">No videos queued. Add YouTube / Facebook links from Watch Later.</p>'}
        <button class="btn" data-action="go" data-view="watchlater">Open Watch Later</button></div>
      <div class="card"><h3>📈 Today</h3>
        <div style="font-size:26px;font-weight:800">${todayMinutes()} min</div>
        <div class="small muted">Goal: ${goalMin} min/day · 🔥 ${(DB.stats && DB.stats.streak) || 0}-day streak</div>
        <div class="progress"><i style="width:${Math.min(100, Math.round((todayMinutes() / goalMin) * 100))}%"></i></div>
        <p class="small muted">Minutes are counted automatically while a video or audio plays.</p></div>
    </div>
    <div class="grid c2" style="margin-top:16px">
      <div class="card"><h3>🃏 Review — due today <span class="badge warn">${dueCards().length} due</span></h3>
        <p class="muted small">Smart review shows only the cards that are due, in the right order — Again / Hard / Good / Easy changes when each card comes back.</p>
        <button class="btn primary" data-action="go" data-view="review">Start review →</button>
        <button class="btn" data-action="go-review-quiz">📝 Test yourself</button></div>
      <div class="card"><h3>🗺 Roadmap — ${esc((rm.next || { name: 'All done' }).name)}</h3>
        <p class="muted small">Goal: <b>${DB.settings.roadmapGoal === 'freelance' ? 'Freelance' : 'Senior DevOps'}</b> · ${rm.stages.filter((s) => s.status === 'done').length} of ${rm.stages.length} stages done. Next step is highlighted in Tools → Roadmap.</p>
        <button class="btn" data-action="go" data-view="tools">Open roadmap →</button></div>
    </div>
    <div class="card" style="margin-top:16px">
      <h3>📅 Study Activity</h3>
      ${R.productivity ? R.productivity.heatmapHtml((DB.stats && DB.stats.minutesPerDay) || {}, 26) : ''}
    </div>
    ${R.chat ? R.chat.chatCardHtml() : ''}`;
  }

  R.views = R.views || {};
  R.views.dashboard = { viewDashboard, summaryHtml };
})();
