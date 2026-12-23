// The pictures the ledger screens share: drawn in the app's own look (dark
// glass, orange light, Sora) rather than the Excel sheet's.
//   ledgerPagesSvg()     — a customer's statement: balance, summary tiles,
//                          company-wise outstanding for a group, then every
//                          entry by month with the running balance; as many
//                          pages (A4 shape) as it needs
//   outstandingCardSvg() — one customer's outstanding as a card (a group's
//                          card lists each company)
//   outstandingListSvg() — everyone's outstanding today, largest first
// Pure: returns SVG strings (images as data: URLs, fonts as @font-face CSS
// passed in). render.js jpegFromSvg / pdfFromSvgs turn them into files.

import { paymentDays, poRowName, statementLines } from './ledger-view.js';
import { normKey } from './util.js';

export const SHARE_PAGE = { width: 1280, height: 1810 };          // px; A4's shape
export const SHARE_PAGE_PT = { width: 595.28, height: 841.89 };
export const CARD_WIDTH = 1080;

const C = {
  bg: '#0b0807', ink: '#f5f0eb', muted: '#b4aba2', faint: '#7c746c', good: '#2fd08a', bad: '#ff6b5e', warn: '#ffb23e',
  amber: '#ff9e42', HSD: '#3987e5', MS: '#d95926', XG: '#199e70', OTHER: '#9085e9', PAY: '#2fd08a',
};
const SANS = 'Sora, -apple-system, BlinkMacSystemFont, &quot;Segoe UI&quot;, Roboto, Arial, sans-serif';
const PRODUCT = { HSD: 'Diesel', MS: 'Petrol', XG: 'XtraGreen', OTHER: 'Other' };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r1 = (n) => Math.round(n * 10) / 10;

// ---- numbers and dates --------------------------------------------------------------
const ind = (n, d = 0) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
// ₹12,34,567 (whole rupees; paise when under ₹1,000 and not whole)
export function rupees(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const a = Math.abs(v);
  return `${v < 0 ? '−' : ''}₹${ind(a, a < 1000 && a % 1 ? 2 : 0)}`;
}
// a balance the Tally way: ₹12,34,567 Dr (they owe) / ₹45,000 Cr (advance)
export function drCr(n) {
  const v = Math.round(Number(n) || 0);
  if (!v) return '₹0';
  return `₹${ind(Math.abs(v))} ${v > 0 ? 'Dr' : 'Cr'}`;
}
export function qtyText(n) {
  const v = Number(n) || 0;
  return v ? `${ind(v, v % 1 ? 2 : 0)} L` : '';
}
export const dMon = (iso) => (iso ? `${iso.slice(8, 10)} ${MON[Number(iso.slice(5, 7)) - 1]}` : '');
export const dMonY = (iso) => (iso ? `${dMon(iso)} ${iso.slice(0, 4)}` : '');

