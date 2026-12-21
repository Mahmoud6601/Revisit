// FSRS-4.5 + legacy SM-2 spaced repetition & daily review limits — pure, unit-tested.
// grade: 'again' | 'hard' | 'good' | 'easy'
// card: { ease, interval, repetitions, stability, difficulty, lapses, due }

function localDateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function parseLocalDateMs(dateKey) {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey))) return null;
  const [y, m, d] = String(dateKey).split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

function sm2GradeCard(card, grade) {
  const c = card || {};
  let ease = typeof c.ease === 'number' ? c.ease : 2.5;
  let interval = typeof c.interval === 'number' ? c.interval : 0;
  let reps = typeof c.repetitions === 'number' ? c.repetitions : 0;
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  if (grade === 'again') {
    reps = 0;
    interval = 0;
    ease = Math.max(1.3, ease - 0.2);
    c.lapses = (c.lapses || 0) + 1;
  } else if (grade === 'hard') {
    ease = Math.max(1.3, ease - 0.15);
    interval = reps === 0 ? 1 : Math.max(1, Math.round(interval * 1.2));
    reps += 1;
  } else if (grade === 'good') {
    interval = reps === 0 ? 1 : reps === 1 ? 6 : Math.round(interval * ease);
    reps += 1;
  } else {
    ease = ease + 0.15;
    interval = reps === 0 ? 4 : reps === 1 ? 7 : Math.round(interval * ease * 1.3);
    reps += 1;
  }
  const due = new Date(now + interval * dayMs);
  c.ease = Math.round(ease * 100) / 100;
  c.interval = interval;
  c.repetitions = reps;
  c.stability = Math.max(0.5, interval || 0.5);
  if (typeof c.difficulty !== 'number') c.difficulty = 5;
  if (typeof c.lapses !== 'number') c.lapses = 0;
  c.due = localDateKey(due);
  c.lastReviewed = localDateKey(new Date(now));
  c.known = grade !== 'again';
  return c;
}

function fsrsGradeCard(card, grade, nowMs = Date.now()) {
  const c = card || {};
  let stability = typeof c.stability === 'number' && c.stability > 0 ? c.stability : 0;
  let difficulty = typeof c.difficulty === 'number' ? clamp(c.difficulty, 1, 10) : 5;
  let lapses = typeof c.lapses === 'number' ? Math.max(0, c.lapses) : 0;
  let interval = typeof c.interval === 'number' ? Math.max(0, c.interval) : 0;
  let reps = typeof c.repetitions === 'number' ? Math.max(0, c.repetitions) : 0;
  const dayMs = 24 * 60 * 60 * 1000;

  if (reps === 0 || stability <= 0) {
    if (grade === 'again') {
      difficulty = clamp(difficulty + 1.2, 1, 10);
      stability = 0.5;
      interval = 0;
      reps = 0;
      lapses += 1;
    } else if (grade === 'hard') {
      difficulty = clamp(difficulty + 0.5, 1, 10);
      stability = 1.0;
      interval = 1;
      reps = 1;
    } else if (grade === 'good') {
      stability = 1.0;
      interval = 1;
      reps = 1;
    } else {
      difficulty = clamp(difficulty - 0.8, 1, 10);
      stability = 4.0;
      interval = 4;
      reps = 1;
    }
  } else {
    const prevMs = parseLocalDateMs(c.lastReviewed);
    const elapsed = prevMs !== null ? Math.max(1, Math.round((nowMs - prevMs) / dayMs)) : Math.max(1, interval);
    const retrievability = Math.pow(1 + elapsed / (9 * stability), -1);

    if (grade === 'again') {
      lapses += 1;
      reps = 0;
      interval = 0;
      difficulty = clamp(difficulty + 1.0, 1, 10);
      stability = Math.max(0.5, Math.round(stability * 0.35 * 100) / 100);
    } else if (grade === 'hard') {
      difficulty = clamp(difficulty + 0.35, 1, 10);
      const factor = 1.2 + (10 - difficulty) * 0.08 * (1 + (1 - retrievability) * 0.5);
      stability = Math.max(stability + 0.5, stability * factor);
      interval = Math.max(1, Math.round(stability));
      reps += 1;
    } else if (grade === 'good') {
      difficulty = clamp(difficulty - 0.05, 1, 10);
      if (reps === 1) {
        stability = 6.0;
        interval = 6;
      } else {
        const factor = 1.65 + (10 - difficulty) * 0.14 * (1 + (1 - retrievability));
        stability = Math.max(stability + 1, stability * factor);
        interval = Math.max(interval + 1, Math.round(stability));
      }
      reps += 1;
    } else {
      difficulty = clamp(difficulty - 0.5, 1, 10);
      const factor = 2.2 + (10 - difficulty) * 0.2 * (1 + (1 - retrievability));
      stability = Math.max(stability + 2, stability * factor);
      interval = Math.max(interval + 2, Math.round(stability));
      reps += 1;
    }
  }

  c.stability = Math.round(stability * 100) / 100;
  c.difficulty = Math.round(difficulty * 100) / 100;
  c.lapses = lapses;
  c.interval = interval;
  c.repetitions = reps;
  c.ease = Math.round(clamp(2.5 - (c.difficulty - 5) * 0.15, 1.3, 3.2) * 100) / 100;
  c.due = localDateKey(new Date(nowMs + interval * dayMs));
  c.lastReviewed = localDateKey(new Date(nowMs));
  c.known = grade !== 'again';
  return c;
}

function gradeCard(card, grade, opts = {}) {
  if (opts && opts.algorithm === 'sm2') return sm2GradeCard(card, grade);
  return fsrsGradeCard(card, grade);
}

function isDue(card, today) {
  const t = today || localDateKey();
  return !card.due || card.due <= t;
}

function getDueCardsWithLimit(cards, dailyLimit = 30, reviewedToday = 0, today = localDateKey()) {
  const allDue = (cards || []).filter((f) => isDue(f, today));
  const limit = Math.max(0, Number(dailyLimit) || 0);
  const done = Math.max(0, Number(reviewedToday) || 0);
  if (!limit) return { allDue, deck: allDue, remaining: allDue.length, capped: false };
  const remaining = Math.max(0, limit - done);
  const deck = allDue.slice(0, remaining);
  return { allDue, deck, remaining, capped: allDue.length > remaining };
}

function migrateCard(card) {
  const c = card || {};
  if (typeof c.ease !== 'number') c.ease = 2.5;
  if (typeof c.interval !== 'number') c.interval = 0;
  if (typeof c.repetitions !== 'number') c.repetitions = 0;
  if (typeof c.stability !== 'number') c.stability = c.interval > 0 ? c.interval : 0;
  if (typeof c.difficulty !== 'number') c.difficulty = 5;
  if (typeof c.lapses !== 'number') c.lapses = 0;
  if (!c.due) c.due = localDateKey();
  return c;
}

module.exports = {
  gradeCard,
  fsrsGradeCard,
  sm2GradeCard,
  isDue,
  getDueCardsWithLimit,
  migrateCard,
  localDateKey,
};
