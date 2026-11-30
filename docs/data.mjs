const MAX_ROWS = 10000;

export function parseCSV(text, headers) {
  if (text.length > 2_000_000) throw Error('Use a smaller CSV (maximum 2 MB).');
  const rows = [];
  let row = [];
  let cell = '';
  let state = 'plain';
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') + '\n';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (state === 'quoted') {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else state = 'closed';
      continue;
    }
    if (char === ',' || char === '\n') {
      row.push(cell.trim());
      cell = '';
      state = 'plain';
      if (char === '\n') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
        if (rows.length > MAX_ROWS + 1) throw Error(`Maximum ${MAX_ROWS} data rows.`);
      }
      continue;
    }
    if (state === 'closed') {
      if (/\s/.test(char)) continue;
      throw Error('Unexpected text after a closing CSV quote.');
    }
    if (char === '"') {
      if (cell) throw Error('A CSV quoted field must start with a quote.');
      state = 'quoted';
    } else cell += char;
  }
  if (state === 'quoted') throw Error('Unclosed CSV quote.');
  const columns = rows.shift();
  if (!columns || new Set(columns).size !== columns.length || headers.some(name => !columns.includes(name))) {
    throw Error(`Use a unique header for each required column: ${headers.join(', ')}.`);
  }
  if (!rows.length) throw Error('Add at least one data row below the header.');
  return rows.map((cells, index) => {
    if (cells.length !== columns.length) throw Error(`Data row ${index + 1}: wrong number of columns.`);
    return Object.fromEntries(columns.map((name, i) => [name, cells[i]]));
  });
}

