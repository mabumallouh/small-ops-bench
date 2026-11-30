const DAY = 86_400_000;
const encoder = new TextEncoder();
const controlCodes = /[\u0000-\u0008\u000B-\u001F\u007F]/u;
const columns = ['vendor', 'expires_on', 'site', 'coverage'];
export const MAX_BYTES = 1_048_576;
export const MAX_ROWS = 1000;
export const LEADS = [30, 14, 7];

export const STATUSES = {
  fix: { title: 'Needs fixes', action: 'Fix the source row before scheduling.' },
  past: { title: 'Date passed', action: 'Follow up now and confirm the current status.' },
  today: { title: 'Due today', action: 'Check the recorded expiry and follow up today.' },
  soon: { title: 'Due in 1–30 days', action: 'Request an updated certificate.' },
  later: { title: 'Due in 31+ days', action: 'Keep on the calendar for later review.' },
  duplicate: { title: 'Duplicate', action: 'Keep one copy in the source spreadsheet.' },
};

const iso = (day) => new Date(day * DAY).toISOString().slice(0, 10);

export function localToday(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const date = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${date}`;
}

function parseDay(value) {
  if (!/^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(value)) return null;
  const day = Date.parse(`${value}T00:00:00Z`) / DAY;
  return Number.isFinite(day) && iso(day) === value ? day : null;
}

function readCSV(text) {
  if (encoder.encode(text).length > MAX_BYTES) throw new Error('CSV exceeds the 1 MiB limit.');
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const records = [];
  let fields = [];
  let field = '';
  let mode = 'start';
  let line = 1;
  let startLine = 1;

  function finishRecord() {
    fields.push(field);
    if (fields.length > 1 || field.trim()) records.push({ fields, line: startLine });
    if (records.length > MAX_ROWS + 1) throw new Error(`Use at most ${MAX_ROWS.toLocaleString()} data rows.`);
    fields = [];
    field = '';
    mode = 'start';
    startLine = line + 1;
  }

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (mode === 'quoted') {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        mode = 'closed';
      } else {
        field += char;
      }
    } else if (char === '\n') {
      finishRecord();
    } else if (char === ',') {
      fields.push(field);
      field = '';
      mode = 'start';
    } else if (mode === 'closed') {
      throw new Error(`Unexpected character after a closing quote on line ${line}.`);
    } else if (char === '"') {
      if (mode !== 'start') throw new Error(`Unexpected quote on line ${line}. Quote the entire field.`);
      mode = 'quoted';
    } else {
      field += char;
      mode = 'plain';
    }
    if (char === '\n') line += 1;
  }
  if (mode === 'quoted') throw new Error(`Unclosed quoted field in the record starting on line ${startLine}.`);
  finishRecord();
  return records;
}

const identityPart = (text) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();

export function analyze(text, asOf = localToday()) {
  const today = parseDay(asOf);
  if (today === null) throw new Error('Check your device date; the supported years are 1900–2199.');
  const [header, ...records] = readCSV(text);
  if (!header) throw new Error('Paste or choose a CSV first.');
  const names = header.fields.map((name) => name.trim().toLowerCase());
  if (!names.includes('vendor') || !names.includes('expires_on')) {
    throw new Error('The header row must contain vendor and expires_on. Use a comma-separated UTF-8 CSV.');
  }
  if (names.includes('') || new Set(names).size !== names.length) {
    throw new Error('Column names must be nonempty and unique.');
  }
  if (!records.length) throw new Error('The CSV has headers but no data rows.');
  const positions = columns.map((column) => names.indexOf(column));
  const groups = new Map();

  const rows = records.map(({ fields, line }) => {
    const [vendor, expiry, site, coverage] = positions.map((index) => (fields[index] ?? '').trim());
    const row = { line, vendor, expiry, site, coverage, days: null, status: 'fix', issue: '' };
    if (fields.length !== names.length) {
      return { ...row, issue: `Expected ${names.length} fields; found ${fields.length}. Check commas and quotes.` };
    }
    const issue = [];
    if (!vendor) issue.push('Vendor is missing.');
    const day = parseDay(expiry);
    if (day === null) issue.push('Enter a real expiry date as YYYY-MM-DD (1900–2199).');
    if ([vendor, site, coverage].some((value) => [...value].length > 160 || controlCodes.test(value))) {
      issue.push('Vendor, site and coverage must each be at most 160 characters and contain no control codes.');
    }
    if (issue.length) return { ...row, issue: issue.join(' ') };

    const days = day - today;
    const status = days < 0 ? 'past' : days === 0 ? 'today' : days <= 30 ? 'soon' : 'later';
    const key = JSON.stringify([vendor, site, coverage].map(identityPart));
    const entry = { ...row, key, day, days, status };
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
    return entry;
  });

  for (const group of groups.values()) {
    if (new Set(group.map((row) => row.day)).size > 1) {
      for (const row of group) {
        row.status = 'fix';
        row.issue = 'Conflicting dates for this vendor, site and coverage. Keep the current row or distinguish the records.';
      }
    } else {
      for (const row of group.slice(1)) {
        row.status = 'duplicate';
        row.issue = `Same vendor, site, coverage and date as line ${group[0].line}.`;
      }
    }
  }
  const order = Object.keys(STATUSES);
  rows.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.days - b.days || a.line - b.line);
  const ignored = names.filter((name) => !columns.includes(name)).length;
  return { rows, asOf, today, ignored };
}

export function calendarEvents(result, leads) {
  const reminders = LEADS.filter((lead) => leads.includes(lead));
  const events = [];
  for (const row of result.rows) {
    if (!['today', 'soon', 'later'].includes(row.status)) continue;
    for (const lead of [0, ...reminders]) {
      const day = row.day - lead;
      if (day >= result.today) events.push({ row, lead, day });
    }
  }
  return events.sort((a, b) => a.day - b.day || a.row.line - b.row.line);
}

function icalText(value) {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[;,]/g, '\\$&').replace(/\t/g, ' ');
}

function fold(line) {
  if (encoder.encode(line).length <= 75) return line;
  let width = 0;
  let folded = '';
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (width + bytes > 75) {
      folded += '\r\n ';
      width = 1;
    }
    folded += char;
    width += bytes;
  }
  return folded;
}

const icalDay = (day) => iso(day).replace(/-/g, '');

export async function makeCalendar(events, stamp = new Date()) {
  if (!globalThis.crypto?.subtle) throw new Error('Calendar export needs HTTPS or localhost.');
  const dtstamp = stamp.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const entries = [];
  for (const { row, lead, day } of events) {
    const seed = JSON.stringify([row.key, row.expiry, lead]);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(seed)));
    const uid = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
    const subject = [row.vendor, row.site, row.coverage].filter(Boolean).join(' · ');
    const title = lead ? `Request COI renewal (${lead} days): ${subject}` : `Recorded COI expiry: ${subject}`;
    const description = `Recorded expiry: ${row.expiry}. Request or review the updated certificate. Verify coverage and cutoff separately.`;
    entries.push(
      'BEGIN:VEVENT', `UID:${uid}@renewal.small-ops-bench`, `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${icalDay(day)}`, `DTEND;VALUE=DATE:${icalDay(day + 1)}`,
      `SUMMARY:${icalText(title)}`, `DESCRIPTION:${icalText(description)}`, 'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  }
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Small Ops Bench//Renewal Calendar//EN', ...entries, 'END:VCALENDAR', '']
    .map(fold).join('\r\n');
}

function csvCell(value) {
  if (typeof value === 'number') return String(value);
  let text = String(value ?? '').replaceAll(new RegExp(controlCodes, 'gu'), '');
  // Spreadsheet importers may interpret leading operators (even after whitespace) as formulas.
  if (/^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function reviewCSV(result) {
  return '\uFEFF' + [
    ['source_line', ...columns, 'review_date', 'days_to_expiry', 'status', 'next_action', 'issue'],
    ...result.rows.map((row) => [row.line, row.vendor, row.expiry, row.site, row.coverage, result.asOf,
      row.days, STATUSES[row.status].title, STATUSES[row.status].action, row.issue]),
  ].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function sampleCSV(asOf = localToday()) {
  const today = parseDay(asOf);
  return `vendor,expires_on,site,coverage
Harbor Fire Protection,${iso(today - 5)},Juniper Court,General liability
Blue Spruce Plumbing,${asOf},Maple Row,General liability
"Marin Glass, LLC",${iso(today + 6)},Juniper Court,General liability
Orchard Elevator Service,${iso(today + 21)},Maple Row,Workers' compensation
North Loop Audio,${iso(today + 48)},Foundry Night Market,General liability
Fieldstone Catering,,Foundry Night Market,General liability
Blue Spruce Plumbing,${asOf},Maple Row,General liability`;
}
