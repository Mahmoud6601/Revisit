(() => {
  'use strict';
  const R = (globalThis.__Revisit = globalThis.__Revisit || {});
  const { $, todayKey, localDateKey, showNotice, normalizeDailyReviewLimit } = R.utils;

  const state = {
    DB: null,
    view: 'dashboard',
    lastRenderedView: null,
    currentCourseId: null,
    currentItemId: null,
    saveTimer: null,
    currentPersistFn: null,
    watchAccum: 0,
    lastTick: 0,
    completionSuppressedItemId: null,
    flashIndex: 0,
    flashFlipped: false,
    flashDeck: [],
    flashCourseId: '',
    pdfPageCount: 0,
    askCtx: { courseId: null, itemId: null, termId: null },
    askPrompt: '',
    reviewTab: 'flashcards',
    toolsTab: 'commands',
    quizState: null,
    interviewTopic: 'Jenkins',
    interviewList: [],
    interviewShowAnswer: {},
    cmdQuery: '',
    summaryPromptCache: new Map(),
    summaryPromptSeq: 0,
    lastSummaryText: '',
    lastSummaryKey: '',
    speakUtterance: null,
    searchTimer: null,
    savePending: false,
    saveQueued: false,
    // Phase 5: Pro Learning Player state
    loopA: null,
    loopB: null,
    autoNextTimer: null,
    autoNextSec: 0,
    autoNextTargetId: null,
    autoPlayPending: false,
    alwaysOnTop: false,
    pendingNoteImages: [],
    playerKeyHandler: null,
    // Phase 6: Interactive synced transcript & Whisper state
    captionsEnabled: true,
    trAutoScroll: true,
    trQuery: '',
    activeTrIndex: -1,
    transcribing: false,
    // Phase 7: Contextual course chat & citation seeking
    chatHistory: [],
    chatCourseId: '',
    chatStreaming: false,
    activeChatRequestId: '',
    pendingSeekSec: null,
    // Phase 8: Markdown notes preview & term highlight
    notePreviewMode: false,
    highlightTermId: null,
    // Phase 9: Pomodoro timer & FSRS daily review limit
    pomoMode: 'focus',
    pomoRunning: false,
    pomoRemainingSec: 1500,
    pomoTimer: null,
    ignoreDailyLimit: false,
  };

  async function save() {
    if (state.savePending) { state.saveQueued = true; return; }
    state.savePending = true;
    try {
      do {
        state.saveQueued = false;
        const result = await window.revisit.saveData(state.DB);
        if (!result || !result.ok) throw new Error((result && result.error) || 'Unknown storage error.');
      } while (state.saveQueued);
    } catch (e) {
      showNotice('Could not save: ' + e.message);
      state.savePending = false;
      return false;
    }
    state.savePending = false;
    return true;
  }

  function applyTheme() {
    const theme = (state.DB && state.DB.settings && state.DB.settings.theme) || 'light';
    document.documentElement.setAttribute('data-theme', theme);
    const btn = $('#themeToggle');
    if (btn) btn.textContent = theme === 'dark' ? '☀️ Light mode' : '🌙 Dark mode';
  }

  function dueCards() {
    const t = todayKey();
    return ((state.DB && state.DB.flashcards) || []).filter((f) => !f.due || f.due <= t);
  }

  function reviewedTodayCount() {
    const rpd = (state.DB && state.DB.stats && state.DB.stats.reviewsPerDay) || {};
    return Number(rpd[todayKey()] || 0);
  }

  function reviewDeckInfo() {
    const allDue = dueCards();
    const dailyLimit = normalizeDailyReviewLimit(state.DB && state.DB.settings && state.DB.settings.dailyReviewLimit);
    const done = reviewedTodayCount();
    if (!dailyLimit || state.ignoreDailyLimit) {
      return { allDue, deck: allDue, dailyLimit, reviewedToday: done, capped: false };
    }
    const rem = Math.max(0, dailyLimit - done);
    return {
      allDue,
      deck: allDue.slice(0, rem),
      dailyLimit,
      reviewedToday: done,
      capped: allDue.length > 0 && rem === 0,
    };
  }

  function getRoadmap() {
    return (state.DB && state.DB._roadmap && Array.isArray(state.DB._roadmap.stages))
      ? state.DB._roadmap
      : { stages: [], next: null };
  }

  function courseProgress(c) {
    const items = (c && c.items) || [];
    if (!items.length) return 0;
    return Math.round((items.filter((i) => i.completed).length / items.length) * 100);
  }

  function statusOf(c) {
    const p = courseProgress(c);
    return p === 100 ? 'done' : p > 0 ? 'doing' : 'todo';
  }

  function statusBadge(c) {
    const s = statusOf(c);
    return s === 'done'
      ? '<span class="badge done">✓ Done</span>'
      : s === 'doing'
        ? '<span class="badge doing">▶ In progress</span>'
        : '<span class="badge todo">○ Not started</span>';
  }

  function lastCourse() {
    const courses = (state.DB && state.DB.courses) || [];
    const withActivity = courses.filter((c) => (c.items || []).some((i) => i.lastOpenedAt));
    withActivity.sort((a, b) => Math.max(...a.items.map((i) => new Date(i.lastOpenedAt || 0))) - Math.max(...b.items.map((i) => new Date(i.lastOpenedAt || 0))));
    return withActivity[withActivity.length - 1] || courses[0] || null;
  }

  function lastItem(c) {
    const items = ((c && c.items) || []).filter((i) => i.lastOpenedAt);
    items.sort((a, b) => new Date(b.lastOpenedAt) - new Date(a.lastOpenedAt));
    return items[0] || ((c && c.items) || [])[0] || null;
  }

  function todayMinutes() {
    const mpd = (state.DB && state.DB.stats && state.DB.stats.minutesPerDay) || {};
    return Math.round((mpd[todayKey()] || 0) / 60);
  }

  function updateStreak() {
    const days = (state.DB && state.DB.stats && state.DB.stats.minutesPerDay) || {};
    let streak = 0;
    const d = new Date();
    while (true) {
      const k = localDateKey(d);
      if ((days[k] || 0) >= 60) { streak++; d.setDate(d.getDate() - 1); }
      else break;
    }
    if (state.DB && state.DB.stats) state.DB.stats.streak = streak;
  }

  function addWatchSeconds(sec) {
    if (!sec || sec <= 0 || !state.DB) return;
    state.DB.stats = state.DB.stats || { minutesPerDay: {}, streak: 0, lastActiveDate: '' };
    state.DB.stats.minutesPerDay = state.DB.stats.minutesPerDay || {};
    state.DB.stats.minutesPerDay[todayKey()] = (state.DB.stats.minutesPerDay[todayKey()] || 0) + sec;
    updateStreak();
  }

  function cleanupPlayerBindings() {
    clearInterval(state.saveTimer);
    state.saveTimer = null;
    state.lastTick = 0;
    if (state.autoNextTimer) {
      clearInterval(state.autoNextTimer);
      state.autoNextTimer = null;
    }
    state.autoNextSec = 0;
    state.autoNextTargetId = null;
    state.loopA = null;
    state.loopB = null;
    if (state.playerKeyHandler) {
      document.removeEventListener('keydown', state.playerKeyHandler);
      state.playerKeyHandler = null;
    }
    if (state.currentPersistFn) {
      try { state.currentPersistFn(); } catch (_) {}
      window.removeEventListener('beforeunload', state.currentPersistFn);
      state.currentPersistFn = null;
    }
  }

  R.state = state;
  R.save = save;
  R.applyTheme = applyTheme;
  R.selectors = { dueCards, reviewedTodayCount, reviewDeckInfo, getRoadmap, courseProgress, statusOf, statusBadge, lastCourse, lastItem, todayMinutes, updateStreak, addWatchSeconds };
  R.cleanupPlayerBindings = cleanupPlayerBindings;
})();
