// Interactive Synced Transcript & Native Video Captions (Phase 6)
(() => {
  const R = globalThis.__Revisit;
  const { state, utils: { $, esc, fmtTime } } = R;

  function getCurrentTranscript() {
    const c = (state.DB.courses || []).find((x) => x.id === state.currentCourseId);
    const it = c && (c.items || []).find((i) => i.id === state.currentItemId);
    return it ? it.transcript : null;
  }

  function findActiveIndex(segments, sec) {
    if (!Array.isArray(segments) || !segments.length) return -1;
    const t = Number(sec) || 0;
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      if (t >= s.start && t < s.end) return i;
    }
    let best = -1;
    for (let i = 0; i < segments.length; i++) {
      if (segments[i].start <= t && t - segments[i].start <= 2) best = i;
    }
    return best;
  }

  function renderSegmentsHtml(segments, query) {
    const q = String(query || '').trim().toLowerCase();
    const rows = [];
    for (let i = 0; i < (segments || []).length; i++) {
      const s = segments[i];
      if (q && !String(s.text || '').toLowerCase().includes(q)) continue;
      const active = i === state.activeTrIndex ? ' active' : '';
      rows.push(
        `<div class="tr-seg${active}" data-action="seek-transcript" data-idx="${i}" data-sec="${s.start}">` +
          `<span class="tr-ts">${esc(fmtTime(Math.floor(s.start)))}</span>` +
          `<span class="tr-txt">${esc(s.text)}</span>` +
        `</div>`
      );
    }
    return rows.length
      ? rows.join('')
      : '<p class="small muted" style="padding:10px">No transcript lines match your search.</p>';
  }

  function transcriptBoxHtml(tr) {
    const statusHtml = '<div id="transcriptStatus"></div>';
    if (!tr) {
      return statusHtml + '<p class="small muted">Transcription needs an AI key or local Whisper (Settings) + ffmpeg, or an imported/pasted transcript (.srt, .vtt, .txt). Summaries use the transcript automatically once it exists.</p>';
    }
    const words = String(tr.text || '').trim() ? String(tr.text).trim().split(/\s+/).length : 0;
    const segs = Array.isArray(tr.segments) ? tr.segments : [];
    if (!segs.length) {
      return statusHtml + `<details><summary>Show transcript (${words} words)</summary><div class="summary-box" style="max-height:220px;overflow:auto">${esc(tr.text || '')}</div></details>`;
    }
    return statusHtml + `<details open>
      <summary>Interactive transcript (${words} words · ${segs.length} timed lines)</summary>
      <div class="tr-toolbar">
        <input id="trSearchInput" data-action="search-transcript" value="${esc(state.trQuery || '')}" placeholder="Filter transcript…">
        <button class="btn sm ${state.captionsEnabled ? 'primary' : ''}" id="trCaptionsBtn" data-action="toggle-captions">${state.captionsEnabled ? 'CC On' : 'CC Off'}</button>
        <button class="btn sm ${state.trAutoScroll ? 'primary' : ''}" id="trAutoScrollBtn" data-action="toggle-tr-autoscroll">${state.trAutoScroll ? 'Auto-scroll On' : 'Auto-scroll Off'}</button>
      </div>
      <div id="transcriptList" class="tr-list">${renderSegmentsHtml(segs, state.trQuery)}</div>
    </details>`;
  }

  function renderTranscriptListOnly() {
    const list = $('#transcriptList');
    const tr = getCurrentTranscript();
    if (!list || !tr || !Array.isArray(tr.segments)) return;
    list.innerHTML = renderSegmentsHtml(tr.segments, state.trQuery);
  }

  function refreshTranscriptBox() {
    const box = $('#transcriptBox');
    const tr = getCurrentTranscript();
    if (box) box.innerHTML = transcriptBoxHtml(tr);
    const v = $('#player');
    if (v && v.tagName === 'VIDEO' && tr) attachTextTrack(v, tr);
  }

  function getOrCreateTrack(videoEl) {
    if (!videoEl || !videoEl.textTracks) return null;
    for (let i = 0; i < videoEl.textTracks.length; i++) {
      if (videoEl.textTracks[i].label === 'Revisit Transcript') return videoEl.textTracks[i];
    }
    return videoEl.addTextTrack ? videoEl.addTextTrack('subtitles', 'Revisit Transcript', 'en') : null;
  }

  function attachTextTrack(videoEl, tr) {
    if (!videoEl || videoEl.tagName !== 'VIDEO') return;
    const segs = tr && Array.isArray(tr.segments) ? tr.segments : [];
    const track = getOrCreateTrack(videoEl);
    if (!track) return;
    const key = segs.length ? `${segs.length}:${segs[0].start}:${segs[0].text.slice(0, 24)}` : 'empty';
    if (track.__revisitKey !== key) {
      try {
        while (track.cues && track.cues.length) track.removeCue(track.cues[0]);
      } catch (_) {}
      const CueCtor = globalThis.VTTCue;
      if (CueCtor && segs.length) {
        for (const s of segs) {
          try {
            const start = Math.max(0, Number(s.start) || 0);
            const end = Math.max(start + 0.25, Number(s.end) || start + 4);
            track.addCue(new CueCtor(start, end, String(s.text || '')));
          } catch (_) {}
        }
      }
      track.__revisitKey = key;
    }
    track.mode = (segs.length && state.captionsEnabled) ? 'showing' : 'hidden';
  }

  function toggleCaptions() {
    state.captionsEnabled = !state.captionsEnabled;
    const btn = $('#trCaptionsBtn');
    if (btn) {
      btn.textContent = state.captionsEnabled ? 'CC On' : 'CC Off';
      btn.classList.toggle('primary', state.captionsEnabled);
    }
    const v = $('#player');
    if (v && v.tagName === 'VIDEO') {
      const tr = getCurrentTranscript();
      attachTextTrack(v, tr);
    }
  }

  function toggleAutoScroll() {
    state.trAutoScroll = !state.trAutoScroll;
    const btn = $('#trAutoScrollBtn');
    if (btn) {
      btn.textContent = state.trAutoScroll ? 'Auto-scroll On' : 'Auto-scroll Off';
      btn.classList.toggle('primary', state.trAutoScroll);
    }
  }

  function syncTime(sec) {
    const tr = getCurrentTranscript();
    if (!tr || !Array.isArray(tr.segments) || !tr.segments.length) return;
    const idx = findActiveIndex(tr.segments, sec);
    if (idx === state.activeTrIndex) return;
    state.activeTrIndex = idx;
    const list = $('#transcriptList');
    if (!list) return;
    let activeEl = null;
    for (const row of list.querySelectorAll('.tr-seg')) {
      const isMatch = Number(row.dataset.idx) === idx;
      row.classList.toggle('active', isMatch);
      if (isMatch) activeEl = row;
    }
    if (activeEl && state.trAutoScroll && !String(state.trQuery || '').trim()) {
      const targetTop = activeEl.offsetTop - list.offsetTop - (list.clientHeight / 2) + (activeEl.offsetHeight / 2);
      list.scrollTop = Math.max(0, targetTop);
    }
  }

  function seekTo(sec) {
    const p = $('#player');
    if (!p || !Number.isFinite(Number(sec))) return;
    p.currentTime = Math.max(0, Number(sec));
    if (typeof p.play === 'function' && p.paused) {
      try { p.play(); } catch (_) {}
    }
    syncTime(p.currentTime || 0);
  }

  function setProgress(payload) {
    const el = $('#transcriptStatus');
    if (!el) return;
    if (!payload || payload.stage === 'done' || payload.stage === 'canceled') {
      state.transcribing = false;
      if (payload && payload.stage === 'canceled') {
        el.innerHTML = '<div class="notice">Transcription canceled.</div>';
      } else {
        el.innerHTML = '';
      }
      return;
    }
    state.transcribing = true;
    const pct = Math.max(0, Math.min(100, Number(payload.pct) || 0));
    el.innerHTML = `<div class="notice" style="display:flex;justify-content:space-between;align-items:center;gap:10px">
      <span>${esc(payload.message || 'Transcribing…')} (${pct}%)</span>
      <button class="btn sm" data-action="cancel-transcribe">Cancel</button>
    </div>`;
  }

  R.transcript = {
    transcriptBoxHtml,
    renderTranscriptListOnly,
    refreshTranscriptBox,
    attachTextTrack,
    toggleCaptions,
    toggleAutoScroll,
    syncTime,
    seekTo,
    setProgress,
  };
})();
