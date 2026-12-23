// Phase 2: drawing the bills and making the PDFs.
//   tankerBillSvg() — the Billing sheet (A4), same layout and coordinates as
//                     the /tanker app (measured from the Excel export)
//   slipSvg()       — the HSD Bill sheet's credit memo (A5)
// The SVG builders are pure (tested in node); pdf / zip helpers need a browser.

import { dmy } from './bills.js';

export const A4 = { width: 595.28, height: 841.89 };
export const A5 = { width: 420, height: 595 };

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FONT = '&quot;Times New Roman&quot;,Times,&quot;Liberation Serif&quot;,serif';

// 1234567 -> 12,34,567 (whole rupees, like the tanker bill)
export function inr(n) {
  const s = String(Math.trunc(Math.abs(Number(n) || 0)));
  if (s.length <= 3) return s;
  return `${s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${s.slice(-3)}`;
}

// Excel's "#,##0.00"
export function money2(n) {
  return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const ddmmyy = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}` : '');

// bill: {sale_date, bill_no, vehicle, qty, rate, amount, po}
// company: Tanker Master row {company, address[3], payment[5]}
// images: {letterhead, stamp} — URLs (data: URLs when turned into a PDF)
export function tankerBillSvg(bill, company, images = {}) {
  const qty = Number(bill.qty) || 0;
  const heavy = qty > 3000;                        // Density / Seal lines (Billing B25, B28)
  const a = (company && company.address) || [];
  const pay = (company && company.payment) || [];
  const po = String(bill.po || '').trim();
  const t = (x, y, text, attrs = '') => (text ? `<text x="${x}" y="${y}" ${attrs}>${esc(text)}</text>` : '');
  return `<svg lang="en" xml:lang="en" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${A4.width} ${A4.height}" width="${A4.width}" height="${A4.height}" font-family="${FONT}">
