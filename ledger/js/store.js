// Where the app's data lives. Both stores answer the same calls:
//   supabaseStore(client) — the real one: calls the ledger_* functions in
//                           supabase/ledger-schema.sql
//   memoryStore(seed)     — the demo: made-up data kept in this browser tab,
//                           nothing is saved. It follows the same rules as
//                           the SQL functions (tests/ledger_web/store.test.mjs).

import { fyOf, normKey } from './util.js';
import { billOrder, poKey } from './po.js';

export function supabaseStore(client) {
  const rpc = async (fn, args = {}) => {
    const { data, error } = await client.rpc(fn, args);
    if (error) throw new Error(error.message || String(error));
    return data;
  };
  return {
    kind: 'supabase',
    whoami: () => rpc('ledger_whoami'),
    summary: () => rpc('ledger_summary'),
    existingBills: (keys) => rpc('ledger_existing_bills', { p_keys: keys }),
    daybookBills: (keys) => rpc('ledger_daybook_bills', { p_keys: keys }),
    importDaybook: (fileName, rows, removeMissing = false) => rpc('ledger_import_daybook',
      { p_file_name: fileName, p_rows: rows, p_remove_missing: removeMissing }),
    importMaster: (fileName, payload) => rpc('ledger_import_master', { p_file_name: fileName, p_payload: payload }),
    customers: () => rpc('ledger_customers_list'),
    updateCustomer: (id, patch) => rpc('ledger_customer_update', { p_id: id, p_patch: patch }),
    poData: (code = null) => rpc('ledger_po_data', { p_code: code }),
    savePo: (po) => rpc('ledger_po_save', { p_po: po }),
    deletePo: (id) => rpc('ledger_po_delete', { p_id: id }),
    movePo: (id, dir) => rpc('ledger_po_move', { p_id: id, p_dir: dir }),
    updateBill: (id, patch) => rpc('ledger_bill_update', { p_id: id, p_patch: patch }),
    salesDay: (date = null) => rpc('ledger_sales_day', { p_date: date }),
    imports: (limit = 20) => rpc('ledger_imports_list', { p_limit: limit }),
    salesRange: (from, to) => rpc('ledger_sales_range', { p_from: from, p_to: to }),
    tankerList: () => rpc('ledger_tanker_list'),
    setting: (key) => rpc('ledger_setting_get', { p_key: key }),
    setSetting: (key, value) => rpc('ledger_setting_set', { p_key: key, p_value: value }),
    statementData: (from, to) => rpc('ledger_statement_data', { p_from: from, p_to: to }),
    saveOpening: (month) => rpc('ledger_opening_save', { p_month: month }),
    appPaymentsCheck: (rows) => rpc('ledger_payments_app_check', { p_rows: rows }),
    appPaymentsLog: (rows) => rpc('ledger_payments_app_log', { p_rows: rows }),
    appPaymentsList: () => rpc('ledger_payments_app_list'),
    appPaymentsDelete: (id) => rpc('ledger_payments_app_delete', { p_id: id }),
    appPaymentsDiscard: (x) => rpc('ledger_payments_app_discard', { p_ref: x.ref, p_pay_date: x.pay_date, p_customer: x.customer, p_amount: x.amount }),
    appPaymentsRestore: (ref) => rpc('ledger_payments_app_restore', { p_ref: ref }),
    dashboard: (from, to) => rpc('ledger_dashboard', { p_from: from, p_to: to }),
    paymentsRange: (from, to) => rpc('ledger_payments_range', { p_from: from, p_to: to }),
    loans: () => rpc('ledger_loans_list'),
    saveLoan: (loan, unpaid = null, oldLan = null) => rpc('ledger_loan_save', { p_loan: loan, p_unpaid: unpaid, p_old_lan: oldLan }),
    deleteLoan: (lan) => rpc('ledger_loan_delete', { p_lan: lan }),
    markLoan: (lan, n, unpaid) => rpc('ledger_loan_mark', { p_lan: lan, p_n: n, p_unpaid: unpaid }),
    account: (key, group, from, to) => rpc('ledger_account', { p_key: key, p_group: group, p_from: from, p_to: to }),
    tankerImport: (fileName, payload) => rpc('ledger_tanker_import', { p_file_name: fileName, p_payload: payload }),
    piList: () => rpc('ledger_pi_list'),
    piSave: (pi, replace = false) => rpc('ledger_pi_save', { p_pi: pi, p_replace: replace }),
    piDelete: (id) => rpc('ledger_pi_delete', { p_id: id }),
    // the workbooks the Mac's sync script uploads (Storage bucket ledger-uploads)
    macUploads: async () => {
      const { data, error } = await client.storage.from('ledger-uploads').list('', { limit: 50, sortBy: { column: 'updated_at', order: 'desc' } });
      if (error) throw new Error(error.message || String(error));
      return (data || []).filter((o) => o.name && !o.name.startsWith('.') && o.id)
        .map((o) => ({ name: o.name, updated_at: o.updated_at || o.created_at, size: o.metadata ? o.metadata.size : null }));
    },
    macUploadFile: async (name) => {
      const { data, error } = await client.storage.from('ledger-uploads').download(name);
      if (error) throw new Error(error.message || String(error));
      return data;
    },
    cnList: () => rpc('ledger_cn_list'),
    cnSave: (cn) => rpc('ledger_cn_save', { p_cn: cn }),
    cnReprinted: (id) => rpc('ledger_cn_reprinted', { p_id: id }),
    cnDelete: (id) => rpc('ledger_cn_delete', { p_id: id }),
    // the Register (E-DSR / Stock Register / DIP Chart)
    register: () => rpc('ledger_register_get'),
    registerImport: (kind, fileName, doc, log = {}) => rpc('ledger_register_import', { p_kind: kind, p_file_name: fileName, p_doc: doc, p_log: log }),
    registerSave: (key, data) => rpc('ledger_register_save', { p_key: key, p_data: data }),
  };
}

// ---------------------------------------------------------------------------
const clone = (x) => JSON.parse(JSON.stringify(x));
const PI_FIELDS = ['pi_no', 'pi_date', 'valid_to', 'customer', 'gstin', 'place', 'po_no', 'po_date', 'description', 'hsn', 'qty', 'rate',
  'rsp', 'sub_total', 'round_off', 'grand_total', 'points', 'words', 'contact'];
const PI_TEXT = new Set(['customer', 'gstin', 'place', 'po_no', 'description', 'hsn', 'words', 'contact']);
const piRow = (r) => Object.fromEntries(PI_FIELDS.map((k) => [k, PI_TEXT.has(k) ? String(r[k] ?? '') : (r[k] === '' ? null : r[k] ?? null)]));
const trim = (s) => String(s ?? '').replace(/[\t\n\v\f\r  ]+/g, ' ').trim();
const now = () => new Date().toISOString();

