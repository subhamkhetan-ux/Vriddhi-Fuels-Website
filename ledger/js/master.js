// "Upload Master Ledger": reads what the app needs out of Master Ledger.xlsm
// (opened in the browser with SheetJS — the file itself is never changed
// and never leaves the device except as the rows below).
//
//   HSD Sale / MS Sale / XG Sale / Other Sale   -> sales
//   Master Paid                                 -> payments
//   Outstanding (OutstandingTbl + monthly table) -> ledger names, opening balances
//   Customer GST                                -> GSTINs, group members
//   every *_Bulk sheet                          -> bulk ledgers, PO lists, and the
//                                                  Unit / PO / TDS / Shortage /
//                                                  Remarks typed against each row
//
// It also re-runs the PO rule on the workbook's own data and compares the
// answer with the POs Excel shows, so a mismatch is caught before import.

import { allocate, billOrder, poKey } from './po.js';
import { tableRoom, roomNote } from './room.js';
import {
  addr, billKey, cellDate, cellNumber, cellText, colIndex, normKey, sheetBounds,
} from './util.js';

const SALE_SHEETS = [
  { name: 'HSD Sale', product: 'HSD' },
  { name: 'MS Sale', product: 'MS' },
  { name: 'XG Sale', product: 'XG' },
];
const REQUIRED = ['HSD Sale', 'MS Sale', 'XG Sale', 'Master Paid'];
const OPTIONAL = ['Other Sale', 'Outstanding', 'Customer GST', 'Tanker Master', 'HSD Bill'];
const PRODUCT_OF = { DIESEL: 'HSD', PETROL: 'MS', XTRAGREEN: 'XG' };

// Which sheets to parse: the ones above, every *_Bulk sheet and the
// customer ledger sheets (for their statement title and bill address) —
// i.e. everything except the big summary / pivot sheets.
const SKIP = ['index', 'hsd daily', 'ms daily', 'hsd fy summary', 'ms fy summary', 'tds details', 'billing'];
export function sheetsToRead(names) {
  return names.filter((n) => !SKIP.includes(n.trim().toLowerCase()));
}

// Opens a file with SheetJS the way the app needs it: formulas and number
// formats kept, dates left as Excel serials, and (unless `all`) only the
// sheets extractMaster() reads.
export function readWorkbook(XLSX, data, { all = false } = {}) {
  const opts = { type: 'array', cellFormula: true, cellNF: true, cellText: false, cellDates: false };
  if (all) return XLSX.read(data, opts);
  const names = XLSX.read(data, { type: 'array', bookSheets: true }).SheetNames;
  // cellStyles brings column widths and row heights (the statements are
  // drawn with each ledger sheet's own geometry, like Excel prints them)
  return XLSX.read(data, { ...opts, cellStyles: true, sheets: sheetsToRead(names) });
}

// A ledger sheet's print geometry: column widths A:G and Q:X (Excel width
// units) and row heights in points (row 4 = the header, rows 5.. the
// ledger). Null when the file carries none (e.g. a CSV).
const DEFAULT_WIDTH = 8.43;
export function sheetLayout(ws) {
  const cols = ws['!cols'];
  const rows = ws['!rows'] || [];
  if (!Array.isArray(cols) || !cols.some((c) => c && c.width > 0)) return null;
  const width = (i) => {
    const c = cols[i];
    const w = c && !c.hidden ? Number(c.width ?? c.wch) : NaN;
    return Number.isFinite(w) && w > 0 ? Math.round(w * 100) / 100 : DEFAULT_WIDTH;
  };
  const hpt = (i) => {
    const h = rows[i] && !rows[i].hidden ? Number(rows[i].hpt) : NaN;
    return Number.isFinite(h) && h > 0 ? h : null;
  };
  const body = [];
  for (let i = 4; i < 125; i++) body.push(hpt(i));
  const known = body.filter((h) => h != null).sort((a, b) => a - b);
  const layout = {
    cols: [0, 1, 2, 3, 4, 5, 6].map(width),
    bill: [16, 17, 18, 19, 20, 21, 22, 23].map(width),
  };
  if (hpt(3)) layout.head = hpt(3);
  if (known.length) {
    layout.row = known[Math.floor(known.length / 2)];
    while (body.length && body[body.length - 1] == null) body.pop();
    if (body.some((h) => h != null && h !== layout.row)) layout.rows = body.map((h) => h ?? layout.row);
  }
  return layout;
}

// A *_Bulk sheet's column widths A:O (Excel width units), for drawing its
// ledger the same size as Excel. Null when the file carries none.
export function bulkLayout(ws) {
  const cols = ws['!cols'];
  if (!Array.isArray(cols) || !cols.some((c) => c && c.width > 0)) return null;
  return {
    cols: Array.from({ length: 15 }, (_, i) => {
      const c = cols[i];
      const w = c && !c.hidden ? Number(c.width ?? c.wch) : NaN;
      return Number.isFinite(w) && w > 0 ? Math.round(w * 100) / 100 : DEFAULT_WIDTH;
    }),
  };
}

