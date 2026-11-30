import {transform} from './core.mjs';

const by = id => document.getElementById(id);
const options = {
  email: ['Keeps fenced code blocks as written. Converts common headings, bullets, emphasis and web links; it is not a full Markdown renderer.',
    '# Project update\n\n- **Complete:** first draft\n- Next: [check the notes](https://example.com/notes)\n\n```text\nLeave **literal** code alone.\n```'],
  lines: ['Trims each line, drops empty lines and removes exact duplicates while keeping the original order.', '  Send the draft   \nBook the room\nSend the draft\n\n  Ask about Friday  '],
  markdown: ['Copy a rectangular selection from Excel or Sheets. The first row becomes the header.', 'Task\tOwner\nDraft | review\tAlex\nSend update\tJordan'],
  csv: ['Copy a rectangular selection from Excel or Sheets. Formula-like text is prefixed so spreadsheet apps treat it as text.', 'Task\tStatus\nDraft\tReady\nFollow-up\tWaiting'],
};
const mode = by('mode');
const source = by('source');
const result = by('result');
const copy = by('copy-paste');
const notify = message => {by('paste-status').textContent = message;};

function clearResult() {result.value = ''; copy.disabled = true; notify('');}
function process() {
  clearResult();
  try {result.value = transform(source.value, mode.value); copy.disabled = false; notify('Result ready to copy.');}
  catch (error) {notify(error.message);}
}
function hint() {by('hint').textContent = options[mode.value][0];}

mode.addEventListener('change', () => {hint(); clearResult();});
source.addEventListener('input', clearResult);
source.addEventListener('keydown', event => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    by('clean').requestSubmit();
  }
});
by('example').addEventListener('click', () => {source.value = options[mode.value][1]; process();});
by('clear').addEventListener('click', () => {source.value = ''; clearResult(); source.focus();});
by('clean').addEventListener('submit', event => {event.preventDefault(); process();});
copy.addEventListener('click', async () => {
  try {await navigator.clipboard.writeText(result.value); notify('Result copied.');}
  catch {result.select(); notify('Clipboard unavailable. Press Ctrl+C or Command+C to copy.');}
});
hint();
