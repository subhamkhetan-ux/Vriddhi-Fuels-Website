// The Tanker Decanting app: home screen, stock screenshots, invoices and
// settings. The decanting wizard is in wizard.js, the log and reports in
// views.js; the rules they all share are in core.js.

import { cardBox, fromServer,
  PRODUCTS, chamberLayout, chamberSeconds, chambersLeft, chartFromRows, chartIssues, chartMaxCm, dipAtLitres, fillLimit, fmtMinSec, invoiceStatus, istDate, layoutsText,
  litresAtDip, newTankId, normTT, ownTT, parseLayouts, planIndents, productKey, readingFrom, roomOf, round2, staleDraft, stockProof, tankProblems, tankStage, transportOptions, usedChambers,
} from './core.js';
import { DIP_CHART } from './dipchart.js';
import {
  cloudEnabled, cloudMonths, clearDevice, dropDraft, initStore, loadMonths, meterNow, monthFiles, onChange, onSessionReplaced, ownerSignIn, ownerSignOut, appSignIn,
  refreshNow, saveConfig, saveDevice, saveInvoice, saveTankReading, state,
} from './store.js';
import { KEEP_OPTIONS } from './archive.js';
import { bigScreen,
  ago, ask, bandBadge, closeSheet, confBadge, esc, fmtDip, fmtKL, fmtL, fmtNum, fmtSigned, fmtTime, fmtWhen,
  openSheet, productChip, productShort, tankGauge, toast, truckStrip,
} from './ui.js';
import { forgetWizard, openWizard, renderWizard, startSession, wizardActive } from './wizard.js';
import { renderLog, renderReports } from './views.js';
import { renderPlan } from './plan.js';
import { renderMonitor } from './monitor.js';
import { decantScene, keepScenes, runScenes, takeScenes } from './scene.js';
import { clearShots, keepShot, tidyShots } from './shots.js';
import { THEMES, initTheme, nextTheme, onTheme, setTheme, themeChoice, themeIcon, themeLabel } from './theme.js';
import { initTv } from './tv.js';

export const APP = { tab: 'home', showOlder: false };

// what a tank added in Settings starts from when there's no other to copy
const DEFAULT_TANK = { product: 'HSD', capacity: 20000, fillTo: 20500 };

// ---------------------------------------------------------------------------
// Shared lookups
// ---------------------------------------------------------------------------

export const tanks = () => state.settings.tanks;
export const tankById = (id) => tanks().find((t) => t.id === id);
// A tank removed in Settings still names its old decantations.
export const tankName = (id) => {
  const t = tankById(id);
  if (t) return `Tank ${t.no}`;
  const gone = (state.settings.retiredTanks || []).find((x) => x.id === id);
  return gone?.no ? `Tank ${gone.no} (removed)` : esc(String(id ?? ''));   // (a tank id from the cloud goes into the page)
};

// An invoice's chambers: from the invoice, else — for one of our own TTs — from
// our list. Transport TTs' chambers aren't kept (they follow a standard layout).
export function layoutFor(inv) {
  const own = ownTT(inv.tt_no, state.settings);
  return chamberLayout(inv, own ? { chambers: own.chambers.map((qty_kl, i) => ({ no: i + 1, qty_kl })) } : null);
}

// A draft whose tanks are taken already: the tank stock server runs it (they
// wait for the truck to start), or it is set up to decant tank by tank.
export function reservingDraft(s) {
  const d = s?.data || {};
  return s?.status === 'draft' && Boolean(d.tanks?.length)
    && ((d.auto && !d.auto.released) || d.step === 'decant');
}

// Tanks taken by a truck being decanted — decanting now, settling, or next in
// line for it (another truck can't use them). A tank whose stock after has
// been read is free again.
export function busyTanks(exceptId = null) {
  const busy = new Map();
  for (const s of state.sessions) {
    if (s.id === exceptId || !(['decanting', 'settling'].includes(s.status) || reservingDraft(s))) continue;
    for (const t of s.data?.tanks || []) if (tankStage(s, t) !== 'read') busy.set(t.tank, s);
  }
  return busy;
}

export function isStale(reading) {
  if (!reading?.readingAt) return true;
  return (Date.now() - Date.parse(reading.readingAt)) / 60000 > state.settings.staleMinutes;
}

// A stored reading from what the screenshot showed (or what was typed).
export function makeReading(tankId, r, source, extra = {}) {
  return readingFrom(tankById(tankId), r, source, state.chart, extra);
}

// ---------------------------------------------------------------------------
// Reading an automation screenshot (used by the stock button and the wizard)
// ---------------------------------------------------------------------------

export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    input.onchange = () => { resolve(input.files?.[0] || null); input.remove(); };
    document.body.append(input);
    input.click();
    // a cancelled picker fires no event; the promise just stays pending
  });
}

// Pick a screenshot, read it and let the user check what was found. The
// figures are saved; the picture is kept for the day (on this phone and, shrunk,
// in the cloud), so a result picture made on any phone that day shows it (shots.js).
// Resolves {readings: {tankId: reading}} or null.
export async function readScreenshot({ want = null } = {}) {
  const file = await pickFile('image/*');
  if (!file) return null;
  return new Promise((resolve) => {
    let result = null;
    openSheet('Reading the screenshot', (body) => {
      body.innerHTML = `<div class="hint" id="rsState">Loading the text reader…</div><div class="progress"><i id="rsBar"></i></div>
        <img class="full" id="rsImg" alt="" style="margin-top:12px;max-height:200px;object-fit:contain">`;
      const url = URL.createObjectURL(file);
      body.querySelector('#rsImg').src = url;
      (async () => {
        try {
          const { readAutomationPhoto } = await import('./ocr.js');
          // when the picture was taken (a photo's file time), for a time whose date didn't read
          const taken = file.lastModified > 0 && file.lastModified <= Date.now() ? file.lastModified : Date.now();
          const parsed = await readAutomationPhoto(file, {
            tanks: tanks(), chart: state.chart, dateOrder: state.settings.dateOrder, now: taken,
            onProgress: (f, label) => {
              const bar = body.querySelector('#rsBar');
              if (bar) bar.style.width = `${Math.round(f * 100)}%`;
              const st = body.querySelector('#rsState');
              if (st) st.textContent = label;
            },
          });
          showFound(body, parsed, url);
        } catch (e) {
          body.innerHTML = `<div class="banner bad">Couldn't read this picture: ${esc(e.message || e)}</div>
            <div class="hint">You can still type the stock in litres or as a dip.</div>
            <div class="row-actions"><button class="btn" data-close2>Close</button></div>`;
          body.querySelector('[data-close2]').onclick = () => closeSheet();
        }
      })();

      function showFound(el, parsed, imgUrl) {
        const found = parsed.tanks;
        const rows = found.map((t, i) => {
          const tank = t.tankId ? tankById(t.tankId) : null;
          const r = t.reading;
          const wanted = !want || !t.tankId || want.includes(t.tankId);   // (one to pick a tank for: asked)
          const stale = r.readingAt && (Date.now() - Date.parse(r.readingAt)) / 60000 > state.settings.staleMinutes;
          const tankSel = t.tankId ? '' : `<label class="f" style="margin-top:8px">Which tank is this?
              <select data-pick="${i}"><option value="">— choose —</option>${tanks().map((x) => `<option value="${x.id}">Tank ${x.no} · ${productShort(x.product)}</option>`).join('')}</select></label>`;
          return `<div class="reading" data-i="${i}">
            <div class="rd-head">
              <span class="nm">${t.no ? `Tank ${t.no}` : 'Tank ?'}</span>
              ${t.product ? productChip(t.product) : (tank ? productChip(tank.product) : '')}
              ${confBadge(t.confidence, t.checks)}
              ${wanted ? '' : '<span class="badge info">not needed now</span>'}
            </div>
            <div class="kv">
              <div><div class="k">Stock</div><div class="v big">${fmtL(r.volume, 2)}</div></div>
              <div><div class="k">Ullage on screen</div><div class="v">${fmtL(r.ullage, 2)}</div></div>
              <div><div class="k">Dip</div><div class="v">${fmtDip(Number.isFinite(r.height) ? r.height / 10 : dipAtLitres(state.chart, r.volume))}</div></div>
              <div><div class="k">Water</div><div class="v">${Number.isFinite(r.water) ? fmtL(r.water, 2) : '—'}</div></div>
              <div><div class="k">Density / (tc)</div><div class="v">${r.density ?? '—'} / ${r.densityTc ?? '—'}</div></div>
              <div><div class="k">Temp</div><div class="v">${r.temp ?? '—'}${r.temp != null ? ' °C' : ''}</div></div>
            </div>
            <div class="rd-src">${r.readingAt ? `Automation time ${fmtWhen(r.readingAt)}${stale ? ' — <b style="color:var(--warn)">old</b>' : ''}` : 'Time not readable — the picture\'s own time is used'}
              ${t.checks?.chart?.ok === false ? ' · <span style="color:var(--warn)">doesn\'t match the dip chart</span>' : ''}</div>
            ${tankSel}
            <label class="f" style="margin-top:8px">Correct the stock if it's wrong (L)
              <input type="number" inputmode="decimal" step="0.01" data-vol="${i}" value="${r.volume}"></label>
            <div class="hint">A corrected figure still counts as from the screenshot; the screen's own figure is kept with it for the audit.</div>
          </div>`;
        }).join('');
        el.innerHTML = `${parsed.warnings.map((w) => `<div class="banner">${esc(w)}</div>`).join('')}
          ${rows || '<div class="empty">No tank card found.</div>'}
          <div class="row-actions">
            <button class="btn" data-cancel>Cancel</button>
            ${found.length ? '<button class="cta" data-use>Use these readings</button>' : ''}
          </div>
          <details style="margin-top:12px"><summary class="hint">Screenshot</summary><img class="full" src="${imgUrl}" alt="Automation screenshot"></details>`;
        el.querySelector('[data-cancel]').onclick = () => closeSheet();
        el.querySelector('[data-use]')?.addEventListener('click', async () => {
          const readings = {};
          const boxes = {};                                       // each tank's card, to crop it under a result
          // a corrected stock: a number in the tank's range, or the screen's own figure if left as it is
          // (an emptied box is never 0 L, nor a typo past the tank's size)
          const bad = [];
          const typedOf = (i, id) => {
            const raw = String(el.querySelector(`[data-vol="${i}"]`)?.value ?? '').trim();
            if (raw === '') return NaN;
            const v = Number(raw.replace(/[\s,]/g, ''));
            const cap = tankById(id)?.capacity || found[i].reading.capacity || 20000;
            if (!Number.isFinite(v) || v < 0 || v > cap * 1.15) { bad.push(id); return NaN; }
            return v;
          };
          for (const [i, t] of found.entries()) {
            const id = t.tankId || el.querySelector(`[data-pick="${i}"]`)?.value;
            if (id) typedOf(i, id);
          }
          if (bad.length) {
            toast(`Check the corrected stock of ${bad.map((x) => tankName(x)).join(' & ')}: it isn't a stock that tank can hold.`, 5000);
            return;
          }
          found.forEach((t, i) => {
            const id = t.tankId || el.querySelector(`[data-pick="${i}"]`)?.value;
            if (!id) return;
            const typed = typedOf(i, id);
            const r = { ...t.reading };
            let src = 'photo';
            const extra = { confidence: t.confidence, checks: t.checks };
            if (!r.readingAt) {
              // no time read off the screen: when the picture was taken, not now (an old one stays old)
              r.readingAt = new Date(taken).toISOString();
              extra.timeRead = false;
            }
            if (Number.isFinite(typed) && Math.abs(typed - r.volume) > 0.004) {
              extra.screenVolume = r.volume;                       // what the screen said, for the audit
              r.volume = typed;
              r.ullage = round2((tankById(id)?.capacity || r.capacity || 20000) - typed);
              r.height = null;
              src = 'photo-edited';
            }
            readings[id] = makeReading(id, r, src, extra);
            const box = parsed.turned ? null : cardBox(t.frame, parsed.width, parsed.height);
            if (box) boxes[id] = box;
          });
          for (const [id, r] of Object.entries(readings)) saveTankReading(id, r);
          keepShot(file, readings, boxes).catch(() => {});
          result = { readings };
          closeSheet();
        });
      }
      return () => { URL.revokeObjectURL(url); resolve(result); };
    });
  });
}

