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
var TEMPLATE_ROWS = 6000;  // rows of the template: a year of bills in one file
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
  rate:    ["rate", "price", "rsp", "rate per litre", "price per litre", "rate ltr", "price ltr", "rate rs", "rs ltr"],
  bill:    ["bill amount", "bill amount rs", "bill", "bill total", "amount", "amount rs", "total", "total amount", "net amount", "value"],
  all:     ["customer all rows"]   // the template's one customer, named once beside the list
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

// Indian registration numbers: state, 2-digit district (Odisha has 01 to 35), up to 3 letters (never I
// or O), 4 digits: OD16L4158. Also the BH series (22BH1234AA) and Delhi's one-digit districts (DL1LX1234).
var STATES = " AN AP AR AS BR CG CH DD DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ NL OD OR PB PY RJ SK TG TN TR TS UA UK UP WB ";
// What is wrong with a vehicle number, in the template's words; "" when it is blank or can be right.
function vehicleProblem(cell){
  var v = readVehicle(cell), two = v.slice(0, 2);
  if (!v || /^\d\dBH\d{4}[A-Z]{1,2}$/.test(v) || /^DL\d[A-Z]{1,3}\d{4}$/.test(v)) return "";
  if (STATES.indexOf(" " + two + " ") === -1) return "First 2 letters are not a state";
  if (!/^..\d\d/.test(v)) return "Write 2 digits after " + two;
  if (v.slice(2, 4) === "00" || (/^O[DR]/.test(v) && +v.slice(2, 4) > 35)) return "There is no " + v.slice(0, 4);
  if (!/\d{4}$/.test(v)) return "Must end in 4 digits";
  if (v.length < 8) return "Too short";
  if (v.length > 8 && /^....\d/.test(v)) return "Too many digits after " + two;
  if (v.length > 8 && /\d{5}$/.test(v)) return "Too many digits at the end";
  if (v.length > 11) return "Too many letters";
  return /^[A-HJ-NP-Z]*$/.test(v.slice(4, -4)) ? "" : "Wrong letter in the middle";
}
// The same as an Excel formula; V is the cell with the number as readVehicle() gives it, blank what to say without one. No {1,2,3} lists
// and no functions newer than Excel 2007: Excel can crash on them in a fill-down (shared) formula.
function vehicleFormula(V, blank){
  function code(text, at){ return "CODE(MID(" + text + '&"xxxxxxxx",' + at + ",1))"; }
  function digits(text, at){ return "AND(" + at.map(function(k){ return "ABS(" + code(text, k) + "-52.5)<5"; }).join(",") + ")"; }
  function notLetter(k){ return "AND(" + len + ">" + (k + 3) + ",OR(ABS(" + code(V, k) + "-77.5)>13," + code(V, k) + "=73," + code(V, k) + "=79))"; }
  var two = "LEFT(" + V + ",2)", len = "LEN(" + V + ")", no = [
    ['ISERROR(FIND(" "&' + two + '&" ","' + STATES + '"))', '"First 2 letters are not a state"'],
    ["NOT(" + digits(V, [3, 4]) + ")", '"Write 2 digits after "&' + two],
    ["OR(MID(" + V + ',3,2)="00",AND(OR(' + two + '="OD",' + two + '="OR"),MID(' + V + ',3,2)>"35"))', '"There is no "&LEFT(' + V + ",4)"],
    ["NOT(" + digits("RIGHT(" + V + ",4)", [1, 2, 3, 4]) + ")", '"Must end in 4 digits"'],
    [len + "<8", '"Too short"'],
    ["AND(" + len + ">8," + digits(V, [5]) + ")", '"Too many digits after "&' + two],
    ["AND(" + len + ">8," + digits("RIGHT(" + V + ",5)", [1]) + ")", '"Too many digits at the end"'],
    [len + ">11", '"Too many letters"'],
    ["OR(" + [5, 6, 7].map(notLetter).join(",") + ")", '"Wrong letter in the middle"']];
  return "IF(" + V + '="",' + blank + ',IF(OR(AND(MID(' + V + ',3,2)="BH",' + len + ">8," + len + "<11," + digits(V, [1, 2, 5, 6, 7, 8]) + "),AND(" + two + '="DL",' + len + ">7," + len + "<11," + digits(V, [3]) + ",NOT(" + digits(V, [4]) + '))),"",'
    + no.map(function(x){ return "IF(" + x[0] + "," + x[1] + ","; }).join("") + '""' + new Array(no.length + 3).join(")");
}