function findSheet(wb, name) {
  const hit = wb.SheetNames.find((n) => n.trim().toLowerCase() === name.toLowerCase());
  return hit ? wb.Sheets[hit] : null;
}

const label = (v) => String(v ?? '').toLowerCase().replace(/[.:]/g, '').replace(/\s+/g, ' ').trim();
const text = (ws, r, c) => cellText(ws[addr(r, c)]);

function checkHeaders(ws, sheet, expected) {
  const bad = [];
  expected.forEach((names, c) => {
    if (!names) return;
    const got = text(ws, 0, c);
    if (!names.map(label).includes(label(got))) {
      bad.push(`${addr(0, c)} should say "${names[0]}" but says "${got}"`);
    }
  });
  if (bad.length) throw new Error(`The "${sheet}" sheet isn't laid out as expected (${bad.join('; ')}).`);
}

// ---- sale sheets -----------------------------------------------------------
function readSales(ws, spec, date1904, warn) {
  checkHeaders(ws, spec.name, [['Date'], ['Bill No.'], ['Vehicle'], ['Quantity'], ['RSP', 'Rate'],
    ['Amount'], ['Customer', 'Company']]);
  const { rows } = sheetBounds(ws);
  const out = [];
  let incomplete = 0;
  for (let r = 1; r < rows; r++) {
    const bill = text(ws, r, 1);
    if (!bill) continue;
    const date = cellDate(ws[addr(r, 0)], date1904);
    const customer = text(ws, r, 6);
    if (!date || !customer) {
      incomplete += 1;
      continue;
    }
    out.push({
      product: spec.product, bill_no: bill, sale_date: date, vehicle: text(ws, r, 2),
      qty: cellNumber(ws[addr(r, 3)]), rate: cellNumber(ws[addr(r, 4)]),
      amount: cellNumber(ws[addr(r, 5)]), customer, item: '', seq: r + 1,
    });
  }
  if (incomplete) warn(`${spec.name}: ${incomplete} row(s) with a bill number but no date or customer were left out.`);
  return out;
}

function readOtherSales(ws, date1904, warn) {
  checkHeaders(ws, 'Other Sale', [['Date'], ['Bill No.'], ['Product Name'], ['Amount'], ['Company', 'Customer']]);
  const { rows } = sheetBounds(ws);
  const out = [];
  let incomplete = 0;
  for (let r = 1; r < rows; r++) {
    const bill = text(ws, r, 1);
    if (!bill) continue;
    const date = cellDate(ws[addr(r, 0)], date1904);
    const customer = text(ws, r, 4);
    if (!date || !customer) {
      incomplete += 1;
      continue;
    }
    out.push({
      product: 'OTHER', bill_no: bill, sale_date: date, vehicle: '', qty: null, rate: null,
      amount: cellNumber(ws[addr(r, 3)]), customer, item: text(ws, r, 2), seq: r + 1,
    });
  }
  if (incomplete) warn(`Other Sale: ${incomplete} row(s) with a bill number but no date or company were left out.`);
  return out;
}

function readPayments(ws, date1904, warn) {
  checkHeaders(ws, 'Master Paid', [['Date'], ['Customer'], ['Amount Paid', 'Amount'], ['Payment Mode', 'Mode']]);
  const { rows } = sheetBounds(ws);
  const out = [];
  let incomplete = 0;
  for (let r = 1; r < rows; r++) {
    const dateCell = ws[addr(r, 0)];
    const customer = text(ws, r, 1);
    const amount = cellNumber(ws[addr(r, 2)]);
    const date = cellDate(dateCell, date1904);
    if (!date && !customer && amount == null) continue;
    if (!date || !customer || amount == null) {
      incomplete += 1;
      continue;
    }
    out.push({ pay_date: date, customer, amount, mode: text(ws, r, 3), seq: r + 1 });
  }
  if (incomplete) warn(`Master Paid: ${incomplete} row(s) missing a date, customer or amount were left out.`);
  return out;
}

// ---- Outstanding ------------------------------------------------------------
function monthStart(cell, date1904) {
  if (!cell || cell.t !== 'n' || !(cell.v >= 36526 && cell.v < 73051)) return null;
  const iso = cellDate(cell, date1904);
  return iso ? iso.slice(0, 8) + '01' : null;
}

