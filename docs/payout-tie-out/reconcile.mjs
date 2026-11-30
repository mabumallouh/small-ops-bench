export const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_ROWS = 50_000;
export const STRIPE_COLUMNS = [
  'automatic_payout_id', 'automatic_payout_effective_at', 'balance_transaction_id',
  'reporting_category', 'currency', 'gross', 'fee', 'net',
];
export const BANK_COLUMNS = ['payout_id', 'bank_date', 'currency', 'amount', 'reference'];

const amountScale = 1_000_000n;
const statuses = {
  'Currency mismatch': 0, 'Amount differs': 1, 'Bank only': 2,
  'No bank entry': 3, 'Stripe only': 4, 'Tied out': 5,
};

function parseCsv(text, label) {
  const rows = [];
  let line = 1;
  let startLine = 1;
  let row = [];
  let value = '';
  let state = 'start';
  const fail = (message) => { throw new Error(`${label}, line ${line}: ${message}`); };

  function finishField() {
    row.push(value);
    value = '';
    state = 'start';
  }

  function finishRow() {
    finishField();
    if (row.length !== 1 || row[0].trim()) {
      if (rows.length === MAX_ROWS + 1) fail(`Limit: ${MAX_ROWS.toLocaleString('en-US')} data rows per CSV.`);
      rows.push({ line: startLine, row });
    }
    row = [];
  }

  text = text.replace(/^\uFEFF/, '');
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '\0') fail('Use a UTF-8, comma-separated CSV.');
    const newline = character === '\r' || character === '\n';
    if (state === 'quoted') {
      if (character === '"' && text[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (character === '"') {
        state = 'closed';
      } else {
        value += character;
        if (newline && !(character === '\r' && text[index + 1] === '\n')) line += 1;
      }
    } else if (newline) {
      finishRow();
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      line += 1;
      startLine = line;
    } else if (character === ',') {
      finishField();
    } else if (character === '"' && state === 'start') {
      state = 'quoted';
    } else {
      if (state === 'closed' || character === '"') fail('Invalid CSV quoting.');
      state = 'plain';
      value += character;
    }
  }
  if (state === 'quoted') fail('A quoted field was not closed.');
  finishRow();
  return rows;
}

function readTable(text, label, required, optional = [], rejectedHeaders = []) {
  const [header, ...records] = parseCsv(text, label);
  if (!header) throw new Error(`${label}: the file is empty.`);
  const names = header.row.map((name) => name.trim().toLowerCase());
  if (new Set(names).size !== names.length) throw new Error(`${label}: duplicate column names.`);
  if (rejectedHeaders.some((name) => names.includes(name))) {
    throw new Error(`${label}: use the Payout reconciliation section, not Failed payouts or Ending balance.`);
  }
  const missing = required.filter((name) => !names.includes(name));
  if (missing.length) throw new Error(`${label}: missing ${missing.join(', ')}.`);
  const indices = [...required, ...optional].map((name) => [name, names.indexOf(name)]);
  return records.map(({ line, row }) => {
    const fail = (message) => { throw new Error(`${label}, line ${line}: ${message}`); };
    if (row.length !== names.length) fail(`Expected ${names.length} fields; found ${row.length}.`);
    const fields = Object.fromEntries(indices.map(([name, index]) => [name, (row[index] ?? '').trim()]));
    return { fields, fail };
  });
}

function parseAmount(value, name, fail) {
  const parts = /^(-?)(\d{1,15})(?:\.(\d{1,6}))?$/.exec(value);
  if (!parts) fail(`${name} must be a plain major-unit amount (e.g. -12.34), with up to 6 decimals.`);
  const absolute = (BigInt(parts[2]) * amountScale) + BigInt((parts[3] ?? '').padEnd(6, '0'));
  return parts[1] ? -absolute : absolute;
}

export function formatAmount(amount) {
  if (amount === null) return '';
  const digits = (amount < 0n ? -amount : amount).toString().padStart(7, '0');
  const decimals = digits.slice(-6).replace(/0+$/, '').padEnd(2, '0');
  return `${amount < 0n ? '-' : ''}${digits.slice(0, -6)}.${decimals}`;
}

function currencyCode(value, fail) {
  if (!/^[a-z]{3}$/i.test(value)) fail('currency must be a three-letter code, such as USD.');
  return value.toUpperCase();
}

function checkDate(value, name, fail, timeAllowed = false) {
  const date = value.slice(0, 10);
  const time = value.slice(10);
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  const validTime = timeAllowed && /^[ T](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:\s?(?:Z|UTC|[+-](?:[01]\d|2[0-3]):?[0-5]\d))?$/.test(time);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(timestamp) ||
      new Date(timestamp).toISOString().slice(0, 10) !== date || (time && !validTime)) {
    fail(`${name} must use a valid YYYY-MM-DD ${timeAllowed ? 'date or Stripe timestamp' : 'date'}.`);
  }
}

function checkPayoutId(id, fail) {
  if (!/^po_[A-Za-z0-9_]{1,125}$/.test(id)) fail('Expected a Stripe payout ID beginning with po_.');
}

function totals() {
  return { count: 0, gross: 0n, fee: 0n, net: 0n };
}

function add(target, gross, fee, net) {
  target.count += 1;
  target.gross += gross;
  target.fee += fee;
  target.net += net;
}

