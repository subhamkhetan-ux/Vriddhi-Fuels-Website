// Invoices from an Excel sheet (tally/batch.js): the template, reading a filled sheet and
// checking every row. Synthetic customers only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const B = require('../../tally/batch.js');
const D = require('../../tally/daybook.js');
const X = require('../../pdf/vendor/xlsx.full.min.js');

// the app's own arithmetic and numbering (tally/index.html), run as they are
const html = fs.readFileSync(new URL('../../tally/index.html', import.meta.url), 'utf8');
const mod = { exports: {} };
const start = html.indexOf('var TALLY = {'), end = html.indexOf('buildVoucherXml: buildVoucherXml, buildEnvelope: buildEnvelope };', start);
new Function('module', html.slice(start, html.indexOf('\n}', end) + 2))(mod);
const { computeVoucher, nextNumber } = mod.exports;

const CUSTOMERS = ['Sample Logistics Private Limited', 'Demo & Sons', 'Demo Steel Ltd', 'DEMO STEEL LIMITED'];
const HEAD = ['Date', 'Customer', 'Product', 'Vehicle No', 'Litres', 'Rate', 'Bill amount'];
const check = (rows, more = {}) => B.check({ sheet: B.readSheet([more.head || HEAD, ...rows]), party: '', date: '', names: {}, today: '2026-12-26',
  customers: CUSTOMERS, hasMaster: () => true, vouchers: [], rate: () => ({ rate: 100.74, known: true, from: 'invoice #5000' }),
  normName: s => s.toLowerCase().replace(/private/g, 'pvt').replace(/limited/g, 'ltd').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim(), ...more });
const one = (row, more) => check([row], more).rows[0];
const S = 'Sample Logistics Private Limited';

const bill = (qty, amount, rate = 100.74, habit) => { const a = B.amounts(qty, rate, amount, habit); return a.error || [a.qty, a.itemAmt, a.roff, a.partyAmt]; };

test('litres, rate and bill amount give Tally’s own invoice, round-off included', () => {
  const r = one(['26/12/2026', S, 'Diesel', 'od 23-a 3710', 27.8, 100.74, 2800]);
  assert.deepEqual([r.error, r.dateISO, r.seriesKey, r.vehicle, r.qty, r.itemAmt, r.partyAmt, r.roff], ['', '2026-12-26', 'hsd', 'OD23A3710', 27.8, 2800.57, 2800, -0.57]);
  assert.deepEqual([r.seriesKey, r.dateISO, r.party, r.vehicle, r.qty, r.rate, r.itemAmt, r.partyAmt, r.roff], ['hsd', '2026-12-26', S, 'OD23A3710', 27.8, 100.74, 2800.57, 2800, -0.57]);
});

test('the amount alone gives the same invoices as were made in Tally by hand', () => {
  assert.deepEqual(bill(null, 2800), [27.8, 2800.57, -0.57, 2800]);
  assert.deepEqual(bill(null, 4000), [39.71, 4000.39, -0.39, 4000]);
  assert.deepEqual(bill(null, 300, 109.01), [2.76, 300.87, -0.87, 300]);
  assert.deepEqual(bill(null, 222, 109.01), [2.04, 222.38, -0.38, 222]);
  assert.deepEqual(bill(null, 110, 109.01), [1.01, 110.1, -0.1, 110]);
  assert.deepEqual(bill(20.11, 2025), [20.11, 2025.88, -0.88, 2025]);
  assert.deepEqual(bill(null, 2000), [19.86, 2000.7, -0.7, 2000]);
});

test('the paisa is rounded as Tally rounds it, never cut off', () => {
  for (const [q, rate, item] of [[39.71, 100.74, 4000.39], [1526.31, 100.74, 153760.47], [2.76, 109.01, 300.87], [33.94, 109.01, 3699.8], [1617.64, 100.74, 162961.05]]) assert.equal(B.lineAmount(q, rate), item);
});

