import { h, id, plural, button } from './ui.js';
import { newPlanner, planDayKey, dayBlocks, addBlock, updateBlock, pushLater, previewPush, finishBlock, minutesInto, formatTime, formatLength, IDEAS } from './planner.js';
import { planScreen, resetPlanMessage } from './plan-view.js';
import { newData, plan, addSession, setTarget, isClean, recentSessions, baselineDaysDone, raisedTarget, dayKey, daysBetween, DEFAULT_SETTINGS } from './training.js';

const MIN = 60000;
const BREAK_ABANDONED = 120 * MIN; // after this, the break was really the end of the day
const app = document.getElementById('app');
const banner = document.getElementById('banner');
const live = document.getElementById('live');

let data = newData();
let view = 'plan';
let flash = '';
let draftTask = '';
let pendingBlock = null; // the plan block a focus session was started from
let parking = null;      // 'main' or 'float' while the Park it box is open
let confirmEnd = false;
let hideTime = false;
let floatWin = null;
let updaters = [];       // small per-second updates, so ticking never rebuilds the page
let lastScreen = '';
const chimed = new Set();

/* ---------- helpers ---------- */

const SHAPES = {
  kernel: ['M12 3c4 4.400 6.800 7.800 6.800 11.600a6.800 6.400 0 0 1-13.600 0C5.200 10.800 8 7.400 12 3z'],
  popped: ['M7 9a4.200 4.200 0 1 1 7.600-2.400A4 4 0 1 1 19 13.500a4.200 4.200 0 1 1-6.200 5.200A4.200 4.200 0 1 1 5.600 16 4 4 0 0 1 7 9z'],
};
// Whole kernel = the urge didn't win. Popped = it did. Empty = not yet.
function kernel(type, label) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `kernel ${type}`);
  if (label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
  } else svg.setAttribute('aria-hidden', 'true');
  for (const d of SHAPES[type === 'empty' ? 'kernel' : type]) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

const title = (text) => h('h1', { tabindex: '-1' }, text);
const searchLink = (text) => h('a', { class: 'btn small', href: `https://www.google.com/search?q=${encodeURIComponent(text)}`, target: '_blank', rel: 'noopener noreferrer' }, 'Search');

function clock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
// Round up while counting down, so 20 minutes starts at 20:00.
const countdown = (ms) => (ms > 0 ? clock(Math.ceil(ms / 1000) * 1000) : `+${clock(-ms)}`);

/* ---------- saving ---------- */

let saving = false;
let dirty = false;

async function save() {
  dirty = true;
  if (saving) return;
  saving = true;
  try {
    while (dirty) {
      dirty = false;
      const res = await fetch('/api/data', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (res.status === 409) {
        await load();
        showBanner('The trainer was open in another tab, so your last change here was not saved. Please do it again.');
        return;
      }
      if (!res.ok) throw new Error((await res.json()).error);
      data.rev = (await res.json()).rev;
    }
    showBanner('');
  } catch (err) {
    dirty = true;
    const offline = err instanceof TypeError;
    showBanner(offline ? 'Not saved: the trainer has stopped. Run npm start again, keep this page open, then retry.' : `Not saved: ${err.message}`, save);
  } finally {
    saving = false;
  }
}

function showBanner(text, retry) {
  banner.hidden = !text;
  banner.replaceChildren(text, retry ? button('Retry', retry, 'small') : '');
}

async function load() {
  const res = await fetch('/api/data');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  data = body;
  data.settings = { ...DEFAULT_SETTINGS, ...data.settings };
  data.planner ??= newPlanner();
  render();
}

// For typing: save shortly after the last key, without rebuilding the page.
let saveTimer;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 600);
}

function commit(change) {
  change();
  save();
  render();
}

/* ---------- sound ---------- */

let audio;
function unlockSound() {
  audio ??= new AudioContext();
  audio.resume();
}
function chime() {
  if (!audio) return;
  [523.25, 659.25].forEach((freq, i) => {
    const at = audio.currentTime + i * 0.35;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.2, at + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 1.6);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 1.7);
  });
}
// Sounds once when a deadline passes, but not for one that passed while the page was closed.
function chimeAt(deadline) {
  const late = Date.now() - deadline;
  if (late < 0 || chimed.has(deadline)) return;
  chimed.add(deadline);
  if (late < 5000) chime();
}

