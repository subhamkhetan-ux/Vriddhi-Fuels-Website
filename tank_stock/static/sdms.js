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
  let ackKind = "own";
  let indKind = "own";
  const shown = {};          // what each result box was last drawn from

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

  function table(t) {
    const wrap = el("div", "tablewrap");
    if (!t || !(t.rows || []).length) return wrap;
    const tb = el("table");
    const head = el("tr");
    for (const c of t.columns || []) head.appendChild(el("th", "", c));
    tb.appendChild(el("thead")).appendChild(head);
    const body = el("tbody");
    for (const r of t.rows) {
      const tr = el("tr");
      for (const c of r) tr.appendChild(el("td", "", c));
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
    if (res.ok) bits.push(res.logged_out ? "logged out" : "⚠️ logout not confirmed");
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
      : s.waiting.length ? `Waiting its turn: ${s.waiting.join(", ")}` : busy ? "One task at a time; it logs out at the end." : "";
    for (const id of ["ackGo", "indentsGo", "statusGo", "checkGo", "placeGo", "trainGo"]) {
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

    draw("indentsResult", r.indents, (box, res) => {
      if (!res.ok) return errorBox(box, res, "Couldn't read the indents");
      const o = res.open || {};
      box.appendChild(el("div", "", o.rows?.length ? `${o.rows.length} open indent${o.rows.length === 1 ? "" : "s"}`
        : `No open indents${o.note ? ` (${o.note})` : ""}`));
      box.appendChild(table(o));
      if (res.recent?.rows?.length) {
        box.appendChild(el("h3", "", "Recent indents"));
        box.appendChild(table(res.recent));
      } else if (res.recent?.note) box.appendChild(el("div", "meta", res.recent.note));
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

  // ---- TT Acknowledgement ----
  function setAck(kind) {
    ackKind = kind;
    for (const b of document.querySelectorAll("[data-tt]")) b.setAttribute("aria-pressed", String(b.dataset.tt === kind));
    $("ackTT").readOnly = kind === "own";
    if (kind === "own") $("ackTT").value = "OD23U8210";
    else if ($("ackTT").value === "OD23U8210") $("ackTT").value = "";
    $("ackApproveBox").hidden = kind === "own";
    $("ackApprove").checked = false;
  }
  for (const b of document.querySelectorAll("[data-tt]")) b.addEventListener("click", () => setAck(b.dataset.tt));
  $("ackGo").addEventListener("click", () => {
    const inv = $("ackInv").value.trim();
    const tt = $("ackTT").value.trim().toUpperCase();
    if (!/^\d{6,12}$/.test(inv)) return alert("Enter the SAP invoice number.");
    if (ackKind === "transport" && !tt) return alert("Enter the transport TT's number.");
    if (ackKind === "transport" && !$("ackApprove").checked) return alert("Tick that you approve this transport TT's invoice.");
    if (!confirm(`Acknowledge invoice ${inv} for ${tt} in SDMS Pro, vehicle condition Excellent?`)) return;
    act("ack", { invoice: inv, tt, transport: ackKind === "transport", approved: $("ackApprove").checked });
  });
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
