// The pictures the fleet screens share, in the app's own look (dark glass,
// orange light, Sora), like the Ledger app's: Shree Shyam Logistics' logo and
// name on top, the figure that matters as a big orange hero, tiles, then
// every row — as many A4-shaped pages as it needs (or one card).
//   ssfcPagesSvg()     — the SSFC account: what SSFC owes, invoices cleared
//                        oldest first, month by month, every payment
//   vehiclePagesSvg()  — a vehicle's statement for a period: every trip with
//                        its freight, SSFC deductions, own costs and income
//   reconPagesSvg()    — a vehicle's diesel recon, trip by trip
//   tripCardSvg()      — one trip: the bulker, dates, weights, money, diesel
//   driverPagesSvg()   — a driver's spell on a truck: trips, salary, advances
//   fleetPagesSvg()    — the fleet for a period: by vehicle, route and month
//   roadCardSvg()      — on the road now, every vehicle
// Pure: SVG strings in, images as data: URLs and fonts as @font-face CSS
// passed in. app.js turns them into JPEGs (and a PDF) to share.

import { costBreakdown, dieselAmount, dieselLitres, ownExpenses, routeOf, ssfcDeductions, totals, tripDays } from './analyse.js';
import { extraKind } from './tripdiesel.js';
import { ordinal } from './loans.js';
import { plateText, RTO_GROSS } from './bulker.js';

export const PAGE = { width: 1280, height: 1810 };                 // px; A4's shape
export const PAGE_PT = { width: 595.28, height: 841.89 };
export const CARD_WIDTH = 1080;

const C = {
  bg: '#0b0807', ink: '#f5f0eb', muted: '#b4aba2', faint: '#7c746c', good: '#2fd08a', bad: '#ff6b5e', warn: '#ffb23e',
  amber: '#ff9e42', s1: '#3987e5', s2: '#d95926', s3: '#199e70', s4: '#c98500', s5: '#d55181', s6: '#9085e9', s7: '#e66767', s8: '#008300',
};
const LOAD_COLOR = { top: C.good, ok: C.ink, low: C.warn, poor: C.bad };
const loadNote = (b) => (!b ? '' : b.grade === 'top' ? '★ full load' : `−${b.gapNear.toFixed(2)} T vs best`);
const SERIES = [C.s1, C.s2, C.s3, C.s4, C.s5, C.s6, C.s7, C.s8, C.faint];
const SANS = 'Sora, "Noto Sans Devanagari", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULLMON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r1 = (n) => Math.round(n * 10) / 10;
const sum = (xs, f) => xs.reduce((a, x) => a + (Number(f(x)) || 0), 0);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---- numbers and dates ----------------------------------------------------------------
const ind = (n, d = 0) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
export function rupees(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const a = Math.abs(v);
  return `${v < 0 ? '−' : ''}₹${ind(a, a < 1000 && a % 1 ? 2 : 0)}`;
}
const signedRupees = (n) => `${n > 0.5 ? '+' : ''}${rupees(n)}`;
const litres = (n) => `${ind(n, Math.abs(n) < 100 && n % 1 ? 1 : 0)} L`;
const signedLitres = (n) => `${n > 0.05 ? '+' : n < -0.05 ? '−' : ''}${ind(Math.abs(n), Math.abs(n) < 100 && n % 1 ? 1 : 0)} L`;
const tonnes = (n, d = 2) => `${ind(n, d)} T`;
export const dMon = (iso) => (iso ? `${iso.slice(8, 10)} ${MON[Number(iso.slice(5, 7)) - 1]}` : '');
export const dMonY = (iso) => (iso ? `${dMon(iso)} ${iso.slice(0, 4)}` : '');
const monY = (ym) => (ym ? `${MON[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}` : '');
const monthLong = (ym) => (ym ? `${FULLMON[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}` : '');
const shortVeh = (v) => String(v || '').slice(-4);

