// Tanker Loading — loading/lots.js: following each loaded litre, through the
// shifts between tankers, to the sale it went out in.
// Run: node --test tests/loading_web/*.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const box = { window: {} };
vm.runInNewContext(readFileSync(new URL('../../loading/lots.js', import.meta.url), 'utf8'), box);
const plain = (x) => JSON.parse(JSON.stringify(x));
const forDay = (...a) => plain(box.window.Lots.forDay(...a));
const trace = (...a) => plain(box.window.Lots.trace(...a));

const at = (d, h, m = 0) => Date.UTC(2026, 10, d, h, m);          // 19 / 20 / 21 Nov 2026
const dayOf = (ts) => new Date(ts).toISOString().slice(0, 10);
const D19 = '2026-11-19', D20 = '2026-11-20', D21 = '2026-11-21';
const A = 'OD23A3710', B = 'OR15R1110';
const load = (id, ts, plate, total) => ({ id, ts, plate, kind: 'load', total });
const sale = (id, ts, plate, total, remark) => ({ id, ts, plate, kind: 'dispatch', total, remark });
const shift = (id, ts, from, to, total) => ({ id, ts, from, to, total });

test('a sale takes the loadings of its tanker, whichever day they were loaded', () => {
  const ev = [load('l1', at(19, 20), A, 900), load('l2', at(20, 3), A, 2146), load('l3', at(20, 5), A, 8900), sale('s1', at(20, 9), A, 11946, 'Shyam Metalics')];
  const d20 = forDay(ev, [], dayOf, D20, [A]);
  assert.equal(d20.rows.length, 1);
  const r = d20.rows[0];
  assert.deepEqual([r.plate, r.saleId, r.loaded, r.earlier, r.soldOnDay, r.sale.customer], [A, 's1', 11046, 900, true, 'Shyam Metalics']);
  assert.deepEqual(d20.totals, { loaded: 11046, sold: 11946 });
  // the day before: a load that is sent the next day — shown with its sale, not counted as sold
  const d19 = forDay(ev, [], dayOf, D19, [A]);
  assert.equal(d19.rows.length, 1);
  assert.deepEqual([d19.rows[0].loaded, d19.rows[0].later, d19.rows[0].soldOnDay, d19.rows[0].saleId], [900, 11046, false, 's1']);
  assert.deepEqual(d19.totals, { loaded: 900, sold: 0 });
});

test('shifted diesel is followed into the tanker it was sold from', () => {
  const ev = [load('b1', at(19, 8), B, 8000), load('a1', at(20, 2), A, 4000), sale('s1', at(20, 7), B, 12000, 'Orissa Metaliks')];
  const sh = [shift('h1', at(20, 4), A, B, 4000)];
  const d = forDay(ev, sh, dayOf, D20, [A, B]);
  assert.equal(d.rows.length, 1);                                         // A has nothing left, nothing sold: no row of its own
  const r = d.rows[0];
  assert.deepEqual([r.plate, r.loaded, r.earlier, r.shiftedIn], [B, 4000, 8000, 4000]);
  assert.deepEqual(r.parts.map((p) => [p.origin, p.litres, p.onDay]), [[B, 8000, 0], [A, 4000, 4000]]);
  assert.deepEqual(d.totals, { loaded: 4000, sold: 12000 });              // the shift itself is neither loaded nor sold
  assert.deepEqual(d.shifts.map((s) => s.id), ['h1']);
  assert.equal(forDay(ev, sh, dayOf, D21, [A, B]).shifts.length, 0);
});

test('a partial shift takes the oldest diesel and splits a lot; the rest stays in the source', () => {
  const ev = [load('l1', at(20, 1), A, 3000), load('l2', at(20, 2), A, 5000), sale('s1', at(20, 6), B, 4000, 'X')];
  const sh = [shift('h1', at(20, 4), A, B, 4000)];
  const t = trace(ev, sh);
  const sold = t.loads.find((l) => l.saleId === 's1');
  assert.deepEqual(sold.pieces.map((p) => [p.loadId, p.origin, p.litres, p.via]), [['l1', A, 3000, [A]], ['l2', A, 1000, [A]]]);
  const open = t.loads.find((l) => !l.sale);
  assert.deepEqual([open.plate, open.pieces.map((p) => [p.loadId, p.litres])], [A, [['l2', 4000]]]);
  const d = forDay(ev, sh, dayOf, D20, [A, B]);
  assert.deepEqual(d.rows.map((r) => [r.plate, r.loaded, r.unsold]), [[A, 4000, true], [B, 4000, false]]);
  assert.deepEqual(d.totals, { loaded: 8000, sold: 4000 });
});

