import {analyze, encodeCSV, metricDisplay, tools} from './data.mjs';

const byId = id => document.getElementById(id);
const form = document.querySelector('form');
const input = byId('input');
const file = byId('file');
const option = byId('option');
const status = byId('status');
const results = byId('results');
let mode;
let result;
let inputVersion = 0;

function message(text, error = false) {
  status.textContent = text;
  status.toggleAttribute('data-error', error);
}

function invalidate(text = '') {
  inputVersion++;
  result = null;
  results.hidden = true;
  byId('rows').replaceChildren();
  byId('metrics').replaceChildren();
  message(text);
}

function switchTool() {
  const hash = location.hash.slice(1);
  const next = Object.hasOwn(tools, hash) ? hash : 'seats';
  if (next === mode) return;
  mode = next;
  const tool = tools[mode];
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${mode}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  byId('tool-title').textContent = tool.name;
  byId('tool-detail').textContent = tool.detail;
  byId('tool-assumptions').textContent = tool.assumptions;
  byId('headers').textContent = tool.headers.join(', ');
  byId('option-label').hidden = !tool.option;
  option.required = Boolean(tool.option);
  option.disabled = !tool.option;
  if (tool.option) {
    byId('option-text').textContent = tool.option.label;
    option.value = tool.option.initial;
    option.max = tool.option.max;
  }
  input.value = '';
  file.value = '';
  invalidate();
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function showResult() {
  const {columns} = tools[mode];
  byId('metrics').replaceChildren(...Object.entries(result.metrics).map(([key, value]) => {
    const item = document.createElement('div');
    const format = key.endsWith('_usd') ? 'usd' : key.endsWith('_pct') ? 'pct' : undefined;
    const title = key.replace(/_(usd|pct)$/, '').replaceAll('_', ' ');
    item.append(element('dt', title[0].toUpperCase() + title.slice(1)), element('dd', metricDisplay(value, format)));
    return item;
  }));
  byId('columns').replaceChildren(...columns.map(column => {
    const cell = element('th', column.name);
    cell.scope = 'col';
    return cell;
  }));
  byId('rows').replaceChildren(...result.rows.slice(0, 100).map(row => {
    const line = document.createElement('tr');
    row.forEach((value, i) => line.append(element('td', typeof value === 'string' ? value : metricDisplay(value, columns[i].format))));
    return line;
  }));
  results.hidden = false;
  message(result.rows.length > 100 ? `Showing 100 of ${result.rows.length} results. Download the review CSV for all rows.` : `Analyzed ${result.rows.length} review rows.`);
}

function download(suffix, content, type) {
  const url = URL.createObjectURL(new Blob([content], {type}));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${mode}-${suffix}`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

form.addEventListener('submit', event => {
  event.preventDefault();
  invalidate();
  try {
    result = analyze(mode, input.value, option.valueAsNumber);
    showResult();
  } catch (error) {
    message(error.message, true);
  }
});

file.addEventListener('change', async () => {
  const selected = file.files[0];
  if (!selected) return;
  input.value = '';
  invalidate('Reading CSV…');
  const version = inputVersion;
  try {
    if (selected.size > 2_000_000) throw Error('Use a smaller CSV (maximum 2 MB).');
    const text = await selected.text();
    if (version !== inputVersion) return;
    input.value = text;
    message('CSV loaded. Select Analyze to run the check.');
  } catch (error) {
    if (version === inputVersion) {
      input.value = '';
      message(error.message, true);
    }
  }
});

input.addEventListener('input', () => { file.value = ''; invalidate(); });
option.addEventListener('input', () => invalidate());
byId('sample').addEventListener('click', () => {
  file.value = '';
  input.value = encodeCSV([tools[mode].headers, ...tools[mode].sample]);
  invalidate('Fictional example loaded. Select Analyze to run the check.');
});
byId('clear').addEventListener('click', () => { input.value = ''; file.value = ''; invalidate(); input.focus(); });
byId('template').addEventListener('click', () => download('template.csv', encodeCSV([tools[mode].headers]), 'text/csv;charset=utf-8'));
byId('export').addEventListener('click', () => {
  if (!result) return;
  const rows = result.rows.map(row => row.map(value => value ?? ''));
  download('review.csv', '\uFEFF' + encodeCSV([tools[mode].columns.map(column => column.name), ...rows]), 'text/csv;charset=utf-8');
});
byId('aggregate').addEventListener('click', () => {
  if (result) download('aggregate.json', JSON.stringify({version: 1, tool: mode, metrics: result.metrics}, null, 2), 'application/json');
});
window.addEventListener('hashchange', switchTool);
switchTool();
