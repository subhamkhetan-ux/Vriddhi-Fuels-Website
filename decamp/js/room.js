// Decamp — a room. The creator's phone is the dealer: it holds the real game and
// sends every player only what they may see. Everyone else is a thin client.
import * as E from "./engine.js";
import { connect, randomId } from "./net.js";

const load = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
export const myName = () => load("decamp:name") || "";
export const setName = (n) => save("decamp:name", n);
export const lastRoom = () => load("decamp:last");
export const isHost = (secret) => !!load("decamp:host:" + secret);
function myToken() {
  let t = load("decamp:tok");
  if (!t) save("decamp:tok", t = randomId());
  return t;
}
const AWAY_MS = 16000;

export function createRoom(name) {
  const secret = randomId();
  for (const k of Object.keys(localStorage)) if (k.startsWith("decamp:host:")) localStorage.removeItem(k);
  const s = E.newRoom();
  E.addPlayer(s, { tok: myToken(), name });
  save("decamp:host:" + secret, s);
  return secret;
}

// Returns { act, admin, close }. `ui` gets view(v), error(text), status({...}).
export function openRoom(secret, name, ui) {
  save("decamp:last", secret);
  return isHost(secret) ? hostRoom(secret, ui) : guestRoom(secret, name, ui);
}

function hostRoom(secret, ui) {
  const s = load("decamp:host:" + secret);
  const seen = {};                 // tok -> last time heard
  const acks = {};                 // tok -> result of their latest move
  let net = null, botTimer = null, closed = false;
  const here = (p, i) => i === 0 || p.bot || Date.now() - (seen[p.tok] || 0) < AWAY_MS;
  const viewFor = (i) => {
    const v = E.view(s, i);
    v.players.forEach((p, k) => { p.on = here(s.players[k], k); });
    return v;
  };
  const sendTo = (i) => net?.toPlayer(s.players[i].tok, { t: "view", view: viewFor(i), ack: acks[s.players[i].tok] });
  function publish() {
    save("decamp:host:" + secret, s);
    s.players.forEach((p, i) => { if (i && !p.bot) sendTo(i); });
    ui.view(viewFor(0));
    runBot();
  }
  function runBot() {
    clearTimeout(botTimer);
    if (closed || s.phase !== "play") return;
    const p = s.players[s.turn];
    if (!p.bot && !p.auto) return;
    botTimer = setTimeout(() => { E.act(s, s.turn, E.botMove(s)); publish(); }, 1100);
  }
  function onMessage(m) {
    if (typeof m.tok !== "string") return;
    const back = !(Date.now() - (seen[m.tok] || 0) < AWAY_MS);
    seen[m.tok] = Date.now();
    let i = s.players.findIndex((p) => p.tok === m.tok);
    if (m.t === "hello") {
      if (i < 0) {
        try { E.addPlayer(s, { tok: m.tok, name: m.name }); } catch (e) { net.toPlayer(m.tok, { t: "no", text: e.message }); return; }
        return publish();
      }
      // A returning player takes their seat back from the computer.
      if (back && s.players[i].auto) { s.players[i].auto = false; s.v++; }
      return back ? publish() : sendTo(i);
    }
    if (m.t === "act" && i > 0) {
      if (acks[m.tok]?.id === m.id) return sendTo(i);       // a resend: already dealt with
      try { E.act(s, i, m.a || {}); acks[m.tok] = { id: m.id }; publish(); }
      catch (e) { acks[m.tok] = { id: m.id, err: e.message }; sendTo(i); }
    }
  }
  connect(secret, { host: true, onMessage, onStatus: (n) => ui.status({ relays: n, host: true }) })
    .then((n) => { net = n; if (closed) n.close(); else publish(); });
  ui.view(viewFor(0));
  const beat = setInterval(() => { s.players.forEach((p, i) => { if (i && !p.bot) sendTo(i); }); ui.view(viewFor(0)); }, 5000);
  runBot();

  const guard = (fn) => { try { fn(); publish(); } catch (e) { ui.error(e.message); } };
  return {
    act: (a) => guard(() => E.act(s, 0, a)),
    admin: {
      start: () => guard(() => E.startGame(s)),
      addBot: () => guard(() => {
        const free = ["Tashi", "Marmot", "Yak", "Juniper", "Pebble"].find((n) => !s.players.some((p) => p.name === n));
        E.addPlayer(s, { tok: "bot-" + randomId(4), name: free, bot: true });
      }),
      remove: (i) => guard(() => { const p = s.players[i]; E.removePlayer(s, i); if (!p.bot) net?.toPlayer(p.tok, { t: "no", text: "You were removed from this room." }); }),
      auto: (i) => guard(() => { s.players[i].auto = !s.players[i].auto; s.v++; }),
    },
    close: () => { closed = true; clearTimeout(botTimer); clearInterval(beat); net?.close(); },
  };
}

function guestRoom(secret, name, ui) {
  const tok = myToken();
  let net = null, pending = null, lastV = 0, heard = 0, relays = 0, closed = false, refused = false;
  const status = () => ui.status({ relays, host: false, lost: Date.now() - heard > AWAY_MS });
  function onMessage(m) {
    heard = Date.now();
    if (m.t === "no") { refused = true; ui.refused(m.text); return; }
    if (m.t !== "view") return;
    if (pending && m.ack?.id === pending.id) {
      if (m.ack.err) ui.error(m.ack.err);
      pending = null;
    }
    if (m.view.v >= lastV) { lastV = m.view.v; ui.view(m.view); }
    status();
  }
  const hello = () => { if (!refused) net?.toHost({ t: "hello", tok, name }); };
  connect(secret, { host: false, tok, onMessage, onStatus: (n) => { const up = n > relays; relays = n; status(); if (up) setTimeout(hello, 250); } })
    .then((n) => { net = n; if (closed) n.close(); else hello(); });
  const beat = setInterval(() => { hello(); status(); }, 5000);
  // Relays may drop a message, so a move is repeated until the dealer confirms it.
  const retry = setInterval(() => { if (pending) net?.toHost({ t: "act", tok, ...pending }); }, 1500);
  const wake = () => { if (!document.hidden) hello(); };
  document.addEventListener("visibilitychange", wake);
  return {
    act: (a) => {
      if (pending) return;
      pending = { id: randomId(6), a };
      net?.toHost({ t: "act", tok, ...pending });
    },
    close: () => { closed = true; clearInterval(beat); clearInterval(retry); document.removeEventListener("visibilitychange", wake); net?.close(); },
  };
}
