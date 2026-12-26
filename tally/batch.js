/* =====================================================================
 * Vriddhi Fuels — invoices from an Excel sheet, for the Tally Voucher app.
 * ---------------------------------------------------------------------
 * One row of the sheet is one invoice. This module makes the template,
 * reads a filled sheet (the template, or any sheet with similar headings)
 * and checks every row; the screen in index.html shows the result and
 * saves the ticked rows together, numbered one after another.
 *
 * Pure logic, no DOM — it also runs under Node for testing. Exposed as
 * window.VFBatch.
 * ===================================================================== */
(function (global) {
"use strict";

var MAX = 200;           // invoices saved at a time (tally_save_vouchers)
var TEMPLATE_ROWS = 100;  // rows the template offers filled with date, customer and rate
var PRODUCTS = [["hsd", "Diesel"], ["ms", "Petrol"], ["xg", "XtraGreen"]];

/* ---------------- reading cells ---------------- */

function plain(s){ return String(s == null ? "" : s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }

// Headings accepted for each column, in plain() form.
var HEADINGS = {
  date:    ["date", "bill date", "invoice date", "dt", "date dd mm yyyy"],
  party:   ["customer", "party", "party name", "customer name", "name", "ledger", "company"],
  product: ["product", "item", "fuel"],
  vehicle: ["vehicle", "vehicle no", "vehicle number", "truck", "truck no", "lorry", "lorry no", "tanker no", "gadi no"],
  qty:     ["litres", "liters", "litre", "liter", "ltr", "ltrs", "lt", "qty", "quantity", "qty ltr", "qty l", "quantity ltr", "quantity litres"],
  rate:    ["rate", "price", "rate per litre", "price per litre", "rate ltr", "price ltr", "rate rs", "rs ltr"],
  bill:    ["bill amount", "bill amount rs", "bill", "bill total", "amount", "amount rs", "total", "total amount", "net amount", "value"]
};
function heading(cell){
  var t = plain(cell);
  for (var k in HEADINGS) if (HEADINGS[k].indexOf(t) !== -1) return k;
  return "";
}

// The heading row and its columns: the first row naming litres or the bill
// amount and at least one more column. null when there is none.
function findHeadings(rows){
  for (var r = 0; r < Math.min(rows.length, 25); r++){
    var cols = {}, n = 0;
    (rows[r] || []).forEach(function(cell, c){
      var k = heading(cell);
      if (k && !(k in cols)){ cols[k] = c; n++; }
    });
    if (n >= 2 && ("qty" in cols || "bill" in cols)) return { row: r, cols: cols };
  }
  return null;
}

var MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function iso(y, m, d){
  if (y < 100) y += 2000;
  var t = new Date(Date.UTC(y, m - 1, d));
  if (y < 2000 || y > 2100 || t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return "";
  return t.toISOString().slice(0, 10);
}
// An Excel date cell (serial number) or a typed date, day first as in India.
// "" when it cannot be read.
function readDate(cell, date1904){
  if (typeof cell === "number"){
    if (!(cell > 30000 && cell < 80000)) return "";
    var t = new Date(Math.round((Math.floor(cell) - 25569 + (date1904 ? 1462 : 0)) * 86400000));
    return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  var s = String(cell == null ? "" : cell).trim(), m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s))) return iso(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{1,2})[\/.\- ](\d{1,2})[\/.\- ](\d{2}|\d{4})$/.exec(s))) return iso(+m[3], +m[2], +m[1]);
  if ((m = /^(\d{1,2})[\/.\- ]?([a-z]{3})[a-z]*[\/.\-, ]*(\d{2}|\d{4})$/i.exec(s))){
    var mon = MONTHS.indexOf(m[2].toLowerCase());
    return mon < 0 ? "" : iso(+m[3], mon + 1, +m[1]);
  }
  return "";
}
// A number as typed or formatted ("₹2,800.00", "27.8 L"); null when blank, NaN when unreadable.
function readNumber(cell){
  if (typeof cell === "number") return cell;
  var s = String(cell == null ? "" : cell).trim();
  if (!s) return null;
  s = s.replace(/^(₹|rs\.?|inr)\s*/i, "").replace(/\s*(l|lt|ltr|ltrs|litres?|liters?|\/-)\.?$/i, "").replace(/,/g, "");
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}
function readProduct(cell){
  var t = plain(cell);
  if (!t) return "hsd";
  if (/^(hsd|diesel|high speed diesel|hsd credit)$/.test(t)) return "hsd";
  if (/^(ms|petrol|motor spirit|ms credit)$/.test(t)) return "ms";
  if (/^(xg|xtragreen|xtra green|xtragreen diesel|xtra green diesel|xg credit)$/.test(t)) return "xg";
  return "";
}
function readVehicle(cell){ return String(cell == null ? "" : cell).toUpperCase().replace(/[\s\-.]+/g, ""); }