// A reading typed in: litres, or a dip in cm (converted with the dip chart).
export function typedReading(tankId, { litres, dipCm }) {
  const t = tankById(tankId) || { id: tankId, capacity: 20000 };     // (a tank removed in Settings since)
  if (Number.isFinite(dipCm)) {
    const l = litresAtDip(state.chart, dipCm);
    if (!Number.isFinite(l)) throw new Error(`The dip chart runs from ${state.chart.startCm} to ${round2(chartMaxCm(state.chart))} cm.`);
    return makeReading(tankId, { volume: l, dip: dipCm, capacity: t.capacity }, 'dip');
  }
  if (!(litres >= 0) || litres > t.capacity * 1.15) throw new Error('Type the stock in litres.');
  return makeReading(tankId, { volume: litres, capacity: t.capacity }, 'litres');
}

// ---------------------------------------------------------------------------
// Header, banner, tabs
// ---------------------------------------------------------------------------

function renderStatus() {
  const pill = document.getElementById('statusPill');
  const text = document.getElementById('statusText');
  const waiting = state.outbox.length;
  pill.className = `pill ${state.cloud === 'signin' ? 'offline' : state.cloud}`;
  text.textContent = {
    off: 'this phone', connecting: 'connecting…', live: waiting ? `sending ${waiting}` : 'synced', offline: waiting ? `offline · ${waiting} to send` : 'offline',
    signin: 'sign in',
  }[state.cloud] || state.cloud;
}

function renderBanner() {
  const el = document.getElementById('banner');
  if (!cloudEnabled) {
    el.innerHTML = `<div class="banner"><b>Working on this phone only.</b> This app needs its own Supabase project (not the payments one):
      run <code>supabase/decant-schema.sql</code> in it and put its URL + publishable key in <code>decant/config.js</code>. Then invoices come in
      from the payments agent and phones sync.</div>`;
  } else if (state.schemaNote) {
    el.innerHTML = `<div class="banner">${esc(state.schemaNote)}</div>`;
  } else if (state.cloud === 'offline' && state.cloudError) {
    el.innerHTML = `<div class="banner${/missing/.test(state.cloudError) ? ' bad' : ''}">${/missing/.test(state.cloudError) ? '' : 'Offline — changes are kept on this phone and sent when the connection is back. '}${esc(state.cloudError)}</div>`;
  } else {
    el.innerHTML = '';
  }
}


/* ---- motion kit (design pass) ---- */
function vfCalm() { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }
// a screen's cards rise in one after another (call when a screen is opened, not on refreshes)
function vfRise(el) {
  if (!el || vfCalm()) return;
  el.classList.remove('vf-rise'); void el.offsetWidth; el.classList.add('vf-rise');
  clearTimeout(el.vfRiseT); el.vfRiseT = setTimeout(() => el.classList.remove('vf-rise'), 1000);
}
// the active tab's highlight glides to the tab picked: one element under the tabs,
// drawn like the active tab itself (read from it, so light/dark themes follow)
function vfInk(bar, sel) {
  if (!bar) return;
  const on = [...bar.querySelectorAll(sel)].find((x) => x.offsetWidth);   // (the first one shown)
  let ink = bar.querySelector(':scope > .vf-ink');
  if (!on || !on.offsetWidth) { if (ink) ink.style.opacity = '0'; return; }
  if (!ink) {
    if (getComputedStyle(bar).position === 'static') bar.style.position = 'relative';
    ink = document.createElement('span'); ink.className = 'vf-ink'; ink.setAttribute('aria-hidden', 'true');
    bar.prepend(ink); bar.classList.add('vf-inked');
    if (window.ResizeObserver) new ResizeObserver(() => vfInk(bar, sel)).observe(bar);
    // a theme switch (light/dark) repaints the highlight in the new look
    (vfInk.bars = vfInk.bars || new Map()).set(bar, sel);
    if (!vfInk.mo && window.MutationObserver) {
      vfInk.mo = new MutationObserver(() => vfInk.bars.forEach((s, b) => { if (b.isConnected) vfInk(b, s); }));
      for (const n of [document.documentElement, document.body]) vfInk.mo.observe(n, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    }
  }
  bar.querySelectorAll('[data-vf-on]').forEach((x) => { if (x !== on) x.removeAttribute('data-vf-on'); });
  const was = on.style.transition;
  on.style.transition = 'none';
  on.removeAttribute('data-vf-on');
  const cs = getComputedStyle(on);
  Object.assign(ink.style, {
    backgroundImage: cs.backgroundImage, backgroundColor: cs.backgroundColor, borderRadius: cs.borderRadius, boxShadow: cs.boxShadow,
    border: `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`,
    width: `${on.offsetWidth}px`, height: `${on.offsetHeight}px`, transform: `translate(${on.offsetLeft}px, ${on.offsetTop}px)`, opacity: '1',
  });
  on.setAttribute('data-vf-on', '');
  void on.offsetWidth;
  on.style.transition = was;
  if (!ink.vfReady) { ink.vfReady = true; requestAnimationFrame(() => requestAnimationFrame(() => ink.classList.add('vf-go'))); }
}
// a number counts to its new value (ms), formatted as the page shows it
function vfCount(el, to, fmt, ms = 650) {
  if (!el) return;
  const from = Number(el.dataset.vfAt);
  el.dataset.vfAt = String(to);
  if (!Number.isFinite(from) || from === to || vfCalm()) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - p, 3);
    el.textContent = fmt(Math.round(from + (to - from) * e));
    if (p < 1 && el.dataset.vfAt === String(to)) requestAnimationFrame(step);
  };
  el.textContent = fmt(from);
  requestAnimationFrame(step);
}

function setTab(tab) {
  APP.tab = tab;
  try { localStorage.setItem('vriddhi-decant-tab', tab); } catch { /* ignore */ }
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  render();
  vfInk(document.getElementById('tabbar'), '.tab.active');
  enter(document.getElementById(`view-${tab}`));
}

// A screen's cards rise in one after another — when it's opened, not on
// every refresh (CSS: .enter).
export function enter(el) {
  if (!el) return;
  el.classList.remove('enter');
  void el.offsetWidth;                                   // restart the animation
  el.classList.add('enter');
  clearTimeout(el.enterTimer);
  el.enterTimer = setTimeout(() => el.classList.remove('enter'), 800);
}

// A view isn't redrawn while one of its fields has the focus (the typing
// would be lost); it is redrawn once the field lets go.
let skipped = false;
function viewHasFocus(id) {
  const a = document.activeElement;
  const has = a && document.getElementById(id)?.contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName);
  if (has) skipped = true;
  return has;
}

// A draft whose truck has nothing left for it — decanted meanwhile by the tank
// stock server or on another phone (staleDraft) — goes, so the truck doesn't
// show up again under "In progress" as "Getting ready".
function tidyDrafts() {
  const stale = state.sessions.filter((s) => {
    if (s.status !== 'draft') return false;
    const inv = state.invoices.find((x) => x.invoice_no === s.invoice_no);
    return staleDraft(s, state.sessions, inv ? layoutFor(inv) : null);
  });
  for (const s of stale) {
    if (forgetWizard(s.id)) toast(`${s.tt_no || 'This truck'} was decanted meanwhile (tank stock server or another phone) — nothing is left for this draft, so it was closed.`, 6000);
    dropDraft(s.id);
  }
}

// The Log and Reports tabs are the owner's: with the cloud set up they open
// only once this phone is signed in with the owner's login (store.js
// ownerSignIn). The rest of the app works for anyone with the link.
const ownerOnly = () => cloudEnabled && !state.owner.ok;
function ownerGate(el) {
  el.innerHTML = `<div class="card" style="max-width:420px;margin:24px auto 0">
      <div class="sect-title">🔒 Owner only</div>
      <div class="hint">The log and the reports open with the owner's login.</div>
      <form data-ownerform style="margin-top:10px">
        <label class="f">Username or email<input type="text" name="u" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" required></label>
        <label class="f" style="margin-top:10px">Password<input type="password" name="p" autocomplete="current-password" required></label>
        <div class="hint" data-ownererr style="color:var(--bad);margin-top:8px"></div>
        <button class="cta block" type="submit" style="margin-top:10px">Sign in</button>
      </form>
    </div>`;
}
// The phone's own login (store.js appSignIn): asked for once, then it stays
// signed in. Until then nothing syncs and the tabs are hidden.
function signInView(el) {
  if (el.querySelector('[data-appform]')) {                // (typing: only the note changes)
    el.querySelector('[data-apperr]').textContent = state.login.error;
    return;
  }
  el.innerHTML = `<div class="card" style="max-width:420px;margin:24px auto 0">
      <div class="sect-title">🔒 Sign in</div>
      <div class="hint">Once on this phone: it stays signed in. Ask the owner for the app's login.</div>
      <form data-appform style="margin-top:10px">
        <label class="f">Username or email<input type="text" name="u" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" required></label>
        <label class="f" style="margin-top:10px">Password<input type="password" name="p" autocomplete="current-password" required></label>
        <div class="hint" data-apperr style="color:var(--bad);margin-top:8px">${esc(state.login.error)}</div>
        <button class="cta block" type="submit" style="margin-top:10px">Sign in</button>
      </form>
    </div>`;
}
document.addEventListener('submit', async (e) => {
  const form = e.target.closest?.('[data-appform]');
  if (!form) return;
  e.preventDefault();
  const err = form.querySelector('[data-apperr]');
  const btn = form.querySelector('button[type=submit]');
  btn.disabled = true;
  err.textContent = 'Signing in…';
  try {
    await appSignIn(form.u.value, form.p.value);
    document.activeElement?.blur();
    toast('Signed in: this phone syncs again.');
    render();
  } catch (x) {
    err.textContent = x.message;
    btn.disabled = false;
  }
});
document.addEventListener('submit', async (e) => {
  const form = e.target.closest?.('[data-ownerform]');
  if (!form) return;
  e.preventDefault();
  const err = form.querySelector('[data-ownererr]');
  const btn = form.querySelector('button[type=submit]');
  btn.disabled = true;
  err.textContent = 'Signing in…';
  try {
    await ownerSignIn(form.u.value, form.p.value);
    document.activeElement?.blur();
    toast('Signed in as the owner.');
    render();
  } catch (x) {
    err.textContent = x.message;
    btn.disabled = false;
  }
});