test('no round-off where none is needed', () => {
  assert.deepEqual(bill(null, 10074), [100, 10074, 0, 10074]);            // divides exactly
  assert.deepEqual(bill(12000, 1194000, 99.5), [12000, 1194000, 0, 1194000]);
  for (const [q, amt] of [[30, 3022.2], [35, 3525.9], [45, 4533.3], [321, 32337.54]]) assert.deepEqual(bill(q, null), [q, amt, 0, amt]);  // sold by whole litres
  assert.deepEqual(bill(33.63, 3387.89), [33.63, 3387.89, 0, 3387.89]);   // the exact amount typed
  assert.deepEqual(bill(33.63, 3387.88), [33.63, 3387.89, -0.01, 3387.88]);  // the pump's receipt drops the fraction, Tally rounds
  // litres only, part litres: as this customer's earlier bills were made, else paise dropped
  assert.deepEqual(bill(27.8, null), [27.8, 2800.57, -0.57, 2800]);
  assert.deepEqual(bill(27.8, null, 100.74, 'none'), [27.8, 2800.57, 0, 2800.57]);
  const v = (dateISO, qty, itemAmt, roff, party = S) => ({ party, dateISO, qty, itemAmt, roff });
  assert.equal(B.habit([v('2026-10-22', 33.63, 3387.88, 0), v('2026-10-23', 30, 3022.2, 0), v('2026-10-24', 807.03, 81300, 0)], S), 'none');
  assert.equal(B.habit([v('2026-10-22', 33.63, 3387.88, 0), v('2026-10-23', 27.8, 2800.57, -0.57)], S), 'down');
  assert.equal(B.habit([v('2026-10-23', 27.8, 2800.57, -0.57, 'Other')], S), '');
  assert.equal(one(['26/12/2026', S, '', 'A', 27.8, 100.74, null], { habit: () => 'none' }).partyAmt, 2800.57);
});

test('litres a hundredth short are completed and said so; the round-off is never added', () => {
  const r = one(['26/12/2026', S, 'Diesel', 'OD16L4158', 27.79, 100.74, 2800]);
  assert.deepEqual([r.error, r.pick, r.qty, r.rate, r.itemAmt, r.roff, r.partyAmt], ['', true, 27.8, 100.74, 2800.57, -0.57, 2800]);
  assert.match(r.warnings[0], /Litres 27\.79 → 27\.8: 27\.79 L is only ₹2,799\.56/);
  const bad = one(['26/12/2026', S, 'Diesel', 'A', 19.8, 100.74, 2000]);
  assert.equal(bad.pick, false);
  assert.match(bad.error, /19\.8 L × ₹100\.74 is ₹1,994\.65, but the bill amount says ₹2,000\.00 \(that is 19\.86 L\)/);
  assert.match(one(['26/12/2026', S, 'Diesel', 'A', 28, 100.74, 2800]).error, /28 L × ₹100\.74 is ₹2,820\.72, but the bill amount says ₹2,800\.00/);
});

test('every whole-rupee bill at any rate: exact to the paisa, fewest litres, never added', () => {
  const exact = (q3, r2) => Number((BigInt(q3) * BigInt(r2) + 500n) / 1000n);  // paise, half up, no fractions
  for (let rate = 8501; rate <= 12999; rate += 173) for (let rs = 50; rs <= 60000; rs = Math.ceil(rs * 1.013)) {
    const a = B.amounts(null, rate / 100, rs), item = Math.round(a.itemAmt * 100), q = Math.round(a.qty * 100);
    assert.ok(!a.error && item === exact(q * 10, rate) && item >= rs * 100 && exact(q * 10 - 10, rate) < rs * 100
      && a.partyAmt === rs && a.roff <= 0 && Math.round(a.roff * 100) === rs * 100 - item, `${rate} ${rs} ${JSON.stringify(a)}`);
    assert.equal(computeVoucher('qty', a.qty, rate / 100, 0).itemAmt, a.itemAmt);  // the voucher screen calculates the same
  }
});

test('dates are read day first, as typed or as Excel dates', () => {
  for (const d of ['26/12/2026', '26-12-26', '26.12.2026', '26 Dec 2026', '26-December-26', '2026-12-26', 46382]) assert.equal(B.readDate(d), '2026-12-26', String(d));
  assert.equal(B.readDate(46382 - 1462, true), '2026-12-26');
  for (const d of ['31/02/2026', '12/26/2026', 'today', '', 26, null]) assert.equal(B.readDate(d), '', String(d));
  assert.match(one(['27/12/2026', S, '', 'A', 1, 100, null]).error, /in the future/);
  assert.match(one(['31/03/2026', S, '', 'A', 1, 100, null]).error, /another financial year/);
  assert.match(one(['soon', S, '', 'A', 1, 100, null]).error, /could not be read/);
  assert.match(one(['20/12/2026', S, '', 'A', 1, 100.74, null]).warnings[0], /6 days ago/);
});