// The sheet's rows as typed: {rows: [{line, party, date, …raw cells}], columns, skipped}.
// A row with no vehicle, litres or amount is an unused template row; a Total row is not an invoice.
function readSheet(cells, date1904){
  var head = findHeadings(cells);
  if (!head) return null;
  var c = head.cols, out = [];
  for (var r = head.row + 1; r < cells.length; r++){
    var row = cells[r] || [];
    var at = function(k){ return k in c ? row[c[k]] : undefined; };
    var blank = function(k){ var v = at(k); return v == null || String(v).trim() === ""; };
    if (blank("vehicle") && blank("qty") && blank("bill")) continue;
    if (row.some(function(v){ return /^(grand |sub ?)?total\s*:?$/i.test(String(v == null ? "" : v).trim()); })) continue;
    out.push({ line: r + 1, dateCell: at("date"), date: blank("date") ? "" : readDate(at("date"), date1904), dateBlank: blank("date"),
      party: String(at("party") == null ? "" : at("party")).replace(/\s+/g, " ").trim(), seriesKey: readProduct(at("product")),
      productCell: at("product"), vehicle: readVehicle(at("vehicle")), qty: readNumber(at("qty")), rate: readNumber(at("rate")), bill: readNumber(at("bill")) });
  }
  return { rows: out, columns: c, headingLine: head.row + 1 };
}

/* ---------------- one invoice's amounts ---------------- */

// What Tally's invoice entry calculates: litres (3 decimals) × rate, rounded to the paisa.
// Whole numbers throughout, so no binary fraction ever tips a half paisa the wrong way.
function lineAmount(qty, rate){ return Math.round(Math.round(qty * 1000) * Math.round(rate * 100) / 1000) / 100; }
// The fewest litres, to the pump's 2 decimals, whose amount reaches the bill.
function litresFor(bill, rate){ return Math.ceil((Math.round(bill * 100) * 100 - 50) / Math.round(rate * 100)) / 100; }

// The amount is always Tally's own litres × rate, so Tally has no reason to change the rate.
// The round-off is what is left above the bill: always less, never added.
// - Bill amount only: litresFor() (₹2,000 at 100.74 is 19.86 L = 2000.70, round off −0.70).
// - Litres and bill amount: those litres; 0.01 L is added when they fall just short
//   (27.79 L is 2799.56; 27.80 L is 2800.57, round off −0.57, as billed in Tally by hand).
//   Litres further off are a wrong figure.
// - Litres only: whole litres (30 L = 3022.20) are billed as they are; otherwise paise are
//   dropped unless `habit` is "none" (this customer's bills are kept with paise).
function amounts(qty, rate, bill, habit){
  var out = { qty: qty, note: "" };
  if (bill != null){
    var need = litresFor(bill, rate), step = Math.max(1, rate / 100 + 0.01);
    if (qty == null) out.qty = need;
    else if (lineAmount(qty, rate) < bill && Math.round((need - qty) * 1000) <= 10){
      out.qty = need;
      out.note = "Litres " + money(qty, 3) + " → " + money(need, 3) + ": " + money(qty, 3) + " L is only ₹" + money(lineAmount(qty, rate)) + ", and the round off is never added";
    }
    out.itemAmt = lineAmount(out.qty, rate);
    if (out.itemAmt < bill || out.itemAmt - bill > step)
      return { error: money(qty, 3) + " L × ₹" + money(rate) + " is ₹" + money(out.itemAmt) + ", but the bill amount says ₹" + money(bill) + " (that is " + money(need, 3) + " L)" };
    out.partyAmt = bill;
  } else {
    out.itemAmt = lineAmount(qty, rate);
    out.partyAmt = Number.isInteger(qty) || habit === "none" ? out.itemAmt : Math.floor(out.itemAmt);
  }
  out.roff = Math.round((out.partyAmt - out.itemAmt) * 100) / 100;
  return out;
}
// How a customer's bills by part litres were made: "down" (paise dropped), "none" (kept) or "" (not known).
// vouchers: [{dateISO, party, qty, itemAmt, roff}]; the latest one that shows it decides.
function habit(vouchers, party){
  var best = null;
  vouchers.forEach(function(v){
    if (v.party !== party || !(v.qty > 0) || Number.isInteger(Number(v.qty)) || (!v.roff && Number.isInteger(Number(v.itemAmt)))) return;
    if (!best || v.dateISO >= best.dateISO) best = v;
  });
  return !best ? "" : best.roff ? "down" : "none";
}
function money(n, places){
  return Number(n).toLocaleString("en-IN", { minimumFractionDigits: places ? 0 : 2, maximumFractionDigits: places || 2 });
}
function dmy(d){ return String(d || "").split("-").reverse().join("/"); }
function year(d){ var p = d.split("-"); return Number(p[0]) - (Number(p[1]) < 4 ? 1 : 0); }
function daysBetween(a, b){ return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }
function sameInvoice(v){
  return [v.seriesKey, plain(v.party), v.dateISO, readVehicle(v.vehicle), Number(v.partyAmt).toFixed(2)].join("|");
}

