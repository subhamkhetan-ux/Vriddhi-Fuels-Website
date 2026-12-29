"""IOCL SDMS Pro for the tank stock server (tank_stock/sdms.py), against a
stand-in SDMS Pro laid out as the real one (the e-Mitra sign-in with its sum,
the dashboard tiles, Open Indents, TT Acknowledgement): our own TT's receipt
acknowledged only when it is certain, the open indents read. A real Chromium;
skipped without."""

import json
import os
from pathlib import Path
from types import SimpleNamespace

import pytest

from tank_stock import sdms

CHROMIUM = os.environ.get("SDMS_CHROMIUM") or ("/opt/pw-browsers/chromium" if Path("/opt/pw-browsers/chromium").exists() else None)


def test_the_security_question_is_worked_out():
    assert sdms.answer_sum("Security Verification * 34 + 50 = ? Refresh") == "84"
    assert sdms.answer_sum("12 - 5 = ?") == "7" and sdms.answer_sum("6 x 7 = ?") == "42"
    with pytest.raises(sdms.SdmsError):
        sdms.answer_sum("type the letters you see")


# ---- the stand-in SDMS Pro ---------------------------------------------------------
PAGE = r"""<!doctype html><html><head><title>e-Mitra</title></head><body><div id=app></div>
<script>
const S = __STATE__;
const app = document.getElementById('app');
const post = (path, body) => fetch(path, { method: 'POST', body: JSON.stringify(body) });
function signIn() {
  app.innerHTML = `<h1>Welcome to e-Mitra</h1><h2>Sign in</h2>
    <label>Username</label><input placeholder="Enter 6-digit RO SAP Code">
    <label>Password</label><input type=password>
    <div>Security Verification *</div><div class=q>34 + 50 = ?</div><span>Refresh</span>
    <input placeholder="Enter answer to math question"><button>Sign in</button>`;
  app.querySelector('button').onclick = () => {
    const [u, p, a] = [...app.querySelectorAll('input')].map((i) => i.value);
    if (u === '338821' && p === 'pw' && a === '84') dashboard();
    else app.insertAdjacentHTML('beforeend', '<div class=alert role=alert>Invalid Username or Password</div>');
  };
}
function dashboard() {
  app.innerHTML = `<header>338821</header>` + ['Create Indent', 'View/Cancel Indent', 'Open Indents', 'RO Supply Status', 'TT Acknowledgement']
    .map((t) => `<div class=tile><span>${t}</span></div>`).join('');
  [...app.querySelectorAll('.tile span')].forEach((s) => s.onclick = () => s.textContent === 'Open Indents' ? indents()
    : s.textContent === 'TT Acknowledgement' ? ttAck() : null);
}
function indents() {
  app.insertAdjacentHTML('beforeend', `<div class="modal show" role=dialog><h3>Open Indents</h3><button aria-label=Close>X</button><table>
    <thead><tr><th>SAP ORDER NO</th><th>ORDER BOOKING DATE</th><th>MATERIAL</th><th>REQUEST DELIVERY DATE</th><th>ORDER EXECUTION STATUS</th><th>ISSUE IN EXECUTION</th></tr></thead>
    <tbody>${S.indents.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
}
function ttAck() {
  app.innerHTML = `<h1>TT Acknowledgement/Download Invoice</h1><label>From Date:</label><input type=date><label>To Date:</label><input type=date><button>Fetch</button><div id=out></div>`;
  app.querySelector('button').onclick = () => {
    const [f, t] = [...app.querySelectorAll('input')].map((i) => i.value);
    post('/sdmspro/api/fetch', { from: f, to: t });
    document.getElementById('out').innerHTML = `<h2>Invoice Details</h2><table><thead><tr><th>SAP Invoice #</th><th>Invoice Date</th><th>Vehicle</th>
      <th>Vehicle Condition</th><th>Download PDF</th><th>Check Ack Status</th><th>Acknowledge Receipt</th></tr></thead><tbody>${S.invoices.map((v) => `
      <tr data-inv="${v.inv}"><td>${v.inv}</td><td>${v.date}</td><td>${v.vehicle}</td>
      <td><select><option>Select</option><option>Excellent</option><option>Very Good</option><option>Good</option><option>Bad</option></select></td>
      <td><button>Download</button></td><td><button class=chk>Check</button></td><td><button class=ack>Acknowledge</button></td></tr>`).join('')}</tbody></table>`;
    document.querySelectorAll('.chk').forEach((b) => b.onclick = () => {
      const inv = b.closest('tr').dataset.inv;
      const done = S.acked.includes(inv);
      document.body.insertAdjacentHTML('beforeend', `<div class="swal2-popup"><div class=swal2-html-container>${done ? 'Invoice already acknowledged' : 'Acknowledgement pending'}</div><button class=swal2-confirm>OK</button></div>`);
      document.querySelector('.swal2-confirm').onclick = (e) => e.target.closest('.swal2-popup').remove();
    });
    document.querySelectorAll('.ack').forEach((b) => b.onclick = async () => {
      const tr = b.closest('tr');
      const cond = tr.querySelector('select').value;
      if (cond === 'Select') { alert('Please select vehicle condition'); return; }
      if (S.ownPopup) {                          // its own "are you sure?" popup instead of the browser's
        const yes = await new Promise((ok) => {
          document.body.insertAdjacentHTML('beforeend', `<div class="swal2-popup q"><div class=swal2-html-container>Are you sure you want to acknowledge?</div><button class=swal2-confirm>Yes</button><button class=swal2-cancel>No</button></div>`);
          document.querySelector('.q .swal2-confirm').onclick = () => { document.querySelector('.q').remove(); ok(true); };
          document.querySelector('.q .swal2-cancel').onclick = () => { document.querySelector('.q').remove(); ok(false); };
        });
        if (!yes) return;
      } else if (!confirm('Are you sure you want to acknowledge?')) return;
      await post('/sdmspro/api/ack', { inv: tr.dataset.inv, condition: cond });
      S.acked.push(tr.dataset.inv);
      document.body.insertAdjacentHTML('beforeend', `<div class="swal2-popup"><div class=swal2-html-container>Acknowledged successfully</div><button class=swal2-confirm>OK</button></div>`);
      document.querySelector('.swal2-confirm').onclick = (e) => e.target.closest('.swal2-popup').remove();
    });
  };
}
signIn();
</script></body></html>"""