export function render() {
  tidyDrafts();
  renderStatus();
  renderBanner();
  const active = state.sessions.filter((s) => ['decanting', 'settling'].includes(s.status)).length;
  const badge = document.getElementById('homeBadge');
  badge.hidden = !active;
  badge.textContent = active;
  // monthly log files to download
  const files = ownerOnly() ? 0 : monthFiles().filter((f) => f.state === 'new' || f.state === 'changed').length;
  const logBadge = document.getElementById('logBadge');
  logBadge.hidden = !files;
  logBadge.textContent = files;
  const signIn = cloudEnabled && state.login.needed;
  document.getElementById('view-signin').hidden = !signIn;
  if (signIn) {
    document.getElementById('tabbar').hidden = true;
    for (const v of ['wizard', 'home', 'plan', 'monitor', 'log', 'reports']) document.getElementById(`view-${v}`).hidden = true;
    signInView(document.getElementById('view-signin'));
    return;
  }
  const inWizard = wizardActive();
  document.getElementById('tabbar').hidden = inWizard;
  document.getElementById('view-wizard').hidden = !inWizard;
  document.getElementById('view-home').hidden = inWizard || APP.tab !== 'home';
  document.getElementById('view-plan').hidden = inWizard || APP.tab !== 'plan';
  document.getElementById('view-monitor').hidden = inWizard || APP.tab !== 'monitor';
  if (!document.querySelector('#tabbar > .vf-ink')) vfInk(document.getElementById('tabbar'), '.tab.active');   // (first draw)
  document.getElementById('view-log').hidden = inWizard || APP.tab !== 'log';
  document.getElementById('view-reports').hidden = inWizard || APP.tab !== 'reports';
  if (inWizard) { if (!viewHasFocus('view-wizard')) renderWizard(document.getElementById('view-wizard')); return; }
  if (APP.tab === 'home' && !viewHasFocus('view-home')) renderHome(document.getElementById('view-home'));
  if (APP.tab === 'plan' && !viewHasFocus('view-plan')) renderPlan(document.getElementById('view-plan'));
  if (APP.tab === 'monitor' && !viewHasFocus('view-monitor')) renderMonitor(document.getElementById('view-monitor'));
  if (APP.tab === 'log' && !viewHasFocus('view-log')) (ownerOnly() ? ownerGate : renderLog)(document.getElementById('view-log'));
  if (APP.tab === 'reports' && !viewHasFocus('view-reports')) (ownerOnly() ? ownerGate : renderReports)(document.getElementById('view-reports'));
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

function tankTile(t, busy) {
  const r = state.tankState[t.id];
  const b = busy.get(t.id);
  const stale = r && isStale(r);
  const stage = b ? tankStage(b, b.data.tanks.find((x) => x.tank === t.id)) : null;
  return `<button class="tank${b ? ' busy' : ''}" data-tank="${t.id}" aria-label="Tank ${t.no} ${productShort(t.product)}">
    ${b ? `<span class="badge watch t-busy${stage === 'decanting' ? ' live' : ''}">${{ waiting: '<i>◷</i>Next', decanting: '<i>●</i>Decanting', settling: '<i>◐</i>Settling' }[stage] || '<i>●</i>Decanting'}</span>` : ''}
    <div class="t-head"><span class="t-name">Tank ${t.no}</span>${productChip(t.product)}</div>
    ${tankGauge({ product: t.product, volume: r?.volume, capacity: t.capacity, limit: fillLimit(t), label: `Tank ${t.no}`, live: true,
    // a tank a truck is going into: where it will be, pulsing while it decants
    incoming: b ? (b.data.tanks.find((x) => x.tank === t.id)?.litres || 0) : 0, filling: stage === 'decanting' })}
    <div class="t-vol">${r ? fmtL(r.volume) : '—'}</div>
    <div class="t-sub"><span>Room <b>${r ? fmtL(roomOf(r, t)) : '—'}</b></span><span>Dip <b>${r ? fmtDip(r.dip) : '—'}</b></span></div>
    <div class="t-age${stale ? ' stale' : ''}">${r ? `<span>${istDate(r.readingAt) === istDate(Date.now()) ? fmtTime(r.readingAt) : fmtWhen(r.readingAt)}</span><span>${ago(r.readingAt)}</span>` : 'No reading yet'}</div>
    ${stockProof(r)?.proof === false && !stockProof(r).live ? '<div class="np">✎ typed, no proof</div>' : ''}
  </button>`;
}

// ctx (the To decant list): {busy: busyTanks(), waiting: [{inv, prods}]} — adds the room check.
function invoiceCard(inv, st, ctx = null) {
  const layout = layoutFor(inv);
  const used = usedChambers(state.sessions, inv.invoice_no);
  const prods = layout.lines.map((l) => productChip(l.key, `${fmtKL(l.litres)}${l.chambers.length ? ` · C${compactNos(l.chambers)}` : ''}`)).join('');
  const dens = layout.lines.filter((l) => l.density15).map((l) => `${productShort(l.key)} ${l.density15}`).join(' · ');
  const noTank = layout.lines.filter((l) => !tanks().some((t) => t.product === l.key));
  const stBadge = { new: '<span class="badge info">New</span>', partial: '<span class="badge watch"><i>◐</i>Part decanted</span>', active: '<span class="badge watch"><i>●</i>Decanting</span>' }[st] || '';
  return `<div class="card inv" data-inv="${esc(inv.invoice_no)}">
    <div class="inv-top">
      <div><div class="inv-tt">${esc(inv.tt_no || 'Unknown truck')}${ownTT(inv.tt_no, state.settings) ? ' <span class="badge info">Our TT</span>' : ''}</div>
        <div class="inv-meta">${esc(inv.invoice_no)} · ${esc(inv.invoice_date || '')} ${esc(inv.invoice_time || '')}${inv.source && inv.source !== 'agent' ? ` · ${inv.source === 'pdf' ? 'from PDF' : 'typed in'}` : ''}</div></div>
      ${stBadge}
    </div>
    <div class="inv-prods">${prods}</div>
    ${truckStrip(layout.chambers, { done: used })}
    <div class="hint" style="margin-top:6px">${dens ? `Density@15 (kg/m³): ${esc(dens)}` : ''}</div>
    ${[...layout.problems, ...noTank.map((l) => `No tank here holds ${l.key} — it can't be decanted.`)].map((p) => `<div class="banner" style="margin:8px 0 0">${esc(p)}</div>`).join('')}
    ${ctx && st !== 'active' ? roomCheck(inv, layout, used, ctx) : ''}
    <div class="inv-actions">
      ${st === 'active' ? '<button class="cta" data-resume>Continue decanting ▶</button>' : `<button class="cta" data-start>${st === 'partial' ? 'Decant the rest ▶' : 'Start decanting ▶'}</button>`}
      <button class="btn" data-menu aria-label="More">⋯</button>
    </div>
  </div>`;
}

// A truck waiting to be decanted: the room to make in its tanks first — the
// Plan tab's sums for this load alone, on each tank's latest stock (keeping the
// room margin) — and which chambers then go into which tank, as the decanting's
// Plan step suggests. A truck with no chamber table is planned for any standard
// layout of its size. Tanks being decanted from another truck aren't counted.
function roomCheck(inv, layout, used, { busy, waiting }) {
  const all = tanks();
  const holds = (p) => all.some((t) => t.product === p);
  const left = layout.chambers.filter((c) => c.product && c.litres > 0 && !used.has(c.no) && holds(c.product));
  let indent = null;
  if (left.length) {
    indent = { kind: 'own', chambers: left.map((c) => ({ no: c.no, litres: c.litres, product: c.product })) };
  } else if (!layout.chambers.length) {
    const qty = {};
    for (const l of layout.lines) if (holds(l.key)) qty[l.key] = round2((qty[l.key] || 0) + l.litres / 1000);
    if (transportOptions(Object.values(qty).reduce((a, b) => a + b, 0), state.settings.transportTTs).size) indent = { kind: 'transport', qty };
  }
  if (!indent) return '';
  const res = planIndents({
    indents: [indent], tanks: all.filter((t) => !busy.has(t.id)), stock: state.tankState,
    margin: state.settings.warnRoomL, table: state.settings.transportTTs,
  });
  const many = res.ways.length > 1;
  const litresOf = (p) => (indent.kind === 'own' ? indent.chambers.filter((c) => c.product === p).reduce((a, c) => a + c.litres, 0) : Math.round((indent.qty[p] || 0) * 1000));
  const products = Object.keys(PRODUCTS).filter((p) => litresOf(p) > 0);
  const range = (a, b, f) => (Math.abs(a - b) < 0.5 ? f(a) : `${f(a)}–${f(b)}`);
  const notes = [];
  const counted = [];
  const blocks = products.map((p) => {
    const ts = all.filter((t) => t.product === p);
    const taken = ts.filter((t) => busy.has(t.id));
    const noStock = ts.filter((t) => !busy.has(t.id) && !res.tanks[t.id]);
    if (taken.length) {
      notes.push(`${taken.map((t) => tankName(t.id)).join(' and ')} ${taken.length > 1 ? 'are' : 'is'} being decanted from ${esc(busy.get(taken[0].id).tt_no || 'another truck')} — not counted till its stock after is read.`);
    }
    if (noStock.length) notes.push(`No stock for ${noStock.map((t) => tankName(t.id)).join(' and ')} yet — not counted.`);
    const pr = res.products[p];
    const head = `<div class="room-head">${productChip(p, fmtKL(litresOf(p)))}${!pr ? ''
      : pr.sell > 0 ? `<span class="badge high"><i>↓</i>Dispense ${fmtL(pr.sell)} first</span>` : '<span class="badge ok"><i>✓</i>Room now</span>'}</div>`;
    if (!pr) return head;
    const rows = ts.filter((t) => res.tanks[t.id] && (res.tanks[t.id].incoming[1] > 0 || res.tanks[t.id].sell > 0)).map((t) => {
      const r = res.tanks[t.id];
      counted.push(t.id);
      const nos = many ? [] : Object.entries(res.ways[0][0].split).filter(([, id]) => id === t.id).map(([no]) => Number(no));
      const into = many ? `${range(r.incoming[0] / 1000, r.incoming[1] / 1000, (x) => `${round2(x)}`)} KL, by its layout`
        : nos.length ? `C${compactNos(nos)} · ${fmtKL(r.incoming[1])}` : 'nothing goes in';
      return `<div class="plan-tank"${r.sell > 0 ? '' : ' style="grid-template-columns:minmax(0,1fr)"'}>
        <div><div class="pt-name">${tankName(t.id)} <span class="into">← ${into}</span></div>
          <div class="pt-sub">Now <b>${fmtL(r.now)}</b> · room <b>${fmtL(r.room)}</b> → after <b>${range(r.after[0], r.after[1], fmtL)}</b> (${fmtDip(dipAtLitres(state.chart, r.after[1]))})</div></div>
        ${r.sell > 0 ? `<div class="plan-sell need"><b>${fmtL(r.sell)}</b><span>to dispense</span></div>` : ''}
      </div>`;
    }).join('');
    return head + rows;
  }).join('');
  if (many) notes.unshift(`No chamber table — planned to fit any ${transportOptions(round2(Object.values(indent.qty).reduce((a, b) => a + b, 0)), state.settings.transportTTs).size} KL layout.`);
  const old = counted.filter((id) => isStale(state.tankState[id]));
  if (old.length) notes.push(`⚠ ${old.map(tankName).join(' and ')}: stock read ${ago(state.tankState[old[0]].readingAt)} — update it (📷 above) for an exact figure.`);
  const also = waiting.filter((w) => w.inv.invoice_no !== inv.invoice_no && products.some((p) => w.prods.has(p)));
  if (also.length) notes.push(`For this truck alone — ${also.map((w) => esc(w.inv.tt_no || 'another truck')).join(', ')} ${also.length > 1 ? 'are' : 'is'} waiting too.`);
  return `<div class="room">${blocks}${notes.map((n) => `<div class="hint" style="margin-top:6px">${n}</div>`).join('')}</div>`;
}

// The internal-audit remark for a stock reading: proof (a screenshot, even
// corrected, or a dip) or none (litres typed in).
export function proofLine(r) {
  const p = stockProof(r);
  if (!p) return '';
  return `<div class="audit ${p.proof ? 'ok' : 'no'}">${p.proof ? `✓ Proof: ${esc(p.text)}` : `⚠ No solid proof: ${esc(p.text.replace(/ — no solid proof$/, ''))}`}</div>`;
}

export function compactNos(nos) {
  const s = [...nos].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j += 1;
    out.push(j > i + 1 ? `${s[i]}–${s[j]}` : j === i + 1 ? `${s[i]},${s[j]}` : `${s[i]}`);
    i = j;
  }
  return out.join(',');
}

function sessionCard(s) {
  const d = s.data || {};
  const st = (d.tanks || []).map((t) => tankStage(s, t));
  const step = s.status === 'draft' ? 'Getting ready'
    : st.includes('decanting') ? 'Decanting now'
      : st.includes('waiting') ? 'Next tank to start'
        : 'Waiting for the after-stock';
  const word = { waiting: 'next', decanting: 'decanting', settling: 'settling', read: 'read' };
  const left = (d.tanks || []).length ? chambersLeft(s).filter((c) => tanks().some((t) => t.product === c.product)) : [];
  const tanksTxt = [...(d.tanks || []).map((t, i) => `C${compactNos(t.chambers)} → ${tankName(t.tank)}${s.status === 'draft' ? '' : ` (${word[st[i]]})`}`),
    ...(left.length ? [`C${compactNos(left.map((c) => c.no))} still in the truck`] : [])].join(' · ') || 'No chambers picked yet';
  return `<div class="card accent" data-session="${esc(s.id)}">
    <div class="inv-top"><div><div class="inv-tt">${esc(s.tt_no || '')}</div><div class="inv-meta">${esc(s.invoice_no || '')}</div></div>
      <span class="badge watch${step === 'Decanting now' ? ' live' : ''}"><i>●</i>${step}</span></div>
    ${['decanting', 'settling'].includes(s.status) ? decantScene(s, { tanks: tanks(), stock: state.tankState, compact: true, settings: state.settings, wide: bigScreen() }) : ''}
    <div class="hint" style="margin:8px 0">${esc(tanksTxt)}${d.startedAt ? ` · started ${fmtTime(d.startedAt)}` : ''}${d.decantedAt ? ` · done ${fmtTime(d.decantedAt)}` : ''}</div>
    <div class="inv-actions"><button class="cta" data-open>Continue ▶</button>${s.status === 'draft' ? '<button class="btn" data-discard>Discard</button>' : ''}</div>
  </div>`;
}

function renderHome(el) {
  const busy = busyTanks();
  const open = state.sessions.filter((s) => ['draft', 'decanting', 'settling'].includes(s.status))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const withStatus = state.invoices.map((inv) => ({ inv, st: invoiceStatus(inv, state.sessions, layoutFor(inv)) }))
    .filter((x) => x.st !== 'done' && x.st !== 'dismissed' && !open.some((s) => s.invoice_no === x.inv.invoice_no && s.status === 'draft'))
    .sort((a, b) => invKey(b.inv) - invKey(a.inv));
  const cutoff = Date.now() - state.settings.pendingDays * 86400000;
  const recent = withStatus.filter((x) => x.st !== 'new' || invKey(x.inv) >= cutoff);
  const older = withStatus.filter((x) => !recent.includes(x));
  const today = istDate(Date.now());
  const startToday = Date.parse(`${today}T00:00:00+05:30`);
  // First days with the app: the agent back-fills recent invoices, some of
  // them decanted before the app was in use.
  const firstDay = state.sessions.length ? [] : recent.filter((x) => x.st === 'new' && invKey(x.inv) < startToday);
  // the room check on each truck waiting (see roomCheck)
  const waiting = recent.filter((x) => x.st !== 'active').map((x) => ({ inv: x.inv, prods: new Set(layoutFor(x.inv).lines.map((l) => l.key)) }));
  const ctx = { busy, waiting };
  const doneToday = state.sessions.filter((s) => s.status === 'done' && istDate(s.data?.decantedAt || s.created_at) === today);

  const scenes = takeScenes(el);                        // a decantation's picture carries on through the redraw
  // (sections in boxes: one under another on a phone; side by side on a TV, index.html's html.tv)
  el.innerHTML = `
    <div class="home-top${open.length ? ' busy' : ''}">
      <div class="home-stock">
        <h2>Tank stock <span class="sp"></span><button class="btn sm" data-stock>📷 Update</button><button class="btn sm" data-dips title="Tank stock from physical dips">📏 Dip</button></h2>
        <div class="tanks">${tanks().map((t) => tankTile(t, busy)).join('')}</div>
      </div>
      ${open.length ? `<div class="home-progress"><h2>In progress <span class="count">${open.length}</span></h2>${open.map(sessionCard).join('')}</div>` : ''}
    </div>
    <h2>To decant <span class="count">${recent.length}</span><span class="sp"></span>
      <button class="btn sm" data-addpdf title="Add an invoice from its PDF">⬆ PDF</button><button class="btn sm" data-addinv title="Type an invoice in">＋ Add</button></h2>
    ${firstDay.length ? `<div class="banner">${firstDay.length} of these invoice${firstDay.length === 1 ? ' is' : 's are'} from before today. If those tankers were already decanted before you started using the app,
      <button class="btn sm" data-hidebefore>hide ${firstDay.length === 1 ? 'it' : `all ${firstDay.length}`}</button></div>` : ''}
    ${recent.length ? `<div class="home-list">${recent.map((x) => invoiceCard(x.inv, x.st, ctx)).join('')}</div>` : `<div class="empty">No tanker waiting. New IndianOil invoices appear here on their own (the payments agent reads them from mail every ~20 min) — or add one from its PDF.</div>`}
    ${older.length ? `<h2 style="cursor:pointer" data-older>${APP.showOlder ? '▾' : '▸'} Older, not decanted in the app <span class="count">${older.length}</span><span class="sp"></span>
        ${APP.showOlder ? '<button class="btn sm ghost" data-dismissold>Dismiss all</button>' : ''}</h2>
      ${APP.showOlder ? `<div class="home-list">${older.map((x) => invoiceCard(x.inv, x.st)).join('')}</div>` : ''}` : ''}
    ${doneToday.length ? `<h2>Finished today <span class="count">${doneToday.length}</span></h2>${doneToday.map(doneRow).join('')}` : ''}
  `;
  keepScenes(el, scenes);
}

function invKey(inv) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(inv.invoice_date || '');
  if (m) return Date.parse(`${m[3]}-${m[2]}-${m[1]}T${inv.invoice_time || '00:00'}:00+05:30`);
  return Date.parse(inv.created_at || 0) || 0;
}

function doneRow(s) {
  const worst = (s.data?.tanks || []).reduce((w, t) => (!w || Math.abs(t.result?.variation || 0) > Math.abs(w.result?.variation || 0) ? t : w), null);
  const total = (s.data?.tanks || []).reduce((a, t) => a + (t.result?.variation || 0), 0);
  return `<button class="lrow" data-session-done="${esc(s.id)}">
    <span class="tm">${fmtTime(s.data?.decantedAt)}</span>
    <span class="mid"><b>${esc(s.tt_no || '')}</b><div>${(s.data?.tanks || []).map((t) => `${tankName(t.tank)} ${fmtKL(t.litres)}`).join(' · ')}</div></span>
    <span class="rt"><b${total > 0 ? ' class="pos"' : ''}>${fmtSigned(total, ' L')}</b>${worst?.result ? `<span class="rt-badge">${bandBadge(worst.result.band, worst.result.direction)}</span>` : ''}</span>
  </button>`;
}

function onHomeClick(e) {
  const t = e.target;
  const tile = t.closest('[data-tank]');
  if (tile) { tankSheet(tile.dataset.tank); return; }
  if (t.closest('[data-stock]')) { stockFlow(); return; }
  if (t.closest('[data-dips]')) { dipSheet(); return; }
  if (t.closest('[data-addinv]')) { invoiceForm(); return; }
  if (t.closest('[data-addpdf]')) { invoiceFromPdf(); return; }
  if (t.closest('[data-older]') && !t.closest('[data-dismissold]')) { APP.showOlder = !APP.showOlder; render(); return; }
  if (t.closest('[data-dismissold]')) { dismissOlder(); return; }
  if (t.closest('[data-hidebefore]')) { hideBeforeToday(); return; }
  const doneBtn = t.closest('[data-session-done]');
  if (doneBtn) { openWizard(doneBtn.dataset.sessionDone); return; }
  const card = t.closest('[data-inv]');
  if (card) {
    const inv = state.invoices.find((x) => x.invoice_no === card.dataset.inv);
    if (!inv) return;
    if (t.closest('[data-start]')) { startSession(inv); return; }
    if (t.closest('[data-resume]')) {
      const s = state.sessions.find((x) => x.invoice_no === inv.invoice_no && ['decanting', 'settling'].includes(x.status));
      if (s) openWizard(s.id);
      return;
    }
    if (t.closest('[data-menu]')) { invoiceMenu(inv); return; }
  }
  const sc = t.closest('[data-session]');
  if (sc) {
    const s = state.sessions.find((x) => x.id === sc.dataset.session);
    if (!s) return;
    if (t.closest('[data-discard]')) {
      ask('Discard this draft?', 'Nothing was decanted yet; the invoice goes back to the list.', { ok: 'Discard', danger: true })
        .then(async (yes) => {
          if (!yes) return;
          // the copy as it is now: the tank stock server may have seen this truck start meanwhile
          const cur = state.sessions.find((x) => x.id === s.id);
          if (!cur || cur.status !== 'draft' || (cur.data?.tanks || []).some((x) => x.startedAt)) {
            toast('It has started decanting meanwhile, so it was not discarded.', 5000);
            return;
          }
          cur.status = 'cancelled';
          cur.completed_at = new Date().toISOString();
          const { saveSession } = await import('./store.js');
          saveSession(cur);
        });
      return;
    }
    openWizard(s.id);
  }
}

async function dismissOlder() {
  const cutoff = Date.now() - state.settings.pendingDays * 86400000;
  const list = state.invoices.filter((inv) => invoiceStatus(inv, state.sessions, layoutFor(inv)) === 'new' && invKey(inv) < cutoff);
  const yes = await ask(`Dismiss ${list.length} older invoice${list.length === 1 ? '' : 's'}?`,
    'Use this when those tankers were decanted outside the app. They leave the list; in the reports they count as bought, "decanted outside the app".', { ok: 'Dismiss all' });
  if (!yes) return;
  for (const inv of list) saveInvoice({ ...inv, dismissed: true, dismiss_reason: 'outside', note: inv.note || 'Decanted before the app' });
  toast(`Dismissed ${list.length}.`);
}

async function hideBeforeToday() {
  const start = Date.parse(`${istDate(Date.now())}T00:00:00+05:30`);
  const list = state.invoices.filter((inv) => invoiceStatus(inv, state.sessions, layoutFor(inv)) === 'new' && invKey(inv) < start);
  for (const inv of list) saveInvoice({ ...inv, dismissed: true, dismiss_reason: 'outside', note: inv.note || 'Decanted before the app' });
  toast(`Hid ${list.length}. They still count as purchases in the reports.`);
}

function invoiceMenu(inv) {
  openSheet(`${inv.tt_no} · ${inv.invoice_no}`, (body) => {
    body.innerHTML = `<div class="hint">Invoice ${esc(inv.invoice_no)} of ${esc(inv.invoice_date || '')} ${esc(inv.invoice_time || '')}.</div>
      <div class="row-actions" style="justify-content:flex-start">
        <button class="btn" data-edit>✎ Edit chambers & products</button>
        <button class="btn" data-done>Already decanted (outside the app) — hide it</button>
        <button class="btn" data-dismiss>Not for our tanks — hide it</button>
        ${inv.source !== 'agent' ? '<button class="btn danger" data-del>Delete</button>' : ''}
      </div>`;
    body.querySelector('[data-edit]').onclick = () => { closeSheet(); invoiceForm(inv); };
    body.querySelector('[data-dismiss]').onclick = async () => {
      closeSheet();
      await saveInvoice({ ...inv, dismissed: true, dismiss_reason: 'not_ours', note: 'Not for our tanks' });
      toast('Hidden. (It won\'t show in the list or the reports.)');
    };
    body.querySelector('[data-done]').onclick = async () => {
      closeSheet();
      await saveInvoice({ ...inv, dismissed: true, dismiss_reason: 'outside', note: 'Decanted outside the app' });
      toast('Hidden. It still counts as bought in the reports.');
    };
    body.querySelector('[data-del]')?.addEventListener('click', async () => {
      closeSheet();
      if (await ask('Delete this invoice?', 'Only invoices typed in or added from a PDF can be deleted.', { ok: 'Delete', danger: true })) {
        await saveInvoice({ ...inv, dismissed: true, dismiss_reason: 'deleted', note: 'deleted' });
        toast('Deleted.');
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Stock: screenshot, tank details, dip calculator
// ---------------------------------------------------------------------------

async function stockFlow() {
  const res = await readScreenshot();
  if (res && Object.keys(res.readings).length) toast(`Stock updated: ${Object.keys(res.readings).map(tankName).join(', ')}.`);
}

function tankSheet(id) {
  const t = tankById(id);
  const r = state.tankState[id];
  openSheet(`Tank ${t.no} · ${PRODUCTS[t.product].name}`, (body) => {
    body.innerHTML = `
      ${tankGauge({ product: t.product, volume: r?.volume, capacity: t.capacity, label: `Tank ${t.no}` })}
      ${r ? `<div class="kv">
        <div><div class="k">Stock</div><div class="v big">${fmtL(r.volume, 2)}</div></div>
        <div><div class="k">Room (to ${fmtNum(fillLimit(t))} L)</div><div class="v">${fmtL(roomOf(r, t), 2)}</div></div>
        <div><div class="k">Dip</div><div class="v">${fmtDip(r.dip)}</div></div>
        <div><div class="k">Water</div><div class="v">${r.water != null ? fmtL(r.water, 2) : '—'}</div></div>
        <div><div class="k">Density / (tc)</div><div class="v">${r.density ?? '—'} / ${r.densityTc ?? '—'}</div></div>
        <div><div class="k">Temp</div><div class="v">${r.temp ?? '—'}</div></div></div>
        <div class="rd-src" style="margin-top:8px">${fromServer(r) && r.source === 'photo' ? 'From the IOCL automation screen (server)' : { photo: 'From a screenshot', 'photo-edited': 'From a screenshot (corrected)', litres: 'Typed in', dip: 'From a dip' }[r.source] || ''} · ${fmtWhen(r.readingAt)} (${ago(r.readingAt)})</div>
        ${proofLine(r)}` : '<div class="empty">No reading yet.</div>'}
      <div class="hr"></div>
      <div class="sect-title">Type the stock</div>
      <div class="manual">
        <label class="f">Litres<input type="number" inputmode="decimal" step="0.01" id="tsL" placeholder="e.g. 12019"></label>
        <label class="f">or dip (cm)<input type="number" inputmode="decimal" step="0.1" id="tsD" placeholder="e.g. 114.2"></label>
        <button class="btn" id="tsSave">Save</button>
      </div>
      <div class="hint" id="tsHint" style="margin-top:6px"></div>
      <div class="row-actions"><button class="btn" id="tsPhoto">📷 From a screenshot</button></div>`;
    const L = body.querySelector('#tsL');
    const D = body.querySelector('#tsD');
    const hint = body.querySelector('#tsHint');
    const upd = () => {
      const l = Number(L.value);
      const d = Number(D.value);
      if (D.value && Number.isFinite(d)) hint.textContent = `${d} cm = ${fmtL(litresAtDip(state.chart, d), 2)} by the dip chart`;
      else if (L.value && Number.isFinite(l)) hint.textContent = `${fmtL(l, 2)} = ${fmtDip(dipAtLitres(state.chart, l))} dip`;
      else hint.textContent = '';
    };
    L.oninput = () => { D.value = ''; upd(); };
    D.oninput = () => { L.value = ''; upd(); };
    body.querySelector('#tsSave').onclick = () => {
      try {
        const rd = typedReading(id, { litres: L.value ? Number(L.value) : NaN, dipCm: D.value ? Number(D.value) : NaN });
        saveTankReading(id, rd);
        closeSheet();
        toast(`Tank ${t.no}: ${fmtL(rd.volume)} saved.`);
      } catch (e) { hint.textContent = e.message; }
    };
    body.querySelector('#tsPhoto').onclick = () => { closeSheet(); stockFlow(); };
  });
}

// Tank stock from physical dips, for when no automation screenshot can be
// taken: type each tank's dip, the litres come from the dip chart as you
// type, and the tanks typed are saved as readings taken now.
function dipSheet() {
  const c = state.chart;
  const got = {};                                      // tank id -> litres at the typed dip
  openSheet('Stock by dip', (body) => {
    body.innerHTML = `<div class="hint">Type each tank's dip — the litres come from the dip chart (${esc(c.name || 'dip chart')}, ${c.startCm}–${round2(chartMaxCm(c))} cm). Leave a tank empty to keep its stock.</div>
      <div class="dip-list">${tanks().map((t) => {
        const r = state.tankState[t.id];
        return `<div class="dip-row">
          <div class="dip-head"><span class="pt-name">Tank ${t.no}</span>${productChip(t.product)}<span class="sp"></span>
            <span class="hint">${r ? `now ${fmtL(r.volume)}${Number.isFinite(r.dip) ? ` · ${fmtDip(r.dip)}` : ''}` : 'no reading yet'}</span></div>
          <div class="dip-line">
            <label class="dip-in"><input type="number" inputmode="decimal" step="0.1" min="0" data-dip="${t.id}" placeholder="dip" aria-label="Tank ${t.no} dip in cm"><span>cm</span></label>
            <div class="dip-out" data-out="${t.id}"></div>
          </div>
        </div>`;
      }).join('')}</div>
      <div class="row-actions"><button class="btn" data-x>Cancel</button><button class="cta" data-savedips disabled>Save stock</button></div>
      <div class="hint" style="margin-top:10px"><a href="#" data-convert>Convert litres ↔ dip</a> without saving</div>`;
    const save = body.querySelector('[data-savedips]');
    const show = (id) => {
      const t = tankById(id);
      const v = body.querySelector(`[data-dip="${id}"]`).value;
      const out = body.querySelector(`[data-out="${id}"]`);
      delete got[id];
      if (v === '') out.innerHTML = '';
      else {
        const l = litresAtDip(c, Number(v));
        if (!Number.isFinite(l)) out.innerHTML = `<span class="bad">outside the chart (${c.startCm}–${round2(chartMaxCm(c))} cm)</span>`;
        else {
          got[id] = l;
          out.innerHTML = `<b>${fmtL(l, 2)}</b><span class="hint">room ${fmtL(fillLimit(t) - l)}</span>`;
        }
      }
      const n = Object.keys(got).length;
      save.disabled = !n;
      save.textContent = n > 1 ? `Save ${n} tanks` : 'Save stock';
    };
    body.addEventListener('input', (e) => { if (e.target.dataset.dip) show(e.target.dataset.dip); });
    body.querySelector('[data-x]').onclick = () => closeSheet();
    body.querySelector('[data-convert]').onclick = (e) => { e.preventDefault(); dipCalculator(); };
    save.onclick = async () => {
      const done = [];
      for (const id of Object.keys(got)) {
        const dipCm = Number(body.querySelector(`[data-dip="${id}"]`).value);
        await saveTankReading(id, typedReading(id, { dipCm }));
        done.push(tankName(id));
      }
      closeSheet();
      toast(`Stock from dips saved: ${done.join(', ')}.`);
    };
    body.querySelector('[data-dip]')?.focus();
  });
}

export function dipCalculator() {
  openSheet('Dip ↔ litres', (body) => {
    const c = state.chart;
    body.innerHTML = `<div class="hint">${esc(c.name || 'Dip chart')} · ${c.startCm}–${round2(chartMaxCm(c))} cm every ${c.stepCm} cm.</div>
      <div class="grid2" style="margin-top:10px">
        <label class="f">Dip (cm)<input type="number" inputmode="decimal" step="0.1" id="dcD"></label>
        <label class="f">Litres<input type="number" inputmode="decimal" step="1" id="dcL"></label>
      </div>
      <div class="kv" id="dcOut" style="margin-top:12px"></div>`;
    const D = body.querySelector('#dcD');
    const L = body.querySelector('#dcL');
    const out = body.querySelector('#dcOut');
    const show = (dip, litres) => {
      out.innerHTML = Number.isFinite(dip) && Number.isFinite(litres)
        ? `<div><div class="k">Dip</div><div class="v big">${fmtDip(dip)}</div></div><div><div class="k">Stock</div><div class="v big">${fmtL(litres, 2)}</div></div>
           ${tanks().length ? `<div><div class="k">Room (to ${fmtNum(fillLimit(tanks()[0]))} L)</div><div class="v">${fmtL(fillLimit(tanks()[0]) - litres, 2)}</div></div>` : ''}`
        : '<div class="hint">Out of the chart\'s range.</div>';
    };
    D.oninput = () => { const d = Number(D.value); L.value = ''; show(d, litresAtDip(c, d)); };
    L.oninput = () => { const l = Number(L.value); D.value = ''; show(dipAtLitres(c, l), l); };
  });
}

// ---------------------------------------------------------------------------
// Invoices typed in / from a PDF
// ---------------------------------------------------------------------------

async function invoiceFromPdf() {
  const file = await pickFile('application/pdf,.pdf');
  if (!file) return;
  openSheet('Invoice from PDF', (body) => {
    body.innerHTML = '<div class="hint">Reading the invoice…</div>';
    (async () => {
      try {
        const { readInvoicePdf } = await import('./invoice.js');
        const inv = await readInvoicePdf(file);
        const existing = state.invoices.find((x) => x.invoice_no === inv.invoice_no);
        const layout = layoutFor(inv);
        body.innerHTML = `${existing ? `<div class="banner">This invoice is already in the list${existing.dismissed ? ' (hidden)' : ''}.</div>` : ''}
          <div class="inv-tt">${esc(inv.tt_no)}</div><div class="inv-meta">${esc(inv.invoice_no)} · ${esc(inv.invoice_date || '')} ${esc(inv.invoice_time || '')}</div>
          <div class="inv-prods">${layout.lines.map((l) => productChip(l.key, fmtKL(l.litres))).join('')}</div>
          ${truckStrip(layout.chambers)}
          ${layout.problems.map((p) => `<div class="banner" style="margin-top:8px">${esc(p)}</div>`).join('')}
          <div class="row-actions"><button class="btn" data-x>Cancel</button><button class="cta" data-save>${existing ? 'Show it again' : 'Add to the list'}</button></div>`;
        body.querySelector('[data-x]').onclick = () => closeSheet();
        body.querySelector('[data-save]').onclick = async () => {
          const row = existing ? { ...existing, dismissed: false, dismiss_reason: null } : {
            invoice_no: inv.invoice_no, invoice_date: inv.invoice_date, invoice_time: inv.invoice_time, tt_no: inv.tt_no,
            lines: inv.lines, chambers: inv.chambers, density15: inv.density15, seals: inv.seals, origin: inv.origin || null,
            amount: inv.amount, gmail_msg_id: null, source: 'pdf', dismissed: false, note: null,
          };
          await saveInvoice(row);
          closeSheet();
          toast('Invoice added.');
        };
      } catch (e) {
        body.innerHTML = `<div class="banner bad">${esc(e.message || e)}</div><div class="row-actions"><button class="btn" data-x>Close</button></div>`;
        body.querySelector('[data-x]').onclick = () => closeSheet();
      }
    })();
  });
}

// Type an invoice in (or correct one's chambers / products).
export function invoiceForm(existing = null) {
  const inv = existing ? JSON.parse(JSON.stringify(existing)) : null;
  openSheet(inv ? `Edit ${inv.tt_no} · ${inv.invoice_no}` : 'Add an invoice', (body) => {
    const today = new Date(Date.now() + 330 * 60000).toISOString();
    const vehicles = (state.settings.ownTTs || []).map((o) => o.tt);
    const known = inv ? layoutFor(inv) : null;
    const table = state.settings.transportTTs || {};
    const standard = Object.keys(table).map(Number).sort((a, b) => a - b).flatMap((size) => table[size].map((l) => l.join(', ')));
    body.innerHTML = `
      <div class="grid2">
        <label class="f">Truck (TT) number<input type="text" id="ivTT" list="ivTTs" autocomplete="off" placeholder="OD23U8210" value="${esc(inv?.tt_no || '')}" ${inv ? 'readonly' : ''}></label>
        <label class="f">Invoice no. (optional)<input type="text" id="ivNo" value="${esc(inv?.invoice_no || '')}" ${inv ? 'readonly' : ''} placeholder="70…"></label>
      </div>
      <datalist id="ivTTs">${vehicles.map((v) => `<option value="${esc(v)}">`).join('')}</datalist>
      <div class="grid2" style="margin-top:10px">
        <label class="f">Date<input type="date" id="ivDate" value="${inv?.invoice_date ? inv.invoice_date.split('/').reverse().join('-') : today.slice(0, 10)}"></label>
        <label class="f">Time<input type="time" id="ivTime" value="${esc(inv?.invoice_time || today.slice(11, 16))}"></label>
      </div>
      <label class="f" style="margin-top:10px">Chambers, KL each, from chamber 1 (e.g. 5, 5, 4, 4, 4)
        <input type="text" id="ivCh" inputmode="decimal" value="${esc((known?.chambers || []).map((c) => c.litres / 1000).join(', '))}"></label>
      <div class="chipset" style="margin-top:6px">${standard.map((l) => `<button type="button" class="chipbtn" data-std="${esc(l)}">${esc(l.replace(/, /g, '+'))}</button>`).join('')}</div>
      <div class="hint" id="ivChHint">Transport TTs: tap its layout (standard by size), or type the chambers.</div>
      <div class="sect-title" style="margin-top:14px">What's in each chamber</div>
      <div id="ivProd"></div>
      <div class="hint" id="ivSum" style="margin-top:6px"></div>
      <div class="row-actions"><button class="btn" data-x>Cancel</button><button class="cta" data-save>${inv ? 'Save changes' : 'Add to the list'}</button></div>`;
    const tt = body.querySelector('#ivTT');
    const ch = body.querySelector('#ivCh');
    const prodEl = body.querySelector('#ivProd');
    let prodOf = {};
    if (known) for (const c of known.chambers) prodOf[c.no] = c.product || '';
    const parseCh = () => ch.value.split(/[,\s]+/).map(Number).filter((x) => x > 0 && x <= 30);
    // a chamber not tapped yet: what the invoice's lines say it holds (MS in C1 first, as
    // chamberLayout reads an invoice), not "HSD" for all - a tapped layout would drop its MS
    const guess = (caps) => {
      if (!inv?.lines?.length) return {};
      const lay = chamberLayout({ ...inv, chambers: caps.map((kl, i) => ({ no: i + 1, qty_kl: kl })) }, null);
      return Object.fromEntries(lay.chambers.filter((c) => c.product).map((c) => [c.no, c.product]));
    };
    const draw = () => {
      const caps = parseCh();
      const g = guess(caps);
      prodEl.innerHTML = caps.map((kl, i) => {
        const no = i + 1;
        const cur = prodOf[no] ?? g[no] ?? (i === 0 && !Object.keys(prodOf).length ? 'HSD' : prodOf[no - 1] || 'HSD');
        prodOf[no] = cur;
        return `<div class="plan-tank" style="grid-template-columns:70px minmax(0,1fr)"><div class="pt-name">C${no} <span class="hint">${kl} KL</span></div>
          <div class="seg">${['MS', 'HSD', 'XG'].map((p) => `<button type="button" class="${cur === p ? 'on' : ''}" data-ch="${no}" data-p="${p}">${productShort(p)}</button>`).join('')}</div></div>`;
      }).join('') || '<div class="hint">Type the chambers above.</div>';
      const tot = {};
      caps.forEach((kl, i) => { const p = prodOf[i + 1]; if (p) tot[p] = (tot[p] || 0) + kl; });
      body.querySelector('#ivSum').textContent = Object.entries(tot).map(([p, kl]) => `${productShort(p)} ${kl} KL`).join(' · ');
    };
    tt.oninput = () => {
      const own = ownTT(tt.value, state.settings);
      if (own && !ch.value) {
        ch.value = own.chambers.join(', ');
        body.querySelector('#ivChHint').textContent = 'Our TT — its chambers are filled in.';
        draw();
      }
    };
    ch.oninput = draw;
    body.querySelectorAll('[data-std]').forEach((b) => { b.onclick = () => { ch.value = b.dataset.std; prodOf = {}; draw(); }; });
    prodEl.onclick = (e) => {
      const b = e.target.closest('[data-ch]');
      if (!b) return;
      prodOf[Number(b.dataset.ch)] = b.dataset.p;
      draw();
    };
    draw();
    body.querySelector('[data-x]').onclick = () => closeSheet();
    body.querySelector('[data-save]').onclick = async () => {
      const ttNo = normTT(tt.value);
      const caps = parseCh();
      if (!/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{3,4}$/.test(ttNo)) { toast('Type the truck number, e.g. OD23U8210.'); return; }
      if (!caps.length) { toast('Type the chambers (KL each).'); return; }
      const chambers = caps.map((kl, i) => {
        const old = inv?.chambers?.find((c) => c.no === i + 1);
        return { no: i + 1, qty_kl: kl, dip_cm: old?.dip_cm ?? null, pl_cm: old?.pl_cm ?? null };
      });
      const byP = {};
      caps.forEach((kl, i) => { const p = prodOf[i + 1]; if (p) (byP[p] ||= []).push(i + 1); });
      const bare = caps.map((kl, i) => i + 1).filter((no) => !prodOf[no]);
      if (bare.length) { toast(`Tap what's in chamber ${compactNos(bare)} — every chamber comes full.`, 4000); return; }
      if (!Object.keys(byP).length) { toast('Pick the product in at least one chamber.'); return; }
      const oldLines = inv?.lines || [];
      const keyOf = (l) => productKey(l.column_key || l.product);
      const lines = Object.entries(byP).map(([p, nos]) => {
        const old = oldLines.find((l) => keyOf(l) === p);
        return {
          product: old?.product || PRODUCTS[p].name, column_key: old?.column_key || { MS: 'MS | EBMS', HSD: 'HSD', XG: 'XtraGreen HSD' }[p],
          // the invoice's own quantity stays (it's what was billed); a new line's is its chambers'
          qty_kl: old && Number(old.qty_kl) > 0 ? old.qty_kl : round2(nos.reduce((a, n) => a + caps[n - 1], 0)),
          compartments: nos, density15: old?.density15 ?? null, terminal_tank: old?.terminal_tank ?? null, value: old?.value ?? null,
        };
      });
      // a product the invoice has that no chamber holds now: kept (its line is the bill), and said so
      const dropped = oldLines.filter((l) => keyOf(l) && !byP[keyOf(l)]);
      for (const l of dropped) lines.push({ ...l, compartments: [] });
      const off = lines.filter((l) => {
        const nos = byP[keyOf(l)] || [];
        return Math.abs(nos.reduce((a, n) => a + caps[n - 1], 0) - Number(l.qty_kl || 0)) > 0.05;
      });
      if (inv && off.length && !(await ask('The chambers don\'t match the invoice', `${off.map((l) => {
        const kl = (byP[keyOf(l)] || []).reduce((a, n) => a + caps[n - 1], 0);
        return `${esc(productShort(keyOf(l)))}: the invoice has ${l.qty_kl} KL, the chambers ${round2(kl)} KL`;
      }).join('<br>')}<br><br>The invoice's quantities stay as billed. Save these chambers anyway?`, { ok: 'Save anyway', cancel: 'Fix the chambers' }))) return;
      const dateIso = body.querySelector('#ivDate').value;
      const row = inv ? { ...inv, lines, chambers } : {
        invoice_no: body.querySelector('#ivNo').value.trim() || `M-${dateIso.replace(/-/g, '')}-${body.querySelector('#ivTime').value.replace(':', '')}-${ttNo.slice(-4)}`,
        invoice_date: dateIso ? dateIso.split('-').reverse().join('/') : null,
        invoice_time: body.querySelector('#ivTime').value || null,
        tt_no: ttNo, lines, chambers, density15: null, seals: null, origin: null, amount: null, gmail_msg_id: null,
        source: 'manual', dismissed: false, note: null,
      };
      if (!inv && state.invoices.some((x) => x.invoice_no === row.invoice_no)) { toast('That invoice number is already in the list.'); return; }
      await saveInvoice(row);
      closeSheet();
      toast(inv ? 'Invoice updated.' : 'Invoice added.');
    };
  });
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

