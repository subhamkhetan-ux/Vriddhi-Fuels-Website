"""IOCL SDMS Pro on the tank stock server (tank_stock/sdms.py, sdms_tasks.py),
against a stand-in SDMS Pro laid out as the real one (from its screenshots
and Muse's training pack): the sum and the page's own security check at
login, the dashboard tiles, TT Acknowledgement, Open Indents, recent indents,
View/Cancel Indent, Create Indent, logout. Writes go once and only when
everything on the screen is as expected. A real Chromium; skipped without."""

import json
import os
import sys
import time
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest

from tank_stock import sdms, sdms_tasks

CHROMIUM = os.environ.get("SDMS_CHROMIUM") or ("/opt/pw-browsers/chromium" if Path("/opt/pw-browsers/chromium").exists() else None)
TOMORROW = date.today() + timedelta(days=1)


# ---- pure parts -------------------------------------------------------------------------
def test_the_security_question_is_worked_out():
    assert sdms.answer_sum("Security Verification * 34 + 50 = ? Refresh") == "84"
    assert sdms.answer_sum("12 - 5 = ?") == "7" and sdms.answer_sum("6 x 7 = ?") == "42"
    with pytest.raises(sdms.SdmsError):
        sdms.answer_sum("type the letters you see")


def test_shortage_is_read_from_its_column():
    assert sdms.shortage_values(["Material", "Qty", "Shortage (L)"], [["HSD", "22000", "0"], ["HSD", "1", "0.00"]]) == [0, 0]
    assert sdms.shortage_values(["Material", "Shortage"], [["HSD", "35"]]) == [35]
    assert sdms.shortage_values(["Material", "Qty"], [["HSD", "22000"]]) is None


@pytest.mark.parametrize("product,kl,day,transport,err", [
    ("HS", 22, "", False, None),
    ("HS", 23, "", False, "up to 22 KL"),
    ("XG", 17, "", True, "18 to 25 KL"),
    ("MS", 25, "", True, None),
    ("HSD", 22, "", False, "HS, XG or MS"),
    ("HS", 22, "01/01/2020", False, "today to a week ahead"),
])
def test_an_indent_is_checked_against_the_playbook(product, kl, day, transport, err):
    if err:
        with pytest.raises(ValueError, match=err):
            sdms_tasks.check_indent(product, kl, day, transport)
    else:
        p, k, d = sdms_tasks.check_indent(product, kl, day, transport)
        assert (p, k, d) == (product, float(kl), TOMORROW)