export function memoryStore(seed = {}, { email = 'demo@example.com' } = {}) {
  const db = {
    customers: [], groups: [], sales: [], payments: [], pos: [], opening: [], imports: [], tanker: [], settings: {},
    discarded: new Map(), proforma: [], loans: new Map(), creditNotes: [], register: {},
  };
  const ids = { customers: 0, sales: 0, payments: 0, pos: 0, imports: 0 };
  const nextId = (t) => { ids[t] += 1; return ids[t]; };

  const customerByKey = (k) => db.customers.find((c) => c.customer_key === k);
  const addCustomer = (name, fields = {}) => {
    const n = trim(name);
    const k = normKey(n);
    if (!k) return null;
    let c = customerByKey(k);
    if (c) return { c, inserted: false };
    c = {
      id: nextId('customers'), name: n, customer_key: k, ledger: null, no_ledger: false, bulk_group: null,
      gstin: '', archived: false, created_at: now(), ...fields,
    };
    db.customers.push(c);
    return { c, inserted: true };
  };
  const saleKey = (s) => `${s.product}|${s.fy}|${s.bill_no}`;
  const logImport = (kind, fileName) => {
    const row = { id: nextId('imports'), kind, file_name: fileName || '', counts: {}, by_email: email, created_at: now() };
    db.imports.push(row);
    return row;
  };
  const fail = (msg) => { throw new Error(msg); };

  // same rule as ledger_balance_before() in SQL
  const balanceBefore = (key, date, skipMonth = false) => {
    const monthStart = `${date.slice(0, 7)}-01`;
    const base = db.opening.filter((o) => o.customer_key === key && (skipMonth ? o.month < monthStart : o.month <= date))
      .sort((a, b) => b.month.localeCompare(a.month))[0];
    const from = base ? base.month : '1900-01-01';
    const sum = (list, field, dateField) => list.filter((x) => x.customer_key === key && x[dateField] >= from && x[dateField] < date)
      .reduce((a, x) => a + (Number(x[field]) || 0), 0);
    return Math.round(((base ? Number(base.amount) : 0) + sum(db.sales, 'amount', 'sale_date') - sum(db.payments, 'amount', 'pay_date')) * 100) / 100;
  };

  const api = {
    kind: 'memory',
    async whoami() {
      return { user_id: 'demo', email, member: true };
    },

    async summary() {
      const sales = {};
      for (const s of db.sales) {
        const x = sales[s.product] || (sales[s.product] = { bills: 0, last: null });
        x.bills += 1;
        if (!x.last || s.sale_date > x.last) x.last = s.sale_date;
      }
      const last = (kind) => clone([...db.imports].reverse().find((i) => !kind || i.kind === kind) || null);
      return {
        sales,
        last_sale_date: db.sales.reduce((m, s) => (!m || s.sale_date > m ? s.sale_date : m), null),
        master_until: ([...db.imports].reverse().find((i) => i.kind === 'master_ledger') || { counts: {} }).counts.sales_until || null,
        payments: db.payments.length,
        customers: db.customers.filter((c) => !c.archived).length,
        needs_ledger: db.customers.filter((c) => !c.archived && !c.ledger && !c.bulk_group && !c.no_ledger).length,
        groups: db.groups.length,
        pos: db.pos.length,
        last_import: last(null),
        last_master_import: last('master_ledger'),
      };
    },

    async existingBills(keys) {
      const have = new Set(db.sales.map(saleKey));
      const out = new Set();
      for (const k of keys || []) {
        const key = `${k.product}|${fyOf(k.sale_date)}|${trim(k.bill_no)}`;
        if (have.has(key)) out.add(key);
      }
      return [...out];
    },

    async daybookBills(keys) {
      const want = new Set((keys || []).map((k) => `${k.product}|${fyOf(k.sale_date)}|${trim(k.bill_no)}`));
      return clone(db.sales.filter((s) => want.has(saleKey(s))).map((s) => ({
        product: s.product, fy: s.fy, bill_no: s.bill_no, sale_date: s.sale_date, vehicle: s.vehicle,
        qty: s.qty, rate: s.rate, amount: s.amount, customer: s.customer,
      })));
    },

    // Tally is the source of truth: a bill already here takes the DayBook's
    // figures (what was typed against it in the app stays); with
    // removeMissing, bills in the DayBook's dates that it no longer has go.
    async importDaybook(fileName, rows, removeMissing = false) {
      const imp = logImport('daybook', fileName);
      const once = new Set();
      const valid = (rows || []).filter((r) => {
        if (!(['HSD', 'MS', 'XG'].includes(r.product) && r.sale_date && trim(r.bill_no) && trim(r.customer))) return false;
        const key = `${r.product}|${fyOf(r.sale_date)}|${trim(r.bill_no)}`;
        if (once.has(key)) return false;                                 // listed twice: the first row
        once.add(key);
        return true;
      });
      const newCustomers = [];
      for (const r of valid) {
        const res = addCustomer(r.customer);
        if (res && res.inserted) newCustomers.push(res.c.name);
      }
      const have = new Map(db.sales.map((s) => [saleKey(s), s]));
      const base = {};
      for (const s of db.sales) base[s.product] = Math.max(base[s.product] || 0, s.seq);
      const position = new Map((rows || []).map((r, i) => [r, i + 1]));   // 1-based place in the file
      const inserted = {};
      const updated = {};
      for (const r of valid) {
        const key = `${r.product}|${fyOf(r.sale_date)}|${trim(r.bill_no)}`;
        const s = have.get(key);
        if (s) {
          const next = { sale_date: r.sale_date, vehicle: trim(r.vehicle), qty: r.qty ?? null, rate: r.rate ?? null,
            amount: r.amount ?? null, customer: trim(r.customer) };
          if (Object.keys(next).some((f) => (s[f] ?? null) !== next[f])) {
            Object.assign(s, next, { customer_key: normKey(next.customer) });
            updated[r.product] = (updated[r.product] || 0) + 1;
          }
          continue;
        }
        db.sales.push({
          id: nextId('sales'), product: r.product, fy: fyOf(r.sale_date), bill_no: trim(r.bill_no),
          sale_date: r.sale_date, vehicle: trim(r.vehicle), qty: r.qty ?? null, rate: r.rate ?? null,
          amount: r.amount ?? null, customer: trim(r.customer), customer_key: normKey(r.customer), item: '',
          seq: (base[r.product] || 0) + position.get(r), unit: '', po_mode: 'auto', po_fixed: '',
          po_user_set: false, tds: null, shortage: null, remarks: '', source: 'daybook', import_id: imp.id,
        });
        inserted[r.product] = (inserted[r.product] || 0) + 1;
      }
      let removed = 0;
      const dates = valid.map((r) => r.sale_date).sort();
      if (removeMissing && dates.length) {
        const from = dates[0];
        const to = dates[dates.length - 1];
        const keep = (s) => !(['HSD', 'MS', 'XG'].includes(s.product) && s.sale_date >= from && s.sale_date <= to && !once.has(saleKey(s)));
        const before = db.sales.length;
        db.sales = db.sales.filter(keep);
        removed = before - db.sales.length;
      }
      const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
      imp.counts = { rows: valid.length, inserted, updated, unchanged: valid.length - sum(inserted) - sum(updated),
        removed, new_customers: newCustomers.sort() };
      return { ...clone(imp.counts), import_id: imp.id };
    },

    async importMaster(fileName, p) {
      const imp = logImport('master_ledger', fileName);
      // 1) bulk ledgers follow Excel
      const seenGroups = new Set();
      let groups = 0;
      for (const g of p.groups || []) {
        const code = trim(g.code);
        if (!code || seenGroups.has(code) || !['po', 'po_units', 'group', 'single'].includes(g.kind)) continue;
        seenGroups.add(code);
        const row = {
          code, title: g.title || '', kind: g.kind, units: g.units || [], period_from: g.period_from || null,
          opening: g.opening ?? null, opening_by_unit: g.opening_by_unit || {}, layout: g.layout || null,
          po_rule: g.po_rule === 'pick' ? 'pick' : 'first',
        };
        const i = db.groups.findIndex((x) => x.code === code);
        if (i >= 0 && !row.layout) row.layout = db.groups[i].layout || null;
        if (i >= 0) db.groups[i] = row; else db.groups.push(row);
        groups += 1;
      }
      // 2) customers: named ones + everyone on the HSD / MS / XG sheets; new
      //    ones added, known ones only get blanks filled
      const named = new Map();
      const note = (name, f, pri) => {
        const k = normKey(name);
        if (!k) return;
        const cur = named.get(k) || { name: trim(name), pri };
        if (pri < cur.pri) { cur.name = trim(name); cur.pri = pri; }
        for (const field of ['ledger', 'gstin', 'bulk_group', 'title', 'bill_address']) {
          const v = trim(f[field]);
          if (v && (!cur[field] || v > cur[field])) cur[field] = v;
        }
        if (!cur.layout && f.layout && typeof f.layout === 'object') cur.layout = clone(f.layout);
        named.set(k, cur);
      };
      (p.customers || []).forEach((c) => note(c.name, c, 0));
      (p.sales || []).filter((s) => ['HSD', 'MS', 'XG'].includes(s.product)).forEach((s) => note(s.customer, {}, 1));
      let customersNew = 0;
      for (const [, c] of named) {
        const res = addCustomer(c.name, {
          ledger: c.ledger || null, gstin: c.gstin || '', bulk_group: c.bulk_group || null,
          title: c.title || '', bill_address: c.bill_address || '', layout: c.layout || null,
        });
        if (res.inserted) { customersNew += 1; continue; }
        const cur = res.c;
        if (c.title) cur.title = c.title;
        if (c.bill_address) cur.bill_address = c.bill_address;
        if (c.layout) cur.layout = c.layout;
        if (!cur.ledger && c.ledger) cur.ledger = c.ledger;
        if (!cur.gstin && c.gstin) cur.gstin = c.gstin;
        if (!cur.bulk_group && c.bulk_group) cur.bulk_group = c.bulk_group;
      }
      // 3) sales: Excel's figures win; Unit / PO only fill blanks
      const firstOf = new Map();
      for (const s of p.sales || []) {
        if (!s.sale_date || !trim(s.bill_no) || !trim(s.customer) || !['HSD', 'MS', 'XG', 'OTHER'].includes(s.product)) continue;
        const k = `${s.product}|${fyOf(s.sale_date)}|${trim(s.bill_no)}`;
        const cur = firstOf.get(k);
        if (!cur || (s.seq || 0) < (cur.seq || 0)) firstOf.set(k, s);
      }
      let salesNew = 0;
      let salesUpd = 0;
      const byKey = new Map(db.sales.map((x) => [saleKey(x), x]));
      const FIELDS = ['sale_date', 'vehicle', 'qty', 'rate', 'amount', 'customer', 'item', 'seq', 'unit',
        'po_mode', 'po_fixed', 'po_user_set', 'tds', 'shortage', 'remarks'];
      const snap = (x) => JSON.stringify(FIELDS.map((f) => x[f] ?? null));
      for (const [k, s] of firstOf) {
        const cur = byKey.get(k);
        const figures = {
          sale_date: s.sale_date, vehicle: trim(s.vehicle), qty: s.qty ?? null, rate: s.rate ?? null,
          amount: s.amount ?? null, customer: trim(s.customer), customer_key: normKey(s.customer),
          item: s.item || '', seq: s.seq || 0,
        };
        const mode = s.po_mode === 'fixed' ? 'fixed' : 'auto';
        if (!cur) {
          db.sales.push({
            id: nextId('sales'), product: s.product, fy: fyOf(s.sale_date), bill_no: trim(s.bill_no), ...figures,
            unit: poKey(s.unit), po_mode: mode, po_fixed: trim(s.po_fixed), po_user_set: false,
            tds: s.tds ?? null, shortage: s.shortage ?? null, remarks: s.remarks || '', source: 'master_ledger',
            import_id: imp.id,
          });
          salesNew += 1;
        } else {
          const before = snap(cur);
          Object.assign(cur, figures);
          if (!cur.unit) cur.unit = poKey(s.unit);
          // a bill's PO: one typed / picked in Excel wins; else the app's pick stays; else Excel's
          if (mode === 'fixed' && trim(s.po_fixed)) { cur.po_mode = 'fixed'; cur.po_fixed = trim(s.po_fixed); cur.po_user_set = false; } else if (!cur.po_user_set) { cur.po_mode = mode; cur.po_fixed = trim(s.po_fixed); }
          cur.tds = s.tds ?? null;              // the workbook's, blanks included
          cur.shortage = s.shortage ?? null;
          if (s.remarks) cur.remarks = s.remarks;
          if (snap(cur) !== before) salesUpd += 1;   // only bills the workbook changed count
        }
      }
      // 4) payments from Master Paid are replaced, for the financial years
      //    this workbook covers (its fy_from + its payments' years): a new
      //    year's workbook leaves last year's payments alone
      const years = new Set((p.payments || []).filter((x) => x.pay_date).map((x) => fyOf(x.pay_date)));
      if (/^\d{4}-\d{2}-\d{2}$/.test(p.fy_from || '')) years.add(fyOf(p.fy_from));
      db.payments = db.payments.filter((x) => x.source !== 'master_ledger' || !years.has(fyOf(x.pay_date)));
      let pays = 0;
      for (const x of p.payments || []) {
        if (!x.pay_date || x.amount == null || !trim(x.customer)) continue;
        db.payments.push({
          id: nextId('payments'), pay_date: x.pay_date, customer: trim(x.customer), customer_key: normKey(x.customer),
          amount: x.amount, mode: trim(x.mode), source: 'master_ledger', seq: x.seq || 0, tds: x.tds ?? null,
          shortage: x.shortage ?? null, remarks: x.remarks || '', unit: trim(x.unit).toUpperCase(), import_id: imp.id,
        });
        pays += 1;
      }
      // 4b) payments-app entries that Master Paid now has (same date, customer,
      // amount) are dropped, one for one — same as the SQL
      const inExcel = new Map();
      for (const x of db.payments.filter((y) => y.source === 'master_ledger')) {
        const k = `${x.pay_date}|${x.customer_key}|${Number(x.amount)}`;
        inExcel.set(k, (inExcel.get(k) || 0) + 1);
      }
      let appDone = 0;
      db.payments = db.payments.filter((x) => {
        if (x.source !== 'payments_app') return true;
        const k = `${x.pay_date}|${x.customer_key}|${Number(x.amount)}`;
        if (!inExcel.get(k)) return true;
        inExcel.set(k, inExcel.get(k) - 1);
        appDone += 1;
        return false;
      });
      // 5) PO lists follow the workbook: each bulk ledger in the upload gets
      //    exactly its sheet's lists (order, litres); the rest are removed
      const src = new Map();
      for (const x of p.pos || []) {
        const po = trim(x.po_no);
        if (!po || !db.groups.some((g) => g.code === x.group_code)) continue;
        const unit = poKey(x.unit);
        const k = `${x.group_code}|${unit}|${poKey(po)}`;
        const cur = src.get(k);
        if (!cur || (x.seq || 0) < cur.seq) src.set(k, { group_code: x.group_code, unit, po_no: po, allotted: x.allotted || 0, seq: x.seq || 0, use_from: x.use_from || null });
      }
      const rank = new Map();
      for (const x of [...src.values()].sort((a, b) => a.seq - b.seq || a.po_no.localeCompare(b.po_no))) {
        const lk = `${x.group_code}|${x.unit}`;
        rank.set(lk, (rank.get(lk) || 0) + 1);
        x.rn = rank.get(lk);
      }
      const uploaded = new Set((p.groups || []).map((g) => trim(g.code)));
      const keyOf = (q) => `${q.group_code}|${q.unit}|${poKey(q.po_no)}`;
      const before = db.pos.length;
      db.pos = db.pos.filter((q) => !uploaded.has(q.group_code) || src.has(keyOf(q)));
      const posRemoved = before - db.pos.length;
      let posUpdated = 0;
      let posNew = 0;
      for (const x of src.values()) {
        const q = db.pos.find((y) => keyOf(y) === `${x.group_code}|${x.unit}|${poKey(x.po_no)}`);
        if (q) {
          if (q.allotted !== x.allotted || q.seq !== x.rn || q.po_no !== x.po_no || (q.use_from || null) !== x.use_from || q.source !== 'master_ledger') posUpdated += 1;
          Object.assign(q, { po_no: x.po_no, allotted: x.allotted, seq: x.rn, use_from: x.use_from, source: 'master_ledger' });
        } else {
          db.pos.push({ id: nextId('pos'), group_code: x.group_code, unit: x.unit, po_no: x.po_no, allotted: x.allotted, seq: x.rn, use_from: x.use_from, note: '', source: 'master_ledger', created_at: now() });
          posNew += 1;
        }
      }
      // 6) opening balances follow Excel
      let opening = 0;
      const seenOpen = new Set();
      for (const o of p.opening || []) {
        const k = normKey(o.customer);
        if (!k || !o.month || o.amount == null || seenOpen.has(`${k}|${o.month}`)) continue;
        seenOpen.add(`${k}|${o.month}`);
        const i = db.opening.findIndex((x) => x.customer_key === k && x.month === o.month);
        const row = { customer_key: k, month: o.month, customer: trim(o.customer), amount: o.amount, source: 'master_ledger' };
        if (i >= 0) db.opening[i] = row; else db.opening.push(row);
        opening += 1;
      }
      // 7) Tanker Master follows Excel; 8) settings
      let tanker = 0;
      if ((p.tanker || []).length) {
        const seen = new Set();
        db.tanker = [];
        p.tanker.forEach((t, i) => {
          const company = trim(t.company);
          if (!company || seen.has(company)) return;
          seen.add(company);
          db.tanker.push({
            company, hsd_rate: t.hsd_rate ?? null, address: t.address || [], payment: t.payment || [],
            po_label: t.po_label || '', po_no: t.po_no || '', price_tier: t.price_tier || '', seq: i + 1,
          });
        });
        tanker = db.tanker.length;
      }
      Object.assign(db.settings, clone(p.settings || {}));
      imp.counts = {
        groups, customers_new: customersNew, sales_new: salesNew, sales_updated: salesUpd, payments: pays,
        pos_new: posNew, pos_updated: posUpdated, pos_removed: posRemoved, opening, tanker,
        app_payments_in_excel: appDone, app_payments_open: db.payments.filter((x) => x.source === 'payments_app').length,
        room: Array.isArray(p.room) ? clone(p.room) : [],
        sales_until: (p.sales || []).reduce((m, x) => (x.sale_date && (!m || x.sale_date > m) ? x.sale_date : m), null),
      };
      return { ...clone(imp.counts), import_id: imp.id };
    },

    async customers() {
      return clone(db.customers.map((c) => {
        const mine = db.sales.filter((s) => s.customer_key === c.customer_key).map((s) => s.sale_date).sort();
        return {
          id: c.id, name: c.name, key: c.customer_key, ledger: c.ledger, no_ledger: c.no_ledger,
          bulk_group: c.bulk_group, gstin: c.gstin, archived: c.archived, created_at: c.created_at,
          title: c.title || '', bill_address: c.bill_address || '',
          first_sale: mine[0] || null, last_sale: mine[mine.length - 1] || null, bills: mine.length,
        };
      }).sort((a, b) => a.name.localeCompare(b.name)));
    },

    async updateCustomer(id, patch) {
      const c = db.customers.find((x) => x.id === id) || fail('Customer not found.');
      if ('ledger' in patch) {
        const v = trim(patch.ledger) || null;
        const other = v && db.customers.find((x) => x.id !== id && x.ledger && x.ledger.toLowerCase() === v.toLowerCase());
        if (other) fail(`The ledger name "${v}" is already used by ${other.name}.`);
        c.ledger = v;
      }
      if ('no_ledger' in patch) c.no_ledger = Boolean(patch.no_ledger);
      if ('archived' in patch) c.archived = Boolean(patch.archived);
      if ('gstin' in patch) c.gstin = trim(patch.gstin);
      return clone(c);
    },

    async poData(code = null) {
      const groups = db.groups.filter((g) => !code || g.code === code).sort((a, b) => a.code.localeCompare(b.code));
      const members = db.customers.filter((c) => c.bulk_group && (!code || c.bulk_group === code))
        .map((c) => ({ id: c.id, name: c.name, key: c.customer_key, group: c.bulk_group, archived: c.archived }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const pos = db.pos.filter((q) => !code || q.group_code === code)
        .sort((a, b) => a.group_code.localeCompare(b.group_code) || a.unit.localeCompare(b.unit) || a.seq - b.seq || a.id - b.id);
      const bills = [];
      for (const s of db.sales) {
        if (!['HSD', 'MS', 'XG'].includes(s.product)) continue;
        const c = customerByKey(s.customer_key);
        const g = c && c.bulk_group && db.groups.find((x) => x.code === c.bulk_group);
        if (!g || !['po', 'po_units'].includes(g.kind) || (code && g.code !== code)) continue;
        if (g.period_from && s.sale_date < g.period_from) continue;
        bills.push({
          id: s.id, group: g.code, product: s.product, date: s.sale_date, bill_no: s.bill_no, vehicle: s.vehicle, qty: s.qty,
          amount: s.amount, customer: s.customer, unit: s.unit, po_mode: s.po_mode, po_fixed: s.po_fixed,
          po_user_set: s.po_user_set, seq: s.seq,
        });
      }
      bills.sort((a, b) => a.group.localeCompare(b.group) || billOrder(a, b));
      return clone({ groups, members, pos, bills });
    },

    async savePo(po) {
      const no = trim(po.po_no);
      const allotted = po.allotted === '' || po.allotted == null ? 0 : Number(po.allotted);
      const useFrom = 'use_from' in po ? (po.use_from ? String(po.use_from).slice(0, 10) : null) : undefined;
      if (!no) fail('Enter the PO number.');
      if (!(allotted >= 0)) fail('Allotted litres can\'t be negative.');
      if (useFrom && !/^\d{4}-\d{2}-\d{2}$/.test(useFrom)) fail('Use From must be a date.');
      if (po.id) {
        const cur = db.pos.find((q) => q.id === po.id) || fail('PO not found.');
        if (db.pos.some((q) => q.id !== cur.id && q.group_code === cur.group_code && q.unit === cur.unit && poKey(q.po_no) === poKey(no))) {
          fail(`PO ${no} is already in this list.`);
        }
        Object.assign(cur, { po_no: no, allotted, note: po.note ?? cur.note, ...(useFrom !== undefined ? { use_from: useFrom } : {}) });
        return clone(cur);
      }
      const group = trim(po.group_code);
      if (!db.groups.some((g) => g.code === group)) fail(`Unknown bulk ledger "${group}".`);
      const unit = poKey(po.unit);
      if (db.pos.some((q) => q.group_code === group && q.unit === unit && poKey(q.po_no) === poKey(no))) {
        fail(`PO ${no} is already in this list.`);
      }
      const max = Math.max(0, ...db.pos.filter((q) => q.group_code === group && q.unit === unit).map((q) => q.seq));
      const row = {
        id: nextId('pos'), group_code: group, unit, po_no: no, allotted, seq: max + 1, use_from: useFrom || null, note: po.note || '',
        source: 'app', created_at: now(),
      };
      db.pos.push(row);
      return clone(row);
    },

    async deletePo(id) {
      const i = db.pos.findIndex((q) => q.id === id);
      if (i < 0) fail('PO not found.');
      db.pos.splice(i, 1);
    },

    async movePo(id, dir) {
      const a = db.pos.find((q) => q.id === id) || fail('PO not found.');
      const list = db.pos.filter((q) => q.group_code === a.group_code && q.unit === a.unit)
        .sort((x, y) => x.seq - y.seq || x.id - y.id);
      list.forEach((q, i) => { q.seq = i + 1; });
      const j = list.indexOf(a) + (dir < 0 ? -1 : 1);
      if (j < 0 || j >= list.length) return;
      const b = list[j];
      [a.seq, b.seq] = [b.seq, a.seq];
    },

    async updateBill(id, patch) {
      const s = db.sales.find((x) => x.id === id) || fail('Bill not found.');
      if ('po_mode' in patch && !['auto', 'fixed'].includes(patch.po_mode)) fail('The PO choice must be auto or fixed.');
      if ('unit' in patch) s.unit = poKey(patch.unit);
      if ('po_mode' in patch) s.po_mode = patch.po_mode;
      if ('po_fixed' in patch) s.po_fixed = trim(patch.po_fixed);
      else if (patch.po_mode === 'auto') s.po_fixed = '';
      if ('po_mode' in patch || 'po_fixed' in patch) s.po_user_set = true;
      if ('remarks' in patch) s.remarks = patch.remarks || '';
      return clone({ id: s.id, unit: s.unit, po_mode: s.po_mode, po_fixed: s.po_fixed, po_user_set: s.po_user_set, remarks: s.remarks });
    },

    async salesDay(date = null) {
      const dates = [...new Set(db.sales.map((s) => s.sale_date))].sort().reverse();
      const d = date || dates[0] || null;
      const order = { HSD: 0, MS: 1, OTHER: 2, XG: 3 };
      const bills = db.sales.filter((s) => s.sale_date === d)
        .sort((a, b) => order[a.product] - order[b.product] || a.seq - b.seq || a.id - b.id)
        .map((s) => ({
          id: s.id, product: s.product, bill_no: s.bill_no, vehicle: s.vehicle, qty: s.qty, rate: s.rate,
          amount: s.amount, customer: s.customer, item: s.item, source: s.source,
        }));
      return clone({ date: d, dates: dates.slice(0, 120), bills });
    },

    async salesRange(from, to) {
      if (!from || !to || to < from) fail('Pick a From date on or before the To date.');
      const order = { HSD: 0, MS: 1, OTHER: 2, XG: 3 };
      return clone(db.sales.filter((s) => s.sale_date >= from && s.sale_date <= to)
        .sort((a, b) => order[a.product] - order[b.product] || a.seq - b.seq || a.id - b.id)
        .map((s) => ({
          id: s.id, product: s.product, bill_no: s.bill_no, sale_date: s.sale_date, vehicle: s.vehicle, qty: s.qty,
          rate: s.rate, amount: s.amount, customer: s.customer, item: s.item, seq: s.seq, unit: s.unit,
        })));
    },

    async tankerList() {
      return clone(db.tanker);
    },

    async setting(key) {
      return clone(db.settings[key] ?? null);
    },

    async setSetting(key, value) {
      if (!['slip_stamp', 'statement_stamp', 'slip_company', 'pi_stamp', 'quote_stamp', 'cn_stamp', 'letter_stamp', 'mac_uploads', 'bank_details', 'bill_setups'].includes(key)) fail(`Unknown setting ${key}.`);
      if (value == null) delete db.settings[key]; else db.settings[key] = clone(value);
    },

    async statementData(from, to) {
      if (!from || !to || to < from) fail('Pick a From date on or before the To date.');
      const ledgerCustomers = db.customers.filter((c) => c.ledger && !c.bulk_group && !c.archived)
        .sort((a, b) => a.name.localeCompare(b.name));
      const order = { HSD: 0, MS: 1, OTHER: 2, XG: 3 };
      return clone({
        customers: ledgerCustomers.map((c) => ({
          id: c.id, name: c.name, key: c.customer_key, ledger: c.ledger, title: c.title || '',
          bill_address: c.bill_address || '', gstin: c.gstin, layout: c.layout || null, opening: balanceBefore(c.customer_key, from),
        })),
        sales: db.sales.filter((x) => x.sale_date >= from && x.sale_date <= to)
          .sort((a, b) => order[a.product] - order[b.product] || a.seq - b.seq || a.id - b.id)
          .map((x) => ({
            id: x.id, product: x.product, bill_no: x.bill_no, sale_date: x.sale_date, vehicle: x.vehicle, qty: x.qty,
            rate: x.rate, amount: x.amount, customer: x.customer, key: x.customer_key, item: x.item, seq: x.seq,
          })),
        payments: db.payments.filter((x) => x.pay_date >= from && x.pay_date <= to)
          .sort((a, b) => a.pay_date.localeCompare(b.pay_date) || a.seq - b.seq || a.id - b.id)
          .map((x) => ({ pay_date: x.pay_date, key: x.customer_key, amount: x.amount })),
      });
    },

    async saveOpening(month) {
      const m = `${month.slice(0, 7)}-01`;
      let n = 0;
      for (const c of db.customers.filter((x) => x.ledger && !x.bulk_group && !x.archived)) {
        const amount = balanceBefore(c.customer_key, m, true);
        const i = db.opening.findIndex((o) => o.customer_key === c.customer_key && o.month === m);
        const row = { customer_key: c.customer_key, month: m, customer: c.name, amount, source: 'app' };
        if (i >= 0) db.opening[i] = row; else db.opening.push(row);
        n += 1;
      }
      return { month: m, customers: n };
    },

    async appPaymentsCheck(rows) {
      if (!Array.isArray(rows) || rows.length > 2000) fail('Send at most 2000 payments at a time.');
      return rows.map((x) => {
        const key = normKey(x.customer);
        const logged = db.payments.some((p) => p.source === 'payments_app' && p.source_ref === trim(x.ref));
        const inExcel = db.payments.some((p) => p.source === 'master_ledger' && p.pay_date === x.pay_date
          && p.customer_key === key && Number(p.amount) === Number(x.amount));
        const discarded = db.discarded.has(trim(x.ref));
        return { ref: x.ref, state: logged ? 'logged' : discarded ? 'discarded' : inExcel ? 'in_excel' : 'new', known: db.customers.some((c) => c.customer_key === key) };
      });
    },

    async appPaymentsLog(rows) {
      if (!Array.isArray(rows) || rows.length > 2000) fail('Send at most 2000 payments at a time.');
      const imp = logImport('payments_app', 'Payments app');
      let added = 0;
      for (const x of rows) {
        const ref = trim(x.ref);
        if (!ref || !x.pay_date || x.amount == null || !(Number(x.amount) > 0) || !trim(x.customer)) continue;
        if (db.discarded.has(ref) || db.payments.some((p) => p.source === 'payments_app' && p.source_ref === ref)) continue;
        db.payments.push({
          id: nextId('payments'), pay_date: x.pay_date, customer: trim(x.customer), customer_key: normKey(x.customer),
          amount: Number(x.amount), mode: trim(x.mode), source: 'payments_app', source_ref: ref, seq: 0, tds: null,
          shortage: null, remarks: '', import_id: imp.id, created_at: now(),
        });
        added += 1;
      }
      imp.counts = { payments: added };
      return { added, sent: rows.length, import_id: imp.id };
    },

    async appPaymentsList() {
      return clone(db.payments.filter((p) => p.source === 'payments_app')
        .sort((a, b) => b.pay_date.localeCompare(a.pay_date) || b.id - a.id)
        .map((p) => ({ id: p.id, pay_date: p.pay_date, customer: p.customer, amount: p.amount, mode: p.mode, ref: p.source_ref, created_at: p.created_at })));
    },

    async appPaymentsDelete(id) {
      db.payments = db.payments.filter((p) => !(p.id === id && p.source === 'payments_app'));
    },

    async appPaymentsDiscard(x) {
      const ref = trim(x.ref);
      if (!ref) fail('Which entry?');
      if (!db.discarded.has(ref)) db.discarded.set(ref, { ref, pay_date: x.pay_date, customer: x.customer || '', amount: x.amount });
      db.payments = db.payments.filter((p) => !(p.source === 'payments_app' && p.source_ref === ref));
    },

    async appPaymentsRestore(ref) {
      db.discarded.delete(trim(ref));
    },

    // same shape as ledger_dashboard() in SQL
    async dashboard(from, to) {
      if (!from || !to || to < from) fail('Pick a From date on or before the To date.');
      const today = new Date().toISOString().slice(0, 10);
      const sum = new Map();
      for (const s of db.sales.filter((x) => x.sale_date >= from && x.sale_date <= to)) {
        const k = `${s.sale_date}|${s.product}|${s.customer_key}`;
        const a = sum.get(k) || [s.sale_date, s.product, s.customer_key, 0, 0, 0];
        a[3] += Number(s.qty) || 0; a[4] += Number(s.amount) || 0; a[5] += 1;
        sum.set(k, a);
      }
      const shift = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
      const rsp = new Map();
      for (const s of db.sales.filter((x) => ['HSD', 'MS', 'XG'].includes(x.product) && Number(x.rate) > 0
        && x.sale_date >= shift(from, -15) && x.sale_date <= shift(to, 15))) {
        const k = `${s.sale_date}|${s.product}`;
        if (!rsp.has(k) || Number(s.rate) > rsp.get(k)[2]) rsp.set(k, [s.sale_date, s.product, Number(s.rate)]);
      }
      const pays = new Map();
      for (const p of db.payments.filter((x) => x.pay_date >= from && x.pay_date <= to)) {
        const k = `${p.pay_date}|${p.customer_key}`;
        const a = pays.get(k) || [p.pay_date, p.customer_key, 0];
        a[2] += Number(p.amount) || 0;
        pays.set(k, a);
      }
      const byDate = (a, b) => a[0].localeCompare(b[0]);
      const round = (n) => Math.round(n * 100) / 100;
      const outstanding = [
        ...db.customers.filter((c) => c.ledger && !c.bulk_group && !c.archived)
          .map((c) => ['c', c.customer_key, balanceBefore(c.customer_key, shift(today, 1))]),
        ...db.groups.map((g) => {
          const members = new Set(db.customers.filter((c) => c.bulk_group === g.code).map((c) => c.customer_key));
          const since = g.period_from || '1900-01-01';
          const sales = db.sales.filter((s) => members.has(s.customer_key) && s.sale_date >= since && s.sale_date <= today)
            .reduce((a, s) => a + (Number(s.amount) || 0) - (Number(s.tds) || 0) - (Number(s.shortage) || 0), 0);
          const paid = db.payments.filter((p) => members.has(p.customer_key) && p.pay_date >= since && p.pay_date <= today)
            .reduce((a, p) => a + (Number(p.amount) || 0) + (Number(p.tds) || 0) + (Number(p.shortage) || 0), 0);
          return ['g', g.code, round((Number(g.opening) || 0) + sales - paid)];
        }),
      ].sort((a, b) => b[2] - a[2]);
      return clone({
        today,
        sales: [...sum.values()].sort(byDate),
        rsp: [...rsp.values()].sort(byDate),
        payments: [...pays.values()].sort(byDate),
        customers: db.customers.filter((c) => !c.archived).sort((a, b) => a.name.localeCompare(b.name))
          .map((c) => [c.customer_key, c.name, c.ledger, c.bulk_group]),
        groups: [...db.groups].sort((a, b) => a.code.localeCompare(b.code)).map((g) => [g.code, g.title]),
        outstanding,
      });
    },

    // Loans & EMI — same rules as ledger_loans_list() / _save / _delete / _mark in SQL
    async loans() {
      return clone([...db.loans.values()].sort((a, b) => String(a.loan.veh || '').localeCompare(String(b.loan.veh || '')) || a.lan.localeCompare(b.lan))
        .map((l) => ({ ...l.loan, lan: l.lan, unpaid: l.unpaid, updated_at: l.updated_at, updated_by: email })));
    },
    async saveLoan(loan, unpaid = null, oldLan = null) {
      const lan = trim(loan && loan.lan);
      const old = trim(oldLan) || null;
      if (!lan) fail('The loan needs its account / agreement no.');
      if (!Array.isArray(loan.rows) || !loan.rows.length) fail('The loan has no EMIs.');
      if (loan.rows.length > 480) fail('Too many EMIs (at most 480).');
      const keep = (db.loans.get(old || lan) || {}).unpaid;
      if (old && old !== lan) {
        if (db.loans.has(lan)) fail(`Loan ${lan} is already saved.`);
        db.loans.delete(old);
      }
      const rest = clone(loan);
      ['lan', 'unpaid', 'updated_at', 'updated_by'].forEach((k) => delete rest[k]);
      db.loans.set(lan, { lan, loan: rest, unpaid: [...new Set(unpaid || keep || [])].sort((a, b) => a - b), updated_at: new Date().toISOString() });
      return { lan };
    },
    async deleteLoan(lan) {
      if (!db.loans.delete(trim(lan))) fail(`No loan ${lan}.`);
    },
    async markLoan(lan, n, unpaid) {
      const l = db.loans.get(trim(lan));
      if (!l) fail(`No loan ${lan}.`);
      const set = new Set(l.unpaid.filter((x) => x !== n));
      if (unpaid) set.add(n);
      l.unpaid = [...set].sort((a, b) => a - b);
      return clone(l.unpaid);
    },

    // same shape as ledger_payments_range() in SQL
    async paymentsRange(from, to) {
      if (!from || !to || to < from) fail('Pick a From date on or before the To date.');
      return clone(db.payments.filter((x) => x.pay_date >= from && x.pay_date <= to)
        .sort((a, b) => a.pay_date.localeCompare(b.pay_date) || a.seq - b.seq || a.id - b.id)
        .map((x) => ({ id: x.id, pay_date: x.pay_date, customer: customerByKey(x.customer_key)?.name || x.customer, key: x.customer_key,
          amount: x.amount, mode: x.mode || '', remarks: x.remarks || '', source: x.source })));
    },

    // same shape as ledger_account() in SQL
    async account(key, group, from, to) {
      const bySaleOrder = (a, b) => a.sale_date.localeCompare(b.sale_date) || a.product.localeCompare(b.product) || a.seq - b.seq || a.id - b.id;
      const byPayOrder = (a, b) => a.pay_date.localeCompare(b.pay_date) || a.seq - b.seq || a.id - b.id;
      if (group) {
        const g = db.groups.find((x) => x.code === group);
        if (!g) fail(`No bulk ledger ${group}.`);
        const since = g.period_from || '1900-01-01';
        const until = to || '2999-12-31';
        const members = db.customers.filter((c) => c.bulk_group === g.code);
        const keys = new Set(members.map((c) => c.customer_key));
        return clone({
          kind: 'bulk',
          group: { code: g.code, title: g.title, kind: g.kind, units: g.units, period_from: g.period_from, opening: g.opening, layout: g.layout || null },
          members: members.map((m) => ({ key: m.customer_key, name: m.name })).sort((a, b) => a.name.localeCompare(b.name)),
          sales: db.sales.filter((x) => keys.has(x.customer_key) && x.sale_date >= since && x.sale_date <= until).sort(bySaleOrder)
            .map((x) => ({ id: x.id, product: x.product, bill_no: x.bill_no, sale_date: x.sale_date, qty: x.qty, rate: x.rate, amount: x.amount,
              customer: x.customer, item: x.item, seq: x.seq, unit: x.unit || '', tds: x.tds ?? null, shortage: x.shortage ?? null, remarks: x.remarks || '' })),
          payments: db.payments.filter((x) => keys.has(x.customer_key) && x.pay_date >= since && x.pay_date <= until).sort(byPayOrder)
            .map((x) => ({ id: x.id, pay_date: x.pay_date, customer: x.customer, amount: x.amount, mode: x.mode || '', tds: x.tds ?? null, shortage: x.shortage ?? null, remarks: x.remarks || '', unit: x.unit || '', seq: x.seq })),
        });
      }
      const c = db.customers.find((x) => x.customer_key === key);
      if (!c) fail(`No customer ${key}.`);
      if (!from || !to || to < from) fail('Pick a From date on or before the To date.');
      const dates = [...db.sales.filter((x) => x.customer_key === key).map((x) => x.sale_date),
        ...db.payments.filter((x) => x.customer_key === key).map((x) => x.pay_date)].sort();
      return clone({
        kind: 'retail',
        customer: { key, name: c.name, ledger: c.ledger, title: c.title || '', bill_address: c.bill_address || '', gstin: c.gstin,
          layout: c.layout || null, opening: balanceBefore(key, from) },
        sales: db.sales.filter((x) => x.customer_key === key && x.sale_date >= from && x.sale_date <= to).sort(bySaleOrder)
          .map((x) => ({ id: x.id, product: x.product, bill_no: x.bill_no, sale_date: x.sale_date, vehicle: x.vehicle, qty: x.qty,
            rate: x.rate, amount: x.amount, customer: x.customer, key, item: x.item, seq: x.seq })),
        payments: db.payments.filter((x) => x.customer_key === key && x.pay_date >= from && x.pay_date <= to).sort(byPayOrder)
          .map((x) => ({ pay_date: x.pay_date, key, amount: x.amount, mode: x.mode || '', remarks: x.remarks || '' })),
        first: dates[0] || null,
      });
    },

    // same rules as ledger_tanker_import() / ledger_pi_*() in SQL
    async tankerImport(fileName, p) {
      if (!p || typeof p.data !== 'object' || !p.data) fail('Nothing to import — choose the Tanker Billing workbook.');
      const imp = logImport('tanker_billing', fileName);
      let customers = 0;
      if ((p.customers || []).length) {
        const seen = new Set();
        db.tanker = [];
        p.customers.forEach((t, i) => {
          const company = trim(t.company);
          if (!company || seen.has(company)) return;
          seen.add(company);
          db.tanker.push({
            company, hsd_rate: t.hsd_rate ?? null, address: t.address || [], payment: t.payment || [], po_label: t.po_label || '',
            po_no: t.po_no || '', price_tier: t.price_tier || '', seq: i + 1, updated_at: now(),
          });
        });
        customers = db.tanker.length;
      }
      db.settings.tanker_billing = { ...clone(p.data), file_name: fileName || '', imported_at: now(), by_email: email };
      let images = 0;
      for (const k of ['pi_letterhead', 'pi_stamp', 'quote_letterhead', 'quote_stamp', 'cn_letterhead', 'cn_stamp']) {
        const url = p.images && p.images[k];
        if (typeof url === 'string' && url.startsWith('data:image/')) {
          db.settings[k] = { data_url: url, name: 'Tanker Billing workbook' };
          images++;
        }
      }
      let piNew = 0; let piUpd = 0; let piKept = 0;
      for (const r of p.pi_log || []) {
        const no = trim(r.pi_no);
        if (!no) continue;
        const old = db.proforma.find((x) => x.pi_no.trim().toLowerCase() === no.toLowerCase());
        if (old && old.source === 'app') { piKept++; continue; }
        if (old && JSON.stringify(piRow(old)) === JSON.stringify(piRow({ ...r, pi_no: no })) && (old.printed_by || '') === (r.printed_by || '')) continue;
        let id;
        if (old) { id = old.id; piUpd++; } else {
          id = r.log_id > 0 && !db.proforma.some((x) => x.id === r.log_id) ? r.log_id : Math.max(0, ...db.proforma.map((x) => x.id)) + 1;
          piNew++;
        }
        const row = { ...piRow({ ...r, pi_no: no }), id, printed_at: r.printed_at || now(), printed_by: r.printed_by || '', source: 'workbook', doc: null };
        db.proforma = db.proforma.filter((x) => x.id !== id).concat(row).sort((a, b) => a.id - b.id);
      }
      // the credit notes' log: the workbook's; one made in the app with the same number stays the app's
      let cn = 0; let cnKept = 0;
      for (const r of p.cn_log || []) {
        const no = trim(r.cn_no);
        if (!no) continue;
        const old = db.creditNotes.find((x) => x.cn_no.trim().toLowerCase() === no.toLowerCase());
        if (old && old.source === 'app') { cnKept++; continue; }
        const id = old ? old.id : r.log_id > 0 && !db.creditNotes.some((x) => x.id === r.log_id) ? r.log_id : Math.max(0, ...db.creditNotes.map((x) => x.id)) + 1;
        const row = { id, cn_no: no, cn_date: r.cn_date || null, customer: trim(r.customer), credit: r.credit ?? null, row: clone(r.row || {}), doc: null,
          printed_at: r.printed_at || now(), printed_by: r.printed_by || '', reprints: Math.max(old ? old.reprints : 0, r.reprints || 0),
          last_reprint: r.last_reprint || (old ? old.last_reprint : null), source: 'workbook' };
        db.creditNotes = db.creditNotes.filter((x) => x.id !== id).concat(row).sort((a, b) => a.id - b.id);
        cn++;
      }
      const check = (p.data && p.data.pi_check) || {};
      imp.counts = {
        customers, pi_new: piNew, pi_updated: piUpd, pi_kept: piKept, images, cn, cn_kept: cnKept,
        pi_differ: (check.differ || []).length, pi_not_in_excel: (check.missing_in_excel || []).length,
      };
      return { customers, pi_new: piNew, pi_updated: piUpd, pi_kept: piKept, images, cn, cn_kept: cnKept, import_id: imp.id };
    },

    async piList() {
      return clone(db.proforma);
    },

    async piSave(pi, replace = false) {
      const no = trim(pi.pi_no);
      if (!no) fail('Proforma Invoice No. is blank.');
      if (!trim(pi.customer)) fail('Buyer is blank.');
      if (!(Number(pi.qty) > 0)) fail('Quantity is missing or zero.');
      const old = db.proforma.find((x) => x.pi_no.trim().toLowerCase() === no.toLowerCase());
      if (old && !replace) return { status: 'exists', existing: clone(old) };
      const id = old ? old.id : Math.max(0, ...db.proforma.map((x) => x.id)) + 1;
      const row = {
        ...piRow({ ...pi, pi_no: no }), id, printed_at: now(), printed_by: pi.printed_by || email, source: 'app',
        doc: pi.doc && typeof pi.doc === 'object' ? clone(pi.doc) : null,
      };
      db.proforma = db.proforma.filter((x) => x.id !== id).concat(row).sort((a, b) => a.id - b.id);
      return { status: old ? 'replaced' : 'logged', row: clone(row) };
    },

    // the Mac's uploads: none in the demo (seed.macUploads for tests: [{name, updated_at, size, bytes}])
    async macUploads() {
      return (seed.macUploads || []).map(({ name, updated_at, size }) => ({ name, updated_at, size }));
    },
    async macUploadFile(name) {
      const u = (seed.macUploads || []).find((x) => x.name === name);
      if (!u) fail(`No upload ${name}.`);
      if (u.url) return (await fetch(u.url)).blob();
      return new Blob([u.bytes || '']);
    },

    // Credit notes — same rules as ledger_cn_list / _save / _reprinted / _delete in SQL
    async cnList() {
      return clone(db.creditNotes);
    },
    async cnSave(cn) {
      const no = trim(cn && cn.cn_no);
      if (!no) fail('Enter the Credit Note No.');
      if (!trim(cn.customer)) fail('Select a customer.');
      if (!(Number(cn.credit) > 0)) fail('The credit amount is missing or zero.');
      const old = db.creditNotes.find((x) => x.cn_no.trim().toLowerCase() === no.toLowerCase());
      if (old) return { status: 'exists', existing: clone(old) };
      const id = Math.max(0, ...db.creditNotes.map((x) => x.id)) + 1;
      const row = { id, cn_no: no, cn_date: cn.cn_date || null, customer: trim(cn.customer), credit: Number(cn.credit), row: { ...clone(cn.row || {}), 'Log ID': id },
        doc: cn.doc && typeof cn.doc === 'object' ? clone(cn.doc) : null, printed_at: now(), printed_by: cn.printed_by || email, reprints: 0, last_reprint: null, source: 'app' };
      db.creditNotes.push(row);
      return { status: 'logged', row: clone(row) };
    },
    async cnReprinted(id) {
      const r = db.creditNotes.find((x) => x.id === id);
      if (!r) fail(`No credit note ${id}.`);
      r.reprints += 1;
      r.last_reprint = now();
      return clone(r);
    },
    async cnDelete(id) {
      if (!db.creditNotes.some((x) => x.id === id)) fail(`No credit note ${id}.`);
      db.creditNotes = db.creditNotes.filter((x) => x.id !== id);
    },

    async piDelete(id) {
      if (!db.proforma.some((x) => x.id === id)) fail(`No PI Log entry ${id}.`);
      db.proforma = db.proforma.filter((x) => x.id !== id);
    },

    // the Register — same rules as ledger_register_get / _import in SQL
    async register() {
      return clone(db.register);
    },
    async registerImport(kind, fileName, doc, log = {}) {
      let key;
      if (kind === 'dsr' || kind === 'stock') {
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(doc && doc.month))) fail('The workbook\'s month wasn\'t found (its title should read like "DIESEL MONTH OF NOVEMBER 2026").');
        key = `${kind}:${doc.month}`;
      } else if (kind === 'dipchart') key = 'dipchart';
      else fail(`Unknown register workbook ${kind}.`);
      if (!doc || typeof doc !== 'object' || Array.isArray(doc)) fail('Nothing to save.');
      const bad = Object.keys(log || {}).find((k) => !/^\d{4}-\d{2}-\d{2}\|(mac|log|chart)$/.test(k));
      if (bad) fail(`Bad tank log entry ${bad}.`);
      const meta = { file_name: fileName || '', updated_at: now(), updated_by: email };
      db.register[key] = { data: clone(doc), ...meta };
      if (log && Object.keys(log).length) db.register.tanklog = { data: { ...((db.register.tanklog || {}).data || {}), ...clone(log) }, ...meta };
      return { key, month: doc.month || null, mornings: Object.keys(log || {}).length };
    },

    async registerSave(key, data) {
      if (!/^((dips|adjust):\d{4}-(0[1-9]|1[0-2])|inspections)$/.test(String(key || ''))) fail(`Unknown register entry ${key}.`);
      if (!data || typeof data !== 'object' || Array.isArray(data)) fail('Nothing to save.');
      db.register[key] = { data: clone(data), file_name: '', updated_at: now(), updated_by: email };
      return { key };
    },

    async imports(limit = 20) {
      return clone([...db.imports].reverse().slice(0, Math.max(1, Math.min(limit || 20, 200))));
    },
  };

  if (seed.master) api.importMaster(seed.master.fileName || 'Demo Master Ledger.xlsm', seed.master.payload);
  for (const d of seed.daybooks || []) api.importDaybook(d.fileName, d.rows);
  for (const d of seed.edits || []) d(api, db);
  for (const l of seed.loans || []) api.saveLoan(l, l.unpaid || []);
  for (const r of seed.register || []) api.registerImport(r.kind, r.fileName, r.doc, r.log);
  return api;
}
