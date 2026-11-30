import {groups, handoff, localDay, MAX_TASKS, mergeTasks, nextDay, validDay, validatedTasks} from './core.mjs';

const storageKey = 'staif-day-pad-v1';
const by = id => document.getElementById(id);
const status = text => { by('status').textContent = text; };
const input = by('task');
const when = by('when');
const file = by('file');
let tasks = [];
let storage = true;
let shownDay = '';

function snapshot(items) {
  return JSON.stringify({version: 1, tasks: items});
}

function stored() {
  let raw;
  try {raw = localStorage.getItem(storageKey);} catch {storage = false; return tasks;}
  return raw ? validatedTasks(JSON.parse(raw)) : [];
}

function readStorage() {
  try {tasks = stored();}
  catch {storage = false; status('Could not read the saved pad. Existing browser data was kept. Export any new session work before closing this page.');}
}

async function update(change, message) {
  const write = () => {
    try {
      const current = storage ? stored() : tasks;
      const updated = change(current);
      if (storage) {
        try {localStorage.setItem(storageKey, snapshot(updated));}
        catch {storage = false;}
      }
      tasks = updated;
      render();
      status(message + (storage ? '' : ' Browser storage unavailable; export a backup before closing.'));
      return true;
    } catch (error) {status(error.message); return false;}
  };
  return navigator.locks ? navigator.locks.request(storageKey, write) : write();
}

const clock = () => Date.now();
function revise(id, transform) {
  return list => list.map(task => task.id === id ? {...task, ...transform(task), changed: Math.max(clock(), task.changed + 1)} : task);
}

function text(tag, value, className) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  return node;
}

function renderTask(task, lane) {
  const row = document.createElement('li');
  const label = document.createElement('label');
  const check = document.createElement('input');
  check.type = 'checkbox';
  check.checked = task.done !== null;
  label.append(check, document.createTextNode(task.text));
  check.addEventListener('change', () => {
    const done = check.checked;
    update(revise(task.id, old => ({done: done ? localDay() : null, showOn: done ? old.showOn : localDay()})), done ? 'Marked done.' : 'Moved back to today.');
  });
  row.append(label);
  if (lane === 'later') row.append(text('span', `Shows on ${task.showOn}`, 'date-tag'));
  const actions = document.createElement('div');
  actions.className = 'actions';
  if (lane !== 'done') {
    const button = text('button', lane === 'later' ? 'Bring to today' : 'Tomorrow', 'secondary small');
    button.type = 'button';
    button.setAttribute('aria-label', `${button.textContent}: ${task.text}`);
    button.addEventListener('click', () => update(revise(task.id, () => ({showOn: lane === 'later' ? localDay() : nextDay()})),
      lane === 'later' ? 'Moved to today.' : 'Deferred to tomorrow.'));
    actions.append(button);
    const edit = text('button', 'Edit', 'secondary small');
    edit.type = 'button';
    edit.setAttribute('aria-label', `Edit: ${task.text}`);
    edit.addEventListener('click', () => {
      const newText = prompt('Edit this next action:', task.text)?.trim();
      if (newText === undefined) return;
      if (!newText || newText.length > 350 || /[\r\n]/u.test(newText)) {status('Enter one line between 1 and 350 characters.'); return;}
      update(revise(task.id, () => ({text: newText})), 'Next action updated.');
    });
    actions.append(edit);
    row.append(actions);
  }
  return row;
}

function render() {
  shownDay = localDay();
  by('date').textContent = new Intl.DateTimeFormat(undefined, {weekday: 'long', month: 'long', day: 'numeric'}).format(new Date());
  when.min = shownDay;
  by('prune').disabled = !tasks.some(task => task.done !== null && task.done < shownDay);
  const empty = {today: 'Nothing waiting today.', later: 'Nothing scheduled yet.', done: 'Nothing finished today yet.'};
  for (const [lane, items] of Object.entries(groups(tasks, shownDay))) {
    by(`${lane}-count`).textContent = items.length;
    by(`${lane}-list`).replaceChildren(...(items.length ? items.map(task => renderTask(task, lane)) : [text('li', empty[lane], 'empty')]));
  }
}

by('capture').addEventListener('submit', async event => {
  event.preventDefault();
  const task = input.value.trim();
  const day = localDay();
  if (!task) {status('Enter a next action first.'); return;}
  const showOn = when.value || day;
  if (!validDay(showOn) || showOn < day) {status('Choose today or a future date.'); return;}
  const item = {id: crypto.randomUUID(), text: task, showOn, done: null, changed: clock()};
  if (await update(list => {
    if (list.length >= MAX_TASKS) throw Error('This pad has reached its 1,000-item limit.');
    return [...list, item];
  }, 'Next action saved.')) {
    if (input.value.trim() === task) {input.value = ''; when.value = '';}
    input.focus();
  }
});

by('copy').addEventListener('click', async () => {
  const value = handoff(tasks, localDay());
  try {await navigator.clipboard.writeText(value); status('Daily handoff copied.');}
  catch {by('manual-wrap').hidden = false; by('manual').value = value; by('manual').select(); status('Clipboard unavailable. Press Ctrl+C or Command+C to copy.');}
});

by('backup').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([snapshot(tasks)], {type: 'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = `day-pad-${localDay()}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
});
by('restore').addEventListener('click', () => file.click());
by('prune').addEventListener('click', () => {
  if (!confirm('Clear all completed items from before today on this browser?')) return;
  const day = localDay();
  update(list => list.filter(task => task.done === null || task.done >= day), 'Earlier completed items cleared.');
});
file.addEventListener('change', async () => {
  const selection = file.files[0];
  file.value = '';
  if (!selection) return;
  try {
    if (selection.size > 2_500_000) throw Error('Select a backup smaller than 2.5 MB.');
    const incoming = validatedTasks(JSON.parse(await selection.text()));
    await update(current => mergeTasks(current, incoming), 'Backup merged. Newer edits were kept.');
  } catch (error) {status(`Import failed: ${error.message}`);}
});

window.addEventListener('storage', event => {if (storage && event.key === storageKey) {readStorage(); render();}});
document.addEventListener('visibilitychange', () => {if (!document.hidden && shownDay !== localDay()) render();});
setInterval(() => {if (shownDay !== localDay()) render();}, 30000);
readStorage();
render();