# ---- the stand-in SDMS Pro --------------------------------------------------------------------
PAGE = r"""<!doctype html><html><head><title>e-Mitra</title></head><body><div id=app></div>
<script>
const S = __STATE__;
const app = document.getElementById('app');
const post = (path, body) => fetch(path, { method: 'POST', body: JSON.stringify(body) });
const authed = () => localStorage.getItem('auth') === '1';
const go = (path) => { history.pushState(null, '', path); route(); };
const popup = (text, buttons = '<button class=swal2-confirm>OK</button>') => {
  document.body.insertAdjacentHTML('beforeend', `<div class="swal2-popup"><div class=swal2-html-container>${text}</div>${buttons}</div>`);
  const p = document.querySelectorAll('.swal2-popup'); return p[p.length - 1];
};
document.addEventListener('click', (e) => { if (e.target.matches('.swal2-popup .swal2-confirm.ok')) e.target.closest('.swal2-popup').remove(); });
function header() {
  return `<header><span class="bi bi-list"></span> <b>${S.shown}</b> VRIDDHI FUELS <button class="lo" title="Logout"><i class="bi bi-box-arrow-in-right"></i></button></header>`;
}
function wire() {
  const lo = app.querySelector('.lo');
  if (lo) lo.onclick = () => { if (confirm('Do you want to logout?')) { S.logouts.push(1); post('/sdmspro/api/logout', {}); localStorage.removeItem('auth'); go('/sdmspro/auth/login'); } };
}
function signIn() {
  app.innerHTML = `<h1>Welcome to e-Mitra</h1><h2>Sign in</h2>
    <label>Username</label><input placeholder="Enter 6-digit RO SAP Code">
    <label>Password</label><input type=password>
    <div>Security Verification *</div><div class=q>34 + 50 = ?</div><span>Refresh</span>
    <input placeholder="Enter answer to math question"><button disabled>Sign in</button>`;
  const b = app.querySelector('button');
  setTimeout(() => { b.disabled = false; }, S.checkMs);           // the page's own security check
  b.onclick = () => {
    const [u, p, a] = [...app.querySelectorAll('input')].map((i) => i.value);
    post('/sdmspro/api/login', {});
    if (u === S.user && p === 'pw' && a === '84') { localStorage.setItem('auth', '1'); go('/sdmspro/dashboard'); }
    else app.insertAdjacentHTML('beforeend', '<div class=alert role=alert>Invalid Username or Password</div>');
  };
}
function dashboard() {
  // the real side menu: its submenus (with a "TT Acknowledgement" of their own) stay hidden
  const menu = `<aside><ul class=submenu style="display:none"><li>${S.shown} RO</li><li>TT Acknowledgement</li><li>Open Indents</li></ul></aside>`;
  app.innerHTML = header().replace('<header>', menu + '<header>') + ['Create Indent', 'View/Cancel Indent', 'Open Indents', 'RO Supply Status', 'TT Acknowledgement']
    .map((t) => `<div class=tile><span>${t}</span></div>`).join('');
  wire();
  [...app.querySelectorAll('.tile span')].forEach((s) => s.onclick = () => ({
    'Open Indents': openIndents, 'TT Acknowledgement': () => go('/sdmspro/indent/receipt-ack'),
    'Create Indent': createIndent, 'View/Cancel Indent': viewCancel }[s.textContent] || (() => 0))());
}
function openIndents() {
  app.insertAdjacentHTML('beforeend', `<div class="modal show" role=dialog><h3>Open Indents</h3><button class=close aria-label=Close>X</button><table>
    <thead><tr><th>SAP ORDER NO</th><th>ORDER BOOKING DATE</th><th>MATERIAL</th><th>REQUEST DELIVERY DATE</th><th>ORDER EXECUTION STATUS</th><th>ISSUE IN EXECUTION</th></tr></thead>
    <tbody>${S.indents.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
  document.querySelector('.modal .close').onclick = (e) => e.target.closest('.modal').remove();
}
function recent() {
  app.innerHTML = header() + `<h2>Recent Indents</h2><table><thead><tr><th>SO Number</th><th>Material</th><th>Quantity (KL)</th><th>Delivery Date</th><th>Status</th><th>Actions</th></tr></thead>
    <tbody>${S.recent.map((r) => `<tr data-so="${r[0]}">${r.map((c) => `<td>${c}</td>`).join('')}<td><i class="fa fa-eye">o</i>
      ${/NOT EXECUTED/.test(r[4]) ? '<i class="fa fa-trash" title="Cancel">x</i>' : ''}</td></tr>`).join('')}</tbody></table>`;
  wire();
  document.querySelectorAll('.fa-eye').forEach((i) => i.onclick = () => {
    const so = i.closest('tr').dataset.so;
    app.insertAdjacentHTML('beforeend', `<div class="modal show" role=dialog><h3>Indent Details</h3><div>SO Number: ${so}</div>
      <div>TT No: ${(S.recentTT || {})[so] || ''}</div><button class=close aria-label=Close>X</button></div>`);
    document.querySelector('.modal .close').onclick = (e) => e.target.closest('.modal').remove();
  });
  document.querySelectorAll('.fa-trash').forEach((i) => i.onclick = () => {
    const so = i.closest('tr').dataset.so;
    app.insertAdjacentHTML('beforeend', `<div class="modal show" role=dialog><h3>Cancel Indent</h3><label>Reason</label>
      <select><option>Select Reason</option><option>Dealer request</option>${S.noReason ? '' : '<option>Vehicle Combination / Capacity</option>'}<option>Others</option></select>
      <button class=shut>Close</button><button class=go>Cancel</button></div>`);
    const box = document.querySelector('.modal.show');
    box.querySelector('.shut').onclick = () => box.remove();
    box.querySelector('.go').onclick = async () => {
      const why = box.querySelector('select').value;
      if (why === 'Select Reason') { alert('Please select reason'); return; }
      if (!confirm('Are you sure you want to cancel this indent?')) return;
      await post('/sdmspro/api/cancel', { so, reason: why });
      box.remove();
      S.recent.find((r) => r[0] === so)[4] = 'CANCELLED';
      popup('Indent cancelled successfully', '<button class="swal2-confirm ok">OK</button>');
    };
  });
}
function ttAck() {
  app.innerHTML = header() + `<h1>TT Acknowledgement/Download Invoice</h1><label>From Date:</label><input type=date><label>To Date:</label><input type=date><button>Fetch</button><div id=out></div><div id=items></div>`;
  wire();
  app.querySelector('h1 + label + input ~ button').onclick = () => {
    document.getElementById('out').innerHTML = `<h2>Invoice Details</h2><table><thead><tr><th>SAP Invoice #</th><th>Invoice Date</th><th>Vehicle</th>
      <th>Vehicle Condition</th><th>Download PDF</th><th>Check Ack Status</th><th>Acknowledge Receipt</th></tr></thead><tbody>${S.invoices.map((v) => `
      <tr data-inv="${v.inv}"><td><a href="#" class=inv>${v.inv}</a></td><td>${v.date}</td><td>${v.vehicle}</td>
      <td><select><option>Select</option><option>Excellent</option><option>Very Good</option><option>Good</option><option>Bad</option></select></td>
      <td><button>Download</button></td><td><button class=chk>Check</button></td><td><button class=ack>Acknowledge</button></td></tr>`).join('')}</tbody></table>`;
    document.querySelectorAll('a.inv').forEach((a) => a.onclick = (e) => {
      e.preventDefault();
      const inv = a.textContent;
      document.getElementById('items').innerHTML = `<div class=card><h2>Line Items for Invoice Number: ${inv}</h2><table><thead><tr><th>Material</th><th>Quantity</th><th>Shortage</th></tr></thead>
        <tbody><tr><td>HSD-BSVI</td><td>22000</td><td>${(S.short || {})[inv] || 0}</td></tr></tbody></table></div>`;
    });
    document.querySelectorAll('.chk').forEach((b) => b.onclick = () => {
      const done = S.acked.includes(b.closest('tr').dataset.inv);
      popup(done ? 'Invoice already acknowledged' : 'Acknowledgement pending', '<button class="swal2-confirm ok">OK</button>');
    });
    document.querySelectorAll('.ack').forEach((b) => b.onclick = async () => {
      const tr = b.closest('tr');
      const cond = tr.querySelector('select').value;
      if (cond === 'Select') { alert('Please select vehicle condition'); return; }
      if (!confirm('Are you sure you want to acknowledge?')) return;
      await post('/sdmspro/api/ack', { inv: tr.dataset.inv, condition: cond });
      S.acked.push(tr.dataset.inv);
      popup('Acknowledged successfully', '<button class="swal2-confirm ok">OK</button>');
    });
  };
}
function viewCancel() {
  app.innerHTML = header() + `<h2>View/Cancel Indent</h2><select><option>All</option><option>Order Not Executed</option><option>Shipment Created</option></select>
    <button class=srch>Search</button><div id=vc></div>`;
  wire();
  app.querySelector('.srch').onclick = () => {
    const f = app.querySelector('select').value;
    const rows = S.view.filter((r) => f === 'All' || r.status.toLowerCase() === f.toLowerCase());
    document.getElementById('vc').innerHTML = `<table><thead><tr><th>SO Number</th><th>Material</th><th>Qty</th><th>Delivery Date</th><th>Status</th><th>Details</th><th>Cancel</th></tr></thead>
      <tbody>${rows.map((r) => `<tr data-so="${r.so}"><td>${r.so}</td><td>${r.material}</td><td>${r.qty}</td><td>${r.date}</td><td>${r.status}</td>
      <td><button class=det>Details</button></td><td><button class=cxl>Cancel</button></td></tr>`).join('')}</tbody></table>`;
    document.querySelectorAll('.det').forEach((b) => b.onclick = () => {
      const r = S.view.find((x) => x.so === b.closest('tr').dataset.so);
      if (r.broken) { app.insertAdjacentHTML('beforeend', '<div class=alert role=alert>Something went wrong</div>'); throw new Error('x'); }
      app.insertAdjacentHTML('beforeend', `<div class="modal show" role=dialog><h3>Indent Details</h3><div>SO Number: ${r.so}</div>
        <div>Shipment No: 8001234</div><div>TT No: ${r.tt}</div><div>Product: ${r.material}</div><button class=close aria-label=Close>X</button></div>`);
      document.querySelector('.modal .close').onclick = (e) => e.target.closest('.modal').remove();
    });
    document.querySelectorAll('.cxl').forEach((b) => b.onclick = () => {
      if (confirm('Are you sure you want to cancel this indent?')) post('/sdmspro/api/cancel', { so: b.closest('tr').dataset.so });
    });
  };
}
function createIndent() {
  app.innerHTML = header() + `<h2>Indent Details</h2><label>Delivery date</label><input type=date id=dd>
    <div><input type=checkbox id=split><label for=split>Split Load</label></div>
    <div><input type=checkbox id=tr><label for=tr>To be checked by dealers having own truck but require Transporter TT for this particular load</label></div>
    <h2>Choose Products</h2><table><thead><tr><th>Products</th><th>Quantity (in KL)</th><th>Action</th></tr></thead><tbody>
    ${[['BULK-MS', 'MS'], ['BULK-HSD', 'XG'], ['BULK-HSD', 'HS']].map(([a, b]) => `<tr data-p="${b}"><td><div>${a}</div><b>${b}</b></td>
      <td><input placeholder=Enter></td><td><i class="fa fa-plus"></i> <i class="fa fa-times"></i></td></tr>`).join('')}</tbody></table>
    <div id=added></div><button class=sub>Submit</button>`;
  wire();
  const added = [];
  const show = () => { document.getElementById('added').innerHTML = `<h2>Added products</h2><div>Total: ${added.length}</div>` +
    added.map(([p, q]) => `<div>${p === 'MS' ? 'BULK-MS' : 'BULK-HSD'}</div><b>${p}</b><div>Quantity: ${q} KL</div>`).join(''); };
  show();
  document.querySelectorAll('.fa-plus').forEach((i) => i.onclick = () => {
    const tr = i.closest('tr'); const q = tr.querySelector('input').value;
    if (q) { added.push([tr.dataset.p, q]); show(); }
  });
  app.querySelector('.sub').onclick = async () => {
    if (!confirm('Are you sure you want to submit the indent?')) return;
    await post('/sdmspro/api/place', { date: document.getElementById('dd').value, split: document.getElementById('split').checked,
                                       transporter: document.getElementById('tr').checked, products: added });
    const so = '0917899999';
    S.recent.push([so, 'HSD-BSVI', added[0][1], document.getElementById('dd').value, 'ORDER NOT EXECUTED']);
    popup(`Indent created successfully. SO Number: ${so}`, '<button class="swal2-confirm ok">OK</button>');
  };
}
function route() {
  const path = location.pathname;
  if (!authed()) return signIn();
  if (path === '/sdmspro/indent/receipt-ack') return ttAck();
  if (path === '/sdmspro/indent/recent-indents') return recent();
  return dashboard();
}
route();
</script></body></html>"""