function readOutstanding(ws, date1904, warn) {
  const { rows, cols } = sheetBounds(ws);
  const width = Math.min(cols, 80);
  const ledgers = [];
  let tbl = null;
  for (let r = 0; r < Math.min(rows, 15) && !tbl; r++) {
    for (let c = 0; c < width - 1; c++) {
      if (label(text(ws, r, c)) === 'customer' && label(text(ws, r, c + 1)) === 'ledger') {
        tbl = { r, c };
        break;
      }
    }
  }
  if (tbl) {
    for (let r = tbl.r + 1; r < rows; r++) {
      const name = text(ws, r, tbl.c);
      if (name) ledgers.push({ name, ledger: text(ws, r, tbl.c + 1) });
    }
  } else {
    warn('Outstanding: couldn\'t find the Customer / Ledger table, so ledger names weren\'t copied.');
  }

  // Monthly opening balances: a row of month dates with customer names in
  // the column to their left (Module5: names M4:M70, months N3:Y3).
  const opening = [];
  let head = null;
  for (let r = 0; r < Math.min(rows, 12) && !head; r++) {
    for (let c = 1; c < width; c++) {
      const run = [];
      for (let k = c; k < width; k++) {
        const iso = monthStart(ws[addr(r, k)], date1904);
        if (!iso) break;
        run.push({ c: k, iso });
      }
      if (run.length >= 2) {
        head = { r, c, run };
        break;
      }
    }
  }
  if (head) {
    for (let r = head.r + 1; r < rows; r++) {
      const name = text(ws, r, head.c - 1);
      if (!name) continue;
      for (const { c, iso } of head.run) {
        const amount = cellNumber(ws[addr(r, c)]);
        if (amount != null) opening.push({ customer: name, month: iso, amount });
      }
    }
  } else {
    warn('Outstanding: couldn\'t find the monthly opening-balance table.');
  }
  // the workbook's financial year starts with the table's first month
  return { ledgers, opening, fyFrom: head ? head.run[0].iso : null };
}

function readCustomerGst(ws) {
  const { rows } = sheetBounds(ws);
  const out = [];
  for (let r = 1; r < rows; r++) {
    const name = text(ws, r, 0);
    const gstin = text(ws, r, 1).replace(/^gstin\s*[:\-]?\s*/i, '').replace(/\s+/g, '');
    if (name) out.push({ name, gstin });
  }
  return out;
}

// Tanker Master (the Customers table): who gets a Daily Tanker Bill, with
// the address and payment lines printed on it.
function readTankerMaster(ws, warn) {
  const head = ['company', 'hsd', 'address 1', 'address 2', 'address 3', 'payment 1', 'payment 2', 'payment 3',
    'payment 4', 'payment 5', 'po label', 'po no', 'price tier'];
  const bad = head.filter((h, c) => label(text(ws, 0, c)) !== h);
  if (bad.length) {
    warn(`Tanker Master: columns A–M aren't the usual Company / HSD / Address / Payment / PO / Price Tier, so it wasn't copied.`);
    return [];
  }
  const { rows } = sheetBounds(ws);
  const out = [];
  for (let r = 1; r < rows; r++) {
    const company = text(ws, r, 0);
    if (!company) continue;
    out.push({
      company, hsd_rate: cellNumber(ws[addr(r, 1)]),
      address: [2, 3, 4].map((c) => text(ws, r, c)), payment: [5, 6, 7, 8, 9].map((c) => text(ws, r, c)),
      po_label: text(ws, r, 10), po_no: text(ws, r, 11), price_tier: text(ws, r, 12),
    });
  }
  return out;
}

// The HSD Bill sheet's heading (A1, D1, A2:A8), printed on every fuel slip.
function readSlipHeader(ws) {
  return {
    title: text(ws, 0, 0) || 'CREDIT MEMO',
    mobile: text(ws, 0, 3),
    lines: [1, 2, 3, 4, 5, 6, 7].map((r) => text(ws, r, 0)).filter(Boolean),
  };
}

// ---- *_Bulk sheets ------------------------------------------------------------
function findLabel(ws, want, maxRow, maxCol) {
  for (let r = 0; r < maxRow; r++) {
    for (let c = 0; c < maxCol; c++) {
      if (label(text(ws, r, c)) === want) return { r, c };
    }
  }
  return null;
}

const ROW_HEADERS = ['date', 'bill no', 'billing name', 'volume', 'price', 'amount', 'paid', 'tds',
  'shortage', 'balance', 'unit', 'product', 'po no', 'remarks'];
const SUMMARY_LABELS = { billed: 'total billed', paid: 'total paid', tds: 'total tds', shortage: 'total shortage', outstanding: 'outstanding' };