/* ---------------- checking the sheet ----------------
   o: {sheet: readSheet(), party (for rows without a customer), date (for rows without a date),
       names: {name in the sheet: customer chosen}, today, customers: [names], hasMaster(name),
       vouchers: [{seriesKey, number, dateISO, party, vehicle, partyAmt}] (already in the app),
       rate(party, seriesKey, date) -> {rate, from}, habit(party): see habit(), normName}
   -> {rows (in invoice order), unknown: [customer names not found], notes: []}
   A row: {line, seriesKey, dateISO, party, vehicle, qty, rate, itemAmt, partyAmt, roff,
           error ("" when it can be saved), warnings: [], pick} */
function check(o){
  var norm = o.normName || plain, byExact = {}, byNorm = {};
  o.customers.forEach(function(n){
    byExact[n.toLowerCase()] = n;
    var k = norm(n);
    byNorm[k] = k in byNorm && byNorm[k] !== n ? null : n;   // two customers alike: never guessed
  });
  function customer(name){
    if (!name) return o.party || "";
    if (o.names && o.names[name]) return o.names[name];
    return byExact[name.toLowerCase()] || byNorm[norm(name)] || "";
  }
  var had = {}, latest = {}, before = {};
  o.vouchers.forEach(function(v){
    var k = sameInvoice(v);
    had[k] = (had[k] || 0) + 1;
    // the customer's bills by vehicle and amount, to notice an earlier day's rows left in the sheet
    if (readVehicle(v.vehicle)){
      var b = sameInvoice(Object.assign({}, v, { dateISO: "" }));
      if (!before[b] || v.dateISO > before[b].dateISO) before[b] = v;
    }
    if (!latest[v.seriesKey] || v.dateISO > latest[v.seriesKey].dateISO) latest[v.seriesKey] = v;
  });
  var unknown = {}, inSheet = {};
  var rows = o.sheet.rows.map(function(s){
    var r = { line: s.line, seriesKey: s.seriesKey, dateISO: s.dateBlank ? (o.date || "") : s.date, party: customer(s.party),
      sheetParty: s.party, vehicle: s.vehicle, qty: 0, rate: 0, itemAmt: 0, partyAmt: 0, roff: 0, error: "", warnings: [], pick: true };
    function fail(text){ if (!r.error) r.error = text; }
    if (!r.party){
      if (s.party){ unknown[s.party] = 1; fail("“" + s.party + "” is not in the customer list"); }
      else fail("No customer");
    }
    if (!r.seriesKey) fail("Product “" + s.productCell + "” is not Diesel, Petrol or XtraGreen");
    if (!r.dateISO) fail(s.dateBlank ? "No date" : "The date “" + s.dateCell + "” could not be read (use dd/mm/yyyy)");
    else if (r.dateISO > o.today) fail("The date " + dmy(r.dateISO) + " is in the future");
    else if (year(r.dateISO) !== year(o.today)) fail(dmy(r.dateISO) + " is in another financial year");
    else if (daysBetween(r.dateISO, o.today) > 1) r.warnings.push("Dated " + dmy(r.dateISO) + ", " + daysBetween(r.dateISO, o.today) + " days ago");
    [["Litres", s.qty], ["Rate", s.rate], ["Bill amount", s.bill]].forEach(function(x){
      if (x[1] !== null && !(x[1] > 0)) fail(x[0] + " is not a number above zero");
    });
    if (s.qty === null && s.bill === null) fail("Neither litres nor bill amount is filled");
    if (r.error) return finish(r);
    var last = o.rate(r.party, r.seriesKey, r.dateISO);
    r.rate = Math.round((s.rate === null ? last.rate : s.rate) * 100) / 100;
    if (s.rate === null) r.warnings.push("Rate ₹" + money(r.rate) + " from " + last.from);
    else if (last.known && Math.abs(r.rate - last.rate) >= 0.005) r.warnings.push("Rate ₹" + money(r.rate) + "; the last was ₹" + money(last.rate));
    var qty = s.qty === null ? null : Math.round(s.qty * 1000) / 1000, bill = s.bill === null ? null : Math.round(s.bill * 100) / 100;
    var a = amounts(qty, r.rate, bill, s.bill === null && o.habit ? o.habit(r.party) : "");
    if (a.error || !(a.qty > 0 && a.itemAmt > 0)){ fail(a.error || "The amount is too small"); return finish(r); }
    r.qty = a.qty; r.itemAmt = a.itemAmt; r.partyAmt = a.partyAmt; r.roff = a.roff;
    if (a.note) r.warnings.push(a.note);
    if (!o.hasMaster(r.party)) r.warnings.push("Not in the Master import: Tally gets it only after the next Master import");
    var k = sameInvoice(r);
    if (had[k] > 0){ had[k]--; r.already = true; r.pick = false; r.warnings.unshift("Already entered: same customer, date, vehicle and amount"); }
    var old = r.vehicle && before[sameInvoice(Object.assign({}, r, { dateISO: "" }))];
    if (!r.already && old && old.dateISO < r.dateISO && daysBetween(old.dateISO, r.dateISO) <= 7){
      r.repeat = old.dateISO;
      r.warnings.push("Same vehicle and amount as #" + old.number + " of " + dmy(old.dateISO));
    }
    if (r.vehicle && inSheet[k]) r.warnings.push("Same customer, date, vehicle and amount as row " + inSheet[k]);
    inSheet[k] = inSheet[k] || s.line;
    return finish(r);
  });
  function finish(r){ if (r.error) r.pick = false; return r; }
  // Invoice numbers follow the date, then the order of the sheet.
  rows = rows.map(function(r, i){ return [r, i]; })
    .sort(function(a, b){ return a[0].dateISO < b[0].dateISO ? -1 : a[0].dateISO > b[0].dateISO ? 1 : a[1] - b[1]; })
    .map(function(x, i){ x[0].i = i; return x[0]; });
  return { rows: rows, unknown: Object.keys(unknown), latest: latest };
}

