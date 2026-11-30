import {
  MAX_BYTES, STRIPE_COLUMNS, BANK_COLUMNS, bankWorksheet,
  categoryCsv, formatAmount, reconcile, summaryCsv,
} from './reconcile.mjs';

const sampleStripe = [
  STRIPE_COLUMNS.join(',') + ',description',
  'po_demo_001,2026-03-31 16:00:00,txn_demo_001,charge,usd,250.00,7.85,242.15,"Order 101, paid"',
  'po_demo_001,2026-03-31 16:00:00,txn_demo_002,refund,usd,-25.00,0.00,-25.00,Partial refund',
  'po_demo_002,2026-04-02 16:00:00,txn_demo_003,charge,usd,150.00,4.65,145.35,Order 102',
  'po_demo_003,2026-04-03 16:00:00,txn_demo_004,charge,usd,90.00,2.91,87.09,Order 103',
].join('\r\n') + '\r\n';

const sampleBank = [
  BANK_COLUMNS.join(','),
  'po_demo_001,2026-04-01,USD,217.15,ST-DEMO-001',
  'po_demo_002,2026-04-03,USD,145.00,ST-DEMO-002',
  'po_demo_003,,USD,,',
].join('\r\n') + '\r\n';

const byId = (id) => document.getElementById(id);
const fields = [
  { input: byId('stripe-file'), label: 'Stripe CSV', message: byId('stripe-selection'), source: null },
  { input: byId('bank-file'), label: 'Bank CSV', message: byId('bank-selection'), source: null },
];
const results = byId('results');
const breakdown = byId('breakdown');
const error = byId('error');
const progress = byId('progress');
const pageSize = 25;
let current = null;
let page = 0;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function setSource(field, source) {
  field.source = source;
  field.message.textContent = source?.name ?? '';
  if (field === fields[1]) byId('remove-bank').hidden = !source;
}

function invalidate(message = '') {
  current = null;
  results.hidden = true;
  breakdown.hidden = true;
  for (const id of ['payout-rows', 'category-rows', 'metrics', 'breakdown-note', 'results-mode', 'page-summary']) {
    byId(id).replaceChildren();
  }
  error.textContent = '';
  error.hidden = true;
  progress.textContent = message;
}

async function readSource({ source, label }) {
  if (!source) return null;
  if (typeof source.text === 'string') return source.text;
  if (source.size > MAX_BYTES) throw new Error(`${label}: exceeds 10 MiB. Export a smaller date range with complete payout batches.`);
  const bytes = await source.arrayBuffer().catch(() => { throw new Error(`${label}: couldn’t read the file. Select it again and retry.`); });
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`${label}: save the file as UTF-8 CSV and try again.`);
  }
}

function amount(value, currency) {
  return value == null ? '—' : `${formatAmount(value)}${currency ? ` ${currency}` : ''}`;
}

function showCategories(stripe) {
  byId('breakdown-note').textContent = `${stripe.id} · ${stripe.currency} · ${stripe.effectiveAt}`;
  const entries = Array.from(stripe.categories).sort(([a], [b]) => a.localeCompare(b));
  const rows = entries.slice(0, 100).map(([name, { count, gross, fee, net }]) => {
    const row = element('tr');
    const heading = element('th', name);
    heading.scope = 'row';
    row.append(heading, ...[count, amount(gross), amount(fee), amount(net)].map((value) => element('td', value, 'numeric')));
    return row;
  });
  if (entries.length > rows.length) byId('breakdown-note').append(' · Showing the first 100 categories. Download category totals for the full list.');
  byId('category-rows').replaceChildren(...rows);
  breakdown.hidden = false;
  byId('breakdown-title').focus();
}

function renderPage() {
  const first = page * pageSize;
  const rows = current.rows.slice(first, first + pageSize).map(({ id, stripe, bank, status, difference }) => {
    const row = element('tr');
    const identity = element('th', undefined, 'identity');
    identity.scope = 'row';
    const tone = status === 'Tied out' ? 'good' : status === 'Stripe only' ? 'neutral' : 'review';
    identity.append(element('code', id), element('span', status, `badge ${tone}`));
    const categoryCell = element('td', '—');
    if (stripe) {
      const detail = element('button', 'View', 'link-button');
      detail.type = 'button';
      detail.setAttribute('aria-label', `View categories for ${id}`);
      detail.addEventListener('click', () => showCategories(stripe));
      categoryCell.replaceChildren(detail);
    }
    row.append(
      identity, element('td', stripe?.effectiveAt.slice(0, 10) ?? '—'),
      element('td', amount(stripe?.gross), 'numeric'), element('td', amount(stripe?.fee), 'numeric'),
      element('td', amount(stripe?.net, stripe?.currency), 'numeric'), element('td', bank?.date ?? '—'),
      element('td', amount(bank?.amount, bank?.currency), 'numeric'),
      element('td', amount(difference), 'numeric'), categoryCell,
    );
    return row;
  });
  byId('payout-rows').replaceChildren(...rows);
  const last = first + rows.length;
  byId('pagination').hidden = current.rows.length <= pageSize;
  byId('previous').disabled = page === 0;
  byId('next').disabled = last >= current.rows.length;
  byId('page-summary').textContent = `Rows ${first + 1}–${last} of ${current.rows.length.toLocaleString('en-US')}`;
}