<rect x="0" y="0" width="${A4.width}" height="${A4.height}" fill="#fff"/>
${images.letterhead ? `<image href="${esc(images.letterhead)}" x="34.2" y="41.3" width="529.3" height="159.4" preserveAspectRatio="none"/>` : ''}
${images.stamp ? `<image href="${esc(images.stamp)}" x="52.7" y="746.2" width="150.8" height="57.1" preserveAspectRatio="none"/>` : ''}
<g font-size="15.4" font-weight="bold" fill="#ED7D31">
<text x="56.6" y="212.2">Bill To</text><text x="380.2" y="212.2">Date:</text><text x="357.1" y="267.8">Product:</text>
</g>
<text x="56.6" y="319.7" font-size="13.4" font-weight="bold">Invoice Details:</text>
<g stroke="#000" stroke-width="0.9">
<line x1="54.25" y1="322.6" x2="54.25" y2="366.7"/><line x1="125.3" y1="322.6" x2="125.3" y2="366.7"/>
<line x1="187.7" y1="322.6" x2="187.7" y2="366.7"/><line x1="288.5" y1="322.6" x2="288.5" y2="366.7"/>
<line x1="352.8" y1="322.6" x2="352.8" y2="366.7"/><line x1="418.1" y1="322.6" x2="418.1" y2="366.7"/>
<line x1="501.6" y1="322.6" x2="501.6" y2="366.7"/>
<line x1="54.25" y1="323.05" x2="501.6" y2="323.05"/><line x1="54.25" y1="344.15" x2="501.6" y2="344.15"/>
<line x1="54.25" y1="366.25" x2="501.6" y2="366.25"/>
</g>
<g font-size="15.4" font-weight="bold" text-anchor="middle">
<text x="89.8" y="338.9">Date</text><text x="156.5" y="338.9">Bill No</text><text x="238.1" y="338.9">Vehicle</text>
<text x="320.65" y="338.9">Quantity</text><text x="385.45" y="338.9">Price/Ltr</text><text x="459.85" y="338.9">Amount</text>
</g>
<g font-size="15.4" text-anchor="middle">
${t(89.8, 361.0, ddmmyy(bill.sale_date))}${t(156.5, 361.0, bill.bill_no)}${t(238.1, 361.0, String(bill.vehicle || '').toUpperCase())}
${t(320.65, 361.0, qty ? String(Math.trunc(qty)) : '')}${t(385.45, 361.0, bill.rate != null && bill.rate !== '' ? Number(bill.rate).toFixed(2) : '')}
${t(498, 361.0, bill.amount ? `₹${inr(bill.amount)}` : '', 'text-anchor="end" font-weight="bold" fill="#FF0000"')}
</g>
<g font-size="15.4">
${t(420.5, 212.2, ddmmyy(bill.sale_date), 'font-weight="bold"')}${t(420.5, 267.8, 'High Speed Diesel', 'font-weight="bold"')}
${t(56.6, 230.4, company ? company.company : '', 'font-weight="bold"')}
${t(56.6, 248.6, a[0])}${t(56.6, 267.8, a[1])}${t(56.6, 286.1, a[2], 'font-style="italic"')}
${po ? `${t(56.6, 409.0, 'P.O. No.:', 'font-weight="bold"')}${t(127.7, 409.0, po, 'font-weight="bold"')}` : ''}
${heavy ? `${t(56.6, 443.5, 'Density-', 'font-style="italic"')}${t(56.6, 498.2, 'Seal No-', 'font-style="italic"')}` : ''}
${t(56.6, 569.3, pay[0], 'font-weight="bold"')}${t(56.6, 586.6, pay[1])}${t(56.6, 603.8, pay[2])}${t(56.6, 621.1, pay[3])}${t(56.6, 638.4, pay[4])}
<text x="56.6" y="818.9">for VRIDDHI FUELS</text><text x="421.4" y="818.9" font-style="italic">Signature of Customer</text>
</g>
</svg>`;
}

export const PRODUCT_NAME = { HSD: 'High Speed Diesel', MS: 'Motor Spirit', XG: 'XtraGreen Diesel' };

const dmyShort = (iso) => (iso ? `${Number(iso.slice(8, 10))}-${Number(iso.slice(5, 7))}-${iso.slice(0, 4)}` : '');

// 1791000 -> 17,91,000.00 (Excel's "#,##0.00" on an Indian-locale Mac)
export function inr2(n) {
  const v = Number(n) || 0;
  const [whole, frac] = Math.abs(v).toFixed(2).split('.');
  const grouped = whole.length <= 3 ? whole : `${whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${whole.slice(-3)}`;
  return `${v < 0 ? '-' : ''}${grouped}.${frac}`;
}

const ARIAL = 'Arial,&quot;Arial Unicode MS&quot;,Arimo,&quot;Liberation Sans&quot;,Helvetica,sans-serif';
const TIMES = '&quot;Times New Roman&quot;,Times,&quot;Liberation Serif&quot;,serif';

// The HSD Bill sheet's credit memo (A5). Positions, sizes and lines are
// measured from a real Excel export of Print Bills.
// header: {title, mobile, lines[]} (A1, D1, A2:A8); stamp: image URL or ''
export function slipSvg(bill, header = {}, stamp = '') {
  const W = A5.width;
  const H = A5.height;
  const out = [];
  // text placed by its PDF box top (y0) -> SVG baseline (Arial ascent .905, Times .891)
  const t = (x, y0, size, text, { bold = false, anchor = 'start', font = ARIAL, fill = '#000', clip = '' } = {}) => {
    const base = y0 + size * (font === TIMES ? 0.891 : 0.905);
    out.push(`<text x="${x}" y="${base.toFixed(2)}" font-size="${size}" font-family="${font}"${bold ? ' font-weight="bold"' : ''}${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}${fill !== '#000' ? ` fill="${fill}"` : ''}${clip ? ` clip-path="url(#${clip})"` : ''}>${esc(text)}</text>`);
  };
  const rect = (x0, y0, x1, y1) => out.push(`<rect x="${x0}" y="${y0}" width="${(x1 - x0).toFixed(2)}" height="${(y1 - y0).toFixed(2)}" fill="#000"/>`);

  rect(18.62, 17.64, 128.38, 35.28);
  t(21.6, 18.9, 13.7, header.title || 'CREDIT MEMO', { bold: true, fill: '#fff' });
  if (header.mobile) t(396.9, 19.1, 13.7, header.mobile, { bold: true, anchor: 'end', font: TIMES });
  const tops = [40.9, 59.0, 74.7, 90.4, 106.1, 121.8, 138.4];
  (header.lines || []).slice(0, 7).forEach((line, i) => {
    if (i === 0) t(210, tops[0], 15.7, line, { bold: true, anchor: 'middle', font: TIMES });
    else t(210, tops[i], 12.7, line, { anchor: 'middle' });
  });

  t(21.6, 162.0, 13.7, 'No. :');
  t(130.3, 162.0, 13.7, bill.bill_no, { bold: true });
  t(264.6, 162.0, 13.7, 'Date :');
  t(306.7, 162.0, 13.7, dmyShort(bill.sale_date), { bold: true });
  t(21.6, 187.5, 13.7, 'M/s :');
  t(130.3, 188.4, 12.7, bill.customer, { bold: true, clip: 'edge' });
  t(21.6, 210.0, 13.7, 'Vehicle No. :');
  t(130.3, 210.0, 13.7, bill.vehicle || '', { bold: true, clip: 'edge' });

  // table borders: 0.98 pt filled bars, as in the export
  rect(18.62, 239.12, 19.6, 513.52);
  rect(398.86, 240.1, 399.84, 513.52);
  rect(166.6, 240.1, 167.58, 393.96);
  rect(258.72, 240.1, 259.7, 410.62);
  rect(303.8, 240.1, 304.78, 410.62);
  for (const y of [239.12, 255.78, 392.98, 409.64, 426.3, 512.54]) rect(19.6, y, 399.84, y + 0.98);

  t(21.6, 240.4, 13.7, 'Particulars');
  t(213.15, 240.4, 13.7, 'Quantity', { anchor: 'middle' });
  t(282.1, 240.4, 13.7, 'Rate', { anchor: 'middle' });
  t(352.25, 240.4, 13.7, 'Amount', { anchor: 'middle' });
  const qty = Number(bill.qty) || 0;
  t(21.6, 263.9, 13.7, PRODUCT_NAME[bill.product] || PRODUCT_NAME.HSD, { bold: true, clip: 'col1' });
  t(213.85, 264.8, 12.7, `${qty.toFixed(2)} LTR`, { bold: true, anchor: 'middle' });
  t(302.1, 264.8, 12.7, (Number(bill.rate) || 0).toFixed(2), { bold: true, anchor: 'end' });
  t(397.1, 264.8, 12.7, inr2(bill.amount), { bold: true, anchor: 'end' });

  t(139.15, 394.3, 13.7, 'Thank You', { bold: true, anchor: 'middle' });
  t(301.7, 394.3, 13.7, 'Total', { bold: true, anchor: 'end' });
  t(397.1, 395.2, 12.7, `₹ ${inr2(bill.amount)}`, { bold: true, anchor: 'end' });

  if (stamp) out.push(`<image href="${esc(stamp)}" x="300.86" y="428.26" width="83.3" height="65.66" preserveAspectRatio="none"/>`);
  t(21.6, 497.2, 13.7, "Customer's Sign.", { bold: true });
  t(396.5, 497.2, 13.7, 'Sign.of Salesman', { bold: true, anchor: 'end' });

  return `<svg lang="en" xml:lang="en" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<defs><clipPath id="edge"><rect x="0" y="0" width="398.8" height="${H}"/></clipPath><clipPath id="col1"><rect x="0" y="0" width="166.6" height="${H}"/></clipPath></defs>
<rect x="0" y="0" width="${W}" height="${H}" fill="#fff"/>
${out.join('\n')}
</svg>`;
}

// ---- browser-only: PDF and zip -------------------------------------------------

const JSPDF = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
const JSZIP = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';

function loadScript(src, ready) {
  if (ready()) return Promise.resolve(ready());
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => (ready() ? resolve(ready()) : reject(new Error(`${src} loaded without its library`)));
    s.onerror = () => reject(new Error(`Couldn't load ${new URL(src).hostname}. Check the internet connection.`));
    document.head.append(s);
  });
}