test('litres the records do not explain are an earlier lot, not a loading', () => {
  const ev = [load('l1', at(20, 2), B, 4000), sale('s1', at(20, 9), B, 12000, 'X')];
  const r = forDay(ev, [], dayOf, D20, [B]).rows[0];
  assert.deepEqual([r.loaded, r.earlier, r.sale.litres], [4000, 8000, 12000]);
  assert.deepEqual(r.parts.map((p) => [p.litres, p.earlierLot]), [[4000, false], [8000, true]]);
  // a shift out of a tanker the records show empty
  const t = trace([sale('s2', at(20, 9), B, 1000, 'X')], [shift('h', at(20, 5), A, B, 1000)]);
  assert.deepEqual(t.loads[0].pieces.map((p) => [p.loadId, p.origin, p.litres, p.via]), [[null, A, 1000, [A]]]);
});

test('a tanker still holding diesel shows as an unsold load; tankers come in the given order', () => {
  const ev = [load('l1', at(20, 2), B, 900), load('l2', at(20, 3), A, 500)];
  const d = forDay(ev, [], dayOf, D20, [A, B]);
  assert.deepEqual(d.rows.map((r) => [r.plate, r.loaded, r.unsold, r.sale]), [[A, 500, true, null], [B, 900, true, null]]);
  assert.deepEqual(d.totals, { loaded: 1400, sold: 0 });
  assert.deepEqual(forDay(ev, [], dayOf, D20, [B, A]).rows.map((r) => r.plate), [B, A]);
});

test('a tanker can be left out', () => {
  const ev = [load('l1', at(20, 2), B, 900), load('l2', at(20, 3), A, 500)];
  assert.deepEqual(forDay(ev, [], dayOf, D20, [A, B], ['od 23 a 3710']).rows.map((r) => r.plate), [B]);
});

test('over any run of loadings, shifts and sales the day\'s loaded litres add up', () => {
  let seed = 11; const R = (n) => { seed = (seed * 9301 + 49297) % 233280; return Math.floor((seed / 233280) * n); };
  for (let run = 0; run < 40; run++) {
    const plates = ['P1', 'P2', 'P3'], ev = [], sh = [], held = { P1: 0, P2: 0, P3: 0 };
    let t = at(19, 0), id = 0;
    for (let i = 0; i < 60; i++) {
      t += (1 + R(5)) * 3600e3;
      const p = plates[R(3)], k = R(10);
      if (k < 6) { const q = 500 + R(4000); ev.push(load('e' + id++, t, p, q)); held[p] += q; }
      else if (k < 8 && held[p] > 0) { const q = 1 + R(held[p]); const to = plates[(plates.indexOf(p) + 1 + R(2)) % 3]; sh.push(shift('h' + id++, t, p, to, q)); held[p] -= q; held[to] += q; }
      else if (held[p] > 0) { ev.push(sale('e' + id++, t, p, held[p], 'C')); held[p] = 0; }
    }
    for (const day of [D19, D20, D21]) {
      const d = forDay(ev, sh, dayOf, day, plates);
      const want = ev.filter((e) => e.kind === 'load' && dayOf(e.ts) === day).reduce((a, e) => a + e.total, 0);
      const sold = ev.filter((e) => e.kind === 'dispatch' && dayOf(e.ts) === day).reduce((a, e) => a + e.total, 0);
      assert.ok(Math.abs(d.totals.loaded - want) < 0.05, `run ${run} ${day}: loaded ${d.totals.loaded} vs ${want}`);
      assert.ok(Math.abs(d.totals.sold - sold) < 0.05, `run ${run} ${day}: sold ${d.totals.sold} vs ${sold}`);
    }
  }
});

test('a shift is checked like the database does', () => {
  const { checkShift } = box.window.Lots;
  const v = (plate, fill) => ({ plate, caps: [3985, 3985, 3985], fill });
  const from = v(A, { C1: 3985, C2: 2000 }), to = v(B, {});
  const ch = (...p) => p.map(([name, qty]) => ({ name, qty }));
  assert.deepEqual(plain(checkShift(from, to, ch(['C1', 3985], ['C2', 1000]), ch(['C1', 3985], ['C3', 1000]))), { ok: true, total: 4985 });
  const err = (o, i, f = from, t = to) => checkShift(f, t, o, i).error;
  assert.match(err(ch(['C2', 2500]), ch(['C1', 2500])), /C2 holds only 2000 L/);
  assert.match(err(ch(['C3', 10]), ch(['C1', 10])), /C3 holds only 0 L/);
  assert.match(err(ch(['C1', 3000]), ch(['C1', 4000])), /room for only 3985 L/);
  assert.match(err(ch(['C1', 1000]), ch(['C1', 900])), /must match/);
  assert.match(err(ch(['C4', 1]), ch(['C1', 1])), /no chamber C4/);
  assert.match(err(ch(['C1', 1], ['C1', 1]), ch(['C1', 2])), /listed twice/);
  assert.match(err(ch(['C1', 0]), ch(['C1', 0])), /positive/);
  assert.match(err([], ch(['C1', 1])), /Choose the chambers/);
  assert.match(err(ch(['C1', 1]), ch(['C1', 1]), from, v('od 23 a 3710', {})), /two different tankers/);
  // room counts what the destination already holds
  assert.match(err(ch(['C1', 1000]), ch(['C1', 1000]), from, v(B, { C1: 3500 })), /room for only 485 L/);
});