// The app version this phone has: the newest of its saved app files (sw.js).
async function appVersion() {
  try {
    const nos = (await caches.keys()).map((k) => /^vriddhi-decant-v(\d+)$/.exec(k)?.[1]).filter(Boolean).map(Number);
    return nos.length ? `v${Math.max(...nos)}` : '';
  } catch { return ''; }
}

function settingsSheet() {
  openSheet('Settings', (body) => {
    const s = state.settings;
    const c = state.chart;
    const issues = chartIssues(c);
    body.innerHTML = `
      <label class="f">Your name on this phone (saved with each decantation)<input type="text" id="stOp" value="${esc(state.device.operator || '')}" placeholder="optional"></label>
      <div class="f" style="margin-top:12px">Look on this phone
        <div class="seg" id="stTheme" role="group" aria-label="Look">${THEMES.map((k) => `<button type="button" data-theme-pick="${k}" class="${themeChoice() === k ? 'on' : ''}" aria-pressed="${themeChoice() === k}" style="display:inline-flex;align-items:center;gap:6px">${themeIcon(k)}${{ auto: 'Auto', light: 'Light', dark: 'Dark' }[k]}</button>`).join('')}</div>
        <span class="hint" id="stThemeHint">${esc(themeChoice() === 'auto' ? themeLabel() : 'Changes at once — Auto follows the phone\'s light / dark setting.')}</span></div>
      <div class="sect-title" style="margin-top:16px">Tanks <span class="hint">underground tanks — add, change or remove</span></div>
      <div id="stTanks"></div>
      <div class="row-actions" style="justify-content:flex-start"><button class="btn sm" id="stTankAdd">＋ Add a tank</button></div>
      <div class="hint">Room is counted up to "fill up to" — our 20 KL tanks take 20,500 L (they hold about 21,000 L); the automation's ullage is to 20,000 L.
        The tank number is the automation's "Tank N", so screenshots are read into the right tank. Every tank uses the one dip chart below.</div>
      <div class="sect-title" style="margin-top:16px">Checks</div>
      <div class="grid2">
        <label class="f">Variation is OK within (%)<input type="number" id="stTol" step="0.05" value="${s.tolerancePct}"></label>
        <label class="f">… or within (L), whichever is more<input type="number" id="stTolL" step="1" value="${s.toleranceMinL}"></label>
        <label class="f">Warn when a tank would have less room than (L)<input type="number" id="stWarn" step="10" value="${s.warnRoomL}"></label>
        <label class="f">A stock reading is old after (minutes)<input type="number" id="stStale" step="5" value="${s.staleMinutes}"></label>
        <label class="f">Wait after decanting before the after-stock (min)<input type="number" id="stSettle" step="1" value="${s.settleMinutes}"></label>
        <label class="f">Truck density vs invoice, OK within (± kg/m³)<input type="number" id="stDens" step="0.5" value="${s.densityLimit}"></label>
        <label class="f">Show undecanted invoices from the last (days)<input type="number" id="stPend" step="1" min="1" value="${s.pendingDays}"></label>
      </div>
      <div class="sect-title" style="margin-top:16px">Decanting time <span class="hint">one pipe per tank, a chamber at a time</span></div>
      ${[[5, 'stE5', s.emptySecs5], [4, 'stE4', s.emptySecs4]].map(([kl, k, secs]) => `<div class="f" style="margin-bottom:8px">A ${kl} KL chamber empties in
        <div class="minsec"><input type="number" id="${k}m" min="1" max="60" step="1" inputmode="numeric" value="${Math.floor(Math.round(secs) / 60)}" aria-label="${kl} KL chamber, minutes"><span>min</span>
          <input type="number" id="${k}s" min="0" max="59" step="1" inputmode="numeric" value="${Math.round(secs) % 60}" aria-label="${kl} KL chamber, seconds"><span>s</span></div></div>`).join('')}
      <div class="f" style="margin-bottom:8px">Moving the pipe to the next chamber takes
        <div class="minsec"><input type="number" id="stPMm" min="0" max="10" step="1" inputmode="numeric" value="${Math.floor(Math.round(s.pipeMoveSecs) / 60)}" aria-label="Moving the pipe, minutes"><span>min</span>
          <input type="number" id="stPMs" min="0" max="59" step="1" inputmode="numeric" value="${Math.round(s.pipeMoveSecs) % 60}" aria-label="Moving the pipe, seconds"><span>s</span></div></div>
      <div class="hint" id="stEHint"></div>
      <div class="sect-title" style="margin-top:16px">Our TTs <span class="hint">tank trucks — one per line: number: chambers (KL from C1)</span></div>
      <textarea id="stOwn" rows="3" style="font-family:var(--mono);font-size:14px">${esc((s.ownTTs || []).map((o) => `${o.tt}: ${o.chambers.join(', ')}`).join('\n'))}</textarea>
      <div class="sect-title" style="margin-top:12px">Transport TTs <span class="hint">any other TT — its layouts by size, KL: 22: 4.5+4.5+4.5+4.5+4 | 5+5+4+4+4</span></div>
      <textarea id="stLayouts" rows="5" style="font-family:var(--mono);font-size:14px">${esc(layoutsText(s.transportTTs))}</textarea>
      <label class="f" style="margin-top:10px">Our delivery tankers (Loading app) to leave out on the Plan tab, comma separated
        <input type="text" id="stExTk" autocapitalize="characters" value="${esc((s.excludeTankers || []).join(', '))}" placeholder="OD15AF5510"></label>
      <label class="f" style="margin-top:10px">The cloud keeps
        <select id="stKeep">${KEEP_OPTIONS.map(([k, l]) => `<option value="${k}" ${s.keep === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <div class="hint" style="margin-top:4px">Each finished month is also an Excel log file (Log tab). An older month is cleared from the cloud once its file is downloaded — never before. Stock screenshots are kept for the day they were read — on the phone and, shrunk, in the cloud — so any phone's result pictures that day can show them; they're deleted the next day.</div>
      <div class="hint" id="stUse" style="margin-top:4px">${cloudUse()}</div>
      <label class="f" style="margin-top:10px">The automation writes dates as
        <select id="stDate"><option value="MDY" ${s.dateOrder === 'MDY' ? 'selected' : ''}>MM/DD/YYYY (09/26/2026)</option><option value="DMY" ${s.dateOrder === 'DMY' ? 'selected' : ''}>DD/MM/YYYY (26/09/2026)</option></select></label>
      <div class="row-actions"><button class="cta" id="stSave">Save settings</button></div>
      <div class="hr"></div>
      <div class="sect-title">Dip chart</div>
      <div class="hint">${esc(c.name || '')}: ${c.litres.length.toLocaleString('en-IN')} readings, ${c.startCm}–${round2(chartMaxCm(c))} cm every ${c.stepCm} cm, up to ${fmtL(c.litres[c.litres.length - 1])}.
        ${c === DIP_CHART ? 'The chart\'s 143.2–143.9 cm rows (all 15,687.45 L in the sheet) were put back on the line between 143.1 and 144.0 cm.' : ''}
        ${issues.length ? `${issues.length} small step${issues.length === 1 ? '' : 's'} where the litres don't rise (${issues.map((i) => `${i.cm} cm`).join(', ')}).` : ''}</div>
      <div class="row-actions" style="justify-content:flex-start">
        <button class="btn" id="stCalc">📏 Dip ↔ litres</button>
        <button class="btn" id="stChart">⬆ Upload a chart (.xlsx / .csv)</button>
        ${c !== DIP_CHART ? '<button class="btn" id="stChartReset">Use the built-in chart</button>' : ''}
      </div>
      <div class="hr"></div>
      <div class="sect-title">This phone</div>
      <div class="hint">${cloudEnabled ? `Cloud: ${esc(state.cloud)}${state.outbox.length ? ` · ${state.outbox.length} change(s) waiting to be sent` : ''}.` : 'Cloud not set up — everything stays on this phone.'}</div>
      <div class="hint" id="stVersion"></div>
      <div class="row-actions" style="justify-content:flex-start">
        <button class="btn" id="stRefresh">↻ Refresh from the cloud</button>
        <button class="btn danger" id="stClear">Clear this phone's copy</button>
      </div>
      ${cloudEnabled && state.login.email ? `<div class="hint" style="margin-top:8px">This phone's login: <b>${esc(state.login.email)}</b> (it stays signed in).</div>` : ''}
      ${cloudEnabled && state.owner.ok ? `<div class="hint" style="margin-top:8px">Owner: signed in as <b>${esc(state.owner.email)}</b> — the Log and Reports tabs are open on this phone.</div>
        <div class="row-actions" style="justify-content:flex-start"><button class="btn" id="stOwnerOut">Owner: sign out</button></div>` : ''}`;
    // a chamber's time from its minutes and seconds (1–60 min), else as it was
    const emptySecs = (k, dflt) => {
      const m = Number(body.querySelector(`#${k}m`).value);
      const sec = Number(body.querySelector(`#${k}s`).value || 0);
      return Number.isInteger(m) && Number.isInteger(sec) && sec >= 0 && sec < 60 && m * 60 + sec >= 60 && m * 60 + sec <= 3600 ? m * 60 + sec : dflt;
    };
    // the pipe's move (0–10 min), else as it was
    const moveSecs = () => {
      const m = Number(body.querySelector('#stPMm').value || 0);
      const sec = Number(body.querySelector('#stPMs').value || 0);
      return Number.isInteger(m) && Number.isInteger(sec) && m >= 0 && sec >= 0 && sec < 60 && m * 60 + sec <= 600 ? m * 60 + sec : s.pipeMoveSecs;
    };
    const emptyHint = () => {
      const t = { emptySecs5: emptySecs('stE5', s.emptySecs5), emptySecs4: emptySecs('stE4', s.emptySecs4) };
      const own = (s.ownTTs || [])[0];
      const moves = own ? (own.chambers.length - 1) * moveSecs() : 0;
      body.querySelector('#stEHint').textContent = `So a 4.5 KL chamber takes ${fmtMinSec(chamberSeconds(4500, t))}${own ? `, and ${own.tt} (${own.chambers.join('+')} KL) ${fmtMinSec(own.chambers.reduce((a, kl) => a + chamberSeconds(kl * 1000, t), 0) + moves)} on one pipe, with its ${own.chambers.length - 1} pipe moves` : ''}. The decanting picture and each tank's time left follow these.`;
    };
    emptyHint();
    body.querySelectorAll('.minsec input').forEach((i) => { i.oninput = emptyHint; });

    // The tanks, edited here and saved with the rest. A removed tank is only
    // marked till Save (↺ Undo puts it back); a tank being decanted can't be
    // removed or change its product.
    const busy = busyTanks();
    const saved = new Map(s.tanks.map((t) => [t.id, t]));
    const work = s.tanks.map((t) => ({ ...t, fillTo: fillLimit(t), removed: false }));
    const boxes = body.querySelector('#stTanks');
    const intOr = (v, dflt) => (v.trim() === '' ? dflt : Number(v));
    const readTanks = () => work.forEach((t, i) => {
      if (t.removed) return;
      const q = (k) => boxes.querySelector(`[data-${k}="${i}"]`);
      t.no = intOr(q('tn').value, NaN);
      t.product = q('tp').value;
      t.capacity = intOr(q('tc').value, NaN);
      t.fillTo = intOr(q('tf').value, NaN);
    });
    const drawTanks = () => {
      boxes.innerHTML = work.map((t, i) => {
        const old = t.id ? saved.get(t.id) : null;
        const head = old ? `Tank ${old.no}` : 'New tank';
        if (t.removed) {
          const left = work.some((x) => !x.removed && x.product === old.product);
          return `<div class="pt-name" style="margin-top:6px;display:flex;align-items:center;gap:8px"><s>${head}</s>
            <button type="button" class="btn sm ghost" data-tundo="${i}" style="margin-left:auto">↺ Undo</button></div>
            <div class="hint" style="margin-bottom:8px">${esc(PRODUCTS[old.product]?.name || old.product)} — removed when you save. Its decantations stay in the Log and reports as "Tank ${old.no} (removed)".${left ? '' : ` <b>No tank will be left for ${esc(productShort(old.product))}</b> — its loads can't be decanted in the app.`}</div>`;
        }
        const busyNow = t.id && busy.has(t.id);
        return `<div class="pt-name" style="margin-top:6px;display:flex;align-items:center;gap:8px">${head}${busyNow ? ' <span class="hint">being decanted</span>' : ''}
            <button type="button" class="btn sm ghost danger" data-trm="${i}" style="margin-left:auto" ${busyNow ? 'disabled' : ''}>✕ Remove</button></div>
          <div class="grid2" style="margin-bottom:8px;align-items:end">
          <label class="f">Tank no.<input type="number" data-tn="${i}" value="${Number.isFinite(t.no) ? t.no : ''}" min="1" max="99" step="1" inputmode="numeric"></label>
          <label class="f">Product<select data-tp="${i}" ${busyNow ? 'disabled' : ''}>${Object.values(PRODUCTS).map((p) => `<option value="${p.key}" ${t.product === p.key ? 'selected' : ''}>${p.name}</option>`).join('')}</select></label>
          <label class="f">Capacity (L)<input type="number" data-tc="${i}" value="${Number.isFinite(t.capacity) ? t.capacity : ''}" inputmode="numeric"></label>
          <label class="f">Fill up to (L)<input type="number" data-tf="${i}" value="${Number.isFinite(t.fillTo) ? t.fillTo : ''}" inputmode="numeric"></label></div>`;
      }).join('');
    };
    drawTanks();
    boxes.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-trm]');
      const undo = e.target.closest('[data-tundo]');
      if (!rm && !undo) return;
      readTanks();
      if (rm) {
        const i = Number(rm.dataset.trm);
        const t = work[i];
        if (t.id && busy.has(t.id)) { toast(`${tankName(t.id)} is being decanted — finish that first.`, 4000); return; }
        if (t.id) t.removed = true;
        else work.splice(i, 1);                // a tank added just now: gone at once
      } else work[Number(undo.dataset.tundo)].removed = false;
      drawTanks();
    });
    body.querySelector('#stTankAdd').onclick = () => {
      readTanks();
      const live = work.filter((t) => !t.removed);
      const last = live[live.length - 1] || DEFAULT_TANK;
      const nos = live.map((t) => t.no).filter(Number.isFinite);
      work.push({ id: null, no: (nos.length ? Math.max(...nos) : 0) + 1, product: last.product, capacity: last.capacity, fillTo: fillLimit(last), removed: false });
      drawTanks();
      boxes.querySelector(`[data-tn="${work.length - 1}"]`)?.focus();
    };
    body.querySelector('#stSave').onclick = async () => {
      // (a field left empty keeps the default: never 0, which would turn a tolerance off)
      const num = (id, lo, hi, dflt) => {
        const raw = String(body.querySelector(id).value ?? '').trim();
        const v = raw === '' ? NaN : Number(raw.replace(/[\s,]/g, ''));
        return Number.isFinite(v) && v >= lo && v <= hi ? v : dflt;
      };
      readTanks();
      const keep = work.filter((t) => !t.removed);
      const problems = tankProblems(keep);
      if (problems.length) { toast(problems[0], 5000); return; }
      // a tank another phone has started decanting into since this sheet opened
      const busyNow = busyTanks();
      // (nor one an open decantation names at all - even a tank of it already read - or it couldn't be drawn)
      const named = new Set(state.sessions.filter((x) => ['draft', 'decanting', 'settling'].includes(x.status))
        .flatMap((x) => (x.data?.tanks || []).map((t) => t.tank)));
      const clash = work.find((t) => t.id && ((busyNow.has(t.id) && saved.get(t.id).product !== t.product)
        || (t.removed && (busyNow.has(t.id) || named.has(t.id)))));
      if (clash) { toast(`${tankName(clash.id)} is being decanted — it can't be ${clash.removed ? 'removed' : 'given another product'} now.`, 5000); return; }
      // new tanks get an id no tank has had: not one in use, removed, or with a stock reading
      const taken = new Set([...keep.map((t) => t.id).filter(Boolean), ...(s.retiredTanks || []).map((t) => t.id), ...work.map((t) => t.id).filter(Boolean), ...Object.keys(state.tankState)]);
      const tanksNew = keep.map((t) => {
        const id = t.id || newTankId(t.no, taken);
        taken.add(id);
        return { id, no: t.no, product: t.product, capacity: t.capacity, fillTo: t.fillTo };
      }).sort((a, b) => a.no - b.no);
      const now = new Date().toISOString();
      const retiredTanks = [
        ...(s.retiredTanks || []),
        ...work.filter((t) => t.removed).map((t) => ({ id: t.id, no: saved.get(t.id).no, product: saved.get(t.id).product, capacity: saved.get(t.id).capacity, removedAt: now })),
      ];
      saveDevice({ operator: body.querySelector('#stOp').value.trim() });
      await saveConfig({
        settings: {
          ...(state.config.settings || {}), tanks: tanksNew, retiredTanks,
          tolerancePct: num('#stTol', 0, 5, s.tolerancePct), toleranceMinL: num('#stTolL', 0, 1000, s.toleranceMinL),
          warnRoomL: num('#stWarn', 0, 5000, s.warnRoomL), staleMinutes: num('#stStale', 1, 1440, s.staleMinutes),
          settleMinutes: num('#stSettle', 0, 120, s.settleMinutes), densityLimit: num('#stDens', 0, 20, s.densityLimit),
          emptySecs5: emptySecs('stE5', s.emptySecs5), emptySecs4: emptySecs('stE4', s.emptySecs4), pipeMoveSecs: moveSecs(),
          pendingDays: num('#stPend', 1, 60, s.pendingDays),
          dateOrder: body.querySelector('#stDate').value,
          keep: body.querySelector('#stKeep').value,
          excludeTankers: body.querySelector('#stExTk').value.split(/[,;\s]+/).map((x) => x.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')).filter(Boolean),
          ownTTs: body.querySelector('#stOwn').value.split(/\n/).map((line) => {
            const m = /^\s*([A-Za-z0-9 -]+?)\s*[:=]\s*(.+)$/.exec(line);
            return m ? { tt: normTT(m[1]), chambers: m[2].split(/[,+\s]+/).map(Number).filter((x) => x > 0 && x <= 30) } : null;
          }).filter((o) => o && o.tt && o.chambers.length),
          transportTTs: (() => { const t = parseLayouts(body.querySelector('#stLayouts').value); return Object.keys(t).length ? t : s.transportTTs; })(),
        },
      });
      closeSheet();
      toast('Settings saved.');
    };
    body.querySelector('#stTheme').addEventListener('click', (e) => {
      const b = e.target.closest('[data-theme-pick]');
      if (!b) return;
      setTheme(b.dataset.themePick);
      body.querySelectorAll('[data-theme-pick]').forEach((x) => {
        x.classList.toggle('on', x === b);
        x.setAttribute('aria-pressed', String(x === b));
      });
      body.querySelector('#stThemeHint').textContent = themeChoice() === 'auto' ? themeLabel() : 'Changes at once — Auto follows the phone\'s light / dark setting.';
    });
    body.querySelector('#stCalc').onclick = () => dipCalculator();
    body.querySelector('#stChart').onclick = () => uploadChart();
    body.querySelector('#stChartReset')?.addEventListener('click', async () => { await saveConfig({ chart: null }); closeSheet(); toast('Using the built-in dip chart.'); });
    appVersion().then((v) => {
      const el = body.querySelector('#stVersion');
      if (el && v) el.textContent = `App version ${v} — an update arrives the next time the app is opened with a signal.`;
    });
    body.querySelector('#stRefresh').onclick = () => { refreshNow(); toast('Refreshing…'); };
    body.querySelector('#stOwnerOut')?.addEventListener('click', async () => {
      await ownerSignOut();
      closeSheet();
      toast(state.login.needed ? 'Signed out: sign in again with the phone\'s login.' : 'Signed out: the Log and Reports tabs are locked on this phone.');
      render();
    });
    body.querySelector('#stClear').onclick = async () => {
      if (!(await ask('Clear this phone\'s copy?', `Everything synced to the cloud stays there and comes back on refresh.${state.outbox.length ? ` <b>${state.outbox.length} change(s) not yet sent will be lost.</b>` : ''}`, { ok: 'Clear', danger: true }))) return;
      await clearDevice();
      await clearShots();
      location.reload();
    };
  });
}