@pytest.fixture
def portal():
    if not CHROMIUM:
        pytest.skip("no Chromium here")
    pytest.importorskip("playwright.sync_api")
    from playwright.sync_api import sync_playwright
    state = {"indents": [["0917766075", "29/12/2026", "HSD-BSVI [PDRP]", "30/12/2026", "ORDER NOT EXECUTED", "Reason not available"]],
             "invoices": [{"inv": "7014748089", "date": "27-12-2026", "vehicle": "OD23L7xxxx"},
                          {"inv": "7014814715", "date": "29-12-2026", "vehicle": "OD 23 U 8210"}],
             "acked": []}
    presses, fetches = [], []

    def serve(route):
        path = route.request.url.split("utkarsh.indianoil.co.in", 1)[1].split("?")[0]
        if path == "/sdmspro/api/ack":
            presses.append(json.loads(route.request.post_data))
            return route.fulfill(status=200, body="{}", content_type="application/json")
        if path == "/sdmspro/api/fetch":
            fetches.append(json.loads(route.request.post_data))
            return route.fulfill(status=200, body="{}", content_type="application/json")
        return route.fulfill(status=200, body=PAGE.replace("__STATE__", json.dumps(state)), content_type="text/html")

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROMIUM, args=["--no-sandbox"])
        page = browser.new_page()
        page.set_default_timeout(8000)
        page.route("https://utkarsh.indianoil.co.in/**", serve)
        yield SimpleNamespace(page=page, state=state, presses=presses, fetches=fetches, browser=browser)
        browser.close()


def _in(portal):
    sdms.login(portal.page, "338821", "pw")


def test_our_tts_receipt_is_acknowledged_with_its_condition(portal, tmp_path):
    _in(portal)
    res = sdms.acknowledge(portal.page, "7014814715", "OD23U8210", "Excellent", None, tmp_path / "ack.png")
    assert res["done"] and not res["already"]
    assert portal.presses == [{"inv": "7014814715", "condition": "Excellent"}]           # pressed once, for that row
    assert "Acknowledged successfully" in " · ".join(res["messages"])
    assert "already acknowledged" in res["status"]                                   # (checked again after)
    assert (tmp_path / "ack.png").exists()
    assert portal.fetches and portal.fetches[0]["to"]                                 # (dates set before Fetch)


def test_its_own_are_you_sure_popup_is_answered_yes(portal):
    portal.state["ownPopup"] = True
    _in(portal)
    res = sdms.acknowledge(portal.page, "7014814715", "OD23U8210", "Excellent", None, None)
    assert res["done"] and portal.presses == [{"inv": "7014814715", "condition": "Excellent"}]
    assert "Acknowledged successfully" in " · ".join(res["messages"])


def test_already_acknowledged_presses_nothing(portal):
    portal.state["acked"].append("7014814715")
    _in(portal)
    res = sdms.acknowledge(portal.page, "7014814715", "OD23U8210", "Excellent", None, None)
    assert res["done"] and res["already"] and portal.presses == []


@pytest.mark.parametrize("invoice,vehicle,says", [
    ("7014748089", "OD23U8210", "doesn't show OD23U8210"),     # another truck's invoice
    ("7099999999", "OD23U8210", "no row for invoice"),
])
def test_anything_uncertain_stops_before_the_press(portal, invoice, vehicle, says):
    _in(portal)
    with pytest.raises(sdms.SdmsError, match=says):
        sdms.acknowledge(portal.page, invoice, vehicle, "Excellent", None, None)
    assert portal.presses == []


def test_two_rows_for_one_invoice_stop_it(portal):
    portal.state["invoices"].append({"inv": "7014814715", "date": "29-12-2026", "vehicle": "OD23U8210"})
    _in(portal)
    with pytest.raises(sdms.SdmsError, match="2 rows"):
        sdms.acknowledge(portal.page, "7014814715", "OD23U8210", "Excellent", None, None)
    assert portal.presses == []