// The ticked rows with the numbers they will get: {rows, first: {series: number}, spans: [[series, first, last, count]], late}
// free(seriesKey, howMany) -> the next free numbers, as the database will give them.
function plan(rows, free, latest){
  var picked = rows.filter(function(r){ return r.pick && !r.error; }), out = { rows: picked, first: {}, spans: [], late: [] };
  rows.forEach(function(r){ r.number = ""; });
  PRODUCTS.forEach(function(p){
    var mine = picked.filter(function(r){ return r.seriesKey === p[0]; });
    if (!mine.length) return;
    var numbers = free(p[0], mine.length);
    mine.forEach(function(r, i){ r.number = numbers[i]; });
    out.first[p[0]] = numbers[0];
    out.spans.push([p[0], numbers[0], numbers[numbers.length - 1], mine.length]);
    var l = latest && latest[p[0]];
    if (l && mine[0].dateISO < l.dateISO) out.late.push({ seriesKey: p[0], number: l.number, dateISO: l.dateISO });
  });
  return out;
}
function saveRow(r){
  return { series: r.seriesKey, date: r.dateISO, party: r.party, vehicle: r.vehicle, qty: r.qty, rate: r.rate,
    item_amt: r.itemAmt, party_amt: r.partyAmt, roff: r.roff };
}