const dataUrlCache = new Map();
export async function toDataUrl(url) {
  if (!dataUrlCache.has(url)) {
    dataUrlCache.set(url, fetch(url).then((r) => r.blob()).then((b) => new Promise((res) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.readAsDataURL(b);
    })));
  }
  return dataUrlCache.get(url);
}

// An SVG drawn through an <img> is its own document: it inherits neither
// the page's fonts nor its language, and its embedded @font-face fonts
// load asynchronously AFTER img.decode() resolves. Two failure modes:
// (1) Language: with no lang on the SVG root, text shaping uses the
// browser/OS locale. Sora carries a Turkish "locl" substitution
// (i -> i.loclTRK, a tall stem whose dot merges into it at card sizes),
// so exports from a browser whose locale resolves that way showed
// "Log\u0131st\u0131cs Pr\u0131vate L\u0131m\u0131ted" in bold company names while every
// other letter was true Sora and the phone export was correct. The page
// is lang="en" but the SVG-as-img never saw it. Fix: pin lang="en" on
// the root (share-svg.js / bill SVGs, and again here for any caller) and
// switch "locl" off for text.
// (2) Font timing: drawing too early bakes in a fallback font. So
// register the same embedded fonts in this document via FontFace and
// await their load (primes the font cache with the exact files), then
// redraw until the pixels stop changing \u2014 with a minimum wait, because
// two identical fallback frames 200 ms apart do not prove the SVG's own
// font swap has happened yet.
const svgFontCache = new Map();
async function ensureSvgFonts(svg) {
  if (!svg.includes('@font-face') || typeof FontFace === 'undefined' || !document.fonts) return;
  const jobs = [];
  for (const block of svg.matchAll(/@font-face\s*{([^}]*)}/g)) {
    const css = block[1];
    const family = (css.match(/font-family:\s*['"]?([^;'"]+)['"]?\s*;/) || [])[1];
    const src = (css.match(/url\((data:[^)]+)\)/) || [])[1];
    if (!family || !src) continue;
    const weight = (css.match(/font-weight:\s*([^;]+);/) || [])[1]?.trim() || '400';
    const style = (css.match(/font-style:\s*([^;]+);/) || [])[1]?.trim() || 'normal';
    // Keep the subset's unicode-range: registering latin and latin-ext
    // faces of one weight without it makes them indistinguishable, and
    // the sample-text load below can prime the wrong subset file.
    const unicodeRange = (css.match(/unicode-range:\s*([^;]+);/) || [])[1]?.trim();
    const key = `${family}|${weight}|${style}|${unicodeRange || ''}|${src.length}|${src.slice(-64)}`;
    if (!svgFontCache.has(key)) {
      svgFontCache.set(key, (async () => {
        const face = new FontFace(family.trim(), `url(${src})`, { weight, style, ...(unicodeRange ? { unicodeRange } : {}) });
        document.fonts.add(face);
        // sample text with dotted i's, so the latin subset actually loads
        await face.load();
        await document.fonts.load(`${style} ${String(weight).split(' ')[0]} 21px "${family.trim()}"`, 'Private Limited').catch(() => null);
      })().catch(() => null));
    }
    jobs.push(svgFontCache.get(key));
  }
  await Promise.all(jobs);
}