// Supabase's free plan: 500 MB of database and 5 GB downloaded a month. What
// this app has in it (≈5 KB a decantation, ≈1 KB an invoice, with the
// database's own overhead) and what this phone downloaded this month.
function cloudUse() {
  if (!cloudEnabled) return '';
  loadMonths();
  const n = Object.values(cloudMonths.counts || {}).reduce((a, x) => ({ s: a.s + x.sessions, i: a.i + x.invoices }), { s: 0, i: 0 });
  const size = (bytes) => (bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1048576).toLocaleString('en-IN', { maximumFractionDigits: bytes < 10485760 ? 1 : 0 })} MB`);
  const used = n.s * 6 * 1024 + n.i * 1.5 * 1024;
  const got = meterNow().bytes;
  return `${cloudMonths.status === 'done' ? `In the cloud: ${n.s.toLocaleString('en-IN')} decantations and ${n.i.toLocaleString('en-IN')} invoices, ≈${size(used)} of the free plan's 500 MB. ` : ''}This phone has downloaded ≈${size(got)} from it this month (the free plan allows 5 GB a month, all phones together).`;
}

async function uploadChart() {
  const file = await pickFile('.xlsx,.xlsm,.xls,.csv,text/csv');
  if (!file) return;
  try {
    let rows;
    if (/\.csv$/i.test(file.name)) {
      rows = (await file.text()).split(/\r?\n/).map((l) => l.split(/[,;\t]/));
    } else {
      const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames.find((n) => /dip|stock/i.test(n)) || wb.SheetNames[0]];
      rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true });
    }
    const chart = chartFromRows(rows, file.name);
    if (!(await ask('Use this dip chart?', `${esc(file.name)}: ${chart.litres.length} readings from ${chart.startCm} cm (${fmtL(chart.litres[0], 2)}) to ${round2(chartMaxCm(chart))} cm (${fmtL(chart.litres.at(-1), 2)}), every ${chart.stepCm} cm.
      ${chartIssues(chart).length ? `<br><br>${chartIssues(chart).length} row(s) where the litres don't rise — check the sheet.` : ''}`, { ok: 'Use it' }))) return;
    await saveConfig({ chart });
    toast('Dip chart updated on every phone.');
  } catch (e) {
    toast(`Couldn't read the chart: ${e.message || e}`, 5000);
  }
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