/* ---------- session steps ---------- */

function startSession(task) {
  unlockSound();
  const p = plan(data, Date.now());
  flash = '';
  draftTask = '';
  commit(() => {
    data.active = { stage: 'focus', kind: p.kind, easy: p.easy, target: p.target, task, startedAt: Date.now(), urges: [], block: pendingBlock };
  });
  pendingBlock = null;
}

function parkThought(text) {
  parking = null;
  commit(() => data.active.urges.push({ id: id(), at: Date.now(), text: text.trim() }));
  live.textContent = 'Parked. Back to work.';
}

function endFocus() {
  confirmEnd = false;
  parking = null;
  if (floatWin) window.focus();
  commit(() => {
    data.active.stage = 'checklist';
    data.active.endedAt = Date.now();
  });
}

function saveChecklist(form) {
  const f = new FormData(form);
  const a = data.active;
  const now = Date.now();
  const session = {
    id: id(), kind: a.kind, easy: a.easy, target: a.target, task: a.task,
    startedAt: a.startedAt, endedAt: a.endedAt, minutes: Number(f.get('minutes')),
    touchedPhone: f.get('phone') === 'yes', stayedOnTask: f.get('task') === 'yes',
    followed: Number(f.get('followed')), restlessness: Number(f.get('restless')),
    pulledBy: f.getAll('pulled'), urges: a.urges.length, breakLateMinutes: null,
  };
  commit(() => {
    const change = addSession(data, session, now);
    const planNote = a.block ? sessionPlanNote(a) : null;
    for (const u of a.urges) if (u.text) data.parked.push({ id: u.id, text: u.text, at: u.at, sessionId: session.id, status: 'new' });
    data.active = { stage: 'wrapup', sessionId: session.id, change, planNote };
  });
}

const activeSession = () => data.sessions.find((s) => s.id === data.active.sessionId);

// Anything not decided or not finished is kept for later, never lost.
function shelveParked() {
  for (const p of data.parked) if (p.status === 'new' || p.status === 'search') p.status = 'later';
}

/* ---------- keeping the plan in step ---------- */

const movedText = (by) => (by ? ` The rest of today moved up to ${by} min later.` : '');

// A session from a plan block: tick off what was done, keep the rest, move what it ran into.
function sessionPlanNote(a) {
  const { key, id: blockId } = a.block;
  const { rest, by } = finishBlock(data.planner, key, blockId, minutesInto(key, a.startedAt), minutesInto(key, a.endedAt));
  if (rest) return `${formatLength(rest.minutes)} of this block is left, now at ${formatTime(rest.start)}.${movedText(by)}`;
  return by ? movedText(by).trim() : null;
}

// Curiosity windows and breaks go into today's plan, and push what they'd run into.
function addTimedBlock(title, minutes) {
  const key = planDayKey(Date.now());
  const at = minutesInto(key, Date.now());
  const added = addBlock(data.planner, key, { title, minutes, type: 'break', start: at });
  pushLater(data.planner, key, at, at + minutes, [added.id]);
  return { key, id: added.id };
}

// Records how long it really took and pushes the plan again if it ran over.
function closeTimedBlock(at = Date.now()) {
  const ref = data.active?.block;
  if (!ref) return 0;
  const b = dayBlocks(data.planner, ref.key).find((x) => x.id === ref.id);
  if (!b) return 0;
  const end = Math.max(b.start + 1, minutesInto(ref.key, at));
  updateBlock(data.planner, ref.key, ref.id, { minutes: end - b.start, done: true });
  return pushLater(data.planner, ref.key, b.start, end, [ref.id]);
}

function startCuriosity() {
  unlockSound();
  commit(() => {
    for (const p of data.parked) if (p.status === 'new') p.status = 'later';
    const minutes = data.settings.curiosityMinutes;
    data.active = { stage: 'curiosity', sessionId: data.active.sessionId, endsAt: Date.now() + minutes * MIN, block: addTimedBlock('Curiosity window', minutes) };
  });
}

function startBreak(title, minutes) {
  unlockSound();
  commit(() => {
    shelveParked();
    closeTimedBlock();
    data.active = { stage: 'break', sessionId: data.active.sessionId, title, endsAt: Date.now() + minutes * MIN, block: addTimedBlock(title, minutes) };
  });
}