// Pin the shaping language to English whatever the exporting browser's
// locale is (see the locl note above): lang on the root, plus "locl" off
// for text, for SVGs whose builder did not already do both.
function pinSvgLanguage(svg) {
  let out = svg;
  if (!/<svg[^>]*\blang=/.test(out)) out = out.replace(/<svg\b/, '<svg lang="en" xml:lang="en"');
  if (!out.includes('"locl"')) {
    out = out.replace(/(<svg[^>]*>)/, '$1<style>text { font-feature-settings: "locl" 0; font-language-override: "ENG"; }</style>');
  }
  return out;
}

async function svgToJpegViaImg(svgIn, size, scale) {
  const svg = pinSvgLanguage(svgIn);
  await ensureSvgFonts(svg);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(size.width * scale);
  canvas.height = Math.round(size.height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const draw = () => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  };
  draw();
  if (svg.includes('@font-face')) {
    // Wait out the SVG document's own font loading: redraw until the
    // pixels stop changing (sampled hash). Minimum ~1.2 s before
    // stability counts \u2014 identical fallback frames early on only mean
    // the swap has not happened yet \u2014 then two stable frames in a row,
    // max ~5 s.
    const sampleHash = () => {
      const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let h = 0;
      for (let i = 0; i < d.length; i += 997) h = ((h * 31) + d[i]) >>> 0;
      return h;
    };
    let prev = sampleHash();
    let stable = 0;
    for (let waited = 0; waited < 5000; waited += 200) {
      await new Promise((r) => setTimeout(r, 200));
      draw();
      const now = sampleHash();
      stable = now === prev ? stable + 1 : 0;
      prev = now;
      if (waited >= 1200 && stable >= 2) break;
    }
  }
  return canvas.toDataURL('image/jpeg', 0.92);
}


