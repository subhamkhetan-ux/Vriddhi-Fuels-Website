/* Vriddhi Fuels — Tanker Loading: where each loaded litre ended up.
   A tanker is filled in many loadings and then sent for sale as a whole; with
   shifts, diesel moves from one tanker to another on the way. This follows the
   litres of every loading forward — through the shifts — to the sale they went
   out in, so a day's loadings can be shown beside the customer and the invoice
   of that sale (the invoice is tagged on the sale, the diesel on it was loaded
   earlier, maybe days before and in another tanker). Pure: no DOM, no network.

   Rules (each tanker is a queue of lots, oldest first):
   - a loading puts a lot in its tanker;
   - a shift takes its litres from the OLDEST lots of the source (a lot may be
     split) and puts them, as they are, in the destination;
   - a sale takes everything in the tanker; litres the records don't explain
     (loaded before the 7 days the app keeps) are an "earlier" lot with no
     loading behind it.
   events: [{id, ts, plate, kind: "load" | "dispatch", total, remark}]
   shifts: [{id, ts, from, to, total}] */
(function(){
  const r2 = n => Math.round((+n || 0) * 100) / 100;
  const norm = p => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

  /* → { loads: [{key, plate, saleId, sale: {id, ts, plate, litres, customer} | null, pieces}] }
     one load per sale, and one per tanker still holding diesel (sale: null).
     piece: {loadId (null = earlier), origin (the tanker it was loaded into), ts, litres, via: [plates it passed through]} */
  function trace(events, shifts) {
    const steps = [];
    (events || []).forEach(e => steps.push({ t: e.ts, o: (e.kind || "load") === "dispatch" ? 2 : 0, e: e, kind: (e.kind || "load") === "dispatch" ? "dispatch" : "load" }));
    (shifts || []).forEach(s => steps.push({ t: s.ts, o: 1, e: s, kind: "shift" }));
    steps.sort((a, b) => a.t - b.t || a.o - b.o);

    const queue = new Map(), plateOf = new Map();
    const q = p => { const k = norm(p); if (!queue.has(k)) { queue.set(k, []); plateOf.set(k, p); } return queue.get(k); };
    const loads = [];

    steps.forEach(st => {
      const e = st.e;
      if (st.kind === "load") {
        q(e.plate).push({ loadId: e.id, origin: e.plate, ts: e.ts, litres: r2(e.total), via: [] });
      } else if (st.kind === "shift") {
        let need = r2(e.total);
        const from = q(e.from), to = q(e.to), moved = [];
        while (need > 0.004 && from.length) {                           // oldest first
          const piece = from[0], take = Math.min(piece.litres, need);
          moved.push(Object.assign({}, piece, { litres: r2(take), via: piece.via.concat([e.from]) }));
          if (take >= piece.litres - 0.004) from.shift(); else piece.litres = r2(piece.litres - take);
          need = r2(need - take);
        }
        if (need > 0.004) moved.push({ loadId: null, origin: e.from, ts: null, litres: need, via: [e.from] });   // diesel the records don't explain
        moved.forEach(m => to.push(m));
      } else {
        const pieces = q(e.plate).splice(0);
        const have = r2(pieces.reduce((a, p) => a + p.litres, 0)), sold = r2(e.total);
        if (sold - have > 0.004) pieces.push({ loadId: null, origin: e.plate, ts: null, litres: r2(sold - have), via: [] });
        loads.push({ key: "s:" + e.id, plate: e.plate, saleId: e.id, sale: { id: e.id, ts: e.ts, plate: e.plate, litres: sold, customer: String(e.remark || "") }, pieces: pieces });
      }
    });
    queue.forEach((pieces, k) => { if (pieces.length) loads.push({ key: "o:" + k, plate: plateOf.get(k), saleId: null, sale: null, pieces: pieces }); });
    return { loads: loads };
  }

  /* The loads that matter on a business day: those with a loading on it, and
     the sales made on it (their litres may have been loaded earlier).
     dayOf(ts) → the business date of a time; plates: the tankers' order.
     rows: {plate, saleId, sale, loaded (litres loaded on the day), earlier,
            later, parts: [{origin, litres, onDay}], shiftedIn (litres that
            came from other tankers), soldOnDay, unsold}
     totals: loaded = litres loaded on the day, sold = litres sold on it;
     shifts: the day's shifts, oldest first. */
  function forDay(events, shifts, dayOf, day, plates, exclude) {
    const ex = new Set((exclude || []).map(norm));
    const t = trace(events, shifts);
    const order = (plates || []).map(norm);
    const rows = [];
    t.loads.forEach(L => {
      if (ex.has(norm(L.plate))) return;
      let loaded = 0, earlier = 0, later = 0;
      const parts = new Map();
      L.pieces.forEach(p => {
        const d = p.ts == null ? null : dayOf(p.ts);
        if (d === day) loaded += p.litres; else if (d == null || d < day) earlier += p.litres; else later += p.litres;
        const k = norm(p.origin) + (p.loadId == null ? "|e" : "");
        if (!parts.has(k)) parts.set(k, { origin: p.origin, earlierLot: p.loadId == null, litres: 0, onDay: 0 });
        const g = parts.get(k); g.litres += p.litres; if (d === day) g.onDay += p.litres;
      });
      const soldOnDay = !!L.sale && dayOf(L.sale.ts) === day;
      if (loaded <= 0 && !soldOnDay) return;
      const shiftedIn = L.pieces.filter(p => p.via.length && norm(p.origin) !== norm(L.plate)).reduce((a, p) => a + p.litres, 0);
      rows.push({
        plate: L.plate, saleId: L.saleId, sale: L.sale, loaded: r2(loaded), earlier: r2(earlier), later: r2(later),
        parts: [...parts.values()].map(g => ({ origin: g.origin, earlierLot: g.earlierLot, litres: r2(g.litres), onDay: r2(g.onDay) })),
        shiftedIn: r2(shiftedIn), soldOnDay: soldOnDay, unsold: !L.sale,
      });
    });
    const rank = r => { const i = order.indexOf(norm(r.plate)); return i < 0 ? 1e6 : i; };
    rows.sort((a, b) => rank(a) - rank(b) || (a.sale ? a.sale.ts : Infinity) - (b.sale ? b.sale.ts : Infinity));
    const dayShifts = (shifts || []).filter(s => dayOf(s.ts) === day).slice().sort((a, b) => a.ts - b.ts);
    return {
      rows: rows, shifts: dayShifts,
      totals: { loaded: r2(rows.reduce((a, r) => a + r.loaded, 0)), sold: r2(rows.reduce((a, r) => a + (r.soldOnDay ? r.sale.litres : 0), 0)) },
    };
  }

  /* Can this shift be made? The rule the database enforces (loading_shift):
     vf, vt: tankers {plate, caps, fill}; out: chambers [{name, qty}] taken from
     vf; into: chambers put in vt. → {ok: true, total} or {ok: false, error}. */
  function checkShift(vf, vt, out, into) {
    if (!vf || !vt || norm(vf.plate) === norm(vt.plate)) return { ok: false, error: "Pick two different tankers" };
    const side = (v, list, sign) => {
      if (!Array.isArray(list) || !list.length) return { error: "Choose the chambers for " + v.plate };
      const seen = new Set();
      let tot = 0;
      for (const c of list) {
        const i = parseInt(String(c.name || "").replace(/\D/g, ""), 10), q = +c.qty;
        if (!(i >= 1 && i <= v.caps.length)) return { error: v.plate + " has no chamber " + (c.name || "?") };
        if (seen.has(i)) return { error: "A chamber of " + v.plate + " is listed twice" };
        seen.add(i);
        if (!(q > 0)) return { error: "Litres must be positive (" + v.plate + " " + c.name + ")" };
        const cur = +(v.fill || {})["C" + i] || 0, cap = +v.caps[i - 1];
        if (sign < 0 && q > cur + 0.005) return { error: v.plate + " C" + i + " holds only " + r2(cur) + " L" };
        if (sign > 0 && cur + q > cap + 0.005) return { error: v.plate + " C" + i + " has room for only " + r2(cap - cur) + " L" };
        tot += q;
      }
      return { total: r2(tot) };
    };
    const a = side(vf, out, -1); if (a.error) return { ok: false, error: a.error };
    const b = side(vt, into, 1); if (b.error) return { ok: false, error: b.error };
    if (Math.abs(a.total - b.total) > 0.005) return { ok: false, error: "Litres taken out (" + a.total + ") and put in (" + b.total + ") must match" };
    return { ok: true, total: a.total };
  }

  window.Lots = { trace: trace, forDay: forDay, checkShift: checkShift };
})();