// ---- text that fits ----------------------------------------------------------------------
// A cautious estimate of Sora's widths (it runs wider than system fonts), so a
// fitted string never overflows whichever font the phone ends up drawing with.
export function textWidth(text, size, weight = 400) {
  let w = 0;
  for (const ch of String(text)) {
    if (ch === ' ') w += 0.28;
    else if (/[0-9]/.test(ch)) w += 0.62;
    else if (/[A-Z]/.test(ch)) w += 0.7;
    else if (/[a-z]/.test(ch)) w += 0.57;
    else if (/[.,:;'|!]/.test(ch)) w += 0.3;
    else w += 0.62;
  }
  return w * size * (weight >= 700 ? 1.07 : weight >= 600 ? 1.04 : 1);
}
export function fit(text, max, size, weight = 400) {
  const s = String(text ?? '');
  if (textWidth(s, size, weight) <= max) return s;
  let out = s;
  while (out.length > 1 && textWidth(`${out}…`, size, weight) > max) out = out.slice(0, -1);
  return `${out.trimEnd()}…`;
}

const T = (x, y, text, { size = 20, weight = 400, fill = C.ink, anchor = 'start', opacity, spacing, max, extra = '' } = {}) => {
  if (text == null || text === '') return '';
  const s = max ? fit(text, max, size, weight) : String(text);
  return `<text x="${r1(x)}" y="${r1(y)}" font-size="${size}" font-weight="${weight}" fill="${fill}"${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}${opacity != null ? ` fill-opacity="${opacity}"` : ''}${spacing ? ` letter-spacing="${spacing}"` : ''}${extra}>${esc(s)}</text>`;
};
const R = (x, y, w, h, { rx = 0, fill = '#fff', opacity, stroke, strokeOpacity, extra = '' } = {}) => `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}"${rx ? ` rx="${rx}"` : ''} fill="${fill}"${opacity != null ? ` fill-opacity="${opacity}"` : ''}${stroke ? ` stroke="${stroke}" stroke-opacity="${strokeOpacity ?? 1}" stroke-width="1.5"` : ''}${extra}/>`;

function defs(fontCss = '') {
  return `<defs>
<style>${fontCss || ''} text { font-family: ${SANS.replaceAll('&quot;', '"')}; font-variant-numeric: tabular-nums; font-feature-settings: "locl" 0; font-language-override: "ENG"; }</style>
<linearGradient id="brand" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4511e"/><stop offset=".55" stop-color="#ff7a1a"/><stop offset="1" stop-color="#ff9e42"/></linearGradient>
<radialGradient id="g1" cx=".85" cy="0" r=".65"><stop offset="0" stop-color="#f4511e" stop-opacity=".34"/><stop offset="1" stop-color="#f4511e" stop-opacity="0"/></radialGradient>
<radialGradient id="g2" cx="0" cy=".06" r=".55"><stop offset="0" stop-color="#ff9e42" stop-opacity=".15"/><stop offset="1" stop-color="#ff9e42" stop-opacity="0"/></radialGradient>
<radialGradient id="g3" cx=".5" cy="1.04" r=".6"><stop offset="0" stop-color="#7828b4" stop-opacity=".16"/><stop offset="1" stop-color="#7828b4" stop-opacity="0"/></radialGradient>
<radialGradient id="shine" cx=".92" cy="0" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
</defs>`;
}

function backdrop(w, h) {
  return `${R(0, 0, w, h, { fill: C.bg })}${R(0, 0, w, Math.min(h, 1400), { fill: 'url(#g1)' })}${R(0, 0, w, Math.min(h, 1200), { fill: 'url(#g2)' })}${R(0, Math.max(0, h - 1100), w, Math.min(h, 1100), { fill: 'url(#g3)' })}`;
}

// the logo on a rounded tile (the picture is clipped to the tile: its own
// background is off-white)
let clipN = 0;
function logoTile(x, y, size, rx, images) {
  if (!images.logo) return `${R(x, y, size, size, { rx, fill: '#fff' })}${T(x + size / 2, y + size * 0.63, 'VF', { size: size * 0.37, weight: 800, fill: '#f4511e', anchor: 'middle' })}`;
  const id = `logo${clipN++}`;
  return `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${rx}"/></clipPath>
${R(x, y, size, size, { rx, fill: '#fbfaf8' })}<image href="${esc(images.logo)}" x="${x}" y="${y}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/>`;
}

// the brand row: logo tile, VRIDDHI FUELS, what this is; the date on the right
function brandRow(w, pad, y, what, asOn, images) {
  return `${logoTile(pad, y, 92, 22, images)}
${T(pad + 116, y + 44, 'VRIDDHI FUELS', { size: 32, weight: 800, spacing: 1.5 })}
${T(pad + 116, y + 78, what, { size: 20, fill: C.muted })}
${asOn ? `${T(w - pad, y + 36, 'AS ON', { size: 15, weight: 700, fill: C.faint, anchor: 'end', spacing: 2 })}${T(w - pad, y + 72, dMonY(asOn), { size: 24, weight: 700, anchor: 'end' })}` : ''}
${R(pad, y + 124, w - 2 * pad, 1.5, { opacity: 0.1 })}`;
}

function pill(x, y, text, color) {
  const w = textWidth(text, 15, 700) + 30;
  return `${R(x, y, w, 32, { rx: 16, fill: color, opacity: 0.16, stroke: color, strokeOpacity: 0.5 })}${T(x + w / 2, y + 22, text, { size: 15, weight: 700, fill: color, anchor: 'middle', spacing: 1.5 })}`;
}

function hero(x, y, w, h, label, amount, right = []) {
  let out = `${R(x, y, w, h, { rx: 30, fill: 'url(#brand)' })}${R(x, y, w, h, { rx: 30, fill: 'url(#shine)' })}
${T(x + 40, y + 56, label, { size: 19, weight: 700, fill: '#fff', opacity: 0.86, spacing: 2 })}
${T(x + 40, y + h - 46, amount, { size: 74, weight: 800, fill: '#fff', spacing: -1.5 })}`;
  right.forEach(([lbl, val], i) => {
    const yy = y + 56 + i * 64;
    out += `${T(x + w - 40, yy, lbl, { size: 16, weight: 700, fill: '#fff', opacity: 0.78, anchor: 'end', spacing: 1.5 })}${T(x + w - 40, yy + 32, val, { size: 25, weight: 700, fill: '#fff', anchor: 'end' })}`;
  });
  return out;
}

function tiles(x, y, w, list) {
  const gap = 16;
  const tw = (w - gap * (list.length - 1)) / list.length;
  return list.map((t, i) => {
    const tx = x + i * (tw + gap);
    return `${R(tx, y, tw, 132, { rx: 22, opacity: 0.05, stroke: '#fff', strokeOpacity: 0.1 })}${R(tx, y + 22, 5, 88, { rx: 2.5, fill: t.color || 'url(#brand)' })}
${T(tx + 26, y + 40, t.label.toUpperCase(), { size: 15, weight: 700, fill: C.muted, spacing: 1.5, max: tw - 40 })}
${T(tx + 26, y + 84, t.value, { size: 31, weight: 800, max: tw - 40, fill: t.valueColor || C.ink })}
${T(tx + 26, y + 113, t.sub || '', { size: 16, fill: C.muted, max: tw - 40 })}`;
  }).join('');
}

function balanceLabel(closing) {
  const v = Math.round(Number(closing) || 0);
  if (v > 0) return { label: 'OUTSTANDING', amount: rupees(v) };
  if (v < 0) return { label: 'ADVANCE WITH US', amount: rupees(-v) };
  return { label: 'ALL SETTLED', amount: '₹0' };
}

function productLine(x, y, products) {
  let cx = x;
  let out = '';
  for (const p of ['HSD', 'MS', 'XG', 'OTHER']) {
    const v = products[p];
    if (!v || !(v.amount || v.qty)) continue;
    const text = `${PRODUCT[p]}  ${p === 'OTHER' ? rupees(v.amount) : `${qtyText(v.qty)} · ${rupees(v.amount)}`}`;
    const w = textWidth(text, 17, 600) + 52;
    out += `${R(cx, y, w, 40, { rx: 20, opacity: 0.06, stroke: '#fff', strokeOpacity: 0.12 })}<circle cx="${cx + 22}" cy="${y + 20}" r="7" fill="${C[p]}"/>${T(cx + 38, y + 26, text, { size: 17, weight: 600 })}`;
    cx += w + 12;
  }
  return out;
}

// company-wise outstanding of a group: one row per company, then the group's opening and total
function companiesBlock(x, y, w, cw) {
  const max = Math.max(1, ...cw.list.map((c) => Math.abs(c.outstanding)));
  let out = T(x, y + 24, cw.title || 'COMPANY-WISE OUTSTANDING', { size: 16, weight: 700, fill: C.muted, spacing: 2 });
  let yy = y + 44;
  for (const c of cw.list) {
    out += `${R(x, yy, w, 74, { rx: 18, opacity: 0.05, stroke: '#fff', strokeOpacity: 0.09 })}
${T(x + 24, yy + 32, c.name, { size: 21, weight: 700, max: w * 0.55 })}
${T(x + 24, yy + 58, `${c.opening ? `opening ${drCr(c.opening)} · ` : ''}${c.bills} bill${c.bills === 1 ? '' : 's'} · billed ${rupees(c.billed)} · received ${rupees(c.received)}${c.deductions ? ` · TDS/short ${rupees(c.deductions)}` : ''}`, { size: 15, fill: C.muted, max: w * 0.62 })}
${R(x + w * 0.66, yy + 47, w * 0.34 - 24, 6, { rx: 3, opacity: 0.08 })}${R(x + w * 0.66, yy + 47, Math.max(4, (w * 0.34 - 24) * (Math.abs(c.outstanding) / max)), 6, { rx: 3, fill: c.outstanding >= 0 ? C.warn : C.good, opacity: 0.85 })}
${T(x + w - 24, yy + 34, drCr(c.outstanding), { size: 23, weight: 800, anchor: 'end', fill: c.outstanding < 0 ? C.good : C.ink })}`;
    yy += 84;
  }
  if (cw.settled) {
    out += T(x + 24, yy + 22, `+ ${cw.settled} ${cw.settled === 1 ? 'company' : 'companies'} with a nil balance`, { size: 16, fill: C.faint });
    yy += 36;
  }
  if (Math.round(cw.opening)) {
    out += `${T(x + 24, yy + 22, cw.split ? 'Opening not split by company' : 'Opening balance of the group', { size: 17, fill: C.muted })}${T(x + w - 24, yy + 22, drCr(cw.opening), { size: 19, weight: 700, anchor: 'end', fill: cw.opening < 0 ? C.good : C.ink })}`;
    yy += 36;
  }
  out += `${R(x, yy, w, 1.5, { opacity: 0.12 })}${T(x + 24, yy + 34, cw.totalLabel || 'Group balance', { size: 19, weight: 700 })}${T(x + w - 24, yy + 34, drCr(cw.total), { size: 23, weight: 800, anchor: 'end', fill: cw.total < 0 ? C.good : C.amber })}`;
  return { svg: out, height: yy + 50 - y };
}

// ---- FIFO: the bills that make up the balance -------------------------------------------
// pending: ledger-view.js fifoPending().pending — [{date, bill, title, key, company, amount, pending, days}]
const MAX_PENDING = 40;
const pendingWho = (d) => [d.key ? unitName(d.key) : '', d.po ? `PO ${d.po}` : '', d.company && d.showCompany ? d.company : ''].filter(Boolean).join(' · ');
const unitName = (u) => String(u).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
function pendingList(pending) {
  if (pending.length <= MAX_PENDING) return { rows: pending, more: null };
  const rows = pending.slice(0, MAX_PENDING - 1);
  const rest = pending.slice(MAX_PENDING - 1);
  return { rows, more: { n: rest.length, amount: rest.reduce((a, d) => a + d.pending, 0), from: rest[0].date, to: rest[rest.length - 1].date } };
}
// one row: date | invoice no. (and unit / company) | bill amount | pending | days
function pendingRow(d, x, y, w, zebra) {
  const inv = d.opening ? 'Opening balance' : (d.bill ? `Inv. ${d.bill}` : d.title);
  const who = pendingWho(d);
  const max = w - 190 - 470;
  return `${zebra ? R(x, y + 2, w, PEND_H - 4, { rx: 12, opacity: 0.03 }) : ''}
${T(x + 18, y + 36, dMonY(d.date), { size: 18, weight: 600 })}
${T(x + 190, y + (who ? 28 : 36), inv, { size: 18, weight: 700, max })}
${who ? T(x + 190, y + 50, who, { size: 14, fill: C.muted, max }) : ''}
${T(x + w - 300, y + 36, d.pending < d.amount ? `of ${rupees(d.amount)}` : '', { size: 15, fill: C.muted, anchor: 'end' })}
${T(x + w - 120, y + 36, rupees(d.pending), { size: 19, weight: 800, anchor: 'end', fill: C.ink })}
${d.days != null ? T(x + w - 18, y + 36, `${d.days} day${d.days === 1 ? '' : 's'}`, { size: 15, weight: 700, anchor: 'end', fill: d.days > 30 ? C.bad : d.days > 15 ? C.warn : C.muted }) : ''}`;
}
const PEND_H = 58;
// PO-wise outstanding (ledger-view.js poSummary()): one row per PO
const PO_H = 62;
function poRow(r, x, y, w, zebra) {
  const name = poRowName(r);
  const sub = [r.unitLabel || '', r.bills ? `${r.bills} bill${r.bills === 1 ? '' : 's'}` : '', r.bills ? (r.from === r.to ? dMon(r.from) : `${dMon(r.from)} – ${dMon(r.to)}`) : ''].filter(Boolean).join(' · ');
  return `${zebra ? R(x, y + 2, w, PO_H - 4, { rx: 12, opacity: 0.03 }) : ''}
<circle cx="${x + 24}" cy="${y + 26}" r="6" fill="${r.kind === 'po' ? C.HSD : r.kind === 'opening' ? C.faint : C[r.product] || C.OTHER}"/>
${T(x + 44, y + 32, name, { size: 19, weight: 700, max: w - 44 - 330 })}
${sub ? T(x + 44, y + 53, sub, { size: 14, fill: C.muted, max: w - 44 - 330 }) : ''}
${T(x + w - 140, y + 36, rupees(r.pending), { size: 20, weight: 800, anchor: 'end' })}
${r.oldestDays != null && r.bills ? T(x + w - 18, y + 36, `oldest ${r.oldestDays} d`, { size: 15, weight: 700, anchor: 'end', fill: r.oldestDays > 30 ? C.bad : r.oldestDays > 15 ? C.warn : C.muted }) : ''}`;
}
function poHead(x, y, w, total, count) {
  return `${T(x, y + 30, 'PO-WISE OUTSTANDING', { size: 16, weight: 700, fill: C.muted, spacing: 2 })}
${T(x + w, y + 30, `${count ? `${count} PO${count === 1 ? '' : 's'} · ` : ''}${rupees(total)}`, { size: 17, weight: 700, anchor: 'end', fill: C.amber })}
${R(x, y + 46, w, 1.5, { opacity: 0.1 })}`;
}
function poBlock(x, y, w, summary) {
  let out = poHead(x, y, w, summary.total, summary.rows.filter((r) => r.kind === 'po').length);
  let yy = y + 54;
  summary.rows.forEach((r, i) => { out += poRow(r, x, yy, w, i % 2 === 1); yy += PO_H; });
  return { svg: out, height: yy - y + 14 };
}

function pendingHead(x, y, w, total, count) {
  return `${T(x, y + 30, 'PENDING BILLS', { size: 16, weight: 700, fill: C.muted, spacing: 2 })}
${T(x + w, y + 30, `${count} bill${count === 1 ? '' : 's'} · ${rupees(total)}`, { size: 17, weight: 700, anchor: 'end', fill: C.amber })}
${R(x, y + 46, w, 1.5, { opacity: 0.1 })}`;
}
// ---- recent payments: the last few days money came in --------------------------------
// days: ledger-view paymentDays() (newest first); owner: the card's name (a
// payment from the card's own customer doesn't repeat the name)
const PAY_H = 58;
const PAY_ITEM_H = 32;
const MAX_PAY_DAYS = 3;
const MAX_PAY_ITEMS = 4;
const payLabel = (it, owner) => [it.name && normKey(it.name) !== normKey(owner) ? it.name : '', it.mode].filter(Boolean).join('  ·  ');
function paymentsBlock(x, y, w, days, owner) {
  const shown = days.slice(0, MAX_PAY_DAYS);
  let out = `${T(x, y + 30, 'RECENT PAYMENTS', { size: 16, weight: 700, fill: C.muted, spacing: 2 })}
${T(x + w, y + 30, shown.length > 1 ? `last ${shown.length} payment days` : 'last payment', { size: 17, weight: 700, anchor: 'end', fill: C.good })}
${R(x, y + 46, w, 1.5, { opacity: 0.1 })}`;
  let yy = y + 54;
  const max = w - 190 - 260;
  shown.forEach((d, i) => {
    const one = d.items.length === 1;
    const sub = one ? payLabel(d.items[0], owner) : '';
    const items = one ? [] : d.items.slice(0, d.items.length > MAX_PAY_ITEMS ? MAX_PAY_ITEMS - 1 : MAX_PAY_ITEMS);
    const rest = one ? [] : d.items.slice(items.length);
    const h = PAY_H + (items.length + (rest.length ? 1 : 0)) * PAY_ITEM_H + (one ? 0 : 8);
    if (i % 2 === 1) out += R(x, yy + 2, w, h - 4, { rx: 12, opacity: 0.03 });
    out += `${T(x + 18, yy + 36, dMonY(d.date), { size: 18, weight: 600 })}
${T(x + 190, yy + (sub ? 28 : 36), one ? 'Payment received' : `${d.items.length} payments that day`, { size: 18, weight: 700, max })}
${sub ? T(x + 190, yy + 50, sub, { size: 14, fill: C.muted, max }) : ''}
${T(x + w - 18, yy + 36, rupees(d.amount), { size: 20, weight: 800, anchor: 'end', fill: C.good })}`;
    let iy = yy + PAY_H - 6;
    for (const it of items) {
      out += `${T(x + 206, iy + 20, payLabel(it, owner) || 'Payment', { size: 15, fill: C.muted, max: w - 206 - 220 })}${T(x + w - 18, iy + 20, rupees(it.amount), { size: 16, weight: 700, anchor: 'end' })}`;
      iy += PAY_ITEM_H;
    }
    if (rest.length) {
      out += `${T(x + 206, iy + 20, `+ ${rest.length} more`, { size: 15, fill: C.muted })}${T(x + w - 18, iy + 20, rupees(rest.reduce((a, it) => a + it.amount, 0)), { size: 16, weight: 700, anchor: 'end' })}`;
    }
    yy += h;
  });
  return { svg: out, height: yy - y + 10 };
}
// "₹9,94,000 on 06 Nov 2026" — and how many payments made up that day's total
export const lastPaymentText = (lp, date = dMonY) => `${rupees(lp.amount)} on ${date(lp.date)}${lp.count > 1 ? `  ·  ${lp.count} payments` : ''}`;

function pendingBlock(x, y, w, pending, advance = 0) {
  const { rows, more } = pendingList(pending);
  const total = pending.reduce((a, d) => a + d.pending, 0);
  let out = pendingHead(x, y, w, total, pending.length);
  let yy = y + 54;
  rows.forEach((d, i) => { out += pendingRow(d, x, yy, w, i % 2 === 1); yy += PEND_H; });
  if (more) {
    out += T(x + 18, yy + 32, `+ ${more.n} more bills, ${dMon(more.from)} – ${dMon(more.to)}`, { size: 17, fill: C.muted });
    out += T(x + w - 120, yy + 32, rupees(more.amount), { size: 18, weight: 700, anchor: 'end' });
    yy += 52;
  }
  if (advance > 0.5) {
    out += T(x + 18, yy + 32, 'Less: advance not yet set against a bill', { size: 17, fill: C.muted });
    out += T(x + w - 120, yy + 32, rupees(-advance), { size: 18, weight: 700, anchor: 'end', fill: C.good });
    yy += 52;
  }
  return { svg: out, height: yy - y + 10 };
}

// ---- the statement ---------------------------------------------------------------------
const COL = (w, pad) => ({
  date: pad + 18, part: pad + 132, partMax: w - 2 * pad - 132 - 664, qty: w - pad - 578, rate: w - pad - 486, debit: w - pad - 358, credit: w - pad - 208, bal: w - pad - 18,
});
const H = { head: 50, open: 58, month: 54, row: 66, total: 76 };

function tableHead(x, y, w, col) {
  return `${R(x, y, w, H.head, { rx: 14, opacity: 0.07 })}
${T(col.date, y + 32, 'DATE', { size: 14, weight: 700, fill: C.muted, spacing: 1.5 })}${T(col.part, y + 32, 'PARTICULARS', { size: 14, weight: 700, fill: C.muted, spacing: 1.5 })}
${T(col.qty, y + 32, 'LITRES', { size: 14, weight: 700, fill: C.muted, anchor: 'end', spacing: 1.5 })}${T(col.rate, y + 32, 'RATE', { size: 14, weight: 700, fill: C.muted, anchor: 'end', spacing: 1.5 })}
${T(col.debit, y + 32, 'DEBIT', { size: 14, weight: 700, fill: C.muted, anchor: 'end', spacing: 1.5 })}${T(col.credit, y + 32, 'CREDIT', { size: 14, weight: 700, fill: C.muted, anchor: 'end', spacing: 1.5 })}
${T(col.bal, y + 32, 'BALANCE', { size: 14, weight: 700, fill: C.muted, anchor: 'end', spacing: 1.5 })}`;
}

function line(l, x, y, w, col) {
  const bal = (v, size = 19, weight = 700) => T(col.bal, y + (l.t === 'row' ? 30 : 36), drCr(v), { size, weight, anchor: 'end', fill: v < -0.5 ? C.good : C.ink });
  if (l.t === 'open') {
    return `${T(col.part, y + 36, l.label, { size: 18, weight: 600, fill: C.muted })}${T(col.date, y + 36, dMon(l.date), { size: 17, fill: C.faint })}${bal(l.balance)}`;
  }
  if (l.t === 'month') {
    const m = l.m;
    return `${R(x, y + 8, w, H.month - 12, { rx: 14, fill: 'url(#brand)', opacity: 0.13 })}
${T(col.date, y + 37, m.title.toUpperCase(), { size: 17, weight: 800, fill: C.amber, spacing: 2 })}
${T(col.bal, y + 37, `billed ${rupees(m.billed)}  ·  received ${rupees(m.received)}${m.deductions ? `  ·  TDS/short ${rupees(m.deductions)}` : ''}`, { size: 15, fill: C.muted, anchor: 'end' })}`;
  }
  if (l.t === 'pohead') return poHead(x, y + 24, w, l.total, l.count);
  if (l.t === 'po') return poRow(l.r, x, y, w, l.zebra);
  if (l.t === 'pendhead') return pendingHead(x, y + 24, w, l.total, l.count);
  if (l.t === 'pend') return pendingRow(l.d, x, y, w, l.zebra);
  if (l.t === 'pendnote') {
    return `${T(x + 18, y + 32, l.label, { size: 17, fill: C.muted })}${T(x + w - 120, y + 32, rupees(l.amount), { size: 18, weight: 700, anchor: 'end', fill: l.amount < 0 ? C.good : C.ink })}`;
  }
  if (l.t === 'total') {
    return `${R(x, y + 6, w, H.total - 8, { rx: 16, opacity: 0.07, stroke: '#fff', strokeOpacity: 0.14 })}
${T(col.date, y + 49, l.label, { size: 20, weight: 800 })}
${T(col.qty, y + 49, qtyText(l.qty), { size: 18, weight: 700, anchor: 'end' })}
${T(col.debit, y + 49, rupees(l.debit), { size: 18, weight: 700, anchor: 'end' })}
${T(col.credit, y + 49, rupees(l.credit), { size: 18, weight: 700, anchor: 'end', fill: C.good })}
${T(col.bal, y + 49, drCr(l.balance), { size: 21, weight: 800, anchor: 'end', fill: l.balance < -0.5 ? C.good : C.amber })}`;
  }
  const e = l.e;
  const pay = e.type === 'pay' && !e.deduction;
  return `${l.zebra ? R(x, y + 2, w, H.row - 4, { rx: 12, opacity: 0.028 }) : ''}
${T(col.date, y + 30, dMon(e.date), { size: 18, weight: 600 })}
<circle cx="${col.part - 16}" cy="${y + 24}" r="6" fill="${e.deduction ? C.warn : C[e.product] || C.OTHER}"/>
${T(col.part, y + 30, e.title, { size: 19, weight: 600, max: col.partMax, fill: pay ? C.good : C.ink })}
${T(col.part, y + 54, e.detail, { size: 15, fill: C.muted, max: col.partMax })}
${T(col.qty, y + 30, qtyText(e.qty).replace(' L', ''), { size: 18, anchor: 'end' })}
${T(col.rate, y + 30, e.rate ? e.rate.toFixed(2) : '', { size: 18, anchor: 'end', fill: C.muted })}
${T(col.debit, y + 30, e.debit ? rupees(e.debit) : '', { size: 18, weight: 600, anchor: 'end' })}
${T(col.credit, y + 30, e.credit ? rupees(e.credit) : '', { size: 18, weight: 600, anchor: 'end', fill: e.credit < 0 ? C.bad : C.good })}
${bal(e.balance, 18)}`;
}

// st: ledger-view.js bulkStatement() / retailStatement() (optionally cut to a
// month: {..., entries, months, opening, closing, from, to} of that month)
// opts: { asOn, images: {logo}, fontCss, title }
export function ledgerPagesSvg(st, { asOn = '', images = {}, fontCss = '', title = 'Statement of account', tag = '', pending = null, advance = 0, pos = null } = {}) {
  const { width: w, height: h } = SHARE_PAGE;
  const pad = 56;
  const col = COL(w, pad);
  // the statement as lines: opening, then each month's band and entries, then the total
  const lines = [{ t: 'open', label: 'Opening balance', date: st.from, balance: st.opening, h: H.open }];
  let z = 0;
  for (const m of st.months) {
    lines.push({ t: 'month', m, h: H.month });
    for (const e of statementLines(m.entries)) lines.push({ t: 'row', e, zebra: z++ % 2 === 1, h: H.row });
  }
  const t = st.totals;
  lines.push({ t: 'total', label: 'Closing balance', qty: t.qty, debit: t.billed, credit: t.received + t.tds + t.shortage, balance: st.closing, h: H.total });
  // what makes up the closing: per PO, then the unpaid bills
  if (pos && pos.rows.length) {
    lines.push({ t: 'pohead', total: pos.total, count: pos.rows.filter((r) => r.kind === 'po').length, h: 84 });
    pos.rows.forEach((r, i) => lines.push({ t: 'po', r, zebra: i % 2 === 1, h: PO_H }));
  }
  if (pending && pending.length) {
    const { rows, more } = pendingList(pending);
    lines.push({ t: 'pendhead', total: pending.reduce((a, d) => a + d.pending, 0), count: pending.length, h: 84 });
    rows.forEach((d, i) => lines.push({ t: 'pend', d, zebra: i % 2 === 1, h: PEND_H }));
    if (more) lines.push({ t: 'pendnote', label: `+ ${more.n} more bills, ${dMon(more.from)} – ${dMon(more.to)}`, amount: more.amount, h: 52 });
    if (advance > 0.5) lines.push({ t: 'pendnote', label: 'Less: advance not yet set against a bill', amount: -advance, h: 52 });
  }

  // page 1's head: brand, name, balance, tiles, products, companies
  const bl = balanceLabel(st.closing);
  const kind = tag || (st.kind === 'bulk' ? 'BULK LEDGER' : 'LEDGER');
  const head1 = (pageNo, pages) => {
    let y = 48;
    let out = brandRow(w, pad, y, title, asOn, images);
    y += 172;
    out += pill(pad, y, kind, C.amber);
    out += T(pad, y + 86, st.name, { size: 46, weight: 800, max: w - 2 * pad, spacing: -0.5 });
    out += T(pad, y + 128, `${dMonY(st.from)} – ${dMonY(st.to)}  ·  ${t.bills} bill${t.bills === 1 ? '' : 's'}  ·  ${t.payments} payment${t.payments === 1 ? '' : 's'}`, { size: 20, fill: C.muted, max: w - 2 * pad });
    y += 160;
    out += hero(pad, y, w - 2 * pad, 186, bl.label, bl.amount, [
      ['BALANCE', drCr(st.closing)],
      st.lastPayment ? ['LAST PAYMENT', `${rupees(st.lastPayment.amount)} · ${dMon(st.lastPayment.date)}${st.lastPayment.count > 1 ? ` · ${st.lastPayment.count} payments` : ''}`] : ['LAST PAYMENT', '—'],
    ]);
    y += 210;
    const deductions = t.tds + t.shortage;
    out += tiles(pad, y, w - 2 * pad, [
      { label: 'Opening', value: drCr(st.opening), sub: `on ${dMon(st.from)}`, color: C.faint },
      { label: 'Billed', value: rupees(t.billed), sub: t.qty ? `${qtyText(t.qty)} · ${t.bills} bill${t.bills === 1 ? '' : 's'}` : `${t.bills} bill${t.bills === 1 ? '' : 's'}`, color: C.HSD },
      { label: 'Received', value: rupees(t.received), sub: `${t.payments} payment${t.payments === 1 ? '' : 's'}`, color: C.good },
      deductions
        ? { label: 'TDS & shortage', value: rupees(deductions), sub: `TDS ${rupees(t.tds)} · short ${rupees(t.shortage)}`, color: C.warn }
        : { label: 'Closing', value: drCr(st.closing), sub: `on ${dMon(st.to)}`, color: C.amber },
    ]);
    y += 156;
    const pl = productLine(pad, y, st.products);
    if (pl) { out += pl; y += 64; }
    if (st.companies) {
      const cb = companiesBlock(pad, y, w - 2 * pad, st.companies);
      out += cb.svg;
      y += cb.height + 16;
    }
    return { svg: out, y };
  };
  const headN = (pageNo, pages) => {
    const y = 48;
    let out = logoTile(pad, y, 64, 16, images);
    out += T(pad + 84, y + 28, st.name, { size: 26, weight: 800, max: w - 2 * pad - 420 });
    out += T(pad + 84, y + 56, `${title} · ${dMonY(st.from)} – ${dMonY(st.to)}`, { size: 17, fill: C.muted, max: w - 2 * pad - 420 });
    out += T(w - pad, y + 28, `Page ${pageNo} of ${pages}`, { size: 17, weight: 700, fill: C.muted, anchor: 'end' });
    out += T(w - pad, y + 56, `Balance ${drCr(st.closing)}`, { size: 17, fill: C.muted, anchor: 'end' });
    out += R(pad, y + 86, w - 2 * pad, 1.5, { opacity: 0.1 });
    return { svg: out, y: y + 110 };
  };
  const bottom = h - 96;

  // lay the lines out page by page (a month band never ends a page)
  const first = head1(1, 1).y + H.head;
  const nextTop = headN(2, 2).y + H.head;
  const pagesLines = [];
  let cur = [];
  let y = first;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const needs = l.h + ((l.t === 'month' || l.t === 'pendhead' || l.t === 'pohead') && lines[i + 1] ? lines[i + 1].h : 0);
    if (y + needs > bottom && cur.length) {
      pagesLines.push(cur);
      cur = [];
      y = nextTop;
    }
    cur.push(l);
    y += l.h;
  }
  pagesLines.push(cur);

  const pages = pagesLines.length;
  return pagesLines.map((pl, i) => {
    const head = i === 0 ? head1(1, pages) : headN(i + 1, pages);
    let yy = head.y;
    let body = '';
    if (pl.some((l) => !l.t.startsWith('pend') && !l.t.startsWith('po'))) {   // a page of PO / pending rows only has no statement header
      body += tableHead(pad, yy, w - 2 * pad, col);
      yy += H.head;
    }
    for (const l of pl) { body += line(l, pad, yy, w - 2 * pad, col); yy += l.h; }
    const foot = `${R(pad, h - 78, w - 2 * pad, 1.5, { opacity: 0.1 })}
${T(pad, h - 40, 'Vriddhi Fuels  ·  computer-generated statement  ·  balances: Dr = due from you, Cr = advance', { size: 15, fill: C.faint, max: w - 2 * pad - 180 })}
${T(w - pad, h - 40, `Page ${i + 1} of ${pages}`, { size: 15, weight: 700, fill: C.faint, anchor: 'end' })}`;
    return `<svg lang="en" xml:lang="en" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${defs(fontCss)}${backdrop(w, h)}${head.svg}${body}${foot}</svg>`;
  });
}

// A bulk customer's lifting pace: this month from the 1st to today against
// last month from the 1st to the same date — litres only.
function paceBlock(x, y, w, pace) {
  const mon = (iso) => `${MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
  const span = (r) => `${Number(r.from.slice(8, 10))}–${Number(r.to.slice(8, 10))} ${MON[Number(r.to.slice(5, 7)) - 1]}`;
  const max = Math.max(1, pace.cur.qty, pace.prev.qty);
  const h = 236;
  let out = `${R(x, y, w, h, { rx: 22, opacity: 0.05, stroke: '#fff', strokeOpacity: 0.1 })}
${T(x + 28, y + 42, 'LIFTING PACE', { size: 16, weight: 700, fill: C.muted, spacing: 2 })}
${T(x + 28 + textWidth('LIFTING PACE', 16, 700) + 30, y + 42, `1st to the ${ordinal(pace.day)} of the month · litres`, { size: 16, fill: C.faint })}`;
  let tag;
  let tagColor;
  if (pace.change == null) { tag = pace.cur.qty ? 'none last month' : ''; tagColor = C.muted; } else {
    const pct = Math.round(Math.abs(pace.change) * 100);
    if (pct === 0) { tag = 'same pace'; tagColor = C.muted; } else if (pace.change > 0) { tag = `▲ ${pct}% more`; tagColor = C.good; } else { tag = `▼ ${pct}% less`; tagColor = C.bad; }
  }
  if (tag) out += T(x + w - 28, y + 42, tag, { size: 22, weight: 800, anchor: 'end', fill: tagColor });
  const barX = x + 260;
  const barW = w - 260 - 260;
  [[pace.cur, mon(pace.cur.from), C.amber, true], [pace.prev, mon(pace.prev.from), C.muted, false]].forEach(([r, label, color, now], i) => {
    const yy = y + 102 + i * 72;
    out += `${T(x + 28, yy, label, { size: 22, weight: now ? 800 : 700, fill: now ? C.ink : C.muted })}
${T(x + 28, yy + 26, span(r), { size: 15, fill: C.faint })}
${R(barX, yy - 12, barW, 12, { rx: 6, opacity: 0.08 })}${r.qty ? R(barX, yy - 12, Math.max(6, barW * (r.qty / max)), 12, { rx: 6, fill: color, opacity: now ? 0.95 : 0.6 }) : ''}
${T(x + w - 28, yy, qtyText(r.qty) || '0 L', { size: now ? 26 : 22, weight: 800, anchor: 'end', fill: now ? C.ink : C.muted })}`;
  });
  return { svg: out, height: h };
}
const ordinal = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')}`;

// ---- one customer's outstanding card -------------------------------------------------
// card: { name, kind: 'bulk'|'retail', balance, asOn, since, billed, received,
//         deductions, qty, bills, payments, lastPayment {date, amount, count} (that
//         day's total), recentPayments (ledger-view paymentDays()), lastBill,
//         companies (ledger-view companyWise() or null) }
export function outstandingCardSvg(card, { images = {}, fontCss = '' } = {}) {
  const w = CARD_WIDTH;
  const pad = 56;
  let y = 48;
  let out = brandRow(w, pad, y, 'Outstanding statement', card.asOn, images);
  y += 172;
  out += pill(pad, y, card.kind === 'bulk' ? 'BULK ACCOUNT' : 'ACCOUNT', C.amber);
  out += T(pad, y + 86, card.name, { size: 44, weight: 800, max: w - 2 * pad, spacing: -0.5 });
  y += 120;
  if (card.note) {
    out += T(pad, y + 6, card.note, { size: 20, fill: C.muted, max: w - 2 * pad });
    y += 34;
  }
  const bl = balanceLabel(card.balance);
  out += hero(pad, y, w - 2 * pad, 200, `${bl.label} AS ON ${dMonY(card.asOn).toUpperCase()}`, bl.amount, []);
  y += 228;
  const facts = [];
  if (card.since) facts.push(['Period', `${dMonY(card.since)} – ${dMonY(card.asOn)}`]);
  if (card.opening != null && Math.round(card.opening)) facts.push(['Opening balance', drCr(card.opening)]);
  if (card.billed != null) facts.push(['Billed', `${rupees(card.billed)}${card.qty ? `  ·  ${qtyText(card.qty)}` : ''}`]);
  if (card.received != null) facts.push(['Received', rupees(card.received)]);
  if (card.deductions) facts.push(['TDS & shortage', rupees(card.deductions)]);
  // retail: the part of the balance owed from before this month
  if (card.pendingBefore) {
    const p = card.pendingBefore;
    const label = p.before.endsWith('-01') ? 'Pending from previous months' : `Pending from before ${dMon(p.before)}`;
    facts.push([label, p.amount ? rupees(p.amount) : 'Cleared', p.amount ? C.warn : C.good]);
  }
  if (card.lastPayment) facts.push(['Last payment', lastPaymentText(card.lastPayment)]);
  if (card.lastBill) facts.push(['Last bill', dMonY(card.lastBill)]);
  if (facts.length) {
    const fh = facts.length * 54 + 22;
    out += R(pad, y, w - 2 * pad, fh, { rx: 22, opacity: 0.05, stroke: '#fff', strokeOpacity: 0.1 });
    facts.forEach(([k, v, color], i) => {
      const yy = y + 46 + i * 54;
      out += `${T(pad + 28, yy, k, { size: 19, fill: color ? C.ink : C.muted, weight: color ? 700 : 400 })}${T(w - pad - 28, yy, v, { size: color ? 23 : 21, weight: color ? 800 : 700, anchor: 'end', max: w - 2 * pad - 340, fill: color || C.ink })}`;
      if (i < facts.length - 1) out += R(pad + 28, yy + 20, w - 2 * pad - 56, 1, { opacity: 0.07 });
    });
    y += fh + 30;
  }
  if (card.pace && (card.pace.cur.qty || card.pace.prev.qty)) {
    const pb = paceBlock(pad, y, w - 2 * pad, card.pace);
    out += pb.svg;
    y += pb.height + 30;
  }
  if (card.companies) {
    const cb = companiesBlock(pad, y, w - 2 * pad, card.companies);
    out += cb.svg;
    y += cb.height + 20;
  }
  if (card.units) {
    const cb = companiesBlock(pad, y, w - 2 * pad, card.units);
    out += cb.svg;
    y += cb.height + 20;
  }
  if (card.pos && card.pos.rows.length) {
    const pb = poBlock(pad, y, w - 2 * pad, card.pos);
    out += pb.svg;
    y += pb.height + 10;
  }
  if (card.pending && card.pending.length) {
    const pb = pendingBlock(pad, y, w - 2 * pad, card.pending, card.advance || 0);
    out += pb.svg;
    y += pb.height + 10;
  }
  // how money came in lately: at the bottom, after what's still owed
  if (card.recentPayments && card.recentPayments.length) {
    const rb = paymentsBlock(pad, y + 10, w - 2 * pad, card.recentPayments, card.name);
    out += rb.svg;
    y += rb.height + 20;
  }
  y += 16;
  out += `${R(pad, y, w - 2 * pad, 1.5, { opacity: 0.1 })}${T(pad, y + 40, 'Vriddhi Fuels  ·  thank you for your business', { size: 16, fill: C.faint })}${T(w - pad, y + 40, 'Dr = due  ·  Cr = advance', { size: 16, fill: C.faint, anchor: 'end' })}`;
  const h = y + 72;
  return { svg: `<svg lang="en" xml:lang="en" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${defs(fontCss)}${backdrop(w, h)}${out}</svg>`, size: { width: w, height: h } };
}

// ---- a bulk customer's litres by billing price ------------------------------------------
// res: qty-rate.js qtyByRate() (or qtyPick() of it); only what's needed: the
// total litres, and each product's litres at each price — no bills, no amounts.
export function qtyByRateSvg(res, { name, period, unit = '', asOn, images = {}, fontCss = '' } = {}) {
  const w = CARD_WIDTH;
  const pad = 56;
  let y = 48;
  let out = brandRow(w, pad, y, 'Quantity by billing price', asOn, images);
  y += 172;
  out += pill(pad, y, 'BULK ACCOUNT', C.amber);
  out += T(pad, y + 86, name, { size: 44, weight: 800, max: w - 2 * pad, spacing: -0.5 });
  y += 120;
  const sub = [unit, period].filter(Boolean).join('  ·  ');
  if (sub) {
    out += T(pad, y + 6, sub, { size: 22, fill: C.muted, max: w - 2 * pad });
    y += 40;
  }
  out += hero(pad, y, w - 2 * pad, 200, 'TOTAL QUANTITY', qtyText(res.qty) || '0 L', []);
  y += 232;
  const bw = w - 2 * pad;
  for (const p of res.products) {
    const color = C[p.product] || C.OTHER;
    const rows = p.rates.length;
    const bh = 96 + rows * 66 + 14;
    out += `${R(pad, y, bw, bh, { rx: 22, opacity: 0.05, stroke: '#fff', strokeOpacity: 0.1 })}${R(pad, y + 24, 6, 50, { rx: 3, fill: color })}
${T(pad + 30, y + 50, (PRODUCT[p.product] || p.product).toUpperCase(), { size: 24, weight: 800, spacing: 1.5 })}
${T(pad + 30, y + 78, `${rows} price${rows === 1 ? '' : 's'}`, { size: 16, fill: C.muted })}
${T(w - pad - 28, y + 60, qtyText(p.qty), { size: 30, weight: 800, anchor: 'end', fill: color })}
${R(pad + 28, y + 96, bw - 56, 1.5, { opacity: 0.1 })}`;
    let yy = y + 96;
    const barX = pad + 300;
    const barW = bw - 300 - 360;
    for (const r of p.rates) {
      out += `${T(pad + 30, yy + 43, `₹${r.rate.toFixed(2)}`, { size: 28, weight: 800 })}${T(pad + 30 + textWidth(`₹${r.rate.toFixed(2)}`, 28, 800) * 0.92 + 4, yy + 43, '/L', { size: 18, fill: C.muted })}
${R(barX, yy + 30, barW, 8, { rx: 4, opacity: 0.08 })}${R(barX, yy + 30, Math.max(4, barW * r.share), 8, { rx: 4, fill: color, opacity: 0.9 })}
${T(barX + barW + 18, yy + 41, `${(r.share * 100).toFixed(r.share < 0.1 ? 1 : 0)}%`, { size: 16, weight: 700, fill: C.muted })}
${T(w - pad - 28, yy + 43, qtyText(r.qty), { size: 26, weight: 700, anchor: 'end' })}`;
      yy += 66;
    }
    y += bh + 24;
  }
  y += 8;
  out += `${R(pad, y, w - 2 * pad, 1.5, { opacity: 0.1 })}${T(pad, y + 40, 'Vriddhi Fuels  ·  litres billed at each price', { size: 16, fill: C.faint })}`;
  const h = y + 72;
  return { svg: `<svg lang="en" xml:lang="en" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${defs(fontCss)}${backdrop(w, h)}${out}</svg>`, size: { width: w, height: h } };
}

// ---- everyone's outstanding ------------------------------------------------------------
// list: [{name, kind, balance}] (largest first); total; asOn; label (All / Retail / Bulk);
// advance: what customers have paid ahead (positive) — the hero then shows
// the net outstanding (due less advances), with both beside it
export function outstandingListSvg({ list, total, asOn, label = '', advance = 0 }, { images = {}, fontCss = '' } = {}) {
  const w = CARD_WIDTH;
  const pad = 56;
  let y = 48;
  let out = brandRow(w, pad, y, `Outstanding today${label ? ` · ${label}` : ''}`, asOn, images);
  y += 172;
  const adv = Math.round(Number(advance) || 0);
  out += adv > 0
    ? hero(pad, y, w - 2 * pad, 200, 'NET OUTSTANDING · AFTER ADVANCES', rupees(total - adv), [[`DUE · ${list.length} CUSTOMER${list.length === 1 ? '' : 'S'}`, rupees(total)], ['LESS PAID IN ADVANCE', `− ${rupees(adv)}`]])
    : hero(pad, y, w - 2 * pad, 180, `TOTAL OUTSTANDING · ${list.length} CUSTOMER${list.length === 1 ? '' : 'S'}`, rupees(total), []);
  y += adv > 0 ? 230 : 210;
  const max = Math.max(1, ...list.map((o) => o.balance));
  list.forEach((o, i) => {
    out += `${i % 2 ? R(pad, y, w - 2 * pad, 64, { rx: 14, opacity: 0.035 }) : ''}
${T(pad + 20, y + 40, String(i + 1), { size: 18, weight: 700, fill: C.faint })}
${T(pad + 70, y + 32, o.name, { size: 20, weight: 700, max: w - 2 * pad - 420 })}
${T(pad + 70, y + 54, o.kind === 'bulk' ? 'Bulk' : 'Retail', { size: 14, weight: 700, fill: o.kind === 'bulk' ? '#9085e9' : C.muted, spacing: 1 })}
${R(w - pad - 330, y + 38, 120, 6, { rx: 3, opacity: 0.08 })}${R(w - pad - 330, y + 38, Math.max(3, 120 * (o.balance / max)), 6, { rx: 3, fill: C.warn, opacity: 0.85 })}
${T(w - pad - 20, y + 42, rupees(o.balance), { size: 22, weight: 800, anchor: 'end' })}`;
    y += 64;
  });
  y += 24;
  out += `${R(pad, y, w - 2 * pad, 1.5, { opacity: 0.1 })}${T(pad, y + 40, 'Vriddhi Fuels  ·  ledger customers as on their sheet, bulk groups as on their Bulk sheet', { size: 15, fill: C.faint, max: w - 2 * pad })}`;
  const h = y + 72;
  return { svg: `<svg lang="en" xml:lang="en" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${defs(fontCss)}${backdrop(w, h)}${out}</svg>`, size: { width: w, height: h } };
}

// ---- everyone's lifting pace (Home → Lifting pace → Share) -----------------------------------
// pace: dash.js liftingPaces() (list already filtered and in the order shown);
// label: All / Bulk / Retail; sortLabel: how it is ordered. Litres only.
export function paceListSvg({ pace, label = '', sortLabel = '', asOn }, { images = {}, fontCss = '' } = {}) {
  const w = CARD_WIDTH;
  const pad = 56;
  const span = (r) => `${Number(r.from.slice(8, 10))}–${Number(r.to.slice(8, 10))} ${MON[Number(r.to.slice(5, 7)) - 1]}`;
  const change = (cur, prev) => {
    if (!prev) return cur ? { text: 'none last month', fill: C.muted } : { text: '', fill: C.muted };
    const pc = Math.round(((cur - prev) / prev) * 100);
    if (!pc) return { text: 'same pace', fill: C.muted };
    return pc > 0 ? { text: `▲ ${pc}%`, fill: C.good } : { text: `▼ ${Math.abs(pc)}%`, fill: C.bad };
  };
  const list = pace.list;
  const tot = list.reduce((a, e) => ({ cur: a.cur + e.cur, prev: a.prev + e.prev }), { cur: 0, prev: 0 });
  let y = 48;
  let out = brandRow(w, pad, y, `Lifting pace${label ? ` · ${label}` : ''}`, asOn, images);
  y += 172;
  const tc = change(tot.cur, tot.prev);
  out += hero(pad, y, w - 2 * pad, 200, `THIS MONTH · ${span(pace.cur).toUpperCase()} · ${list.length} CUSTOMER${list.length === 1 ? '' : 'S'}`,
    qtyText(tot.cur) || '0 L', [[`LAST MONTH · ${span(pace.prev).toUpperCase()}`, qtyText(tot.prev) || '0 L'], ['CHANGE', tc.text || '—']]);
  y += 228;
  out += T(pad, y + 6, `Litres, ${span(pace.cur)} against ${span(pace.prev)}${sortLabel ? `  ·  ${sortLabel}` : ''}`, { size: 18, fill: C.muted, max: w - 2 * pad });
  y += 30;
  const max = Math.max(1, ...list.map((e) => Math.max(e.cur, e.prev)));
  const rowH = 84;
  const barX = pad + 70;
  const barW = w - 2 * pad - 70 - 330;
  list.forEach((e, i) => {
    const c = change(e.cur, e.prev);
    const diff = Math.round((e.cur - e.prev) * 100) / 100;
    const tag = e.kind === 'bulk' ? 'BULK' : 'RETAIL';
    const name = fit(e.name, barW + 10 - textWidth(tag, 13, 700) - 24, 20, 700);
    out += `${i % 2 ? R(pad, y, w - 2 * pad, rowH, { rx: 14, opacity: 0.035 }) : ''}
${T(pad + 20, y + 36, String(i + 1), { size: 18, weight: 700, fill: C.faint })}
<text x="${barX}" y="${y + 30}" font-size="20" font-weight="700" fill="${C.ink}">${esc(name)}<tspan dx="12" dy="-1" font-size="13" fill="${e.kind === 'bulk' ? '#9085e9' : C.muted}" letter-spacing="1">${tag}</tspan></text>
${R(barX, y + 44, barW, 7, { rx: 3.5, opacity: 0.06 })}${e.cur ? R(barX, y + 44, Math.max(4, barW * (e.cur / max)), 7, { rx: 3.5, fill: C.amber, opacity: 0.95 }) : ''}
${R(barX, y + 56, barW, 7, { rx: 3.5, opacity: 0.06 })}${e.prev ? R(barX, y + 56, Math.max(4, barW * (e.prev / max)), 7, { rx: 3.5, fill: '#fff', opacity: 0.3 }) : ''}
${T(w - pad - 20, y + 32, qtyText(e.cur) || '0 L', { size: 22, weight: 800, anchor: 'end' })}
${T(w - pad - 20, y + 54, `vs ${qtyText(e.prev) || '0 L'}  ·  ${diff > 0 ? '+' : diff < 0 ? '−' : ''}${qtyText(Math.abs(diff)) || '0 L'}`, { size: 14, fill: C.muted, anchor: 'end' })}
${T(w - pad - 20, y + 75, c.text, { size: 15, weight: 800, anchor: 'end', fill: c.fill })}`;
    y += rowH;
  });
  y += 24;
  out += `${R(pad, y, w - 2 * pad, 1.5, { opacity: 0.1 })}${T(pad, y + 40, 'Vriddhi Fuels  ·  HSD, MS and XtraGreen billed  ·  orange this month, grey last month', { size: 15, fill: C.faint, max: w - 2 * pad })}`;
  const h = y + 72;
  return { svg: `<svg lang="en" xml:lang="en" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${defs(fontCss)}${backdrop(w, h)}${out}</svg>`, size: { width: w, height: h } };
}

// a statement cut to one month: that month's entries, its opening and closing
export function monthSlice(st, ym) {
  const m = st.months.find((x) => x.month === ym);
  if (!m) return st;
  const entries = m.entries;
  const t = { billed: m.billed, qty: m.qty, received: m.received, tds: 0, shortage: 0, bills: m.bills, payments: m.payments };
  const products = Object.fromEntries(['HSD', 'MS', 'XG', 'OTHER'].map((p) => [p, { qty: 0, amount: 0, bills: 0 }]));
  for (const e of entries) {
    t.tds += e.tds; t.shortage += e.shortage;
    if (e.type === 'bill' && e.debit) { const p = products[e.product] || products.OTHER; p.qty += e.qty; p.amount += e.debit; p.bills += 1; }
  }
  const days = paymentDays(entries);
  const lastPayment = days.length ? { date: days[0].date, amount: days[0].amount, count: days[0].count } : null;
  const end = `${ym}-${String(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`;
  // a month's activity, not an outstanding: no company-wise split
  return {
    ...st, from: `${ym}-01`, to: st.to < end ? st.to : end,
    opening: m.opening, closing: m.closing, months: [m], entries, totals: t, products, lastPayment, recentPayments: days.slice(0, 3), companies: null,
  };
}