// Inline-DOM rendering (the robust path). PR #480/#481 pinned lang="en"
// and "locl" off on the SVG-as-<img> document, yet exports from the cloud
// Chromium still showed dotless ı in bold company names (370,936-byte
// exports, zoom-verified) — an SVG loaded as an image is an isolated
// document and that browser evidently does not honour the language pins
// for text shaping there. Rendering the same SVG inline in THIS document
// shapes text exactly like the on-screen preview (page lang="en", Sora
// loaded in the document), and html2canvas — already a dependency for
// the Register PDFs — rasterises it. Any failure falls back to the
// SVG-as-img path above, so export never breaks outright.
async function svgToJpegInline(svgIn, size, scale) {
  const svg = pinSvgLanguage(svgIn);
  await ensureSvgFonts(svg);            // register embedded faces in-document
  if (document.fonts) {
    await Promise.all([400, 600, 700, 800].map((w) =>
      document.fonts.load(`${w} 21px Sora`, 'Private Limited').catch(() => null)));
    await document.fonts.ready.catch(() => {});
  }
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (doc.querySelector('parsererror')) throw new Error('inline SVG parse failed');
  const node = document.importNode(doc.documentElement, true);
  node.setAttribute('lang', 'en');
  node.setAttribute('width', String(size.width));
  node.setAttribute('height', String(size.height));
  const host = document.createElement('div');
  host.lang = 'en';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${size.width}px;`
    + `height:${size.height}px;overflow:hidden;pointer-events:none;`
    + 'font-feature-settings:"locl" 0;font-language-override:"ENG";';
  host.append(node);
  document.body.append(host);
  try {
    // Let layout + font swap settle in the live document before capture.
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    if (document.fonts) await document.fonts.ready.catch(() => {});
    const html2canvas = await loadScript(HTML2CANVAS, () => window.html2canvas);
    const shot = await Promise.race([
      html2canvas(host, {
        scale, width: size.width, height: size.height,
        windowWidth: size.width, windowHeight: size.height,
        backgroundColor: '#ffffff', logging: false, useCORS: true,
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('inline render timed out')), 20000)),
    ]);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(size.width * scale);
    canvas.height = Math.round(size.height * scale);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(shot, 0, 0, canvas.width, canvas.height);
    // Reject a blank capture (html2canvas occasionally yields one for
    // off-screen nodes) so the caller falls back instead of sharing it.
    const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let varied = 0;
    for (let i = 0; i < d.length; i += 4004) {
      if (d[i] < 240 || d[i + 1] < 240 || d[i + 2] < 240) varied++;
    }
    if (!varied) throw new Error('inline render came out blank');
    return canvas.toDataURL('image/jpeg', 0.92);
  } finally {
    host.remove();
  }
}

async function svgToJpeg(svg, size, scale) {
  try {
    return await svgToJpegInline(svg, size, scale);
  } catch (e) {
    // Visible in devtools: if exports ever look wrong again, this says
    // whether the inline path ran or silently fell back to SVG-as-img.
    console.warn('ledger export: inline render failed, using SVG-as-img', e);
    return svgToJpegViaImg(svg, size, scale);
  }
}

// one page as a JPEG Blob, `size` in pixels (for sharing as an image)
export async function jpegFromSvg(svg, size) {
  const url = await svgToJpeg(svg, size, 1);
  return (await fetch(url)).blob();
}

// ---- statements: font and stamp ---------------------------------------------------------

// The statements use Times New Roman, like the workbook. Phones without it
// (Android calls its own serif font "Times New Roman") get Tinos — a free
// font with exactly the same letter widths — under that name, so the
// pictures keep Excel's layout. '' when the real font (or one with the same
// widths) is there.
const TINOS_CSS = 'https://fonts.googleapis.com/css2?family=Tinos:ital,wght@0,400;0,700;1,400;1,700&display=block';
const TNR_TEST = 'Ledger Account 0123456789 WMwm';
const TNR_WIDTH = 1530.2246;                 // that text at 100px in Times New Roman
let fontCssPromise = null;
export function hasTimesMetrics() {
  const c = document.createElement('canvas').getContext('2d');
  c.font = '100px "Times New Roman"';
  return Math.abs(c.measureText(TNR_TEST).width - TNR_WIDTH) / TNR_WIDTH < 0.003;
}
export function statementFontCss() {
  if (!fontCssPromise) {
    fontCssPromise = (async () => {
      if (hasTimesMetrics()) return '';
      try {
        const css = await (await fetch(TINOS_CSS)).text();
        const blocks = css.split('/*').filter((b) => /^\s*latin(-ext)?\s*\*\//.test(b)).map((b) => b.slice(b.indexOf('*/') + 2));
        let out = blocks.join('\n').replaceAll("font-family: 'Tinos'", "font-family: 'Times New Roman'");
        for (const url of new Set([...out.matchAll(/url\((https:[^)]+)\)/g)].map((m) => m[1]))) {
          out = out.split(url).join(await toDataUrl(url));
        }
        return out;
      } catch {
        return '';                           // offline: the phone's own serif font
      }
    })();
  }
  return fontCssPromise;
}

// The shared ledger / outstanding pictures (share-svg.js) use the app's font,
// Sora. A picture made from an SVG can't fetch anything, so the font goes in
// as data: URLs. '' when offline: the phone's own sans-serif font.
const SORA_CSS = 'https://fonts.googleapis.com/css2?family=Sora:wght@400;600;700;800&display=block';
let brandFontPromise = null;
export function brandFontCss() {
  if (!brandFontPromise) {
    brandFontPromise = (async () => {
      try {
        // Embedded Sora with the GSUB "locl" feature stripped (sora-font.js):
        // the definitive dotless-i fix. lang/font-feature pins (PR #481) and
        // inline-DOM rendering (#482) still exported dotless ı from the cloud
        // Chromium, because html2canvas serialises inline SVG back into an
        // image document and that browser's shaping there selected Sora's
        // Turkish locl substitution regardless. A font with no locl feature
        // cannot apply it on any path or locale. Variable font, weight range.
        const { SORA_LATIN_WOFF2_B64, SORA_LATIN_EXT_WOFF2_B64 } = await import('./sora-font.js');
        const face = (b64, range) => `@font-face { font-family: 'Sora'; font-style: normal;`
          + ` font-weight: 400 800; font-display: block;`
          + ` src: url(data:font/woff2;base64,${b64}) format('woff2'); unicode-range: ${range}; }`;
        return [
          face(SORA_LATIN_EXT_WOFF2_B64, 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF'),
          face(SORA_LATIN_WOFF2_B64, 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD'),
        ].join('\n');
      } catch { /* fall through to the Google Fonts fetch below */ }
      try {
        const css = await (await fetch(SORA_CSS)).text();
        const blocks = css.split('/*').filter((b) => /^\s*latin(-ext)?\s*\*\//.test(b)).map((b) => b.slice(b.indexOf('*/') + 2));
        let out = blocks.join('\n');
        for (const url of new Set([...out.matchAll(/url\((https:[^)]+)\)/g)].map((m) => m[1]))) {
          out = out.split(url).join(await toDataUrl(url));
        }
        return out;
      } catch {
        return '';
      }
    })();
  }
  return brandFontPromise;
}

// The Quotation and Proforma Invoice sheets are set in Aptos Narrow, which
// most phones and browsers don't have: Roboto Condensed (about as narrow)
// stands in for it as "VF Narrow", as data: URLs so it works inside a
// picture too. '' when offline (the text then shrinks to fit its cells).
const NARROW_CSS = 'https://fonts.googleapis.com/css2?family=Roboto+Condensed:ital,wght@0,400;0,700;1,400;1,700&display=block';
let narrowPromise = null;
export function narrowFontCss() {
  if (!narrowPromise) {
    narrowPromise = (async () => {
      try {
        const css = await (await fetch(NARROW_CSS)).text();
        const blocks = css.split('/*').filter((b) => /^\s*latin(-ext)?\s*\*\//.test(b)).map((b) => b.slice(b.indexOf('*/') + 2));
        let out = blocks.join('\n').replaceAll("font-family: 'Roboto Condensed'", "font-family: 'VF Narrow'");
        for (const url of new Set([...out.matchAll(/url\((https:[^)]+)\)/g)].map((m) => m[1]))) {
          out = out.split(url).join(await toDataUrl(url));
        }
        return out;
      } catch {
        return '';
      }
    })();
  }
  return narrowPromise;
}

// Puts the narrow font into the page too (for the on-screen preview and for
// measuring text) and waits until it is ready.
export async function useNarrowFont() {
  const css = await narrowFontCss();
  if (css && !document.getElementById('vf-narrow-font')) {
    const style = document.createElement('style');
    style.id = 'vf-narrow-font';
    style.textContent = css;
    document.head.append(style);
  }
  if (css) await Promise.all(['400 12px', 'bold 12px', 'italic 12px'].map((f) => document.fonts.load(`${f} "VF Narrow"`).catch(() => null)));
  return css;
}

// Where the stamp's ink sits inside the picture, as fractions [x0, y0, x1, y1]
// (the drawing places the ink where Excel's footer stamp is).
export async function inkBox(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const w = Math.min(400, img.naturalWidth);
  const h = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * w));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w; let y0 = h; let x1 = -1; let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (d[i + 3] > 60 && Math.min(d[i], d[i + 1], d[i + 2]) < 200) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : [x0 / w, y0 / h, (x1 + 1) / w, (y1 + 1) / h];
}

// svgs: page SVG strings (images already as data: URLs) -> PDF Blob
export async function pdfFromSvgs(svgs, size, { scale = 2 } = {}) {
  const { jsPDF } = await loadScript(JSPDF, () => window.jspdf);
  const pdf = new jsPDF({ unit: 'pt', format: [size.width, size.height], orientation: 'portrait', compress: true });
  for (let i = 0; i < svgs.length; i++) {
    if (i) pdf.addPage([size.width, size.height], 'portrait');
    pdf.addImage(await svgToJpeg(svgs[i], size, scale), 'JPEG', 0, 0, size.width, size.height);
  }
  return pdf.output('blob');
}

export const loadJSZip = () => loadScript(JSZIP, () => window.JSZip);

// A page of the app drawn as it shows (the Register's paper pages) -> an A4
// landscape PDF Blob: for phones, where a home-screen app can't print, the
// PDF goes to the share sheet (Print, Save to Files…). html2canvas draws the
// page itself, so it works on iPhone Safari too.
const HTML2CANVAS = 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
export const pdfFromElement = (el, opts) => pdfFromElements([el], opts);
// several pages, one element each (the month's DSR of every product, say)
export async function pdfFromElements(els, { scale = 2 } = {}) {
  const [html2canvas, { jsPDF }] = await Promise.all([loadScript(HTML2CANVAS, () => window.html2canvas), loadScript(JSPDF, () => window.jspdf)]);
  // html2canvas rasterises with whatever fonts are ready: wait for the
  // paper fonts (Kalam month name even in Printed look) before drawing,
  // or a cold/headless browser bakes in fallback letterforms.
  if (document.fonts) {
    await Promise.all([
      document.fonts.load('400 17px Kalam'), document.fonts.load('700 17px Kalam'),
      document.fonts.load('400 12px Arial'), document.fonts.load('700 12px Arial'),
    ]).catch(() => {});
    await document.fonts.ready.catch(() => {});
  }
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape', compress: true });
  const W = pdf.internal.pageSize.getWidth();
  const H = pdf.internal.pageSize.getHeight();
  const m = 16;
  for (let i = 0; i < els.length; i++) {
    const canvas = await html2canvas(els[i], { scale, backgroundColor: '#ffffff', logging: false, useCORS: true });
    if (i) pdf.addPage('a4', 'landscape');
    const k = Math.min((W - 2 * m) / canvas.width, (H - 2 * m) / canvas.height);
    const w = canvas.width * k;
    const h = canvas.height * k;
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', (W - w) / 2, (H - h) / 2, w, h);
  }
  return pdf.output('blob');
}

// The text of a PDF, a line a row (as the fleet app reads the banks' EMI
// schedules): pdf.js gives each page's words with their places; words on the
// same line (the same height, ±2 pt) are joined left to right. '' for a scan.
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs';
const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs';
let pdfjs = null;
export async function pdfText(file) {
  if (!pdfjs) {
    try {
      const [lib, worker] = await Promise.all([import(PDFJS), import(PDFJS_WORKER)]);
      globalThis.pdfjsWorker = { WorkerMessageHandler: worker.WorkerMessageHandler };
      pdfjs = lib;
    } catch {
      throw new Error('Couldn\'t load the PDF reader (cdnjs.cloudflare.com). Check the internet connection and try again.');
    }
  }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const out = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const { items } = await page.getTextContent();
    const lines = [];
    for (const it of items) {
      if (!it.str || !it.str.trim()) continue;
      const y = it.transform[5];
      let line = lines.find((l) => Math.abs(l.y - y) <= 2);
      if (!line) { line = { y, parts: [] }; lines.push(line); }
      line.parts.push({ x: it.transform[4], s: it.str });
    }
    lines.sort((a, b) => b.y - a.y);
    for (const l of lines) out.push(l.parts.sort((a, b) => a.x - b.x).map((x) => x.s.trim()).join('   '));
  }
  await doc.destroy();
  return out.join('\n');
}

export async function zipBlob(files, folder = '') {
  const JSZip = await loadScript(JSZIP, () => window.JSZip);
  const zip = new JSZip();
  const dir = folder ? zip.folder(folder) : zip;
  for (const f of files) dir.file(f.name, f.blob);
  return zip.generateAsync({ type: 'blob' });
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export { dmy };
