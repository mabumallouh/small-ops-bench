import assert from 'node:assert/strict';
import test from 'node:test';
import { analyze, calendarEvents, localToday, makeCalendar, MAX_BYTES, MAX_ROWS, reviewCSV, sampleCSV } from './renewal.mjs';

const date = '2026-03-07';
const header = 'vendor,expires_on,site,coverage';
const review = (lines) => analyze([header, ...lines].join('\r\n'), date);

test('example is date-relative and yields an actionable queue and calendar', () => {
  const result = analyze(sampleCSV(date), date);
  assert.deepEqual(result.rows.map((row) => row.status), ['fix', 'past', 'today', 'soon', 'soon', 'later', 'duplicate']);
  assert.equal(result.rows.find((row) => row.line === 4).vendor, 'Marin Glass, LLC');
  const events = calendarEvents(result, [30, 14, 7]);
  assert.equal(events.length, 9);
  assert.equal(events.filter((event) => event.lead === 0).length, 4);
  assert.equal(calendarEvents(result, []).length, 4);
});

test('spreadsheet syntax, header order, UTF-8 BOM, multiline line numbers, and column count', () => {
  const result = analyze('\uFEFF Expires_On ,other,VENDoR\r\n2026-03-08,yes,"Les ""Mûriers"",\r\nInc."\r\n\r\n2026-03-09,foo', date);
  assert.equal(result.ignored, 1);
  const [wrongWidth, valid] = result.rows;
  assert.equal(wrongWidth.line, 5);
  assert.match(wrongWidth.issue, /Expected 3 fields; found 2/);
  assert.equal(valid.line, 2);
  assert.equal(valid.vendor, 'Les "Mûriers",\nInc.');
  assert.throws(() => analyze(`${header}\n"unclosed`, date), /line 2/);
  assert.throws(() => analyze(`${header}\n"closed"oops`, date), /closing quote/);
  assert.throws(() => analyze('vendor;expires_on\nX;2026-03-08', date), /header row/);
  assert.throws(() => analyze(`${header}, vendor\n`, date), /unique/);
  assert.throws(() => analyze(header, date), /no data rows/);
  assert.throws(() => analyze(' '.repeat(MAX_BYTES + 1), date), /1 MiB/);
  const roster = `${header}\n${'x,2026-03-08,,\n'.repeat(MAX_ROWS)}`;
  assert.equal(analyze(roster, date).rows.length, MAX_ROWS);
  assert.throws(() => analyze(`${roster}x,2026-03-08,,`, date), /at most/);
});

test('dates remain civil days across time shifts, year boundaries and leap years', () => {
  assert.equal(localToday(new Date(2026, 2, 7, 23, 55)), date);
  const result = review([
    'Spring,2026-03-09,,', 'Day 30,2026-04-06,,', 'Day 31,2026-04-07,,',
    'Invalid leap,2026-02-29,,', 'Good leap,2028-02-29,,', 'Ambiguous,03/09/2026,,',
    'Date time,2026-03-08T00:00:00Z,,', 'Month rollover,2026-04-31,,',
  ]);
  assert.deepEqual(result.rows.map((row) => row.status), ['fix', 'fix', 'fix', 'fix', 'soon', 'soon', 'later', 'later']);
  assert.equal(result.rows.find((row) => row.vendor === 'Spring').days, 2);
  assert.equal(analyze('vendor,expires_on\nNew Year,2027-01-01', '2026-12-31').rows[0].days, 1);
});

test('identical date rows collapse; conflicting dates hold all matching rows for review', () => {
  const result = review([
    'Ａcres,2026-03-08,Juniper Court,GL', 'acres,2026-03-08,Juniper  court,gl',
    'Acres,2026-03-10,Other Site,GL', 'Other,2026-03-08,,', 'other,2026-03-09,,',
    'ACRES,2026-03-09,Juniper Court,WC',
  ]);
  assert.deepEqual(result.rows.map((row) => row.status), ['fix', 'fix', 'soon', 'soon', 'soon', 'duplicate']);
  assert.deepEqual(calendarEvents(result, []).map((event) => event.row.line), [2, 7, 4]);
});

test('ICS is CRLF, date-only, UTF-8 folded, injection-safe, and stable across exports', async () => {
  const vendor = `Mûrier🍎${'🍎'.repeat(30)}, Sons; \\ Crew\nBEGIN:VEVENT`;
  const result = review([`"${vendor}",2026-03-15,March Market,GL`]);
  const stamp = new Date('2026-03-07T01:02:03.456Z');
  const ics = await makeCalendar(calendarEvents(result, [30, 7, 7]), stamp);
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75);
  assert.match(ics, /\r\nEND:VCALENDAR\r\n$/);
  const unfolded = ics.replace(/\r\n /g, '');
  assert.equal((unfolded.match(/^BEGIN:VEVENT\r$/gm) ?? []).length, 2);
  assert.match(unfolded, /DTSTAMP:20260307T010203Z/);
  assert.match(unfolded, /DTSTART;VALUE=DATE:20260308\r\nDTEND;VALUE=DATE:20260309/);
  assert.match(unfolded, /DTSTART;VALUE=DATE:20260315\r\nDTEND;VALUE=DATE:20260316/);
  assert.ok(unfolded.includes('🍎\\, Sons\\; \\\\ Crew\\nBEGIN:VEVENT'));
  const ids = (source) => source.replace(/\r\n /g, '').match(/^UID:.+$/gm);
  const later = await makeCalendar(calendarEvents(analyze(`${header}\n"${vendor.toLowerCase()}",2026-03-15,March Market,GL`, '2026-03-08'), [7]));
  assert.deepEqual(ids(later), ids(ics));
  const changed = await makeCalendar(calendarEvents(review([`"${vendor}",2026-03-16,March Market,GL`]), [7]));
  assert.notDeepEqual(ids(changed), ids(ics));
});

test('review CSV includes warnings and neutralizes spreadsheet formulas', () => {
  const result = review(['"=SUM(1,1)",2026-03-05,"Room, West",GL', '\u0000@risky,2026-03-08,,']);
  const output = reviewCSV(result);
  assert.match(output, /"'=SUM\(1,1\)","2026-03-05","Room, West","GL","2026-03-07",-2,"Date passed"/);
  assert.match(output, /"'@risky"/);
  assert.match(output, /Needs fixes.*control codes/);
});
