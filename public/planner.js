// Day planner rules. Pure functions, shared by the page and the tests.
// Times are minutes from midnight. Anything before 4:00 belongs to the night
// before, so a 00:30 bedtime sorts after 23:00 instead of before 08:30.

import { dayKey } from './training.js';

export const NIGHT_ENDS = 4 * 60;
export const DAY = 24 * 60;

export const TYPES = {
  work: 'Work', study: 'Study', break: 'Break', routine: 'Routine', health: 'Health', hobby: 'Hobby', meal: 'Meal',
};

export const IDEAS = [
  ['5-min breaks', [['Stretch and drink water', 5, 'break'], ['Look out the window', 5, 'break'], ['Walk around the room', 5, 'break']]],
  ['15-min breaks', [['Walk outside', 15, 'break'], ['Boil eggs', 15, 'break'], ['Music, eyes closed (playlist ready)', 15, 'break'], ['Quick laundry', 15, 'routine']]],
  ['Long breaks', [['Park walk', 45, 'break'], ['Call family', 30, 'break'], ['Lunch without the phone', 30, 'meal']]],
  ['Hobbies', [['Read a paper book', 30, 'hobby'], ['Chess: 3 games or 2 losses', 45, 'hobby'], ['Cook a simple meal', 45, 'hobby'], ['Badminton or cycling', 60, 'health'], ['Journal', 10, 'routine']]],
  ['Study and jobs', [['DSA: 2 problems', 60, 'study'], ['System design topic', 60, 'study'], ['Job applications', 45, 'study'], ['Interview questions', 45, 'study'], ['Resume update', 30, 'study'], ['Mock interview', 60, 'study']]],
];

/* ---------- time ---------- */

export function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const minutes = h * 60 + m;
  return minutes < NIGHT_ENDS ? minutes + DAY : minutes;
}