@pytest.fixture
def portal(monkeypatch):
    if not CHROMIUM:
        pytest.skip("no Chromium here")
    pytest.importorskip("playwright.sync_api")
    from playwright.sync_api import sync_playwright
    monkeypatch.setattr(sdms, "CHECK_MIN_S", 0.3)
    monkeypatch.setattr(sdms, "CHECK_MAX_S", 3)
    state = {"user": "0000338821_01", "shown": "338821", "checkMs": 600, "logouts": [], "acked": [], "short": {},
             "indents": [["0917766075", "29/12/2026", "HSD-BSVI [PDRP]", f"{TOMORROW:%d/%m/%Y}", "ORDER NOT EXECUTED", "Reason not available"]],
             "recent": [["0917766075", "HSD-BSVI", "22", f"{TOMORROW:%d/%m/%Y}", "ORDER NOT EXECUTED"],
                        ["0917700001", "HSD-BSVI", "20", "30/12/2026", "SHIPMENT CREATED"]],
             "recentTT": {"0917700001": "OD23U8210"},
             "invoices": [{"inv": "7014748089", "date": "27-12-2026", "vehicle": "OD15D2xxxx"},
                          {"inv": "7014814715", "date": "29-12-2026", "vehicle": "OD23U8210"}],
             "view": [{"so": "0917700001", "material": "HSD-BSVI", "qty": "22", "date": "28/12/2026", "status": "Shipment Created", "tt": "OD23U8210"},
                      {"so": "0917700002", "material": "HSD-BSVI", "qty": "20", "date": "28/12/2026", "status": "Shipment Created", "tt": "OD15D2442"},
                      {"so": "0917766075", "material": "HSD-BSVI", "qty": "22", "date": "30/12/2026", "status": "Order Not Executed", "tt": ""}]}
    posts = []

    def serve(route):
        path = route.request.url.split("utkarsh.indianoil.co.in", 1)[1].split("?")[0]
        if path.startswith("/sdmspro/api/"):
            posts.append((path.rsplit("/", 1)[1], json.loads(route.request.post_data or "{}")))
            if path.endswith("/place"):                       # (the server's side keeps it)
                body = posts[-1][1]
                state["recent"].append(["0917899999", "HSD-BSVI", body["products"][0][1], body["date"], "ORDER NOT EXECUTED"])
            if path.endswith("/cancel") and posts[-1][1].get("reason"):     # (cancelled from recent indents)
                next(r for r in state["recent"] if r[0] == posts[-1][1]["so"])[4] = "CANCELLED"
            return route.fulfill(status=200, body="{}", content_type="application/json")
        return route.fulfill(status=200, body=PAGE.replace("__STATE__", json.dumps(state)), content_type="text/html")

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROMIUM, args=["--no-sandbox"])
        page = browser.new_page()
        page.set_default_timeout(8000)
        page.route("https://utkarsh.indianoil.co.in/**", serve)
        yield SimpleNamespace(page=page, state=state, posts=posts,
                              sent=lambda kind: [b for k, b in posts if k == kind])
        browser.close()


