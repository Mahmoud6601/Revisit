// Built-in Pomodoro Timer & GitHub-style Activity Heatmap (Phase 9)
(() => {
  'use strict';
  const R = (globalThis.__Revisit = globalThis.__Revisit || {});

  const POMO_DURATIONS = { focus: 25 * 60, short: 5 * 60, long: 15 * 60 };

  function dateKey(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function fmtTimer(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function heatmapLevel(mins) {
    if (mins <= 0) return 0;
    if (mins < 15) return 1;
    if (mins < 30) return 2;
    if (mins < 60) return 3;
    return 4;
  }

  function heatmapHtml(minutesPerDay = {}, weeks = 26, nowDate = new Date()) {
    const w = Math.max(4, Math.min(52, Number(weeks) || 26));
    const totalDays = w * 7;
    const end = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
    const start = new Date(end);
    start.setDate(end.getDate() - (totalDays - 1));

    let totalSec = 0;
    let activeDays = 0;
    const cells = [];
    for (let i = 0; i < totalDays; i++) {
      const cur = new Date(start);
      cur.setDate(start.getDate() + i);
      const k = dateKey(cur);
      const sec = Number(minutesPerDay[k] || 0);
      const mins = Math.round(sec / 60);
      if (mins > 0) activeDays++;
      totalSec += sec;
      const lvl = heatmapLevel(mins);
      cells.push(`<span class="hm-cell hm-${lvl}" title="${k}: ${mins} min"></span>`);
    }

    const totalMin = Math.round(totalSec / 60);
    return `<div class="heatmap-wrap">
      <div class="heatmap-grid" style="grid-template-columns:repeat(${w}, 12px)">${cells.join('')}</div>
      <div class="row" style="justify-content:space-between;margin-top:8px">
        <span class="small muted">Last ${w} weeks: <b>${totalMin} min</b> across <b>${activeDays}</b> active day(s)</span>
        <span class="small muted heatmap-legend">Less <span class="hm-cell hm-0"></span><span class="hm-cell hm-1"></span><span class="hm-cell hm-2"></span><span class="hm-cell hm-3"></span><span class="hm-cell hm-4"></span> More</span>
      </div>
    </div>`;
  }

  function renderPomodoroHtml() {
    const st = R.state;
    const mode = st.pomoMode || 'focus';
    const running = !!st.pomoRunning;
    return `<div class="row" style="justify-content:space-between;margin-bottom:4px">
        <b style="font-size:12px">🍅 Pomodoro</b>
        <span class="pomo-modes">
          <button class="pomo-tab ${mode === 'focus' ? 'active' : ''}" data-action="pomo-mode" data-mode="focus">25</button>
          <button class="pomo-tab ${mode === 'short' ? 'active' : ''}" data-action="pomo-mode" data-mode="short">5</button>
          <button class="pomo-tab ${mode === 'long' ? 'active' : ''}" data-action="pomo-mode" data-mode="long">15</button>
        </span>
      </div>
      <div class="row" style="justify-content:space-between">
        <span id="pomoDisplay" class="pomo-time">${fmtTimer(st.pomoRemainingSec)}</span>
        <div class="row" style="gap:4px">
          <button class="btn sm primary" id="pomoToggleBtn" data-action="pomo-toggle">${running ? 'Pause' : 'Start'}</button>
          <button class="btn sm ghost" data-action="pomo-reset" title="Reset timer">↺</button>
        </div>
      </div>`;
  }

  function mountPomodoro() {
    const box = document.querySelector('#pomodoroBox');
    if (box) box.innerHTML = renderPomodoroHtml();
  }

  function stopInterval() {
    if (R.state.pomoTimer) {
      clearInterval(R.state.pomoTimer);
      R.state.pomoTimer = null;
    }
    R.state.pomoRunning = false;
  }

  async function onPomodoroFinished() {
    const finishedMode = R.state.pomoMode || 'focus';
    stopInterval();
    R.state.pomoRemainingSec = POMO_DURATIONS[finishedMode] || POMO_DURATIONS.focus;
    mountPomodoro();
    if (finishedMode === 'focus' && globalThis.window && window.revisit && window.revisit.recordPomodoroSession) {
      try {
        const r = await window.revisit.recordPomodoroSession(25);
        if (r && r.ok && R.state.DB) {
          R.state.DB.stats = r.stats;
          const gt = document.querySelector('#goalText');
          const goalMin = (R.state.DB.settings && R.state.DB.settings.goalMinutesPerDay) || 30;
          if (gt && R.selectors) gt.textContent = `${R.selectors.todayMinutes()} / ${goalMin} min`;
        }
      } catch (_) {}
      if (R.utils && R.utils.showNotice) R.utils.showNotice('🍅 Focus session complete! +25 min logged to today\'s goal.');
    } else if (R.utils && R.utils.showNotice) {
      R.utils.showNotice('☕ Break finished — ready for next focus session!');
    }
  }

  function togglePomodoro() {
    const st = R.state;
    if (st.pomoRunning) {
      stopInterval();
      mountPomodoro();
      return;
    }
    st.pomoRunning = true;
    mountPomodoro();
    st.pomoTimer = setInterval(() => {
      st.pomoRemainingSec = Math.max(0, (st.pomoRemainingSec || 0) - 1);
      const disp = document.querySelector('#pomoDisplay');
      if (disp) disp.textContent = fmtTimer(st.pomoRemainingSec);
      if (st.pomoRemainingSec <= 0) {
        onPomodoroFinished();
      }
    }, 1000);
  }

  function resetPomodoro() {
    stopInterval();
    const mode = R.state.pomoMode || 'focus';
    R.state.pomoRemainingSec = POMO_DURATIONS[mode] || POMO_DURATIONS.focus;
    mountPomodoro();
  }

  function switchPomodoroMode(mode) {
    if (!POMO_DURATIONS[mode]) return;
    stopInterval();
    R.state.pomoMode = mode;
    R.state.pomoRemainingSec = POMO_DURATIONS[mode];
    mountPomodoro();
  }

  function cleanup() {
    stopInterval();
  }

  const api = {
    POMO_DURATIONS,
    heatmapLevel,
    heatmapHtml,
    mountPomodoro,
    togglePomodoro,
    resetPomodoro,
    switchPomodoroMode,
    cleanup,
  };
  R.productivity = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
