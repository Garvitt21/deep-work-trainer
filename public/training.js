// Training rules. Pure functions, shared by the page, the server and the tests.

export const DEFAULT_SETTINGS = {
  baselineDays: 3,
  baselinePercent: 80,
  windowSize: 5,
  cleanToLevelUp: 4,
  upPercent: 10,
  minUpMinutes: 2,
  downPercent: 15,
  minTarget: 5,
  maxTarget: 90,
  sessionsPerDay: 2,
  extraSessionAt: 40,
  easyWeekEvery: 4,
  easyWeekPercent: 20,
  breakMinutes: 5,
  breakGraceMinutes: 2,
  curiosityMinutes: 10,
};

export function newData() {
  return {
    version: 1,
    rev: 0,
    settings: { ...DEFAULT_SETTINGS },
    program: { phase: 'baseline', target: null, startedOn: null, changes: [] },
    sessions: [],
    parked: [],
    active: null,
  };
}

export function dayKey(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Whole calendar days between two day keys; UTC keeps clock changes out of it.
export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

const clampTarget = (minutes, s) => Math.min(s.maxTarget, Math.max(s.minTarget, Math.round(minutes)));

export function raisedTarget(target, s) {
  return clampTarget(target + Math.max(s.minUpMinutes, (target * s.upPercent) / 100), s);
}

export function loweredTarget(target, s) {
  return clampTarget(Math.min(target - 1, target * (1 - s.downPercent / 100)), s);
}

export function isEasyWeek(data, now) {
  const { easyWeekEvery } = data.settings;
  if (data.program.phase !== 'training' || easyWeekEvery < 2) return false;
  const week = Math.floor(daysBetween(data.program.startedOn, dayKey(now)) / 7);
  return week >= 0 && week % easyWeekEvery === easyWeekEvery - 1;
}

// A baseline session has no target, so "clean" doesn't apply to it.
export function isClean(session) {
  if (session.kind === 'baseline') return null;
  return session.minutes >= session.target && !session.touchedPhone && session.stayedOnTask && session.followed === 0;
}

export function plan(data, now) {
  const s = data.settings;
  const { phase, target } = data.program;
  const easy = isEasyWeek(data, now);
  const today = dayKey(now);
  const extra = phase === 'training' && target >= s.extraSessionAt ? 1 : 0;
  return {
    kind: phase,
    easy,
    target: phase === 'baseline' ? null : easy ? clampTarget(target * (1 - s.easyWeekPercent / 100), s) : target,
    planned: s.sessionsPerDay + extra,
    done: data.sessions.filter((x) => dayKey(x.endedAt) === today).length,
  };
}

export function baselineDaysDone(data) {
  return new Set(data.sessions.filter((x) => x.kind === 'baseline').map((x) => dayKey(x.endedAt))).size;
}

// Sessions that decide the next change: the latest ones since the target last moved.
// Easy weeks are left out, because they're deliberately below your level.
export function recentSessions(data) {
  const since = data.program.changes.at(-1)?.at ?? 0;
  return data.sessions
    .filter((x) => x.kind === 'training' && !x.easy && x.endedAt > since)
    .slice(-data.settings.windowSize);
}

export function setTarget(data, minutes, reason, now) {
  const { program, settings } = data;
  const change = { at: now, from: program.target, to: clampTarget(minutes, settings), reason };
  program.target = change.to;
  if (program.phase === 'baseline') {
    program.phase = 'training';
    program.startedOn = dayKey(now);
  }
  program.changes.push(change);
  return change;
}

// Adds a finished session and moves the target if the rules say so.
export function addSession(data, session, now) {
  const { settings: s, program } = data;
  data.sessions.push(session);

  if (program.phase === 'baseline') {
    if (baselineDaysDone(data) < s.baselineDays) return null;
    const minutes = data.sessions.filter((x) => x.kind === 'baseline').map((x) => x.minutes);
    const average = minutes.reduce((a, b) => a + b, 0) / minutes.length;
    return setTarget(data, (average * s.baselinePercent) / 100, 'baseline', now);
  }

  if (session.easy) return null;
  const recent = recentSessions(data);
  const clean = recent.filter(isClean).length;
  const missed = recent.length - clean;
  if (clean >= s.cleanToLevelUp) {
    const to = raisedTarget(program.target, s);
    return to > program.target ? setTarget(data, to, 'up', now) : null;
  }
  // At most one clean session is possible in this window, so ease off now.
  if (missed >= s.windowSize - 1) {
    const to = loweredTarget(program.target, s);
    return to < program.target ? setTarget(data, to, 'down', now) : null;
  }
  return null;
}