/* ---------------- the template ---------------- */

function esc(s){ return String(s == null ? "" : s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
var NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
var OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PKG = "http://schemas.openxmlformats.org/package/2006/";
function str(ref, style, t){ return '<c r="' + ref + '" s="' + style + '" t="inlineStr"><is><t xml:space="preserve">' + esc(t) + "</t></is></c>"; }
function num(ref, style, n){ return '<c r="' + ref + '" s="' + style + '"><v>' + n + "</v></c>"; }
function none(ref, style){ return '<c r="' + ref + '" s="' + style + '"/>'; }

// o: {customers: [names], customer, date (ISO), rate, habit} -> {path: text} of the .xlsx (daybook.js zips it).
// Only the yellow cells can be selected and typed in: vehicle, litres and bill amount, and the first
// row's date and rate, which the rows below follow. With no customer chosen, the date, customer,
// product and rate of every row are open too. The rest is locked (no password: Review > Unprotect
// Sheet). The grey columns work out what the invoice will be, by the rules of amounts().
function templateParts(o){
  var serial = Date.parse(o.date) / 86400000 + 25569, last = TEMPLATE_ROWS + 1, r, free = !o.customer;
  var DATE = 2, TEXT = 3, MONEY = 5, IN = 8;   // a style + IN is the same cell, yellow and open for typing
  var rows = ['<row r="1" ht="30" customHeight="1">' + ["Date", "Customer", "Product", "Rate", "Vehicle No", "Litres", "Bill amount", "Litres in Tally", "Amount in Tally", "Round off", "Final bill"]
    .map(function(t, i){ return str("ABCDEFGHIJK"[i] + 1, i > 6 ? 7 : 1, t); }).join("") + str("M1", 7, "Number of bills") + str("N1", 7, "Total of bills") + "</row>"];
  for (r = 2; r <= last; r++)
    rows.push('<row r="' + r + '">' + (r === 2 ? num("A2", DATE + IN, serial) : above("A", free ? DATE + IN : DATE, serial))
      + (free ? none("B" + r, TEXT + IN) : str("B" + r, TEXT, o.customer)) + str("C" + r, free ? TEXT + IN : TEXT, "Diesel")
      + (r > 2 ? above("D", free ? MONEY + IN : MONEY, o.rate) : o.rate ? num("D2", MONEY + IN, o.rate) : none("D2", MONEY + IN))
      + none("E" + r, TEXT + IN) + none("F" + r, 4 + IN) + none("G" + r, MONEY + IN) + results(r)
      + (r === 2 ? '<c r="M2" s="14"><f>COUNT(K2:K' + last + ')</f><v>0</v></c><c r="N2" s="6"><f>SUM(K2:K' + last + ")</f><v>0</v></c>" : "") + "</row>");
  // the date and rate follow the row above, so the same file is used again by changing the first row
  function above(col, style, value){
    var up = col + (r - 1);
    return '<c r="' + col + r + '" s="' + style + '"' + (value ? "" : ' t="str"') + "><f>" + esc("IF(" + up + '="","",' + up + ")") + "</f><v>" + (value || "") + "</v></c>";
  }
  function calc(ref, style, f){ return '<c r="' + ref + '" s="' + style + '" t="str"><f>' + esc(f) + "</f><v></v></c>"; }
  function results(r){
    var need = "ROUNDUP(ROUND((G#-0.005)/D#,8),2)", empty = 'OR(NOT(ISNUMBER(D#)),AND(F#="",G#=""))';
    // paise with no bill amount: known for one customer; with several the app decides
    var auto = o.habit === "none" ? "0" : o.customer ? "ROUND(INT(I#)-I#,2)" : '"see app"';
    return [["H", 8, "IF(" + empty + ',"",IF(G#="",F#,IF(F#="",' + need + ",IF(AND(ROUND(F#*D#,2)<G#,ROUND(" + need + "-F#,3)<=0.01)," + need + ",F#))))"],
      ["I", 6, 'IF(H#="","",ROUND(H#*D#,2))'],
      ["J", 6, 'IF(H#="","",IF(G#="",IF(INT(F#)=F#,0,' + auto + '),IF(OR(I#<G#,ROUND(I#-G#,2)>MAX(1,ROUND(D#/100+0.01,2))),"check litres",ROUND(G#-I#,2))))'],
      ["K", 6, 'IF(H#="","",IF(ISNUMBER(J#),I#+J#,""))']]
      .map(function(c){ return calc(c[0] + r, c[1], c[2].replace(/#/g, r)); }).join("");
  }
  var checks = [];
  function check(type, more, cells, title, text, f1, f2){
    checks.push('<dataValidation type="' + type + '" ' + more + 'allowBlank="1" showErrorMessage="1" errorTitle="' + title + '" error="' + text + '" sqref="' + cells + '"><formula1>' + esc(f1) + "</formula1>" + (f2 ? "<formula2>" + esc(f2) + "</formula2>" : "") + "</dataValidation>");
  }
  function col(c){ return c + "2:" + c + last; }
  check("date", 'operator="between" ', col("A"), "Date", "Type the date of the bills as dd/mm/yyyy: not a future date, and not more than 60 days old.", "TODAY()-60", "TODAY()");
  if (o.customers.length) check("list", "", col("B"), "Customer", "Pick the customer from the list.", "Lists!$A$1:$A$" + o.customers.length);
  check("list", "", col("C"), "Product", "Pick Diesel, Petrol or XtraGreen.", '"' + PRODUCTS.map(function(p){ return p[1]; }).join(",") + '"');
  check("decimal", 'operator="between" ', col("D"), "Rate", "Type the price per litre, for example 100.74.", "50", "200");
  check("decimal", 'operator="between" ', col("F"), "Litres", "Type only the number of litres, for example 27.80.", "0.01", "50000");
  check("decimal", 'operator="between" ', col("G"), "Bill amount", "Type only the amount in rupees, for example 2800.", "1", "10000000");
  // locked cells cannot even be selected; column widths can still be changed
  var LOCK = '<sheetProtection sheet="1" objects="1" scenarios="1" formatColumns="0" selectLockedCells="1"/>';
  var sheet = X + "<worksheet " + NS + '><sheetPr><tabColor rgb="FFF4511E"/></sheetPr><sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
    + '<selection pane="bottomLeft" activeCell="E2" sqref="E2"/></sheetView></sheetViews><cols>'
    + [12, 42, 11, 10, 16, 11, 14, 11, 13, 13, 13, 3, 11, 15].map(function(w, i){ return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join("")
    + "</cols><sheetData>" + rows.join("") + "</sheetData>" + LOCK
    + '<conditionalFormatting sqref="' + col("J") + '"><cfRule type="expression" dxfId="0" priority="1"><formula>J2="check litres"</formula></cfRule></conditionalFormatting>'
    + '<dataValidations count="' + checks.length + '">' + checks.join("") + "</dataValidations>"
    + '<pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/></worksheet>';
  var help = ["Type only in the yellow cells. One row is one bill: Vehicle No, then the Bill amount. The other cells are locked.",
    "Every day: 1) select yesterday's Vehicle No, Litres and Bill amount and press Delete; 2) change the Date in the first row, the rows below follow it; 3) if the price changed, change the Rate in the first row; 4) type today's bills.",
    "Before uploading, compare Number of bills and Total of bills (on the right) with your slips.",
    "Litres can be left empty: they are worked out from the bill amount to 2 decimals (₹2,000 is 19.86 L × 100.74 = 2000.70, round off −0.70). The rate is never changed.",
    "The round off is always less, never added. If your litres fall just short, 0.01 L is added: for ₹2,800, 27.79 L is only 2799.56, so 27.80 L = 2800.57 and round off −0.57.",
    "'check litres' in red: the litres and the bill amount do not belong together. Correct one of them.",
    "Bill amount empty: whole litres are billed as they are (30 L = 3022.20, no round off); otherwise the paise are dropped, unless this customer's earlier bills kept them. To keep the paise, type the exact amount as Bill amount.",
    "Rows with no vehicle, litres or amount are ignored. Do not type invoice numbers: the app shows them before saving, by date, then in the order of the rows.",
    "Upload the file in the Tally app: Records & imports → Invoices from Excel."];
  function simple(lines, width, style){
    return X + "<worksheet " + NS + '><cols><col min="1" max="1" width="' + width + '" customWidth="1"/></cols><sheetData>'
      + lines.map(function(t, i){ return '<row r="' + (i + 1) + '">' + str("A" + (i + 1), style, t) + "</row>"; }).join("") + "</sheetData>" + LOCK + "</worksheet>";
  }
  function font(more, color){ return "<font>" + more + '<sz val="11"/><color rgb="' + color + '"/><name val="Calibri"/><family val="2"/></font>'; }
  function xf(fmt, f, fill, align, open){ return '<xf numFmtId="' + fmt + '" fontId="' + f + '" fillId="' + fill + '" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"' + (open ? ' applyProtection="1">' + align + '<protection locked="0"/>' : ">" + align) + "</xf>"; }
  var edge = ["left", "right", "top", "bottom"].map(function(s){ return "<" + s + ' style="thin"><color rgb="FFD9D9D9"/></' + s + ">"; }).join("");
  var styles = X + "<styleSheet " + NS + '><numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="0.0##"/></numFmts>'
    + '<fonts count="3">' + font("", "FF000000") + font("<b/>", "FFFFFFFF") + font("<i/>", "FF7F7F7F") + "</fonts>"
    + '<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFF4511E"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF7CC"/></patternFill></fill></fills>'
    + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>' + edge + "<diagonal/></border></borders>"
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="15"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
    + xf(0, 1, 2, '<alignment horizontal="center" vertical="center" wrapText="1"/>') + xf(164, 0, 0, '<alignment horizontal="center"/>') + xf(0, 0, 0, "") + xf(165, 0, 0, "") + xf(2, 0, 0, "")
    + xf(2, 2, 3, "") + xf(0, 2, 3, '<alignment horizontal="center" vertical="center" wrapText="1"/>') + xf(165, 2, 3, "")
    + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>'
    + xf(164, 0, 4, '<alignment horizontal="center"/>', 1) + xf(49, 0, 4, "", 1) + xf(165, 0, 4, "", 1) + xf(2, 0, 4, "", 1) + xf(1, 2, 3, "") + "</cellXfs>"
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="1"><dxf><font><b/><color rgb="FFFFFFFF"/></font><fill><patternFill patternType="solid"><fgColor rgb="FFC62828"/><bgColor rgb="FFC62828"/></patternFill></fill></dxf></dxfs></styleSheet>';
  var sheets = [["Invoices", "sheet1"], ["How to fill", "sheet2"], ["Lists", "sheet3"]];
  return {
    "[Content_Types].xml": X + '<Types xmlns="' + PKG + 'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + sheets.map(function(s){ return '<Override PartName="/xl/worksheets/' + s[1] + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join("") + "</Types>",
    "_rels/.rels": X + '<Relationships xmlns="' + PKG + 'relationships"><Relationship Id="rId1" Type="' + OFFICE + '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml": X + "<workbook " + NS + ' xmlns:r="' + OFFICE + '"><workbookProtection lockStructure="1"/><sheets>'
      + sheets.map(function(s, i){ return '<sheet name="' + s[0] + '" sheetId="' + (i + 1) + '"' + (s[0] === "Lists" ? ' state="hidden"' : "") + ' r:id="rId' + (i + 1) + '"/>'; }).join("") + '</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>',
    "xl/_rels/workbook.xml.rels": X + '<Relationships xmlns="' + PKG + 'relationships">'
      + sheets.map(function(s, i){ return '<Relationship Id="rId' + (i + 1) + '" Type="' + OFFICE + '/worksheet" Target="worksheets/' + s[1] + '.xml"/>'; }).join("") + '<Relationship Id="rId4" Type="' + OFFICE + '/styles" Target="styles.xml"/></Relationships>',
    "xl/styles.xml": styles,
    "xl/worksheets/sheet1.xml": sheet,
    "xl/worksheets/sheet2.xml": simple(help, 110, 9),
    "xl/worksheets/sheet3.xml": simple(o.customers.length ? o.customers : [""], 50, 0)
  };
}

var api = { MAX: MAX, PRODUCTS: PRODUCTS, readDate: readDate, readNumber: readNumber, readProduct: readProduct, readSheet: readSheet, amounts: amounts, lineAmount: lineAmount, litresFor: litresFor, habit: habit,
  check: check, plan: plan, saveRow: saveRow, templateParts: templateParts, dmy: dmy, money: money };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else global.VFBatch = api;

})(typeof window !== "undefined" ? window : this);