// The sheet's rows as typed: {rows: [{line, party, date, …raw cells}], columns, skipped}.
// A row with no vehicle, litres or amount is an unused template row; a Total row is not an invoice.
// A blank date or rate is the one above it: staff type them only where they change.
function readSheet(cells, date1904){
  var head = findHeadings(cells);
  if (!head) return null;
  var c = head.cols, out = [], date = "", rate = null;
  // In the app's own template a date never goes back: an older one was moved or pasted there by mistake
  var own = (cells[head.row] || []).some(function(h){ return plain(h) === "day total"; });
  var all = "all" in c && cells[head.row + 1] ? String(cells[head.row + 1][c.all] || "").trim() : "";
  for (var r = head.row + 1; r < cells.length; r++){
    var row = cells[r] || [];
    var at = function(k){ return k in c ? row[c[k]] : undefined; };
    var blank = function(k){ var v = at(k); return v == null || String(v).trim() === ""; };
    if (blank("vehicle") && blank("bill") && (blank("qty") || readNumber(at("qty")) === 0)) continue;
    if (row.some(function(v){ return /^(grand |sub ?)?total\s*:?$/i.test(String(v == null ? "" : v).trim()); })) continue;
    if (!blank("date")){
      var typed = readDate(at("date"), date1904);
      if (!(own && typed && typed < date)) date = typed;
    }
    if (!blank("rate")) rate = readNumber(at("rate"));
    out.push({ line: r + 1, dateCell: at("date"), date: date, dateBlank: blank("date") && !date,
      party: String(at("party") == null ? "" : at("party")).replace(/\s+/g, " ").trim() || all, seriesKey: readProduct(at("product")),
      productCell: at("product"), vehicle: readVehicle(at("vehicle")), qty: readNumber(at("qty")), rate: rate, bill: readNumber(at("bill")) });
  }
  return { rows: out, columns: c, headingLine: head.row + 1, full: !!all && out.length > 0 && out[out.length - 1].line > TEMPLATE_ROWS - 300 };
}

