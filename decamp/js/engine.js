// Decamp — rules engine. Pure logic: no DOM, no network, so it runs in node tests too.
// Card: {id, n, c}. c 0-3 = trail colour with n 1-13; c 4 = Guide (wild); c 5 = Storm.
export const GUIDE = 4, STORM = 5, TOP = 13, HAND = 10, MAX_PLAYERS = 6;
export const COLOURS = ["Ember", "Marigold", "River", "Pine"];

// Group types: set = same number, run = numbers in a row, col = one colour,
// trail = numbers in a row AND one colour.
export const CAMPS = [      // easiest first, by simulated success rate
  { name: "Trailhead", need: [["set", 3], ["run", 3]] },
  { name: "Orchard Wall", need: [["col", 5]] },
  { name: "Two Meadows", need: [["col", 4], ["col", 4]] },
  { name: "Twin Paths", need: [["run", 4], ["run", 3]] },
  { name: "Ridge Walk", need: [["trail", 4]] },
  { name: "Tea Stall", need: [["set", 4], ["run", 3]] },
  { name: "Three Cairns", need: [["run", 3], ["set", 3], ["set", 3]] },
  { name: "High Camp", need: [["run", 5], ["set", 4]] },
  { name: "Ice Steps", need: [["trail", 4], ["set", 3]] },
  { name: "Summit", need: [["trail", 4], ["set", 4]] },
];
export const groupText = ([t, n]) => ({
  set: `${n} of a number`, run: `run of ${n}`, col: `${n} of one colour`, trail: `one-colour run of ${n}`,
}[t]);
export const campText = (i) => CAMPS[i].need.map(groupText).join(" + ");
export const points = (c) => (c.c === GUIDE ? 20 : c.c === STORM ? 15 : c.n);
export const handPoints = (h) => h.reduce((s, c) => s + points(c), 0);

const fail = (m) => { throw new Error(m); };
function shuffle(a, rnd) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export function deck() {
  const d = [];
  const add = (n, c) => d.push({ id: d.length, n, c });
  for (let copy = 0; copy < 2; copy++) for (let c = 0; c < 4; c++) for (let n = 1; n <= TOP; n++) add(n, c);
  for (let i = 0; i < 8; i++) add(0, GUIDE);
  for (let i = 0; i < 4; i++) add(0, STORM);
  return d;
}

