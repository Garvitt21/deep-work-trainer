import { h, button } from './ui.js';
import {
  TYPES, IDEAS, toMinutes, formatTime, formatLength, planDayKey, minutesInto, addDays, weekdayOf, weekStart,
  dayBlocks, editDay, addBlock, updateBlock, removeBlock, shiftRest, saveAsUsual, resetDay,
  overlapping, gaps, nowAndNext, suggestStart, goalCount, bumpGoal,
} from './planner.js';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

let selected = null;     // the day shown; null follows today
let editing = null;      // id of the block being edited
let insertAt = null;     // where new blocks go; null means the suggested time
let insertDay = null;
let editingGoals = false;
let message = null;      // { text, undo }

// Set through the style object: the page's security policy blocks inline style attributes.
function meter(fraction) {
  const fill = h('span');
  fill.style.width = `${Math.min(100, fraction * 100)}%`;
  return h('div', { class: 'meter', role: 'img', 'aria-hidden': 'true' }, fill);
}

const typeOptions = (current) => Object.entries(TYPES).map(([value, label]) => h('option', { value, selected: value === current }, label));

function dateLabel(key, opts) {
  return new Date(`${key}T12:00:00`).toLocaleDateString(undefined, opts);
}

export function planScreen(ctx) {
  const { data } = ctx;
  const planner = data.planner;
  const today = planDayKey(Date.now());
  const key = selected ?? today;
  const isToday = key === today;
  const blocks = dayBlocks(planner, key);
  const nowMin = isToday ? minutesInto(key, Date.now()) : null;
  if (insertDay !== key) { insertAt = null; insertDay = key; }
  const addAt = insertAt ?? suggestStart(blocks, nowMin);

  const change = (fn) => ctx.commit(fn);
  // Big changes can be taken back once.
  const undoable = (text, fn) => {
    const before = { days: structuredClone(planner.days), templates: structuredClone(planner.templates) };
    change(() => {
      fn();
      message = { text, undo: () => { message = null; change(() => Object.assign(planner, before)); } };
    });
  };
  const go = (k) => { selected = k === today ? null : k; editing = null; message = null; ctx.render(); };
  const say = (text) => { message = { text }; };

  /* header and week strip */
  const monday = weekStart(key);
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const head = h('header', { class: 'plan-head' },
    h('div', {},
      h('p', { class: 'eyebrow' }, isToday ? 'Today' : key < today ? 'Past day' : 'Coming up'),
      h('h1', { tabindex: '-1' }, dateLabel(key, { weekday: 'long', day: 'numeric', month: 'long' }))),
    h('div', { class: 'row tight' },
      button('‹', () => go(addDays(key, -1)), 'small', { 'aria-label': 'Previous day' }),
      !isToday && button('Today', () => go(today), 'small'),
      button('›', () => go(addDays(key, 1)), 'small', { 'aria-label': 'Next day' })));

  const strip = h('div', { class: 'week', role: 'group', 'aria-label': 'This week' }, week.map((k) => {
    const own = planner.days[k]?.blocks;
    const done = own ? own.filter((b) => b.done).length : 0;
    return button([
      h('span', { class: 'wd' }, dateLabel(k, { weekday: 'short' })),
      h('span', { class: 'dn' }, dateLabel(k, { day: 'numeric' })),
      h('span', { class: 'dp' }, done ? `${done}/${own.length} done` : k === today ? 'today' : ''),
    ], () => go(k), 'day', { 'aria-pressed': String(k === key), 'aria-current': k === today ? 'date' : null });
  }));

  /* now card, updated every second without rebuilding the page */
  let nowCard = null;
  if (isToday) {
    const nowText = h('p', { class: 'now-text' });
    nowCard = h('div', { class: 'now-card' }, nowText,
      blocks.some((b) => !b.done && b.start + b.minutes > nowMin) && button('Running late? Move the rest 15 min later', () => {
        undoable('Moved the rest of today 15 min later.', () => shiftRest(planner, key, minutesInto(key, Date.now()), 15));
      }, 'small'));
    ctx.updaters.push(() => {
      const now = minutesInto(key, Date.now());
      const live = dayBlocks(planner, key);
      const { current, next } = nowAndNext(live, now);
      nowText.replaceChildren(
        h('span', {}, h('strong', {}, 'Now: '), current ? `${current.title} until ${formatTime(current.start + current.minutes)}` : 'free time'),
        h('span', { class: 'next' }, h('strong', {}, 'Next: '), next ? `${next.title} at ${formatTime(next.start)}` : 'nothing else planned today'));
      for (const row of document.querySelectorAll('.block[data-start]')) {
        const start = Number(row.dataset.start);
        const end = Number(row.dataset.end);
        row.classList.toggle('now', start <= now && now < end);
        row.classList.toggle('past', end <= now);
      }
    });
  }

  /* timeline */
  const overlaps = overlapping(blocks);
  const gapBefore = new Map(gaps(blocks).map((g) => [g.before, g]));

  function blockRow(b) {
    const end = b.start + b.minutes;
    return h('li', { class: `block t-${b.type}${b.done ? ' done' : ''}${editing === b.id ? ' editing' : ''}`, 'data-start': String(b.start), 'data-end': String(end) },
      h('input', { type: 'checkbox', checked: b.done, 'aria-label': `Done: ${b.title}`, onchange: (e) => change(() => updateBlock(planner, key, b.id, { done: e.target.checked })) }),
      h('span', { class: 'when' }, h('strong', {}, formatTime(b.start)), h('span', {}, formatLength(b.minutes))),
      button([h('span', { class: 'what' }, b.title), h('span', { class: 'kind' }, TYPES[b.type])], () => {
        editing = editing === b.id ? null : b.id;
        insertAt = end;
        ctx.render();
      }, 'block-title', { 'aria-expanded': String(editing === b.id) }),
      overlaps.has(b.id) && h('span', { class: 'tag' }, 'Overlaps'),
      isToday && b.type === 'study' && !b.done && button('Focus', () => ctx.startFocus(b, key), 'small primary'));
  }

  function editor(b) {
    const form = h('form', { class: 'editor', onsubmit: (e) => {
      e.preventDefault();
      const f = new FormData(form);
      editing = null;
      change(() => updateBlock(planner, key, b.id, { title: f.get('title').trim(), start: toMinutes(f.get('start')), minutes: Number(f.get('minutes')), type: f.get('type') }));
    } },
      h('label', {}, 'What', h('input', { name: 'title', value: b.title, required: true, maxlength: '120' })),
      h('div', { class: 'row' },
        h('label', {}, 'Starts', h('input', { name: 'start', type: 'time', value: formatTime(b.start), required: true })),
        h('label', {}, 'Minutes', h('input', { name: 'minutes', type: 'number', min: '5', max: '600', step: '5', value: String(b.minutes), required: true })),
        h('label', {}, 'Type', h('select', { name: 'type' }, typeOptions(b.type)))),
      h('div', { class: 'row' },
        h('button', { class: 'primary small' }, 'Save'),
        button('Delete', () => { editing = null; undoable(`Deleted “${b.title}”.`, () => removeBlock(planner, key, b.id)); }, 'small danger'),
        button('Cancel', () => { editing = null; ctx.render(); }, 'small quiet')));
    setTimeout(() => form.querySelector('input').focus());
    return h('li', { class: 'editor-row' }, form);
  }

  const rows = [];
  for (const b of blocks) {
    const gap = gapBefore.get(b.id);
    if (gap) {
      rows.push(h('li', { class: 'gap' },
        h('span', {}, `${formatLength(gap.minutes)} free`),
        button('Add here', () => { insertAt = gap.start; editing = null; ctx.render(); document.getElementById('add-at')?.focus(); }, 'link')));
    }
    rows.push(blockRow(b));
    if (editing === b.id) rows.push(editor(b));
  }

  const usualName = WEEKDAYS[weekdayOf(key)];
  const timeline = h('section', { class: 'timeline-wrap', 'aria-label': 'Schedule' },
    nowCard,
    blocks.length ? h('ol', { class: 'timeline' }, rows) : h('p', { class: 'lead' }, 'Nothing planned yet. Add blocks from the ideas, or start over from your usual plan below.'),
    h('details', { class: 'usual' },
      h('summary', {}, 'Your usual plan'),
      h('p', { class: 'hint' }, `Days you haven't changed follow your usual plan for that weekday. Changing one day never changes the others.`),
      h('div', { class: 'row' },
        button(`Make this my usual ${usualName}`, () => undoable(`Saved as your usual ${usualName}.`, () => saveAsUsual(planner, key, [weekdayOf(key)])), 'small'),
        button('Use for all weekdays', () => undoable('Saved as your usual Monday to Friday.', () => saveAsUsual(planner, key, [1, 2, 3, 4, 5])), 'small'),
        button('Use for weekends', () => undoable('Saved as your usual Saturday and Sunday.', () => saveAsUsual(planner, key, [6, 0])), 'small'),
        planner.days[key] && button('Start this day over', () => undoable('This day is back to your usual plan.', () => resetDay(planner, key)), 'small quiet'))));

  /* add panel */
  const addIdea = (title, minutes, type) => {
    const start = insertAt ?? suggestStart(dayBlocks(planner, key), isToday ? minutesInto(key, Date.now()) : null);
    insertAt = start + minutes;
    change(() => {
      addBlock(planner, key, { title, minutes, type, start });
      say(`Added “${title}” at ${formatTime(start)}.`);
    });
  };
  const chip = ([title, minutes, type], remove) => h('span', { class: `idea t-${type}` },
    button([title, h('span', { class: 'mins' }, ` ${minutes}m`)], () => addIdea(title, minutes, type), 'idea-btn'),
    remove && button('×', remove, 'idea-x', { 'aria-label': `Remove idea ${title}` }));

  const custom = h('form', { class: 'stack tight-stack', onsubmit: (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const idea = [f.get('title').trim(), Number(f.get('minutes')), f.get('type')];
    if (f.get('keep')) planner.ideas.push(idea);
    addIdea(...idea);
  } },
    h('label', {}, 'What', h('input', { name: 'title', required: true, maxlength: '120', placeholder: 'Evening walk by the lake' })),
    h('div', { class: 'row' },
      h('label', {}, 'Minutes', h('input', { name: 'minutes', type: 'number', min: '5', max: '600', step: '5', value: '30', required: true })),
      h('label', {}, 'Type', h('select', { name: 'type' }, typeOptions('hobby')))),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'keep', value: '1' }), h('span', {}, 'Also save it to my ideas')),
    h('button', { class: 'primary small' }, 'Add'));

  const addCard = h('section', { class: 'card' },
    h('h2', {}, 'Add to the plan'),
    h('div', { class: 'row add-at' },
      h('label', { for: 'add-at' }, 'New blocks start at'),
      h('input', { id: 'add-at', type: 'time', value: formatTime(addAt), onchange: (e) => { if (e.target.value) insertAt = toMinutes(e.target.value); } })),
    planner.ideas.length > 0 && h('div', { class: 'ideas' }, h('h3', {}, 'My ideas'),
      h('div', { class: 'chips' }, planner.ideas.map((idea, i) => chip(idea, () => change(() => planner.ideas.splice(i, 1)))))),
    IDEAS.map(([group, list]) => h('div', { class: 'ideas' }, h('h3', {}, group), h('div', { class: 'chips' }, list.map((idea) => chip(idea))))),
    h('details', {}, h('summary', {}, 'Make your own'), custom));

  /* top 3, goals, journal, rules */
  const top3For = (k) => (planner.top3[k] ??= [{ text: '', done: false }, { text: '', done: false }, { text: '', done: false }]);
  const topInputs = (k, withChecks) => top3For(k).map((item, i) => h('div', { class: 'top-row' },
    withChecks && h('input', { type: 'checkbox', checked: item.done, 'aria-label': `Done: top task ${i + 1}`, onchange: (e) => change(() => { item.done = e.target.checked; }) }),
    h('input', { value: item.text, maxlength: '120', placeholder: `${i + 1}.`, 'aria-label': `Top task ${i + 1}`, oninput: (e) => { item.text = e.target.value; ctx.saveSoon(); } })));

  const topCard = h('section', { class: 'card' }, h('h2', {}, isToday ? 'Today\'s top 3' : 'Top 3 for this day'), topInputs(key, true));

  const weekLabel = `${dateLabel(monday, { day: 'numeric', month: 'short' })} – ${dateLabel(addDays(monday, 6), { day: 'numeric', month: 'short' })}`;
  const goalRows = editingGoals
    ? [planner.goals.map((g) => h('div', { class: 'goal-edit' },
      h('input', { value: g.title, 'aria-label': 'Goal', maxlength: '60', oninput: (e) => { g.title = e.target.value; ctx.saveSoon(); } }),
      h('input', { type: 'number', min: '1', max: '999', value: String(g.target), 'aria-label': `Weekly target for ${g.title}`, oninput: (e) => { g.target = Math.max(1, Number(e.target.value) || 1); ctx.saveSoon(); } }),
      button('×', () => change(() => { planner.goals = planner.goals.filter((x) => x !== g); }), 'small quiet', { 'aria-label': `Remove goal ${g.title}` }))),
    h('div', { class: 'row' },
      button('Add a goal', () => change(() => planner.goals.push({ id: crypto.randomUUID(), title: 'New goal', target: 3 })), 'small'),
      button('Done', () => { editingGoals = false; ctx.render(); }, 'small primary'))]
    : planner.goals.map((g) => {
      const n = goalCount(planner, key, g.id);
      return h('div', { class: `goal${n >= g.target ? ' met' : ''}` },
        h('div', { class: 'goal-top' },
          h('span', { class: 'grow' }, g.title),
          h('strong', {}, `${n} / ${g.target}`),
          button('−', () => change(() => bumpGoal(planner, key, g.id, -1)), 'small step', { 'aria-label': `One less: ${g.title}`, disabled: n === 0 }),
          button('+', () => change(() => bumpGoal(planner, key, g.id, 1)), 'small step', { 'aria-label': `One more: ${g.title}` })),
        meter(n / g.target));
    });
  const goalsCard = h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', {}, 'Weekly goals'), h('span', { class: 'hint' }, weekLabel),
      !editingGoals && button('Edit', () => { editingGoals = true; ctx.render(); }, 'link')),
    goalRows);

  const journal = (planner.journal[key] ??= { well: '', pulled: '' });
  const note = (field, label, placeholder) => h('label', {}, label,
    h('textarea', { rows: '2', maxlength: '1000', placeholder, oninput: (e) => { journal[field] = e.target.value; ctx.saveSoon(); } }, journal[field]));
  const journalCard = h('section', { class: 'card' },
    h('h2', {}, 'Journal'),
    h('p', { class: 'hint' }, 'Three lines, five minutes, before bed.'),
    note('well', 'What went well?', 'Left for the gym at 9:10'),
    note('pulled', 'What pulled me away?', 'Chess after dinner'),
    h('div', { class: 'tomorrow' }, h('span', { class: 'label' }, 'Tomorrow\'s top 3'), topInputs(addDays(key, 1), false)));

  const rulesCard = h('section', { class: 'card' },
    h('h2', {}, 'My if-then rules'),
    h('ul', { class: 'rules' }, planner.rules.map((r, i) => h('li', {}, h('span', { class: 'grow' }, r),
      button('×', () => change(() => planner.rules.splice(i, 1)), 'small quiet', { 'aria-label': `Remove rule: ${r}` })))),
    h('form', { class: 'row', onsubmit: (e) => {
      e.preventDefault();
      const text = e.target.rule.value.trim();
      if (text) change(() => planner.rules.push(text));
    } }, h('input', { name: 'rule', maxlength: '160', placeholder: 'If…, then I…', 'aria-label': 'New rule' }), h('button', { class: 'small' }, 'Add')));

  return h('main', { class: 'plan' },
    head, strip,
    (ctx.flash || message) && h('p', { class: 'notice', role: 'status' }, message?.text ?? ctx.flash, message?.undo && button('Undo', message.undo, 'small')),
    h('div', { class: 'plan-grid' },
      timeline,
      h('aside', { class: 'side' }, addCard, topCard, goalsCard, journalCard, rulesCard)));
}

export function resetPlanMessage() {
  message = null;
}