// The sheet grows day after day, but one day is billed at a time. Its latest days, newest first: [{date, count}]
function days(sheet, most){
  var n = {};
  sheet.rows.forEach(function(s){ if (s.date) n[s.date] = (n[s.date] || 0) + 1; });
  return Object.keys(n).sort().reverse().slice(0, most || 7).map(function(d){ return { date: d, count: n[d] }; });
}
// The sheet with only that day's rows. Rows further down whose date cannot be right (unreadable, in
// the future, or going back to an earlier day) stay in, to be shown as errors and never missed.
function dayOf(sheet, day, today){
  if (!day) return sheet;
  var first = 0, ups = 0, downs = 0;
  sheet.rows.forEach(function(s, i){
    if (s.date === day && !first) first = s.line;
    var before = i ? sheet.rows[i - 1].date : "";
    if (before && s.date > before) ups++; else if (s.date && s.date < before) downs++;
  });
  return Object.assign({}, sheet, { alone: !sheet.rows.some(function(s){ return s.date && s.date < day; }),
    rows: sheet.rows.filter(function(s){
      if (s.date === day || s.date > today) return true;
      if (s.line < first) return false;
      return s.date ? s.date < day && ups >= downs : true;
    }).map(function(s){ return s.date && s.date < day ? Object.assign({}, s, { back: true }) : s; }) });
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

// How many letters differ between two vehicle numbers (added, left out or changed)
function unlike(a, b){
  var row = [], i, j, up, was;
  for (j = 0; j <= b.length; j++) row[j] = j;
  for (i = 1; i <= a.length; i++)
    for (was = row[0], row[0] = i, j = 1; j <= b.length; j++){
      up = row[j];
      row[j] = Math.min(up + 1, row[j - 1] + 1, was + (a[i - 1] === b[j - 1] ? 0 : 1));
      was = up;
    }
  return row[b.length];
}

/* ---------------- checking the sheet ----------------
   o: {sheet: readSheet(), party (for rows without a customer), date (for rows without a date),
       names: {name in the sheet: customer chosen}, today, customers: [names], hasMaster(name),
       vouchers: [{seriesKey, number, dateISO, party, vehicle, partyAmt}] (already in the app),
       rate(party, seriesKey, date) -> {rate, from}, habit(party): see habit(), normName}
   -> {rows (in invoice order), unknown: [customer names not found], notes: []}
   A row: {line, seriesKey, dateISO, party, vehicle, qty, rate, itemAmt, partyAmt, roff,
           error ("" when it can be billed), warnings: [], pick} */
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
    else if (s.back) fail("The date goes back to " + dmy(r.dateISO) + " after later bills: correct it in the sheet");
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
    // a wrong or missing vehicle is only pointed out: the bill goes through as it is
    if (!r.vehicle) r.warnings.push("No vehicle");
    if (vehicleProblem(r.vehicle)) r.warnings.push("Vehicle " + r.vehicle + ": " + vehicleProblem(r.vehicle));
    if (a.note) r.warnings.push(a.note);
    if (!o.hasMaster(r.party)) r.warnings.push("Not in the Master import: its address and GSTIN will be missing in Tally. Import the Master first");
    var k = sameInvoice(r);
    if (had[k] > 0){ had[k]--; r.already = true; r.pick = false; r.warnings.unshift("Already entered: same customer, date, vehicle and amount"); }
    var old = r.vehicle && before[sameInvoice(Object.assign({}, r, { dateISO: "" }))];
    if (!r.already && o.sheet.alone && old && old.dateISO < r.dateISO && daysBetween(old.dateISO, r.dateISO) <= 7){
      r.repeat = old.dateISO;
      r.warnings.push("Same vehicle and amount as #" + old.number + " of " + dmy(old.dateISO));
    }
    if (r.vehicle && inSheet[k]) r.warnings.push("Same customer, date, vehicle and amount as row " + inSheet[k]);
    inSheet[k] = inSheet[k] || s.line;
    return finish(r);
  });
  function finish(r){ if (r.error) r.pick = false; return r; }
  // A truck with a bill in the app that is not in the sheet: most likely this row's own bill, corrected
  // in Tally since. Not ticked, so a second upload of the day does not bill it again.
  o.vouchers.forEach(function(v){
    var k = sameInvoice(v);
    if (!(had[k] > 0)) return;
    var r = rows.filter(function(x){ return !x.error && !x.already && x.party === v.party && x.seriesKey === v.seriesKey && x.dateISO === v.dateISO
      && (x.vehicle && readVehicle(v.vehicle) ? x.vehicle === readVehicle(v.vehicle) : x.partyAmt === Number(v.partyAmt)); })[0];
    if (!r) return;
    had[k]--; r.already = r.ask = true; r.pick = false;
    r.warnings.unshift("Has bill #" + v.number + " of ₹" + money(v.partyAmt) + " that day" + (readVehicle(v.vehicle) ? "" : " (no vehicle)") + ": tick only if this is another sale");
  });
  // A bill of the day that is still not in the sheet, and a row of the same amount for another truck: most
  // likely one sale whose vehicle was corrected in only one of the two. The most alike numbers go together.
  // A sheet with none of the customer's bills of that day holds only new ones: there one letter may differ.
  var pairs = [], grown = {};
  rows.forEach(function(r){ if (r.already && !r.ask) grown[r.party + "|" + r.dateISO] = true; });
  o.vouchers.forEach(function(v){
    var k = sameInvoice(v), truck = readVehicle(v.vehicle);
    if (!(had[k] > 0)) return;
    had[k]--;
    rows.forEach(function(r){
      if (!r.error && !r.already && r.party === v.party && r.seriesKey === v.seriesKey && r.dateISO === v.dateISO && r.partyAmt === Number(v.partyAmt)){
        var off = unlike(truck, r.vehicle);
        if (off < 2 || grown[r.party + "|" + r.dateISO]) pairs.push({ v: v, r: r, truck: truck, off: off, n: pairs.length });
      }
    });
  });
  var paired = [];
  pairs.sort(function(a, b){ return a.off - b.off || a.n - b.n; }).forEach(function(p){
    if (p.r.already || paired.indexOf(p.v) !== -1) return;
    paired.push(p.v); p.r.already = p.r.ask = true; p.r.pick = false;
    p.r.warnings.unshift("Bill #" + p.v.number + " has the same amount for " + p.truck + ", which is not in the sheet: tick only if this is another sale");
  });
  // Invoice numbers follow the date, then the order of the sheet.
  rows = rows.map(function(r, i){ return [r, i]; })
    .sort(function(a, b){ return a[0].dateISO < b[0].dateISO ? -1 : a[0].dateISO > b[0].dateISO ? 1 : a[1] - b[1]; })
    .map(function(x, i){ x[0].i = i; return x[0]; });
  return { rows: rows, unknown: Object.keys(unknown), latest: latest };
}

