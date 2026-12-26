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
  customers: CUSTOMERS, hasMaster: () => true, vouchers: [], rate: () => ({ rate: 100.74, known: true, from: 'invoice #5000' }), calc: computeVoucher,
  normName: s => s.toLowerCase().replace(/private/g, 'pvt').replace(/limited/g, 'ltd').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim(), ...more });
const one = (row, more) => check([row], more).rows[0];
const S = 'Sample Logistics Private Limited';

test('litres, rate and bill amount give Tally’s own invoice, round-off included', () => {
  const r = one(['26/12/2026', S, 'Diesel', 'od 23-a 3710', 27.8, 100.74, 2800]);
  assert.deepEqual([r.error, r.dateISO, r.seriesKey, r.vehicle, r.qty, r.itemAmt, r.partyAmt, r.roff], ['', '2026-12-26', 'hsd', 'OD23A3710', 27.8, 2800.57, 2800, -0.57]);
  assert.deepEqual(B.saveRow(r), { series: 'hsd', date: '2026-12-26', party: S, vehicle: 'OD23A3710', qty: 27.8, rate: 100.74, item_amt: 2800.57, party_amt: 2800, roff: -0.57 });
  // no bill amount: litres × rate; no litres: worked out from the amount, as on the voucher screen
  assert.deepEqual((({ partyAmt, roff }) => [partyAmt, roff])(one(['26/12/2026', S, '', 'A', 27.8, 100.74, null])), [2800.57, 0]);
  assert.deepEqual((({ qty, partyAmt, roff }) => [qty, partyAmt, roff])(one(['26/12/2026', S, '', 'A', null, 100.74, 20000])), [198.53, 20000, 0]);
});

test('the rate is never changed to fit the amount: the difference is the round-off', () => {
  // Tally's own screen changes the rate when litres and amount are typed; the sheet never does
  const r = one(['26/12/2026', S, 'Diesel', 'A', 27.79, 100.74, 2800]);
  assert.deepEqual([r.error, r.pick, r.qty, r.rate, r.itemAmt, r.roff, r.partyAmt], ['', true, 27.79, 100.74, 2799.56, 0.44, 2800]);
  for (let i = 1; i <= 400; i++) {  // any whole-rupee bill with litres noted to two decimals fits
    const bill = 500 + i * 37, x = one(['26/12/2026', S, 'Diesel', 'A', Number((bill / 100.74).toFixed(2)), 100.74, bill]);
    assert.ok(!x.error && x.pick && x.rate === 100.74 && x.partyAmt === bill && Math.abs(x.itemAmt + x.roff - bill) < 0.001 && Math.abs(x.roff) < 0.52, JSON.stringify(x));
  }
  // litres noted to one decimal: ₹2.05 off is questioned, not ticked by itself
  const big = one(['26/12/2026', S, 'Diesel', 'A', 29.8, 100.74, 3000]);
  assert.deepEqual([big.error, big.pick, big.roff], ['', false, -2.05]);
  assert.match(big.warnings.join(), /Round off ₹2\.05 is large/);
});

test('a bill amount that does not match the litres is never forced through', () => {
  const r = one(['26/12/2026', S, 'Diesel', 'A', 28, 100.74, 2800]);
  assert.match(r.error, /28 L × ₹100\.74 is ₹2,820\.72, but the bill amount says ₹2,800\.00/);
  assert.equal(r.pick, false);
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
  const vouchers = [{ seriesKey: 'hsd', number: '5001', dateISO: '2026-12-26', party: S, vehicle: 'OD 1', partyAmt: 2800 }];
  const r = check([row('OD1'), row('OD1'), row('OD2')], { vouchers }).rows;
  assert.deepEqual(r.map(x => [!!x.already, x.pick]), [[true, false], [false, true], [false, true]]);
  assert.match(r[1].warnings[0], /as row 2/);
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
  const file = D.zip(B.templateParts({ customers: CUSTOMERS, customer: S, date: '2026-12-26', rate: 100.74 }));
  const book = X.read(file, { type: 'array', raw: true }), ws = book.Sheets.Invoices;
  assert.deepEqual(book.SheetNames, ['Invoices', 'How to fill', 'Lists']);
  const read = () => B.readSheet(X.utils.sheet_to_json(ws, { header: 1, raw: true, blankrows: true, defval: null }));
  assert.equal(read().rows.length, 0);  // nothing filled yet: no invoices
  X.utils.sheet_add_aoa(ws, [['OD23A3710', 27.8, 100.74, 2800]], { origin: 'D2' });
  const r = check([], {}).rows.concat(B.check({ sheet: read(), party: '', date: '', names: {}, today: '2026-12-26', customers: CUSTOMERS, hasMaster: () => true, vouchers: [], rate: () => ({ rate: 1 }), calc: computeVoucher }).rows);
  assert.deepEqual([r.length, r[0].error, r[0].party, r[0].dateISO, r[0].roff], [1, '', S, '2026-12-26', -0.57]);
});