function finishForNow(message = 'Logged. See you next session.', closeAt = Date.now()) {
  flash = message;
  view = 'plan';
  commit(() => {
    shelveParked();
    closeTimedBlock(closeAt);
    data.active = null;
  });
}

function returnFromBreak() {
  const late = Math.max(0, Math.floor((Date.now() - data.active.endsAt) / MIN));
  activeSession().breakLateMinutes = late;
  flash = late <= data.settings.breakGraceMinutes ? 'Back on time. That counts as training too.' : `Back ${late} min late. Logged, nothing lost.`;
  view = 'plan';
  commit(() => {
    const by = closeTimedBlock();
    flash += movedText(by);
    data.active = null;
  });
}

/* ---------- always-on-top window ---------- */

async function openFloat() {
  try {
    floatWin = await documentPictureInPicture.requestWindow({ width: 340, height: 250 });
  } catch (err) {
    showBanner(`Could not open the floating timer: ${err.message}`);
    return;
  }
  const doc = floatWin.document;
  doc.title = 'Focus';
  doc.documentElement.lang = 'en';
  doc.head.append(h('link', { rel: 'stylesheet', href: new URL('/styles.css', location.href).href }));
  doc.body.dataset.stage = 'focus';
  doc.body.classList.add('float');
  doc.addEventListener('keydown', (e) => focusKeys(e, 'float'));
  floatWin.addEventListener('pagehide', () => {
    floatWin = null;
    if (parking === 'float') parking = null;
    render();
  });
  render();
}

function focusKeys(e, where) {
  if (data.active?.stage !== 'focus') return;
  if (e.key === 'Escape' && parking) {
    parking = null;
    render();
  } else if (e.key.toLowerCase() === 'p' && !parking && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    openPark(where);
  }
}
document.addEventListener('keydown', (e) => focusKeys(e, 'main'));

function openPark(where) {
  parking = where;
  confirmEnd = false;
  render();
}

/* ---------- screens ---------- */

function focusPanel(where) {
  const a = data.active;
  const isFloat = where === 'float';
  const time = h('div', { class: 'time', role: 'timer' });
  const state = h('p', { class: 'state' });
  const bar = h('div', { class: 'bar' });
  const endBtn = button('', () => {
    const left = a.target && a.startedAt + a.target * MIN - Date.now();
    if (left > 0) {
      confirmEnd = true;
      render();
    } else endFocus();
  }, isFloat ? 'quiet small' : 'quiet');

  updaters.push(() => {
    const elapsed = Date.now() - a.startedAt;
    const left = a.target ? a.target * MIN - elapsed : null;
    const reached = left !== null && left <= 0;
    time.textContent = hideTime && !reached ? '· · ·' : left === null ? clock(elapsed) : countdown(left);
    state.textContent = left === null ? 'Work until your focus breaks on its own' : reached ? 'Target reached. Finish your thought, then stop.' : `of ${a.target} min`;
    bar.style.transform = `scaleX(${left === null ? 0 : Math.min(1, elapsed / (a.target * MIN))})`;
    endBtn.textContent = left === null ? 'My focus broke' : reached ? 'Finish session' : 'End early';
    endBtn.classList.toggle('primary', reached);
    endBtn.classList.toggle('quiet', !reached);
    if (a.target && !isFloat) chimeAt(a.startedAt + a.target * MIN);
  });

  let controls;
  if (parking === where) {
    const input = h('input', { id: `park-${where}`, name: 'thought', maxlength: '300', autocomplete: 'off', placeholder: 'Leave empty if just restless' });
    controls = h('form', { class: 'park', onsubmit: (e) => { e.preventDefault(); parkThought(input.value); } },
      h('label', { for: `park-${where}` }, 'What popped up?'),
      h('div', { class: 'row' }, input, h('button', { class: 'primary' }, 'Park it')),
      !isFloat && h('p', { class: 'hint' }, 'Enter saves it. Esc cancels.'));
    setTimeout(() => input.focus());
  } else if (confirmEnd) {
    controls = h('div', { class: 'park' },
      h('p', {}, 'The urge to stop usually peaks, then passes. Try two more minutes?'),
      h('div', { class: 'row' },
        button('Keep going', () => { confirmEnd = false; render(); }, 'primary'),
        button('End anyway', endFocus, 'quiet')));
  } else {
    controls = h('div', { class: 'row' },
      button(['Park a thought', !isFloat && h('kbd', {}, 'P')], () => openPark(where), 'primary'),
      endBtn);
  }

  return h('main', { class: 'focus' },
    h('p', { class: 'task' }, a.task),
    time, state,
    h('div', { class: 'track' }, bar),
    h('div', { class: 'tray', role: 'img', 'aria-label': `${plural(a.urges.length, 'urge')} parked` },
      a.urges.map((u, i) => {
        const k = kernel('kernel');
        if (i === a.urges.length - 1 && Date.now() - u.at < 600) k.classList.add('drop');
        return k;
      })),
    controls,
    !isFloat && h('div', { class: 'row extras' },
      'documentPictureInPicture' in window && !floatWin && button('Keep timer on top of other windows', openFloat, 'link'),
      button(hideTime ? 'Show time' : 'Hide time', () => { hideTime = !hideTime; render(); }, 'link')));
}