// ---------------------------------------------------------------- solver
// Finds the assignment of `cards` to the camp's groups that is missing the
// fewest cards. missing 0 = the camp can be pitched, and `melds` holds it.
// `thorough` also tries a Guide where a number card would fit; needed only to
// rule on a player's exact selection.
export function solve(need, cards, thorough = false) {
  const order = need.map((g, i) => ({ t: g[0], n: g[1], i }))
    .sort((a, b) => "trail col run set".indexOf(a.t) - "trail col run set".indexOf(b.t) || b.n - a.n);
  const wilds = cards.filter((c) => c.c === GUIDE);
  const by = Array.from({ length: TOP + 1 }, () => []);
  for (const c of cards) if (c.c < 4) by[c.n].push(c);
  const used = new Set();
  let best = { missing: Infinity, value: -1, melds: null };
  const picked = [];

  function emit() {
    let w = 0, value = 0;
    for (const g of picked) for (const c of g.slots) c ? (value += c.n) : w++;
    const missing = Math.max(0, w - wilds.length);
    if (missing > best.missing || (missing === best.missing && value <= best.value)) return;
    // A group made only of Guides has no number or colour, so it cannot stand.
    if (!missing && picked.some((g) => g.slots.every((c) => !c))) return;
    let k = 0;
    best = {
      missing, value,
      melds: missing ? null : picked.map((g) => ({
        i: g.i, t: g.t, lo: g.lo, cards: g.slots.map((c) => c || wilds[k++]),
      })).sort((a, b) => a.i - b.i).map(({ t, lo, cards }) => ({ t, lo, cards })),
    };
  }
  const gaps = () => picked.reduce((s, g) => s + g.slots.filter((c) => !c).length, 0);

  function group(k) {
    if (k === order.length) return emit();
    if (gaps() - wilds.length > best.missing) return;
    const { t, n, i } = order[k];
    const place = (slots, lo) => {
      slots.forEach((c) => c && used.add(c.id));
      picked.push({ i, t, lo, slots });
      group(k + 1);
      picked.pop();
      slots.forEach((c) => c && used.delete(c.id));
    };
    const free = (list) => list.filter((c) => !used.has(c.id));
    if (t === "set") {
      for (let v = 1; v <= TOP; v++) {
        const f = free(by[v]).slice(0, n);
        if (f.length) place([...f, ...Array(n - f.length).fill(null)], 0);
      }
    } else if (t === "col") {
      for (let c = 0; c < 4; c++) {
        const f = free(by.flat().filter((x) => x.c === c)).sort((a, b) => b.n - a.n).slice(0, n);
        if (f.length) place([...f, ...Array(n - f.length).fill(null)], 0);
      }
    } else {
      for (const c of t === "trail" ? [0, 1, 2, 3] : [null]) {
        for (let lo = 1; lo + n - 1 <= TOP; lo++) {
          const walk = (slots) => {
            if (slots.length === n) { if (slots.some(Boolean)) place(slots, lo); return; }
            const hit = free(by[lo + slots.length]).find((x) => c === null || x.c === c);
            if (hit) walk([...slots, hit]);
            if (!hit || thorough) walk([...slots, null]);
          };
          walk([]);
        }
      }
    }
  }
  group(0);
  // Nothing useful in hand at all: every slot is missing.
  if (best.missing === Infinity) best.missing = need.reduce((s, g) => s + g[1], 0);
  return best;
}
export const campSize = (i) => CAMPS[i].need.reduce((s, g) => s + g[1], 0);

// Where `card` may join a meld already on the table: null, "end" or "start".
export function fits(meld, card) {
  if (card.c === STORM) return null;
  const wild = card.c === GUIDE;
  const base = meld.cards.find((c) => c.c < 4);
  if (meld.t === "set") return wild || card.n === base.n ? "end" : null;
  if (meld.t === "col") return wild || card.c === base.c ? "end" : null;
  if (meld.t === "trail" && !wild && card.c !== base.c) return null;
  const hi = meld.lo + meld.cards.length - 1;
  if (hi < TOP && (wild || card.n === hi + 1)) return "end";
  if (meld.lo > 1 && (wild || card.n === meld.lo - 1)) return "start";
  return null;
}

// ---------------------------------------------------------------- game
export const newRoom = () => ({ v: 1, phase: "lobby", players: [], log: [], hand: 0 });

export function addPlayer(s, { tok, name, bot = false }) {
  if (s.phase !== "lobby") fail("This climb has already started.");
  if (s.players.length >= MAX_PLAYERS) fail("This room is full.");
  name = String(name || "").replace(/\s+/g, " ").trim().slice(0, 14) || "Climber";
  let unique = name, k = 2;
  while (s.players.some((p) => p.name.toLowerCase() === unique.toLowerCase())) unique = `${name} ${k++}`;
  s.players.push({ tok, name: unique, bot, auto: false, camp: 0, score: 0, hand: [], melds: null, snow: false });
  s.v++;
}
export function removePlayer(s, seat) {
  if (s.phase !== "lobby") fail("The climb has already started.");
  s.players.splice(seat, 1);
  s.v++;
}
const say = (s, m) => { s.log.push(m); if (s.log.length > 30) s.log.shift(); };