// ---- text that fits (a cautious estimate of Sora's widths) -------------------------------
export function textWidth(text, size, weight = 400) {
  let w = 0;
  for (const ch of String(text)) {
    if (/[\u0900-\u0903\u093a-\u094f\u0951-\u0957\u0962\u0963]/.test(ch)) w += 0.06;      // Devanagari vowel signs: no width of their own
    else if (/[\u0900-\u097f]/.test(ch)) w += 0.66;
    else if (ch === ' ') w += 0.28;
    else if (/[0-9]/.test(ch)) w += 0.62;
    else if (/[A-Z]/.test(ch)) w += 0.7;
    else if (/[a-z]/.test(ch)) w += 0.57;
    else if (/[.,:;'|!]/.test(ch)) w += 0.3;
    else w += 0.62;
  }
  return w * size * (weight >= 700 ? 1.07 : weight >= 600 ? 1.04 : 1);
}
// words into lines no wider than max
export function wrap(text, max, size, weight = 400) {
  const lines = [];
  let cur = '';
  for (const word of String(text ?? '').split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && textWidth(next, size, weight) > max) { lines.push(cur); cur = word; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}
export function fit(text, max, size, weight = 400) {
  const s = String(text ?? '');
  if (textWidth(s, size, weight) <= max) return s;
  let out = s;
  while (out.length > 1 && textWidth(`${out}…`, size, weight) > max) out = out.slice(0, -1);
  return `${out.trimEnd()}…`;
}

const T = (x, y, text, { size = 20, weight = 400, fill = C.ink, anchor = 'start', opacity, spacing, max } = {}) => {
  if (text == null || text === '') return '';
  const s = max ? fit(text, max, size, weight) : String(text);
  return `<text x="${r1(x)}" y="${r1(y)}" font-size="${size}" font-weight="${weight}" fill="${fill}"${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}${opacity != null ? ` fill-opacity="${opacity}"` : ''}${spacing ? ` letter-spacing="${spacing}"` : ''}>${esc(s)}</text>`;
};
const R = (x, y, w, h, { rx = 0, fill = '#fff', opacity, stroke, strokeOpacity } = {}) => `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(Math.max(0, w))}" height="${r1(Math.max(0, h))}"${rx ? ` rx="${rx}"` : ''} fill="${fill}"${opacity != null ? ` fill-opacity="${opacity}"` : ''}${stroke ? ` stroke="${stroke}" stroke-opacity="${strokeOpacity ?? 1}" stroke-width="1.5"` : ''}/>`;

function defs(fontCss = '', extraCss = '') {
  return `<defs>
<style>${fontCss || ''} text { font-family: ${SANS}; font-variant-numeric: tabular-nums; } ${extraCss || ''}</style>
<linearGradient id="brand" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4511e"/><stop offset=".55" stop-color="#ff7a1a"/><stop offset="1" stop-color="#ff9e42"/></linearGradient>
<radialGradient id="g1" cx=".85" cy="0" r=".65"><stop offset="0" stop-color="#f4511e" stop-opacity=".34"/><stop offset="1" stop-color="#f4511e" stop-opacity="0"/></radialGradient>
<radialGradient id="g2" cx="0" cy=".06" r=".55"><stop offset="0" stop-color="#ff9e42" stop-opacity=".15"/><stop offset="1" stop-color="#ff9e42" stop-opacity="0"/></radialGradient>
<radialGradient id="g3" cx=".5" cy="1.04" r=".6"><stop offset="0" stop-color="#2b4fb0" stop-opacity=".2"/><stop offset="1" stop-color="#2b4fb0" stop-opacity="0"/></radialGradient>
<radialGradient id="shine" cx=".92" cy="0" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
</defs>`;
}
const backdrop = (w, h) => `${R(0, 0, w, h, { fill: C.bg })}${R(0, 0, w, Math.min(h, 1400), { fill: 'url(#g1)' })}${R(0, 0, w, Math.min(h, 1200), { fill: 'url(#g2)' })}${R(0, Math.max(0, h - 1100), w, Math.min(h, 1100), { fill: 'url(#g3)' })}`;

// ---- brand ---------------------------------------------------------------------------------
// the logo mark and the wordmark (light letters), else the name in type
function brandRow(w, pad, y, what, asOn, images) {
  const mark = images.mark ? `<image href="${esc(images.mark)}" x="${pad}" y="${y}" width="86" height="92" preserveAspectRatio="xMidYMid meet"/>` : `${R(pad, y, 86, 92, { rx: 20, fill: 'url(#brand)' })}${T(pad + 43, y + 60, 'S', { size: 44, weight: 800, anchor: 'middle' })}`;
  const word = images.word
    ? `<image href="${esc(images.word)}" x="${pad + 104}" y="${y + 6}" width="${r1(46 * 886 / 228)}" height="46" preserveAspectRatio="xMinYMid meet"/>`
    : T(pad + 104, y + 42, 'SHREE SHYAM LOGISTICS', { size: 30, weight: 800, spacing: 1.2 });
  return `${mark}${word}
${T(pad + 104, y + 82, what, { size: 20, fill: C.muted, max: w - 2 * pad - 104 - 230 })}
${asOn ? `${T(w - pad, y + 36, 'AS ON', { size: 15, weight: 700, fill: C.faint, anchor: 'end', spacing: 2 })}${T(w - pad, y + 72, dMonY(asOn), { size: 24, weight: 700, anchor: 'end' })}` : ''}
${R(pad, y + 120, w - 2 * pad, 1.5, { opacity: 0.1 })}`;
}
function pill(x, y, text, color) {
  const w = textWidth(text, 15, 700) + 30;
  return `${R(x, y, w, 32, { rx: 16, fill: color, opacity: 0.16, stroke: color, strokeOpacity: 0.5 })}${T(x + w / 2, y + 22, text, { size: 15, weight: 700, fill: color, anchor: 'middle', spacing: 1.5 })}`;
}
function hero(x, y, w, h, label, amount, right = []) {
  let out = `${R(x, y, w, h, { rx: 30, fill: 'url(#brand)' })}${R(x, y, w, h, { rx: 30, fill: 'url(#shine)' })}
${T(x + 40, y + 56, label, { size: 19, weight: 700, fill: '#fff', opacity: 0.86, spacing: 2, max: w * 0.55 })}
${T(x + 40, y + h - 46, amount, { size: 74, weight: 800, fill: '#fff', spacing: -1.5 })}`;
  right.forEach(([lbl, val], i) => {
    const yy = y + 56 + i * 64;
    out += `${T(x + w - 40, yy, lbl, { size: 16, weight: 700, fill: '#fff', opacity: 0.78, anchor: 'end', spacing: 1.5 })}${T(x + w - 40, yy + 32, val, { size: 25, weight: 700, fill: '#fff', anchor: 'end', max: w * 0.4 })}`;
  });
  return out;
}
function tiles(x, y, w, list) {
  const gap = 16;
  const tw = (w - gap * (list.length - 1)) / list.length;
  const vs = list.length > 4 ? 26 : 31;
  return list.map((t, i) => {
    const tx = x + i * (tw + gap);
    return `${R(tx, y, tw, 132, { rx: 22, opacity: 0.05, stroke: '#fff', strokeOpacity: 0.1 })}${R(tx, y + 22, 5, 88, { rx: 2.5, fill: t.color || 'url(#brand)' })}
${T(tx + 24, y + 40, String(t.label).toUpperCase(), { size: 14, weight: 700, fill: C.muted, spacing: 1.2, max: tw - 36 })}
${T(tx + 24, y + 84, t.value, { size: vs, weight: 800, max: tw - 36, fill: t.valueColor || C.ink })}
${T(tx + 24, y + 113, t.sub || '', { size: 15, fill: C.muted, max: tw - 36 })}`;
  }).join('');
}

// ---- blocks: what a page is made of ---------------------------------------------------------
// { h, draw(x, y, w) → svg, keep: keep with the next block, under: the table head it belongs to }
const block = (h, draw, extra = {}) => ({ h, draw, ...extra });

function section(title, right = '', rightColor = C.amber) {
  return block(70, (x, y, w) => `${T(x, y + 36, title.toUpperCase(), { size: 16, weight: 700, fill: C.muted, spacing: 2, max: w * 0.55 })}
${T(x + w, y + 36, right, { size: 17, weight: 700, anchor: 'end', fill: rightColor, max: w * 0.45 })}${R(x, y + 52, w, 1.5, { opacity: 0.1 })}`, { keep: true });
}
function band(title, right = '') {
  return block(56, (x, y, w) => `${R(x, y + 8, w, 42, { rx: 14, fill: 'url(#brand)', opacity: 0.13 })}
${T(x + 18, y + 36, title.toUpperCase(), { size: 17, weight: 800, fill: C.amber, spacing: 2 })}
${T(x + w - 18, y + 36, right, { size: 15, fill: C.muted, anchor: 'end', max: w * 0.66 })}`, { keep: true });
}
function note(text, color = C.muted, size = 16) {
  return block(36, (x, y, w) => T(x + 4, y + 24, text, { size, fill: color, max: w - 8 }));
}
const gap = (h = 18) => block(h, () => '');
// several blocks drawn as one, so a page break never falls between them
const together = (list) => block(list.reduce((a, b) => a + b.h, 0), (x, y, w) => {
  let yy = y;
  return list.map((b) => { const out = b.draw(x, yy, w); yy += b.h; return out; }).join('');
});

// over the allotment after a fill: the mid-way buffer, the driver's extra or an entry to check (tripdiesel.js)
const overKind = (p) => extraKind(p.after - p.allotted, p.buffer && Number.isFinite(p.buffer.min) ? p.buffer : undefined);
// a fill's place in its trip's allotment (tripdiesel.js fillProgress()): before it, this fill, over the allotment
function fillBar(x, y, w, p) {
  const max = Math.max(p.allotted, p.after);
  const at = (n) => x + (Math.max(0, n) / max) * w;
  const A = p.allotted;
  return `${R(x, y, w, 6, { rx: 3, opacity: 0.12 })}${R(x, y, at(Math.min(p.before, A)) - x, 6, { rx: 3, fill: C.s4, opacity: 0.45 })}${R(at(Math.min(p.before, A)), y, at(Math.min(p.after, A)) - at(Math.min(p.before, A)), 6, { fill: C.s4 })}${p.after > A + 0.5 ? R(at(Math.max(A, p.before)), y, at(p.after) - at(Math.max(A, p.before)), 6, { fill: overKind(p) === 'buffer' ? C.warn : C.bad }) : ''}${R(at(A) - 1, y - 2, 2, 10, { fill: C.ink, opacity: 0.7 })}`;
}

// a table: cols [{ label, at, align: 'end' | 'start', max }]: at < 0 = from the right edge
function colX(c, x, w) { return c.at < 0 ? x + w + c.at : x + c.at; }
function table(cols, rows, { total = null, zebra = true } = {}) {
  const head = block(50, (x, y, w) => `${R(x, y, w, 46, { rx: 14, opacity: 0.07 })}${cols.map((c) => T(colX(c, x, w), y + 30, c.label.toUpperCase(), { size: 13, weight: 700, fill: C.muted, anchor: c.align === 'end' ? 'end' : 'start', spacing: 1.3 })).join('')}`, { keep: true, isHead: true });
  const cell = (c, v, x, y, w, sub) => {
    if (v == null || v === '') return '';
    const o = typeof v === 'object' ? v : { text: v };
    const ax = colX(c, x, w);
    const anchor = c.align === 'end' ? 'end' : 'start';
    return `${o.dot ? `<circle cx="${ax - 14}" cy="${y + 24}" r="6" fill="${o.dot}"/>` : ''}${T(ax, y + (sub ? 30 : 33), o.text, { size: o.size || 18, weight: o.weight || 600, fill: o.color || C.ink, anchor, max: c.max })}${o.bar ? fillBar(anchor === 'end' ? ax - 120 : ax, y + 37, 120, o.bar) : ''}
${o.sub ? T(ax, y + 54, o.sub, { size: 14, fill: o.subColor || C.muted, anchor, max: c.max }) : ''}`;
  };
  const out = [head];
  rows.forEach((r, i) => {
    if (r.band) { out.push(band(r.band, r.right || '')); return; }
    const sub = r.cells.some((v) => v && typeof v === 'object' && (v.sub || v.bar));
    const h = sub ? 66 : 50;
    out.push(block(h, (x, y, w) => `${zebra && i % 2 ? R(x, y + 2, w, h - 4, { rx: 12, opacity: 0.03 }) : ''}${r.tint ? R(x, y + 2, w, h - 4, { rx: 12, fill: r.tint, opacity: 0.08 }) : ''}${cols.map((c, k) => cell(c, r.cells[k], x, y, w, sub)).join('')}`, { under: head }));
  });
  if (total) {
    out.push(block(76, (x, y, w) => `${R(x, y + 6, w, 66, { rx: 16, opacity: 0.07, stroke: '#fff', strokeOpacity: 0.14 })}${cols.map((c, k) => {
      const v = total[k];
      if (v == null || v === '') return '';
      const o = typeof v === 'object' ? v : { text: v };
      return T(colX(c, x, w), y + 48, o.text, { size: o.size || 19, weight: 800, fill: o.color || C.ink, anchor: c.align === 'end' ? 'end' : 'start', max: c.max });
    }).join('')}`, { under: head }));
  }
  return out;
}

// key → value lines in a glass box
function facts(list, { title = '' } = {}) {
  const rows = list.filter(Boolean);
  const th = title ? 48 : 0;
  const h = th + rows.length * 52 + 22;
  return block(h + 18, (x, y, w) => {
    let out = R(x, y, w, h, { rx: 22, opacity: 0.05, stroke: '#fff', strokeOpacity: 0.1 });
    if (title) out += T(x + 28, y + 38, title.toUpperCase(), { size: 15, weight: 700, fill: C.muted, spacing: 1.8 });
    rows.forEach((r, i) => {
      const [k, v, o = {}] = r;
      const yy = y + th + 44 + i * 52;
      out += `${T(x + 28 + (o.indent || 0), yy, k, { size: o.size || 18, fill: o.strong ? C.ink : C.muted, weight: o.strong ? 700 : 400, max: w * 0.5 })}${T(x + w - 28, yy, v, { size: o.size ? o.size + 2 : 20, weight: o.strong ? 800 : 700, anchor: 'end', fill: o.color || C.ink, max: w * 0.46 })}`;
      if (o.rule) out += R(x + 28, yy - 34, w - 56, 1.5, { opacity: 0.12 });
    });
    return out;
  });
}

// where the freight went: one bar, and the parts with their share
function splitBar(parts, total, title = 'Where the freight went') {
  const list = parts.filter((p) => p.amount > 0.5);
  const lines = Math.ceil(list.length / 3);
  return block(130 + lines * 34, (x, y, w) => {
    let out = T(x, y + 30, title.toUpperCase(), { size: 16, weight: 700, fill: C.muted, spacing: 2 });
    out += T(x + w, y + 30, `freight ${rupees(total)}`, { size: 17, weight: 700, anchor: 'end', fill: C.amber });
    let cx = x;
    const by = y + 50;
    const tot = list.reduce((a, p) => a + p.amount, 0) || 1;
    out += `<clipPath id="sb${Math.round(y)}"><rect x="${x}" y="${by}" width="${w}" height="34" rx="12"/></clipPath><g clip-path="url(#sb${Math.round(y)})">`;
    list.forEach((p) => {
      const pw = (p.amount / tot) * w;
      out += R(cx, by, pw + 0.5, 34, { fill: p.color });
      if (pw > 64) out += T(cx + pw / 2, by + 23, `${Math.round((p.amount / total) * 100)}%`, { size: 15, weight: 700, fill: '#fff', anchor: 'middle' });
      cx += pw;
    });
    out += '</g>';
    list.forEach((p, i) => {
      const lx = x + (i % 3) * (w / 3);
      const ly = by + 70 + Math.floor(i / 3) * 34;
      out += `<circle cx="${lx + 7}" cy="${ly - 6}" r="7" fill="${p.color}"/>${T(lx + 22, ly, `${p.name} ${rupees(p.amount)} · ${Math.round((p.amount / (total || 1)) * 100)}%`, { size: 15, fill: C.ink, max: w / 3 - 30 })}`;
    });
    return out;
  });
}

// ---- pages and cards ----------------------------------------------------------------------
// spec: { what, tag, name, sub, asOn, hero: { label, amount, right }, tiles, blocks,
//         footNote, images, fontCss, extraCss, tight: one picture as tall as what's on it, if that's
//         not much over a page }
function firstHead(spec, w) {
  const pad = 56;
  let y = 48;
  let out = brandRow(w, pad, y, spec.what, spec.asOn, spec.images || {});
  y += 160;
  if (spec.tag) out += pill(pad, y, spec.tag, spec.tagColor || C.amber);
  out += T(pad, y + 86, spec.name, { size: 46, weight: 800, max: w - 2 * pad, spacing: -0.5 });
  if (spec.sub) out += T(pad, y + 126, spec.sub, { size: 20, fill: C.muted, max: w - 2 * pad });
  y += spec.sub ? 158 : 118;
  if (spec.hero) {
    const hh = spec.hero.right && spec.hero.right.length > 2 ? 230 : 186;
    out += hero(pad, y, w - 2 * pad, hh, spec.hero.label, spec.hero.amount, spec.hero.right || []);
    y += hh + 24;
  }
  if (spec.tiles && spec.tiles.length) {
    out += tiles(pad, y, w - 2 * pad, spec.tiles);
    y += 156;
  }
  return { svg: out, y };
}
function laterHead(spec, w, pageNo, pages) {
  const pad = 56;
  const y = 48;
  const images = spec.images || {};
  let out = images.mark ? `<image href="${esc(images.mark)}" x="${pad}" y="${y}" width="56" height="60" preserveAspectRatio="xMidYMid meet"/>` : R(pad, y, 56, 60, { rx: 14, fill: 'url(#brand)' });
  out += T(pad + 76, y + 28, spec.name, { size: 26, weight: 800, max: w - 2 * pad - 400 });
  out += T(pad + 76, y + 56, spec.what, { size: 17, fill: C.muted, max: w - 2 * pad - 400 });
  out += T(w - pad, y + 28, `Page ${pageNo} of ${pages}`, { size: 17, weight: 700, fill: C.muted, anchor: 'end' });
  if (spec.hero) out += T(w - pad, y + 56, `${spec.hero.label.toLowerCase().replace(/^./, (c) => c.toUpperCase())} ${spec.hero.amount}`, { size: 17, fill: C.muted, anchor: 'end', max: 380 });
  out += R(pad, y + 86, w - 2 * pad, 1.5, { opacity: 0.1 });
  return { svg: out, y: y + 108 };
}
const footText = (spec) => `Shree Shyam Logistics  ·  Driving Your Progress  ·  ${spec.footNote || 'from the Trip Register'}`;

export function pagesSvg(spec) {
  const w = PAGE.width;
  const pad = 56;
  const cw = w - 2 * pad;
  const top1 = firstHead(spec, w).y;
  const all = top1 + sum(spec.blocks.filter(Boolean), (b) => b.h);
  const one = spec.tight && all < PAGE.height * 1.5;
  const bottom = one ? Infinity : PAGE.height - 100;
  const topN = laterHead(spec, w, 2, 2).y;
  const pages = [];
  let cur = [];
  let y = top1;
  const blocks = spec.blocks.filter(Boolean);
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const next = blocks[i + 1];
    const needs = b.h + (b.keep && next ? next.h : 0);
    if (y + needs > bottom && cur.length) {
      pages.push(cur);
      cur = [];
      y = topN;
      if (b.under && !b.isHead) { cur.push(b.under); y += b.under.h; }   // a table carries on: its head again
    }
    cur.push(b);
    y += b.h;
  }
  pages.push(cur);
  const n = pages.length;
  const h = one ? Math.ceil(all + 110) : PAGE.height;
  return pages.map((list, i) => {
    const head = i === 0 ? firstHead(spec, w) : laterHead(spec, w, i + 1, n);
    let yy = head.y;
    let body = '';
    for (const b of list) { body += b.draw(pad, yy, cw); yy += b.h; }
    const foot = `${R(pad, h - 78, cw, 1.5, { opacity: 0.1 })}${T(pad, h - 40, footText(spec), { size: 15, fill: C.faint, max: cw - 180 })}${T(w - pad, h - 40, `Page ${i + 1} of ${n}`, { size: 15, weight: 700, fill: C.faint, anchor: 'end' })}`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${defs(spec.fontCss, spec.extraCss)}${backdrop(w, h)}${head.svg}${body}${foot}</svg>`;
  });
}

export function cardSvg(spec) {
  const w = CARD_WIDTH;
  const pad = 56;
  const cw = w - 2 * pad;
  const head = firstHead(spec, w);
  let y = head.y;
  let body = '';
  for (const b of spec.blocks.filter(Boolean)) { body += b.draw(pad, y, cw); y += b.h; }
  y += 10;
  const foot = `${R(pad, y, cw, 1.5, { opacity: 0.1 })}${T(pad, y + 40, footText(spec), { size: 15, fill: C.faint, max: cw })}`;
  const h = Math.round(y + 72);
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${defs(spec.fontCss, spec.extraCss)}${backdrop(w, h)}${head.svg}${body}${foot}</svg>`, size: { width: w, height: h } };
}

// A bulker drawing (bulker.js) placed in the picture: its own <svg> becomes a
// group (keeping its classes, which its look hangs on) inside a frame of the
// size wanted — the page's sizing rules for .bulker must not apply here.
export function placeBulker(svg, x, y, w, h) {
  const m = String(svg).match(/^<svg([^>]*)>([\s\S]*)<\/svg>\s*$/);
  if (!m) return '';
  const cls = (m[1].match(/class="([^"]*)"/) || [])[1] || 'bulker';
  const vb = (m[1].match(/viewBox="([^"]*)"/) || [])[1] || '0 -3 424 139';
  return `<svg x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" viewBox="${vb}" preserveAspectRatio="xMidYMid meet" overflow="visible"><g class="${cls}">${m[2]}</g></svg>`;
}
function bulkerBlock(svg, h = 300, caption = '') {
  return block(h + (caption ? 44 : 10), (x, y, w) => {
    const bw = Math.min(w, (h * 424) / 139);
    const inner = placeBulker(svg, x + (w - bw) / 2, y, bw, h);
    return `${R(x, y - 6, w, h + 12, { rx: 24, opacity: 0.04, stroke: '#fff', strokeOpacity: 0.08 })}${inner}${caption ? T(x + w / 2, y + h + 34, caption, { size: 18, fill: C.muted, anchor: 'middle', max: w - 20 }) : ''}`;
  });
}

const costParts = (trips) => costBreakdown(trips).groups.map((g, i) => ({ name: g.name, amount: g.amount, color: SERIES[i % SERIES.length] }));
function freightSplit(trips) {
  const cb = costBreakdown(trips);
  const parts = costParts(trips);
  if (cb.income > 0.5) parts.push({ name: 'Kept (net after EMI)', amount: cb.income, color: C.good });
  return splitBar(parts, cb.bhada);
}

// ---- SSFC account ----------------------------------------------------------------------------
// a: analyse.js ssfcAccount(); gst: clear with GST (the invoices' amounts) or without
const invoiceTable = (list, total) => table([
  { label: 'Month', at: 18 }, { label: 'Invoice', at: 230, max: 360 }, { label: 'Amount', at: -330, align: 'end' }, { label: 'Pending', at: -120, align: 'end' }, { label: 'Age', at: -18, align: 'end' },
], [...list].reverse().map((b) => ({ cells: [
  { text: `${monY(b.month)}${b.toMonth && b.toMonth !== b.month ? ` – ${monY(b.toMonth)}` : ''}`, weight: 700 },
  { text: b.no || 'Not invoiced yet', weight: 700, sub: `${plural(b.vehicles, 'vehicle row')}${b.status === 'part' ? ` · ${rupees(b.cleared)} cleared` : ''}` },
  rupees(b.amount), b.pending > 0.005 ? { text: rupees(b.pending), weight: 800, color: C.amber } : { text: 'Cleared', weight: 700, color: C.good },
  b.age == null ? '' : { text: `${b.age} d`, color: b.age > 90 ? C.bad : b.age > 45 ? C.warn : C.muted, weight: 700 },
] })), { total: ['Total pending', '', '', { text: rupees(total), color: C.amber }, ''] });
const monthTable = (a, cashDiff = false) => {
  const extra = (x) => (cashDiff ? [x] : []);
  return table([
    { label: 'Month', at: 18 }, { label: 'Invoice', at: 200, max: 250 }, { label: 'SSFC net', at: -660, align: 'end' }, { label: 'Invoiced', at: -500, align: 'end' }, { label: 'GST', at: -340, align: 'end' }, ...extra({ label: 'Cash diff', at: -180, align: 'end' }), { label: 'Received', at: -18, align: 'end' },
  ], [...a.months].reverse().map((m) => ({ cells: [
    { text: monY(m.month), weight: 700, sub: plural(m.vehicles, 'vehicle') }, { text: m.invoices.join(', ') || '—', size: 16, color: m.invoices.length ? C.ink : C.faint },
    rupees(m.net), m.base ? rupees(m.base) : '—', m.igst ? rupees(m.igst) : '—', ...extra(m.billed ? rupees(m.net - m.billed) : '—'), { text: m.paid ? rupees(m.paid) : '—', color: m.paid ? C.good : C.faint },
  ] })), { total: ['Total', '', rupees(a.net), '', rupees(a.igst), ...extra(''), { text: rupees(a.paid), color: C.good }] });
};
const paymentTable = (a) => table([
  { label: 'Date', at: 18 }, { label: 'How', at: 200, max: 330 }, { label: 'Against', at: 560, max: 360 }, { label: 'Amount', at: -18, align: 'end' },
], [...a.payments].reverse().map((x) => ({ cells: [
  { text: x.date ? dMonY(x.date) : monY(x.month), weight: 700 }, { text: x.how, size: 16 },
  { text: `${monY(x.month)} · ${shortVeh(x.veh)}`, size: 16, sub: x.invoice || x.remarks || '' }, { text: rupees(x.account + x.other), weight: 800, color: C.good },
] })));
// two bars a month: earned (with GST) and received
function monthBars(months) {
  const H = 260;
  const top = Math.max(1, ...months.flatMap((m) => [m.net + m.igst, m.paid]));
  return block(H + 90, (x, y, w) => {
    const step = w / months.length;
    const bw = Math.min(34, step / 3);
    const bar = (bx, v, fill) => { const h = Math.max(0, (v / top) * H); return h ? R(bx, y + 44 + H - h, bw, h, { rx: Math.min(6, h / 2), fill }) : ''; };
    const key = (kx, fill, name) => `<circle cx="${kx + 7}" cy="${y + 14}" r="7" fill="${fill}"/>${T(kx + 22, y + 20, name, { size: 16 })}`;
    return `${key(x, C.s1, 'SSFC net + GST')}${key(x + 210, C.good, 'Received')}${R(x, y + 44 + H, w, 1.5, { opacity: 0.2 })}${months.map((m, i) => {
      const cx = x + step * (i + 0.5);
      return `${bar(cx - bw - 2, m.net + m.igst, C.s1)}${bar(cx + 2, m.paid, C.good)}${T(cx, y + H + 70, MON[Number(m.month.slice(5, 7)) - 1], { size: 15, fill: C.muted, anchor: 'middle' })}`;
    }).join('')}`;
  });
}

// One card of the SSFC account as its own picture: card 'summary' | 'invoices' | 'months' | 'payments'.
// all: the cleared invoices too.
export function ssfcCardSvg(a, card, { gst = true, all = false, checks = null, asOn = '', images = {}, fontCss = '' } = {}) {
  const base = { what: 'SSFC account', name: a.party.name, asOn, images, fontCss, tight: true };
  if (card === 'summary') {
    const s = ssfcSpec(a, { gst, checks });
    return pagesSvg({ ...s, ...base, blocks: s.memoBlocks });
  }
  if (card === 'invoices') {
    const list = gst ? a.withGst : a.exGstList;
    const pending = list.filter((b) => b.pending > 0.005);
    const due = sum(pending, (b) => b.pending);
    return pagesSvg({ ...base, tag: gst ? 'INVOICES · WITH GST' : 'INVOICES · WITHOUT GST', sub: 'cleared oldest first',
      hero: { label: 'PENDING', amount: rupees(due), right: [['INVOICES PENDING', String(pending.length)], ['OLDEST', pending.length && pending[0].age != null ? `${pending[0].age} days` : '—']] },
      blocks: invoiceTable(all ? list : pending, due), footNote: 'payments clear the months not invoiced first, then each invoice in order' });
  }
  if (card === 'months') {
    return pagesSvg({ ...base, tag: 'MONTH BY MONTH', sub: 'earned vs received',
      hero: { label: 'EARNED (SSFC NET)', amount: rupees(a.net), right: [['RECEIVED', rupees(a.paid)], ['GST', rupees(a.igst)]] },
      blocks: [monthBars(a.months), ...monthTable(a, true)], footNote: 'payments are in the month they were entered against' });
  }
  const last = [...a.payments].sort((x, y) => ((x.date || x.month) < (y.date || y.month) ? 1 : -1))[0];
  return pagesSvg({ ...base, tag: 'PAYMENTS RECEIVED', sub: `${plural(a.payments.length, 'payment')}`,
    hero: { label: 'RECEIVED', amount: rupees(a.paid), right: [['IN SSL ACCOUNT', rupees(a.paidAcct)], ['LAST PAYMENT', last ? `${rupees(last.account + last.other)} · ${last.date ? dMon(last.date) : monY(last.month)}` : '—']] },
    blocks: paymentTable(a) });
}

export function ssfcPagesSvg(a, { gst = true, asOn = '', images = {}, fontCss = '', checks = null } = {}) {
  return pagesSvg({ ...ssfcSpec(a, { gst, checks }), asOn, images, fontCss });
}
function ssfcSpec(a, { gst, checks }) {
  const list = gst ? a.withGst : a.exGstList;
  const pending = list.filter((b) => b.pending > 0.005);
  const lastPay = [...a.payments].sort((x, y) => ((x.date || x.month) < (y.date || y.month) ? 1 : -1))[0];
  const owed = gst ? a.total : a.exGst;
  const blocks = [];
  if (a.memos && a.memos.length) blocks.push(facts(a.memos.map((m) => [m.label, rupees(m.amount)]), { title: 'Also with SSFC' }));
  if (checks && checks.ssfcTotal != null && gst) blocks.push(note(Math.abs(checks.ssfcTotal - a.total) < 1 ? '✓ Same as the Ledger sheet’s Total Outstanding' : `The Ledger sheet shows ${rupees(checks.ssfcTotal)}`, Math.abs(checks.ssfcTotal - a.total) < 1 ? C.good : C.warn));
  const memoBlocks = [...blocks];
  blocks.push(gap(8));
  blocks.push(section(`Pending invoices · cleared oldest first${gst ? '' : ' (without GST)'}`, `${plural(pending.length, 'invoice')} · ${rupees(sum(pending, (b) => b.pending))}`));
  blocks.push(...invoiceTable(pending, sum(pending, (b) => b.pending)));
  blocks.push(gap());
  blocks.push(section('Month by month', `earned ${rupees(a.net)} · received ${rupees(a.paid)}`));
  blocks.push(...monthTable(a));
  blocks.push(gap());
  blocks.push(section('Payments received', `${plural(a.payments.length, 'payment')} · ${rupees(a.paid)}`, C.good));
  blocks.push(...paymentTable(a));
  return {
    memoBlocks, what: 'SSFC account statement', tag: 'SSFC ACCOUNT', name: a.party.name,
    sub: `${a.party.gstin ? `GSTIN ${a.party.gstin}  ·  ` : ''}bulker hiring  ·  ${monY(a.months[0] && a.months[0].month)} – ${monY(a.months.length && a.months[a.months.length - 1].month)}`,
    hero: { label: gst ? 'SSFC OWES US (WITH GST)' : 'SSFC OWES US (WITHOUT GST)', amount: rupees(owed), right: [
      [gst ? 'WITHOUT GST' : 'WITH GST', rupees(gst ? a.exGst : a.total)],
      ['LAST PAYMENT', lastPay ? `${rupees(lastPay.account + lastPay.other)} · ${lastPay.date ? dMon(lastPay.date) : monY(lastPay.month)}` : '—'],
    ] },
    tiles: [
      { label: 'To come in SSL account', value: rupees(a.account), sub: 'invoices − paid in account', color: C.s1 },
      { label: 'To settle in cash', value: rupees(a.cashWithGst), sub: `GST ${rupees(a.igst)} ± cash balance`, color: C.s4 },
      { label: 'Earned (SSFC net)', value: rupees(a.net), sub: `invoiced ${rupees(a.hireTotal)}`, color: C.s6 },
      { label: 'Received', value: rupees(a.paid), sub: `${rupees(a.paidAcct)} in account`, color: C.good },
    ],
    blocks, footNote: 'payments clear the months not invoiced first, then each invoice in order',
  };
}

// ---- a vehicle's statement for a period -----------------------------------------------------
// trips: the vehicle's trips in the period; opts.recon: dieselRecon().vehicles entry; opts.driverOf(t)
export function vehiclePagesSvg(veh, trips, { period = '', asOn = '', images = {}, fontCss = '', recon = null, driver = '', driverOf = null, emi = 0, loads = null } = {}) {
  const T0 = totals(trips);
  const list = [...trips].sort((a, b) => ((a.loadDate || a.start || '') < (b.loadDate || b.start || '') ? -1 : 1) || a.row - b.row);
  const months = [...new Set(list.map((t) => t.month || (t.start || '').slice(0, 7)))];
  const rows = [];
  for (const m of months) {
    const mt = list.filter((t) => (t.month || (t.start || '').slice(0, 7)) === m);
    const mT = totals(mt);
    rows.push({ band: monthLong(m), right: `${plural(mt.length, 'trip')} · freight ${rupees(mT.bhada)} · net ${rupees(mT.income)}` });
    for (const t of mt) {
      const d = tripDays(t);
      const who = driverOf ? driverOf(t) : '';
      rows.push({ cells: [
        { text: dMon(t.loadDate || t.start), weight: 700, sub: t.unloadDate ? `→ ${dMon(t.unloadDate)}` : 'on the way' },
        { text: `${t.trip} · ${routeOf(t)}`, weight: 700, sub: [t.diff && Math.abs(t.diff) >= 0.01 ? `${t.diff < 0 ? 'short' : 'excess'} ${Math.abs(t.diff).toFixed(2)}` : '', d != null ? `${d} d` : '', dieselLitres(t) ? `${Math.round(dieselLitres(t))} L` : '', who].filter(Boolean).join(' · ') },
        (() => { const b = loads && loads.get(t.row); return { text: t.bhada ? rupees(t.bhada) : '—', sub: t.loadWt ? `${t.loadWt.toFixed(2)} T${b ? ` · ${loadNote(b)}` : ''}` : '', subColor: b ? LOAD_COLOR[b.grade] : C.muted }; })(),
        { text: ssfcDeductions(t) ? rupees(ssfcDeductions(t)) : '—', color: C.muted },
        { text: ownExpenses(t) ? rupees(ownExpenses(t)) : '—', color: C.muted, sub: t.emi ? `incl. EMI ${rupees(t.emi)}` : '' },
        { text: t.income != null ? rupees(t.income) : '—', weight: 800, color: t.income < 0 ? C.bad : C.ink },
      ] });
    }
  }
  const blocks = [];
  if (trips.length) blocks.push(freightSplit(trips));
  blocks.push(section('Trips', `${plural(T0.trips, 'trip')} · ${tonnes(T0.tonnes, 1)}`));
  blocks.push(...table([
    { label: 'Loaded', at: 18 }, { label: 'Trip · route', at: 140, max: 360 }, { label: 'Freight · load', at: -500, align: 'end' }, { label: 'SSFC cut', at: -350, align: 'end' }, { label: 'Own costs', at: -185, align: 'end' }, { label: 'Net', at: -18, align: 'end' },
  ], rows, { total: ['Total', `${plural(T0.trips, 'trip')} · ${tonnes(T0.tonnes, 1)}`, rupees(T0.bhada), rupees(T0.ssfcDed), rupees(T0.own), { text: rupees(T0.income), color: T0.income < 0 ? C.bad : C.amber }] }));
  if (recon && recon.list.length) {
    blocks.push(gap());
    blocks.push(facts([
      ['Diesel allotted (all trips in the recon)', litres(recon.allotted)],
      ['Diesel issued (SSFC + own pump)', litres(recon.issued)],
      ['Running balance', signedLitres(recon.balance), { strong: true, color: recon.balance < 0 ? C.bad : C.good, rule: true }],
    ], { title: 'Diesel recon' }));
  }
  return pagesSvg({
    what: `Vehicle statement · ${period}`, tag: 'VEHICLE STATEMENT', name: plateText(veh), asOn, images, fontCss,
    sub: [period, plural(T0.trips, 'trip'), driver ? `driver ${driver}` : '', emi ? `EMI ${rupees(emi)} a month` : ''].filter(Boolean).join('  ·  '),
    hero: { label: 'NET AFTER EMI', amount: rupees(T0.income), right: [['FREIGHT', rupees(T0.bhada)], ['BEFORE EMI', rupees(T0.income + T0.emi)]] },
    tiles: [
      { label: 'Trips', value: String(T0.trips), sub: `${tonnes(T0.tonnes, 1)} carried`, color: C.s1 },
      { label: 'SSFC net', value: rupees(T0.ssfcNet), sub: `${rupees(T0.ssfcDed)} deducted`, color: C.s6 },
      { label: 'Own costs', value: rupees(T0.own - T0.emi), sub: `+ EMI ${rupees(T0.emi)}`, color: C.s2 },
      { label: 'Diesel', value: litres(T0.dieselL), sub: T0.trips ? `${Math.round(T0.dieselL / T0.trips)} L a trip` : '', color: C.s4 },
      { label: 'Avg trip', value: T0.days ? `${T0.days.toFixed(1)} d` : '—', sub: 'start → unloading', color: C.s3 },
    ],
    blocks,
  });
}

// ---- a vehicle's diesel recon ----------------------------------------------------------------
export function reconPagesSvg(v, { asOn = '', images = {}, fontCss = '', since = '' } = {}) {
  const rows = [...v.list].reverse().map((x) => ({ cells: [
    { text: dMon(x.t.loadDate || x.t.start), weight: 700, sub: (x.t.loadDate || x.t.start || '').slice(0, 4) },
    { text: `${x.t.trip}  ·  ${routeOf(x.t)}`, weight: 700, sub: x.t.gross ? `gross ${x.t.gross.toFixed(2)} T${Math.round(x.over) ? ` · overload +${Math.round(x.over)} L` : ''}${Math.round(x.under) ? ` · underload −${Math.round(x.under)} L` : ''}` : 'not loaded yet' },
    x.allotted != null ? litres(x.allotted) : '—', litres(x.issued),
    { text: signedLitres(x.balance), color: x.balance < -0.5 ? C.bad : x.balance > 0.5 ? C.good : C.muted },
    { text: signedLitres(x.running), weight: 800, color: x.running < 0 ? C.bad : C.ink },
  ] }));
  return pagesSvg({
    what: 'Diesel recon', tag: 'DIESEL RECON', name: plateText(v.veh), asOn, images, fontCss,
    sub: `${plural(v.list.length, 'trip')}${since ? ` since ${dMonY(since)}` : ''}  ·  allotted = route diesel + overload − underload`,
    hero: { label: v.balance < 0 ? 'DIESEL OVER THE ALLOTMENT' : 'DIESEL SAVED', amount: signedLitres(v.balance), right: [['ALLOTTED', litres(v.allotted)], ['ISSUED', litres(v.issued)]] },
    blocks: table([
      { label: 'Loaded', at: 18 }, { label: 'Trip · route', at: 140, max: 400 }, { label: 'Allotted', at: -540, align: 'end' }, { label: 'Issued', at: -400, align: 'end' }, { label: 'Trip ±', at: -220, align: 'end' }, { label: 'Running', at: -18, align: 'end' },
    ], rows, { total: ['Total', '', litres(v.allotted), litres(v.issued), '', { text: signedLitres(v.balance), color: v.balance < 0 ? C.bad : C.good }] }),
    footNote: '+ = diesel saved, − = used more than allotted',
  });
}

// ---- one trip ----------------------------------------------------------------------------------
// opts: bulker (bulker.js SVG), bulkerCss, fills (HSD rows), recon row, driver, paid (advances), salary check row
export function tripCardSvg(t, { asOn = '', images = {}, fontCss = '', bulker = '', bulkerCss = '', fills = [], recon = null, driver = '', paid = [], check = null, load = null, diesel = null } = {}) {
  const blocks = [];
  if (bulker) {
    const cap = t.loadWt ? `${t.loadWt.toFixed(2)} T alumina  ·  tare ${t.tare ? t.tare.toFixed(2) : '—'} T  ·  gross ${t.gross ? t.gross.toFixed(2) : '—'} T${t.gross ? `  ·  ${t.gross > RTO_GROSS ? `+${(t.gross - RTO_GROSS).toFixed(2)} T overload, RTO paid ✓` : `${(RTO_GROSS - t.gross).toFixed(2)} T under the RTO ${RTO_GROSS} T`}` : ''}` : 'Not loaded yet';
    blocks.push(bulkerBlock(bulker, 300, cap));
  }
  const d = tripDays(t) ?? (t.start && asOn ? Math.round((Date.parse(asOn) - Date.parse(t.start)) / 86400000) : null);
  blocks.push(facts([
    ['Trip start', t.start ? dMonY(t.start) : '—'],
    [`Loaded at ${t.port}`, t.loadDate ? `${dMonY(t.loadDate)}${t.loadWt ? `  ·  ${tonnes(t.loadWt)}` : ''}` : '—'],
    [`Unloaded at ${t.dest}`, t.unloadDate ? `${dMonY(t.unloadDate)}${t.unloadWt ? `  ·  ${tonnes(t.unloadWt)}` : ''}` : 'on the way'],
    t.diff ? [t.diff < 0 ? 'Short' : 'Excess', tonnes(Math.abs(t.diff)), { color: t.diff < 0 ? C.bad : C.good }] : null,
    load ? ['Load vs the best on the route then', load.grade === 'top' ? `★ full load (best ${tonnes(load.near)})` : `${tonnes(load.gapNear)} below ${tonnes(load.near)} · ${rupees(load.lostRs)} freight`, { color: LOAD_COLOR[load.grade] }] : null,
    t.gross ? ['Gross against the RTO 56 T', t.gross > RTO_GROSS ? `+${tonnes(t.gross - RTO_GROSS)} overload · RTO paid` : `${tonnes(RTO_GROSS - t.gross)} under`, { color: t.gross > RTO_GROSS ? C.good : C.bad }] : null,
    [t.unloadDate ? 'Trip took' : 'On the road', d != null ? `${d} days` : '—', { strong: true }],
  ], { title: 'The trip' }));
  if (t.bhada) {
    const L = (k, v, o = {}) => (v ? [k, `− ${rupees(v)}`, { indent: 20, ...o }] : null);
    blocks.push(facts([
      ['Freight (bhada)', rupees(t.bhada), { strong: true, size: 20 }],
      [`${t.loadWt ? `${t.loadWt.toFixed(2)} T × ₹${ind(t.rate || 0)}` : ''}`, ''],
      L(`SSFC diesel${t.ssfcLtr ? ` (${ind(t.ssfcLtr)} L)` : ''}`, t.ssfcAmt), L('Driver SSFC payment', t.drvSsfc), L('SSFC misc', t.ssfcMisc),
      L('Fastag', t.fastag), L('Maintenance', t.maint), L('Tyre', t.tyre), L('Less over/unload', t.lessOver), L('RTO entry', t.rtoEntry),
      L('RTO challan', t.rtoChallan), L('Shortage', t.shortage), L('Document expense', t.docExp),
      ['SSFC net amount', rupees(t.ssfcNet), { strong: true, rule: true }],
      L(`Own diesel${t.ownLtr ? ` (${ind(t.ownLtr)} L)` : ''}`, t.ownAmt), L(`Extra HSD${t.extraLtr ? ` (${ind(t.extraLtr)} L)` : ''}`, t.extraAmt),
      L('Urea', t.urea), L('Extra driver pay', t.drvExtra), L('Trip driver payment', t.drvTrip), L('Own document expense', t.docOwn),
      L('Own misc kharcha', t.ownMisc), L('EMI (installment)', t.emi),
      ['Income from the trip', rupees(t.income), { strong: true, rule: true, size: 21, color: t.income < 0 ? C.bad : C.good }],
      t.drvDebit ? ['Driver debit (not in income)', rupees(t.drvDebit)] : null,
    ].filter((r) => r && (r[0] || r[1])), { title: 'The money' }));
  }
  if (fills.length || diesel) {
    blocks.push(section('Diesel', `${litres(dieselLitres(t))} · ${rupees(dieselAmount(t))}`));
    if (fills.length) {
      blocks.push(...table([{ label: 'Date', at: 18 }, { label: 'Where', at: 170, max: 420 }, { label: 'Litres', at: -200, align: 'end' }, { label: 'Amount', at: -18, align: 'end' }],
        fills.map((h) => ({ cells: [{ text: dMon(h.date), weight: 700 }, { text: h.source || '—', sub: h.location || '' }, litres(h.qty), rupees(h.amount)] }))));
    }
    const z = diesel;
    if (z && z.allotted != null) {
      const sl = (n) => `${n > 0.5 ? '+' : n < -0.5 ? '−' : ''}${litres(Math.abs(n))}`;
      blocks.push(facts([
        ['Allotted', `${litres(z.allotted)}${z.est ? ' (route diesel, until loaded)' : `${Math.round(z.over) ? `  (incl. +${Math.round(z.over)} L overload)` : ''}${Math.round(z.under) ? `  (incl. −${Math.round(z.under)} L underload)` : ''}`}`],
        ['Taken', z.ownL ? `${litres(z.taken)}  (SSFC ${litres(z.ssfcL)} + own ${litres(z.ownL)})` : litres(z.taken)],
        z.ownL ? ['Own diesel bought for the trip (SSFC couldn\'t supply)', `${litres(z.ownL)}${z.ownRs ? ` · ${rupees(z.ownRs)}` : ''}`] : null,
        z.live ? ['To take (left of this trip\'s allotment)', litres(z.toTake)] : null,
        ['Extra this trip', z.extra > 0.5 ? `+${litres(z.extra)} (${{ buffer: 'mid-way buffer', driver: 'driver\'s extra — deduct', wrong: 'check the entries' }[z.extraKind || extraKind(z.extra)]})` : '—', { color: z.extra > 0.5 ? ((z.extraKind || extraKind(z.extra)) === 'buffer' ? C.warn : C.bad) : C.good }],
        ['Carried in from earlier trips', z.carryIn < -0.5 ? `${sl(z.carryIn)} owed` : z.carryIn > 0.5 ? `${sl(z.carryIn)} saved` : '—', { color: z.carryIn < -0.5 ? C.warn : C.ink }],
        z.live ? ['May still take', litres(z.mayTake), { strong: true, color: z.mayTake < 0.5 ? C.bad : C.good, rule: true }] : null,
        [z.live ? 'Balance if no more is taken' : 'Balance after the trip', `${sl(z.after)}${z.after < -0.5 ? ' — comes off the next trips' : ''}`, { strong: true, color: z.after < -0.5 ? C.bad : C.good, rule: !z.live }],
        z.incentive ? ['Own Diesel Extra (driver incentive, settled)', `${litres(z.incentive)} — not counted`, { color: C.muted }] : null,
      ], { title: 'Diesel against the allotment' }));
    }
  }
  if (paid.length || check) {
    const rows = [];
    if (check && check.salary != null) {
      rows.push(['Driver salary for the route', rupees(check.salary)], ['− Our advances', rupees(check.advance)], ['= SSFC should pay', rupees(check.expected)], ['SSFC paid', rupees(check.ssfc)]);
      rows.push([check.over > 100 ? 'Paid over salary' : check.over < -100 ? 'Paid less' : 'Matches', check.over > 100 || check.over < -100 ? rupees(Math.abs(check.over)) : '✓', { strong: true, color: check.over > 100 ? C.bad : C.good, rule: true }]);
    }
    for (const p of paid) rows.push([`${dMon(p.date)} advance to ${p.name}${p.note ? ` (${p.note})` : ''}`, rupees(p.amount)]);
    blocks.push(facts(rows, { title: `Driver${driver ? ` · ${driver}` : ''}` }));
  }
  if (t.remarks) blocks.push(note(`“${t.remarks}”`, C.muted, 17));
  return cardSvg({
    what: 'Trip statement', tag: t.unloadDate ? 'TRIP · UNLOADED' : t.loadDate ? 'TRIP · LOADED, ON THE WAY' : 'TRIP · TO THE PORT', name: t.trip, asOn, images, fontCss,
    sub: [plateText(t.veh), routeOf(t), driver ? `driver ${driver}` : ''].filter(Boolean).join('  ·  '),
    hero: t.bhada ? { label: t.status === 'done' ? 'INCOME FROM THE TRIP' : 'INCOME SO FAR', amount: rupees(t.income), right: [['FREIGHT', rupees(t.bhada)], ['SSFC NET', rupees(t.ssfcNet)]] } : null,
    blocks, extraCss: bulkerCss,
  });
}

// ---- a driver's spell on a truck ---------------------------------------------------------------
// sp: rules.js driverCheck() spell; rows: its checked trip rows
export function driverPagesSvg(sp, rows, { asOn = '', images = {}, fontCss = '', now = false } = {}) {
  const pays = sp.payments || [];
  const paidTotal = sum(pays, (p) => p.amount);
  const checked = rows.filter((r) => r.salary != null);
  const blocks = [];
  if (checked.length) {
    blocks.push(section('Trips checked', `salary ${rupees(sp.salary)} · SSFC ${rupees(sp.ssfc)} + advances ${rupees(sp.advance)}`));
    blocks.push(...table([
      { label: 'Loaded', at: 18 }, { label: 'Trip · route', at: 150, max: 320 }, { label: 'Salary', at: -600, align: 'end' }, { label: 'Advance', at: -450, align: 'end' }, { label: 'SSFC paid', at: -300, align: 'end' }, { label: 'Trip ±', at: -160, align: 'end' }, { label: 'Running', at: -18, align: 'end' },
    ], checked.map((r) => ({ cells: [
      { text: dMon(r.t.loadDate || r.t.start), weight: 700 }, { text: `${r.t.trip} · ${routeOf(r.t)}`, size: 16, weight: 600 },
      rupees(r.salary), r.advance ? rupees(r.advance) : '—', rupees(r.ssfc),
      { text: `${r.over > 0.5 ? '+' : ''}${rupees(r.over)}`, color: r.over > 100 ? C.bad : C.muted },
      { text: signedRupees(r.running), weight: 800, color: r.running > 500 ? C.bad : C.ink },
    ] })), { total: ['Balance', '', rupees(sp.salary), rupees(sp.advance), rupees(sp.ssfc), '', { text: signedRupees(sp.balance), color: sp.balance > 500 ? C.bad : C.good }] }));
    blocks.push(note('Trip ± = SSFC paid − (salary − advance). Running includes debits; + = paid more than earned.', C.faint, 14));
    blocks.push(gap());
  }
  if (pays.length) {
    blocks.push(section('Advances paid', `${plural(pays.length, 'payment')} · ${rupees(paidTotal)}`, C.good));
    blocks.push(...table([{ label: 'Date', at: 18 }, { label: 'To', at: 200, max: 300 }, { label: 'Note', at: 520, max: 380 }, { label: 'Amount', at: -18, align: 'end' }],
      [...pays].reverse().map((p) => ({ cells: [{ text: dMonY(p.date), weight: 700 }, p.name, { text: p.note || '', size: 15, color: C.muted }, { text: rupees(p.amount), weight: 800, color: C.good }] })),
      { total: ['Total', '', '', { text: rupees(paidTotal), color: C.good }] }));
  }
  blocks.push(gap());
  blocks.push(section('Trips driven', plural(sp.all.length, 'trip')));
  blocks.push(...table([{ label: 'Started', at: 18 }, { label: 'Trip', at: 180 }, { label: 'Route', at: 400, max: 360 }, { label: 'Load', at: -160, align: 'end' }, { label: 'Days', at: -18, align: 'end' }],
    [...sp.all].reverse().map((t) => ({ cells: [{ text: t.start ? dMonY(t.start) : '—', weight: 700 }, { text: t.trip, weight: 700 }, routeOf(t), t.loadWt ? tonnes(t.loadWt) : '—', tripDays(t) != null ? `${tripDays(t)} d` : (t.unloadDate ? '—' : 'on the way')] }))));
  const bal = checked.length ? sp.balance : null;
  return pagesSvg({
    what: 'Driver statement', tag: now ? 'DRIVER · NOW ON THE TRUCK' : 'DRIVER', name: sp.label, asOn, images, fontCss,
    sub: `${plateText(sp.veh)}  ·  ${dMonY(sp.from)} → ${now ? 'now' : dMonY(sp.to)}  ·  ${plural(sp.all.length, 'trip')} driven`,
    hero: bal != null
      ? { label: bal > 500 ? 'PAID MORE THAN EARNED' : bal < -500 ? 'STILL TO BE PAID' : 'SALARY SETTLED', amount: rupees(Math.abs(bal)), right: [['ADVANCES PAID', rupees(paidTotal)], ['TRIPS DRIVEN', String(sp.all.length)]] }
      : { label: 'ADVANCES PAID', amount: rupees(paidTotal), right: [['TRIPS DRIVEN', String(sp.all.length)], ['PAYMENTS', String(pays.length)]] },
    blocks, footNote: 'advances from the Driver Payment sheet',
  });
}

// ---- the fleet for a period -----------------------------------------------------------------------
// opts: vehicles (byVehicle rows), routes (byRoute rows), months (monthly rows), driverOf(veh), account (ssfcAccount)
export function fleetPagesSvg(trips, { period = '', asOn = '', images = {}, fontCss = '', vehicles = [], routes = [], months = [], driverOf = null, account = null, onRoad = null } = {}) {
  const T0 = totals(trips);
  const blocks = [];
  if (trips.length) blocks.push(freightSplit(trips));
  blocks.push(section('By vehicle', `${plural(vehicles.filter((v) => v.trips).length, 'vehicle')}`));
  const vs = [...vehicles].filter((v) => v.trips).sort((a, b) => b.income - a.income);
  blocks.push(...table([
    { label: 'Vehicle', at: 18, max: 300 }, { label: 'Trips', at: -760, align: 'end' }, { label: 'Tonnes', at: -620, align: 'end' }, { label: 'Freight', at: -440, align: 'end' }, { label: 'Before EMI', at: -240, align: 'end' }, { label: 'Net', at: -18, align: 'end' },
  ], vs.map((v) => ({ cells: [
    { text: plateText(v.veh), weight: 800, sub: driverOf ? driverOf(v.veh) : '' }, String(v.trips), ind(v.tonnes, 1), rupees(v.bhada), rupees(v.income + v.emi),
    { text: rupees(v.income), weight: 800, color: v.income < 0 ? C.bad : C.ink },
  ] })), { total: ['Fleet', String(T0.trips), ind(T0.tonnes, 1), rupees(T0.bhada), rupees(T0.income + T0.emi), { text: rupees(T0.income), color: C.amber }] }));
  if (routes.length) {
    blocks.push(gap());
    blocks.push(section('By route', plural(routes.length, 'route')));
    blocks.push(...table([
      { label: 'Route', at: 18, max: 380 }, { label: 'Trips', at: -700, align: 'end' }, { label: 'Avg load', at: -560, align: 'end' }, { label: '₹ / ton', at: -420, align: 'end' }, { label: 'Diesel / trip', at: -230, align: 'end' }, { label: 'Net / trip', at: -18, align: 'end' },
    ], routes.map((r) => ({ cells: [{ text: r.route, weight: 700, sub: r.days ? `${r.days.toFixed(1)} days a trip` : '' }, String(r.trips), tonnes(r.avgLoad, 1), `₹${ind(r.perTonne)}`, litres(r.dieselPerTrip), { text: rupees(r.perTrip), weight: 800 }] }))));
  }
  if (months.length > 1) {
    blocks.push(gap());
    blocks.push(section('Month by month'));
    blocks.push(...table([
      { label: 'Month', at: 18 }, { label: 'Trips', at: -760, align: 'end' }, { label: 'Tonnes', at: -620, align: 'end' }, { label: 'Freight', at: -440, align: 'end' }, { label: 'SSFC net', at: -240, align: 'end' }, { label: 'Net', at: -18, align: 'end' },
    ], [...months].reverse().map((m) => ({ cells: [{ text: monthLong(m.month), weight: 700 }, String(m.trips), ind(m.tonnes, 1), rupees(m.bhada), rupees(m.ssfcNet), { text: rupees(m.income), weight: 800, color: m.income < 0 ? C.bad : C.ink }] }))));
  }
  if (account) {
    blocks.push(gap());
    blocks.push(facts([
      ['SSFC owes us (with GST)', rupees(account.total), { strong: true, color: C.amber }],
      ['To come in SSL account', rupees(account.account)], ['To settle in cash', rupees(account.cashWithGst)],
    ], { title: 'SSFC account today' }));
  }
  return pagesSvg({
    what: `Fleet report · ${period}`, tag: 'FLEET REPORT', name: 'Shree Shyam Logistics fleet', asOn, images, fontCss,
    sub: [period, plural(vehicles.length, 'vehicle'), onRoad != null ? `${onRoad} on the road now` : ''].filter(Boolean).join('  ·  '),
    hero: { label: 'NET AFTER EMI', amount: rupees(T0.income), right: [['FREIGHT', rupees(T0.bhada)], ['BEFORE EMI', `${rupees(T0.income + T0.emi)}${T0.bhada ? ` · ${Math.round(((T0.income + T0.emi) / T0.bhada) * 100)}%` : ''}`]] },
    tiles: [
      { label: 'Trips', value: String(T0.trips), sub: T0.open ? `${T0.done} done · ${T0.open} open` : 'all unloaded', color: C.s1 },
      { label: 'Tonnes', value: ind(T0.tonnes, 0), sub: T0.short ? `${tonnes(-T0.short)} short` : 'carried', color: C.s3 },
      { label: 'SSFC net', value: rupees(T0.ssfcNet), sub: `${rupees(T0.ssfcDed)} deducted`, color: C.s6 },
      { label: 'Own costs', value: rupees(T0.own - T0.emi), sub: `+ EMI ${rupees(T0.emi)}`, color: C.s2 },
      { label: 'Diesel', value: litres(T0.dieselL), sub: `${rupees(T0.dieselAmt)}`, color: C.s4 },
    ],
    blocks,
  });
}

// ---- on the road now --------------------------------------------------------------------------------
// rows: [{ veh, driver, state: 'loaded'|'empty'|'idle', title (the route), phase, sub, pace, paceColor: 'good'|'warn'|'bad'|'', bulker }]
export function roadCardSvg(rows, { asOn = '', images = {}, fontCss = '', bulkerCss = '' } = {}) {
  const loaded = rows.filter((r) => r.state === 'loaded').length;
  const empty = rows.filter((r) => r.state === 'empty').length;
  const idle = rows.filter((r) => r.state === 'idle').length;
  const tone = { good: C.good, warn: C.warn, bad: C.bad };
  const blocks = rows.map((r) => block(r.diesel ? 200 : 176, (x, y, w) => {
    const bw = 300;
    const bh = (bw * 139) / 424;
    const inner = r.bulker ? placeBulker(r.bulker, x + 10, y + 26, bw, bh) : '';
    const tx = x + bw + 36;
    const tw = w - bw - 56;
    const st = r.state === 'loaded' ? C.amber : r.state === 'empty' ? C.s1 : C.faint;
    return `${R(x, y + 4, w, r.diesel ? 188 : 164, { rx: 22, opacity: 0.05, stroke: '#fff', strokeOpacity: 0.1 })}${R(x, y + 30, 5, 112, { rx: 2.5, fill: st })}${inner}
${T(tx, y + 42, plateText(r.veh), { size: 24, weight: 800, max: tw * 0.6 })}${T(x + w - 22, y + 42, r.driver || '', { size: 17, fill: C.muted, anchor: 'end', max: tw * 0.4 })}
${T(tx, y + 74, r.title, { size: 20, weight: 800, fill: st, max: tw })}
${T(tx, y + 101, r.phase || '', { size: 17, weight: 600, max: tw })}
${T(tx, y + 127, r.sub || '', { size: 15, fill: C.muted, max: tw })}
${T(tx, y + 152, r.pace || '', { size: 15, weight: 700, fill: tone[r.paceColor] || C.muted, max: tw })}
${r.diesel ? T(tx, y + 177, `Diesel ${r.diesel}`, { size: 15, weight: 600, fill: tone[r.dieselColor] || C.muted, max: tw }) : ''}`;
  }));
  return cardSvg({
    what: 'On the road now', tag: 'FLEET NOW', name: `${rows.length - idle} of ${plural(rows.length, 'bulker')} on a trip`, asOn, images, fontCss,
    sub: `${loaded} loaded on the way  ·  ${empty} empty to the port  ·  ${idle} idle`,
    blocks, extraCss: bulkerCss,
  });
}

// ---- the day book -----------------------------------------------------------------------------------
// book: daybook.js dayBook(); label: the dates; what: the filter (types / vehicle)
const DAY_COLOR = { load: C.s1, unload: C.s3, start: C.s6, diesel: C.s4, urea: C.s5, advance: C.s2, ssfc: C.s8 };
const longDay = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getUTCDay()]}, ${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
};
export function daybookPagesSvg(book, { label = '', what = '', asOn = '', images = {}, fontCss = '', driverOf = null, loads = null, fills = null, flags = null } = {}) {
  const dim = (e, o) => (e.incentive ? { ...o, color: C.muted } : o);
  // one kind on a day: a coloured heading and its own table
  const kindHead = (g, total) => block(64, (x, y, w) => `${R(x, y + 10, w, 48, { rx: 14, fill: DAY_COLOR[g.kind.key], opacity: 0.16 })}${R(x, y + 10, 6, 48, { rx: 3, fill: DAY_COLOR[g.kind.key] })}
${T(x + 24, y + 42, g.kind.title, { size: 20, weight: 800 })}${T(x + w - 18, y + 42, total, { size: 17, weight: 700, anchor: 'end', max: w * 0.6 })}`, { keep: true });
  const veh = (e) => ({ text: shortVeh(e.veh), weight: 800 });
  const kindBlocks = (g) => {
    const S = g.sums;
    const n = g.entries.length;
    const E = g.entries;
    let cols;
    let rows;
    let total = null;
    let head;
    if (g.kind.key === 'load') {
      head = `${plural(n, 'truck')}  ·  ${tonnes(S.tonnes, 1)}  ·  ${rupees(S.freight)}`;
      cols = [{ label: 'Truck', at: 18 }, { label: 'Trip', at: 130, max: 420 }, { label: 'Net', at: -560, align: 'end' }, { label: 'Rate', at: -330, align: 'end' }, { label: 'Freight', at: -18, align: 'end' }];
      rows = E.map((e) => { const b = loads && e.t && loads.get(e.t.row); return [veh(e), { text: e.t.trip, sub: `${e.t.port || '?'} → ${e.t.dest || '?'}${e.driver ? `  ·  ${e.driver}` : ''}` }, { text: tonnes(e.tonnes), weight: 800, sub: e.t.gross ? `gross ${tonnes(e.t.gross)}` : '' }, e.t.rate ? `₹${ind(e.t.rate)}/T` : '—', { text: rupees(e.amount), weight: 800, sub: b ? loadNote(b) : '', subColor: b ? LOAD_COLOR[b.grade] : C.muted }]; });
      if (n > 1) total = ['Total', '', tonnes(S.tonnes, 1), '', rupees(S.freight)];
    } else if (g.kind.key === 'unload') {
      head = `${plural(n, 'truck')}  ·  ${tonnes(S.delivered, 1)}${S.short < -0.005 ? `  ·  ${tonnes(-S.short)} short` : ''}`;
      cols = [{ label: 'Truck', at: 18 }, { label: 'Trip', at: 130, max: 520 }, { label: 'Delivered', at: -260, align: 'end' }, { label: 'Short', at: -18, align: 'end' }];
      rows = E.map((e) => [veh(e), { text: e.t.trip, sub: `at ${e.t.dest || '?'}${e.days != null ? `  ·  ${e.days} days` : ''}` }, { text: e.tonnes ? tonnes(e.tonnes) : '—', weight: 800 }, e.short < -0.005 ? { text: tonnes(-e.short), weight: 800, color: C.bad } : { text: 'none', color: C.good, weight: 600 }]);
      if (n > 1) total = ['Total', '', tonnes(S.delivered, 1), S.short < -0.005 ? tonnes(-S.short) : '—'];
    } else if (g.kind.key === 'diesel') {
      head = `${plural(S.fills, 'fill')}  ·  ${litres(S.litres)}  ·  ${rupees(S.diesel)}`;
      cols = [{ label: 'Truck', at: 18 }, { label: 'Slip', at: 130, max: 270 }, { label: 'Place', at: 420, max: 190 }, { label: 'Litres', at: -420, align: 'end' }, { label: '₹ / L', at: -230, align: 'end' }, { label: 'Amount', at: -18, align: 'end' }];
      rows = E.map((e) => {
        const p = !e.incentive && fills && e.src ? fills.get(e.src) : null;
        const f = flags && e.src ? flags.get(e.src) || [] : [];
        return [dim(e, veh(e)), dim(e, e.incentive ? { text: 'Incentive', weight: 700, sub: 'not counted' } : { text: e.bill || e.pump || 'Pump', weight: 700, sub: f.length ? '⚠ check' : e.bill && e.pump && !e.bill.toLowerCase().includes(e.pump.toLowerCase()) ? e.pump : '', subColor: f.length ? C.bad : C.muted }),
          dim(e, { text: e.place || '—', weight: 400 }), dim(e, { text: ind(e.litres, e.litres % 1 ? 2 : 0), weight: 800, bar: p && p.allotted ? p : null, sub: p && p.allotted ? `${ind(p.after)}/${ind(p.allotted)} trip` : '', subColor: !p || overKind(p) === 'none' ? C.muted : overKind(p) === 'buffer' ? C.warn : C.bad }),
          dim(e, { text: e.rsp ? e.rsp.toFixed(2) : '—', weight: 400 }), dim(e, { text: rupees(e.amount), weight: 800 })];
      });
      if (n > 1) total = ['Total', '', '', ind(S.litres, S.litres % 1 ? 2 : 0), '', rupees(S.diesel)];
    } else if (g.kind.key === 'urea') {
      head = `${plural(n, 'truck')}  ·  ${ind(S.ureaL, S.ureaL % 1 ? 1 : 0)} L  ·  ${rupees(S.urea)}`;
      cols = [{ label: 'Truck', at: 18 }, { label: 'Bought from', at: 130, max: 340 }, { label: 'Place', at: 500, max: 240 }, { label: 'Litres', at: -260, align: 'end' }, { label: 'Amount', at: -18, align: 'end' }];
      rows = E.map((e) => [veh(e), { text: e.from || '—', weight: 700 }, { text: e.place || '—', weight: 400 }, { text: ind(e.litres, e.litres % 1 ? 1 : 0), weight: 800 }, { text: rupees(e.amount), weight: 800 }]);
      if (n > 1) total = ['Total', '', '', ind(S.ureaL, S.ureaL % 1 ? 1 : 0), rupees(S.urea)];
    } else if (g.kind.key === 'advance') {
      head = `${plural(n, 'payment')}  ·  ${rupees(S.advances)}`;
      cols = [{ label: 'Truck', at: 18 }, { label: 'Paid to', at: 130, max: 300 }, { label: 'Note', at: 460, max: 440 }, { label: 'Amount', at: -18, align: 'end' }];
      rows = E.map((e) => [veh(e), { text: e.name || 'Driver', weight: 700 }, { text: e.note || '', weight: 400, color: C.muted }, { text: rupees(e.amount), weight: 800, color: C.warn }]);
      if (n > 1) total = ['Total', '', '', rupees(S.advances)];
    } else if (g.kind.key === 'ssfc') {
      head = `${plural(n, 'payment')}  ·  ${rupees(S.received)}`;
      cols = [{ label: 'Paid by', at: 18, max: 260 }, { label: 'For', at: 300, max: 200 }, { label: 'Invoice', at: 520, max: 380 }, { label: 'Amount', at: -18, align: 'end' }];
      rows = E.map((e) => [{ text: e.how || 'SSFC', weight: 700 }, e.month ? monY(e.month) : '—', { text: [e.invoice, e.remarks].filter(Boolean).join('  ·  '), weight: 400 }, { text: rupees(e.amount), weight: 800, color: C.good }]);
      if (n > 1) total = ['Total', '', '', rupees(S.received)];
    } else {
      head = plural(n, 'trip');
      cols = [{ label: 'Truck', at: 18 }, { label: 'Trip', at: 130, max: 260 }, { label: 'Route', at: 420, max: 380 }, { label: 'Driver', at: 830, max: 320 }];
      rows = E.map((e) => [veh(e), e.t.trip, `${e.t.port || '?'} → ${e.t.dest || '?'}`, { text: e.driver || (driverOf ? driverOf(e.veh) : '') || '—', weight: 400 }]);
    }
    // the kind's heading goes with its table's head, so a table carried on to the next page says what it is
    const [th, ...body] = table(cols, rows.map((cells) => ({ cells })), { total });
    const top = together([kindHead(g, head), th]);
    Object.assign(top, { keep: true, isHead: true });
    return [top, ...body.map((b) => (b.under === th ? { ...b, under: top } : b))];
  };
  const blocks = [];
  for (const day of book.days) {
    blocks.push(band(longDay(day.date), plural(day.entries.length, 'entry', 'entries')));
    for (const g of day.groups) { blocks.push(...kindBlocks(g)); blocks.push(gap(8)); }
    blocks.push(gap(18));
  }
  if (!book.list.length) blocks.push(note('Nothing on these days.'));
  const tileOf = (g) => {
    const S = g.sums;
    const n = g.entries.length;
    const [value, sub] = {
      load: [tonnes(S.tonnes, 1), `${plural(n, 'loading')} · ${rupees(S.freight)}`],
      unload: [tonnes(S.delivered, 1), `${plural(n, 'unloading')}${S.short < -0.005 ? ` · ${tonnes(-S.short)} short` : ''}`],
      diesel: [litres(S.litres), `${plural(S.fills, 'fill')} · ${rupees(S.diesel)}`],
      urea: [rupees(S.urea), `${ind(S.ureaL, S.ureaL % 1 ? 1 : 0)} L`],
      advance: [rupees(S.advances), plural(n, 'payment')],
      ssfc: [rupees(S.received), plural(n, 'payment')],
      start: [String(n), n === 1 ? 'trip started' : 'trips started'],
    }[g.kind.key];
    return { label: g.kind.name, value, sub, color: DAY_COLOR[g.kind.key] };
  };
  return pagesSvg({
    what: `Day book · ${label}`, tag: 'DAY BOOK', name: label, asOn, images, fontCss,
    sub: [plural(book.list.length, 'entry', 'entries'), plural(book.days.length, 'day'), what].filter(Boolean).join('  ·  '),
    tiles: (book.groups || []).slice(0, 5).map(tileOf),
    blocks, footNote: 'every dated entry in the Trip Register workbook',
  });
}

// ---- the daily brief -------------------------------------------------------------------------------
const TONE = { good: C.good, warn: C.warn, bad: C.bad, info: C.ink };
// lines of text that wrap: [{ text, size, weight, color, gap }]
function textLines(x, y, w, lines) {
  let out = '';
  let yy = y;
  for (const l of lines) {
    if (!l || !l.text) continue;
    const size = l.size || 20;
    yy += l.gap || 0;
    for (const part of wrap(l.text, w, size, l.weight || 400)) {
      yy += size * 1.45;
      out += T(x, yy, part, { size, weight: l.weight || 400, fill: l.color || C.ink });
    }
  }
  return { svg: out, h: yy - y };
}
const linesHeight = (w, lines) => textLines(0, 0, w, lines).h;

// the drivers' instructions, in Hindi (brief.js driverBrief())
export function driverBriefSvg(b, { asOn = '', images = {}, fontCss = '' } = {}) {
  const W = CARD_WIDTH - 112;
  const blocks = [];
  // the standing rules
  const rules = b.rules.map((r, i) => ({ text: `${i + 1}. ${r}`, size: 25, weight: 700, gap: i ? 8 : 0 }));
  const rh = linesHeight(W - 56, rules);
  blocks.push(block(rh + 70, (x, y, w) => `${R(x, y, w, rh + 50, { rx: 22, fill: C.warn, opacity: 0.1, stroke: C.warn, strokeOpacity: 0.45 })}${textLines(x + 28, y + 14, w - 56, rules).svg}`));
  const top = [{ text: b.yesterday, size: 24, color: C.muted }, b.shout ? { text: `★ ${b.shout}`, size: 24, weight: 700, color: C.good, gap: 6 } : null].filter(Boolean);
  const th = linesHeight(W, top);
  blocks.push(block(th + 26, (x, y, w) => textLines(x, y, w, top).svg));
  for (const r of b.rows) {
    const lines = [
      { text: `अभी: ${r.now}`, size: 24 },
      r.next ? { text: `अगला: ${r.next}${r.by ? ` — ${hiDate(r.by)} तक (${r.byRel})` : ''}`, size: 26, weight: 800, color: r.urgent ? C.bad : C.amber, gap: 6 } : null,
      r.pace ? { text: r.pace, size: 24, weight: 700, color: TONE[r.paceTone], gap: 6 } : null,
      r.load ? { text: r.load, size: 24, weight: 600, color: TONE[r.loadTone], gap: 6 } : null,
      r.diesel ? { text: r.diesel, size: 24, weight: 600, color: TONE[r.dieselTone], gap: 6 } : null,
    ].filter(Boolean);
    const lh = linesHeight(W - 56, lines);
    const accent = r.state === 'idle' ? C.faint : TONE[r.paceTone] === C.ink ? C.s1 : TONE[r.paceTone];
    blocks.push(block(lh + 108, (x, y, w) => `${R(x, y, w, lh + 90, { rx: 22, opacity: 0.05, stroke: '#fff', strokeOpacity: 0.1 })}${R(x, y + 18, 6, lh + 54, { rx: 3, fill: accent })}
${T(x + 28, y + 50, plateText(r.veh), { size: 32, weight: 800 })}${T(x + w - 28, y + 50, r.driver || '', { size: 23, weight: 700, fill: C.muted, anchor: 'end', max: w * 0.42 })}
${r.day != null ? T(x + 28 + textWidth(plateText(r.veh), 32, 800) + 18, y + 49, r.day ? `${r.day}वाँ दिन` : 'आज निकली', { size: 20, fill: C.faint }) : ''}
${textLines(x + 28, y + 60, w - 56, lines).svg}`));
  }
  return cardSvg({
    what: 'ड्राइवरों के लिए आज के निर्देश', tag: 'आज के निर्देश', name: hiLongDate(b.date), sub: 'सभी ड्राइवर ध्यान से पढ़ें और समय पर पहुँचें', asOn, images, fontCss,
    blocks, footNote: 'Trip Register से',
  });
}
const HMON = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
const hiDate = (iso) => `${Number(iso.slice(8, 10))} ${HMON[Number(iso.slice(5, 7)) - 1]}`;
const hiLongDate = (iso) => `${['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'][new Date(`${iso}T00:00:00Z`).getUTCDay()]}, ${hiDate(iso)} ${iso.slice(0, 4)}`;

// the owner's insight (brief.js ownerBrief())
export function ownerBriefSvg(b, { asOn = '', images = {}, fontCss = '' } = {}) {
  const W = CARD_WIDTH - 112;
  const blocks = [];
  for (const sec of b.sections) {
    blocks.push(section(sec.title));
    const items = sec.cap && sec.items.length > sec.cap ? [...sec.items.slice(0, sec.cap), { tone: 'info', text: sec.capNote }] : sec.items;
    for (const it of items) {
      const lines = [{ text: it.text, size: 19, weight: it.tone === 'info' ? 400 : 600, color: it.tone === 'info' ? C.ink : TONE[it.tone] }];
      const h = linesHeight(W - 40, lines);
      blocks.push(block(h + 18, (x, y, w) => `<circle cx="${x + 10}" cy="${y + 21}" r="6" fill="${it.tone === 'info' ? C.s1 : TONE[it.tone]}"/>${textLines(x + 32, y - 4, w - 40, lines).svg}`));
    }
    blocks.push(gap(10));
  }
  return cardSvg({ what: "Owner's daily insight", tag: 'DAILY INSIGHT', name: dMonY(b.date), sub: 'what moved yesterday, what needs you today', asOn, images, fontCss, blocks });
}


// the loans (loans.js loansSummary()): the fleet, each bank and each truck
// name: what it's for (all the loans, or the vehicles picked); schedules: each loan's EMIs, one by one, after
export function loansPagesSvg(L, { asOn = '', images = {}, fontCss = '', truckOf = (l) => l.veh || '—', name = '', schedules = false } = {}) {
  const S = L.total;
  const pc = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  const blocks = [];
  // paid and to go, of all the loans will cost
  const parts = [['Principal paid', S.principalPaid, C.good, 1], ['Interest paid', S.interestPaid, C.s2, 1], ['Principal to go', S.principalLeft, C.good, 0.3], ['Interest to go', S.interestLeft, C.s2, 0.3]];
  const all = parts.reduce((a, p) => a + p[1], 0) || 1;
  const paid = S.principalPaid + S.interestPaid;
  blocks.push(section('Paid and still to go', `${pc(paid, all)} of ${rupees(all)} paid`));
  blocks.push(block(170, (x, y, w) => {
    let out = `${T(x, y + 30, `Paid  ${rupees(paid)}`, { size: 24, weight: 800, fill: C.good })}${T(x + w, y + 30, `To go  ${rupees(all - paid)}`, { size: 24, weight: 800, anchor: 'end' })}`;
    let bx = x;
    for (const [, v, col, op] of parts) {
      const bw = (v / all) * w;
      if (bw > 0) out += R(bx, y + 46, bw, 26, { fill: col, opacity: op });
      bx += bw;
    }
    parts.forEach(([n, v, col, op], i) => {
      const cx = x + (i % 2) * (w / 2);
      const cy = y + 104 + Math.floor(i / 2) * 34;
      out += `${R(cx, cy - 14, 16, 16, { rx: 4, fill: col, opacity: op })}${T(cx + 26, cy, `${n}  ${rupees(v)}`, { size: 18, weight: 600, max: w / 2 - 40 })}`;
    });
    return out;
  }));
  blocks.push(gap(14));
  if (L.banks.length > 1) {
    blocks.push(section('By bank'));
    blocks.push(...table(
      [{ label: 'Bank', at: 18, max: 260 }, { label: 'EMI a month', at: -700, align: 'end' }, { label: 'Principal owed', at: -420, align: 'end' }, { label: 'Interest to pay', at: -18, align: 'end' }],
      L.banks.map((b) => ({ cells: [{ text: b.bank, weight: 800, sub: `${plural(b.loans, 'loan')} · last EMI ${dMonY(b.ends)}` }, rupees(b.emi), { text: rupees(b.principalLeft), weight: 800, sub: `of ${rupees(b.amount)}` }, { text: rupees(b.interestLeft), weight: 800, sub: `${rupees(b.interestPaid)} paid` }] })),
      { total: ['All', rupees(S.emi), rupees(S.principalLeft), rupees(S.interestLeft)] },
    ));
    blocks.push(gap(14));
  }
  blocks.push(section('Each vehicle', `${S.paidN} of ${S.tenure} EMIs paid`));
  const rows = [...L.loans].sort((a, b) => String(a.loan.veh || '~').localeCompare(String(b.loan.veh || '~')));
  blocks.push(...table(
    [{ label: 'Vehicle', at: 18, max: 300 }, { label: 'EMI', at: -760, align: 'end' }, { label: 'Paid', at: -600, align: 'end' }, { label: 'Principal owed', at: -320, align: 'end' }, { label: 'Interest to pay', at: -18, align: 'end' }],
    rows.map((x) => ({ tint: x.overdueN ? C.bad : null, cells: [
      { text: truckOf(x.loan), weight: 800, sub: `${x.loan.bank || 'Bank'} · ${x.loan.lan}` },
      { text: rupees(x.loan.emi), sub: `on the ${ordinal(x.loan.dueDay)}` },
      { text: `${x.paidN}/${x.tenure}`, weight: 700, sub: x.overdueN ? `${x.overdueN} not paid` : x.next ? `next ${dMon(x.next.date)}` : 'paid off', subColor: x.overdueN ? C.bad : C.muted },
      { text: rupees(x.principalLeft), weight: 800, sub: `${pc(x.principalPaid, x.amount)} repaid` },
      { text: rupees(x.interestLeft), weight: 800, sub: `${rupees(x.interestPaid)} paid` },
    ] })),
    { total: ['All', rupees(S.emi), `${S.paidN}/${S.tenure}`, rupees(S.principalLeft), rupees(S.interestLeft)] },
  ));
  if (S.overdueN) blocks.push(note(`${plural(S.overdueN, 'EMI')} marked not paid: ${rupees(S.overdueAmt)}`, C.bad, 18));
  if (schedules) {
    const ST = { paid: ['Paid', C.good], unpaid: ['Not paid', C.bad], upcoming: ['To pay', C.muted] };
    for (const x of rows) {
      blocks.push(gap(18));
      blocks.push(section(`${truckOf(x.loan)} · ${x.loan.bank || 'Bank'} ${x.loan.lan}`, `${x.paidN} of ${x.tenure} paid · ${rupees(x.principalLeft)} owed`));
      blocks.push(...table(
        [{ label: '#', at: 18 }, { label: 'Due', at: 90 }, { label: 'EMI', at: -800, align: 'end' }, { label: 'Principal', at: -610, align: 'end' }, { label: 'Interest', at: -440, align: 'end' }, { label: 'Owed after', at: -200, align: 'end' }, { label: 'Paid?', at: -18, align: 'end' }],
        x.rows.map((r) => ({ tint: r.status === 'unpaid' ? C.bad : null, cells: [
          { text: String(r.n), weight: 400, color: C.muted }, { text: dMonY(r.date), weight: r.status === 'upcoming' ? 400 : 600 }, rupees(r.emi),
          { text: rupees(r.principal), weight: 400 }, { text: rupees(r.interest), weight: 400 }, { text: rupees(r.closing), weight: 400 },
          { text: ST[r.status][0], weight: 800, color: ST[r.status][1] },
        ] })),
        { total: ['', `All ${x.tenure}`, rupees(x.totalPayable), rupees(x.amount), rupees(x.totalInterest), '', ''] },
      ));
    }
  }
  blocks.push(note('Every EMI due till the date above counts as paid unless marked not paid. From the banks\' repayment schedules.'));
  return pagesSvg({
    what: 'Loans & EMI', tag: 'LOANS & EMI', name: name || `${plural(S.loans, 'loan')} · ${rupees(S.amount)} borrowed`, asOn, images, fontCss,
    sub: `${name ? `${plural(S.loans, 'loan')} · ${rupees(S.amount)} borrowed · ` : ''}${pc(S.principalPaid, S.amount)} of the principal repaid · EMIs till ${S.ends ? monY(S.ends.slice(0, 7)) : '—'}`,
    hero: { label: 'PRINCIPAL STILL OWED', amount: rupees(S.principalLeft), right: [['INTEREST TO PAY', rupees(S.interestLeft)], ['EMIs A MONTH', rupees(S.emi)]] },
    tiles: [
      { label: 'Principal repaid', value: rupees(S.principalPaid), sub: `${pc(S.principalPaid, S.amount)} of ${rupees(S.amount)}`, color: C.good },
      { label: 'Interest paid', value: rupees(S.interestPaid), sub: `of ${rupees(S.totalInterest)}`, color: C.s2 },
      { label: 'EMIs paid', value: `${S.paidN} of ${S.tenure}`, sub: S.next ? `next ${dMon(S.next.date)}` : 'all paid', color: C.s1 },
      { label: 'Not paid', value: S.overdueN ? rupees(S.overdueAmt) : 'none', sub: S.overdueN ? plural(S.overdueN, 'EMI') : 'every EMI due paid', color: S.overdueN ? C.bad : C.good },
    ],
    blocks, footNote: 'the banks\' EMI schedules',
  });
}

// ---- SSFC's monthly statement, checked (ssfcrecon.js reconcile()) ----------------------------
// What SSFC owes or must explain first, each finding in full; then each vehicle and DEF.
const LEVEL = { bad: ['SSFC OWES YOU / MUST EXPLAIN', C.bad], warn: ['DOESN\'T ADD UP / ASK FOR PROOF', C.warn], info: ['GOOD TO KNOW', C.muted] };
function finding(x) {
  const width = PAGE.width - 2 * 56 - 60 - 190;
  const lines = wrap(x.text, width, 18, 500);
  const h = 22 + lines.length * 26 + 12;
  const col = LEVEL[x.level][1];
  return block(h, (bx, y, w) => `${R(bx, y + 4, 6, h - 12, { rx: 3, fill: col })}
${lines.map((l, i) => T(bx + 26, y + 28 + i * 26, l, { size: 18, weight: 500 })).join('')}
${x.amount ? T(bx + w - 8, y + 28, rupees(x.amount), { size: 20, weight: 800, fill: col, anchor: 'end' }) : ''}`);
}
function findingBlocks(issues, infos, none = 'Every trip, rate, diesel fill, deduction and bill checks out against the books.') {
  const blocks = [];
  for (const level of ['bad', 'warn', ...(infos ? ['info'] : [])]) {
    const list = issues.filter((x) => x.level === level);
    if (!list.length) continue;
    const at = sum(list, (x) => x.amount);
    blocks.push(section(LEVEL[level][0], `${plural(list.length, 'finding')}${at && level === 'bad' ? ` · ${rupees(at)}` : ''}`, LEVEL[level][1]));
    blocks.push(...list.map(finding));
    blocks.push(gap(14));
  }
  if (!issues.some((x) => x.level !== 'info')) blocks.push(note(none, C.good, 18));
  return blocks;
}
const checkTiles = (t) => [
  { label: 'Freight', value: rupees(t.freight), sub: 'weight × rate', color: C.s1 },
  { label: 'Diesel', value: rupees(t.diesel), sub: 'SSFC\'s pumps + Vriddhi', color: C.s4 },
  { label: 'Cash office', value: rupees(t.cashOffice), sub: 'cash given to drivers', color: C.s3 },
  { label: 'Deductions', value: rupees(t.deductions), sub: 'fastag, maint., RTO…', color: C.s5 },
];
function checkVehTable(rep) {
  const t = rep.totals;
  return table(
    [{ label: 'Vehicle', at: 18, max: 300 }, { label: 'Freight', at: -840, align: 'end' }, { label: 'Diesel', at: -650, align: 'end' }, { label: 'Cash office', at: -470, align: 'end' }, { label: 'Deductions', at: -280, align: 'end' }, { label: 'Net', at: -18, align: 'end' }],
    rep.vehicles.map((v) => {
      const n = rep.issues.filter((x) => x.veh === v.veh && x.level === 'bad').length;
      return { tint: n ? C.bad : null, cells: [
        { text: v.veh, weight: 800, sub: `${plural(v.trips, 'trip')}${v.regTrips !== v.trips ? ` · ${v.regTrips} in register` : ''}${n ? ` · ${n} to claim` : ''}`, subColor: n ? C.bad : C.muted },
        rupees(v.freight), { text: rupees(v.diesel), sub: `${ind(v.litres)} L` }, rupees(v.cashOffice), rupees(v.dedTotal),
        { text: rupees(v.net), weight: 800, sub: v.regTrips && Math.abs((v.net || 0) - v.regNet) > 100 ? `yours ${rupees(v.regNet)}` : '', subColor: C.warn },
      ] };
    }),
    { total: ['All', rupees(t.freight), rupees(t.diesel), rupees(t.cashOffice), rupees(t.deductions), rupees(t.net)] },
  );
}
function checkDieselTable(dt) {
  const ST = { more: ['SSFC more', C.bad], less: ['Yours more', C.warn], moved: ['Next / last trip', C.warn], register: ['Correct P / Q', C.warn], litres: ['Litres differ', C.muted], ok: ['Same', C.good] };
  return table(
    [{ label: 'Trip', at: 18, max: 300 }, { label: 'SSFC charged', at: -720, align: 'end' }, { label: 'Yours', at: -440, align: 'end' }, { label: 'Difference', at: -200, align: 'end' }, { label: '', at: -18, align: 'end' }],
    dt.map((x) => ({ tint: x.status === 'more' ? C.bad : null, cells: [
      { text: `${shortVeh(x.veh)} ${x.trip}`, weight: 800, sub: `${dMon(x.loadDate)} · ${tonnes(x.loadWt)}` },
      { text: rupees(x.ssfcRs), sub: `${ind(x.ssfcL)} L${x.cash ? ` + ${rupees(x.cash)} cash` : ''}` },
      { text: rupees(x.useHsd ? x.hsdRs : x.regRs), sub: `${ind(x.useHsd ? x.hsdL : x.regL)} L · ${x.useHsd ? 'HSD Data' : 'register P / Q'}` },
      { text: signedRupees(x.dRs), weight: 800, color: x.dRs > 0 && x.status !== 'moved' ? C.bad : C.ink },
      { text: ST[x.status][0], weight: 700, color: ST[x.status][1] },
    ] })),
  );
}
function checkDefTable(rep) {
  return table(
    [{ label: 'Vehicle', at: 18, max: 230 }, { label: 'SSFC charged', at: -700, align: 'end' }, { label: 'Your sheet', at: -460, align: 'end' }, { label: 'No refill of yours', at: -200, align: 'end' }, { label: 'Price diff.', at: -18, align: 'end' }],
    rep.def.vehicles.map((v) => ({ tint: v.unmatched || v.priceDiff > 1 ? C.bad : null, cells: [
      { text: v.veh, weight: 800 }, { text: rupees(v.ssfcRs), sub: plural(v.ssfcN, 'bill') }, { text: rupees(v.oursRs), sub: `${plural(v.oursN, 'refill')} · ${ind(v.oursL)} L` },
      { text: v.unmatched ? rupees(v.unmatchedRs) : '—', weight: 800, color: v.unmatched ? C.bad : C.muted, sub: v.unmatched ? plural(v.unmatched, 'bill') : '' },
      { text: Math.abs(v.priceDiff) > 1 ? signedRupees(v.priceDiff) : '—', weight: 800, color: v.priceDiff > 1 ? C.bad : C.muted },
    ] })),
  );
}
// one vehicle: its findings, trips, deductions and the bills behind them
function checkVehBlocks(rep, st, veh, kindName) {
  const v = st.vehicles.find((x) => x.veh === veh);
  const bills = st.expenses.filter((e) => e.veh === veh);
  const mine = rep.issues.filter((x) => x.veh === veh && x.level !== 'info');
  const ded = sum(v.deductions, (d) => d.amount);
  const kg = (n) => (n != null ? tonnes(n) : '—');
  const out = [];
  if (mine.length) out.push(...findingBlocks(mine, false));
  out.push(section('Trips', plural(v.trips.length, 'trip')));
  out.push(...table([
    { label: 'Loaded', at: 18, max: 100 }, { label: 'LR', at: 125, max: 130 }, { label: 'Load', at: -820, align: 'end' }, { label: 'Unload', at: -700, align: 'end' }, { label: 'Rate', at: -590, align: 'end' }, { label: 'Diesel', at: -450, align: 'end' }, { label: 'Cash office', at: -310, align: 'end' }, { label: 'Total', at: -160, align: 'end' }, { label: 'Your trip', at: -18, align: 'end', max: 130 },
  ], rep.pairs.filter((p) => p.veh === veh).map(({ s, t }) => ({ tint: t ? null : C.warn, cells: [
    { text: s.loadDate ? dMon(s.loadDate) : '—', weight: 700 }, { text: s.lr || '', size: 16 }, { text: kg(s.loadWt), size: 16 }, { text: kg(s.unloadWt), size: 16 }, `₹${ind(s.rate, s.rate % 1 ? 2 : 0)}`,
    { text: rupees(s.ssfcDiesel), sub: `${ind(s.ssfcLitres)} L` }, rupees(s.cashOffice), { text: s.total != null ? rupees(s.total) : '—', weight: 800 }, t ? { text: t.trip, weight: 700 } : { text: 'not in yours', size: 16, color: C.warn },
  ] }))));
  if (v.deductions.length) out.push(gap(14), facts([...v.deductions.map((d) => [`${d.label}  ·  ${kindName(d.kind)}`, rupees(d.amount)]), ['Total deducted', rupees(ded), { strong: true, rule: true }]], { title: 'Deductions' }));
  if (bills.length) {
    out.push(section('Bills behind them', `${plural(bills.length, 'bill')} · ${rupees(sum(bills, (e) => e.amount))}`));
    out.push(...table([{ label: 'Bill date', at: 18 }, { label: 'What (as SSFC wrote it)', at: 150, max: 560 }, { label: 'Head', at: 740, max: 240 }, { label: 'Amount', at: -18, align: 'end' }],
      bills.map((e) => ({ cells: [{ text: e.date ? dMon(e.date) : '—', weight: 700 }, { text: `${e.desc}${e.bill ? `  #${e.bill}` : ''}`, size: 16 }, { text: e.cat || kindName(e.kind), size: 16, color: C.muted }, { text: rupees(e.amount), weight: 800 }] }))));
  }
  return out;
}

// One card of the statement check as its own picture: card 'summary' | 'findings' | 'vehicles' | 'diesel' | 'def' | 'trips'.
// issues: the findings to show (as filtered on screen); infos: the notes too; settled: they're the settled ones;
// veh: only that vehicle ('trips'); dtAll: every trip, not only those that differ; st: the statement, expanded.
export function ssfcCheckCardSvg(rep, card, { issues = rep.issues, infos = false, settled = false, area = '', veh = '', dtAll = false, st = rep.stmt, kindName = String, asOn = '', images = {}, fontCss = '' } = {}) {
  const t = rep.totals;
  const month = monthLong(rep.month);
  const base = { what: 'SSFC statement check', name: `SSFC statement · ${month}`, asOn, images, fontCss, tight: true, footNote: `SSFC's ${month} statement` };
  const claim = { label: t.atStake ? 'TO CLAIM FROM SSFC' : 'NOTHING TO CLAIM', amount: rupees(t.atStake), right: [['SSFC NET', rupees(t.net)], ['TRIPS PAID', String(t.trips)]] };
  if (card === 'summary') return pagesSvg({ ...base, tag: 'SSFC CHECK', sub: `${plural(t.trips, 'trip')} · ${plural(rep.vehicles.length, 'vehicle')} · ${plural(t.bad, 'thing')} to claim, ${plural(t.warn, 'to check', 'to check')}`, hero: claim, tiles: checkTiles(t), blocks: [] });
  if (card === 'findings') {
    const bad = issues.filter((x) => x.level === 'bad');
    const at = settled || area ? sum(bad, (x) => x.amount) : t.atStake;
    return pagesSvg({ ...base, tag: `${settled ? 'SETTLED FINDINGS' : 'FINDINGS'}${area ? ` · ${area.toUpperCase()}` : ''}`,
      hero: { label: settled ? 'SETTLED' : at ? 'TO CLAIM FROM SSFC' : 'NOTHING TO CLAIM', amount: rupees(at), right: [['TO CLAIM', plural(bad.length, 'finding')], ['TO CHECK', plural(issues.filter((x) => x.level === 'warn').length, 'finding')]] },
      blocks: findingBlocks(issues, infos, 'Nothing open for this month.') });
  }
  if (card === 'vehicles') return pagesSvg({ ...base, tag: 'EACH VEHICLE', sub: `${plural(t.trips, 'trip')} · ${plural(rep.vehicles.length, 'vehicle')}`, hero: { label: 'SSFC NET', amount: rupees(t.net), right: [['FREIGHT', rupees(t.freight)], ['DEDUCTIONS', rupees(t.deductions)]] }, blocks: checkVehTable(rep) });
  if (card === 'diesel') {
    const every = rep.dieselTrips || [];
    const off = every.filter((x) => x.status !== 'ok');
    const more = off.filter((x) => x.status === 'more');
    return pagesSvg({ ...base, tag: 'DIESEL, TRIP BY TRIP', sub: 'SSFC\'s diesel on each trip against yours',
      hero: { label: more.length ? 'SSFC CHARGED MORE BY' : 'NOTHING CHARGED EXTRA', amount: rupees(sum(more, (x) => x.dRs)), right: [['ON', plural(more.length, 'trip')], ['TRIPS THAT DIFFER', `${off.length} of ${every.length}`]] },
      blocks: off.length || dtAll ? checkDieselTable(dtAll ? every : off) : [note('Every trip\'s diesel matches.', C.good, 18)] });
  }
  if (card === 'def') {
    const vs = rep.def.vehicles;
    return pagesSvg({ ...base, tag: 'DEF / ADBLUE', sub: 'SSFC\'s bills vs your Urea DEF sheet', hero: { label: 'NO REFILL OF YOURS', amount: rupees(sum(vs, (v) => v.unmatchedRs)), right: [['BILLS PAIRED', `${rep.def.paired} of ${rep.def.bills}`], ['SSFC CHARGED', rupees(sum(vs, (v) => v.ssfcRs))]] }, blocks: checkDefTable(rep) });
  }
  const one = rep.vehicles.find((v) => v.veh === veh);
  if (one) {
    return pagesSvg({ ...base, tag: `STATEMENT · ${month.toUpperCase()}`, name: veh, sub: plural(one.trips, 'trip'),
      hero: { label: 'SSFC NET', amount: one.net != null ? rupees(one.net) : '—', right: [['FREIGHT', rupees(one.freight)], ['DEDUCTIONS', rupees(one.dedTotal)]] }, blocks: checkVehBlocks(rep, st, veh, kindName) });
  }
  return pagesSvg({ ...base, tag: 'VEHICLE BY VEHICLE', sub: 'trips, deductions and bills', hero: { label: 'SSFC NET', amount: rupees(t.net), right: [['FREIGHT', rupees(t.freight)], ['DEDUCTIONS', rupees(t.deductions)]] },
    blocks: rep.vehicles.flatMap((v) => [band(v.veh, `${plural(v.trips, 'trip')} · net ${v.net != null ? rupees(v.net) : '—'}`), ...checkVehBlocks(rep, st, v.veh, kindName), gap(24)]) });
}

export function ssfcCheckPagesSvg(rep, { asOn = '', images = {}, fontCss = '', infos = false } = {}) {
  const t = rep.totals;
  const blocks = [...findingBlocks(rep.issues, infos)];
  blocks.push(section('Each vehicle', `${plural(t.trips, 'trip')} paid`));
  blocks.push(...checkVehTable(rep));
  const dt = (rep.dieselTrips || []).filter((x) => x.status !== 'ok');
  if (dt.length) {
    blocks.push(gap(14));
    blocks.push(section('Diesel, trip by trip', `${plural(dt.length, 'trip')} differ${dt.length === 1 ? 's' : ''}`));
    blocks.push(...checkDieselTable(dt));
  }
  if (rep.def && rep.def.bills) {
    blocks.push(gap(14));
    blocks.push(section('DEF / AdBlue — SSFC\'s bills vs your Urea DEF sheet', `${rep.def.paired} of ${rep.def.bills} bills paired`));
    blocks.push(...checkDefTable(rep));
  }
  blocks.push(note(`Checked against the Trip Register, HSD Data, Urea DEF, Rates and Ledger sheets${rep.stmt.pdf ? ' · from the PDF (no bill sheet in it)' : ''}.`));
  return pagesSvg({
    what: 'SSFC statement check', tag: 'SSFC CHECK', name: `SSFC statement · ${monthLong(rep.month)}`, asOn, images, fontCss,
    sub: `${plural(t.trips, 'trip')} · ${plural(rep.vehicles.length, 'vehicle')} · ${plural(t.bad, 'thing')} to claim, ${plural(t.warn, 'to check', 'to check')}`,
    hero: { label: t.atStake ? 'TO CLAIM FROM SSFC' : 'NOTHING TO CLAIM', amount: rupees(t.atStake), right: [['SSFC NET', rupees(t.net)], ['TRIPS PAID', String(t.trips)]] },
    tiles: checkTiles(t),
    blocks, footNote: `SSFC's ${monthLong(rep.month)} statement`,
  });
}