def _in(portal, tmp_path):
    run = sdms.Run(portal.page, tmp_path)
    run.login("0000338821_01", "pw")
    return run


def test_login_waits_for_the_check_works_out_the_sum_and_logs_out(portal, tmp_path):
    run = _in(portal, tmp_path)
    assert run.dealer and len(portal.sent("login")) == 1                       # signed in once
    assert run.logout() and portal.sent("logout")
    assert {"01-login-loaded", "02-math-question", "03-dashboard", "11-logout"} <= set(run.shots)


def test_the_dashboard_shows_the_sap_code_of_the_username():
    assert [sdms.sap_code(u) for u in ("0000338821_01", "338821", " 0000338821 ")] == ["338821"] * 3


def test_a_wrong_login_says_so(portal, tmp_path):
    run = sdms.Run(portal.page, tmp_path)
    with pytest.raises(sdms.SdmsError, match="Invalid Username or Password") as e:
        run.login("0000338821_01", "nope")
    assert not isinstance(e.value, sdms.Retry)                                   # (never retried: no lockout)


def test_our_tts_receipt_is_acknowledged_once(portal, tmp_path):
    run, latch = _in(portal, tmp_path), sdms.Latch(tmp_path / "state.json")
    res = sdms.acknowledge(run, latch, "7014814715", "OD23U8210", True, "Excellent", None)
    assert res["done"] and not res["already"] and res["shortage"] == "0"
    assert portal.sent("ack") == [{"inv": "7014814715", "condition": "Excellent"}]
    assert "already acknowledged" in res["status"]                              # (checked again after)
    assert latch.get("invoice_ack", "7014814715")["status"] == "done"
    again = sdms.acknowledge(run, latch, "7014814715", "OD23U8210", True, "Excellent", None)
    assert again["already"] and len(portal.sent("ack")) == 1                    # never twice


def test_already_acknowledged_presses_nothing(portal, tmp_path):
    portal.state["acked"].append("7014814715")
    run = _in(portal, tmp_path)
    res = sdms.acknowledge(run, sdms.Latch(None), "7014814715", "OD23U8210", True, "Excellent", None)
    assert res["already"] and portal.sent("ack") == []


@pytest.mark.parametrize("invoice,vehicle,says", [
    ("7014748089", "OD23U8210", "not OD23U8210"),          # another truck's invoice
    ("7099999999", "OD23U8210", "no row for invoice"),
])
def test_anything_uncertain_stops_before_the_press(portal, tmp_path, invoice, vehicle, says):
    run = _in(portal, tmp_path)
    with pytest.raises(sdms.SdmsError, match=says):
        sdms.acknowledge(run, sdms.Latch(None), invoice, vehicle, True, "Excellent", None)
    assert portal.sent("ack") == []


def test_a_shortage_stops_it(portal, tmp_path):
    portal.state["short"]["7014814715"] = 35
    run = _in(portal, tmp_path)
    with pytest.raises(sdms.SdmsError, match=r"shortage \(35\)"):
        sdms.acknowledge(run, sdms.Latch(None), "7014814715", "OD23U8210", True, "Excellent", None)
    assert portal.sent("ack") == []


def test_an_unconfirmed_earlier_try_is_never_pressed_again(portal, tmp_path):
    latch = sdms.Latch(tmp_path / "state.json")
    latch.set("invoice_ack", "7014814715", "pending")
    run = _in(portal, tmp_path)
    with pytest.raises(sdms.SdmsError, match="not pressed again"):
        sdms.acknowledge(run, latch, "7014814715", "OD23U8210", True, "Excellent", None)
    assert portal.sent("ack") == [] and latch.get("invoice_ack", "7014814715")["status"] == "failed"


def test_a_transport_tts_receipt_with_its_number(portal, tmp_path):
    run = _in(portal, tmp_path)
    res = sdms.acknowledge(run, sdms.Latch(None), "7014748089", "OD15D2xxxx", False, "Excellent", None)
    assert res["done"] and portal.sent("ack") == [{"inv": "7014748089", "condition": "Excellent"}]


def test_the_open_and_recent_indents_are_read(portal, tmp_path):
    run = _in(portal, tmp_path)
    got = sdms.open_indents(run)
    assert got["open"]["columns"][:3] == ["SAP ORDER NO", "ORDER BOOKING DATE", "MATERIAL"]
    assert got["open"]["rows"][0][0] == "0917766075"
    assert got["recent"]["columns"] == ["SO Number", "Material", "Quantity (KL)", "Delivery Date", "Status", "TT"]
    assert got["recent"]["rows"][0][2] == "22" and got["recent"]["rows"][0][-1] == ""          # (not executed: no TT)
    assert got["recent"]["rows"][1][-1] == "OD23U8210"                                          # a shipment's TT, from Details
    assert portal.sent("cancel") == []
    assert sdms.same_day(got["open"], TOMORROW) == [got["open"]["rows"][0]]