export function startGame(s, rnd = Math.random) {
  if (s.phase !== "lobby" && s.phase !== "done") fail("The climb has already started.");
  if (s.players.length < 2) fail("You need at least two players.");
  for (const p of s.players) Object.assign(p, { camp: 0, score: 0 });
  s.hand = 0; s.log = []; s.winners = null;
  s.dealer = Math.floor(rnd() * s.players.length);
  deal(s, rnd);
}
export function deal(s, rnd = Math.random) {
  s.hand++;
  s.phase = "play";
  s.pile = shuffle(deck(), rnd);
  for (const p of s.players) Object.assign(p, { hand: s.pile.splice(0, HAND), melds: null, snow: false });
  const first = s.pile.findIndex((c) => c.c < 4);
  s.discard = s.pile.splice(first, 1);
  s.dealer = (s.dealer + 1) % s.players.length;
  s.turn = s.dealer;
  s.step = "draw";
  s.result = null;
  say(s, `Hand ${s.hand} — ${s.players[s.turn].name} starts`);
  s.v++;
}
function refill(s, rnd) {
  if (s.pile.length || s.discard.length < 2) return;
  const top = s.discard.pop();
  s.pile = shuffle(s.discard, rnd);
  s.discard = [top];
}
function endHand(s, out) {
  s.result = s.players.map((p, i) => {
    const pts = handPoints(p.hand), up = !!p.melds;
    p.score += pts;
    if (up) p.camp++;
    return { pts, up, out: i === out };
  });
  say(s, out === null ? "No cards left to draw — hand over" : `${s.players[out].name} went out`);
  s.phase = "scored";
  const top = s.players.map((_, i) => i).filter((i) => s.players[i].camp >= CAMPS.length);
  if (top.length) {
    const low = Math.min(...top.map((i) => s.players[i].score));
    s.winners = top.filter((i) => s.players[i].score === low);
    s.phase = "done";
  }
}
function advance(s) {
  s.step = "draw";
  for (;;) {
    s.turn = (s.turn + 1) % s.players.length;
    const p = s.players[s.turn];
    if (!p.snow) return;
    p.snow = false;
    say(s, `${p.name} is snowed in and misses a turn`);
  }
}

// Applies one player's move, or throws with a message meant for that player.
export function act(s, seat, a, rnd = Math.random) {
  if (a.t === "next") {
    if (s.phase !== "scored") return s;      // two people tapping it together is fine
    deal(s, rnd);
    return s;
  }
  if (s.phase !== "play") fail("No hand is being played.");
  if (seat !== s.turn) fail("It isn't your turn.");
  const p = s.players[seat];
  const own = (id) => p.hand.find((c) => c.id === id) || fail("That card isn't in your hand.");
  const drop = (ids) => { p.hand = p.hand.filter((c) => !ids.includes(c.id)); };

  if (a.t === "draw") {
    if (s.step !== "draw") fail("You have already drawn.");
    if (a.from === "discard") {
      const top = s.discard.at(-1);
      if (!top) fail("The discard pile is empty.");
      if (top.c === STORM) fail("A Storm can't be picked up.");
      p.hand.push(s.discard.pop());
      say(s, `${p.name} took the discard`);
    } else {
      refill(s, rnd);
      if (!s.pile.length) endHand(s, null);
      else { p.hand.push(s.pile.pop()); say(s, `${p.name} drew a card`); }
    }
    if (s.phase === "play") s.step = "play";
    s.v++;
    return s;
  }
  if (s.step !== "play") fail("Draw a card first.");

  if (a.t === "lay") {
    if (p.melds) fail("You have already pitched camp this hand.");
    const ids = [...new Set(Array.isArray(a.ids) ? a.ids : [])];
    const cards = ids.map(own);
    if (cards.length !== campSize(p.camp) || cards.some((c) => c.c === STORM)) fail(`You need: ${campText(p.camp)}.`);
    const r = solve(CAMPS[p.camp].need, cards, true);
    if (r.missing) fail(`Those cards don't make: ${campText(p.camp)}.`);
    p.melds = r.melds;
    drop(ids);
    say(s, `${p.name} pitched camp ${p.camp + 1}!`);
  } else if (a.t === "hit") {
    if (!p.melds) fail("Pitch your own camp before adding cards.");
    const card = own(a.id);
    const meld = s.players[a.seat]?.melds?.[a.meld] || fail("That group isn't on the table.");
    const where = fits(meld, card) || fail("That card doesn't fit there.");
    if (where === "end") meld.cards.push(card);
    else { meld.cards.unshift(card); meld.lo--; }
    drop([card.id]);
    say(s, `${p.name} added to ${a.seat === seat ? "their own" : s.players[a.seat].name + "'s"} camp`);
  } else if (a.t === "discard") {
    const card = own(a.id);
    const last = p.hand.length === 1;
    if (card.c === STORM && !last) {
      const targets = s.players.map((_, i) => i).filter((i) => i !== seat && !s.players[i].snow);
      if (targets.length) {
        const to = targets.length === 1 ? targets[0] : a.target;
        if (!targets.includes(to)) fail("Choose who gets the Storm.");
        s.players[to].snow = true;
        say(s, `${p.name} sent a Storm at ${s.players[to].name}`);
      }
    }
    drop([card.id]);
    s.discard.push(card);
    if (p.hand.length) advance(s);
  } else fail("Unknown move.");

  if (!p.hand.length) endHand(s, seat);
  s.v++;
  return s;
}

