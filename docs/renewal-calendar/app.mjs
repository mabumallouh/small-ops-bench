import { analyze, calendarEvents, localToday, makeCalendar, MAX_BYTES, reviewCSV, sampleCSV, STATUSES } from './renewal.mjs';

const byId = (id) => document.getElementById(id);
const form = byId('csv-form');
const csv = byId('csv');
const file = byId('file');
const submit = byId('analyze');
const results = byId('results');
const filter = byId('filter');
const previous = byId('previous');
const next = byId('next');
const calendarButton = byId('download-calendar');
const leadChoices = [...form.querySelectorAll('input[name="lead"]')];
const PAGE_SIZE = 50;
let result = null;
let events = [];
let page = 0;
let inputVersion = 0;
let exportVersion = 0;

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function message(id, text = '', error = false) {
  const target = byId(id);
  target.textContent = text;
  target.classList.toggle('error', error);
}

function invalidateInput() {
  inputVersion += 1;
  exportVersion += 1;
  result = null;
  events = [];
  results.hidden = true;
  for (const id of ['summary', 'counts', 'calendar-summary', 'rows', 'range', 'export-status']) byId(id).replaceChildren();
  message('status');
  submit.disabled = false;
}

function refreshCalendar() {
  exportVersion += 1;
  message('export-status');
  if (!result) return;
  const leads = leadChoices.filter((option) => option.checked).map((option) => Number(option.value));
  events = calendarEvents(result, leads);
  const expiries = events.filter((event) => event.lead === 0).length;
  const reminders = events.length - expiries;
  byId('calendar-summary').textContent = events.length
    ? `Calendar: ${expiries} expiry ${expiries === 1 ? 'event' : 'events'} and ${reminders} reminder ${reminders === 1 ? 'event' : 'events'} on or after ${result.asOf}. The status filter affects the table only.`
    : 'No calendar events to export. Only valid expiry dates and selected reminder dates on or after the review date are included.';
  calendarButton.disabled = events.length === 0;
}

function renderTable() {
  const visible = filter.value === 'all' ? result.rows : result.rows.filter((row) => row.status === filter.value);
  const start = page * PAGE_SIZE;
  const rows = visible.slice(start, start + PAGE_SIZE).map((row) => {
    const tr = node('tr');
    const vendor = node('td');
    vendor.append(node('strong', row.vendor || '—'));
    const scope = [row.site, row.coverage].filter(Boolean).join(' · ');
    if (scope) vendor.append(node('span', scope, 'scope'));
    const status = node('td');
    const { title, action } = STATUSES[row.status];
    status.append(node('span', title, `badge tone-${row.status}`), node('span', action, 'row-detail'));
    if (row.issue) status.append(node('span', row.issue, 'row-detail'));
    tr.append(node('td', row.line), vendor, node('td', row.expiry || '—'), node('td', row.days ?? '—'), status);
    return tr;
  });
  if (!rows.length) {
    const empty = node('tr');
    const cell = node('td', 'No rows in this status.');
    cell.colSpan = 5;
    empty.append(cell);
    rows.push(empty);
  }
  byId('rows').replaceChildren(...rows);
  previous.disabled = page === 0;
  next.disabled = start + PAGE_SIZE >= visible.length;
  byId('range').textContent = visible.length ? `${start + 1}–${Math.min(start + PAGE_SIZE, visible.length)} of ${visible.length}` : '0 rows';
}

function review(asOf = localToday()) {
  invalidateInput();
  try {
    result = analyze(csv.value, asOf);
  } catch (error) {
    message('status', error.message, true);
    return;
  }
  const { rows, ignored } = result;
  const metrics = Object.entries(STATUSES).map(([key, { title }]) => {
    const metric = node('div', undefined, `metric tone-${key}`);
    metric.append(node('strong', rows.filter((row) => row.status === key).length), node('span', title));
    return metric;
  });
  byId('counts').replaceChildren(...metrics);
  const extra = ignored ? ` ${ignored} extra ${ignored === 1 ? 'column ignored.' : 'columns ignored.'}` : '';
  byId('summary').textContent = `${rows.length.toLocaleString()} ${rows.length === 1 ? 'row' : 'rows'} reviewed as of ${asOf} (device date).${extra}`;
  page = 0;
  filter.value = 'all';
  renderTable();
  refreshCalendar();
  results.hidden = false;
  byId('queue-title').focus();
}

function download(content, type, filename) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = node('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

for (const [key, { title }] of Object.entries(STATUSES)) {
  const option = node('option', title);
  option.value = key;
  filter.append(option);
}
submit.disabled = false;

form.addEventListener('submit', (event) => {
  event.preventDefault();
  review();
});
csv.addEventListener('input', () => {
  file.value = '';
  invalidateInput();
});
file.addEventListener('change', async () => {
  const chosen = file.files[0];
  if (!chosen) return;
  csv.value = '';
  invalidateInput();
  const version = inputVersion;
  if (chosen.size > MAX_BYTES) {
    file.value = '';
    message('status', 'CSV exceeds the 1 MiB limit.', true);
    return;
  }
  submit.disabled = true;
  try {
    const buffer = await chosen.arrayBuffer();
    if (version !== inputVersion) return;
    csv.value = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    message('status', 'CSV loaded. Select Analyze expiries to review it.');
  } catch {
    if (version !== inputVersion) return;
    file.value = '';
    message('status', 'Could not read the file. Save it as a UTF-8 CSV and try again.', true);
  } finally {
    if (version === inputVersion) submit.disabled = false;
  }
});
byId('sample').addEventListener('click', () => {
  const asOf = localToday();
  file.value = '';
  csv.value = sampleCSV(asOf);
  review(asOf);
});
byId('clear').addEventListener('click', () => {
  form.reset();
  invalidateInput();
  csv.focus();
});
for (const choice of leadChoices) choice.addEventListener('change', refreshCalendar);
filter.addEventListener('change', () => {
  page = 0;
  renderTable();
});
previous.addEventListener('click', () => {
  page -= 1;
  renderTable();
});
next.addEventListener('click', () => {
  page += 1;
  renderTable();
});
byId('download-review').addEventListener('click', () => {
  download(reviewCSV(result), 'text/csv;charset=utf-8', `coi-review-${result.asOf}.csv`);
  message('export-status', 'Review CSV downloaded with all rows and next steps.');
});
calendarButton.addEventListener('click', async () => {
  const version = exportVersion;
  const filename = `coi-calendar-${result.asOf}.ics`;
  calendarButton.disabled = true;
  message('export-status', 'Preparing calendar…');
  try {
    const content = await makeCalendar(events);
    if (version !== exportVersion) return;
    download(content, 'text/calendar;charset=utf-8', filename);
    message('export-status', 'Calendar file downloaded. Import it into your dedicated calendar.');
  } catch (error) {
    if (version === exportVersion) message('export-status', error.message, true);
  } finally {
    if (version === exportVersion) calendarButton.disabled = false;
  }
});