def test_the_status_gives_each_shipments_tt_and_never_cancels(portal, tmp_path):
    run = _in(portal, tmp_path)
    got = sdms.indent_status(run)
    assert got["filter"]
    assert [(i["cells"][0], i["tt"]) for i in got["indents"]] == [("0917700001", "OD23U8210"), ("0917700002", "OD15D2442")]
    assert got["indents"][0]["details"]["Shipment No"] == "8001234"
    assert portal.sent("cancel") == []


def test_a_details_error_reads_unverified_never_no_tt(portal, tmp_path):
    portal.state["view"][1]["broken"] = True
    run = _in(portal, tmp_path)
    got = sdms.indent_status(run)
    second = got["indents"][1]
    assert not second["verified"] or second["tt"] == ""
    assert got["indents"][0]["tt"] == "OD23U8210" and portal.sent("cancel") == []


def test_our_own_indent_is_placed_once_with_its_so(portal, tmp_path):
    run, latch = _in(portal, tmp_path), sdms.Latch(tmp_path / "state.json")
    res = sdms.place_indent(run, latch, "req1", "HS", 22, TOMORROW, transport=False)
    assert portal.sent("place") == [{"date": TOMORROW.isoformat(), "split": False, "transporter": False, "products": [["HS", "22"]]}]
    assert res["so"] == "0917899999" and res["verified"]
    assert latch.get("indent_so", "req1")["status"] == "done"
    with pytest.raises(sdms.SdmsError, match="already sent once"):
        sdms.place_indent(run, latch, "req1", "HS", 22, TOMORROW, transport=False)
    assert len(portal.sent("place")) == 1


def test_a_transport_indent_ticks_the_transporter_box(portal, tmp_path):
    run = _in(portal, tmp_path)
    sdms.place_indent(run, sdms.Latch(tmp_path / "s.json"), "req2", "XG", 20, TOMORROW, transport=True)
    sent = portal.sent("place")[0]
    assert sent["transporter"] and sent["products"] == [["XG", "20"]]


def test_the_training_run_reads_every_page_and_presses_nothing(portal, tmp_path):
    run = _in(portal, tmp_path)
    got = sdms.train(run)
    assert {"03-dashboard", "04-receipt-ack-list", "07-open-indents", "08-view-cancel-indent", "09-create-indent"} <= set(got["pages"])
    assert got["pages"]["04-receipt-ack-list"]["tables"][0]["columns"][0] == "SAP Invoice #"
    assert not any(k in ("ack", "place", "cancel") for k, _ in portal.posts)


# ---- the page's side: one at a time, checks before writes ---------------------------------------
def _tasks(tmp_path, runs, told=None):
    (tmp_path / "sdms-login.json").write_text(json.dumps({"user": "0000338821_01", "password": "pw"}))
    told = [] if told is None else told
    st = SimpleNamespace(home=tmp_path, notify=told.append, notify_photo=lambda png, t: told.append(t))

    def fake(task, home, out, timeout, **kw):
        runs.append((task, kw))
        return runs_answer(task, kw)
    runs_answer = lambda task, kw: {"ok": True, "done": True, "already": False, "shortage": "0",       # noqa: E731
                                    "same_day": [["0917766075", "x"]], "so": "0917899999", "verified": True}
    return sdms_tasks.SdmsTasks(st, run=fake)


def _idle(t):
    for _ in range(300):
        if not t.busy and not t.waiting:
            return
        time.sleep(0.01)


def test_an_indent_is_placed_only_after_its_check_and_with_its_code(tmp_path):
    runs = []
    t = _tasks(tmp_path, runs)
    with pytest.raises(ValueError, match="Check the indent"):
        t.act("place", {"code": "x"})
    t.act("check", {"product": "HS", "kl": 22, "date": f"{TOMORROW:%d/%m/%Y}", "transport": False})
    _idle(t)
    p = t.view()["prepared"]
    assert p["product"] == "HS" and p["kl"] == 22 and p["same_day"] and "req" not in p
    with pytest.raises(ValueError, match="isn't the indent"):
        t.act("place", {"code": "nope"})
    t.act("place", {"code": p["code"]})
    _idle(t)
    task, kw = runs[-1]
    assert task == "place" and kw["product"] == "HS" and kw["kl"] == "22" and not kw["transport"] and kw["req"]
    assert t.view()["prepared"] is None
    with pytest.raises(ValueError, match="Check the indent"):              # (once per check)
        t.act("place", {"code": p["code"]})


def test_one_task_at_a_time(tmp_path):
    import threading
    gate, runs = threading.Event(), []
    t = _tasks(tmp_path, runs)
    t._run = lambda task, home, out, timeout, **kw: (gate.wait(5), runs.append(task), {"ok": True, "open": {}})[2]
    t.act("indents", {})
    with pytest.raises(RuntimeError, match="busy"):
        t.act("status", {})
    gate.set()
    _idle(t)
    assert runs == ["indents"]


def test_the_automatic_ack_is_off_unless_switched_on(tmp_path):
    runs, told = [], []
    t = _tasks(tmp_path, runs, told)
    assert not t.acknowledge("7014814715", "OD23U8210", "29/12/2026", own=True, auto=True) and runs == []
    t.act("auto", {"on": True})
    assert t.acknowledge("7014814715", "OD23U8210", "29/12/2026", own=True, auto=True)
    _idle(t)
    assert runs[0][0] == "ack" and runs[0][1]["own"] and runs[0][1]["vehicle"] == "OD23U8210"
    assert any("acknowledged — Excellent, shortage 0" in m for m in told)


def test_without_a_saved_login_nothing_runs(tmp_path):
    t = sdms_tasks.SdmsTasks(SimpleNamespace(home=tmp_path), run=lambda *a, **k: pytest.fail("ran"))
    with pytest.raises(ValueError, match="Save the SDMS Pro login first"):
        t.act("indents", {})
    assert not t.acknowledge("1", "OD23U8210", auto=True)