function stripePayouts(text) {
  const records = readTable(text, 'Stripe CSV', STRIPE_COLUMNS, [], ['retried_payout_id', 'balance_type']);
  if (!records.length) throw new Error('Stripe CSV: no transaction rows. Export the Itemized report for a range with payouts.');
  const payouts = new Map();
  const transactions = new Set();
  for (const { fields, fail } of records) {
    const id = fields.automatic_payout_id;
    const effectiveAt = fields.automatic_payout_effective_at;
    const transaction = fields.balance_transaction_id;
    const category = fields.reporting_category.toLowerCase();
    checkPayoutId(id, fail);
    checkDate(effectiveAt, 'automatic_payout_effective_at', fail, true);
    if (!/^txn_[A-Za-z0-9_]{1,124}$/.test(transaction)) fail('Expected a balance transaction ID beginning with txn_.');
    if (transactions.has(transaction)) fail(`Duplicate balance_transaction_id: ${transaction}.`);
    transactions.add(transaction);
    if (!/^[a-z][a-z0-9_]{0,79}$/.test(category)) fail('Expected a Stripe reporting_category, such as charge or refund.');
    if (['payout', 'payout_reversal', 'payout_cancel', 'payout_failure'].includes(category)) {
      fail('Use the itemized settlement activity; this row is a payout transfer or reversal.');
    }
    const currency = currencyCode(fields.currency, fail);
    const gross = parseAmount(fields.gross, 'gross', fail);
    const fee = parseAmount(fields.fee, 'fee', fail);
    const net = parseAmount(fields.net, 'net', fail);
    if (gross - fee !== net) fail('Gross minus fee does not equal net. Check the original Stripe export.');
    if (!payouts.has(id)) payouts.set(id, { id, effectiveAt, currency, ...totals(), categories: new Map() });
    const payout = payouts.get(id);
    if (payout.currency !== currency || payout.effectiveAt !== effectiveAt) {
      fail(`Currency or Stripe effective timestamp changes within payout ${id}.`);
    }
    if (!payout.categories.has(category)) payout.categories.set(category, totals());
    add(payout, gross, fee, net);
    add(payout.categories.get(category), gross, fee, net);
  }
  return { payouts, transactionCount: records.length };
}

function bankEntries(text) {
  const entries = new Map();
  const seen = new Set();
  for (const { fields, fail } of readTable(text, 'Bank CSV', BANK_COLUMNS.slice(0, 4), ['reference'])) {
    const { payout_id: id, bank_date: date, reference } = fields;
    checkPayoutId(id, fail);
    const currency = currencyCode(fields.currency, fail);
    if (seen.has(id)) fail(`Duplicate payout_id: ${id}. Use one bank row per payout.`);
    seen.add(id);
    if (!date && !fields.amount && !reference) continue;
    checkDate(date, 'bank_date', fail);
    const amount = parseAmount(fields.amount, 'amount', fail);
    if (amount <= 0n) fail('amount must be a positive posted bank deposit.');
    if (reference.length > 200) fail('reference must be 200 characters or fewer.');
    entries.set(id, { id, date, currency, amount, reference });
  }
  return entries;
}

export function reconcile(stripeText, bankText = null) {
  const { payouts, transactionCount } = stripePayouts(stripeText);
  const entries = bankText === null ? new Map() : bankEntries(bankText);
  const rows = [];
  for (const stripe of payouts.values()) {
    const bank = entries.get(stripe.id) ?? null;
    let status = bankText === null ? 'Stripe only' : 'No bank entry';
    let difference = null;
    if (bank && stripe.currency !== bank.currency) {
      status = 'Currency mismatch';
    } else if (bank) {
      difference = bank.amount - stripe.net;
      status = difference === 0n ? 'Tied out' : 'Amount differs';
    }
    rows.push({ id: stripe.id, stripe, bank, status, difference });
  }
  for (const bank of entries.values()) {
    if (!payouts.has(bank.id)) rows.push({ id: bank.id, stripe: null, bank, status: 'Bank only', difference: null });
  }
  rows.sort((a, b) => statuses[a.status] - statuses[b.status] || a.id.localeCompare(b.id));
  return { rows, payouts, transactionCount, bankCount: entries.size, bankProvided: bankText !== null };
}

function csv(header, rows) {
  function escape(value) {
    let text = typeof value === 'bigint' ? formatAmount(value) : String(value ?? '');
    if (typeof value === 'string' && /^[\s\uFEFF]*[=+@−＝＋＠－-]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }
  return [header, ...rows].map((row) => row.map(escape).join(',')).join('\r\n') + '\r\n';
}

export function summaryCsv(rows) {
  return csv([
    'payout_id', 'status', 'stripe_effective_at', 'stripe_currency', 'stripe_rows',
    'stripe_gross', 'stripe_fee', 'stripe_net', 'bank_date', 'bank_currency',
    'bank_amount', 'bank_minus_stripe_net', 'bank_reference',
  ], rows.map(({ id, status, stripe, bank, difference }) => [
    id, status, stripe?.effectiveAt, stripe?.currency, stripe?.count,
    stripe?.gross, stripe?.fee, stripe?.net,
    bank?.date, bank?.currency, bank?.amount, difference, bank?.reference,
  ]));
}

export function categoryCsv(payouts) {
  return csv(['payout_id', 'stripe_effective_at', 'currency', 'reporting_category', 'stripe_rows', 'gross', 'fee', 'net'],
    Array.from(payouts.values()).flatMap(({ id, effectiveAt, currency, categories }) =>
      Array.from(categories, ([category, { count, gross, fee, net }]) => [
        id, effectiveAt, currency, category, count, gross, fee, net,
      ])));
}

export function bankWorksheet(payouts = null) {
  if (!payouts) return csv(BANK_COLUMNS, []);
  return csv([...BANK_COLUMNS, 'stripe_effective_at', 'stripe_net_for_reference'],
    Array.from(payouts.values(), ({ id, currency, effectiveAt, net }) => [id, '', currency, '', '', effectiveAt, net]));
}