export function encodeCSV(rows) {
  return rows.map(row => row.map(value => {
    let text = String(value);
    // Keep imported labels inert in spreadsheet software; actual numeric values stay numeric.
    if (typeof value === 'string' && /^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
    return `"${text.replaceAll('"', '""')}"`;
  }).join(',')).join('\r\n') + '\r\n';
}

function numeric(row, key, index, decimals = true) {
  const value = row[key];
  const pattern = decimals ? /^\d{1,8}(?:\.\d{1,2})?$/ : /^\d{1,8}$/;
  if (!pattern.test(value)) throw Error(`Data row ${index + 1}: ${key} requires a nonnegative ${decimals ? 'number with up to 2 decimals' : 'whole number'}.`);
  return Number(value);
}

function label(row, key, index) {
  if (!row[key] || row[key].length > 160) throw Error(`Data row ${index + 1}: ${key} must have 1–160 characters.`);
  return row[key];
}

function unique(seen, key, index) {
  if (seen.has(key)) throw Error(`Data row ${index + 1}: duplicate name or subscription period.`);
  seen.add(key);
}

const cents = v => Math.round(v * 100);
const usd = c => c / 100;
const rate = v => Math.round(v * 100) / 100;
const money = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'});
const count = new Intl.NumberFormat('en-US');
const column = (name, format) => ({name, format});

export function metricDisplay(value, type) {
  if (value === null) return '—';
  if (type === 'usd') return money.format(value);
  return count.format(value) + (type === 'pct' ? '%' : '');
}

export const tools = {
  seats: {
    name: 'Seat Sweep',
    detail: 'Find paid seats with nobody assigned, and see an upper-bound monthly savings estimate by subscription.',
    assumptions: 'One line per subscription (use separate names for plans at different prices). Convert annual pricing to monthly per-seat USD. Excludes assigned-but-idle seats, minimum commitments and noncancelable contracts.',
    headers: ['subscription', 'paid_seats', 'assigned_seats', 'monthly_usd_per_seat'],
    columns: [column('Subscription'), column('Paid seats'), column('Assigned seats'), column('Unassigned seats'), column('Potential monthly USD', 'usd'), column('Check')],
    sample: [['Design Cloud', 20, 13, 22], ['Support Inbox', 12, 12, 15], ['Office tools', 8, 10, 9.5]],
    analyze(rows) {
      const seen = new Set();
      let totalCents = 0;
      let unassigned = 0;
      let mismatches = 0;
      const output = rows.map((row, i) => {
        const name = label(row, 'subscription', i);
        unique(seen, name.toLowerCase(), i);
        const paid = numeric(row, 'paid_seats', i, false);
        const assigned = numeric(row, 'assigned_seats', i, false);
        const price = numeric(row, 'monthly_usd_per_seat', i);
        // Keep cent arithmetic within the safe integer range, even with 10,000 rows.
        if (paid > 10000 || assigned > 10000 || price > 10000) throw Error(`Data row ${i + 1}: seat counts and price must be at most 10,000.`);
        if (assigned > paid) mismatches++;
        const extra = Math.max(0, paid - assigned);
        const cost = extra * cents(price);
        totalCents += cost;
        unassigned += extra;
        return [name, paid, assigned, extra, usd(cost), assigned > paid ? 'Assigned exceeds paid' : extra ? 'Check cancellation terms' : 'No unassigned seats'];
      }).sort((a, b) => b[4] - a[4]);
      return {rows: output, metrics: {subscriptions: rows.length, unassigned_seats: unassigned,
        potential_monthly_usd: usd(totalCents), count_mismatches: mismatches}};
    },
  },
  margin: {
    name: 'Retainer Margin',
    detail: 'Rank retainers by gross margin and estimate the minimum price needed for your target.',
    assumptions: 'Use one row per retainer over a comparable month, net of tax. Include loaded labor and other direct costs; do not include those costs twice. Margin excludes overhead and is undefined for zero revenue. Totals reflect actual revenue and costs entered.',
    headers: ['retainer', 'monthly_revenue_usd', 'monthly_hours', 'loaded_usd_per_hour', 'other_direct_usd'],
    option: {label: 'Target gross margin (%)', initial: 40, max: 95},
    columns: [column('Retainer'), column('Revenue USD', 'usd'), column('Direct cost USD', 'usd'), column('Contribution USD', 'usd'), column('Margin %', 'pct'), column('Target price USD', 'usd'), column('Price increase USD', 'usd')],
    sample: [['Website care', 1400, 7.5, 65, 75], ['Content operations', 2200, 34, 60, 200], ['Onboarding month', 0, 10, 50, 0]],
    analyze(rows, target) {
      const seen = new Set();
      const basisPoints = cents(target);
      let totalRevenue = 0;
      let totalCost = 0;
      let below = 0;
      let zeroRevenue = 0;
      const output = rows.map((row, i) => {
        const name = label(row, 'retainer', i);
        unique(seen, name.toLowerCase(), i);
        const revenue = cents(numeric(row, 'monthly_revenue_usd', i));
        const hours = numeric(row, 'monthly_hours', i);
        const hourly = numeric(row, 'loaded_usd_per_hour', i);
        const other = cents(numeric(row, 'other_direct_usd', i));
        if (hours > 10000 || hourly > 10000) throw Error(`Data row ${i + 1}: hours and hourly rate must be at most 10,000.`);
        const labor = Math.floor((cents(hours) * cents(hourly) + 50) / 100);
        const cost = labor + other;
        const targetCents = Math.ceil(cost * 10000 / (10000 - basisPoints));
        const margin = revenue ? rate((revenue - cost) * 100 / revenue) : null;
        const increase = Math.max(0, targetCents - revenue);
        if (!revenue) zeroRevenue++;
        else if (increase) below++;
        totalRevenue += revenue;
        totalCost += cost;
        return [name, usd(revenue), usd(cost), usd(revenue - cost), margin, usd(targetCents), usd(increase)];
      }).sort((a, b) => b[6] - a[6]);
      return {rows: output, metrics: {retainers: rows.length, below_target: below, zero_revenue: zeroRevenue,
        gross_contribution_usd: usd(totalRevenue - totalCost), gross_margin_pct: totalRevenue ? rate((totalRevenue - totalCost) * 100 / totalRevenue) : null}};
    },
  },
  drift: {
    name: 'Recurring Charge Drift',
    detail: 'Compare the latest two months per subscription and flag increases at or above your threshold.',
    assumptions: 'Use one comparable monthly total per subscription and billing month. Aggregate split payments first and exclude taxes, refunds and true-ups consistently. Annual charges and skipped months are not recurring comparisons.',
    headers: ['subscription', 'billing_month', 'total_usd'],
    option: {label: 'Minimum increase (%)', initial: 5, max: 100},
    columns: [column('Subscription'), column('Prior month'), column('Latest month'), column('Prior USD', 'usd'), column('Latest USD', 'usd'), column('Change USD', 'usd'), column('Change %', 'pct'), column('Status')],
    sample: [['Helpdesk', '2026-09', 120], ['Helpdesk', '2026-10', 141], ['Storage', '2026-09', 50], ['Storage', '2026-10', 48], ['Accounting', '2026-10', 85]],
    analyze(rows, threshold) {
      const seen = new Set();
      const grouped = new Map();
      let flagged = 0;
      let increase = 0;
      let incomparable = 0;
      rows.forEach((row, i) => {
        const name = label(row, 'subscription', i);
        const month = row.billing_month;
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month.startsWith('0000-')) throw Error(`Data row ${i + 1}: billing_month must be YYYY-MM.`);
        const key = name.toLowerCase();
        unique(seen, `${key}\0${month}`, i);
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push({name, month, amount: cents(numeric(row, 'total_usd', i))});
      });
      const monthIndex = month => Number(month.slice(0, 4)) * 12 + Number(month.slice(5));
      const output = Array.from(grouped.values(), history => {
        const [latest, prior] = history.sort((a, b) => b.month.localeCompare(a.month));
        const adjacent = prior && monthIndex(latest.month) - monthIndex(prior.month) === 1;
        const change = adjacent ? latest.amount - prior.amount : null;
        const pct = adjacent && prior.amount ? change * 100 / prior.amount : null;
        let status = 'Below threshold';
        if (pct === null) {
          incomparable++;
          status = !prior ? 'One month only' : !adjacent ? 'Missing preceding month' : 'Zero baseline';
        } else if (change > 0 && change * 10000 >= prior.amount * cents(threshold)) {
          flagged++;
          increase += change;
          status = 'Review increase';
        }
        return [latest.name, prior?.month ?? '', latest.month, prior ? usd(prior.amount) : null,
          usd(latest.amount), change === null ? null : usd(change), pct === null ? null : rate(pct), status];
      }).sort((a, b) => Number(b[7] === 'Review increase') - Number(a[7] === 'Review increase') || (b[5] ?? 0) - (a[5] ?? 0));
      return {rows: output, metrics: {subscriptions: grouped.size, flagged_increases: flagged,
        flagged_increase_usd: usd(increase), incomparable_subscriptions: incomparable}};
    },
  },
};

export function analyze(mode, text, option) {
  const tool = tools[mode];
  if (tool.option && (!Number.isFinite(option) || option < 0 || option > tool.option.max || Math.abs(cents(option) - option * 100) > 1e-8)) {
    throw Error(`Enter a percentage from 0 to ${tool.option.max}, with at most two decimals.`);
  }
  return tool.analyze(parseCSV(text, tool.headers), option);
}
