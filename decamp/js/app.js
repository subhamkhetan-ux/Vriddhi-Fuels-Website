// Decamp — screens.
import * as E from "./engine.js";
import * as R from "./room.js";

const $ = (q) => document.querySelector(q);
const app = $("#app"), modal = $("#modal");
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let room = null, secret = null, v = null, net = { relays: 0 };
let picked = new Set(), known = new Set(), sortBy = "n", sheet = null, seenHand = null, drawn = "";

// ---------------------------------------------------------------- pictures
const ICONS = [
  '<path d="M12 2c1 5 6 7 6 13a6 6 0 0 1-12 0c0-3 2-4 2-7 2 1 3 2 3 4 1-3 2-6 1-10z"/>',
  '<circle cx="12" cy="12" r="5"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4M4 4l3 3M17 17l3 3M20 4l-3 3M7 17l-3 3" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  '<path d="M2 8c4-5 6 5 10 0s6 5 10 0M2 16c4-5 6 5 10 0s6 5 10 0" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>',
  '<path d="M12 1l6 8h-3l5 8h-6v6h-4v-6H4l5-8H6z"/>',
  '<circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M17 7l-3 7-7 3 3-7z"/>',
  '<path d="M7 14a4 4 0 0 1 0-8 5.500 5.500 0 0 1 10.500 1A3.600 3.600 0 0 1 17 14z"/><path d="M8 17v4M12 18v4M16 17v4" stroke="currentColor" stroke-width="2.400" stroke-linecap="round"/>',
];
const svg = (i) => `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${ICONS[i]}</svg>`;
const cardName = (c) => (c.c === E.GUIDE ? "Guide" : c.c === E.STORM ? "Storm" : `${E.COLOURS[c.c]} ${c.n}`);
const face = (c) => (c.c < 4 ? c.n + svg(c.c) : svg(c.c) + (c.c === E.GUIDE ? "Guide" : "Storm"));
const mini = (c) => `<span class="card mini k${c.c}" role="img" aria-label="${cardName(c)}">${face(c)}</span>`;

// The climb: ten camps up a ridge, with everyone's marker on it.
const PATH = [[26, 176], [64, 160], [98, 166], [128, 142], [162, 146], [190, 118], [222, 112], [246, 82], [280, 66], [308, 30]];
function mountain(players = []) {
  const at = {};
  const people = players.map((p) => {
    const i = Math.min(p.camp, 9), [x, y] = PATH[i], k = (at[i] = (at[i] || 0) + 1) - 1;
    return `<g><circle cx="${x}" cy="${y - 17 - k * 17}" r="8.5" fill="#ffcf5c" stroke="#16302e" stroke-width="1.5"/><text x="${x}" y="${y - 13.500 - k * 17}" text-anchor="middle" font-size="10" font-weight="800" fill="#22302e">${esc([...p.name][0].toUpperCase())}</text></g>`;
  }).join("");
  return `<svg class="mount" viewBox="0 -30 340 230" role="img" aria-label="The ten camps on the mountain">
    <path d="M0 200V150L70 95l40 34 74-78 38 30L300 0l40 44v156z" fill="#2c5650"/>
    <path d="M0 200v-14l26-10 38-16 34 6 30-24 34 4 28-28 32-6 24-30 34-16 28-36 32 60v110z" fill="#3b6b62"/>
    <polyline points="${PATH.join(" ")}" fill="none" stroke="#f7f0df" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round"/>
    ${PATH.map(([x, y], i) => `<path d="M${x - 7} ${y + 6}l7-12 7 12z" fill="${i === 9 ? "#ffcf5c" : "#f7f0df"}"/><text x="${x}" y="${y + 18}" text-anchor="middle" font-size="10" font-weight="700" fill="#f7f0df">${i + 1}</text>`).join("")}${people}</svg>`;
}

let toastTimer;
function toast(t) {
  const el = $("#toast");
  el.textContent = t; el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), 2800);
}