// One answer by default; pass multiple to let several be picked (and none required).
function choice(name, legend, options, { multiple = false } = {}) {
  const type = multiple ? 'checkbox' : 'radio';
  return h('fieldset', {},
    h('legend', {}, legend),
    h('div', { class: 'choices' }, options.map(([value, label]) =>
      h('label', { class: 'chip' }, h('input', { type, name, value, required: !multiple }), h('span', {}, label)))));
}

function checklistScreen() {
  const a = data.active;
  const ran = Math.max(1, Math.floor((a.endedAt - a.startedAt) / MIN));
  // Asks once more in place, so the answers already given aren't cleared.
  const discard = button('Discard', () => {
    discard.replaceWith(button('Discard it, nothing is logged', () => commit(() => { data.active = null; }), 'danger'));
  }, 'quiet');
  return h('main', { class: 'narrow' },
    title('How did it go?'),
    h('p', { class: 'lead' }, a.task),
    h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); saveChecklist(e.target); } },
      h('div', { class: 'field' },
        h('label', { for: 'minutes' }, 'Focused minutes'),
        h('input', { id: 'minutes', name: 'minutes', type: 'number', min: '1', max: '600', step: '1', value: String(Math.min(600, ran)), required: true }),
        h('p', { class: 'hint' }, `${a.target ? `Target was ${a.target}. ` : ''}Change this only if you stopped before ending the timer.`)),
      choice('phone', 'Did you touch your phone?', [['no', 'No'], ['yes', 'Yes']]),
      choice('task', 'Did you stay on the chosen task?', [['yes', 'Yes'], ['no', 'No']]),
      choice('followed', 'How many distractions did you follow?', [['0', 'None'], ['1', '1'], ['2', '2'], ['3', '3 or more']]),
      choice('restless', 'How restless did you feel at the hardest point?', [['0', '0 calm'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5 very']]),
      h('p', { class: 'hint tight' }, 'Restlessness never counts against you. Staying with it is the training.'),
      choice('pulled', 'What pulled at you? Pick all that apply (optional)', [['thoughts', 'Thoughts'], ['phone', 'Phone'], ['tired', 'Tired'], ['people', 'People'], ['other', 'Other']], { multiple: true }),
      h('div', { class: 'row' },
        h('button', { class: 'primary' }, 'Save session'),
        discard)));
}

function changeText(c) {
  if (c.reason === 'baseline') return `Baseline done. Your first target is ${c.to} min.`;
  if (c.reason === 'up') return `Level up: your target goes from ${c.from} to ${c.to} min.`;
  return `Your target eases from ${c.from} to ${c.to} min. That's an adjustment, not a failure.`;
}