function render(result) {
  current = result;
  page = 0;
  const { rows, payouts, transactionCount, bankCount, bankProvided } = result;
  const tied = rows.filter(({ status }) => status === 'Tied out').length;
  byId('results-mode').textContent = bankProvided
    ? 'Check exceptions first. Confirm the bank references and dates against your statement before filing the workpaper.'
    : 'Stripe-only view. Download the bank worksheet, enter posted deposits, and run again to check the tie-out.';
  const stats = [['Stripe payouts', payouts.size], ['Stripe transactions', transactionCount]];
  if (bankProvided) stats.push(['Bank entries', bankCount], ['Tied out', tied], ['Needs review', rows.length - tied]);
  byId('metrics').replaceChildren(...stats.map(([label, count]) => {
    const metric = element('div');
    metric.append(element('dt', label), element('dd', count.toLocaleString('en-US')));
    return metric;
  }));
  renderPage();
  results.hidden = false;
  progress.textContent = bankProvided ? `${tied} tied out; ${rows.length - tied} need review.` : `${payouts.size} Stripe payouts ready for review.`;
}

async function run() {
  invalidate();
  const controls = [...fields.map(({ input }) => input), byId('run'), byId('example'), byId('clear'), byId('remove-bank')];
  controls.forEach((control) => { control.disabled = true; });
  progress.textContent = 'Reading files in this tab.';
  let success = false;
  try {
    if (!fields[0].source) throw new Error('Choose a Stripe itemized CSV, or try the sample data.');
    const [stripeCsv, bankCsv] = await Promise.all(fields.map(readSource));
    render(reconcile(stripeCsv, bankCsv));
    success = true;
  } catch (issue) {
    invalidate();
    error.textContent = issue.message;
    error.hidden = false;
  } finally {
    controls.forEach((control) => { control.disabled = false; });
  }
  if (success) byId('results-title').focus();
}

function download(filename, contents) {
  const url = URL.createObjectURL(new Blob(['\uFEFF', contents], { type: 'text/csv;charset=utf-8' }));
  const link = element('a');
  link.download = filename;
  link.href = url;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

for (const field of fields) {
  field.input.addEventListener('change', () => {
    setSource(field, field.input.files[0] ?? null);
    invalidate('File selection updated. Run the tie-out again.');
  });
}
byId('inputs').addEventListener('submit', (event) => {
  event.preventDefault();
  run();
});
byId('example').addEventListener('click', () => {
  byId('inputs').reset();
  setSource(fields[0], { name: 'Sample Stripe data loaded', text: sampleStripe });
  setSource(fields[1], { name: 'Sample bank data loaded', text: sampleBank });
  run();
});
byId('clear').addEventListener('click', () => {
  byId('inputs').reset();
  fields.forEach((field) => setSource(field, null));
  invalidate('Workspace cleared.');
});
byId('remove-bank').addEventListener('click', () => {
  fields[1].input.value = '';
  setSource(fields[1], null);
  invalidate('Bank evidence removed. Run the tie-out to see Stripe-only results.');
  fields[1].input.focus();
});
byId('previous').addEventListener('click', () => { page -= 1; renderPage(); });
byId('next').addEventListener('click', () => { page += 1; renderPage(); });
byId('stripe-sample').addEventListener('click', () => download('sample-stripe-payouts.csv', sampleStripe));
byId('bank-sample').addEventListener('click', () => download('sample-bank-evidence.csv', sampleBank));
byId('bank-template').addEventListener('click', () => download('bank-evidence-template.csv', bankWorksheet()));
byId('summary-export').addEventListener('click', () => download('stripe-payout-review.csv', summaryCsv(current.rows)));
byId('category-export').addEventListener('click', () => download('stripe-payout-categories.csv', categoryCsv(current.payouts)));
byId('worksheet-export').addEventListener('click', () => download('stripe-bank-worksheet.csv', bankWorksheet(current.payouts)));