// ---------------------------------------------------------------- home
function linkSecret() { return /^#([0-9a-f]{32})$/.exec(location.hash)?.[1] || null; }
function home() {
  room?.close(); room = null; v = null; drawn = ""; closeSheet();
  const invite = linkSecret(), last = R.lastRoom();
  app.innerHTML = `<form class="page">
    <h1>Decamp</h1>
    <p>${invite ? "You're invited to a climb. Enter your name to take a seat." : "Ten camps, one deck, first to the summit. A card game for 2 to 6 friends, each on their own phone."}</p>
    ${mountain()}
    <div class="stack"><label for="name">Your name</label>
    <input class="field" id="name" maxlength="14" autocomplete="nickname" value="${esc(R.myName())}">
    <button class="btn go">${invite ? "Join the climb" : "Start a new room"}</button>
    ${!invite && last ? '<button type="button" class="btn" data-do="resume">Return to your last room</button>' : ""}
    <button type="button" class="link" data-do="rules">How to play</button></div></form>`;
  app.querySelector("form").onsubmit = (e) => {
    e.preventDefault();
    const name = $("#name").value.trim();
    if (!name) { toast("Enter your name first."); $("#name").focus(); return; }
    R.setName(name);
    enter(invite || R.createRoom(name));
  };
}
function enter(sec) {
  room?.close();
  secret = sec; v = null; drawn = ""; picked.clear(); known.clear(); seenHand = null; net = { relays: 0 };
  history.replaceState(null, "", "#" + sec);
  room = R.openRoom(sec, R.myName(), {
    view: (x) => { v = x; render(); },
    status: (n) => { net = n; render(); },
    error: toast,
    refused: (t) => { room?.close(); room = null; history.replaceState(null, "", location.pathname); home(); toast(t); },
  });
  render();
  keepAwake();
}
let lock = null;
async function keepAwake() {
  try { if (room && !document.hidden && (!lock || lock.released)) lock = await navigator.wakeLock.request("screen"); } catch { /* unsupported */ }
}
document.addEventListener("visibilitychange", keepAwake);

const netText = () => (!net.relays ? "Connecting…" : !net.host && net.lost ? "Waiting for the room creator's phone. They need Decamp open on screen." : "");

function lobby() {
  const boss = v.me === 0;
  return `<div class="page"><h2>${boss ? "Gather your party" : "You're in"}</h2>
    <p>${boss ? "Send the invite link to your friends. Keep this page open while you play: your phone deals the cards." : `${esc(v.players[0].name)} will start the climb when everyone is here.`}</p>
    <p class="net">${netText()}</p>
    ${boss ? '<button class="btn go" data-do="invite">Send invite link</button>' : ""}
    <div>${v.players.map((p, i) => `<div class="who"><b>${esc(p.name)}</b><small>${i === 0 ? "dealer" : p.bot ? "computer" : p.on ? "ready" : "away"}</small>${boss && i ? `<button class="link" data-do="remove" data-i="${i}" aria-label="Remove ${esc(p.name)}">Remove</button>` : ""}</div>`).join("")}</div>
    ${boss ? `<div class="stack"><button class="btn" data-do="bot" ${v.players.length >= E.MAX_PLAYERS ? "disabled" : ""}>Add a computer player</button>
      <button class="btn go" data-do="start" ${v.players.length < 2 ? "disabled" : ""}>Start the climb</button></div>` : ""}
    <div><button class="link" data-do="rules">How to play</button><button class="link" data-do="leave">Leave</button></div></div>`;
}

// ---------------------------------------------------------------- table
const myTurn = () => v.phase === "play" && v.turn === v.me;
const sorted = () => [...v.mine].sort(sortBy === "n" ? (a, b) => (a.c > 3) - (b.c > 3) || a.n - b.n || a.c - b.c : (a, b) => a.c - b.c || a.n - b.n);
const selection = () => v.mine.filter((c) => picked.has(c.id));

function table() {
  const me = v.players[v.me], mine = myTurn(), draw = mine && v.step === "draw", play = mine && v.step === "play";
  const sel = selection(), one = sel.length === 1 ? sel[0] : null;
  const canTake = draw && v.top && v.top.c !== E.STORM;
  const camp = Math.min(me.camp, 9);
  const ready = play && !me.melds && sel.length === E.campSize(camp) && !E.solve(E.CAMPS[camp].need, sel, true).missing;
  const cur = v.players[v.turn];
  const headline = draw ? "Your turn: draw" : play ? (me.melds ? "Add cards or discard" : "Pitch or discard") : `${esc(cur.name)}'s turn`;
  const camps = v.players.map((p, i) => ({ p, i })).filter(({ p }) => p.melds);
  return `<div class="game">
    <div><div class="bar"><button class="link" data-do="menu">Menu</button><b>Hand ${v.hand}</b><button class="link" data-do="map">Map</button></div>
      <p class="net" ${netText() ? "" : "hidden"}>${netText()}</p></div>
    <div class="seats">${v.players.map((p, i) => `<button class="seat ${i === v.turn ? "turn" : ""} ${p.on ? "" : "off"}" data-do="seat" data-i="${i}">
      <b>${i === v.me ? "You" : esc(p.name)}</b><small>Camp ${Math.min(p.camp + 1, 10)}</small><small>${p.count} card${p.count === 1 ? "" : "s"}</small>
      <small>${p.snow ? "Snowed in" : p.auto ? "Autopilot" : !p.on ? "Away" : p.melds ? "Pitched" : "&nbsp;"}</small></button>`).join("")}</div>
    <div class="table"><div class="piles">
      <button class="card big back ${draw ? "can" : ""}" data-do="draw" aria-label="Draw from the pile, ${v.pile} cards left">${svg(4)}</button>
      ${v.top ? `<button class="card big k${v.top.c} ${canTake ? "can" : ""}" data-do="take" aria-label="Discard pile: ${cardName(v.top)}">${face(v.top)}</button>` : '<span class="card big none"></span>'}
      <div class="say"><b>${headline}</b>${esc(v.log.at(-1) || "")}</div></div>
      ${camps.map(({ p, i }) => `<section class="camp"><h3>${i === v.me ? "Your camp" : esc(p.name) + "'s camp"}</h3><div class="melds">${p.melds.map((m, k) => {
        const ok = play && me.melds && one && E.fits(m, one);
        return `<button class="meld ${ok ? "fits" : ""}" data-do="hit" data-i="${i}" data-k="${k}" aria-label="${E.groupText([m.t, m.cards.length])}${ok ? ", add your card here" : ""}">${m.cards.map(mini).join("")}</button>`;
      }).join("")}</div></section>`).join("")}</div>
    <div class="goal"><div><b>${me.melds ? "Camp pitched" : `Camp ${camp + 1}: ${E.CAMPS[camp].name}`}</b>${me.melds ? "Pick a card, then tap a glowing group to add it." : E.campText(camp)}</div>
      ${me.melds ? "" : ready ? '<button class="btn go" data-do="lay">Pitch camp</button>' : `<button class="btn" data-do="hint">Find it</button>`}</div>
    <div class="dock"><div class="hand">${sorted().map((c) => `<button class="card k${c.c} ${picked.has(c.id) ? "on" : ""} ${known.size && !known.has(c.id) ? "new" : ""}" data-do="pick" data-id="${c.id}" aria-pressed="${picked.has(c.id)}" aria-label="${cardName(c)}">${face(c)}</button>`).join("")}</div>
      <div class="acts"><button class="btn" data-do="sort">Sort by ${sortBy === "n" ? "colour" : "number"}</button>
      <button class="btn ${play && one ? "go" : ""}" data-do="discard" ${play && one ? "" : "disabled"}>Discard</button></div></div></div>`;
}

function render() {
  if (!room) return;
  let html;
  if (!v) html = `<div class="page"><h2>Finding your room</h2><p>${netText() || "Taking your seat…"}</p><p>The person who made the room needs to have it open on their phone.</p><button class="btn" data-do="leave">Back</button></div>`;
  else if (v.phase === "lobby") html = lobby();
  else {
    const ids = new Set(v.mine.map((c) => c.id));
    for (const id of picked) if (!ids.has(id)) picked.delete(id);
    html = table();
    known = ids;
  }
  if (html !== drawn) {            // heartbeats repeat the same view: leave the page alone
    const was = document.activeElement?.closest?.("[data-do]")?.dataset, old = $(".table")?.scrollTop;
    app.innerHTML = drawn = html;
    if (old) $(".table") && ($(".table").scrollTop = old);
    if (was) app.querySelector(`[data-do="${was.do}"]${was.id ? `[data-id="${was.id}"]` : ""}${was.i ? `[data-i="${was.i}"]` : ""}`)?.focus({ preventScroll: true });
  }
  if (!v) return;
  const over = v.phase === "scored" || v.phase === "done";
  const key = v.hand + v.phase;
  if (over && seenHand !== key) { seenHand = key; showScores(); }
  if (!over && sheet === "scores") closeSheet();
}

// ---------------------------------------------------------------- dialogs
let backTo = null;
function openSheet(kind, html) {
  if (!sheet) backTo = document.activeElement;
  sheet = kind;
  modal.innerHTML = `<div class="veil"><div class="sheet" role="dialog" aria-modal="true" tabindex="-1">${html}</div></div>`;
  modal.querySelector(".sheet").focus({ preventScroll: true });
}
function closeSheet() { sheet = null; modal.innerHTML = ""; if (backTo?.isConnected) backTo.focus({ preventScroll: true }); }
const closeBtn = '<button class="btn" data-do="close">Close</button>';

function showScores() {
  const done = v.phase === "done", names = done && v.winners.map((i) => (i === v.me ? "You" : esc(v.players[i].name)));
  const order = v.players.map((p, i) => ({ p, i, r: v.result?.[i] })).sort((a, b) => b.p.camp - a.p.camp || a.p.score - b.p.score);
  openSheet("scores", `<h2>${done ? `${names.join(" and ")} reached the summit!` : `Hand ${v.hand} is over`}</h2>
    <div style="background:var(--night);border-radius:14px;overflow:hidden">${mountain(v.players)}</div>
    <table><tr><th>Climber</th><th>This hand</th><th>Penalty</th><th>Next</th></tr>${order.map(({ p, i, r }) => `<tr><td><b>${i === v.me ? "You" : esc(p.name)}</b><br>${r.out ? "Went out" : r.up ? "Climbed" : "Stayed put"}</td><td>+${r.pts}</td><td>${p.score}</td><td>${p.camp >= 10 ? "Summit" : "Camp " + (p.camp + 1)}</td></tr>`).join("")}</table>
    ${done ? (v.me === 0 ? '<button class="btn go" data-do="start">Climb again</button>' : `<p>${esc(v.players[0].name)} can start another climb.</p>`) : '<button class="btn go" data-do="next">Deal the next hand</button>'}
    ${done ? '<button class="link" data-do="leave">Leave the room</button>' : ""}`);
}
const rules = () => openSheet("rules", `<h2>How to play</h2>
  <p>Climb ten camps before anyone else. Each camp asks for certain groups of cards.</p>
  <ul><li><b>Draw</b> one card, from the pile or the top discard.</li>
  <li><b>Pitch camp</b> when you hold all the groups: select those cards and tap Pitch camp. "Find it" selects them for you.</li>
  <li><b>Add</b> spare cards to any group on the table, once your own camp is pitched.</li>
  <li><b>Discard</b> one card to end your turn. The hand ends when someone has no cards left.</li></ul>
  <p>If you pitched camp, you move up one. If not, you try the same camp again. Cards left in your hand are penalty points; when two people reach the summit together, the lower penalty wins.</p>
  <ul><li><b>Guide</b> stands in for any card. Penalty 20.</li><li><b>Storm</b> makes a player of your choice miss a turn when you discard it. Penalty 15.</li><li>Number cards cost their own number.</li></ul>
  <h2>The camps</h2><ol>${E.CAMPS.map((c, i) => `<li class="${v?.players?.[v.me]?.camp === i ? "now" : ""}">${c.name}: ${E.campText(i)}</li>`).join("")}</ol>${closeBtn}`);

async function invite() {
  const url = location.href;
  try {
    if (navigator.share) await navigator.share({ title: "Decamp", text: "Join my card climb on Decamp:", url });
    else { await navigator.clipboard.writeText(url); toast("Invite link copied. Paste it to your friends."); }
  } catch (e) {
    if (e.name !== "AbortError") openSheet("link", `<h2>Invite link</h2><p style="overflow-wrap:anywhere;user-select:all">${esc(url)}</p>${closeBtn}`);
  }
}
function discard(id) {
  const c = v.mine.find((x) => x.id === id);
  const targets = v.players.map((p, i) => ({ p, i })).filter(({ p, i }) => i !== v.me && !p.snow);
  if (c?.c === E.STORM && v.mine.length > 1 && targets.length > 1) {
    openSheet("storm", `<h2>Who gets the Storm?</h2><p>They miss their next turn.</p>${targets.map(({ p, i }) => `<button class="btn" data-do="storm" data-id="${id}" data-i="${i}">${esc(p.name)}, camp ${p.camp + 1}</button>`).join("")}<button class="link" data-do="close">Cancel</button>`);
  } else room.act({ t: "discard", id });
}

const DO = {
  rules, invite, leave: () => { history.replaceState(null, "", location.pathname); home(); }, close: closeSheet,
  resume: () => enter(R.lastRoom()),
  bot: () => room.admin.addBot(), remove: (d) => room.admin.remove(+d.i),
  start: () => room.admin.start(), next: () => room.act({ t: "next" }),
  menu: () => openSheet("menu", `<h2>Menu</h2><button class="btn" data-do="rules">How to play</button><button class="btn" data-do="invite">Share room link</button><button class="btn" data-do="leave">Leave the table</button><p>Your seat is kept. Open the same link to come back.</p><button class="link" data-do="close">Back to the game</button>`),
  map: () => (v.phase === "play" ? openSheet("map", `<h2>The climb so far</h2><div style="background:var(--night);border-radius:14px">${mountain(v.players)}</div><table><tr><th>Climber</th><th>Camp</th><th>Penalty</th></tr>${v.players.map((p) => `<tr><td>${esc(p.name)}</td><td>${p.camp + 1}</td><td>${p.score}</td></tr>`).join("")}</table>${closeBtn}`) : showScores()),
  seat: (d) => {
    const p = v.players[d.i];
    if (v.me !== 0 || p.bot || +d.i === 0) return;
    openSheet("seat", `<h2>${esc(p.name)}</h2><p>${p.auto ? "The computer is playing for them. Hand the seat back when they return." : "If they had to go, the computer can play their turns until they return."}</p><button class="btn go" data-do="auto" data-i="${d.i}">${p.auto ? "Give back their seat" : "Let the computer play"}</button><button class="link" data-do="close">Cancel</button>`);
  },
  auto: (d) => { closeSheet(); room.admin.auto(+d.i); },
  draw: () => (myTurn() ? room.act({ t: "draw", from: "pile" }) : toast("It isn't your turn yet.")),
  take: () => { if (myTurn() && v.step === "draw") room.act({ t: "draw", from: "discard" }); },
  pick: (d) => { const id = +d.id; picked.has(id) ? picked.delete(id) : picked.add(id); render(); },
  sort: () => { sortBy = sortBy === "n" ? "c" : "n"; render(); },
  hint: () => {
    const camp = v.players[v.me].camp, r = E.solve(E.CAMPS[camp].need, v.mine);
    if (r.missing) return toast(`Not yet: you're ${r.missing} card${r.missing > 1 ? "s" : ""} short.`);
    picked = new Set(r.melds.flatMap((m) => m.cards.map((c) => c.id)));
    render();
    if (!myTurn() || v.step === "draw") toast("You have it! Pitch camp after you draw.");
  },
  lay: () => room.act({ t: "lay", ids: [...picked] }),
  hit: (d) => { const c = selection(); if (c.length === 1 && myTurn() && v.step === "play") room.act({ t: "hit", id: c[0].id, seat: +d.i, meld: +d.k }); },
  discard: () => { const c = selection(); if (c.length === 1) discard(c[0].id); },
  storm: (d) => { closeSheet(); room.act({ t: "discard", id: +d.id, target: +d.i }); },
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-do]");
  if (b && !b.disabled) DO[b.dataset.do]?.(b.dataset);
  else if (e.target.classList.contains("veil") && sheet !== "scores") closeSheet();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sheet && sheet !== "scores") closeSheet(); });
window.addEventListener("hashchange", () => { if (linkSecret() !== secret || !room) boot(); });

// Reopening your own room, or a link you already joined, goes straight back in.
function boot() {
  const s = linkSecret();
  if (s && R.myName() && (R.isHost(s) || R.lastRoom() === s)) enter(s);
  else home();
}
boot();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