function wrapupScreen() {
  const s = activeSession();
  const clean = isClean(s);
  const p = plan(data, Date.now());
  const items = data.parked.filter((x) => x.sessionId === s.id && x.status !== 'done');
  const toSearch = items.filter((x) => x.status === 'search').length;
  const moreToday = p.done < p.planned;
  const set = (item, status) => button(status === 'search' ? 'Search' : 'Later', () => commit(() => { item.status = status; }), 'small', { 'aria-pressed': String(item.status === status) });

  return h('main', { class: 'narrow' },
    title(clean ? `Clean session: ${s.minutes} min` : `Logged: ${s.minutes} min`),
    data.active.change && h('p', { class: 'notice' }, changeText(data.active.change)),
    data.active.planNote && h('p', { class: 'notice' }, `Your plan: ${data.active.planNote}`),
    (s.urges > 0 || s.followed > 0) && h('div', { class: 'jar' },
      h('div', { class: 'tray' }, Array.from({ length: s.urges }, () => kernel('kernel')), Array.from({ length: s.followed }, () => kernel('popped'))),
      h('p', {}, `${plural(s.urges, 'urge')} parked, ${s.followed === 3 ? '3 or more' : s.followed} followed`)),
    items.length > 0 && h('section', {},
      h('h2', {}, 'Your parked thoughts'),
      h('p', { class: 'hint' }, 'Still interesting? Many won\'t be.'),
      h('ul', { class: 'list' }, items.map((item) => h('li', {},
        h('span', { class: 'grow' }, item.text),
        h('span', { class: 'row tight' }, set(item, 'search'), set(item, 'later'),
          button('Delete', () => commit(() => { data.parked = data.parked.filter((x) => x !== item); }), 'small')))))),
    toSearch > 0 && h('div', { class: 'row' },
      button(`Search ${plural(toSearch, 'thing')} for ${data.settings.curiosityMinutes} min first`, startCuriosity, 'primary')),
    !toSearch && breakPicker(),
    h('div', { class: 'row' },
      button('Finish for now, no break', () => finishForNow(), moreToday ? 'quiet' : 'primary')));
}

const BREAK_IDEAS = IDEAS.filter(([group]) => /break/i.test(group)).flatMap(([, list]) => list);

// Type a break (or pick one), see what it moves in today's plan, press Enter.
function breakPicker() {
  const s = data.settings;
  const key = planDayKey(Date.now());
  const mine = data.planner.ideas.filter(([, , type]) => type === 'break');
  const titleInput = h('input', { id: 'break-what', name: 'what', maxlength: '120', autocomplete: 'off', placeholder: 'Walk outside' });
  const minutesInput = h('input', { id: 'break-min', name: 'minutes', type: 'number', min: '1', max: '120', step: '1', value: String(s.breakMinutes), required: true });
  const preview = h('p', { class: 'hint', 'aria-live': 'polite' });

  const showPreview = () => {
    const minutes = Number(minutesInput.value) || 0;
    const at = minutesInto(key, Date.now());
    const { moves } = previewPush(dayBlocks(data.planner, key), at, at + minutes);
    const end = `Back by ${formatTime(at + minutes)}.`;
    if (!moves.length) preview.textContent = `${end} Nothing in today's plan has to move.`;
    else {
      const [m] = moves;
      preview.textContent = `${end} “${m.block.title}” moves from ${formatTime(m.from)} to ${formatTime(m.to)}${moves.length > 1 ? `, and ${plural(moves.length - 1, 'more block')} after it` : ''}.`;
    }
  };
  titleInput.addEventListener('input', showPreview);
  minutesInput.addEventListener('input', showPreview);
  showPreview();

  const pick = ([title, minutes]) => button([title, h('span', { class: 'mins' }, ` ${minutes}m`)], () => {
    titleInput.value = title;
    minutesInput.value = String(minutes);
    showPreview();
    titleInput.focus();
  }, 'idea-btn chip-btn');

  return h('form', { class: 'break-picker', onsubmit: (e) => {
    e.preventDefault();
    const minutes = Math.round(Number(minutesInput.value));
    if (minutes > 0) startBreak(titleInput.value.trim() || 'Break', minutes);
  } },
    h('h2', {}, 'Take a break'),
    h('div', { class: 'row break-fields' },
      h('div', { class: 'field grow' }, h('label', { for: 'break-what' }, 'What will you do?'), titleInput),
      h('div', { class: 'field' }, h('label', { for: 'break-min' }, 'Minutes'), minutesInput)),
    h('div', { class: 'chips' }, [...mine, ...BREAK_IDEAS].map(pick)),
    preview,
    h('div', {}, h('button', { class: 'primary' }, 'Start break')));
}

