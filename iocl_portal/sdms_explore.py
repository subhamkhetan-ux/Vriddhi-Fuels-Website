"""Look around IOCL SDMS Pro (utkarsh.indianoil.co.in/sdmspro), read-only.

Run on the India server by the "IOCL SDMS Pro: look around" workflow, to see
what SDMS Pro offers before any task is automated there:

  --look     its login page only: what the form asks for (a screenshot, the
             fields, the captcha). No login.
  --explore  log in with SDMS_USERNAME / SDMS_PASSWORD, then open its menu
             and pages one by one and note what each has.

Read-only by design: pages are only *opened* (by their address). Nothing is
clicked, typed or submitted after the login, and addresses that read like an
action (log out, save, submit, approve, delete, pay ...) are skipped.

What it keeps is the pages' structure, as text: address, title, headings and
messages as shown, menu items, table column names and row counts, form field
names, buttons. Not the tables' rows, nor what is in a field. Screenshots of
logged-in pages only with SDMS_SCREENSHOTS=1. The captcha is read once: an unsure read,
an OTP or a refused login stops it, so it never tries again and can't lock the
account. Output: SDMS_OUT (report.md, report.json, pictures).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from .browser import launch_options
from .captcha import solve_text_captcha
from .statement import PortalError

ORIGIN = "https://utkarsh.indianoil.co.in"
APP = "/sdmspro"
LOGIN_URL = ORIGIN + APP + "/auth/login"
MAX_PAGES = 60
SETTLE_MS = 2500
# an address or link that reads like doing something, not looking at something
ACTION = re.compile(r"log\s*-?\s*out|sign\s*-?\s*out|logoff|delete|remove|cancel|approv|reject|submit|save|confirm|"
                    r"\bpay\b|payment/new|update|edit|create|\badd\b|upload|post\b|reset|change.?password", re.I)

SUMMARY_JS = r"""() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const txt = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const label = (el) => {
    if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) return txt(l); }
    const wrap = el.closest('label'); if (wrap) return txt(wrap);
    return el.getAttribute('aria-label') || el.getAttribute('placeholder') || '';
  };
  return {
    title: document.title,
    headings: [...document.querySelectorAll('h1,h2,h3,h4,.page-title,.card-title,.panel-title')].filter(vis).map(txt).filter(Boolean).slice(0, 30),
    links: [...document.querySelectorAll('a[href], [routerlink], [ng-reflect-router-link]')].map((a) => ({
      text: txt(a), href: a.getAttribute('href') || a.getAttribute('routerlink') || a.getAttribute('ng-reflect-router-link') || '',
      shown: vis(a) })).filter((l) => l.text || l.href).slice(0, 300),
    menu: [...document.querySelectorAll('nav li, .sidebar li, .menu li, [role=menuitem], .nav-item, mat-list-item, .p-menuitem')]
      .map(txt).filter(Boolean).slice(0, 200),
    tables: [...document.querySelectorAll('table')].filter(vis).map((t) => ({
      columns: [...t.querySelectorAll('thead th, tr:first-child th')].map(txt).filter(Boolean).slice(0, 40),
      rows: t.querySelectorAll('tbody tr').length })).slice(0, 15),
    fields: [...document.querySelectorAll('input, select, textarea')].filter((e) => vis(e) && e.type !== 'hidden').map((e) => ({
      kind: e.tagName === 'INPUT' ? (e.type || 'text') : e.tagName.toLowerCase(),
      name: e.name || e.id || '', label: label(e),
      options: e.tagName === 'SELECT' ? e.options.length : undefined,
      maxlength: e.maxLength > 0 ? e.maxLength : undefined })).slice(0, 80),
    buttons: [...document.querySelectorAll('button, input[type=submit], input[type=button], [role=button]')].filter(vis)
      .map((b) => txt(b) || b.value || b.getAttribute('aria-label') || '').filter(Boolean).slice(0, 60),
    // what the page says to you: an error, a warning, a note (a refused login says why here)
    messages: [...document.querySelectorAll('.alert, .error, .text-danger, .invalid-feedback, [role=alert], .toast, .toast-message, mat-error, .mat-error, .swal2-popup, .modal.show')]
      .filter(vis).map(txt).filter(Boolean).slice(0, 8),
    captcha: !!document.querySelector('img[src*=captcha i], img[id*=captcha i], img[alt*=captcha i], canvas[id*=captcha i]'),
    otp: /\bOTP\b|one.?time.?password/i.test(document.body.innerText || '')
         || !!document.querySelector('input[name*=otp i], input[id*=otp i], input[placeholder*=otp i]'),
  };
}"""


def _in_app(href: str, base: str) -> str | None:
    """The page's own address (no query or fragment), or None if it isn't
    an SDMS Pro page, or reads like an action."""
    if not href or href.startswith(("javascript:", "mailto:", "tel:", "#")):
        return None
    url = urljoin(base, href)
    parts = urlsplit(url)
    if f"{parts.scheme}://{parts.netloc}" != ORIGIN or not parts.path.startswith(APP) or ACTION.search(parts.path):
        return None
    return f"{ORIGIN}{parts.path}" + (f"#{parts.fragment}" if parts.fragment.startswith("/") else "")


def summary(page) -> dict:
    s = page.evaluate(SUMMARY_JS)
    s["fields"] = [{k: v for k, v in f.items() if v is not None} for f in s["fields"]]   # (what a field doesn't have)
    s["url"] = page.url.split("?")[0]
    return s


def _settle(page) -> None:
    try:
        page.wait_for_load_state("networkidle", timeout=15000)
    except Exception:  # noqa: BLE001 - a page that keeps a connection open
        pass
    page.wait_for_timeout(SETTLE_MS)


def look(page, out: Path) -> dict:
    page.goto(LOGIN_URL, wait_until="domcontentloaded", timeout=45000)
    _settle(page)
    s = summary(page)
    page.screenshot(path=str(out / "login-page.png"), full_page=True)
    cap = page.locator("img[src*=captcha i], img[id*=captcha i], img[alt*=captcha i], canvas[id*=captcha i]").first
    if cap.count():
        cap.screenshot(path=str(out / "login-captcha.png"))
    return s


def login(page, username: str, password: str, out: Path) -> str:
    """Fill the form once and submit it. -> "" when in, else why not (it stops there)."""
    pw = page.locator("input[type=password]").first
    if not pw.count():
        return "no password field on the login page"
    users = page.locator("input:not([type=password]):not([type=hidden]):not([type=checkbox])"
                         ":not([name*=captcha i]):not([id*=captcha i]):not([placeholder*=captcha i])")
    if not users.count():
        return "no user ID field on the login page"
    users.first.fill(username)
    pw.fill(password)
    cap_img = page.locator("img[src*=captcha i], img[id*=captcha i], img[alt*=captcha i], canvas[id*=captcha i]").first
    if cap_img.count():
        field = page.locator("input[name*=captcha i], input[id*=captcha i], input[placeholder*=captcha i], "
                             "input[placeholder*=code i]").first
        if not field.count():
            return "a captcha, but no field to type it into was found"
        try:
            length = int(field.get_attribute("maxlength") or os.environ.get("SDMS_CAPTCHA_LENGTH") or 6)
        except ValueError:
            length = 6
        try:
            field.fill(solve_text_captcha(cap_img.screenshot(), length=length))
        except PortalError as exc:
            return str(exc)
    button = page.locator("button[type=submit], input[type=submit], button:has-text('Login'), "
                          "button:has-text('Log in'), button:has-text('Sign in')").first
    if button.count():
        button.click()
    else:
        pw.press("Enter")
    _settle(page)
    s = summary(page)
    if s["otp"] and "auth" in page.url:
        return "SDMS Pro asks for an OTP: that needs a person (stopped there)"
    if "/auth/login" in page.url or page.locator("input[type=password]").count():
        page.screenshot(path=str(out / "login-refused.png"))      # (the login page: no account details)
        shown = " · ".join(s["messages"][:3] or s["headings"][:2])
        return f"still on the login page after submitting{f' ({shown})' if shown else ''}"
    return ""


def explore(page, out: Path, shots: bool) -> list[dict]:
    """Open the app's pages one by one (by address only), breadth first."""
    pages, seen, queue = [], set(), [page.url]
    while queue and len(pages) < MAX_PAGES:
        url = queue.pop(0)
        if url in seen:
            continue
        seen.add(url)
        if url != page.url:
            try:
                page.goto(url, wait_until="domcontentloaded", timeout=45000)
            except Exception as exc:  # noqa: BLE001 - noted, and on to the next
                pages.append({"url": url, "error": str(exc).splitlines()[0][:200]})
                continue
            _settle(page)
        if "/auth/login" in page.url:
            pages.append({"url": url, "error": "sent back to the login page (the session ended?)"})
            break
        s = summary(page)
        if shots:
            name = f"page-{len(pages) + 1:02d}.png"
            page.screenshot(path=str(out / name), full_page=True)
            s["screenshot"] = name
        pages.append(s)
        for link in s["links"]:
            nxt = _in_app(link["href"], page.url)
            if nxt and nxt not in seen and nxt not in queue:
                queue.append(nxt)
    return pages


