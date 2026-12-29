"""The SDMS Pro explorer (iocl_portal/sdms_explore.py) against a stand-in
portal: it logs in once, then only opens pages; actions are skipped, and its
report keeps the structure without values. A real Chromium; skipped without."""

import os
from pathlib import Path

import pytest

pytest.importorskip("playwright.sync_api")
from playwright.sync_api import sync_playwright  # noqa: E402

from iocl_portal import sdms_explore as sx  # noqa: E402

CHROMIUM = os.environ.get("IOCL_CHROMIUM_EXECUTABLE") or ("/opt/pw-browsers/chromium" if Path("/opt/pw-browsers/chromium").exists() else None)
PASSWORD = "Secr3t-pass"
CAPTCHA_PNG = (b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89"
               b"\x00\x00\x00\rIDATx\x9cc\xf8\xff\xff?\x00\x05\xfe\x02\xfe\xa7\x35\x81\x84\x00\x00\x00\x00IEND\xaeB`\x82")

LOGIN = """<html><head><title>SDMS Pro Login</title></head><body><h2>SDMS Pro</h2>
<form><label for=u>User ID</label><input id=u name=userId><label for=p>Password</label><input id=p type=password name=pwd>
<img id=captchaImg src="/sdmspro/captcha.png" width=120 height=40><input name=captcha placeholder="Enter captcha" maxlength=5>
<button type=submit>Login</button></form>{otp}
<script>document.querySelector('form').onsubmit = (e) => { e.preventDefault();
  const ok = document.querySelector('#u').value === 'dealer1' && document.querySelector('#p').value === '""" + PASSWORD + """'
    && document.querySelector('[name=captcha]').value === 'AB12C';
  if (ok) location.href = '/sdmspro/home'; else document.body.insertAdjacentHTML('beforeend', '<div class=alert>Invalid credentials, please try again</div>'); };</script>
</body></html>"""

MENU = """<nav><ul><li><a href="/sdmspro/home">Home</a></li><li><a href="/sdmspro/indent/list">Indents</a></li>
<li><a href="/sdmspro/challan/receipt">Challan receipt</a></li><li><a href="/sdmspro/auth/logout">Log out</a></li>
<li><a href="/sdmspro/indent/save">Save indent</a></li><li><a href="https://elsewhere.example/x">Elsewhere</a></li></ul></nav>"""

PAGES = {
    "/sdmspro/home": f"<title>Dashboard</title>{MENU}<h1>Welcome DEALER ONE</h1>",
    "/sdmspro/indent/list": f"<title>Indents</title>{MENU}<h2>Indent list</h2><table><thead><tr><th>Indent no</th><th>Product</th><th>Qty (KL)</th></tr></thead>"
                            "<tbody><tr><td>IND-998877</td><td>HSD</td><td>12</td></tr><tr><td>IND-998878</td><td>MS</td><td>5</td></tr></tbody></table>",
    "/sdmspro/challan/receipt": f"<title>Challan receipt</title>{MENU}<h2>Challan receipt</h2><label for=c>Challan no</label><input id=c name=challanNo>"
                                "<select name=bank><option>SBI</option><option>HDFC</option></select><button>Submit</button>",
}


@pytest.fixture
def portal(monkeypatch):
    if not CHROMIUM:
        pytest.skip("no Chromium here")
    monkeypatch.setattr(sx, "solve_text_captcha", lambda png, length=6: "AB12C" if length == 5 else "WRONG")
    monkeypatch.setattr(sx, "SETTLE_MS", 50)
    visits = []

    def serve(route):
        path = route.request.url.split("utkarsh.indianoil.co.in", 1)[1].split("?")[0]
        visits.append(path)
        if path == "/sdmspro/captcha.png":
            return route.fulfill(status=200, body=CAPTCHA_PNG, content_type="image/png")
        if path == "/sdmspro/auth/login":
            return route.fulfill(status=200, body=LOGIN.replace("{otp}", getattr(serve, "otp", "")), content_type="text/html")
        if path in PAGES:
            return route.fulfill(status=200, body=PAGES[path], content_type="text/html")
        if path == "/sdmspro/auth/logout":
            raise AssertionError("it opened Log out")
        return route.fulfill(status=404, body="not here")

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROMIUM, args=["--no-sandbox"])
        page = browser.new_page()
        page.route("https://utkarsh.indianoil.co.in/**", serve)
        yield page, visits, serve
        browser.close()


def test_look_says_what_the_login_page_asks_for(portal, tmp_path):
    page, _, _ = portal
    s = sx.look(page, tmp_path)
    assert s["captcha"] and not s["otp"]
    assert [(f["kind"], f["label"]) for f in s["fields"]][:2] == [("text", "User ID"), ("password", "Password")]
    assert {"kind": "text", "name": "captcha", "label": "Enter captcha", "maxlength": 5} in s["fields"]
    assert (tmp_path / "login-page.png").exists() and (tmp_path / "login-captcha.png").exists()


def test_explore_logs_in_once_then_only_opens_pages_and_keeps_no_values(portal, tmp_path):
    page, visits, _ = portal
    look_s = sx.look(page, tmp_path)
    assert sx.login(page, "dealer1", PASSWORD, tmp_path) == ""          # (the captcha's length from its field: 5)
    pages = sx.explore(page, tmp_path, shots=False)
    assert [p["title"] for p in pages] == ["Dashboard", "Indents", "Challan receipt"]
    assert "/sdmspro/auth/logout" not in visits and "/sdmspro/indent/save" not in visits     # actions skipped
    indents = pages[1]
    assert indents["tables"] == [{"columns": ["Indent no", "Product", "Qty (KL)"], "rows": 2}]
    challan = pages[2]
    assert {"kind": "text", "name": "challanNo", "label": "Challan no"} in challan["fields"]
    assert {"kind": "select", "name": "bank", "label": "", "options": 2} in challan["fields"]
    report = sx._md(look_s, "logged in", pages)
    assert "Challan receipt" in report and "Table (2 rows): Indent no, Product, Qty (KL)" in report
    for secret in (PASSWORD, "IND-998877", "dealer1"):                  # no values in what it keeps
        assert secret not in report
    assert not list(tmp_path.glob("page-*.png"))                        # no screenshots unless asked


def test_a_refused_login_stops_there(portal, tmp_path):
    page, visits, _ = portal
    sx.look(page, tmp_path)
    why = sx.login(page, "dealer1", "wrong", tmp_path)
    assert why.startswith("still on the login page") and "Invalid credentials" in why
    assert visits.count("/sdmspro/auth/login") == 1 and "/sdmspro/home" not in visits   # one try, no more


def test_an_otp_needs_a_person(portal, tmp_path):
    page, _, serve = portal
    serve.otp = "<p>An OTP has been sent to your registered mobile</p>"
    sx.look(page, tmp_path)
    assert "OTP" in sx.login(page, "dealer1", "wrong", tmp_path)


def test_only_sdms_pages_and_never_actions():
    base = "https://utkarsh.indianoil.co.in/sdmspro/home"
    assert sx._in_app("/sdmspro/indent/list?x=1", base) == "https://utkarsh.indianoil.co.in/sdmspro/indent/list"
    for href in ("/sdmspro/auth/logout", "/sdmspro/payment/new", "/sdmspro/indent/delete/4", "https://elsewhere.example/sdmspro",
                 "/ioconline/x", "javascript:void(0)", "#top"):
        assert sx._in_app(href, base) is None, href