function timedScreen(heading, over, ...rest) {
  const { endsAt } = data.active;
  const time = h('div', { class: 'time', role: 'timer' });
  const state = h('p', { class: 'state' });
  updaters.push(() => {
    const left = endsAt - Date.now();
    time.textContent = countdown(left);
    state.textContent = left > 0 ? 'left' : over;
    chimeAt(endsAt);
  });
  return h('main', { class: 'narrow' }, title(heading), time, state, rest);
}

function curiosityScreen() {
  const items = data.parked.filter((x) => x.status === 'search');
  return timedScreen('Curiosity window', 'Time\'s up. Close the tabs; the rest is kept for later.',
    h('ul', { class: 'list' }, items.length
      ? items.map((item) => h('li', {},
        h('span', { class: 'grow' }, item.text),
        h('span', { class: 'row tight' }, searchLink(item.text), button('Done', () => commit(() => { item.status = 'done'; }), 'small'))))
      : h('li', {}, 'All searched.')),
    breakPicker(),
    h('div', { class: 'row' }, button('Finish for now, no break', () => finishForNow(), 'quiet')));
}

function breakScreen() {
  const { title: what = 'Break', endsAt } = data.active;
  return timedScreen(what === 'Break' ? 'Break' : `Break: ${what}`, 'Time to come back. Every extra minute moves the rest of today later.',
    h('p', { class: 'lead' }, `Back by ${new Date(endsAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} keeps your plan as it is. Leave the phone where it is.`),
    h('div', { class: 'row' }, button('I\'m back', returnFromBreak, 'primary'), button('Stop for today', () => finishForNow(), 'quiet')));
}

function nextStepText() {
  const s = data.settings;
  const recent = recentSessions(data);
  const need = s.cleanToLevelUp - recent.filter(isClean).length;
  const { target } = data.program;
  if (target >= s.maxTarget) return 'You\'re at your longest target. From here, add sessions in Settings, not minutes.';
  if (!recent.length) return `${s.cleanToLevelUp} clean sessions out of ${s.windowSize} raise it to ${raisedTarget(target, s)} min.`;
  return `${plural(Math.max(1, need), 'more clean session')} within your last ${s.windowSize} raises it to ${raisedTarget(target, s)} min.`;
}

function todayScreen() {
  const p = plan(data, Date.now());
  const s = data.settings;
  const recent = recentSessions(data);
  const base = p.kind === 'baseline';
  const taskInput = h('input', { id: 'task', name: 'task', required: true, maxlength: '140', autocomplete: 'off', placeholder: 'Solve 5 problems from chapter 3', value: draftTask, oninput: (e) => { draftTask = e.target.value; } });

  return h('main', { class: 'today' },
    flash && h('p', { class: 'notice', role: 'status' }, flash),
    h('section', { class: 'target' },
      h('h1', { tabindex: '-1' }, base ? 'Find your baseline' : h('span', {}, h('span', { class: 'big' }, String(p.target)), ' min')),
      base
        ? h('p', { class: 'lead' }, `Work until your focus breaks on its own. Don't push. After ${plural(s.baselineDays, 'day')}, the app sets your first target. Days done: ${baselineDaysDone(data)} of ${s.baselineDays}.`)
        : h('p', { class: 'lead' }, p.easy ? `Easier week: below your usual ${data.program.target} min on purpose. These sessions don't move your target.` : nextStepText()),
      !base && !p.easy && h('div', { class: 'tray', role: 'img', 'aria-label': `${recent.filter(isClean).length} clean of ${recent.length} recent sessions` },
        Array.from({ length: s.windowSize }, (_, i) => kernel(!recent[i] ? 'empty' : isClean(recent[i]) ? 'kernel' : 'popped')))),
    h('form', { class: 'stack start', onsubmit: (e) => { e.preventDefault(); if (draftTask.trim()) startSession(draftTask.trim()); } },
      h('div', { class: 'field' }, h('label', { for: 'task' }, 'What exactly will you work on?'), taskInput),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', required: true }), h('span', {}, 'My phone is in another room')),
      h('div', { class: 'row' }, h('button', { class: 'primary large' }, 'Start session'),
        h('p', { class: 'hint' }, p.done >= p.planned ? `${p.done} done today. Your plan was ${p.planned}, so resting is fine.` : `Session ${p.done + 1} of ${p.planned} today`))));
}

