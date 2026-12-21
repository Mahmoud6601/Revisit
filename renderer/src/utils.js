(() => {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = (p) => p + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const isRtl = (t) => /[\u0600-\u06FF]/.test(String(t || ''));

  const fmtTime = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
  };

  function localDateKey(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  const todayKey = () => localDateKey(new Date());
  const normalizeDailyReviewLimit = (value) => {
    if (value === undefined || value === null || value === '') return 30;
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 30;
  };
  const shouldAutoCompleteAtEnd = (itemId, completed, suppressedItemId) => !completed && suppressedItemId !== itemId;
  const clampPdfPage = (page, pageCount) => Math.max(1, Math.min(Math.max(1, Math.floor(Number(pageCount) || 1)), Math.floor(Number(page) || 1)));

  function naturalCompare(a, b) {
    const ax = String(a), bx = String(b);
    const re = /(\d+)|(\D+)/g;
    const am = ax.match(re) || [], bm = bx.match(re) || [];
    for (let i = 0; i < Math.max(am.length, bm.length); i++) {
      if (am[i] === undefined) return -1;
      if (bm[i] === undefined) return 1;
      const an = Number(am[i]), bn = Number(bm[i]);
      if (!Number.isNaN(an) && !Number.isNaN(bn) && /^\d+$/.test(am[i]) && /^\d+$/.test(bm[i])) {
        if (an !== bn) return an - bn;
      } else {
        const c = am[i].localeCompare(bm[i]);
        if (c !== 0) return c;
      }
    }
    return 0;
  }

  function toFileUrl(p) {
    if (!p) return '';
    const norm = String(p).replace(/\\/g, '/').replace(/^\/+/, '');
    return 'file:///' + norm.split('/').map((seg, i) => (i === 0 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg))).join('/');
  }

  let noticeTimer = null;
  function showNotice(msg) {
    const n = $('#noticeBar');
    if (!n) return;
    n.textContent = msg;
    n.classList.remove('hidden');
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      noticeTimer = null;
      n.classList.add('hidden');
    }, 8000);
  }

  const SPEED_STEPS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5];

  function stepPlaybackRate(current, dir) {
    const cur = Number(current) || 1;
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < SPEED_STEPS.length; i++) {
      const diff = Math.abs(SPEED_STEPS[i] - cur);
      if (diff < bestDiff) { bestDiff = diff; bestIdx = i; }
    }
    const nextIdx = Math.max(0, Math.min(SPEED_STEPS.length - 1, bestIdx + (dir >= 0 ? 1 : -1)));
    return SPEED_STEPS[nextIdx];
  }

  function computeLoopTarget(currentTime, loopA, loopB) {
    if (typeof loopA !== 'number' || typeof loopB !== 'number') return null;
    if (loopB <= loopA + 0.25) return null;
    return currentTime >= loopB ? loopA : null;
  }

  function getAdjacentLessons(items, currentItemId) {
    const sorted = (items || []).slice().sort((a, b) => naturalCompare(a.day || '', b.day || '') || naturalCompare(a.title || '', b.title || ''));
    const idx = sorted.findIndex((it) => it.id === currentItemId);
    if (idx === -1) return { prev: null, next: null, index: -1, total: sorted.length };
    return {
      prev: idx > 0 ? sorted[idx - 1] : null,
      next: idx < sorted.length - 1 ? sorted[idx + 1] : null,
      index: idx,
      total: sorted.length,
    };
  }

  const utils = {
    $, $$, esc, uid, isRtl, fmtTime, localDateKey, todayKey, normalizeDailyReviewLimit, shouldAutoCompleteAtEnd, clampPdfPage, naturalCompare, toFileUrl, showNotice,
    SPEED_STEPS, stepPlaybackRate, computeLoopTarget, getAdjacentLessons,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = utils;
  } else {
    const R = (globalThis.__Revisit = globalThis.__Revisit || {});
    R.utils = utils;
  }
})();
