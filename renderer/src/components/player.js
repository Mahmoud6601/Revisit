(() => {
  'use strict';
  const R = (globalThis.__Revisit = globalThis.__Revisit || {});
  const { $, esc, fmtTime, showNotice, stepPlaybackRate, computeLoopTarget, getAdjacentLessons } = R.utils;
  const { state, cleanupPlayerBindings } = R;
  const { todayMinutes, addWatchSeconds } = R.selectors;

  async function applyPlaybackRate(rate, persist = true) {
    const num = Math.max(0.5, Math.min(3, Number(rate) || 1));
    const p = $('#player');
    if (p) p.playbackRate = num;
    const sel = $('#speedSelect');
    if (sel) sel.value = String(num);
    if (state.DB && state.DB.settings) state.DB.settings.playbackRate = num;
    if (persist) {
      const r = await window.revisit.saveSettings({ playbackRate: num });
      if (r && r.ok) state.DB.settings = r.settings;
      showNotice(`Speed: ${num}×`);
    }
  }

  function updateLoopBadge() {
    const el = $('#loopStatus');
    if (!el) return;
    if (typeof state.loopA === 'number' && typeof state.loopB === 'number') {
      el.innerHTML = `<span class="loop-badge">🔁 ${fmtTime(state.loopA)} → ${fmtTime(state.loopB)}</span>`;
    } else if (typeof state.loopA === 'number') {
      el.innerHTML = `<span class="loop-badge">A: ${fmtTime(state.loopA)} (set B)</span>`;
    } else {
      el.textContent = '';
    }
  }

  function setLoopPoint(which) {
    const p = $('#player');
    if (which === 'clear') {
      state.loopA = null;
      state.loopB = null;
      updateLoopBadge();
      showNotice('A-B loop cleared.');
      return;
    }
    if (!p) return;
    const t = Math.floor((p.currentTime || 0) * 10) / 10;
    if (which === 'a') {
      state.loopA = t;
      if (typeof state.loopB === 'number' && state.loopB <= state.loopA) state.loopB = null;
      showNotice('Loop A set at ' + fmtTime(t));
    } else if (which === 'b') {
      if (typeof state.loopA !== 'number') {
        state.loopA = Math.max(0, t - 5);
      }
      if (t < state.loopA) {
        state.loopB = state.loopA;
        state.loopA = t;
      } else {
        state.loopB = t;
      }
      showNotice(`Looping ${fmtTime(state.loopA)} → ${fmtTime(state.loopB)}`);
    }
    updateLoopBadge();
  }

  async function togglePip() {
    const p = $('#player');
    if (!p || p.tagName !== 'VIDEO' || !document.pictureInPictureEnabled) {
      showNotice('Picture-in-Picture is only available for videos.');
      return;
    }
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await p.requestPictureInPicture();
    } catch (e) {
      showNotice('Could not toggle PiP: ' + e.message);
    }
  }

  async function togglePinWindow() {
    const r = await window.revisit.toggleAlwaysOnTop();
    if (!r || !r.ok) return;
    state.alwaysOnTop = !!r.alwaysOnTop;
    const btn = $('#pinWindowBtn');
    if (btn) btn.classList.toggle('primary', state.alwaysOnTop);
    showNotice(state.alwaysOnTop ? '📌 Window pinned on top.' : 'Window unpinned.');
  }

  async function toggleAutoNext() {
    const nextVal = state.DB.settings.autoNext === false;
    state.DB.settings.autoNext = nextVal;
    const r = await window.revisit.saveSettings({ autoNext: nextVal });
    if (r && r.ok) state.DB.settings = r.settings;
    const btn = $('#autoNextBtn');
    if (btn) {
      btn.classList.toggle('primary', nextVal);
      btn.textContent = nextVal ? '⏭ Auto-Next: ON' : '⏭ Auto-Next: OFF';
    }
    showNotice(nextVal ? 'Auto-Next enabled.' : 'Auto-Next paused.');
  }

  function cancelAutoNext() {
    if (state.autoNextTimer) {
      clearInterval(state.autoNextTimer);
      state.autoNextTimer = null;
    }
    state.autoNextSec = 0;
    state.autoNextTargetId = null;
    const banner = $('#autoNextBanner');
    if (banner) { banner.classList.add('hidden'); banner.innerHTML = ''; }
  }

  function startAutoNextCountdown(courseId, nextItem, actions) {
    cancelAutoNext();
    const banner = $('#autoNextBanner');
    if (!banner || !nextItem) return;
    state.autoNextSec = 5;
    state.autoNextTargetId = nextItem.id;
    const draw = () => {
      banner.classList.remove('hidden');
      banner.innerHTML = `<span>⏭ Up next: <b>${esc(nextItem.title)}</b> in <b>${state.autoNextSec}s</b></span>
      <span class="row"><button class="btn primary small" data-action="auto-next-now" data-course-id="${esc(courseId)}" data-item-id="${esc(nextItem.id)}">Play now</button>
      <button class="btn ghost small" data-action="auto-next-cancel">Cancel</button></span>`;
    };
    draw();
    state.autoNextTimer = setInterval(() => {
      state.autoNextSec -= 1;
      if (state.autoNextSec <= 0) {
        const targetId = state.autoNextTargetId;
        cancelAutoNext();
        if (targetId) {
          state.autoPlayPending = true;
          actions.openItem(courseId, targetId);
        }
        return;
      }
      draw();
    }, 1000);
  }

  async function captureScreenshot(actions) {
    const p = $('#player');
    if (!p || p.tagName !== 'VIDEO' || p.readyState < 2 || !p.videoWidth) {
      showNotice('Play or load a video frame first to capture a screenshot.');
      return;
    }
    const maxW = 1920;
    const scale = p.videoWidth > maxW ? (maxW / p.videoWidth) : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(p.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(p.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(p, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    const r = await window.revisit.saveAttachmentImage(dataUrl);
    if (!r || !r.ok) {
      showNotice('⚠ ' + ((r && r.error) || 'Could not save screenshot.'));
      return;
    }
    state.pendingNoteImages = state.pendingNoteImages || [];
    state.pendingNoteImages.push(r.path);
    R.views.courses.refreshPendingImages();
    actions.captureTimestamp();
    showNotice('📸 Frame captured — write your note and Save!');
  }

  function bindPlayer(actions) {
    cleanupPlayerBindings();
    const p = $('#player');
    if (p) {
      const c = (state.DB.courses || []).find((x) => x.id === state.currentCourseId);
      const it = c && (c.items || []).find((i) => i.id === state.currentItemId);
      if (it) {
        let lastGoalMin = todayMinutes();
        let unsentWatchSec = 0;
        const savedRate = (state.DB.settings && state.DB.settings.playbackRate) || 1;
        p.playbackRate = savedRate;
        if (p.readyState >= 1) {
          if (state.pendingSeekSec !== null) {
            p.currentTime = Math.max(0, Number(state.pendingSeekSec) || 0);
            state.pendingSeekSec = null;
            if (R.transcript) R.transcript.syncTime(p.currentTime || 0);
          }
          if (R.transcript) R.transcript.attachTextTrack(p, it.transcript);
        }

        p.addEventListener('loadedmetadata', () => {
          it.duration = Math.floor(p.duration || 0);
          p.playbackRate = (state.DB.settings && state.DB.settings.playbackRate) || 1;
          if (state.pendingSeekSec !== null) {
            p.currentTime = Math.max(0, Number(state.pendingSeekSec) || 0);
            state.pendingSeekSec = null;
          } else if (it.positionSec && it.positionSec < (p.duration || 0) - 5) {
            p.currentTime = it.positionSec;
          }
          window.revisit.updateLessonProgress({ courseId: c.id, itemId: it.id, duration: it.duration, lastOpenedAt: new Date().toISOString() }).catch(() => {});
          const res = $('#videoRes');
          if (res && p.videoWidth) res.textContent = `Real resolution: ${p.videoWidth} × ${p.videoHeight} — original file, not re-encoded`;
          if (R.transcript) {
            R.transcript.attachTextTrack(p, it.transcript);
            R.transcript.syncTime(p.currentTime || 0);
          }
          if (state.autoPlayPending) {
            state.autoPlayPending = false;
            p.play().catch(() => {});
          }
        });
        p.addEventListener('error', () => {
          const box = $('#videoSummary');
          if (box) box.innerHTML = '<div class="notice">⚠ This file could not be played here (unsupported format or a demo placeholder). Use “Open externally” — your progress is still saved.</div>';
        });
        p.addEventListener('play', () => { state.lastTick = Date.now(); cancelAutoNext(); });
        p.addEventListener('timeupdate', () => {
          const loopTarget = computeLoopTarget(p.currentTime || 0, state.loopA, state.loopB);
          if (loopTarget !== null) p.currentTime = loopTarget;
          if (R.transcript) R.transcript.syncTime(p.currentTime || 0);

          const now = Date.now();
          if (state.lastTick) {
            const delta = (now - state.lastTick) / 1000;
            if (delta > 0 && delta < 10) {
              state.watchAccum += delta;
              unsentWatchSec += delta;
              addWatchSeconds(delta);
              const curMin = todayMinutes();
              if (curMin !== lastGoalMin) {
                lastGoalMin = curMin;
                const goalMin = (state.DB.settings && state.DB.settings.goalMinutesPerDay) || 30;
                const gt = $('#goalText'); if (gt) gt.textContent = `${curMin} / ${goalMin} min`;
                const st = $('#streakText'); if (st) st.textContent = `🔥 ${(state.DB.stats && state.DB.stats.streak) || 0}-day streak${curMin >= goalMin ? ' — goal reached! 🎉' : ''}`;
              }
            }
          }
          state.lastTick = now;
          const lbl = $('#posLabel'); if (lbl) lbl.textContent = fmtTime(p.currentTime) + (p.duration ? ' / ' + fmtTime(p.duration) : '');
          const sl = $('#stampLabel'); if (sl) sl.textContent = 'at ' + fmtTime(p.currentTime);
        });
        function persistPosition() {
          if (!p || p.readyState === 0) return;
          it.positionSec = Math.floor(p.currentTime || 0);
          it.duration = Math.floor(p.duration || it.duration || 0);
          it.lastOpenedAt = new Date().toISOString();
          const deltaToSend = unsentWatchSec;
          unsentWatchSec = 0;
          window.revisit.updateLessonProgress({
            courseId: c.id,
            itemId: it.id,
            positionSec: it.positionSec,
            duration: it.duration,
            completed: it.completed,
            lastOpenedAt: it.lastOpenedAt,
            watchDeltaSec: deltaToSend,
          }).then((r) => {
            if (r && r.stats) state.DB.stats = r.stats;
            if (r && r._roadmap) state.DB._roadmap = r._roadmap;
          }).catch(() => { unsentWatchSec += deltaToSend; });
        }
        p.addEventListener('pause', () => { state.lastTick = 0; persistPosition(); });
        p.addEventListener('ended', async () => {
          if (R.utils.shouldAutoCompleteAtEnd(it.id, it.completed, state.completionSuppressedItemId)) await actions.markDone(c.id, it.id, true);
          if (state.DB.settings.autoNext !== false) {
            const adj = getAdjacentLessons(c.items, it.id);
            if (adj.next) startAutoNextCountdown(c.id, adj.next, actions);
          }
        });
        state.saveTimer = setInterval(persistPosition, 5000);
        state.currentPersistFn = persistPosition;
        window.addEventListener('beforeunload', persistPosition, { once: true });

        state.playerKeyHandler = (e) => {
          if (state.view !== 'course' || !$('#player')) return;
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.target && e.target.closest('input, textarea, select, [contenteditable]')) return;
          if (document.querySelector('.modal:not(.hidden)')) return;
          const k = e.key.toLowerCase();
          if (e.code === 'Space' || k === 'k') {
            e.preventDefault();
            if (p.paused) p.play().catch(() => {}); else p.pause();
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            p.currentTime = Math.max(0, (p.currentTime || 0) - 5);
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            p.currentTime = Math.min(p.duration || Infinity, (p.currentTime || 0) + 5);
          } else if (k === 'j') {
            e.preventDefault();
            p.currentTime = Math.max(0, (p.currentTime || 0) - 10);
          } else if (k === 'l') {
            e.preventDefault();
            p.currentTime = Math.min(p.duration || Infinity, (p.currentTime || 0) + 10);
          } else if (k === 'm') {
            e.preventDefault();
            actions.captureTimestamp();
          } else if (k === 'f') {
            e.preventDefault();
            if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
            else if (p.requestFullscreen) p.requestFullscreen().catch(() => {});
          } else if (e.key === '>') {
            e.preventDefault();
            applyPlaybackRate(stepPlaybackRate(p.playbackRate, 1));
          } else if (e.key === '<') {
            e.preventDefault();
            applyPlaybackRate(stepPlaybackRate(p.playbackRate, -1));
          } else if (k === 'p') {
            e.preventDefault();
            togglePip();
          } else if (k === 's') {
            e.preventDefault();
            captureScreenshot(actions);
          }
        };
        document.addEventListener('keydown', state.playerKeyHandler);
      }
    } else if (document.querySelector('.pdf-frame')) {
      const pdfCourseId = state.currentCourseId;
      const pdfItemId = state.currentItemId;
      const pdfItem = ((state.DB.courses || []).find((x) => x.id === pdfCourseId) || {}).items;
      const currentPdfItem = (pdfItem || []).find((x) => x.id === pdfItemId);
      state.pdfPageCount = Number((currentPdfItem || {}).pdfPageCount) || 0;
      if (!state.pdfPageCount) {
        window.revisit.getPdfPageCount(pdfCourseId, pdfItemId).then((result) => {
          if (result && result.ok && state.view === 'course' && state.currentItemId === pdfItemId) {
            state.pdfPageCount = result.numPages;
            if (currentPdfItem) currentPdfItem.pdfPageCount = result.numPages;
          }
        }).catch(() => {});
      }
      state.playerKeyHandler = (e) => {
        if (state.view !== 'course' || !document.querySelector('.pdf-frame')) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.target && e.target.closest('input, textarea, select, [contenteditable]')) return;
        if (e.key === 'PageDown') {
          e.preventDefault();
          actions.pdfPage(state.currentCourseId, state.currentItemId, 1);
        } else if (e.key === 'PageUp') {
          e.preventDefault();
          actions.pdfPage(state.currentCourseId, state.currentItemId, -1);
        }
      };
      document.addEventListener('keydown', state.playerKeyHandler);
    }
    const nt = $('#noteText');
    if (nt) nt.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') actions.saveNote(); });
  }

  R.player = { bindPlayer, applyPlaybackRate, setLoopPoint, togglePip, togglePinWindow, toggleAutoNext, cancelAutoNext, captureScreenshot };
})();
