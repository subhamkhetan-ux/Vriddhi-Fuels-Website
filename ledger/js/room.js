// Room in the workbook: Master Ledger's formulas read its tables through
// fixed ranges ('HSD Sale'!$A$2:$A$11001, a bulk sheet's $A$6:$A$355, a PO
// list's $T$5:$T$54 …). Rows past the end of a range are simply not seen by
// those formulas — no error — so the ledgers quietly stop adding up (MS Sale
// passed row 1000 and HSD Sale neared row 7000 in December 2026). On every
// upload the app compares how far each table's data reaches with the formula
// ranges that read it, estimates the days left from the last 30 days' rows,
// and says exactly what to replace in Excel.
//
//   tableRoom(wb) -> [{sheet, last, end, left, sheets, formulas, perDay, daysLeft,
//                      level: 'over'|'soon'|'ok', newEnd, find, replace, shared}]
//   tightest first; one entry per table (the range that runs out first).

const MIN_SPAN = 20;                  // shorter ranges are lookups, not tables
const SOON_DAYS = 45;                 // warn this many days ahead
const GAP = 5;                        // a table's rows may skip up to this many blanks
// A range whose end row is locked ($11001). A running range ($A$6:$A25)
// moves down as it is filled down, so it never runs out.
const REF = /(?:(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))!)?\$?([A-Z]{1,3})\$?(\d+):\$?([A-Z]{1,3})\$(\d+)(?![\d(])/g;

const colNum = (s) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const colName = (n) => (n >= 26 ? colName(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26));
const isDateSerial = (v) => typeof v === 'number' && v > 36000 && v < 73000;   // 1998 – 2099

// Each column's values by row. Empty: nothing, "", or the 0 / FALSE a formula
// shows on a row that isn't used yet.
function columnsOf(ws) {
  const cells = new Map();
  for (const k of Object.keys(ws)) {
    if (k[0] === '!') continue;
    const c = ws[k];
    if (c == null || c.v == null || c.v === '' || c.v === 0 || c.v === false) continue;
    const m = /^([A-Z]+)(\d+)$/.exec(k);
    if (!m) continue;
    const col = colNum(m[1]);
    if (!cells.has(col)) cells.set(col, new Map());
    cells.get(col).set(Number(m[2]), c.v);
  }
  return cells;
}

// The last row of the table that starts at `start` in these columns: its rows
// run on while no more than GAP rows in a row are blank (another block lower
// down the same columns isn't part of it). It may run past the range's end.
function tableEnd(cols, cells, start) {
  const filled = new Set();
  for (const c of cols) for (const r of (cells.get(c) || new Map()).keys()) if (r >= start) filled.add(r);
  if (!filled.size) return 0;
  let last = 0;
  for (let r = start, blank = 0; blank <= GAP; r++) {
    if (filled.has(r)) { last = r; blank = 0; } else if (last || r - start > GAP) blank += 1;
  }
  return last;
}

// Rows a day over (up to) the 30 days up to the table's latest date, from the first
// of its columns that holds dates (null when none does)
function pace(cols, cells, first, last) {
  for (const col of cols) {
    const byRow = cells.get(col);
    if (!byRow) continue;
    const dates = [];
    let filled = 0;
    for (const [row, v] of byRow) {
      if (row < first || row > last) continue;
      filled += 1;
      if (isDateSerial(v)) dates.push(v);
    }
    if (!filled || dates.length < Math.max(5, filled * 0.8)) continue;
    const top = Math.max(...dates);
    const recent = dates.filter((d) => d > top - 30);
    // over 30 days — or the table's whole life when it is younger than that
    // (not just the span of the recent rows: one PO last week isn't 1 a day)
    return recent.length / Math.min(30, top - Math.min(...dates) + 1);
  }
  return null;
}

// The end row to suggest: a year more at today's pace and at least half as
// much room again, rounded up (to 1,000 / 500 / 50 rows by the table's size)
function roomyEnd(end, last, perDay) {
  const want = Math.max(end * 1.5, last + 365 * (perDay || 0), last + 50);
  const step = end >= 10000 ? 1000 : end >= 1000 ? 500 : 50;
  return Math.ceil(want / step) * step;
}

// What to type in Excel's Find. "$7000" is safe only if every place it
// appears in any formula is the locked end of a range: not a single cell
// (=X!$C$7000), not a range's start ($A$7000:$A$9000), not part of a longer
// number ($70001) — Replace All would change those too. Failing that, each
// column's own "$A$7000"; null when even that isn't safe (edit by hand).
function findText(formulas, end, cols) {
  const safe = (t) => formulas.every((f) => {
    let n = 0;
    for (let i = f.indexOf(t); i >= 0; i = f.indexOf(t, i + 1)) if (!/\d/.test(f[i + t.length] || '')) n += 1;
    if (!n) return true;
    let ends = 0;
    for (const m of f.matchAll(REF)) if (m[0].endsWith(t)) ends += 1;
    return n === ends;
  });
  const plain = `$${end}`;
  if (safe(plain)) return [plain];
  const each = cols.map((c) => `$${colName(c)}$${end}`);
  return each.every(safe) ? each : null;
}

export function tableRoom(wb) {
  const names = wb.SheetNames.filter((n) => wb.Sheets[n]);
  const byName = new Map(names.map((n) => [n.toLowerCase(), n]));
  const ranges = new Map();      // table sheet -> end row -> {cols, sheets, formulas, start}
  const ends = new Map();        // end row -> the tables whose ranges end there
  const formulas = [];
  for (const n of names) {
    const ws = wb.Sheets[n];
    for (const k of Object.keys(ws)) {
      const f = k[0] !== '!' && ws[k] && ws[k].f;
      if (!f) continue;
      formulas.push(f);
      for (const m of f.matchAll(REF)) {
        const named = m[1] != null ? m[1].replace(/''/g, "'") : m[2];
        const target = named ? byName.get(named.toLowerCase()) : n;
        if (!target) continue;                       // another workbook, a name …
        const start = Number(m[4]);
        const end = Number(m[6]);
        if (end - start + 1 < MIN_SPAN) continue;
        if (!ranges.has(target)) ranges.set(target, new Map());
        const byEnd = ranges.get(target);
        if (!byEnd.has(end)) byEnd.set(end, { cols: new Set(), sheets: new Set(), formulas: 0, start });
        const g = byEnd.get(end);
        for (let c = colNum(m[3]); c <= colNum(m[5]); c++) g.cols.add(c);
        g.sheets.add(n);
        g.formulas += 1;
        g.start = Math.min(g.start, start);
        if (!ends.has(end)) ends.set(end, new Set());
        ends.get(end).add(target);
      }
    }
  }

  const out = [];
  for (const [sheet, byEnd] of ranges) {
    const cells = columnsOf(wb.Sheets[sheet]);
    let worst = null;
    for (const [end, g] of byEnd) {
      const cols = [...g.cols].sort((a, b) => a - b);
      const last = tableEnd(cols, cells, g.start);
      if (!last) continue;                            // nothing in it yet
      const left = end - last;
      const perDay = pace(cols, cells, g.start, last);
      const daysLeft = perDay ? Math.floor(Math.max(0, left) / perDay) : null;
      const level = left <= 0 ? 'over'
        : (daysLeft != null ? daysLeft < SOON_DAYS : left < Math.max(5, (end - g.start + 1) * 0.1)) ? 'soon' : 'ok';
      const e = {
        sheet, last, end, left, sheets: g.sheets.size, formulas: g.formulas,
        perDay: perDay == null ? null : Math.round(perDay * 10) / 10, daysLeft, level,
        newEnd: roomyEnd(end, last, perDay), cols,
      };
      if (!worst || e.left < worst.left) worst = e;
    }
    if (!worst) continue;
    const find = findText(formulas, worst.end, worst.cols);
    // where the table sits on its sheet ("T–AH": a bulk sheet's PO list, not its ledger)
    worst.columns = worst.cols.length > 1 ? `${colName(worst.cols[0])}–${colName(worst.cols[worst.cols.length - 1])}` : colName(worst.cols[0]);
    delete worst.cols;
    out.push({
      ...worst, find,
      replace: find && find.map((t) => `${t.slice(0, t.length - String(worst.end).length)}${worst.newEnd}`),
      // other tables whose ranges end on the same row: the same Find lengthens them too
      shared: [...ends.get(worst.end)].filter((t) => t !== sheet),
    });
  }
  const rank = { over: 0, soon: 1, ok: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level] || (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || a.left - b.left);
}

// The fix, in words: what to type in Excel's Find and Replace
export function roomFix(r) {
  const n = (x) => x.toLocaleString('en-IN');
  if (!r.find) return `Lengthen those ranges by hand: a Find for row ${n(r.end)} would change other numbers too.`;
  return `In Excel: Ctrl+H, ${r.find.map((t, i) => `Find ${t}, Replace with ${r.replace[i]}`).join('; then ')} — Within: Workbook, Look in: Formulas, Replace All.`
    + (r.shared.length ? ` This lengthens ${r.shared.join(', ')} too (their ranges also end at row ${n(r.end)}).` : '');
}

// The tables to warn about on Home, `days` days after the upload that measured
// them: rows keep coming in Excel between uploads, so each table's room is
// counted down at its own pace. Tightest first.
export function roomDue(room, days) {
  const out = [];
  for (const r of Array.isArray(room) ? room : []) {
    if (!r || !r.sheet || !(r.end > 0)) continue;
    const used = r.perDay ? Math.round(r.perDay * Math.max(0, days || 0)) : 0;
    const left = r.left - used;
    const daysLeft = r.perDay ? Math.floor(Math.max(0, left) / r.perDay) : null;
    const level = left <= 0 ? 'over' : (daysLeft != null ? daysLeft < SOON_DAYS : r.level !== 'ok') ? 'soon' : 'ok';
    if (level !== 'ok') out.push({ ...r, left, daysLeft, level, estimated: used > 0 });
  }
  return out.sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || a.left - b.left);
}

// "OMPL_Bulk (T–AH)": the sheet, and the columns when the table is one of
// several on it (a sale sheet's or Master Paid's whole width needs no columns)
export function roomName(r) {
  return r.sheets === 1 && r.columns && r.columns.includes('–') ? `${r.sheet} (${r.columns})` : r.sheet;
}

// One line for the upload's notes
export function roomNote(r) {
  const n = (x) => x.toLocaleString('en-IN');
  const head = `${roomName(r)}: data reaches row ${n(r.last)}; formulas on ${r.sheets === 1 ? 'the sheet itself' : `${r.sheets} sheets`} read it only to row ${n(r.end)}`;
  if (r.left < 0) return `${head} — ${n(-r.left)} row${r.left === -1 ? ' is' : 's are'} missing from Excel's totals now. ${roomFix(r)}`;
  if (r.left === 0) return `${head} — it is full: the next row will be missing from Excel's totals. ${roomFix(r)}`;
  const time = r.daysLeft != null ? `, about ${r.daysLeft} day${r.daysLeft === 1 ? '' : 's'} at ${r.perDay} a day` : '';
  return `${head} — ${n(r.left)} row${r.left === 1 ? '' : 's'} left${time}. ${roomFix(r)}`;
}