export function formatTime(minutes) {
  const m = ((Math.round(minutes) % DAY) + DAY) % DAY;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function formatLength(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
}

// The planner's day runs from 4:00 to 4:00, so 00:30 still counts as "tonight".
export const planDayKey = (ts) => dayKey(ts - NIGHT_ENDS * 60000);

export function midnight(key) {
  const [y, mo, d] = key.split('-').map(Number);
  return new Date(y, mo - 1, d).getTime();
}

export function minutesInto(key, ts) {
  return Math.floor((ts - midnight(key)) / 60000);
}

export function addDays(key, n) {
  const [y, mo, d] = key.split('-').map(Number);
  return dayKey(new Date(y, mo - 1, d + n, 12).getTime());
}

export const weekdayOf = (key) => new Date(midnight(key) + 12 * 3600000).getDay();
export const weekStart = (key) => addDays(key, -((weekdayOf(key) + 6) % 7));

/* ---------- defaults ---------- */

const MORNING = [
  ['08:30', 15, 'routine', 'Wake, water, brush (phone stays outside)'],
  ['08:45', 15, 'routine', 'Coffee and write top 3, no phone'],
  ['09:00', 10, 'routine', 'Washroom, phone outside'],
  ['09:10', 95, 'health', 'Gym'],
  ['10:45', 30, 'routine', 'Bath first, then protein shake'],
];
const NIGHT = [
  ['23:00', 30, 'routine', 'Laptop closed. Journal and read a paper book'],
  ['00:15', 15, 'routine', 'Lights out'],
];

function weekday(studyTitle, afterDinner, chores) {
  return [
    ...MORNING,
    ['11:20', 30, 'study', 'Optional: 1 DSA problem'],
    ['12:00', 90, 'work', 'Work'],
    ['13:30', 30, 'meal', 'Lunch at the PG, walk without the phone'],
    ['14:00', 120, 'work', 'Work'],
    ['16:00', 20, 'break', 'Boil eggs, step outside'],
    ['16:20', 130, 'work', 'Work'],
    ['18:30', 30, 'routine', chores],
    ['19:00', 15, 'break', 'Snack and short walk'],
    ['19:15', 90, 'study', studyTitle],
    ['21:00', 30, 'meal', 'Dinner'],
    ['21:30', 45, 'study', afterDinner],
    ['22:15', 45, 'hobby', 'Free time: chess (3 games max), music, calls'],
    ...NIGHT,
  ];
}

const DEFAULT_TEMPLATES = {
  1: weekday('DSA: 2 problems', 'Job applications and resume', 'Wash utensils'),
  2: weekday('System design topic', 'Job applications and resume', 'Wash utensils'),
  3: weekday('DSA: 2 problems', 'Job applications and resume', 'Wash utensils and laundry'),
  4: weekday('System design topic', 'Job applications and resume', 'Wash utensils'),
  5: weekday('DSA: 2 problems', 'Interview questions', 'Wash utensils'),
  6: [
    ...MORNING,
    ['11:30', 90, 'study', 'System design deep dive or mock interview'],
    ['13:30', 30, 'meal', 'Lunch'],
    ['14:30', 90, 'hobby', 'Park walk or outdoor sport'],
    ['16:00', 20, 'break', 'Boil eggs'],
    ['17:00', 90, 'study', 'DSA: review the week\'s problems'],
    ['18:30', 30, 'routine', 'Wash utensils'],
    ['21:00', 30, 'meal', 'Dinner'],
    ['21:30', 60, 'hobby', 'Chess: one long game or puzzles'],
    ...NIGHT,
  ],
  0: [
    ['09:30', 30, 'routine', 'Slow morning: coffee, no phone'],
    ['10:30', 30, 'routine', 'Laundry'],
    ['11:00', 60, 'hobby', 'Cook a simple meal'],
    ['13:30', 30, 'meal', 'Lunch'],
    ['15:00', 20, 'routine', 'Weekly review: count goals, plan next week'],
    ['15:30', 60, 'study', 'Job applications'],
    ['17:00', 60, 'break', 'Park walk'],
    ['18:30', 30, 'routine', 'Wash utensils'],
    ['21:00', 30, 'meal', 'Dinner'],
    ...NIGHT,
  ],
};

const DEFAULT_GOALS = [
  ['DSA problems', 8], ['System design topics', 2], ['STAR stories ready', 3],
  ['Job applications', 10], ['Gym, left by 9:10', 4], ['Journal nights', 5],
];

const DEFAULT_RULES = [
  'If I pick up coffee, then I write my top 3 tasks.',
  'If a work message comes after the gym, then I bath first unless it is urgent.',
  'If I lose 2 chess games, then I close the laptop.',
  'If I miss a day, then I restart the next morning without making it up.',
];

const newId = () => crypto.randomUUID();

export function newPlanner() {
  const templates = {};
  for (const [weekdayNum, rows] of Object.entries(DEFAULT_TEMPLATES)) {
    templates[weekdayNum] = rows.map(([time, minutes, type, title]) => ({ id: newId(), start: toMinutes(time), minutes, type, title, done: false }));
  }
  return {
    templates,
    days: {},
    top3: {},
    journal: {},
    goals: DEFAULT_GOALS.map(([title, target]) => ({ id: newId(), title, target })),
    goalCounts: {},
    rules: [...DEFAULT_RULES],
    ideas: [],
  };
}

/* ---------- days ---------- */

const sortBlocks = (blocks) => blocks.sort((a, b) => a.start - b.start);
const copyBlocks = (blocks, freshIds) => blocks.map((b) => ({ ...b, done: false, id: freshIds ? newId() : b.id }));

// Untouched days follow your usual plan for that weekday, even if it changes later.
export function dayBlocks(planner, key) {
  return planner.days[key]?.blocks ?? copyBlocks(planner.templates[weekdayOf(key)] ?? [], false);
}

// The first change to a day gives it its own copy, keeping the block ids.
export function editDay(planner, key) {
  planner.days[key] ??= { blocks: dayBlocks(planner, key) };
  return planner.days[key];
}

export function addBlock(planner, key, block) {
  const day = editDay(planner, key);
  const added = { id: newId(), done: false, ...block };
  day.blocks.push(added);
  sortBlocks(day.blocks);
  return added;
}

export function updateBlock(planner, key, id, changes) {
  const day = editDay(planner, key);
  const block = day.blocks.find((b) => b.id === id);
  if (!block) return; // deleted since, e.g. while a focus session ran
  Object.assign(block, changes);
  sortBlocks(day.blocks);
}

export function removeBlock(planner, key, id) {
  const day = editDay(planner, key);
  day.blocks = day.blocks.filter((b) => b.id !== id);
}

// Running late: everything not done and not yet over moves later. Done blocks stay put.
export function shiftRest(planner, key, now, by) {
  let moved = 0;
  for (const b of editDay(planner, key).blocks) {
    if (!b.done && b.start + b.minutes > now) {
      b.start += by;
      moved += 1;
    }
  }
  return moved;
}

export function saveAsUsual(planner, key, weekdays) {
  const blocks = dayBlocks(planner, key);
  for (const w of weekdays) planner.templates[w] = copyBlocks(blocks, true);
}

export function resetDay(planner, key) {
  delete planner.days[key];
}

export function overlapping(blocks) {
  const ids = new Set();
  let end = -Infinity;
  for (const b of blocks) {
    if (b.start < end) ids.add(b.id);
    end = Math.max(end, b.start + b.minutes);
  }
  return ids;
}

export function gaps(blocks, min = 15) {
  const out = [];
  for (let i = 1; i < blocks.length; i += 1) {
    const end = Math.max(...blocks.slice(0, i).map((b) => b.start + b.minutes));
    if (blocks[i].start - end >= min) out.push({ before: blocks[i].id, start: end, minutes: blocks[i].start - end });
  }
  return out;
}

export function nowAndNext(blocks, now) {
  return {
    current: blocks.find((b) => b.start <= now && now < b.start + b.minutes) ?? null,
    next: blocks.find((b) => b.start > now) ?? null,
  };
}

// Where a new block goes when you haven't picked a time: now (rounded) on today, else after the last block.
export function suggestStart(blocks, now) {
  if (now !== null) return Math.ceil(now / 5) * 5;
  const last = Math.max(...blocks.map((b) => b.start + b.minutes));
  return Number.isFinite(last) ? last : 9 * 60;
}

/* ---------- goals ---------- */

export function goalCount(planner, key, goalId) {
  return planner.goalCounts[weekStart(key)]?.[goalId] ?? 0;
}

export function bumpGoal(planner, key, goalId, by) {
  const week = (planner.goalCounts[weekStart(key)] ??= {});
  week[goalId] = Math.max(0, (week[goalId] ?? 0) + by);
}

/* ---------- adjusting the rest of the day ---------- */

// Blocks waiting to start at or after `from`, in time order.
const waiting = (blocks, from, skip) => blocks.filter((b) => !b.done && !skip.includes(b.id) && b.start >= from);

// What pushLater would do, without changing anything: each waiting block moves only
// as far as it must, so free gaps soak up the delay and blocks after a gap stay put.
export function previewPush(blocks, from, until, skip = []) {
  const moves = [];
  let free = until;
  for (const b of waiting(blocks, from, skip)) {
    const start = Math.max(b.start, free);
    if (start > b.start) moves.push({ block: b, from: b.start, to: start });
    free = start + b.minutes;
  }
  return { moves, by: moves[0] ? moves[0].to - moves[0].from : 0 };
}

// Moves blocks still waiting from `from` on so none starts before `until` or overlaps the one before it.
// Blocks already running or done stay where they are. Returns how far the first one moved.
export function pushLater(planner, key, from, until, skip = []) {
  const { moves, by } = previewPush(dayBlocks(planner, key), from, until, skip);
  if (!moves.length) return 0;
  const day = editDay(planner, key);
  for (const m of moves) day.blocks.find((b) => b.id === m.block.id).start = m.to;
  sortBlocks(day.blocks);
  return by;
}

// After a focus session started from a block: the block shows what really happened,
// any time still planned for it becomes a "(rest)" block, and anything the session ran into moves later.
export const REST_MIN = 10;
export function finishBlock(planner, key, id, startMin, endMin) {
  const day = editDay(planner, key);
  const b = day.blocks.find((x) => x.id === id);
  if (!b) return { by: 0, rest: null };
  const spent = Math.max(1, endMin - startMin);
  const left = b.minutes - spent;
  const plannedStart = b.start;
  Object.assign(b, { start: startMin, minutes: spent, done: true });
  sortBlocks(day.blocks);

  let rest = null;
  if (left >= REST_MIN) {
    const title = b.title.endsWith(' (rest)') ? b.title : `${b.title} (rest)`;
    rest = addBlock(planner, key, { title, type: b.type, minutes: left, start: Math.max(endMin, plannedStart) });
  }
  const by = rest
    ? pushLater(planner, key, rest.start, rest.start + rest.minutes, [rest.id])
    : pushLater(planner, key, startMin, endMin, [b.id]);
  return { by, rest };
}