test('numbers, products and customers are read as people type them, never guessed', () => {
  assert.deepEqual(['₹2,800.00', '27.8 L', 'Rs. 100.74', '1,23,456/-', '', null].map(B.readNumber), [2800, 27.8, 100.74, 123456, null, null]);
  for (const n of ['-5', '2800?', '27.8.1']) assert.ok(Number.isNaN(B.readNumber(n)), n);
  assert.match(one(['26/12/2026', S, '', 'A', -5, 100, null]).error, /Litres is not a number above zero/);
  assert.deepEqual(['', 'HSD', 'petrol', 'Xtra Green', 'CNG'].map(B.readProduct), ['hsd', 'hsd', 'ms', 'xg', '']);
  assert.equal(one(['26/12/2026', 'sample logistics pvt. ltd', '', 'A', 1, 100.74, null]).party, S);
  // two customers alike, or an unknown one: the person decides
  const two = check([['26/12/2026', 'Demo Steel', '', 'A', 1, 100.74, null], ['26/12/2026', 'demo steel ltd.', '', 'B', 1, 100.74, null]]);
  assert.deepEqual(two.unknown, ['Demo Steel', 'demo steel ltd.']);
  assert.ok(two.rows.every(r => r.error && !r.pick));
  assert.equal(one(['26/12/2026', 'Demo Steel', '', 'A', 1, 100.74, null], { names: { 'Demo Steel': 'Demo Steel Ltd' } }).error, '');
  assert.equal(one(['', '', '', 'A', 1, 100.74, null], { party: S, date: '2026-12-25' }).dateISO, '2026-12-25');
});

test('a sheet uploaded twice is noticed, but real repeats are kept', () => {
  const row = v => ['26/12/2026', S, 'Diesel', v, 27.8, 100.74, 2800];
  const vouchers = [{ seriesKey: 'hsd', number: '5001', dateISO: '2026-12-26', party: S, vehicle: 'OD 16 L 4158', partyAmt: 2800 }];
  const r = check([row('OD16L4158'), row('OD16L4158'), row('OD16L4159')], { vouchers }).rows;
  assert.deepEqual(r.map(x => [!!x.already, x.pick]), [[true, false], [false, true], [false, true]]);
  assert.match(r[1].warnings[0], /as row 2/);
});

test('the staff’s growing sheet: one day is billed, dates and prices carry down, older days are ignored', () => {
  const head = ['Date', 'Vehicle', 'Amount', 'RSP', 'Quantity', 'Purpose'];
  const sheet = B.readSheet([head, [46380, 'OD1', 2700, 92.74, 29.1136], [null, 'OD2', 2500], [46381, 'OD1', 3000, 100.74, 29.7796], ['', 'OD3', 2800], ['', '', null, 100.74, 0], [46382, 'OD1', 3000]]);
  assert.deepEqual(sheet.rows.map(r => [r.date, r.rate]), [['2026-12-24', 92.74], ['2026-12-24', 92.74], ['2026-12-25', 100.74], ['2026-12-25', 100.74], ['2026-12-26', 100.74]]);
  assert.deepEqual(B.days(sheet), [{ date: '2026-12-26', count: 1 }, { date: '2026-12-25', count: 2 }, { date: '2026-12-24', count: 2 }]);
  const day = B.dayOf(sheet, '2026-12-25', '2026-12-26');
  assert.deepEqual(day.rows.map(r => r.line), [4, 5]);
  const r = check([], { sheet: day, party: S }).rows;
  assert.deepEqual(r.map(x => [x.error, x.vehicle, x.qty, x.partyAmt, x.roff]), [['', 'OD1', 29.78, 3000, -0.04], ['', 'OD3', 27.8, 2800, -0.57]]);
});

test('a mistyped date further down is an error, never quietly ignored', () => {
  const head = ['Date', 'Vehicle', 'Amount', 'RSP'];
  const at = (...dates) => B.dayOf(B.readSheet([head, ...dates.map((d, i) => [d, 'OD' + i, 2800, 100.74])]), '2026-12-25', '2026-12-26');
  const errors = s => check([], { sheet: s, party: S }).rows.map(r => r.error).filter(Boolean);
  assert.match(errors(at('24/12/2026', '25/12/2026', '26/11/2026')).join(), /goes back to 26\/11\/2026/);
  assert.match(errors(at('24/12/2026', '25/12/2026', '26/12/2027')).join(), /in the future/);
  assert.match(errors(at('24/12/2026', '25/12/2026', '26-Dxc')).join(), /could not be read/);
  assert.deepEqual(errors(at('junk', '24/12/2026', '25/12/2026')), []);              // an old day's mistake is not today's
  assert.deepEqual(errors(at('26/12/2026', '25/12/2026', '24/12/2026')), []);        // a list kept newest first
});

