import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newPlanner, toMinutes, formatTime, planDayKey, weekStart, addDays, weekdayOf,
  dayBlocks, editDay, addBlock, removeBlock, shiftRest, saveAsUsual, resetDay,
  overlapping, gaps, nowAndNext, goalCount, bumpGoal,
} from '../public/planner.js';

const MON = '2026-12-21';
const block = (start, minutes, extra = {}) => ({ id: `${start}`, start, minutes, type: 'work', title: 'x', done: false, ...extra });

test('times after midnight count as the night before', () => {
  assert.equal(toMinutes('08:30'), 510);
  assert.equal(toMinutes('00:15'), 1455);
  assert.equal(formatTime(1455), '00:15');
  assert.equal(planDayKey(new Date(2026, 11, 22, 0, 30).getTime()), MON);
  assert.equal(planDayKey(new Date(2026, 11, 22, 4, 30).getTime()), '2026-12-22');
});

test('weeks start on Monday', () => {
  assert.equal(weekdayOf(MON), 1);
  assert.equal(weekStart('2026-12-27'), MON);
  assert.equal(weekStart(MON), MON);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('untouched days follow the usual plan; edited days keep their own copy', () => {
  const p = newPlanner();
  assert.equal(dayBlocks(p, MON)[0].title, 'Wake, water, brush (phone stays outside)');
  assert.equal(p.days[MON], undefined);
  const first = dayBlocks(p, MON)[0].id;
  removeBlock(p, MON, first);
  assert.equal(dayBlocks(p, MON).length, p.templates[1].length - 1);
  p.templates[1] = [];
  assert.ok(dayBlocks(p, MON).length > 0);
  resetDay(p, MON);
  assert.equal(dayBlocks(p, MON).length, 0);
});

test('new blocks are kept in time order', () => {
  const p = newPlanner();
  p.templates[1] = [];
  addBlock(p, MON, { start: 600, minutes: 30, type: 'work', title: 'b' });
  addBlock(p, MON, { start: 540, minutes: 30, type: 'work', title: 'a' });
  assert.deepEqual(dayBlocks(p, MON).map((b) => b.title), ['a', 'b']);
});

test('running late moves unfinished blocks that are not over yet', () => {
  const p = newPlanner();
  p.days[MON] = { blocks: [block(500, 30, { done: true }), block(540, 60), block(600, 30), block(400, 30)] };
  assert.equal(shiftRest(p, MON, 560, 15), 2);
  assert.deepEqual(editDay(p, MON).blocks.map((b) => b.start), [500, 555, 615, 400]);
});

test('saving a day as usual copies it to the chosen weekdays', () => {
  const p = newPlanner();
  p.days[MON] = { blocks: [block(540, 60, { done: true })] };
  saveAsUsual(p, MON, [1, 2, 3, 4, 5]);
  assert.equal(p.templates[3].length, 1);
  assert.equal(p.templates[3][0].done, false);
  assert.notEqual(p.templates[3][0].id, p.templates[4][0].id);
});

test('overlaps, gaps, now and next', () => {
  const blocks = [block(540, 60), block(590, 20), block(660, 30)];
  assert.deepEqual([...overlapping(blocks)], ['590']);
  assert.deepEqual(gaps(blocks), [{ before: '660', start: 610, minutes: 50 }]);
  const { current, next } = nowAndNext(blocks, 595);
  assert.equal(current.id, '540');
  assert.equal(next.id, '660');
});

test('goal counts are kept per week and never go below zero', () => {
  const p = newPlanner();
  const goal = p.goals[0].id;
  bumpGoal(p, MON, goal, 1);
  bumpGoal(p, '2026-12-27', goal, 1);
  assert.equal(goalCount(p, '2026-12-23', goal), 2);
  assert.equal(goalCount(p, '2026-12-28', goal), 0);
  bumpGoal(p, '2026-12-28', goal, -1);
  assert.equal(goalCount(p, '2026-12-28', goal), 0);
});

import { previewPush, pushLater, finishBlock } from '../public/planner.js';

const dayOf = (blocks) => { const p = newPlanner(); p.days[MON] = { blocks }; return p; };
const starts = (p) => dayBlocks(p, MON).map((b) => `${b.title}@${b.start}`);

test('a break moves waiting blocks just enough, gaps absorb it, running and done ones stay', () => {
  const p = dayOf([block(500, 60, { title: 'running' }), block(560, 30, { title: 'next' }), block(620, 30, { title: 'later' }), block(565, 5, { title: 'ticked', done: true })]);
  assert.deepEqual(previewPush(dayBlocks(p, MON), 550, 565).by, 5);
  assert.equal(pushLater(p, MON, 550, 565), 5);
  assert.deepEqual(starts(p), ['running@500', 'next@565', 'ticked@565', 'later@620']);
  assert.equal(pushLater(p, MON, 550, 560), 0);
});

test('a short session keeps the rest of its block and moves only what the rest runs into', () => {
  const p = dayOf([block(1155, 90, { title: 'DSA', type: 'study' }), block(1260, 30, { title: 'Dinner' })]);
  const { rest, by } = finishBlock(p, MON, '1155', 1155, 1180);
  assert.equal(rest.title, 'DSA (rest)');
  assert.deepEqual([rest.start, rest.minutes, by], [1180, 65, 0]);
  // A 15-min break pushes the rest; the 15 free minutes before dinner absorb it.
  assert.equal(pushLater(p, MON, 1180, 1195), 15);
  assert.deepEqual(starts(p), ['DSA@1155', 'DSA (rest)@1195', 'Dinner@1260']);
  // A longer one reaches dinner too.
  assert.equal(pushLater(p, MON, 1195, 1205, []), 10);
  assert.deepEqual(starts(p), ['DSA@1155', 'DSA (rest)@1205', 'Dinner@1270']);
  // Finishing the rest doesn't add "(rest)" twice.
  assert.equal(finishBlock(p, MON, rest.id, 1195, 1240).rest.title, 'DSA (rest)');
});

test('running past a block moves what came after it', () => {
  const p = dayOf([block(1155, 90, { title: 'DSA' }), block(1260, 30, { title: 'Dinner' })]);
  assert.deepEqual(finishBlock(p, MON, '1155', 1155, 1265), { by: 5, rest: null });
  // Running late only moves blocks until the next free gap.
  const q = dayOf([block(600, 30, { title: 'a' }), block(630, 30, { title: 'b' }), block(700, 30, { title: 'c' })]);
  pushLater(q, MON, 600, 620);
  assert.deepEqual(dayBlocks(q, MON).map((b) => b.start), [620, 650, 700]);
  assert.deepEqual(starts(p), ['DSA@1155', 'Dinner@1265']);
});