def test_the_open_indents_are_read(portal):
    _in(portal)
    t = sdms.open_indents(portal.page)
    assert t["columns"][:3] == ["SAP ORDER NO", "ORDER BOOKING DATE", "MATERIAL"]
    assert t["rows"] == [["0917766075", "29/12/2026", "HSD-BSVI [PDRP]", "30/12/2026", "ORDER NOT EXECUTED", "Reason not available"]]


def test_a_wrong_login_says_so(portal):
    with pytest.raises(sdms.SdmsError, match="Invalid Username or Password"):
        sdms.login(portal.page, "338821", "nope")


# ---- the service's side: once per invoice, Telegram says how it went ------------------
def _station(tmp_path, told, photos):
    return SimpleNamespace(home=tmp_path, notify=told.append, notify_photo=lambda png, t: photos.append(t))


def test_acknowledged_once_per_invoice_and_told(tmp_path, monkeypatch):
    told, photos, runs = [], [], []
    (tmp_path / "sdms-login.json").write_text(json.dumps({"user": "338821", "password": "pw"}))

    def fake_run(task, home, **kw):
        runs.append((task, kw))
        return {"ok": True, "done": True, "already": False, "status": "Invoice already acknowledged", "messages": ["Acknowledged successfully"]}
    monkeypatch.setattr(sdms, "run_task", fake_run)
    t = sdms.SdmsTasks(_station(tmp_path, told, photos))
    assert t.acknowledge("7014814715", "OD23U8210", "29/12/2026")
    for _ in range(200):
        if not t.busy:
            break
        __import__("time").sleep(0.01)
    assert runs == [("ack", {"invoice": "7014814715", "vehicle": "OD23U8210", "condition": "Excellent",
                             "date": "29/12/2026", "shot": str(tmp_path / "sdms-ack.png")})]
    assert any("✅ SDMS Pro: OD23U8210 invoice 7014814715 acknowledged (vehicle condition Excellent)" in m for m in told)
    assert json.loads((tmp_path / "sdms-acks.json").read_text())["7014814715"]["done"]
    assert not t.acknowledge("7014814715", "OD23U8210", "29/12/2026")             # never twice
    assert len(runs) == 1


def test_a_failed_ack_says_to_do_it_by_hand_and_may_be_tried_again(tmp_path, monkeypatch):
    told = []
    (tmp_path / "sdms-login.json").write_text(json.dumps({"user": "338821", "password": "pw"}))
    monkeypatch.setattr(sdms, "run_task", lambda task, home, **kw: {"ok": False, "error": "no row for invoice 7014814715"})
    t = sdms.SdmsTasks(_station(tmp_path, told, []))
    assert t.acknowledge("7014814715", "OD23U8210")
    for _ in range(200):
        if not t.busy:
            break
        __import__("time").sleep(0.01)
    assert any("wasn't acknowledged: no row for invoice 7014814715" in m and "by hand" in m for m in told)
    assert not json.loads((tmp_path / "sdms-acks.json").read_text())["7014814715"]["done"]


def test_without_a_saved_login_nothing_is_tried(tmp_path, monkeypatch):
    monkeypatch.setattr(sdms, "run_task", lambda *a, **k: pytest.fail("tried without a login"))
    t = sdms.SdmsTasks(_station(tmp_path, [], []))
    assert not t.login_saved() and not t.acknowledge("7014814715", "OD23U8210")
    with pytest.raises(ValueError, match="sdms-login.sh"):
        t.check_indents()


def test_an_ack_waits_for_an_indents_check_running_then_goes(tmp_path, monkeypatch):
    import threading
    import time
    (tmp_path / "sdms-login.json").write_text(json.dumps({"user": "338821", "password": "pw"}))
    gate, runs = threading.Event(), []

    def fake_run(task, home, **kw):
        runs.append(task)
        if task == "indents":
            gate.wait(5)
            return {"ok": True, "indents": {"columns": [], "rows": []}}
        return {"ok": True, "done": True, "already": False, "status": "", "messages": []}
    monkeypatch.setattr(sdms, "run_task", fake_run)
    told = []
    t = sdms.SdmsTasks(_station(tmp_path, told, []))
    t.check_indents()
    for _ in range(100):
        if runs:
            break
        time.sleep(0.01)
    with pytest.raises(RuntimeError, match="busy"):
        t.check_indents()                                   # (the page's button: refused while busy)
    assert t.acknowledge("7014814715", "OD23U8210")         # (ours: waits its turn)
    time.sleep(0.1)
    assert runs == ["indents"]
    gate.set()
    for _ in range(300):
        if len(runs) == 2 and not t.busy:
            break
        time.sleep(0.01)
    assert runs == ["indents", "ack"] and any("acknowledged" in m for m in told)


def test_the_task_process_answers_in_json(tmp_path):
    pytest.importorskip("playwright.sync_api")
    res = sdms.run_task("indents", tmp_path, timeout=60)    # (no login saved here)
    assert res == {"ok": False, "error": "the SDMS Pro login isn't saved on the server (run infra/fueltrans/sdms-login.sh)"}
