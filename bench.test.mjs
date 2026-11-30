import assert from 'node:assert/strict';
import test from 'node:test';
import {analyze, encodeCSV, parseCSV, tools} from './docs/data.mjs';

test('CSV accepts reordered fields, quoted multiline labels and formula-safe output', () => {
  assert.deepEqual(parseCSV('\uFEFFextra,name\r\n1,"one, ""two""\r\nthree"\r\n', ['name']), [
    {extra: '1', name: 'one, "two"\nthree'},
  ]);
  assert.match(encodeCSV([[' =HYPERLINK("x")', -12.5]]), /^"' =HYPERLINK\(""x""\)","-12.5"/);
  assert.throws(() => parseCSV('name\n"missing', ['name']), /Unclosed/);
  assert.throws(() => parseCSV('name,name\nfoo,bar', ['name']), /unique header/);
  assert.throws(() => parseCSV('name,number\nfoo', ['name']), /wrong number/);
});

test('Seat Sweep flags assigned-over-paid without offsetting legitimate savings', () => {
  const {headers, sample} = tools.seats;
  const {metrics, rows} = analyze('seats', encodeCSV([headers, ...sample]));
  assert.deepEqual(metrics, {subscriptions: 3, unassigned_seats: 7, potential_monthly_usd: 154, count_mismatches: 1});
  assert.equal(rows[0][0], 'Design Cloud');
  assert.throws(() => analyze('seats', encodeCSV([headers, sample[0], ['design cloud', 1, 0, 10]])), /duplicate/);
});

test('Retainer Margin uses total revenue and cost and rounds target up', () => {
  const {headers, sample} = tools.margin;
  const {metrics, rows} = analyze('margin', encodeCSV([headers, ...sample]), 40);
  assert.deepEqual(metrics, {retainers: 3, below_target: 1, zero_revenue: 1, gross_contribution_usd: 297.5, gross_margin_pct: 8.26});
  assert.deepEqual(rows[0], ['Content operations', 2200, 2240, -40, -1.82, 3733.34, 1533.34]);
  assert.equal(rows.find(row => row[0] === 'Onboarding month')[4], null);
  assert.throws(() => analyze('margin', encodeCSV([headers, ...sample]), 100), /Enter a percentage/);
});

test('Charge Drift distinguishes exact thresholds, gaps and zero baselines', () => {
  const {headers} = tools.drift;
  const text = encodeCSV([headers, ['Desk', '2025-12', 100], ['Desk', '2026-01', 105],
    ['Gap', '2026-01', 10], ['Gap', '2026-03', 100], ['Zero', '2026-02', 0], ['Zero', '2026-03', 100]]);
  const {metrics, rows} = analyze('drift', text, 5);
  assert.deepEqual(metrics, {subscriptions: 3, flagged_increases: 1, flagged_increase_usd: 5, incomparable_subscriptions: 2});
  assert.equal(rows[0][7], 'Review increase');
  assert.equal(rows.find(row => row[0] === 'Gap')[7], 'Missing preceding month');
  assert.equal(rows.find(row => row[0] === 'Zero')[7], 'Zero baseline');
});