function readBulk(ws, code, gst, date1904, warn) {
  const { rows, cols } = sheetBounds(ws);
  const width = Math.min(cols, 120);
  const hdr = {};
  for (let c = 0; c < width; c++) {
    const l = label(text(ws, 4, c));
    if (ROW_HEADERS.includes(l) && hdr[l] == null) hdr[l] = c;
  }
  if (hdr.date == null || hdr.product == null) {
    warn(`${code}: row 5 doesn't have the usual Date / Product headings, so this sheet was skipped.`);
    return null;
  }

  const custAt = findLabel(ws, 'customer', 6, Math.min(width, 40));
  const groupAt = findLabel(ws, 'group', 6, Math.min(width, 40));
  const openAt = findLabel(ws, 'opening balance', 6, Math.min(width, 40));
  const customer = custAt ? text(ws, custAt.r, custAt.c + 1) : '';

  let opening = null;
  let periodFrom = null;
  if (openAt) {
    opening = cellNumber(ws[addr(openAt.r, openAt.c + 1)]);
    periodFrom = cellDate(ws[addr(openAt.r + 1, openAt.c + 1)], date1904);
  }
  if (!periodFrom) {
    const pf = findLabel(ws, 'period from', 6, Math.min(width, 40));
    if (pf) periodFrom = cellDate(ws[addr(pf.r, pf.c + 1)], date1904);
  }

  // The sheet's own Summary ("Total Billed" … "Outstanding", the figure to
  // the right; SMC's whole-sheet figures come before its per-unit ones) and
  // the group sheets' "Ledger check" (OK / ⚠ SORT FAILED / ⚠ DATES OUT OF
  // ORDER / ⚠ TDS ON WRONG ROW) — what the import is checked against.
  const summary = {};
  for (const [k, l] of Object.entries(SUMMARY_LABELS)) {
    const at = findLabel(ws, l, 20, Math.min(width, 40));
    const v = at ? cellNumber(ws[addr(at.r, at.c + 1)]) : null;
    if (v != null) summary[k] = v;
  }
  const checkAt = findLabel(ws, 'ledger check', 20, Math.min(width, 40));
  const ledgerCheck = checkAt ? text(ws, checkAt.r, checkAt.c + 1) : '';
  if (ledgerCheck && label(ledgerCheck) !== 'ok') warn(`${code}: Excel's Ledger check says “${ledgerCheck}” — fix the sheet in Excel and upload again.`);

  // PO lists you type into: a "PO No." / "Allotted (L)" pair in row 4 whose
  // cells below are values, not formulas (the "live status" copy is formulas).
  const registers = [];
  for (let c = 0; c < width - 1; c++) {
    if (label(text(ws, 3, c)) !== 'po no' || !label(text(ws, 3, c + 1)).startsWith('allotted')) continue;
    let formulas = false;
    for (let r = 4; r < 54 && !formulas; r++) if (ws[addr(r, c)] && ws[addr(r, c)].f) formulas = true;
    if (formulas) continue;
    let unit = '';
    for (const k of [c, c + 1, c - 1]) {
      if (k >= 0 && label(text(ws, 1, k)) === 'unit') unit = poKey(text(ws, 1, k + 1));
    }
    if (!unit) {
      const m = text(ws, 0, c).match(/UNIT\s*\d+/i);
      if (m) unit = poKey(m[0].replace(/\s+/, ' '));
    }
    // "Use From" (the date of the first bill a PO may cover): right after
    // Allotted, or after the list's Status column (SMC) — before the next list
    let useCol = -1;
    for (let k = c + 2; k < Math.min(width, c + 8); k++) {
      if (k > c + 1 && label(text(ws, 3, k)) === 'po no') break;
      if (label(text(ws, 3, k)).startsWith('use from')) { useCol = k; break; }
    }
    const pos = [];
    for (let r = 4; r < 54; r++) {
      const po = text(ws, r, c);
      if (!po) continue;
      const useFrom = useCol >= 0 ? cellDate(ws[addr(r, useCol)], date1904) : null;
      pos.push({ group_code: code, unit, po_no: po, allotted: cellNumber(ws[addr(r, c + 1)]) ?? 0, seq: r - 3, ...(useFrom ? { use_from: useFrom } : {}) });
    }
    registers.push({ col: c, unit, pos });
  }

  const hasPoColumn = hdr['po no'] != null;
  // without POs: one company ("Customer:", no Billing Name column), else a group ledger
  let kind = hdr['billing name'] == null && !groupAt && customer ? 'single' : 'group';
  if (hasPoColumn) kind = registers.length >= 2 ? 'po_units' : 'po';
  if (hasPoColumn && registers.length === 0) warn(`${code}: has a PO No. column but no PO list was found.`);
  const units = kind === 'po_units' ? registers.map((g) => g.unit || '') : [];
  if (kind === 'po_units' && units.some((u) => !u)) warn(`${code}: couldn't read the unit name of every PO list.`);
  if (kind === 'po_units' && hdr.unit == null) warn(`${code}: has unit-wise PO lists but no Unit column.`);
  if (kind !== 'po_units') registers.forEach((g) => { g.unit = ''; g.pos.forEach((p) => { p.unit = ''; }); });

  // Opening balance per unit (SMC: unit names in one row, amounts below).
  const openingByUnit = {};
  if (kind === 'po_units' && units.length >= 2) {
    const limitC = Math.min(...registers.map((g) => g.col));
    outer: for (let r = 5; r < Math.min(rows, 60); r++) {
      for (let c = 0; c < limitC - 1; c++) {
        if (poKey(text(ws, r, c)) === units[0] && poKey(text(ws, r, c + 1)) === units[1]) {
          units.forEach((u, i) => { openingByUnit[u] = cellNumber(ws[addr(r + 1, c + i)]); });
          break outer;
        }
      }
    }
  }

  // Group ledgers take their members from a Customer GST column named in
  // the sheet's formulas, e.g. 'Customer GST'!$G$1:$G$50. A column of amounts
  // named there (the opening, =SUM('Customer GST'!$H$1:$H$50)) is each
  // company's opening balance, its name in the column to the left.
  const members = new Map();
  const openingByCompany = {};
  if (customer) members.set(normKey(customer), customer);
  if (groupAt || !customer) {
    const ref = /'?Customer GST'?!\$?([A-Z]{1,3})\$?(\d+):\$?([A-Z]{1,3})\$?(\d+)/gi;
    const seen = new Set();
    for (let r = 0; r < Math.min(rows, 12); r++) {
      for (let c = 0; c < width; c++) {
        const f = ws[addr(r, c)] && ws[addr(r, c)].f;
        if (!f || !gst) continue;
        for (const m of f.matchAll(ref)) {
          const col = m[1].toUpperCase();
          const from = Number(m[2]);
          const to = Number(m[4]);
          if (seen.has(`${col}${from}:${to}`)) continue;
          seen.add(`${col}${from}:${to}`);
          const cells = [];
          for (let k = from; k <= to; k++) cells.push({ k, cell: gst[col + k] });
          const names = cells.some(({ cell }) => cell && cell.t === 's' && cellText(cell));
          if (names) {
            for (const { cell } of cells) {
              const name = cellText(cell);
              if (name) members.set(normKey(name), name);
            }
            continue;
          }
          const left = colIndex(col) - 1;
          if (left < 0) continue;
          for (const { k, cell } of cells) {
            const name = cellText(gst[addr(k - 1, left)]);
            const v = cellNumber(cell);
            if (name && v) openingByCompany[name] = v;
          }
        }
      }
    }
  }

  // The rows: bills (with what you typed against them) and payments.
  const firstFormulaRow = (() => {
    if (!hasPoColumn) return Infinity;
    for (let r = 5; r < rows; r++) if (ws[addr(r, hdr['po no'])] && ws[addr(r, hdr['po no'])].f) return r;
    return Infinity;
  })();
  // Which PO rule the sheet's PO No. formula is: the one that shows
  // "Select PO ▼" when more than one PO fits ('pick'), or the earlier one
  // that takes the first PO with room ('first') — see po.js
  let poRule = 'first';
  if (hasPoColumn) {
    for (let r = 5; r < rows; r++) {
      const f = ws[addr(r, hdr['po no'])] && ws[addr(r, hdr['po no'])].f;
      if (f) { poRule = /select\s*po/i.test(f) ? 'pick' : 'first'; break; }
    }
  }
  const bills = [];
  const payments = [];
  const others = [];
  let otherWithTds = 0;
  const tdsOffPayment = [];                 // Excel's ⚠ TDS ON WRONG ROW: sheet rows
  for (let r = 5; r < rows; r++) {
    const date = cellDate(ws[addr(r, hdr.date)], date1904);
    if (!date) continue;
    const prod = text(ws, r, hdr.product).toUpperCase();
    const who = hdr['billing name'] != null ? text(ws, r, hdr['billing name']) : customer;
    if (hdr['billing name'] != null && who) members.set(normKey(who), who);
    const extras = {
      tds: hdr.tds != null ? cellNumber(ws[addr(r, hdr.tds)]) : null,
      shortage: hdr.shortage != null ? cellNumber(ws[addr(r, hdr.shortage)]) : null,
      remarks: hdr.remarks != null ? text(ws, r, hdr.remarks) : '',
    };
    if (prod !== 'PAYMENT' && extras.tds) tdsOffPayment.push(r + 1);
    if (prod === 'PAYMENT') {
      // SMC-style sheets: the unit the payment was for (blank = not said)
      const unit = hdr.unit != null ? poKey(text(ws, r, hdr.unit)) : '';
      payments.push({ customer: who, date, ...extras, ...(unit ? { unit } : {}) });
      continue;
    }
    const product = PRODUCT_OF[prod];
    const bill = hdr['bill no'] != null ? text(ws, r, hdr['bill no']) : '';
    if (!product) {
      // Other Sale (lubricant, AdBlue …): its Unit / TDS / shortage / remarks,
      // matched to the Other Sale bill later (often no bill no. on this sheet)
      const item = text(ws, r, hdr.product);
      const amount = hdr.amount != null ? cellNumber(ws[addr(r, hdr.amount)]) : null;
      if (item && amount) {
        others.push({ item, amount, sale_date: date, customer: who, bill_no: bill, row: r + 1, ...extras,
          ...(hdr.unit != null && poKey(text(ws, r, hdr.unit)) ? { unit: poKey(text(ws, r, hdr.unit)) } : {}) });
      } else if (extras.tds || extras.shortage) otherWithTds += 1;
      continue;
    }
    if (!bill) {
      if (extras.tds || extras.shortage) otherWithTds += 1;
      continue;
    }
    const row = { product, bill_no: bill, sale_date: date, customer: who, row: r + 1, ...extras };
    if (hdr.unit != null) row.unit = poKey(text(ws, r, hdr.unit));
    if (hasPoColumn) {
      const cell = ws[addr(r, hdr['po no'])];
      const value = cellText(cell);
      if (product !== 'HSD') {
        row.po_mode = 'fixed';                   // XtraGreen / petrol: only a PO you type
        row.po_fixed = cell && cell.f ? '' : value;
      } else if (cell && cell.f) {
        row.po_mode = 'auto';
        row.excel_po = value;
      } else if (value) {
        row.po_mode = 'fixed';
        row.po_fixed = value;
      } else if (r < firstFormulaRow) {
        row.po_mode = 'fixed';                   // before Excel's PO formula starts: no PO
        row.po_fixed = '';
      } else {
        row.po_mode = 'auto';
      }
    }
    bills.push(row);
  }
  if (otherWithTds) warn(`${code}: TDS / shortage on ${otherWithTds} non-fuel row(s) wasn't copied.`);
  // The rows are sorted by formula but TDS is typed beside them, so a
  // back-dated entry can shift a TDS onto the wrong line — it belongs on a
  // Payment row (the workbook's Ledger check says the same).
  if (tdsOffPayment.length) {
    warn(`${code}: TDS typed on ${tdsOffPayment.length === 1 ? 'a row that isn\'t a payment' : `${tdsOffPayment.length} rows that aren't payments`} (row ${tdsOffPayment.slice(0, 6).join(', ')}${tdsOffPayment.length > 6 ? ' …' : ''}) — TDS goes on the Payment row; check the rows didn't shift.`);
  }

  return {
    group: {
      code, title: text(ws, 0, 0), kind, units, period_from: periodFrom, opening, ...(hasPoColumn ? { po_rule: poRule } : {}),
      // a group: the opening per billing name (as on Customer GST)
      opening_by_unit: kind === 'group' ? openingByCompany : openingByUnit, layout: bulkLayout(ws),
    },
    members: [...members.values()],
    pos: hasPoColumn ? registers.flatMap((g) => g.pos) : [],
    bills,
    summary,
    ledgerCheck,
    payments,
    others,
  };
}

// ---- the whole workbook ----------------------------------------------------------
export function extractMaster(wb) {
  const date1904 = Boolean(wb.Workbook && wb.Workbook.WBProps && wb.Workbook.WBProps.date1904);
  const warnings = [];
  const warn = (w) => warnings.push(w);

  const missing = REQUIRED.filter((n) => !findSheet(wb, n));
  if (missing.length) {
    throw new Error(`This doesn't look like the Master Ledger: no ${missing.map((m) => `"${m}"`).join(', ')} sheet.`);
  }

  // Sales
  let sales = [];
  for (const spec of SALE_SHEETS) sales = sales.concat(readSales(findSheet(wb, spec.name), spec, date1904, warn));
  const other = findSheet(wb, 'Other Sale');
  if (other) sales = sales.concat(readOtherSales(other, date1904, warn));
  const byKey = new Map();
  const dupes = [];
  sales = sales.filter((s) => {
    const k = billKey(s.product, s.sale_date, s.bill_no);
    if (byKey.has(k)) {
      dupes.push(`${s.product} bill ${s.bill_no} (${s.sale_date})`);
      return false;
    }
    byKey.set(k, s);
    return true;
  });
  if (dupes.length) {
    warn(`${dupes.length} bill number(s) appear twice on the sale sheets; only the first row of each was copied: ${dupes.slice(0, 5).join(', ')}${dupes.length > 5 ? ' …' : ''}.`);
  }

  const payments = readPayments(findSheet(wb, 'Master Paid'), date1904, warn);

  const out = findSheet(wb, 'Outstanding');
  const { ledgers, opening, fyFrom } = out ? readOutstanding(out, date1904, warn) : { ledgers: [], opening: [], fyFrom: null };
  if (!out) warn('No "Outstanding" sheet, so ledger names and opening balances weren\'t copied.');
  const tankerWs = findSheet(wb, 'Tanker Master');
  const tanker = tankerWs ? readTankerMaster(tankerWs, warn) : [];
  if (!tankerWs) warn('No "Tanker Master" sheet, so Daily Tanker Bills have no customer list yet.');
  const slipWs = findSheet(wb, 'HSD Bill');
  const settings = slipWs ? { slip_header: readSlipHeader(slipWs) } : {};
  const gstWs = findSheet(wb, 'Customer GST');
  const gstins = gstWs ? readCustomerGst(gstWs) : [];

  // Bulk sheets
  const bulk = wb.SheetNames.filter((n) => /_bulk\s*$/i.test(n))
    .map((n) => readBulk(wb.Sheets[n], n.trim(), gstWs, date1904, warn))
    .filter(Boolean);

  // Per-bill cells from the bulk sheets onto the sales rows.
  let notOnSaleSheets = 0;
  for (const b of bulk) {
    for (const row of b.bills) {
      const s = byKey.get(billKey(row.product, row.sale_date, row.bill_no));
      if (!s) {
        notOnSaleSheets += 1;
        continue;
      }
      if (row.unit) s.unit = row.unit;
      if (row.po_mode) {
        s.po_mode = row.po_mode;
        if (row.po_mode === 'fixed') s.po_fixed = row.po_fixed;
      }
      if (row.tds != null) s.tds = row.tds;
      if (row.shortage != null) s.shortage = row.shortage;
      if (row.remarks) s.remarks = row.remarks;
    }
  }
  if (notOnSaleSheets) warn(`${notOnSaleSheets} row(s) on the Bulk sheets have no matching bill on the sale sheets.`);

  // Other Sale rows of the bulk sheets: the Other Sale bill of that customer,
  // date and amount (by bill no. when the row has one; the item name breaks
  // a tie), each bill once.
  const otherIndex = new Map();
  for (const s of sales) {
    if (s.product !== 'OTHER') continue;
    const k = `${normKey(s.customer)}|${s.sale_date}`;
    if (!otherIndex.has(k)) otherIndex.set(k, []);
    otherIndex.get(k).push(s);
  }
  const usedOther = new Set();
  let otherUnmatched = 0;
  for (const b of bulk) {
    for (const row of b.others || []) {
      if (!row.unit && row.tds == null && row.shortage == null && !row.remarks) continue;
      const list = (otherIndex.get(`${normKey(row.customer)}|${row.sale_date}`) || []).filter((s) => !usedOther.has(s));
      const byBill = row.bill_no ? list.find((s) => String(s.bill_no).trim() === row.bill_no) : null;
      const sameAmount = list.filter((s) => Math.abs((Number(s.amount) || 0) - row.amount) < 1);
      const s = byBill || sameAmount.find((x) => normKey(x.item) === normKey(row.item)) || sameAmount[0];
      if (!s) {
        otherUnmatched += 1;
        continue;
      }
      usedOther.add(s);
      if (row.unit) s.unit = row.unit;
      if (row.tds != null) s.tds = row.tds;
      if (row.shortage != null) s.shortage = row.shortage;
      if (row.remarks) s.remarks = row.remarks;
    }
  }
  if (otherUnmatched) warn(`${otherUnmatched} Other Sale row(s) on the Bulk sheets (lubricant, AdBlue …) have no matching bill on the Other Sale sheet, so their Unit / TDS / remarks weren't copied.`);

  // Payment rows of the bulk sheets: the n-th payment of a customer on a
  // day is that day's n-th Master Paid entry for the customer.
  const payIndex = new Map();
  for (const p of payments) {
    const k = normKey(p.customer) + '|' + p.pay_date;
    if (!payIndex.has(k)) payIndex.set(k, []);
    payIndex.get(k).push(p);
  }
  let unmatchedPayExtras = 0;
  for (const b of bulk) {
    const seen = new Map();
    for (const row of b.payments) {
      const k = normKey(row.customer) + '|' + row.date;
      const n = seen.get(k) || 0;
      seen.set(k, n + 1);
      if (row.tds == null && row.shortage == null && !row.remarks && !row.unit) continue;
      const target = (payIndex.get(k) || [])[n];
      if (!target) {
        unmatchedPayExtras += 1;
        continue;
      }
      if (row.tds != null) target.tds = row.tds;
      if (row.shortage != null) target.shortage = row.shortage;
      if (row.remarks) target.remarks = row.remarks;
      if (row.unit) target.unit = row.unit;
    }
  }
  if (unmatchedPayExtras) warn(`${unmatchedPayExtras} TDS / shortage / unit entr(ies) on Bulk payment rows had no matching Master Paid entry.`);

  // Customers
  const customers = new Map();
  const addCustomer = (name, fields) => {
    const k = normKey(name);
    if (!k) return;
    const c = customers.get(k) || { name: String(name).trim() };
    for (const [f, v] of Object.entries(fields)) if (v && !c[f]) c[f] = v;
    customers.set(k, c);
  };
  ledgers.forEach((l) => addCustomer(l.name, { ledger: l.ledger }));
  // Customer ledger sheets: A2 "Ledger Account for …", K3 the customer,
  // A1 the statement title, Q10 the address line on the bill statement.
  for (const n of wb.SheetNames) {
    const ws = wb.Sheets[n];
    if (!ws || !label(text(ws, 1, 0)).includes('ledger account')) continue;
    const name = text(ws, 2, 10);
    if (name) addCustomer(name, { title: text(ws, 0, 0), bill_address: text(ws, 9, 16), layout: sheetLayout(ws) });
  }
  gstins.forEach((g) => addCustomer(g.name, { gstin: g.gstin }));
  bulk.forEach((b) => b.members.forEach((m) => addCustomer(m, { bulk_group: b.group.code })));

  // PO check: the app's rule on the workbook's data vs. the POs Excel shows.
  const checks = bulk.filter((b) => b.group.kind === 'po' || b.group.kind === 'po_units').map((b) => {
    const rows = b.bills
      .map((r) => {
        const s = byKey.get(billKey(r.product, r.sale_date, r.bill_no));
        return {
          ...r, date: r.sale_date, seq: s ? s.seq : r.row, qty: s ? s.qty : null,
          po_mode: r.po_mode === 'fixed' ? 'fixed' : 'auto',
        };
      })
      .sort(billOrder);
    const res = allocate({ kind: b.group.kind, units: b.group.units, pos: b.pos, bills: rows, rule: b.group.po_rule });
    const mismatches = [];
    let compared = 0;
    // "Select PO ▼" in Excel is the app's "pick a PO"
    const PICK = 'SELECT PO';
    const said = (v) => (/^select\s*po/i.test(String(v || '').trim()) ? PICK : poKey(v));
    rows.forEach((r, i) => {
      if (r.excel_po === undefined) return;
      compared += 1;
      const app = res.bills[i].how === 'choose' ? PICK : poKey(res.bills[i].po);
      if (app !== said(r.excel_po)) {
        mismatches.push({ date: r.date, bill_no: r.bill_no, excel: r.excel_po, app: res.bills[i].how === 'choose' ? 'pick a PO' : res.bills[i].po });
      }
    });
    return { code: b.group.code, compared, matched: compared - mismatches.length, mismatches, rule: b.group.po_rule };
  });

  // Totals check: what the app will hold for each bulk ledger (its members'
  // bills and Master Paid payments from the sheet's Period From, with the
  // TDS / shortage just copied) against the sheet's own Summary.
  const totals = new Map(bulk.map((b) => {
    const mine = new Set(b.members.map(normKey));
    const from = b.group.period_from || '';
    const S = sales.filter((s) => mine.has(normKey(s.customer)) && s.sale_date >= from);
    const P = payments.filter((p) => mine.has(normKey(p.customer)) && p.pay_date >= from);
    const sum = (list, k) => list.reduce((t, x) => t + (Number(x[k]) || 0), 0);
    const app = { billed: sum(S, 'amount'), paid: sum(P, 'amount'), tds: sum(S, 'tds') + sum(P, 'tds'), shortage: sum(S, 'shortage') + sum(P, 'shortage') };
    app.outstanding = (Number(b.group.opening) || 0) + app.billed - app.paid - app.tds - app.shortage;
    for (const k of Object.keys(app)) app[k] = Math.round(app[k] * 100) / 100;
    const differs = Object.keys(b.summary).filter((k) => Math.abs(app[k] - b.summary[k]) >= 1);
    differs.forEach((k) => warn(`${b.group.code}: ${SUMMARY_LABELS[k]} in the app ₹${app[k].toLocaleString('en-IN')}, on the sheet ₹${b.summary[k].toLocaleString('en-IN')}.`));
    return [b.group.code, { app, excel: b.summary, differs, ledger_check: b.ledgerCheck }];
  }));

  // Room left in Excel's formula ranges for each table (sales, payments,
  // bulk ledgers, PO lists, customers …). Never blocks an upload.
  let room = [];
  try { room = tableRoom(wb); } catch { room = []; }
  room.filter((r) => r.level !== 'ok').forEach((r) => warn(roomNote(r)));

  const payload = {
    groups: bulk.map((b) => b.group),
    customers: [...customers.values()],
    sales: sales.map((s) => ({
      product: s.product, bill_no: s.bill_no, sale_date: s.sale_date, vehicle: s.vehicle,
      qty: s.qty, rate: s.rate, amount: s.amount, customer: s.customer, item: s.item, seq: s.seq,
      unit: s.unit || '', po_mode: s.po_mode || 'auto', po_fixed: s.po_fixed || '',
      tds: s.tds ?? null, shortage: s.shortage ?? null, remarks: s.remarks || '',
    })),
    payments: payments.map((p) => ({
      pay_date: p.pay_date, customer: p.customer, amount: p.amount, mode: p.mode, seq: p.seq,
      tds: p.tds ?? null, shortage: p.shortage ?? null, remarks: p.remarks || '', ...(p.unit ? { unit: p.unit } : {}),
    })),
    pos: bulk.flatMap((b) => b.pos),
    opening,
    // which financial year this workbook is: its Master Paid replaces that
    // year's payments only (earlier years' stay)
    ...(fyFrom ? { fy_from: fyFrom } : {}),
    tanker,
    settings,
    room,          // kept with the upload, so Home can count the days down
  };

  const span = (list, field) => {
    const d = list.map((x) => x[field]).filter(Boolean).sort();
    return { count: list.length, from: d[0] || null, to: d[d.length - 1] || null };
  };
  const preview = {
    sales: Object.fromEntries(['HSD', 'MS', 'XG', 'OTHER'].map((p) => [p, span(sales.filter((s) => s.product === p), 'sale_date')])),
    payments: { ...span(payments, 'pay_date'), total: payments.reduce((a, p) => a + (p.amount || 0), 0) },
    customers: customers.size,
    ledgerNames: ledgers.filter((l) => l.ledger).length,
    ledgerSheets: [...customers.values()].filter((c) => c.title || c.bill_address).length,
    ledgerAddresses: [...customers.values()].filter((c) => c.bill_address).length,
    opening: { count: opening.length, months: [...new Set(opening.map((o) => o.month))].sort() },
    tanker: tanker.length,
    groups: bulk.map((b) => ({
      code: b.group.code, title: b.group.title, kind: b.group.kind, units: b.group.units, po_rule: b.group.po_rule,
      period_from: b.group.period_from, members: b.members, pos: b.pos.length,
      bills: b.bills.length,
      check: checks.find((c) => c.code === b.group.code) || null,
      totals: totals.get(b.group.code),
    })),
    // ledger sheet names, to spot ledgers in the app whose sheet is gone
    ledgerSheetNames: ledgers.map((l) => l.ledger).filter(Boolean),
    room,
  };
  return { payload, preview, warnings };
}
