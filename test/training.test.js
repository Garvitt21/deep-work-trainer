import test from 'node:test';
import assert from 'node:assert/strict';
import { newData, plan, addSession, setTarget, isClean, recentSessions, isEasyWeek } from '../public/training.js';

const DAY = 86400000;
const T0 = new Date(2026, 0, 5, 10).getTime();

function session(data, at, over = {}) {
  const p = plan(data, at);
  return {
    kind: p.kind, easy: p.easy, target: p.target, minutes: p.target ?? 20, endedAt: at,
    touchedPhone: false, stayedOnTask: true, followed: 0, ...over,
  };
}
function trained(target) {
  const data = newData();
  setTarget(data, target, 'manual', T0);
  return data;
}
// Logs sessions an hour apart; true = clean, false = followed a distraction.
function run(data, results, start = T0) {
  return results.map((ok, i) => {
    const at = start + (i + 1) * 3600000;
    return addSession(data, session(data, at, { followed: ok ? 0 : 1 }), at);
  });
}

test('baseline needs three different days, then starts at 80% of the average', () => {
  const data = newData();
  const add = (at, minutes) => addSession(data, session(data, at, { minutes }), at);
  assert.equal(add(T0, 20), null);
  assert.equal(add(T0 + 3600000, 30), null);
  assert.equal(add(T0 + DAY, 25), null);
  assert.equal(add(T0 + 2 * DAY, 25).to, 20);
  assert.equal(data.program.phase, 'training');
});

test('four clean sessions raise the target, by at least two minutes', () => {
  const small = trained(10);
  assert.deepEqual(run(small, [true, true, true, true]).map((c) => c?.to), [undefined, undefined, undefined, 12]);
  const large = trained(50);
  run(large, [true, false, true, true, true]);
  assert.equal(large.program.target, 55);
});

test('two or three clean sessions out of five hold the target', () => {
  const data = trained(20);
  run(data, [true, false, true, false, true]);
  assert.equal(data.program.target, 20);
});

test('zero or one clean session eases the target by 15%', () => {
  const data = trained(20);
  run(data, [false, true, false, false, false]);
  assert.equal(data.program.target, 17);
  assert.equal(recentSessions(data).length, 0);
});

test('target stays between the floor and the ceiling', () => {
  const top = trained(90);
  run(top, [true, true, true, true, true]);
  assert.equal(top.program.target, 90);
  const low = trained(5);
  run(low, [false, false, false, false, false]);
  assert.equal(low.program.target, 5);
});

test('every fourth week is easier and does not move the target', () => {
  const data = trained(30);
  assert.equal(isEasyWeek(data, T0 + 20 * DAY), false);
  assert.equal(isEasyWeek(data, T0 + 21 * DAY), true);
  assert.equal(isEasyWeek(data, T0 + 28 * DAY), false);
  assert.equal(plan(data, T0 + 21 * DAY).target, 24);
  run(data, [true, true, true, true, true], T0 + 21 * DAY);
  assert.equal(data.program.target, 30);
});

test('a third session is planned from 40 minutes', () => {
  assert.equal(plan(trained(39), T0).planned, 2);
  assert.equal(plan(trained(40), T0).planned, 3);
});

test('clean needs full time, no phone, on task, nothing followed; restlessness is ignored', () => {
  const ok = { kind: 'training', target: 20, minutes: 20, touchedPhone: false, stayedOnTask: true, followed: 0, restlessness: 5, urges: 12 };
  assert.equal(isClean(ok), true);
  for (const bad of [{ minutes: 19 }, { touchedPhone: true }, { stayedOnTask: false }, { followed: 1 }]) {
    assert.equal(isClean({ ...ok, ...bad }), false);
  }
});
