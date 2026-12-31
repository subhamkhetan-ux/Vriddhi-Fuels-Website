import test from "node:test";
import assert from "node:assert/strict";
import * as E from "../../decamp/js/engine.js";

let id = 0;
const c = (n, col) => ({ id: id++, n, c: col });
const G = () => c(0, E.GUIDE), S = () => c(0, E.STORM);
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const ok = (need, cards) => E.solve(need, cards, true).missing === 0;
function game(n = 3) {
  const s = E.newRoom();
  for (let i = 0; i < n; i++) E.addPlayer(s, { tok: "t" + i, name: "P" + i });
  E.startGame(s, rng(7));
  s.turn = 0; s.step = "play";
  return s;
}

test("deck: 116 cards, unique ids", () => {
  const d = E.deck();
  assert.equal(d.length, 116);
  assert.equal(new Set(d.map((x) => x.id)).size, 116);
});

test("groups: sets, runs, colours, trails and Guides", () => {
  assert.ok(ok([["set", 3], ["run", 3]], [c(5, 0), c(5, 1), c(5, 1), c(5, 2), c(6, 0), c(7, 3)]));
  assert.ok(!ok([["trail", 4]], [c(1, 0), c(2, 0), c(3, 0), c(4, 1)]));
  assert.ok(ok([["trail", 4]], [c(1, 0), G(), G(), c(4, 0)]));
  assert.ok(!ok([["trail", 4]], [G(), G(), G(), G()]));
  assert.ok(!ok([["run", 3]], [c(12, 0), c(13, 0), c(1, 0)]));
  assert.ok(ok([["run", 3]], [c(12, 0), c(13, 0), G()]));
  // needs a Guide beside a number that would also fit there
  assert.ok(ok([["run", 3], ["set", 3]], [c(4, 0), G(), c(6, 1), c(5, 0), G(), G()]));
  assert.ok(!ok([["set", 3]], [c(4, 0), c(4, 1), S()]));
});

test("pitching: only a correct, exact selection; once per hand", () => {
  const s = game(), p = s.players[0];
  const good = [c(5, 0), c(5, 1), c(5, 2), c(8, 0), c(9, 1), c(10, 2)];
  p.hand = [...good, c(1, 0), c(2, 0), c(3, 3)].map((x, i) => ({ ...x, id: 500 + i }));
  assert.throws(() => E.act(s, 0, { t: "lay", ids: [500, 501, 502, 503, 504, 506] }), /don't make/);
  assert.throws(() => E.act(s, 0, { t: "lay", ids: [500, 500, 500, 503, 504, 505] }), /You need/);
  assert.throws(() => E.act(s, 0, { t: "hit", id: 500, seat: 0, meld: 0 }), /Pitch your own/);
  E.act(s, 0, { t: "lay", ids: [500, 501, 502, 503, 504, 505] });
  assert.equal(p.hand.length, 3);
  assert.throws(() => E.act(s, 0, { t: "lay", ids: [] }), /already/);
});

test("adding to runs at either end, and going out", () => {
  const s = game(), p = s.players[0];
  p.melds = [{ t: "run", lo: 3, cards: [c(3, 0), G(), c(5, 1)] }];
  p.hand = [{ id: 600, n: 2, c: 0 }, { id: 601, n: 6, c: 0 }, { id: 602, n: 9, c: 0 }];
  assert.throws(() => E.act(s, 0, { t: "hit", id: 602, seat: 0, meld: 0 }), /doesn't fit/);
  E.act(s, 0, { t: "hit", id: 600, seat: 0, meld: 0 });
  E.act(s, 0, { t: "hit", id: 601, seat: 0, meld: 0 });
  assert.equal(p.melds[0].lo, 2);
  E.act(s, 0, { t: "discard", id: 602 });
  assert.equal(s.phase, "scored");
  assert.deepEqual(s.players.map((q) => q.camp), [1, 0, 0]);
  E.act(s, 1, { t: "next" });
  assert.equal(s.hand, 2);
  E.act(s, 2, { t: "next" });               // second tap does not deal again
  assert.equal(s.hand, 2);
});

test("turn order, Storms and illegal moves", () => {
  const s = game(), p = s.players[0];
  assert.throws(() => E.act(s, 1, { t: "draw" }), /turn/);
  assert.throws(() => E.act(s, 0, { t: "draw" }), /already drawn/);
  p.hand = [{ id: 700, n: 0, c: E.STORM }, { id: 701, n: 2, c: 0 }];
  assert.throws(() => E.act(s, 0, { t: "discard", id: 700, target: 0 }), /Choose/);
  E.act(s, 0, { t: "discard", id: 700, target: 1 });
  assert.equal(s.turn, 2);
  assert.throws(() => E.act(s, 2, { t: "draw", from: "discard" }), /Storm/);
  assert.throws(() => E.act(s, 2, { t: "discard", id: s.players[2].hand[0].id }), /Draw/);
});

test("summit: tie goes to the lower penalty", () => {
  const s = game(2);
  s.players[0].camp = s.players[1].camp = 9;
  s.players[0].score = 50; s.players[1].score = 10;
  s.players[0].melds = []; s.players[1].melds = [];
  s.players[0].hand = [{ id: 800, n: 1, c: 0 }];
  s.players[1].hand = [{ id: 801, n: 4, c: 0 }];
  E.act(s, 0, { t: "discard", id: 800 });
  assert.equal(s.phase, "done");
  assert.deepEqual(s.winners, [1]);
});

test("a view never leaks other hands, the pile or tokens", () => {
  const s = game(), text = JSON.stringify(E.view(s, 1));
  assert.ok(!/"tok"|"t0"/.test(text));
  const v = JSON.parse(text);
  assert.deepEqual(v.mine, s.players[1].hand);
  assert.equal(typeof v.pile, "number");
  assert.ok(v.players.every((p) => typeof p.count === "number" && !Array.isArray(p.hand)));
});

test("computer players finish whole games and no card is ever lost", () => {
  for (const n of [2, 3, 6]) {
    const s = E.newRoom(), r = rng(n);
    for (let i = 0; i < n; i++) E.addPlayer(s, { tok: "b" + i, name: "Bot", bot: true });
    E.startGame(s, r);
    for (let k = 0; s.phase !== "done"; k++) {
      assert.ok(k < 30000, "stuck");
      if (s.phase === "scored") { E.act(s, 0, { t: "next" }, r); continue; }
      E.act(s, s.turn, E.botMove(s), r);
      const all = [...s.pile, ...s.discard, ...s.players.flatMap((p) => [...p.hand, ...(p.melds || []).flatMap((m) => m.cards)])];
      assert.equal(new Set(all.map((x) => x.id)).size, 116);
      assert.equal(all.length, 116);
    }
    assert.ok(s.winners.length);
  }
});
