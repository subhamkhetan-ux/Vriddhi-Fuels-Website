// SDMS page logic (the Vriddhi Fuels app's SDMS tab): IOCL SDMS Pro tasks
// the tank stock server runs on demand (tank_stock/sdms_tasks.py). Its own
// file so the page runs under a strict CSP; everything from the server is
// shown with textContent.
"use strict";
(() => {
  const CSRF = document.querySelector('meta[name="ts-csrf"]').content;
  if (window.self !== window.top) document.documentElement.classList.add("embedded");
  const $ = (id) => document.getElementById(id);
  let state = null;
  let timer = null;
  let indKind = "own";
  const shown = {};          // what each result box was last drawn from
  // Recent indents: which statuses show (kept on this phone)
  const VIEWS = [["both", "Not executed + Shipment created"], ["ne", "Not executed"], ["sc", "Shipment created"], ["all", "All"]];
  let recentView = VIEWS.some(([k]) => k === localStorage.getItem("sdmsRecentView")) ? localStorage.getItem("sdmsRecentView") : "both";
  let shares = {};           // the share pictures, made before the tap (Web Share needs them ready)
  let logo = null;

  async function api(method, path, body) {
    const res = await fetch(path, {
      method, credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-TS-CSRF": CSRF },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `The server answered ${res.status}.`);
    return data;
  }
  const el = (tag, cls = "", text = null) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== null) e.textContent = text;
    return e;
  };
  const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric",
    minute: "2-digit", timeZone: "Asia/Kolkata" }) : "");
  const since = (iso) => {
    const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const ddmmyyyy = (iso) => iso.split("-").reverse().join("/");

  // which of the statuses a row has: "ne" (order not executed), "sc" (shipment created), "dn" (dispatched…)
  const statusCol = (t) => {
    const cols = (t.columns || []).map((c) => String(c).toLowerCase());
    const i = cols.findIndex((c) => /execution status/.test(c));
    return i >= 0 ? i : cols.findIndex((c) => /status/.test(c));
  };
  const kindOf = (text) => {
    const s = String(text || "").toUpperCase().replace(/\s+/g, " ");
    return /NOT EXECUTED/.test(s) ? "ne" : /SHIPMENT CREATED/.test(s) ? "sc" : /DISPATCH|DELIVER|INVOICED/.test(s) ? "dn" : "";
  };
  const rowKind = (t, r) => { const i = statusCol(t); return kindOf(i >= 0 ? r[i] : r.join(" ")); };
  function filtered(t, view) {
    if (!t || view === "all") return t;
    return { ...t, rows: (t.rows || []).filter((r) => (view === "both" ? ["ne", "sc"] : [view]).includes(rowKind(t, r))) };
  }

  // onCancel(row): an Order Not Executed row gets a Cancel button
  function table(t, onCancel) {
    const wrap = el("div", "tablewrap");
    if (!t || !(t.rows || []).length) return wrap;
    const tb = el("table");
    const head = el("tr");
    if (onCancel) head.appendChild(el("th", "", ""));
    for (const c of t.columns || []) head.appendChild(el("th", "", c));
    tb.appendChild(el("thead")).appendChild(head);
    const body = el("tbody");
    const si = statusCol(t);
    const ti = (t.columns || []).findIndex((c) => /^tt$/i.test(String(c).trim()));
    for (const r of t.rows) {
      const tr = el("tr");
      if (onCancel) {
        const td = el("td");
        if (rowKind(t, r) === "ne") {
          const b = el("button", "up danger", "Cancel");
          b.type = "button";
          b.disabled = Boolean(state.busy);
          b.addEventListener("click", () => onCancel(r));
          td.appendChild(b);
        }
        tr.appendChild(td);
      }
      r.forEach((c, i) => tr.appendChild(el("td", i === si ? `st ${kindOf(c)}` : i === ti && c ? "tt" : "", c)));
      body.appendChild(tr);
    }
    tb.appendChild(body);
    wrap.appendChild(tb);
    return wrap;
  }
  // what every run ends with: when, how long, logged out, its pictures
  function meta(res) {
    const bits = [when(res.at)];
    if (res.took_s !== undefined) bits.push(`took ${res.took_s} s`);
    if (res.was_logged_in) bits.push("no new login needed");
    if (res.ok) bits.push(res.kept ? "kept logged in for 15 min" : res.logged_out ? "logged out" : "⚠️ logout not confirmed");
    return el("div", "meta", bits.filter(Boolean).join(" · "));
  }
  function errorBox(box, res, what) {
    box.className = "result bad";
    box.appendChild(el("div", "", `⚠️ ${what}: ${res.error || "it stopped"}`));
    box.appendChild(meta(res));
    const pics = (res.shots || []).filter((n) => n.startsWith("error"));
    if (pics.length) {
      const line = el("div", "meta");
      for (const n of pics) {
        const a = el("a", "", n);
        a.href = `api/sdms/shot/${n}`; a.target = "_blank"; a.rel = "noopener";
        line.appendChild(a);
      }
      box.appendChild(line);
    }
  }
  // a result box is redrawn only when its result changed (no flicker, no jump)
  function draw(id, res, fill) {
    const key = JSON.stringify(res || null);
    if (shown[id] === key) return;
    shown[id] = key;
    const box = $(id);
    box.textContent = "";
    box.className = "result";
    if (res) fill(box, res);
  }

  function render() {
    const s = state;
    const busy = s.busy;
    const lg = s.login || {};
    const usable = s.login_saved && !lg.refused_at;
    $("dot").className = `dot ${busy ? "live" : usable ? "ok" : "bad"}`;
    $("stateText").textContent = !s.login_saved ? "The SDMS Pro login isn't saved yet"
      : lg.refused_at && !busy ? "SDMS Pro refused the saved password"
      : busy ? `Running: ${busy.what}… ${since(busy.since)}` : "Ready";
    $("stateSub").textContent = !usable && !busy ? "Save it under SDMS Pro login, below."
      : s.waiting.length ? `Waiting its turn: ${s.waiting.join(", ")}` : busy ? "One task at a time; it stays logged in 15 minutes after." : "";
    // the kept SDMS Pro session: when it logs out by itself
    $("sessRow").hidden = !s.session;
    if (s.session) {
      const at = new Date(s.session.until).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
      $("sessText").textContent = `Logged in to SDMS Pro · logs out by itself at ${at}`;
    }
    $("sessEnd").disabled = Boolean(busy);
    for (const id of ["indentsGo", "statusGo", "checkGo", "placeGo", "trainGo"]) {
      $(id).disabled = !usable || Boolean(busy);
    }
    // the login: its age, and a refused or month-old password opens the box
    $("loginSum").textContent = !s.login_saved ? "not saved" : lg.refused_at ? "⚠️ refused"
      : lg.due ? `⚠️ ${lg.days} days old` : lg.days !== undefined ? `saved ${lg.days === 0 ? "today" : `${lg.days} day${lg.days === 1 ? "" : "s"} ago`}` : "saved";
    $("loginNote").textContent = !s.login_saved ? "Nothing can run until the login is saved."
      : lg.refused_at ? `SDMS Pro refused this password on ${when(lg.refused_at)}. Nothing runs (automatic ones neither) until the new one is saved, so the account isn't locked.`
      : lg.due ? "SDMS Pro asks for a new password every month: change it there, then save it here." : `Saved for ${lg.user}.`;
    if (!usable || lg.due) $("loginPanel").open = true;
    if (!$("lgUser").value && document.activeElement !== $("lgUser")) $("lgUser").value = lg.user || "";
    $("lgSave").disabled = Boolean(busy);
    draw("loginResult", (s.results || {}).login, (box, res) => {
      if (!res.ok) return errorBox(box, res, "That login didn't work");
      box.className = "result ok";
      box.appendChild(el("div", "", "✅ SDMS Pro took the saved login."));
      box.appendChild(meta(res));
    });
    $("autoAck").checked = s.auto_ack;
    $("autoAck").disabled = !s.login_saved;
    $("autoIndent").checked = s.auto_indent;
    $("autoIndent").disabled = !s.login_saved;
    $("autoIndentNote").textContent = s.auto_indent
      ? "On: once per invoice, even if an indent is open that day; Telegram tells how it went."
      : "Off: indents are placed only from here.";
    const r = s.results || {};

    drawPicks(s.decanted || {}, usable && !busy);

    draw("bulkResult", r.ack_bulk, (box, res) => {
      if (!res.ok) return errorBox(box, res, "The ticked ones weren't acknowledged");
      const items = res.items || [];
      const good = items.filter((x) => x.ok && (x.done || x.already));
      box.className = `result ${res.running ? "" : good.length === items.length ? "ok" : "bad"}`;
      box.appendChild(el("div", "", res.running ? `Acknowledging… ${items.length} done so far`
        : `${good.length === items.length ? "✅" : "⚠️"} ${good.length} of ${items.length} acknowledged`));
      for (const x of items) {
        const fine = x.ok && (x.done || x.already);
        box.appendChild(el("div", "meta", `${fine ? "✅" : "⚠️"} ${x.tt} · invoice ${x.invoice}`
          + (fine ? (x.already ? " · acknowledged already" : ` · Excellent · shortage ${x.shortage || "0"}`) : ` · ${x.error || "SDMS Pro doesn't say it took: check it"}`)));
      }
      box.appendChild(meta(res));
    });

    draw("ackResult", r.ack, (box, res) => {
      const a = res.asked || {};
      if (!res.ok) return errorBox(box, res, `Invoice ${a.invoice || ""} not acknowledged`);
      if (res.already) {
        box.className = "result ok";
        box.appendChild(el("div", "", `✅ Invoice ${a.invoice} (${res.vehicle || a.tt}) was acknowledged already.`));
      } else if (res.done) {
        box.className = "result ok";
        box.appendChild(el("div", "", `✅ Invoice ${a.invoice} · ${res.vehicle || a.tt} · Excellent · shortage ${res.shortage || "0"}`));
        if (res.status) box.appendChild(el("div", "meta", `Status: ${res.status}`));
      } else {
        box.className = "result bad";
        box.appendChild(el("div", "", `⚠️ Acknowledge was pressed for invoice ${a.invoice}, but SDMS Pro doesn't say it took: `
          + `${(res.messages || []).join(" · ") || "no message"}. Check it in SDMS Pro.`));
      }
      if (a.auto) box.appendChild(el("div", "meta", "(by itself, after the decantation's ACK message)"));
      box.appendChild(meta(res));
    });

    draw("indentsResult", r.indents ? { ...r.indents, view: recentView } : null, (box, res) => {
      if (!res.ok) return errorBox(box, res, "Couldn't read the indents");
      const o = res.open || {};
      const rec = res.recent || {};
      const shownRecent = filtered(rec, recentView);
      const head = (title, note, key) => {
        const h = el("div", "card-head");
        const left = el("div");
        left.appendChild(el("b", "", title));
        if (note) left.appendChild(el("span", "note", note));
        h.appendChild(left);
        if (key) {
          const b = el("button", "up", "Share");
          b.type = "button"; b.dataset.share = key; b.disabled = true;
          h.appendChild(b);
        }
        return h;
      };
      const open = el("div", "card");
      open.appendChild(head(o.rows?.length ? `${o.rows.length} open indent${o.rows.length === 1 ? "" : "s"}` : "No open indents",
        o.note && !o.rows?.length ? o.note : "", "open"));
      open.appendChild(table(o));
      box.appendChild(open);

      const recent = el("div", "card");
      if (rec.rows?.length) {
        recent.appendChild(head("Recent indents", `${shownRecent.rows.length} of ${rec.rows.length}`, "recent"));
        const chips = el("div", "chips filters");
        chips.setAttribute("role", "group");
        chips.setAttribute("aria-label", "Show recent indents");
        for (const [k, label] of VIEWS) {
          const n = k === "all" ? rec.rows.length : filtered(rec, k).rows.length;
          const c = el("button", "chip", label);
          c.type = "button";
          c.setAttribute("aria-pressed", String(k === recentView));
          c.appendChild(el("span", "", String(n)));
          c.addEventListener("click", () => { recentView = k; localStorage.setItem("sdmsRecentView", k); render(); });
          chips.appendChild(c);
        }
        recent.appendChild(chips);
        recent.appendChild(shownRecent.rows.length ? table(shownRecent, cancelIndent)
          : el("div", "meta", "None with these statuses in the recent indents."));
      } else {
        recent.appendChild(head("Recent indents", "", null));
        recent.appendChild(el("div", "meta", rec.cleared ? "Cleared 5 minutes after they were read: Open indents reads them again."
          : rec.note || "None shown."));
      }
      box.appendChild(recent);
      const row = el("div", "share-row");
      const both = el("button", "alt", "Share both");
      both.type = "button"; both.dataset.share = "both"; both.disabled = true;
      row.appendChild(both);
      box.appendChild(row);
      box.appendChild(meta(res));
      for (const b of box.querySelectorAll("[data-share]")) b.addEventListener("click", () => share(b.dataset.share));
      prepareShares(res, shownRecent);
    });

    draw("cancelResult", r.cancel, (box, res) => {
      if (!res.ok) return errorBox(box, res, "The indent wasn't cancelled");
      if (res.done) {
        box.className = "result ok";
        box.appendChild(el("div", "", `✅ SO ${res.so} cancelled${res.already ? " already" : ""}${res.reason ? ` · ${res.reason}` : ""}${res.status ? ` · now ${res.status}` : ""}`));
      } else {
        box.className = "result bad";
        box.appendChild(el("div", "", `⚠️ Cancel was pressed for SO ${res.so}, but the indents don't show it cancelled: `
          + `${(res.messages || []).join(" · ") || "no message"}. Check it in SDMS Pro.`));
      }
      box.appendChild(meta(res));
    });

    draw("statusResult", r.status, (box, res) => {
      if (!res.ok) return errorBox(box, res, "Couldn't read the indents' status");
      const list = res.indents || [];
      box.appendChild(el("div", "", list.length ? `Shipment Created: ${list.length}` : `No Shipment Created indents${res.note ? ` (${res.note})` : ""}`));
      if (!res.filter && list.length) box.appendChild(el("div", "meta", "(no Shipment Created filter on the page: picked by their status)"));
      for (const it of list) {
        const row = el("div", "result");
        row.appendChild(el("div", "", it.cells.join(" · ")));
        if (it.verified) row.appendChild(el("div", "tt", it.tt ? `TT ${it.tt}` : "TT not shown in Details"));
        else row.appendChild(el("div", "meta", `TT unverified: ${it.note || "Details didn't open"}`));
        box.appendChild(row);
      }
      box.appendChild(meta(res));
    });

    // the checked indent, waiting for "Place"
    const p = s.prepared;
    $("prepared").hidden = !p;
    if (p) {
      $("prepText").textContent = `${p.product} · ${p.kl} KL · delivery ${p.date} · `
        + (p.transport ? "transport TT (transporter box ticked)" : "our TT (transporter box not ticked)");
      $("prepSame").textContent = p.same_day.length
        ? `Already for that day: ${p.same_day.map((r) => r.join(" · ")).join(" | ")}`
        : "Nothing else open for that day.";
    }
    const failedCheck = r.check && !r.check.ok ? r.check : null;
    const lastPlace = !r.place ? failedCheck : !failedCheck ? r.place : (r.place.at > failedCheck.at ? r.place : failedCheck);
    draw("placeResult", lastPlace, (box, res) => {
      if (!res.asked) return errorBox(box, res, "Couldn't check that day's indents");
      if (!res.ok) return errorBox(box, res, "The indent wasn't placed");
      box.className = `result ${res.so && res.verified ? "ok" : "bad"}`;
      if (res.asked.auto) box.appendChild(el("div", "meta", `By itself, after invoice ${res.asked.invoice}: ${res.asked.product} ${res.asked.kl} KL for ${res.asked.date}`));
      box.appendChild(el("div", "", res.so ? `${res.verified ? "✅" : "⚠️"} Indent placed: SO ${res.so}${res.verified ? " (seen in recent indents)" : " — not seen in recent indents yet: check it"}`
        : `⚠️ Submitted, but no SO number showed: check recent indents before placing it again. ${(res.messages || []).join(" · ")}`));
      box.appendChild(meta(res));
    });

    draw("trainResult", r.train, (box, res) => {
      if (!res.ok) return errorBox(box, res, "The training run stopped");
      box.className = "result ok";
      box.appendChild(el("div", "", `Done: ${Object.keys(res.pages || {}).length} pages read.`));
      const a = el("a", "", "Download the pictures and report (zip)");
      a.href = "api/sdms/pictures.zip"; a.download = "sdms-training.zip";
      box.appendChild(a);
      box.appendChild(meta(res));
    });

    // the last run's pictures (every task keeps only its own last run)
    const last = Object.values(r).filter((x) => x && x.at).sort((a, b) => (a.at < b.at ? 1 : -1))[0];
    draw("shots", last ? { at: last.at, shots: last.shots || [] } : null, (box, res) => {
      if (!res.shots.length) { box.appendChild(el("div", "meta", "No pictures from the last run.")); return; }
      for (const n of res.shots) {
        const a = el("a", "", n);
        a.href = `api/sdms/shot/${n}`; a.target = "_blank"; a.rel = "noopener";
        box.appendChild(a);
      }
      const z = el("a", "", "All as a zip");
      z.href = "api/sdms/pictures.zip"; z.download = "sdms-pictures.zip";
      box.appendChild(z);
    });

    const hist = $("hist");
    const key = JSON.stringify(s.latch);
    if (hist.dataset.key !== key) {
      hist.dataset.key = key;
      hist.textContent = "";
      if (!s.latch.length) hist.appendChild(el("li", "note", "Nothing yet."));
      for (const l of s.latch) {
        const li = el("li");
        li.appendChild(el("span", "", l.kind === "invoice_ack" ? `Ack invoice ${l.key}${l.vehicle ? ` · ${l.vehicle}` : ""}`
          : `Indent ${l.product || ""} ${l.kl || ""} KL ${l.day ? ddmmyyyy(l.day) : ""}${l.so ? ` · SO ${l.so}` : ""}`));
        const right = el("span");
        right.appendChild(el("span", `pill ${l.status}`, l.status));
        right.appendChild(el("span", "note", ` ${when(l.at)}`));
        li.appendChild(right);
        hist.appendChild(li);
      }
    }
  }

  // ---- share pictures (sdms-share.js) ----
  const VIEW_LABEL = Object.fromEntries(VIEWS);
  async function prepareShares(res, shownRecent) {
    shares = {};
    const S = window.SdmsShare;
    if (!S) return;
    if (!logo) {
      logo = new Image();
      logo.src = "icon-192.png";
      try { await logo.decode(); } catch { logo = null; }
    }
    const at = new Date(res.at);
    const readAt = at.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
    const stamp = at.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" })
      .replace(/[^0-9A-Za-z]+/g, "-");
    const open = S.indents(res.open);
    const recent = shownRecent?.rows?.length ? S.indents(shownRecent) : [];
    const count = (rows, re) => rows.filter((r) => re.test(r.status.toUpperCase())).length;
    const tally = (rows) => [["NOT EXECUTED", String(count(rows, /NOT\s+EXECUTED/))], ["SHIPMENT CREATED", String(count(rows, /SHIPMENT\s+CREATED/))]];
    const openCard = { title: "OPEN INDENTS", rows: open, empty: "No open indents" };
    const recentCard = { title: `RECENT INDENTS · ${VIEW_LABEL[recentView].toUpperCase()}`, rows: recent, empty: "None with these statuses" };
    const jobs = {
      open: { what: "IOCL SDMS Pro · Open indents", hero: { label: "OPEN INDENTS", value: String(open.length), right: tally(open) }, sections: [openCard] },
      recent: recent.length && { what: "IOCL SDMS Pro · Recent indents", sections: [recentCard],
                                 hero: { label: `RECENT · ${VIEW_LABEL[recentView].toUpperCase()}`, value: String(recent.length), right: tally(recent) } },
      both: { what: "IOCL SDMS Pro · Indents", sections: recent.length ? [openCard, recentCard] : [openCard],
              hero: { label: "OPEN INDENTS", value: String(open.length),
                      right: recent.length ? [["RECENT SHOWN", String(recent.length)], ["SHIPMENT CREATED", String(count(recent, /SHIPMENT\s+CREATED/))]] : tally(open) } },
    };
    const mine = {};
    shares = mine;
    for (const [k, job] of Object.entries(jobs)) {
      if (!job) continue;
      try {
        const blob = await S.picture({ ...job, readAt, logo });
        if (shares !== mine) return;                          // (redrawn meanwhile)
        mine[k] = new File([blob], `sdms-${k === "both" ? "indents" : `${k}-indents`}-${stamp}.png`, { type: "image/png" });
        for (const b of document.querySelectorAll(`[data-share="${k}"]`)) b.disabled = false;
      } catch (e) {
        console.error(e);
      }
    }
  }
  async function share(key) {
    const file = shares[key];
    if (!file) return;
    const files = [file];
    let can = false;
    try { can = Boolean(navigator.canShare && navigator.canShare({ files })); } catch { can = false; }
    if (can) {
      try {
        await navigator.share({ files });                   // the picture only: extra text can make apps drop it
        return;
      } catch (e) {
        if (e && e.name === "AbortError") return;           // (closed the share sheet)
      }
    }
    const a = el("a");
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  async function poll() {
    clearTimeout(timer);
    try {
      state = await api("GET", "api/sdms");
      render();
    } catch (e) {
      $("dot").className = "dot bad";
      $("stateText").textContent = "The server didn't answer";
      $("stateSub").textContent = e.message;
    }
    timer = setTimeout(poll, state && (state.busy || state.waiting.length) ? 2000 : 15000);
  }
  async function act(action, body = {}) {
    try {
      state = { ...state, ...(await api("POST", `api/sdms/${action}`, body)).sdms };
      render();
    } catch (e) {
      alert(e.message);
    }
    poll();
  }

  // ---- Cancel an Order Not Executed indent (Recent indents) ----
  function cancelIndent(row) {
    const rec = (state.results?.indents || {}).recent || {};
    const it = window.SdmsShare.indents({ columns: rec.columns, rows: [row] })[0];
    if (!it?.so) return;
    if (!confirm(`Cancel SO ${it.so}${it.product ? ` (${it.product})` : ""} in SDMS Pro?\n\nReason: Vehicle combination or capacity. This can't be undone.`)) return;
    act("cancel", { so: it.so.replace(/\D/g, "") });
  }

  // ---- TT Acknowledgement ----
  // decanted TTs of today's and yesterday's invoices not acknowledged yet: tick one or several,
  // then one approval (transport TTs) and one press
  const ticked = new Set();                                // (several, acknowledged at once)
  function drawPicks(d, can) {
    const box = $("ackList");
    const rows = d.rows || [];
    for (const i of [...ticked]) if (!rows.some((x) => x.invoice === i && x.ack !== "done")) ticked.delete(i);
    const sig = JSON.stringify([rows, d.error, can, [...ticked]]);
    if (box.dataset.sig === sig) return;                  // (unchanged: no redraw under the finger)
    box.dataset.sig = sig;
    box.replaceChildren();
    box.appendChild(el("div", "head", rows.length ? "Decanted · today and yesterday · tick the ones to acknowledge" : "Decanted · today and yesterday"));
    if (!rows.length) {
      box.appendChild(el("div", "meta", d.error ? `⚠️ ${d.error}: try again in a minute.`
        : "Nothing from today or yesterday is waiting to be acknowledged."));
      return;
    }
    for (const x of rows) {
      const done = x.ack === "done";
      const b = el("button", "pick");
      b.type = "button";
      b.disabled = done || !can || !x.tt;
      b.setAttribute("aria-pressed", String(ticked.has(x.invoice)));
      b.appendChild(el("span", "tt", x.tt || "TT ?"));
      b.appendChild(el("span", `tag${done ? " done" : ""}`, done ? "✅ Acknowledged" : x.own ? "Our TT" : "Transport TT"));
      b.appendChild(el("span", "sub", [`Invoice ${x.invoice}`, x.date && `of ${x.date}`, x.at && `decanted ${when(x.at)}`,
        x.ack && !done ? `earlier try: ${x.ack}` : ""].filter(Boolean).join(" · ")));
      b.addEventListener("click", () => {                 // (the row ticks it too)
        if (ticked.has(x.invoice)) ticked.delete(x.invoice); else ticked.add(x.invoice);
        drawPicks(d, can);
      });
      const row = el("div", "pickrow");
      const tick = el("input", "sel");
      tick.type = "checkbox";
      tick.checked = ticked.has(x.invoice);
      tick.disabled = done || !can || !x.tt;
      tick.setAttribute("aria-label", `Tick ${x.tt} invoice ${x.invoice} to acknowledge it with others`);
      tick.addEventListener("change", () => {
        if (tick.checked) ticked.add(x.invoice); else ticked.delete(x.invoice);
        drawPicks(d, can);
      });
      row.append(tick, b);
      box.appendChild(row);
    }
    // the ticked ones: one approval, one press
    const sel = rows.filter((x) => ticked.has(x.invoice));
    if (sel.length) {
      const transport = sel.filter((x) => !x.own);
      const bar = el("div", "bulk");
      let ok = null;
      if (transport.length) {
        const lab = el("label", "tick");
        ok = el("input");
        ok.type = "checkbox";
        ok.id = "bulkApprove";
        lab.append(ok, ` I approve acknowledging ${transport.length === 1 ? "this transport TT's invoice" : `these ${transport.length} transport TTs' invoices`}: ${transport.map((x) => x.tt).join(", ")}`);
        bar.appendChild(lab);
      }
      const go = el("button", "main", sel.length === 1 ? `Acknowledge ${sel[0].tt} · Excellent` : `Acknowledge ${sel.length} ticked · Excellent`);
      go.type = "button";
      go.disabled = !can;
      go.addEventListener("click", () => {
        if (ok && !ok.checked) return alert("Tick that you approve the transport TTs' invoices.");
        if (!confirm(`Acknowledge ${sel.length === 1 ? "this" : `these ${sel.length}`} in SDMS Pro, vehicle condition Excellent${sel.length === 1 ? "" : ", one after another"}?\n\n`
          + sel.map((x) => `${x.tt} · invoice ${x.invoice}`).join("\n"))) return;
        act("ack_bulk", { invoices: sel.map((x) => x.invoice), approved: Boolean(ok && ok.checked) });
        ticked.clear();
      });
      const hand = el("button", "alt", sel.length === 1 ? "Mark as acknowledged by hand" : `Mark ${sel.length} as acknowledged by hand`);
      hand.type = "button";
      hand.disabled = !can;
      hand.addEventListener("click", () => {
        if (!confirm(`Acknowledged by hand in SDMS Pro already? They leave the list; nothing is pressed.\n\n`
          + sel.map((x) => `${x.tt} · invoice ${x.invoice}`).join("\n"))) return;
        act("ack_mark", { invoices: sel.map((x) => x.invoice) });
        ticked.clear();
      });
      const btns = el("div", "row");
      btns.append(go, hand);
      bar.appendChild(btns);
      box.appendChild(bar);
    }
  }
  $("autoAck").addEventListener("change", (e) => act("auto", { on: e.target.checked }));
  $("lgSave").addEventListener("click", async () => {
    const user = $("lgUser").value.trim();
    const password = $("lgPass").value;
    if (!/^\d{6,10}(_\d{1,3})?$/.test(user)) return alert("The username: digits, e.g. 0000338821_01.");
    if (!password) return alert("Type the new password.");
    await act("login", { user, password });
    $("lgPass").value = "";                                  // (never kept on the page)
  });
  $("autoIndent").addEventListener("change", (e) => {
    if (e.target.checked && !confirm("Place an indent (HS 22 KL, same day) in SDMS Pro by itself each time a new OD23U8210 invoice comes in?")) {
      e.target.checked = false;
      return;
    }
    act("auto_indent", { on: e.target.checked });
  });

  // ---- indents ----
  $("indentsGo").addEventListener("click", () => act("indents"));
  $("sessEnd").addEventListener("click", () => act("logout"));
  $("statusGo").addEventListener("click", () => act("status"));

  // ---- place an indent: check, then place ----
  function setInd(kind) {
    indKind = kind;
    for (const b of document.querySelectorAll("[data-ind]")) b.setAttribute("aria-pressed", String(b.dataset.ind === kind));
    $("indKL").value = kind === "own" ? 22 : 20;
    $("indKL").min = kind === "own" ? 1 : 18;
    $("indKL").max = kind === "own" ? 22 : 25;
    $("indNote").textContent = kind === "own" ? "Our TT OD23U8210: up to 22 KL, transporter box not ticked."
      : "Transport TT: 18 to 25 KL, transporter box ticked.";
  }
  for (const b of document.querySelectorAll("[data-ind]")) b.addEventListener("click", () => setInd(b.dataset.ind));
  const tomorrow = new Date(Date.now() + 86400000);
  $("indDate").value = isoDay(tomorrow);
  $("indDate").min = isoDay(new Date());
  setInd("own");
  $("checkGo").addEventListener("click", () => {
    if (!$("indDate").value) return alert("Choose the delivery date.");
    act("check", { product: $("indProduct").value, kl: Number($("indKL").value), date: ddmmyyyy($("indDate").value),
                   transport: indKind === "transport" });
  });
  $("placeGo").addEventListener("click", () => {
    const p = state?.prepared;
    if (!p) return;
    if (!confirm(`Place an indent in SDMS Pro: ${p.product} ${p.kl} KL for ${p.date}, ${p.transport ? "transport TT" : "our TT"}?`)) return;
    act("place", { code: p.code });
  });
  $("forgetGo").addEventListener("click", () => act("forget"));

  // ---- training ----
  $("trainGo").addEventListener("click", () => act("train"));

  document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
  poll();
})();
