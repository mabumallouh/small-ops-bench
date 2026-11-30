import assert from 'node:assert/strict';
import test from 'node:test';
import {
  STRIPE_COLUMNS, bankWorksheet, categoryCsv, formatAmount, reconcile, summaryCsv,
} from './reconcile.mjs';

const header = STRIPE_COLUMNS.join(',');
const sale = 'po_1,2026-03-31 16:00:00,txn_1,charge,usd,250.00,7.85,242.15';
const refund = 'po_1,2026-03-31 16:00:00,txn_2,refund,usd,-25,0,-25';
const bankHeader = 'payout_id,bank_date,currency,amount,reference';
const stripe = `${header}\r\n${sale}\r\n${refund}`;

test('handles quoted metadata and dates independently; sums exact category and payout amounts', () => {
  const input = `\uFEFF${header},description\r\n${sale},"Paid, incl.\r\n""tax"""\r\n${refund},refund\r\n`;
  const bank = `${bankHeader}\npo_1,2026-04-02,usd,217.150000,"Bank ref, one"\n`;
  const { rows, payouts, transactionCount } = reconcile(input, bank);
  assert.equal(transactionCount, 2);
  assert.equal(rows[0].status, 'Tied out');
  assert.equal(rows[0].difference, 0n);
  assert.equal(rows[0].bank.date, '2026-04-02');
  assert.equal(formatAmount(rows[0].stripe.net), '217.15');
  assert.match(categoryCsv(payouts), /po_1,2026-03-31 16:00:00,USD,refund,1,-25\.00,0\.00,-25\.00/);
  assert.match(summaryCsv(rows), /217\.15,2026-04-02,USD,217\.15,0\.00,"Bank ref, one"/);
});

test('sorts exceptions first and compares only same-currency amounts on the same ID', () => {
  const extraPayouts = '\npo_2,2026-04-04T15:00:00Z,txn_3,charge,jpy,20,1,19\npo_3,2026-04-05,txn_4,charge,usd,50,1,49';
  const bank = `${bankHeader}\npo_1,2026-04-04,USD,217.14,\npo_2,2026-04-04,EUR,19,\npo_4,2026-04-06,USD,49,`;
  const { rows } = reconcile(stripe + extraPayouts, bank);
  assert.deepEqual(rows.map(({ status }) => status), ['Currency mismatch', 'Amount differs', 'Bank only', 'No bank entry']);
  assert.equal(rows[0].difference, null);
  assert.equal(formatAmount(rows[1].difference), '-0.01');
});

test('distinguishes Stripe-only runs from worksheet placeholders and exports an editable bank worksheet', () => {
  const standalone = reconcile(stripe);
  assert.equal(standalone.rows[0].status, 'Stripe only');
  const worksheet = bankWorksheet(standalone.payouts);
  assert.match(worksheet, /^payout_id,bank_date,currency,amount,reference,stripe_effective_at,stripe_net_for_reference/);
  assert.match(worksheet, /po_1,,USD,,,2026-03-31 16:00:00,217\.15/);
  const result = reconcile(stripe, worksheet);
  assert.equal(result.bankCount, 0);
  assert.equal(result.rows[0].status, 'No bank entry');
  assert.equal(reconcile(stripe, worksheet.replace('po_1,,USD,,,', 'po_1,2026-04-01,USD,217.15,ABC,')).rows[0].status, 'Tied out');
});

test('rejects duplicate IDs, invalid calendar dates, faulty arithmetic, and wrong report formats', () => {
  assert.throws(() => reconcile(`${stripe}\n${sale}`), /line 4: Duplicate balance_transaction_id/);
  assert.throws(() => reconcile(stripe, `${bankHeader}\npo_1,,USD,,\npo_1,,USD,,`), /Duplicate payout_id/);
  assert.throws(() => reconcile(stripe, `${bankHeader}\npo_1,2026-02-29,USD,217.15,`), /valid YYYY-MM-DD date/);
  assert.throws(() => reconcile(stripe.replace('242.15', '242.16')), /Gross minus fee/);
  assert.throws(() => reconcile(stripe.replace('txn_1,charge', 'txn_1,payout')), /payout transfer or reversal/);
  assert.throws(() => reconcile('currency,gross,fee,net\nusd,5,0,5'), /missing automatic_payout_id/);
  assert.throws(() => reconcile(`${header},retried_payout_id\n${sale},`), /Failed payouts/);
  assert.throws(() => reconcile(`${stripe},"oops`), /quoted field was not closed/);
});

test('preserves decimal precision and protects bank reference text from spreadsheet formulas', () => {
  const small = `${header}\npo_1,2026-04-06,txn_1,adjustment,bhd,0.300001,-0.000001,0.300002`;
  const bank = `${bankHeader}\npo_1,2026-04-06,bhd,0.300002,"=HYPERLINK(""x"",""y"")"`;
  const { rows } = reconcile(small, bank);
  assert.equal(rows[0].difference, 0n);
  assert.match(summaryCsv(rows), /0\.300001,-0\.000001,0\.300002.*"'=HYPERLINK/);
});
