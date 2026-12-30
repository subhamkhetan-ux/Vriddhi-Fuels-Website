// The SDMS page's share pictures: the open and recent indents as a card in
// the Ledger app's share look (dark glass, orange light, Sora; ledger/js/
// share-svg.js), drawn on a canvas so the page's strict CSP holds. Pure apart
// from the canvas: SdmsShare.indents(table) turns an SDMS Pro table into
// rows, SdmsShare.picture(...) draws them and gives a PNG Blob.
"use strict";
(() => {
  const C = { bg: "#0b0807", ink: "#f5f0eb", muted: "#b4aba2", faint: "#7c746c", good: "#2fd08a", warn: "#ffb23e",
              bad: "#ff6b5e", blue: "#3987e5" };
  const SANS = 'Sora, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const W = 1080;
  const PAD = 56;

  // 29/12/2026 -> "29 Dec"
  const day = (s) => {
    const m = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(s || "");
    return m ? `${Number(m[1])} ${MON[Number(m[2]) - 1] || m[2]}` : (s || "");
  };
  const rupees = (n) => `₹${Math.round(n).toLocaleString("en-IN")}`;
  const kl = (s) => `${Number(s).toLocaleString("en-IN", { maximumFractionDigits: 3 })} KL`;

  // the status's colour: not executed amber, shipment created blue, dispatched green
  function tone(status) {
    const s = String(status || "").toUpperCase();
    if (/NOT\s+EXECUTED/.test(s)) return C.warn;
    if (/SHIPMENT\s+CREATED/.test(s)) return C.blue;
    if (/DISPATCH|DELIVER|INVOICED|EXECUTED/.test(s)) return C.good;
    if (/CANCEL|REJECT|BLOCK/.test(s)) return C.bad;
    return C.muted;
  }

  // an SDMS Pro table ({columns, rows}) -> [{so, status, product, amount, line, issue}]
  function indents(t) {
    const cols = (t && t.columns || []).map((c) => String(c).toLowerCase());
    const at = (re, not) => cols.findIndex((c) => re.test(c) && !(not && not.test(c)));
    const i = {
      so: at(/sap order|so n|order no/), status: at(/execution status/) >= 0 ? at(/execution status/) : at(/status/),
      product: at(/product|material/), booked: at(/booking date|order date/), delivery: at(/deliv/),
      type: at(/order type/), invoice: at(/invoice/), issue: at(/issue|reason/),
      tt: at(/^(tt|tt no\.?|truck|vehicle|vehicle no\.?|tanker)$/),
    };
    return (t && t.rows || []).map((r) => {
      const v = (k) => (i[k] >= 0 && i[k] < r.length ? String(r[i[k]] || "").trim() : "");
      // "HSD-BSVI [PDRP]: 20.000 - 1962926.00 EBMS [PDRP]: 5.000 - 524764.00" (recent), else the material
      const parts = [...v("product").matchAll(/([^:]+?):\s*([\d.]+)\s*-\s*([\d.]+)/g)]
        .map((m) => ({ name: m[1].trim(), kl: Number(m[2]), rs: Number(m[3]) }));
      const amount = parts.reduce((a, p) => a + (p.rs || 0), 0);
      const line = [v("booked") && `Booked ${day(v("booked"))}`, v("delivery") && `Delivery ${day(v("delivery"))}`,
                    v("type"), v("invoice") && `Invoice ${v("invoice")}`].filter(Boolean).join("  ·  ");
      const issue = v("issue");
      return {
        so: v("so") || String(r[0] || ""), status: v("status"), tt: v("tt"),
        product: parts.length ? parts.map((p) => `${p.name} ${kl(p.kl)}`).join("  +  ") : v("product"),
        amount: amount > 0 ? rupees(amount) : "", line,
        issue: issue && !/^reason not available$/i.test(issue) ? issue : "",
      };
    });
  }

  // ---- drawing --------------------------------------------------------------------------
  const font = (size, weight = 400) => `${weight} ${size}px ${SANS}`;
  function fit(g, text, max) {
    text = String(text || "");
    if (g.measureText(text).width <= max) return text;
    while (text && g.measureText(`${text}…`).width > max) text = text.slice(0, -1);
    return `${text.trimEnd()}…`;
  }
  function T(g, x, y, text, { size = 20, weight = 400, fill = C.ink, align = "left", max, spacing = 0, alpha = 1 } = {}) {
    g.font = font(size, weight);
    g.fillStyle = fill;
    g.globalAlpha = alpha;
    g.textAlign = align;
    if ("letterSpacing" in g) g.letterSpacing = `${spacing}px`;
    g.fillText(max ? fit(g, text, max) : String(text), x, y);
    if ("letterSpacing" in g) g.letterSpacing = "0px";
    g.globalAlpha = 1;
    return g.measureText(String(text)).width;
  }
  function box(g, x, y, w, h, r, fill, alpha = 1, stroke) {
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.globalAlpha = alpha;
    g.fillStyle = fill;
    g.fill();
    if (stroke) { g.globalAlpha = Math.min(1, alpha * 3); g.strokeStyle = stroke; g.lineWidth = 1.5; g.stroke(); }
    g.globalAlpha = 1;
  }
  function glow(g, cx, cy, r, color, alpha, h) {
    const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0, color);
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.globalAlpha = alpha;
    g.fillStyle = grad;
    g.fillRect(0, 0, W, h);
    g.globalAlpha = 1;
  }
  function pill(g, xRight, y, text, color) {
    g.font = font(15, 700);
    const w = g.measureText(text).width + 30;
    box(g, xRight - w, y, w, 32, 16, color, 0.16, color);
    T(g, xRight - w / 2, y + 22, text, { size: 15, weight: 700, fill: color, align: "center" });
  }

  const ROW = 112;
  const ROW_ISSUE = 140;
  const rowH = (r) => (r.issue ? ROW_ISSUE : ROW);

  // sections: [{title, rows, empty}]; hero: {label, value, right: [[label, value]]}
  function height(sections) {
    let h = 48 + 172 + 230;
    for (const s of sections) h += 64 + (s.rows.length ? s.rows.reduce((a, r) => a + rowH(r) + 12, 0) : 56) + 20;
    return h + 90;
  }

  async function picture({ what, readAt, hero, sections, logo }) {
    try { await document.fonts.load(font(32, 800)); await document.fonts.load(font(20, 400)); } catch { /* (system font) */ }
    const h = height(sections);
    const c = document.createElement("canvas");
    c.width = W; c.height = h;
    const g = c.getContext("2d");
    g.textBaseline = "alphabetic";
    g.fillStyle = C.bg; g.fillRect(0, 0, W, h);
    glow(g, W * 0.85, 0, W * 0.75, "#f4511e", 0.34, h);
    glow(g, 0, 80, W * 0.6, "#ff9e42", 0.15, h);
    glow(g, W / 2, h + 40, W * 0.65, "#7828b4", 0.16, h);

    // the brand row: logo, VRIDDHI FUELS, what this is; when it was read on the right
    let y = 48;
    g.save();
    box(g, PAD, y, 92, 92, 22, "#fbfaf8");
    if (logo) { g.beginPath(); g.roundRect(PAD, y, 92, 92, 22); g.clip(); g.drawImage(logo, PAD, y, 92, 92); }
    g.restore();
    T(g, PAD + 116, y + 44, "VRIDDHI FUELS", { size: 32, weight: 800, spacing: 1.5 });
    T(g, PAD + 116, y + 78, what, { size: 20, fill: C.muted, max: W - 2 * PAD - 116 - 240 });
    T(g, W - PAD, y + 36, "READ AT", { size: 15, weight: 700, fill: C.faint, align: "right", spacing: 2 });
    T(g, W - PAD, y + 72, readAt, { size: 24, weight: 700, align: "right" });
    box(g, PAD, y + 124, W - 2 * PAD, 1.5, 0, "#fff", 0.1);
    y += 172;

    // the hero: the orange tile with the count
    const hw = W - 2 * PAD;
    const grad = g.createLinearGradient(PAD, y, PAD + hw, y + 200);
    grad.addColorStop(0, "#f4511e"); grad.addColorStop(0.55, "#ff7a1a"); grad.addColorStop(1, "#ff9e42");
    box(g, PAD, y, hw, 200, 30, grad);
    T(g, PAD + 40, y + 56, hero.label, { size: 19, weight: 700, fill: "#fff", alpha: 0.86, spacing: 2, max: hw - 400 });
    T(g, PAD + 40, y + 154, hero.value, { size: 74, weight: 800, fill: "#fff", spacing: -1.5 });
    hero.right.slice(0, 2).forEach(([lbl, val], i) => {
      const yy = y + 56 + i * 64;
      T(g, PAD + hw - 40, yy, lbl, { size: 16, weight: 700, fill: "#fff", alpha: 0.78, align: "right", spacing: 1.5 });
      T(g, PAD + hw - 40, yy + 32, val, { size: 25, weight: 700, fill: "#fff", align: "right" });
    });
    y += 230;

    // each card: its title, then a row per indent
    for (const s of sections) {
      T(g, PAD, y + 34, s.title, { size: 18, weight: 800, fill: C.muted, spacing: 2, max: W - 2 * PAD - 120 });
      T(g, W - PAD, y + 34, String(s.rows.length), { size: 22, weight: 800, align: "right" });
      y += 64;
      if (!s.rows.length) {
        T(g, PAD + 20, y + 32, s.empty || "None", { size: 19, fill: C.faint });
        y += 56;
      }
      for (const r of s.rows) {
        const rh = rowH(r);
        box(g, PAD, y, W - 2 * PAD, rh, 20, "#fff", 0.045, "rgba(255,255,255,.35)");
        const color = tone(r.status);
        box(g, PAD, y + 18, 5, rh - 36, 2.5, color, 0.9);
        T(g, PAD + 28, y + 40, r.so, { size: 26, weight: 800, max: 330 });
        if (r.tt) {                                    // the TT, as big as the SO and lit up beside it
          g.font = font(26, 800);
          const x = PAD + 28 + Math.min(330, g.measureText(r.so).width) + 18;
          const label = `TT ${r.tt}`;
          const w = g.measureText(label).width + 28;
          box(g, x, y + 10, w, 42, 12, color, 0.95);
          T(g, x + 14, y + 40, label, { size: 26, weight: 800, fill: "#0b0807" });
        }
        if (r.status) pill(g, W - PAD - 22, y + 16, r.status.toUpperCase(), color);
        T(g, PAD + 28, y + 70, r.product, { size: 19, max: W - 2 * PAD - 56 - (r.amount ? 230 : 0) });
        if (r.amount) T(g, W - PAD - 22, y + 72, r.amount, { size: 21, weight: 800, align: "right" });
        T(g, PAD + 28, y + 98, r.line, { size: 16, fill: C.muted, max: W - 2 * PAD - 56 });
        if (r.issue) T(g, PAD + 28, y + 126, `Issue: ${r.issue}`, { size: 16, weight: 700, fill: C.bad, max: W - 2 * PAD - 56 });
        y += rh + 12;
      }
      y += 20;
    }
    box(g, PAD, y, W - 2 * PAD, 1.5, 0, "#fff", 0.1);
    T(g, PAD, y + 40, "Vriddhi Fuels  ·  as IOCL SDMS Pro (e-Mitra) showed them", { size: 15, fill: C.faint, max: W - 2 * PAD });
    return new Promise((res) => c.toBlob(res, "image/png"));
  }

  window.SdmsShare = { indents, picture, tone };
})();
