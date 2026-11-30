import assert from 'node:assert/strict';
import test from 'node:test';
import {groups, handoff, mergeTasks, nextDay, transform, validDay, validatedTasks} from './docs/staif-desk/core.mjs';

const task = (id, showOn, done = null, changed = 1) => ({id: `${String(id).padStart(8, '0')}-0000-4000-8000-000000000000`, text: `Item ${id}`, showOn, done, changed});

test('open tasks become due on their local day and carry forward until complete', () => {
  const overdue = task(1, '2026-11-29');
  const later = task(2, '2026-12-01');
  const done = task(3, '2026-11-29', '2026-11-30');
  assert.deepEqual(groups([overdue, later, done], '2026-11-30'), {today: [overdue], later: [later], done: [done]});
  assert.deepEqual(groups([overdue, later, done], '2026-12-01'), {today: [overdue, later], later: [], done: []});
  assert.match(handoff([overdue, later, done], '2026-11-30'), /Scheduled for later\n- 2026-12-01 — Item 2$/u);
  assert.equal(nextDay(new Date(2026, 11, 31, 23, 55)), '2027-01-01');
  assert.equal(validDay('2026-02-29'), false);
});

test('validated backup merge preserves newer edits and rejects duplicate IDs', () => {
  const original = task(1, '2026-11-29', null, 2);
  const incoming = task(1, '2026-11-29', '2026-11-30', 4);
  assert.deepEqual(mergeTasks([original], validatedTasks({version: 1, tasks: [incoming]})), [incoming]);
  assert.deepEqual(mergeTasks([incoming], [original]), [incoming]);
  assert.throws(() => validatedTasks({version: 1, tasks: [original, incoming]}), /duplicate/iu);
});

test('paste cleaner handles quoted spreadsheet rows, formula-like cells and malformed input', () => {
  const raw = 'Task\tAmount\r\n"A | B\r\nnext"\t-12.5\r\n=SUM(A1)\t"C ""D"""';
  assert.match(transform(raw, 'markdown'), /A \\\| B<br>next/u);
  assert.match(transform(raw, 'csv'), /"-12\.5"\r\n"'=SUM\(A1\)","C ""D"""/u);
  assert.throws(() => transform('A\tB\nC', 'csv'), /different numbers/iu);
  assert.throws(() => transform('A\t"B', 'csv'), /not closed/iu);
});

test('email cleanup keeps fenced code and inline literals and dedupe preserves order', () => {
  assert.equal(transform('# Update\n- **Done**: [notes](https://example.com)\n\n```text\n- **literal**\n```\n`**literal**`', 'email'),
    'Update\n• Done: notes (https://example.com)\n\n```text\n- **literal**\n```\n`**literal**`');
  assert.equal(transform(' b \n a \n b \n A \n\n', 'lines'), 'b\na\nA');
});