def test_the_task_process_answers_in_json(tmp_path):
    pytest.importorskip("playwright.sync_api")
    res = sdms_tasks.run_task("indents", tmp_path, None, 60)          # (no login saved here)
    assert res["ok"] is False and "isn't saved" in res["error"]


def test_auto_indent_places_our_tts_next_indent_once_per_new_invoice(tmp_path):
    """Switched on: each new OD23U8210 invoice in the decant app places HS 22 KL
    for that day, once (never again for it, nor for invoices from before the switch)."""
    from datetime import datetime, timedelta, timezone
    runs, told, asked = [], [], []
    t = _tasks(tmp_path, runs, told)
    later = (datetime.now(timezone.utc) + timedelta(minutes=1)).isoformat()
    rows = [{"invoice_no": "7014900001", "tt_no": "OD 23 U 8210", "created_at": later},
            {"invoice_no": "7014900002", "tt_no": "OD15D2442", "created_at": later},              # a transport TT
            {"invoice_no": "7014900003", "tt_no": "OD23U8210", "dismissed": True, "created_at": later}]

    def new_invoices(since):
        asked.append(since)
        return rows
    t.st.decant = SimpleNamespace(new_invoices=new_invoices)
    assert t.check_invoices() == [] and asked == []                         # off: nothing looked at
    t.act("auto_indent", {"on": True})
    assert t.view()["auto_indent"]
    assert t.check_invoices() == ["7014900001"]
    assert asked[-1] >= datetime.now(timezone.utc) - timedelta(minutes=1)   # (only from the switch on)
    _idle(t)
    task, kw = runs[-1]
    assert task == "place" and kw["req"] == "inv-7014900001" and kw["product"] == "HS" and kw["kl"] == "22"
    assert kw["date"] == f"{sdms.today():%d/%m/%Y}" and not kw["transport"]
    assert t.results["place"]["asked"]["auto"] and any("indent placed by itself" in m and "SO 0917899999" in m for m in told)
    assert t.check_invoices() == [] and len(runs) == 1                      # once per invoice
    t.act("auto_indent", {"on": False})
    rows.append({"invoice_no": "7014900004", "tt_no": "OD23U8210", "created_at": later})
    assert t.check_invoices() == [] and len(runs) == 1


def test_the_monthly_password_is_saved_from_the_page_and_checked(tmp_path):
    """The page saves the new password (owner-only, never shown back) and logs in once to check it."""
    import os
    import stat
    runs = []
    t = _tasks(tmp_path, runs)
    for bad in ({"user": "338821x", "password": "pw"}, {"user": "0000338821_01", "password": ""},
                {"user": "0000338821_01", "password": "a\nb"}):
        with pytest.raises(ValueError):
            t.act("login", bad)
    view = t.act("login", {"user": "0000338821_01", "password": "New@Dec26"})
    _idle(t)
    saved = json.loads((tmp_path / "sdms-login.json").read_text())
    assert saved["user"] == "0000338821_01" and saved["password"] == "New@Dec26" and saved["saved_at"]
    assert stat.S_IMODE(os.stat(tmp_path / "sdms-login.json").st_mode) == 0o600
    assert runs[-1][0] == "indents" and t.results["login"]["ok"]                 # (logged in once to check it)
    assert "New@Dec26" not in json.dumps(view) + json.dumps(t.view())            # never shown back
    assert t.view()["login"]["days"] == 0 and not t.view()["login"]["due"]


def test_a_refused_password_stops_every_task_until_a_new_one_is_saved(tmp_path):
    """SDMS Pro refusing the saved password (it expires monthly): nothing runs, by hand or by
    itself, so the account isn't locked by retries; a new password that works clears it."""
    runs, told = [], []
    t = _tasks(tmp_path, runs, told)
    t._run = lambda task, home, out, timeout, **kw: (runs.append((task, kw)), {
        "ok": False, "error": "SDMS Pro didn't log in (Invalid Username or Password)"})[1]
    t.act("indents", {})
    _idle(t)
    assert t.view()["login"]["refused_at"]
    with pytest.raises(ValueError, match="refused the saved password"):
        t.act("status", {})
    t.act("auto", {"on": True})
    assert not t.acknowledge("7014814715", "OD23U8210", auto=True)
    t._run = lambda task, home, out, timeout, **kw: (runs.append((task, kw)), {"ok": True, "open": {}})[1]
    t.act("login", {"user": "0000338821_01", "password": "New@Jan27"})
    _idle(t)
    assert not t.view()["login"].get("refused_at") and t.results["login"]["ok"]
    t.act("status", {})                                                          # runs again


# ---- kept logged in between tasks (sdms.py serve, sdms_tasks.Keeper) ----------------------------
def test_a_kept_session_needs_no_second_login_and_logs_in_again_once_gone(portal, tmp_path):
    sess = sdms.Session(lambda: (portal.page, lambda: None), "0000338821_01", "pw")
    first = sdms.open_indents(sess.open(tmp_path))
    assert not sess.run.kept and len(portal.sent("login")) == 1
    second = sdms.open_indents(sess.open(tmp_path))                         # (it was on recent indents)
    assert sess.run.kept and len(portal.sent("login")) == 1 and not portal.sent("logout")
    assert second["open"]["rows"] == first["open"]["rows"]
    portal.page.evaluate("localStorage.removeItem('auth')")                 # SDMS Pro ended it meanwhile
    sess.open(tmp_path)
    assert not sess.run.kept and len(portal.sent("login")) == 2
    assert sess.close() and portal.sent("logout")


def test_serve_answers_each_task_and_logs_out_at_the_end(portal, tmp_path, monkeypatch):
    import io
    (tmp_path / "sdms-login.json").write_text(json.dumps({"user": "0000338821_01", "password": "pw"}))
    monkeypatch.setenv("SDMS_HOME", str(tmp_path))
    r, w = os.pipe()
    os.write(w, b'{"argv": ["indents"]}\n{"argv": ["indents"]}\n{"logout": true}\n')
    os.close(w)
    out = io.StringIO()
    with os.fdopen(r) as stdin:
        sdms.serve(stdin, out, keep_s=30, open_page=lambda: (portal.page, lambda: None))
    a, b, end = [json.loads(x) for x in out.getvalue().splitlines()]
    assert a["ok"] and a["kept"] and not a["was_logged_in"] and not a["logged_out"]
    assert b["ok"] and b["was_logged_in"] and len(portal.sent("login")) == 1
    assert end == {"ok": True, "logged_out": True, "ended": True} and portal.sent("logout")


