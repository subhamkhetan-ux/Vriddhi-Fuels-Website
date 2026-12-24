// Room in the workbook: how far each table's rows reach against the fixed
// ranges Excel's formulas read it through.
import test from 'node:test';
import assert from 'node:assert/strict';
import { roomDue, roomFix, roomNote, tableRoom } from '../../ledger/js/room.js';

const DAY0 = 46000;                                   // an Excel date serial (Dec 2025)

// A sale sheet with `rows` bills, `perDay` a day, and a ledger sheet whose
// formulas read it to row `end`
function book({ rows, perDay = 10, end = 100, extra = [] }) {
  const sale = { '!ref': `A1:G${rows + 1}`, A1: { v: 'Date' }, B1: { v: 'Bill No.' }, G1: { v: 'Customer' } };
  for (let i = 0; i < rows; i++) {
    const r = i + 2;
    sale[`A${r}`] = { v: DAY0 + Math.floor(i / perDay) };
    sale[`B${r}`] = { v: `B${i + 1}` };
    sale[`G${r}`] = { v: 'Twin Steel' };
  }
  // formulas filled down below the data show "" — not rows
  for (let r = rows + 2; r < rows + 6; r++) sale[`H${r}`] = { v: '', f: 'IF(A1="","",1)' };
  const led = {
    '!ref': 'A1:C40',
    A1: { v: 0, f: `SUMIFS('HSD Sale'!$F$2:$F$${end},'HSD Sale'!$G$2:$G$${end},$B$1)` },
    B5: { v: 0, f: 'SUM($A$6:$A25)' },                // running range: moves as it fills, never runs out
    C1: { v: 0, f: `COUNTIF('HSD Sale'!$A$2:$A$${end},">0")` },
  };
  extra.forEach((f, i) => { led[`D${i + 1}`] = { v: 0, f }; });
  return { SheetNames: ['HSD Sale', 'Ledger'], Sheets: { 'HSD Sale': sale, Ledger: led } };
}

test('a table with room to spare', () => {
  const [r, ...rest] = tableRoom(book({ rows: 40, perDay: 2, end: 1000 }));
  assert.equal(rest.length, 0);                       // the running range $A$6:$A25 isn't a table
  assert.equal(r.sheet, 'HSD Sale');
  assert.equal(r.last, 41);
  assert.equal(r.end, 1000);
  assert.equal(r.left, 959);
  assert.equal(r.perDay, 2);
  assert.equal(r.daysLeft, 479);
  assert.equal(r.level, 'ok');
  assert.equal(r.formulas, 3);
  assert.deepEqual(r.find, ['$1000']);
  assert.deepEqual(r.replace, ['$1500']);
});

test('nearly full: days left at the last 30 days\' pace, and the fix', () => {
  const [r] = tableRoom(book({ rows: 900, perDay: 10, end: 1000 }));
  assert.equal(r.left, 99);
  assert.equal(r.perDay, 10);
  assert.equal(r.daysLeft, 9);
  assert.equal(r.level, 'soon');
  assert.deepEqual(r.replace, ['$5000']);              // a year more at 10 a day, rounded up
  assert.match(roomNote(r), /^HSD Sale \(A–G\): data reaches row 901; formulas on the sheet itself read it only to row 1,000 — 99 rows left, about 9 days at 10 a day\. In Excel: Ctrl\+H, Find \$1000, Replace with \$5000/);
});

test('rows past the end are missing from Excel\'s totals', () => {
  const [r] = tableRoom(book({ rows: 120, perDay: 10, end: 100 }));
  assert.equal(r.last, 121);
  assert.equal(r.left, -21);
  assert.equal(r.level, 'over');
  assert.match(roomNote(r), /21 rows are missing from Excel's totals now/);
});

test('Find text is never one that would change other references', () => {
  // a single cell on row 1000 ($C$1000) — a plain "$1000" would change it too
  let [r] = tableRoom(book({ rows: 900, end: 1000, extra: ["'HSD Sale'!$C$1000"] }));
  assert.deepEqual(r.find, ['$A$1000', '$F$1000', '$G$1000']);
  assert.deepEqual(r.replace, ['$A$5000', '$F$5000', '$G$5000']);
  assert.match(roomFix(r), /Find \$A\$1000, Replace with \$A\$5000; then Find \$F\$1000/);
  // a range starting there ($A$1000:$A$2000) — even per column it isn't safe
  [r] = tableRoom(book({ rows: 900, end: 1000, extra: ["SUM('HSD Sale'!$A$1000:$A$2000)"] }));
  assert.equal(r.find, null);
  assert.match(roomFix(r), /by hand/);
  // a longer number ($10001) is no clash
  [r] = tableRoom(book({ rows: 900, end: 1000, extra: ["SUM('HSD Sale'!$B$2:$B$10001)"] }));
  assert.deepEqual(r.find, ['$1000']);
});

test('Home counts the room down between uploads', () => {
  const room = tableRoom(book({ rows: 400, perDay: 10, end: 1000 }));
  assert.equal(room[0].level, 'ok');                   // 599 rows, 59 days
  assert.deepEqual(roomDue(room, 0), []);
  let [d] = roomDue(room, 20);                          // 200 more rows typed since
  assert.equal(d.left, 399);
  assert.equal(d.daysLeft, 39);
  assert.equal(d.level, 'soon');
  assert.equal(d.estimated, true);
  [d] = roomDue(room, 70);
  assert.equal(d.level, 'over');
  assert.deepEqual(roomDue(null, 5), []);
  assert.deepEqual(roomDue([{ sheet: 'X' }], 5), []);   // nothing usable
});

test('a workbook without formulas has nothing to report', () => {
  assert.deepEqual(tableRoom({ SheetNames: ['A'], Sheets: { A: { '!ref': 'A1:A3', A1: { v: 1 } } } }), []);
});
