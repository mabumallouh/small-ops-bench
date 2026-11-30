export const MAX_TASKS = 1000;

export function localDay(date = new Date()) {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function validDay(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

export function nextDay(date = new Date()) {
  const next = new Date(date);
  next.setDate(next.getDate() + 1);
  return localDay(next);
}

export function validatedTasks(value) {
  if (value?.version !== 1 || !Array.isArray(value.tasks) || value.tasks.length > MAX_TASKS) throw Error('Choose a Day Pad backup with up to 1,000 items.');
  const ids = new Set();
  return value.tasks.map(task => {
    if (!task || typeof task.id !== 'string' || !/^[a-f0-9-]{36}$/u.test(task.id) || ids.has(task.id) ||
        typeof task.text !== 'string' || !task.text.trim() || task.text.length > 350 || /[\r\n]/u.test(task.text) || !validDay(task.showOn) ||
        !(task.done === null || validDay(task.done)) || !Number.isSafeInteger(task.changed) || task.changed < 1) {
      throw Error('The backup contains a duplicate item or an invalid field.');
    }
    ids.add(task.id);
    return {id: task.id, text: task.text, showOn: task.showOn, done: task.done, changed: task.changed};
  });
}

export function mergeTasks(current, incoming) {
  const byId = new Map(current.map(task => [task.id, task]));
  for (const task of incoming) {
    if (!byId.has(task.id) || task.changed > byId.get(task.id).changed) byId.set(task.id, task);
  }
  if (byId.size > MAX_TASKS) throw Error('The combined lists exceed 1,000 items. Your current pad was kept.');
  return [...byId.values()];
}

export function groups(tasks, today) {
  const open = tasks.filter(task => task.done === null);
  const byDate = (a, b) => a.showOn.localeCompare(b.showOn) || a.changed - b.changed;
  return {today: open.filter(task => task.showOn <= today).sort(byDate), later: open.filter(task => task.showOn > today).sort(byDate),
    done: tasks.filter(task => task.done === today).sort((a, b) => b.changed - a.changed)};
}

export function handoff(tasks, today) {
  const status = groups(tasks, today);
  return [`Daily handoff — ${today}`, '', 'Finished today', ...bullets(status.done), '', 'Still to do', ...bullets(status.today),
    '', 'Scheduled for later', ...bullets(status.later, true)].join('\n');
}

const bullets = (tasks, showDate = false) => tasks.length ? tasks.map(task => `- ${showDate ? `${task.showOn} — ` : ''}${task.text}`) : ['- None'];

function fromMarkdown(text) {
  let fence = null;
  return text.split('\n').map(line => {
    const mark = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/u);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
      return line;
    }
    if (mark) {fence = mark[1]; return line;}
    const plain = line.replace(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/u, '$1')
      .replace(/^(\s*)[-*+]\s+/u, '$1• ');
    return plain.split(/(`+[^`\n]+`+)/u).map((part, index) => index % 2 ? part :
      part.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s()]+)\)/gu, '$1 ($2)')
        .replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/gu, '$1$2')
        .replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s.,;:!?\)])/gu, '$1$2')).join('');
  }).join('\n');
}

export function parseCells(text) {
  let row = [];
  let cell = '';
  let state = 'plain';
  const rows = [];
  for (let i = 0; i <= text.length; i++) {
    const char = i === text.length ? '\n' : text[i];
    if (state === 'quoted') {
      if (char === '"' && text[i + 1] === '"') {cell += '"'; i++;}
      else if (char === '"') state = 'closed';
      else cell += char;
      continue;
    }
    if (char === '\t' || char === '\n') {
      row.push(cell);
      cell = '';
      state = 'plain';
      if (char === '\n') {
        if (row.length !== 1 || row[0] !== '') rows.push(row);
        row = [];
      }
      continue;
    }
    if (state === 'closed') throw Error('Unexpected text after a spreadsheet quote.');
    if (char === '"' && !cell) state = 'quoted';
    else cell += char;
  }
  if (state === 'quoted') throw Error('A quoted spreadsheet cell is not closed.');
  if (!rows.length) throw Error('Paste cells from a spreadsheet first.');
  if (rows.length > 2500 || rows[0].length > 100) throw Error('Use up to 2,500 rows and 100 columns.');
  if (rows.some(row => row.length !== rows[0].length)) throw Error('Rows have different numbers of tab-separated cells. Copy a rectangular selection from the spreadsheet.');
  return rows;
}

function table(rows) {
  const cell = value => value.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
    .replace(/[\\|`*_~[\]]/gu, '\\$&').replace(/\n/gu, '<br>');
  const render = row => `| ${row.map(cell).join(' | ')} |`;
  return [render(rows[0]), render(rows[0].map(() => '---')), ...rows.slice(1).map(render)].join('\n');
}

function safeCell(cell) {
  const signedNumber = /^[+-]?\d+(?:\.\d+)?$/u.test(cell);
  const unsafe = !signedNumber && /^[\s\uFEFF]*[=+@−＝＋＠－-]|^[\t\r\n]/u.test(cell);
  return `"${(unsafe ? `'${cell}` : cell).replaceAll('"', '""')}"`;
}

export function transform(input, mode) {
  if (!input.trim()) throw Error('Paste some text first.');
  if (input.length > 500000) throw Error('Please use up to 500,000 characters at a time.');
  const text = input.replace(/\r\n?/gu, '\n');
  if (mode === 'email') return fromMarkdown(text);
  if (mode === 'lines') return [...new Set(text.split('\n').map(line => line.trim()).filter(Boolean))].join('\n');
  if (mode === 'markdown') return table(parseCells(text));
  if (mode === 'csv') return parseCells(text).map(row => row.map(safeCell).join(',')).join('\r\n') + '\r\n';
  throw Error('Choose a cleanup action.');
}