FAKE_SERVE = r"""
import json, sys
n = 0
for line in sys.stdin:
    req = json.loads(line)
    if req.get("logout"):
        print(json.dumps({"ok": True, "logged_out": True, "ended": True}), flush=True)
        break
    n += 1
    print(json.dumps({"ok": True, "kept": True, "n": n, "argv": req["argv"]}), flush=True)
"""


def test_the_keeper_runs_tasks_in_one_browser_and_logs_it_out(tmp_path):
    fake = tmp_path / "fake_serve.py"
    fake.write_text(FAKE_SERVE)
    k = sdms_tasks.Keeper(keep_s=60, cmd=[sys.executable, "-I", str(fake)])
    a = k("indents", tmp_path, tmp_path / "out", 30)
    b = k("ack", tmp_path, None, 30, invoice="7014814715", own=True)
    assert (a["n"], b["n"]) == (1, 2)                                        # the same process
    assert b["argv"] == ["ack", "--invoice", "7014814715", "--own"] and a["argv"][-2] == "--out"
    assert k.until > time.time() + 50
    proc = k.proc
    assert k.end() and k.until == 0 and proc.poll() is not None
    assert k("indents", tmp_path, None, 30)["n"] == 1                        # a fresh one after
    k.end()


def test_the_recent_indents_leave_the_page_after_5_minutes(tmp_path):
    from datetime import datetime
    t = _tasks(tmp_path, [])
    old = datetime.fromtimestamp(time.time() - sdms_tasks.RECENT_S - 1).astimezone().isoformat()
    t.results["indents"] = {"ok": True, "at": old, "open": {"rows": [["1"]]}, "recent": {"columns": ["SO"], "rows": [["1"]]}}
    view = t.view()["results"]["indents"]
    assert view["recent"] == {"columns": [], "rows": [], "cleared": True} and view["open"]["rows"]


def test_a_not_executed_indent_is_cancelled_once_with_its_reason(portal, tmp_path):
    run = _in(portal, tmp_path)
    latch = sdms.Latch(tmp_path / "state.json")
    got = sdms.cancel_indent(run, latch, "917766075")
    assert got["done"] and not got["already"] and got["status"] == "CANCELLED"
    assert portal.sent("cancel") == [{"so": "0917766075", "reason": "Vehicle Combination / Capacity"}]
    assert latch.get("indent_cancel", "917766075")["status"] == "done"
    again = sdms.cancel_indent(run, latch, "917766075")                       # never pressed twice
    assert again["already"] and len(portal.sent("cancel")) == 1


@pytest.mark.parametrize("so, change, says", [
    ("0917700001", None, "not Order Not Executed"),                          # a shipment is never cancelled
    ("0917755555", None, "not in the recent indents"),
    ("0917766075", "noReason", "isn't in the cancel box"),
])
def test_a_cancel_stops_before_the_press_on_anything_unexpected(portal, tmp_path, so, change, says):
    if change:
        portal.state[change] = True
    run = _in(portal, tmp_path)
    latch = sdms.Latch(tmp_path / "state.json")
    with pytest.raises(sdms.SdmsError, match=says):
        sdms.cancel_indent(run, latch, so)
    assert portal.sent("cancel") == [] and latch.get("indent_cancel", so) is None


def test_the_page_cancels_only_a_not_executed_indent_it_has_just_read(tmp_path):
    t = sdms_tasks.SdmsTasks(SimpleNamespace(home=tmp_path), run=lambda *a, **k: {"ok": True})
    with pytest.raises(ValueError, match="SO number"):
        t.act("cancel", {"so": "abc"})
    t.results["indents"] = {"ok": True, "at": sdms_tasks._now(), "open": {"rows": []},
                            "recent": {"columns": ["SO Number", "Material", "Status"],
                                       "rows": [["0917766075", "HSD", "ORDER NOT EXECUTED"], ["0917700001", "HSD", "SHIPMENT CREATED"]]}}
    with pytest.raises(ValueError, match="isn't an Order Not Executed"):
        t.act("cancel", {"so": "0917700001"})
    assert t._not_executed("917766075") and not t._not_executed("0917700002")