test('a bill corrected in Tally is not made again by a second upload of the day', () => {
  const v = (number, vehicle, partyAmt) => ({ seriesKey: 'hsd', number, dateISO: '2026-12-26', party: S, vehicle, partyAmt });
  const row = (veh, amt) => ['26/12/2026', S, 'Diesel', veh, null, 100.74, amt];
  const r = check([row('OD1', 2800), row('OD2', 3000), row('OD2', 2000), row('OD3', 2500), row('OD4', 2600)],
    { vouchers: [v('5001', 'OD1', 2900), v('5002', 'OD2', 3000), v('5003', '', 2500)] }).rows;
  assert.deepEqual(r.map(x => x.pick), [false, false, true, false, true]);  // OD2's second bill and OD4 are new
  assert.match(r[0].warnings[0], /Has bill #5001 of ₹2,900\.00 that day/);
  assert.match(r[3].warnings[0], /#5003 of ₹2,500\.00 that day \(no vehicle\)/);
});

test('an earlier day’s rows under a changed date are pointed out', () => {
  const vouchers = [{ seriesKey: 'hsd', number: '5001', dateISO: '2026-12-25', party: S, vehicle: 'OD1', partyAmt: 2800 }];
  const row = (d, v, amt) => [d, S, 'Diesel', v, null, 100.74, amt];
  const run = rows => check([], { vouchers, sheet: B.dayOf(B.readSheet([HEAD, ...rows]), '2026-12-26', '2026-12-26') }).rows.map(r => r.repeat);
  assert.deepEqual(run([row('26/12/2026', 'OD1', 2800), row('26/12/2026', 'OD1', 3000)]), ['2026-12-25', undefined]);
  assert.deepEqual(run([row('25/12/2026', 'OD1', 2800), row('26/12/2026', 'OD1', 2800)]), [undefined]);  // the old day is still there: a daily customer
  assert.match(one(['26/12/2026', S, '', 'A', 1, 101.5, null]).warnings.join(), /Rate ₹101\.50; the last was ₹100\.74/);
});

test('numbers run on without a gap, by date and then in the order of the sheet', () => {
  const rows = check([['26/12/2026', S, 'Diesel', 'C', 1, 100.74, null], ['25/12/2026', S, 'Diesel', 'A', 1, 100.74, null], ['26/12/2026', S, 'Petrol', 'P', 1, 100.74, null],
    ['26/12/2026', S, 'Diesel', 'BAD', 28, 100.74, 2800], ['25/12/2026', S, 'Diesel', 'B', 1, 100.74, null]]);
  const last = { hsd: '5000', ms: 'MS700' }, taken = ['5002'];
  const free = (k, n) => { const out = []; let x = last[k]; while (out.length < n) { x = nextNumber(x); if (!taken.includes(x)) out.push(x); } return out; };
  const p = B.plan(rows.rows, free, { hsd: { number: '5000', dateISO: '2026-12-26' } });
  assert.deepEqual(p.rows.map(r => [r.vehicle, r.number]), [['A', '5001'], ['B', '5003'], ['C', '5004'], ['P', 'MS701']]);
  assert.deepEqual([p.first, p.spans, p.late.map(l => l.number)], [{ hsd: '5001', ms: 'MS701' }, [['hsd', '5001', '5004', 3], ['ms', 'MS701', 'MS701', 1]], ['5000']]);
  rows.rows[0].pick = false;  // left out: the others close the gap
  assert.deepEqual(B.plan(rows.rows, free).rows.map(r => r.number), ['5001', '5003', 'MS701']);
});

test('other sheets work by their headings; totals and unused rows are not invoices', () => {
  const s = B.readSheet([['SAMPLE LOGISTICS'], [], ['Sl', 'Dt.', 'Truck No.', 'Qty (Ltr)', 'Amount'], [1, '26/12/26', 'OD1', 27.8, 2800], [2, '26/12/26', null, null, null], ['Total', null, null, 27.8, 2800]]);
  assert.deepEqual([s.rows.length, s.rows[0].line, s.rows[0].vehicle, s.rows[0].bill], [1, 4, 'OD1', 2800]);
  assert.equal(B.readSheet([['Name', 'Phone'], ['A', 1]]), null);
});

test('the template opens in Excel’s own format and reads back as filled', () => {
  const book = X.read(D.zip(B.templateParts({ customers: CUSTOMERS, customer: S, date: '2026-12-26', rate: 100.74 })), { type: 'array', raw: true }), ws = book.Sheets.Invoices;
  assert.deepEqual(book.SheetNames, ['Invoices', 'How to fill', 'Lists']);
  const read = () => B.readSheet(X.utils.sheet_to_json(ws, { header: 1, raw: true, blankrows: true, defval: null }));
  assert.deepEqual([read().rows.length, read().full], [0, false]);  // nothing filled yet: no invoices
  X.utils.sheet_add_aoa(ws, [['OD23A3710', 2800]], { origin: 'B2' });
  X.utils.sheet_add_aoa(ws, [['OD5', 2000]], { origin: 'B5' });
  // the customer comes from the file, whatever is chosen on the screen
  const r = B.check({ sheet: read(), party: 'Demo & Sons', date: '', names: {}, today: '2026-12-26', customers: CUSTOMERS, hasMaster: () => true, vouchers: [], rate: () => ({ rate: 1 }) }).rows;
  assert.deepEqual(r.map(x => [x.error, x.party, x.dateISO, x.rate, x.qty, x.roff]), [['', S, '2026-12-26', 100.74, 27.8, -0.57], ['', S, '2026-12-26', 100.74, 19.86, -0.7]]);
  X.utils.sheet_add_aoa(ws, [['OD9', 2000]], { origin: 'B5900' });
  assert.equal(read().full, true);
});

test('a damaged date cell between two dates never changes a bill’s day', () => {
  const zipped = B.templateParts({ customers: CUSTOMERS, customer: S, date: '2026-12-24', rate: 100.74 }), ws = X.read(D.zip(zipped), { type: 'array', raw: true }).Sheets.Invoices;
  X.utils.sheet_add_aoa(ws, Array.from({ length: 8 }, (_, i) => ['OD' + i, 2000 + i]), { origin: 'B2' });
  ws.A5 = { t: 'n', v: 46381 };                                          // 25/12 typed; the rest only repeat it
  delete ws.A3; ws.A4 = { t: 's', v: ' ' };                              // cleared; a space
  delete ws.A6; ws.A7 = { t: 'n', v: 46380 }; ws.A8 = { t: 'e', v: 7 };  // cleared; an older date pasted; a broken formula
  const read = B.readSheet(X.utils.sheet_to_json(ws, { header: 1, raw: true, blankrows: true, defval: null }));
  assert.deepEqual(read.rows.map(r => r.date), [...Array(3).fill('2026-12-24'), ...Array(5).fill('2026-12-25')]);
  // the locked formulas never name an open cell directly: dragging one away would change them
  for (const customer of [S, '']) {
    const xml = JSON.stringify(B.templateParts({ customers: CUSTOMERS, customer, date: '2026-12-24', rate: 100.74 }));
    const open = customer ? 'A-D' : 'A-F', locked = [...xml.matchAll(/<c r=\\?"([A-Q])[23]\\?"[^>]*><f[^>]*>([^<]+)/g)].filter(m => !new RegExp('[' + open + ']').test(m[1]));
    assert.ok(locked.length >= 9, String(locked.length));
    // Excel's file format forbids these in a shared formula, and it can crash on opening one
    const shared = [...xml.matchAll(/<f t=\\?"shared[^>]*>([^<]+)/g)].map(m => m[1]);
    assert.ok(shared.length >= 7 && !shared.some(f => /[{}]|_xlfn/.test(f)), shared.find(f => /[{}]|_xlfn/.test(f)));
    for (const [, column, f] of locked) assert.ok(!new RegExp('(^|[^A-Z$])\\$?[' + open + ']\\$?[2-9](?!\\d)').test(f), column + ': ' + f);
  }
});

test('a vehicle number that cannot exist is pointed out with the reason, but still saved', () => {
  for (const v of ['OD16L4158', 'od 16-l-4158', 'OD19AD1086', 'OR23F4595', 'CG13LA2415', 'MH12ABC1234', 'OD166149', '22BH1234AA', 'DL1LX1234', '', null]) assert.equal(B.vehicleProblem(v), '', String(v));
  const wrong = { OS16B4928: 'First 2 letters are not a state', 10602: 'First 2 letters are not a state', OD6L4174: 'Write 2 digits after OD', OD36A1234: 'There is no OD36',
    OD16L414: 'Must end in 4 digits', OD1234: 'Too short', OD233P4272: 'Too many digits after OD', OD23N97672: 'Too many digits at the end', OD16ABCD1234: 'Too many letters', OD16O1234: 'Wrong letter in the middle' };
  for (const v in wrong) assert.equal(B.vehicleProblem(v), wrong[v], v);
  const r = one(['26/12/2026', S, 'Diesel', 'OD23N97672', null, 100.74, 2800]);
  assert.deepEqual([r.error, r.pick, r.warnings], ['', true, ['Vehicle OD23N97672: Too many digits at the end']]);
});

test('a bill without a vehicle is pointed out, but still saved', () => {
  const r = one(['26/12/2026', S, 'Diesel', null, null, 100.74, 2800]);
  assert.deepEqual([r.error, r.pick, r.vehicle, r.partyAmt, r.warnings], ['', true, '', 2800, ['No vehicle']]);
  // only a bill of the same amount in the app that is not in the sheet is asked about, so it is not billed twice
  const had = one(['26/12/2026', S, 'Diesel', null, null, 100.74, 2800], { vouchers: [{ seriesKey: 'hsd', number: '5001', dateISO: '2026-12-26', party: S, vehicle: 'OD16L4158', partyAmt: 2800 }] });
  assert.equal(had.pick, false);
  assert.match(had.warnings[0], /^Has bill #5001 .*tick only if this is another sale$/);
});

test('the vehicle check never looks past the end of a short number', () => {
  // Excel: CODE("") is #VALUE!, which showed instead of the reason for numbers like 579
  const f = B.templateParts({ customers: CUSTOMERS, customer: S, date: '2026-12-24', rate: 100.74 })['xl/worksheets/sheet1.xml'];
  const looks = [...f.matchAll(/&amp;(?:"|&quot;)(x+)(?:"|&quot;),(\d+),1\)/g)];
  assert.ok(looks.length > 20);
  for (const [, pad, at] of looks) assert.ok(pad.length + 1 >= Number(at), at + ' with ' + pad.length);
});

test('a bill whose vehicle was corrected in Tally or in the sheet only is not made twice', () => {
  const v = (number, vehicle, partyAmt = 3000) => ({ seriesKey: 'hsd', number, dateISO: '2026-12-26', party: S, vehicle, partyAmt });
  const run = (rows, vouchers) => check(rows.map(([veh, amt]) => ['26/12/2026', S, 'Diesel', veh, null, 100.74, amt || 3000]), { vouchers }).rows;
  // the most alike number is the corrected one, wherever it stands; the other new rows are billed
  let r = run([['OD16L4001'], ['OD23Q1000'], ['OD23Q1001'], ['OD16L4002']], [v('5001', 'OD23Q1008'), v('5002', 'OD23Q1001')]);
  assert.deepEqual(r.map(x => [x.pick, !!x.ask]), [[true, false], [false, true], [false, false], [true, false]]);
  assert.equal(r[1].warnings[0], 'Bill #5001 has the same amount for OD23Q1008, which is not in the sheet: tick only if this is another sale');
  // two corrected bills take two rows, each its own
  r = run([['OD23Q1000'], ['OD16L4001'], ['OD15A1'], ['OD2']], [v('5001', 'OD16L9907'), v('5002', 'OD23Q1008'), v('5003', 'OD2')]);
  assert.deepEqual(r.map(x => x.ask && x.warnings[0].slice(0, 10)), ['Bill #5002', 'Bill #5001', undefined, undefined]);
  // a sheet of new bills only: a round amount alone is no reason to ask, one wrong letter is
  r = run([['OD23Q7285'], ['OD15A1234']], [v('5001', 'OD23Q97285'), v('5002', 'OD16L4007')]);
  assert.deepEqual(r.map(x => x.pick), [false, true]);
  // another amount, day or customer says nothing about a row
  assert.deepEqual(run([['OD1']], [v('5001', 'OD2', 2800), { ...v('5002', 'OD2'), dateISO: '2026-12-25' }, { ...v('5003', 'OD2'), party: 'Other Buyer' }]).map(x => x.pick), [true]);
  // and a second trip of the same truck stays a new bill
  assert.deepEqual(run([['OD1'], ['OD1']], [v('5001', 'OD1')]).map(x => x.pick), [false, true]);
});