// The ticked rows with the numbers they will get: {rows, first: {series: number}, spans: [[series, first, last, count]], late}
// free(seriesKey, howMany) -> the next free numbers.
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

/* ---------------- the template ---------------- */

function esc(s){ return String(s == null ? "" : s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
var NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
var OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PKG = "http://schemas.openxmlformats.org/package/2006/";
function str(ref, style, t){ return '<c r="' + ref + '" s="' + style + '" t="inlineStr"><is><t xml:space="preserve">' + esc(t) + "</t></is></c>"; }
function num(ref, style, n){ return '<c r="' + ref + '" s="' + style + '"><v>' + n + "</v></c>"; }
function none(ref, style){ return '<c r="' + ref + '" s="' + style + '"/>'; }

// o: {customers: [names], customer, date (ISO), rate} -> {path: text} of the .xlsx (daybook.js zips it).
// Laid out like the sheet the staff already keep: Date, Vehicle, Amount, RSP, Quantity, growing by the
// day. The date and RSP are typed only where they change; the rows below follow. Only the yellow cells
// can be selected (no password: Review > Unprotect Sheet). The grey ones show what Tally will have, by
// the rules of amounts(). With no customer chosen, every row has its own customer, product and rate.
function templateParts(o){
  var serial = Date.parse(o.date) / 86400000 + 25569, last = TEMPLATE_ROWS + 1, one = !!o.customer, r;
  var OPEN = { date: 2, text: 3, money: 4 }, GREY = { litres: 5, money: 6, date: 7, count: 8, text: 9 }, HEAD = 1, GREYHEAD = 10, RED = 12;
  var A = one ? { date: "A", vehicle: "B", bill: "C", rate: "D", qty: "E", item: "F", roff: "G", wrong: "H", who: "I", day: "J", bills: "K", total: "L", keepDate: "N", keepRate: "O", plate: "P" }
    : { date: "A", party: "B", product: "C", vehicle: "D", bill: "E", rate: "F", qty: "G", item: "H", roff: "I", wrong: "J", day: "K", bills: "L", total: "M", keepDate: "O", keepRate: "P", plate: "Q" };
  var SPARE = one ? "M" : "N";
  var TITLES = { date: "Date", party: "Customer", product: "Product", vehicle: "Vehicle", bill: "Amount", rate: "RSP", qty: "Quantity", item: "Amount in Tally", roff: "Round off", wrong: "Vehicle check",
    who: "Customer (all rows)", day: "Day", bills: "Bills", total: "Day total" };
  var WIDTHS = { date: 13, party: 40, product: 11, vehicle: 16, bill: 12, rate: 10, qty: 11, item: 17, roff: 11, wrong: 32, who: 40, day: 13, bills: 8, total: 14 };
  function all(k){ return "$" + A[k] + "$1:$" + A[k] + "$" + (last + 1); }   // from the heading to below the last row: locked ends
  function col(k, from){ return A[k] + (from || 2) + ":" + A[k] + last; }
  // the same formula down a column: written once, then shared, as Excel saves it. # is the row, @ the one above.
  var shared = {};
  function down(k, style, r, f, hiddenStyle){
    var ref = A[k] + r, head = '<c r="' + ref + '" s="' + (style || hiddenStyle || 0) + '">';
    if (shared[k] != null) return head + '<f t="shared" si="' + shared[k] + '"/></c>';
    shared[k] = Object.keys(shared).length;
    return head + '<f t="shared" ref="' + ref + ":" + A[k] + last + '" si="' + shared[k] + '">' + esc(f.replace(/#/g, r).replace(/@/g, r - 1)) + "</f></c>";
  }
  // A cell the staff can edit, named by its distance from a locked empty one: in a direct reference,
  // cutting or dragging that cell elsewhere would change the locked formulas too.
  function open(k){ return "OFFSET($" + SPARE + "#,0," + (A[k].charCodeAt(0) - SPARE.charCodeAt(0)) + ")"; }
  function cell(k, style, r, f){ return '<c r="' + A[k] + r + '" s="' + style + '"><f>' + esc(f) + "</f></c>"; }
  var rate = one ? A.keepRate + "#" : open("rate"), dayRows = [3, 2];
  var rows = ['<row r="1" ht="24" customHeight="1">' + Object.keys(TITLES).filter(function(k){ return A[k]; }).sort(function(a, b){ return A[a] < A[b] ? -1 : 1; })
    .map(function(k){ return str(A[k] + 1, /^(date|party|product|vehicle|bill|rate)$/.test(k) ? HEAD : GREYHEAD, TITLES[k]); }).join("") + "</row>"];
  for (r = 2; r <= last; r++){
    var line = '<row r="' + r + '">';
    line += r === 2 ? num(A.date + 2, OPEN.date, serial)
      : down("date", OPEN.date, r, "IF(" + A.keepDate + '@=0,"",' + A.keepDate + "@)");
    if (!one) line += none(A.party + r, OPEN.text) + none(A.product + r, OPEN.text);
    line += none(A.vehicle + r, OPEN.text) + none(A.bill + r, OPEN.money);
    line += !one ? none(A.rate + r, OPEN.money) : r === 2 ? (o.rate ? num(A.rate + 2, OPEN.money, o.rate) : none(A.rate + 2, OPEN.money))
      : down("rate", OPEN.money, r, "IF(" + A.keepRate + '@=0,"",' + A.keepRate + "@)");
    line += down("qty", GREY.litres, r, "IF(AND(ISNUMBER(" + open("bill") + "),N(" + rate + ")>0),ROUNDUP(ROUND((" + open("bill") + "-0.005)/" + rate + ',8),2),"")')
      + down("item", GREY.money, r, "IF(" + A.qty + '#="","",ROUND(' + A.qty + "#*" + rate + ",2))")
      + down("roff", GREY.money, r, "IF(" + A.qty + '#="","",ROUND(' + open("bill") + "-" + A.item + "#,2))");
    line += down("wrong", RED, r, vehicleFormula("$" + A.plate + "#", "IF(N(" + open("bill") + ')>0,"No vehicle","")'));
    if (r === 2 && one) line += str(A.who + 2, GREY.text, o.customer);
    // the last day in the sheet and the one before it, to compare with the slips
    if (r === 2) line += cell("day", GREY.date, 2, "MAX(" + all("keepDate") + ")");
    if (r === 3) line += cell("day", GREY.date, 3, "IFERROR(LARGE(" + all("keepDate") + ",COUNTIF(" + all("keepDate") + "," + A.day + '2)+1),"")');
    if (dayRows.indexOf(r) !== -1) line += cell("bills", GREY.count, r, "COUNTIFS(" + all("keepDate") + "," + A.day + r + "," + all("bill") + ',">0")')
      + cell("total", GREY.money, r, "SUMIF(" + all("keepDate") + "," + A.day + r + "," + all("bill") + ")");
    // hidden and locked: the date and rate in force. Whatever happens to a date cell that only repeats
    // the one above (cleared, moved, a space, an older date pasted over it), the rows keep their date.
    line += r === 2 ? cell("keepDate", 0, 2, "N(" + open("date").replace("#", 2) + ")") : down("keepDate", 0, r, "MAX(IFERROR(N(" + open("date") + "),0)," + A.keepDate + "@)");
    if (one) line += r === 2 ? cell("keepRate", 0, 2, "N(" + open("rate").replace("#", 2) + ")") : down("keepRate", 0, r, "IF(IFERROR(N(" + open("rate") + "),0)>0," + open("rate") + "," + A.keepRate + "@)");
    // hidden: the vehicle without spaces and hyphens, for the check
    line += down("plate", 0, r, "UPPER(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(" + open("vehicle") + '," ",""),"-",""),".",""))');
    rows.push(line + "</row>");
  }
  var checks = [];
  function check(type, more, cells, title, text, f1, f2){
    checks.push('<dataValidation type="' + type + '" ' + more + 'allowBlank="1" showErrorMessage="1" errorTitle="' + title + '" error="' + text + '" sqref="' + cells + '"><formula1>' + esc(f1) + "</formula1>" + (f2 ? "<formula2>" + esc(f2) + "</formula2>" : "") + "</dataValidation>");
  }
  var wrongDate = "Type the date as dd/mm/yyyy. It cannot be in the future or before the row above.";
  check("custom", "", A.date + "2", "Date", wrongDate, "AND(ISNUMBER(A2),A2>TODAY()-60,A2<=TODAY())");
  check("custom", "", col("date", 3), "Date", wrongDate, "OR(TRIM(A3)=\"\",AND(ISNUMBER(A3),A3>=" + A.keepDate + "2,A3>TODAY()-400,A3<=TODAY()))");
  if (!one){
    if (o.customers.length) check("list", "", col("party"), "Customer", "Pick the customer from the list.", "Lists!$A$1:$A$" + o.customers.length);
    check("list", "", col("product"), "Product", "Pick Diesel, Petrol or XtraGreen.", '"' + PRODUCTS.map(function(p){ return p[1]; }).join(",") + '"');
  }
  check("decimal", 'operator="between" ', col("bill"), "Amount", "Type only the amount in rupees, for example 2800.", "1", "10000000");
  check("decimal", 'operator="between" ', col("rate"), "RSP", "Type the price per litre, for example 100.74.", "50", "200");
  // locked cells cannot even be selected; column widths can still be changed
  var LOCK = '<sheetProtection sheet="1" objects="1" scenarios="1" formatColumns="0" selectLockedCells="1"/>';
  var widths = "ABCDEFGHIJKLMNOPQ".split("").slice(0, one ? 16 : 17).map(function(c, i){
    var k = Object.keys(A).filter(function(x){ return A[x] === c; })[0], hide = /^(keep|plate)/.test(k || "") || (!one && k === "keepRate");
    return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + (WIDTHS[k] || 3) + '" customWidth="1"' + (hide ? ' hidden="1"' : "") + "/>";
  }).join("");
  var sheet = X + "<worksheet " + NS + '><sheetPr><tabColor rgb="FF70AD47"/></sheetPr><sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
    + '<selection pane="bottomLeft" activeCell="' + A.vehicle + '2" sqref="' + A.vehicle + '2"/></sheetView></sheetViews><cols>' + widths
    + "</cols><sheetData>" + rows.join("") + "</sheetData>" + LOCK
    // as in the staff's sheet, a date shows only where a new day begins
    + '<conditionalFormatting sqref="' + col("date", 3) + '"><cfRule type="expression" dxfId="0" priority="1"><formula>AND(ISNUMBER(A3),A3&lt;=' + A.keepDate + "2)</formula></cfRule></conditionalFormatting>"
    + '<conditionalFormatting sqref="' + col("vehicle") + '"><cfRule type="expression" dxfId="1" priority="2"><formula>$' + A.wrong + '2&lt;&gt;""</formula></cfRule></conditionalFormatting>'
    + '<dataValidations count="' + checks.length + '">' + checks.join("") + "</dataValidations>"
    + '<pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/></worksheet>';
  var help = ["Keep using this one file. Never clear the old days: go on in the next empty row.",
    "Type only in the yellow cells: Vehicle and Amount, one row for one bill. The other cells are locked.",
    "New day: type its Date in the first bill of that day. The rows below follow it, and the date shows only where a new day begins.",
    "New price: type the RSP in the first bill at that price. The rows below follow it.",
    "A Vehicle turning red is missing or not a possible number, and the reason stands beside it. Correct it if you can (like OD16L4158); the bill goes through either way.",
    "Quantity, Amount in Tally and Round off work themselves out: the fewest litres (2 decimals) whose amount reaches the bill, and the round off is always less (₹2,000 is 19.86 L × 100.74 = 2000.70, round off −0.70).",
    "Before uploading, compare Bills and Day total (on the right) with your slips.",
    "Upload the file in the Tally app: Records & imports → Invoices from Excel. The app takes one day at a time and ignores the older ones. It gives the invoice numbers.",
    "Wrong bill already uploaded? Correct it in Tally, not here."];
  function simple(lines, width, style){
    return X + "<worksheet " + NS + '><cols><col min="1" max="1" width="' + width + '" customWidth="1"/></cols><sheetData>'
      + lines.map(function(t, i){ return '<row r="' + (i + 1) + '">' + str("A" + (i + 1), style, t) + "</row>"; }).join("") + "</sheetData>" + LOCK + "</worksheet>";
  }
  function font(more, color){ return "<font>" + more + '<sz val="12"/><color rgb="' + color + '"/><name val="Times New Roman"/><family val="1"/></font>'; }
  function xf(fmt, f, fill, align, open){
    return '<xf numFmtId="' + fmt + '" fontId="' + f + '" fillId="' + fill + '" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"' + (open ? ' applyProtection="1"' : "") + ">"
      + (align ? '<alignment horizontal="' + align + '" vertical="center"/>' : "") + (open ? '<protection locked="0"/>' : "") + "</xf>";
  }
  function solid(c){ return '<fill><patternFill patternType="solid"><fgColor rgb="' + c + '"/><bgColor indexed="64"/></patternFill></fill>'; }
  var edge = ["left", "right", "top", "bottom"].map(function(s){ return "<" + s + ' style="thin"><color rgb="FFBFBFBF"/></' + s + ">"; }).join("");
  var styles = X + "<styleSheet " + NS + '><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts>'
    + '<fonts count="4">' + font("", "FF000000") + font("<b/>", "FF000000") + font("", "FF595959") + font("", "FFC00000") + "</fonts>"
    + '<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' + solid("FF70AD47") + solid("FFFFF7CC") + solid("FFF2F2F2") + "</fills>"
    + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>' + edge + "<diagonal/></border></borders>"
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="13"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
    + xf(0, 1, 2, "center") + xf(164, 0, 3, "center", 1) + xf(49, 0, 3, "", 1) + xf(2, 0, 3, "center", 1)     // 1 heading; 2-4 open: date, text, money
    + xf(2, 2, 4, "right") + xf(2, 2, 4, "right") + xf(164, 2, 4, "center") + xf(1, 2, 4, "center") + xf(0, 2, 4, "") // 5-9 grey: litres, money, date, count, text
    + xf(0, 1, 4, "center") + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' + xf(0, 3, 0, "") + "</cellXfs>"
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="2"><dxf><font><color rgb="FFFFF7CC"/></font></dxf><dxf><font><color rgb="FF9C0006"/></font><fill><patternFill patternType="solid"><fgColor rgb="FFFFC7CE"/><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf></dxfs></styleSheet>';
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
    "xl/worksheets/sheet2.xml": simple(help, 110, 11),
    "xl/worksheets/sheet3.xml": simple(o.customers.length ? o.customers : [""], 50, 0)
  };
}

var api = { MAX: MAX, PRODUCTS: PRODUCTS, readDate: readDate, readNumber: readNumber, readProduct: readProduct, readSheet: readSheet, days: days, dayOf: dayOf, amounts: amounts, lineAmount: lineAmount, litresFor: litresFor, habit: habit, vehicleProblem: vehicleProblem,
  check: check, plan: plan, templateParts: templateParts, dmy: dmy, money: money };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else global.VFBatch = api;

})(typeof window !== "undefined" ? window : this);