// What one seat may see: never another hand, never the pile, never a token.
export function view(s, seat) {
  return {
    v: s.v, phase: s.phase, hand: s.hand, me: seat, turn: s.turn, step: s.step,
    log: s.log.slice(-8), result: s.result, winners: s.winners,
    pile: s.pile?.length || 0, top: s.discard?.at(-1) || null, under: s.discard?.length || 0,
    mine: s.players[seat]?.hand || [],
    players: s.players.map((p) => ({
      name: p.name, bot: p.bot, auto: p.auto, camp: p.camp, score: p.score,
      count: p.hand.length, melds: p.melds, snow: p.snow,
    })),
  };
}

// ---------------------------------------------------------------- computer player
export function findHit(s, hand) {
  for (const card of [...hand].sort((a, b) => points(b) - points(a))) {
    for (let seat = 0; seat < s.players.length; seat++) {
      const melds = s.players[seat].melds || [];
      for (let m = 0; m < melds.length; m++) if (fits(melds[m], card)) return { t: "hit", id: card.id, seat, meld: m };
    }
  }
  return null;
}
export function botMove(s) {
  const p = s.players[s.turn], need = CAMPS[p.camp].need;
  if (s.step === "draw") {
    const top = s.discard.at(-1);
    let take = false;
    if (top && top.c !== STORM) {
      if (p.melds) take = !!findHit(s, [top]);
      else take = top.c === GUIDE || solve(need, [...p.hand, top]).missing < solve(need, p.hand).missing;
    }
    return { t: "draw", from: take ? "discard" : "pile" };
  }
  if (!p.melds) {
    const r = solve(need, p.hand);
    if (!r.missing) return { t: "lay", ids: r.melds.flatMap((m) => m.cards.map((c) => c.id)) };
  } else {
    const h = findHit(s, p.hand);
    if (h) return h;
  }
  const storm = p.hand.find((c) => c.c === STORM);
  if (storm) {
    const target = s.players.map((q, i) => ({ q, i })).filter(({ q, i }) => i !== s.turn && !q.snow)
      .sort((a, b) => b.q.camp - a.q.camp || a.q.hand.length - b.q.hand.length)[0]?.i;
    return { t: "discard", id: storm.id, target };
  }
  let pick = null;
  for (const c of p.hand) {
    if (c.c === GUIDE && p.hand.length > 1) continue;
    const missing = p.melds ? 0 : solve(need, p.hand.filter((x) => x !== c)).missing;
    if (!pick || missing < pick.missing || (missing === pick.missing && points(c) > points(pick.c))) pick = { c, missing };
  }
  return { t: "discard", id: (pick?.c || p.hand[0]).id };
}