def _md(look_s: dict, status: str, pages: list[dict]) -> str:
    out = ["# SDMS Pro: what's there", "", f"**Login:** {status}", "", "## The login page", ""]
    out += [f"- Fields: " + ", ".join(f"{f['kind']} '{f['label'] or f['name']}'"
                                     + (f" (max {f['maxlength']})" if f.get("maxlength") else "") for f in look_s["fields"]),
            f"- Buttons: {', '.join(look_s['buttons']) or '—'}",
            f"- Captcha: {'yes' if look_s['captcha'] else 'no'} · OTP mentioned: {'yes' if look_s['otp'] else 'no'}", ""]
    for i, p in enumerate(pages, 1):
        out.append(f"## {i}. {p.get('title') or '(no title)'}")
        out.append(f"`{p['url']}`")
        if p.get("error"):
            out += [f"- ⚠ {p['error']}", ""]
            continue
        if p["headings"]:
            out.append(f"- Headings: {' · '.join(p['headings'][:10])}")
        if p["menu"]:
            out.append(f"- Menu: {' · '.join(dict.fromkeys(p['menu']))}"[:1500])
        for t in p["tables"]:
            out.append(f"- Table ({t['rows']} rows): {', '.join(t['columns']) or 'no headings'}")
        if p["fields"]:
            out.append("- Fields: " + ", ".join(f"{f['kind']} '{f['label'] or f['name']}'" for f in p["fields"])[:1200])
        if p["buttons"]:
            out.append(f"- Buttons: {', '.join(dict.fromkeys(p['buttons']))}"[:800])
        if p.get("messages"):
            out.append(f"- Messages: {' · '.join(p['messages'])}"[:600])
        if p.get("screenshot"):
            out.append(f"- Screenshot: {p['screenshot']}")
        out.append("")
    return "\n".join(out)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    mode = ap.add_mutually_exclusive_group(required=True)
    mode.add_argument("--look", action="store_true")
    mode.add_argument("--explore", action="store_true")
    args = ap.parse_args(argv)
    out = Path(os.environ.get("SDMS_OUT") or "sdms-out")
    out.mkdir(parents=True, exist_ok=True)
    username, password = os.environ.get("SDMS_USERNAME", ""), os.environ.get("SDMS_PASSWORD", "")
    if args.explore and (not username or not password):
        print("Set the SDMS_USERNAME and SDMS_PASSWORD secrets first; no login was attempted.")
        return 2
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser = pw.chromium.launch(**launch_options())
        # (no traces or stored sign-in; nothing kept but the report and the pictures asked for)
        context = browser.new_context(viewport={"width": 1440, "height": 1000}, locale="en-IN", timezone_id="Asia/Kolkata")
        page = context.new_page()
        try:
            look_s = look(page, out)
            status, pages = "not tried (--look)", []
            if args.explore:
                why = login(page, username, password, out)
                status = f"didn't get in: {why}" if why else "logged in"
                if not why:
                    pages = explore(page, out, os.environ.get("SDMS_SCREENSHOTS") == "1")
        finally:
            browser.close()
    (out / "report.json").write_text(json.dumps({"login_page": look_s, "login": status, "pages": pages}, indent=1))
    (out / "report.md").write_text(_md(look_s, status, pages))
    print(f"Login: {status}. Pages looked at: {len(pages)}.")
    return 0 if args.look or status == "logged in" else 1


if __name__ == "__main__":
    sys.exit(main())