def test_the_decanted_tts_are_listed_to_acknowledge_with_their_invoice(tmp_path, monkeypatch):
    from tank_stock import decant
    asked = []

    def rest(method, path, *a, **k):
        asked.append(path)
        if path.startswith("dec_sessions"):
            return [{"invoice_no": "7014814715", "tt_no": "od15d2442", "completed_at": "2026-12-30T05:10:00+00:00"},
                    {"invoice_no": "7014814715", "tt_no": "OD15D2442", "completed_at": "2026-12-30T04:00:00+00:00"},
                    {"invoice_no": "M-1", "tt_no": "OD02X1111", "completed_at": "2026-12-29T04:00:00+00:00"},
                    {"invoice_no": "7014748089", "tt_no": "OD23U8210", "completed_at": "2026-12-28T04:00:00+00:00"}]
        return [{"invoice_no": "7014814715", "invoice_date": "29/12/2026", "tt_no": "OD15D2442"}]
    monkeypatch.setattr(decant, "_rest", rest)
    rows = decant.decanted()
    assert [(r["invoice"], r["tt"], r["date"]) for r in rows] == [("7014814715", "OD15D2442", "29/12/2026"),
                                                                ("7014748089", "OD23U8210", "")]
    assert "status=eq.done" in asked[0] and "invoice_no=in.(7014748089,7014814715)" in asked[1]
    # on the page: whose TT, and which are acknowledged already; its date goes with the ack
    # on the page: today's and yesterday's invoices (IST), not those acknowledged; whose TT; its date goes with the ack
    monkeypatch.setattr(sdms, "today", lambda: date(2026, 12, 30))
    rows = [*rows, {"invoice": "7014841961", "tt": "OD23U8210", "date": "30/12/2026", "at": "2026-12-30T11:31:00+00:00"},
            {"invoice": "7014845708", "tt": "OD23U8210", "date": "", "at": "2026-12-29T19:00:00+00:00"},   # (no date: 00:30 IST)
            {"invoice": "7014700000", "tt": "OD15Q3081", "date": "28/12/2026", "at": "2026-12-29T04:00:00+00:00"}]
    (tmp_path / "sdms-state.json").write_text(json.dumps({"invoice_ack": {"7014841961": {"status": "done"}}}))
    ran = []
    t = sdms_tasks.SdmsTasks(SimpleNamespace(home=tmp_path, decant=SimpleNamespace(decanted=lambda **k: rows)),
                             run=lambda *a, **k: ran.append(k) or {"ok": True})
    t.view()                                                                    # (read in the background)
    for _ in range(50):
        if t._decanted[0]:
            break
        time.sleep(0.02)
    got = t.view()["decanted"]["rows"]
    assert [(r["invoice"], r["own"]) for r in got] == [("7014814715", False), ("7014845708", True)]
    (tmp_path / "sdms-login.json").write_text(json.dumps({"user": "0000338821_01", "password": "pw"}))
    t.act("ack_bulk", {"invoices": ["7014814715"], "approved": True})
    for _ in range(300):
        if not t.busy:
            break
        time.sleep(0.01)
    assert [(k["invoice"], k["vehicle"], k["date"], k.get("own")) for k in ran] == [("7014814715", "OD15D2442", "29/12/2026", False)]


def test_several_ticked_tts_are_acknowledged_one_after_another_with_one_approval(tmp_path):
    runs, told, photos = [], [], []
    t = _tasks(tmp_path, runs, told)
    t.st.notify_photo = lambda png, text: photos.append(text)
    t.decanted = lambda latch=None: {"rows": [
        {"invoice": "7014845708", "tt": "OD17T8988", "date": "30/12/2026", "own": False, "ack": ""},
        {"invoice": "7014814715", "tt": "OD15D2181", "date": "29/12/2026", "own": False, "ack": ""},
        {"invoice": "7014841961", "tt": "OD23U8210", "date": "30/12/2026", "own": True, "ack": ""}]}
    with pytest.raises(ValueError, match="Tick the TTs"):
        t.act("ack_bulk", {"invoices": []})
    with pytest.raises(ValueError, match="Not in the Decanted list now.*7014000000"):    # (only what the list has)
        t.act("ack_bulk", {"invoices": ["7014845708", "7014000000"], "approved": True})
    with pytest.raises(ValueError, match="approve"):
        t.act("ack_bulk", {"invoices": ["7014845708", "7014841961"]})
    t.act("ack_bulk", {"invoices": ["7014845708", "7014841961", "7014845708"], "approved": True})
    _idle(t)
    # each with the decant app's TT and its own date, once; whose TT goes with it
    assert [(k, kw["invoice"], kw["vehicle"], kw["own"], kw["date"]) for k, kw in runs] == [
        ("ack", "7014845708", "OD17T8988", False, "30/12/2026"), ("ack", "7014841961", "OD23U8210", True, "30/12/2026")]
    res = t.view()["results"]["ack_bulk"]
    assert [(x["invoice"], x["done"]) for x in res["items"]] == [("7014845708", True), ("7014841961", True)]
    assert len(told) == 1 and told[0].startswith("SDMS Pro: 2 of 2 acknowledged") and not photos   # one text, no picture


def test_a_successful_automatic_ack_tells_telegram_in_text_only(tmp_path):
    told, photos = [], []
    t = _tasks(tmp_path, [], told)
    t.st.notify_photo = lambda png, text: photos.append(text)
    (tmp_path / "05-ack.png").write_bytes(b"png")
    t._tell_auto("7014841961", "OD23U8210", {"ok": True, "done": True, "shortage": "0"}, tmp_path)
    assert told and "acknowledged" in told[0] and not photos
    t._tell_auto("7014841962", "OD23U8210", {"ok": False, "error": "no row"}, tmp_path)     # (a failure keeps its picture)
    assert photos and "wasn't acknowledged" in photos[0]


def test_ones_acknowledged_by_hand_are_marked_and_leave_the_list_unpressed(tmp_path):
    runs = []
    t = _tasks(tmp_path, runs)
    rows = [{"invoice": "7014845708", "tt": "OD17T8988", "date": "30/12/2026", "at": "2026-12-30T10:00:00+00:00"},
            {"invoice": "7014814715", "tt": "OD15D2181", "date": "30/12/2026", "at": "2026-12-30T09:00:00+00:00"}]
    t._decanted = (time.time(), {"rows": rows})                                  # (as last read)
    sdms_today = sdms.today
    try:
        sdms.today = lambda: date(2026, 12, 30)
        with pytest.raises(ValueError, match="Tick"):
            t.act("ack_mark", {"invoices": []})
        with pytest.raises(ValueError, match="Not in the Decanted list now: 7014000000"):
            t.act("ack_mark", {"invoices": ["7014000000"]})
        got = t.act("ack_mark", {"invoices": ["7014845708"]})
        assert [r["invoice"] for r in got["decanted"]["rows"]] == ["7014814715"] and runs == []
        assert sdms.Latch(tmp_path / "sdms-state.json").get("invoice_ack", "7014845708")["status"] == "done"
        with pytest.raises(ValueError, match="Not in the Decanted list"):     # (and never acknowledged from here)
            t.act("ack_bulk", {"invoices": ["7014845708"], "approved": True})
    finally:
        sdms.today = sdms_today