function dayLabel(key) {
  const ago = daysBetween(key, dayKey(Date.now()));
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  return new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

function logScreen() {
  const today = dayKey(Date.now());
  const week = data.sessions.filter((s) => daysBetween(dayKey(s.endedAt), today) < 7);
  const sum = (key) => week.reduce((n, s) => n + s[key], 0);
  const breaks = week.filter((s) => s.breakLateMinutes !== null);
  const later = data.parked.filter((p) => p.status === 'later');
  const days = Map.groupBy([...data.sessions].reverse(), (s) => dayKey(s.endedAt));
  const stat = (value, label) => h('div', {}, h('dd', {}, value), h('dt', {}, label));

  return h('main', { class: 'narrow' },
    title('Log'),
    !data.sessions.length && h('p', { class: 'lead' }, 'Your sessions will be listed here after the first one.'),
    week.length > 0 && h('section', {},
      h('h2', {}, 'Last 7 days'),
      h('dl', { class: 'stats' },
        stat(`${sum('minutes')} min`, 'focused'),
        stat(`${sum('urges')} / ${sum('followed')}`, 'urges parked / followed'),
        stat(breaks.length ? `${breaks.filter((s) => s.breakLateMinutes <= data.settings.breakGraceMinutes).length} of ${breaks.length}` : 'None yet', 'breaks ended on time'))),
    later.length > 0 && h('section', {},
      h('h2', {}, 'Saved for later'),
      h('ul', { class: 'list' }, later.map((item) => h('li', {},
        h('span', { class: 'grow' }, item.text),
        h('span', { class: 'row tight' }, searchLink(item.text), button('Remove', () => commit(() => { data.parked = data.parked.filter((x) => x !== item); }), 'small')))))),
    [...days].map(([key, sessions]) => h('section', {},
      h('h2', {}, dayLabel(key)),
      h('ul', { class: 'list' }, sessions.map((s) => {
        const clean = isClean(s);
        const notes = [
          clean === null ? 'baseline' : clean ? 'clean' : 'not clean',
          s.minutes < s.target && 'ended early', s.touchedPhone && 'used phone', !s.stayedOnTask && 'left the task',
          s.followed > 0 && `followed ${s.followed === 3 ? '3+' : s.followed}`,
          s.urges > 0 && `parked ${s.urges}`, `restless ${s.restlessness}/5`,
          [].concat(s.pulledBy ?? []).length > 0 && `pulled by ${[].concat(s.pulledBy).join(' and ')}`,
          s.breakLateMinutes > data.settings.breakGraceMinutes && `break ${s.breakLateMinutes} min late`,
        ].filter(Boolean).join(', ');
        return h('li', {}, kernel(clean === null ? 'empty' : clean ? 'kernel' : 'popped'),
          h('span', { class: 'grow' }, s.task, h('span', { class: 'hint' }, notes)),
          h('strong', { class: 'mins' }, s.target ? `${s.minutes} / ${s.target}` : String(s.minutes), ' min'));
      })))));
}

const SETTING_GROUPS = [
  ['Each day', [['sessionsPerDay', 'Sessions a day', 1, 8], ['extraSessionAt', 'Add one more session from (min)', 10, 600], ['breakMinutes', 'Break length (min)', 1, 60], ['breakGraceMinutes', 'Late return allowed (min)', 0, 30], ['curiosityMinutes', 'Curiosity window (min)', 1, 60]]],
  ['Moving the target', [['windowSize', 'Sessions looked at', 3, 10], ['cleanToLevelUp', 'Clean sessions to level up', 2, 10], ['upPercent', 'Increase (%)', 1, 50], ['minUpMinutes', 'Smallest increase (min)', 1, 15], ['downPercent', 'Decrease (%)', 1, 50], ['minTarget', 'Shortest target (min)', 1, 60], ['maxTarget', 'Longest target (min)', 10, 240]]],
  ['Easier weeks and baseline', [['easyWeekEvery', 'Easier week every (weeks, 0 = never)', 0, 12], ['easyWeekPercent', 'Easier by (%)', 5, 60], ['baselineDays', 'Baseline days', 1, 14], ['baselinePercent', 'Start at (% of baseline)', 40, 100]]],
];

function settingsScreen() {
  const { program, settings } = data;
  const number = (name, label, min, max, value, required = true) => h('div', { class: 'setting' },
    h('label', { for: name }, label),
    h('input', { id: name, name, type: 'number', min: String(min), max: String(max), step: '1', value: value ?? '', required }));
  const error = h('p', { class: 'error', role: 'alert' });

  return h('main', { class: 'narrow' },
    title('Settings'),
    flash && h('p', { class: 'notice', role: 'status' }, flash),
    h('form', { class: 'stack', onsubmit: (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const next = {};
      for (const [, fields] of SETTING_GROUPS) for (const [key] of fields) next[key] = Number(f.get(key));
      if (next.cleanToLevelUp > next.windowSize) { error.textContent = `Clean sessions to level up can't be more than the ${next.windowSize} sessions looked at.`; return; }
      if (next.minTarget > next.maxTarget) { error.textContent = 'The shortest target is longer than the longest target.'; return; }
      flash = 'Settings saved.';
      commit(() => {
        Object.assign(settings, next);
        const target = Number(f.get('target'));
        if (target && target !== program.target) setTarget(data, target, 'manual', Date.now());
        else if (program.target && (program.target < next.minTarget || program.target > next.maxTarget)) setTarget(data, program.target, 'manual', Date.now());
      });
      window.scrollTo(0, 0);
    } },
      h('section', {}, h('h2', {}, 'Current target'),
        number('target', program.phase === 'baseline' ? 'Skip the baseline and start at (min)' : 'Target (min)', 1, 240, program.target, program.phase !== 'baseline')),
      SETTING_GROUPS.map(([name, fields]) => h('section', {}, h('h2', {}, name), fields.map(([key, label, min, max]) => number(key, label, min, max, settings[key])))),
      error,
      h('div', { class: 'row' }, h('button', { class: 'primary' }, 'Save settings'),
        h('a', { class: 'btn', href: '/api/data', download: 'deep-work-log.json' }, 'Download my data'))));
}

/* ---------- render loop ---------- */

const STAGES = { checklist: checklistScreen, wrapup: wrapupScreen, curiosity: curiosityScreen, break: breakScreen };
const VIEWS = {
  plan: () => planScreen({
    data, commit, saveSoon, render, updaters, flash,
    startFocus: (block, key) => {
      draftTask = block.title;
      pendingBlock = { key, id: block.id };
      view = 'today';
      flash = '';
      render();
    },
  }),
  today: todayScreen,
  log: logScreen,
  settings: settingsScreen,
};

function nav() {
  return h('nav', { 'aria-label': 'Main' }, [['plan', 'Plan'], ['today', 'Focus'], ['log', 'Log'], ['settings', 'Settings']].map(([key, label]) =>
    button(label, () => { view = key; flash = ''; resetPlanMessage(); render(); }, 'tab', { 'aria-current': view === key ? 'page' : null })));
}

function render() {
  const a = data.active;
  const stage = a?.stage ?? 'idle';
  updaters = [];
  document.body.dataset.stage = stage;
  document.body.dataset.view = view;
  document.title = { focus: 'Focus', checklist: 'Checklist', break: 'Break' }[stage] ?? 'Deep Work Trainer';

  if (stage === 'focus') app.replaceChildren(focusPanel('main'));
  else if (a) app.replaceChildren(STAGES[stage]());
  else app.replaceChildren(nav(), VIEWS[view]());

  if (floatWin) {
    if (stage === 'focus') floatWin.document.body.replaceChildren(focusPanel('float'));
    else floatWin.close();
  }

  const screen = a ? stage : view;
  if (screen !== lastScreen) {
    if (lastScreen) app.querySelector('h1')?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    lastScreen = screen;
  }
  tick();
}

let shownDay = planDayKey(Date.now());
function tick() {
  for (const update of updaters) update();
  const a = data.active;
  if (a?.stage === 'break' && Date.now() - a.endsAt > BREAK_ABANDONED) finishForNow('', a.endsAt);
  // Roll over to the new day's plan if the page was left open overnight.
  const day = planDayKey(Date.now());
  if (day !== shownDay) {
    shownDay = day;
    // Don't rebuild a page you're typing in.
    if (!a && view !== 'settings' && !document.activeElement?.matches('input, textarea, select')) render();
  }
}

new Worker('/ticker.js').onmessage = tick;
document.addEventListener('visibilitychange', tick);
load().catch((err) => showBanner(`Could not load your log. ${err.message}`, () => location.reload()));