// The header's ◐ / ☀ / ☾ button shows this phone's look choice.
function showThemeButton() {
  const b = document.getElementById('btnTheme');
  if (!b) return;
  b.innerHTML = themeIcon();
  b.title = `Look: ${themeLabel()} — tap to change`;
  b.setAttribute('aria-label', `Look: ${themeLabel()}. Tap to change.`);
}

function boot() {
  initTv();                        // (on a TV: bigger, and the remote moves about)
  initTheme();
  showThemeButton();
  onTheme(showThemeButton);
  document.getElementById('btnTheme').onclick = () => {
    nextTheme();
    toast(`Look: ${themeLabel()}`);
  };
  document.getElementById('tabbar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) setTab(b.dataset.tab);
  });
  document.getElementById('view-home').addEventListener('click', onHomeClick);
  document.getElementById('btnStock').onclick = () => stockFlow();
  // the tab bar sticks right under the header, however tall it is (bigger text on Android)
  const header = document.querySelector('header');
  const setHdr = () => document.documentElement.style.setProperty('--hdr', `${header.offsetHeight}px`);
  setHdr();
  if (window.ResizeObserver) new window.ResizeObserver(setHdr).observe(header);
  document.getElementById('btnRefresh').onclick = () => { refreshNow(); render(); toast('Refreshing…'); };
  document.getElementById('btnSettings').onclick = () => settingsSheet();
  try {
    const t = localStorage.getItem('vriddhi-decant-tab');
    if (['home', 'plan', 'monitor', 'log', 'reports'].includes(t)) APP.tab = t;
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === APP.tab));
  } catch { /* ignore */ }
  onChange(render);
  onSessionReplaced((id) => {
    const s = state.sessions.find((x) => x.id === id);
    toast(`${s?.tt_no || 'A decantation'} was moved on meanwhile (tank stock server or another phone) — showing that; the change made on this phone before it wasn't kept.`, 6000);
  });
  initStore().then(render);
  tidyShots();
  render();
  // A redraw held back while typing happens once the field lets go — but not
  // in the middle of a tap (a redraw between touch-down and click would swallow
  // the click, e.g. on "Save" right after typing on iPhone).
  let down = false;
  document.addEventListener('pointerdown', () => { down = true; }, true);
  document.addEventListener('pointerup', () => { setTimeout(() => { down = false; }, 400); }, true);
  document.addEventListener('pointercancel', () => { down = false; }, true);
  const settle = () => {
    if (!skipped) return;
    const a = document.activeElement;
    if (a && a !== document.body && /INPUT|SELECT|TEXTAREA/.test(a.tagName)) return;
    if (down) { setTimeout(settle, 250); return; }
    skipped = false;
    render();
  };
  document.addEventListener('focusout', () => setTimeout(settle, 0));
  let resizeT;
  window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(render, 200); });
  // the decanting pictures: chambers empty and tanks fill by the clock, and
  // the attendant moves the pipe between chambers
  runScenes();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

boot();
