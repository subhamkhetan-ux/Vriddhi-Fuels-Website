"""IOCL SDMS Pro (utkarsh.indianoil.co.in/sdmspro) in a headless browser on
the India server: the tasks Muse did, without the password leaving the server.

One task per run, in a process of its own (``python -m tank_stock.sdms TASK``,
one JSON line out), with its own Chromium that closes with it; or, from the
SDMS page, ``python -m tank_stock.sdms serve``: one browser kept logged in,
a task per JSON line in, its answer as a line out, logged out after 15
minutes without a task (or at once, on a "logout" line):

  ack      TT Acknowledgement: one invoice's receipt, vehicle condition Excellent
  indents  the open indents (dashboard) and the recent indents
  status   View/Cancel Indent: the Shipment Created ones, each one's TT from Details
  cancel   Recent indents: an Order Not Executed indent's Cancel, reason "vehicle
           combination or capacity", Cancel; checked in the indents after
  check    before placing: the indents already open for that day (read only)
  place    Create Indent: product, KL, delivery date, transporter box; Submit; its SO
  train    read only: a picture and a summary of every page, to fit this to them

Rules (Muse's playbook and training pack):
- Login: wait for the username box, work out the sum, wait 15-30 s for the
  page's own security check (never press Refresh), sign in once, check the
  dashboard shows our SAP code. A blank page, a JSON error or a timeout:
  a picture, a fresh browser, one more try. A refused login is never retried.
- Log out at the end, always (one session only); a kept session at its end.
  A kept session is checked on the dashboard before each task, else logged
  out and logged in afresh; anything going wrong in a task ends it.
- Writes (Acknowledge, Submit) go once: the state latch (sdms-state.json)
  says "pending" before the press and "done"/"failed" after checking; a
  latch already there means never press again for it, only look.
- Before a write, everything is checked on the screen (invoice, TT,
  shortage 0; product, KL, date, transporter box, "Added products"); anything
  not as expected stops it before the press, and says what it saw.
- Read-only tasks press no button that could change anything, and dismiss
  any "are you sure?" that shows.
"""
from __future__ import annotations

import argparse
import io
import json
import operator
import os
import re
import select
import sys
import time
import zipfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ORIGIN = "https://utkarsh.indianoil.co.in"
LOGIN_URL = ORIGIN + "/sdmspro/auth/login"
RECEIPT_ACK = ORIGIN + "/sdmspro/indent/receipt-ack"
RECENT = ORIGIN + "/sdmspro/indent/recent-indents"
WAIT_MS = 30000
DASHBOARD_MS = 60000
KEEP_S = 15 * 60                     # serve: a kept session's life after its last task
CHECK_MIN_S = float(os.environ.get("SDMS_CHECK_MIN_S", "15"))    # the page's own security check
CHECK_MAX_S = float(os.environ.get("SDMS_CHECK_MAX_S", "30"))
SUM = re.compile(r"(\d{1,4})\s*([+\-x×*])\s*(\d{1,4})\s*=\s*\?")
OPS = {"+": operator.add, "-": operator.sub, "x": operator.mul, "×": operator.mul, "*": operator.mul}
ACKED = re.compile(r"acknowledg(ed|ement (is )?(done|successful|submitted|received))|already acknowledg|success", re.I)
NOT_ACKED = re.compile(r"not\s+(yet\s+)?acknowledg|pending|fail|error|invalid|unable", re.I)
VEHICLE = re.compile(r"\b([A-Z]{2}\s?-?\d{1,2}\s?-?[A-Z]{0,3}\s?-?\d{4})\b")
SO_NO = re.compile(r"\b(0?9\d{8,9})\b")
MESSAGES = (".swal2-popup, .swal2-html-container, .modal.show, [role=dialog], [role=alert], .alert, .toast, "
            ".toast-message, .snackbar, mat-snack-bar-container, .error, .text-danger")
PRODUCTS = {"HS": "BULK-HSD", "XG": "BULK-HSD", "MS": "BULK-MS"}
CANCEL_REASON = re.compile(r"vehicle\s*(combination|capacity)|combination\s*(or|/)\s*capacity", re.I)


class SdmsError(Exception):
    """What stopped it, in a line for Telegram / the page."""


class Retry(SdmsError):
    """A blank page, a JSON error, a timeout: worth one more try in a fresh browser."""


# ---- small things ---------------------------------------------------------------------
def _norm(s: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", (s or "").upper())


def _clean(s: str) -> str:
    return re.sub(r"\s+", " ", s or "").strip()


def seen(loc):
    """Only the matches on screen (a hidden copy in a closed menu never shows)."""
    try:
        return loc.filter(visible=True)
    except TypeError:                                       # (Playwright before 1.51)
        return loc.and_(loc.page.locator(":visible"))


def sap_code(user: str) -> str:
    """The SAP code in an SDMS Pro username: "0000338821_01" -> "338821"."""
    m = re.match(r"0*(\d+)", user.strip())
    return m.group(1) if m else user.strip()


def answer_sum(text: str) -> str:
    """SDMS Pro's security question ("34 + 50 = ?") answered."""
    m = SUM.search(text or "")
    if not m:
        raise SdmsError("SDMS Pro's security question wasn't a sum it could read")
    return str(OPS[m.group(2)](int(m.group(1)), int(m.group(3))))


def parse_day(text: str) -> date | None:
    for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%Y-%m-%d", "%d/%m/%y"):
        try:
            return datetime.strptime((text or "").strip(), fmt).date()
        except ValueError:
            continue
    return None


IST = timezone(timedelta(hours=5, minutes=30))


def today() -> date:
    """Today in India (the server's clock may be UTC)."""
    return datetime.now(IST).date()


def shortage_values(columns: list[str], rows: list[list[str]]) -> list[float] | None:
    """The figures under a "shortage" column (None: no such column)."""
    idx = [i for i, c in enumerate(columns) if re.search(r"short", c, re.I)]
    if not idx:
        return None
    out = []
    for r in rows:
        for i in idx:
            if i < len(r):
                m = re.search(r"-?\d+(\.\d+)?", r[i].replace(",", ""))
                out.append(float(m.group()) if m else 0.0)
    return out


# ---- state latch -------------------------------------------------------------------
class Latch:
    """sdms-state.json: {"invoice_ack": {inv: {...}}, "indent_so": {req: {...}}}."""

    def __init__(self, path: Path | None):
        self.path = path

    def read(self) -> dict:
        try:
            return json.loads(self.path.read_text()) if self.path else {}
        except (OSError, ValueError):
            return {}

    def get(self, kind: str, key: str) -> dict | None:
        return (self.read().get(kind) or {}).get(key)

    def set(self, kind: str, key: str, status: str, **info) -> None:
        if not self.path:
            return
        d = self.read()
        d.setdefault(kind, {})[key] = {"status": status,
                                       "at": datetime.now().astimezone().isoformat(timespec="seconds"), **info}
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, indent=1))
        os.chmod(tmp, 0o600)
        tmp.replace(self.path)


# ---- the browser side ----------------------------------------------------------------
class Run:
    """One task's browser: pictures, messages, the dialog rule, logout."""

    def __init__(self, page, out: Path | None):
        self.page, self.out = page, out
        self.dialogs: list[str] = []
        self.accept = False            # only while a write is being pressed
        self.shots: list[str] = []
        page.on("dialog", self._dialog)

    def _dialog(self, d) -> None:
        self.dialogs.append(_clean(d.message))
        try:
            (d.accept if self.accept else d.dismiss)()
        except Exception:  # noqa: BLE001
            pass

    def shot(self, name: str) -> None:
        if not self.out:
            return
        try:
            self.page.screenshot(path=str(self.out / f"{name}.png"), full_page=True)
            self.shots.append(name)
        except Exception:  # noqa: BLE001 - a picture is a nice-to-have
            pass

    def shown(self) -> list[str]:
        out = []
        for el in self.page.locator(MESSAGES).all():
            try:
                if el.is_visible():
                    t = _clean(el.inner_text())
                    if t and t not in out:
                        out.append(t[:300])
            except Exception:  # noqa: BLE001
                pass
        return out

    def settle(self, ms: int = 1500) -> None:
        try:
            self.page.wait_for_load_state("networkidle", timeout=10000)
        except Exception:  # noqa: BLE001
            pass
        self.page.wait_for_timeout(ms)
        self.health()

    def health(self) -> None:
        """A blank page or a JSON error instead of SDMS Pro."""
        try:
            body = self.page.locator("body").inner_text(timeout=5000).strip()
        except Exception:  # noqa: BLE001
            body = ""
        if not body and not self.page.locator("input, button, table, img").count():
            self.shot("error-blank")
            raise Retry("SDMS Pro showed a blank page")
        if body[:1] in "{[" and re.search(r'"(status|error|message)"', body[:400]):
            self.shot("error-json")
            raise Retry(f"SDMS Pro answered with an error ({body[:120]})")

    def close_popups(self) -> None:
        for sel in (".swal2-confirm", ".swal2-close", ".modal.show .close", ".modal.show .btn-close",
                    ".modal.show button[aria-label*=close i]", "[role=dialog] button[aria-label*=close i]"):
            try:
                b = self.page.locator(sel).first
                if b.count() and b.is_visible():
                    txt = _clean(b.inner_text())
                    if re.search(r"cancel indent|delete|yes", txt, re.I):
                        continue                        # (never a "yes" by closing a popup)
                    b.click()
                    self.page.wait_for_timeout(400)
            except Exception:  # noqa: BLE001
                pass
        try:
            self.page.keyboard.press("Escape")
        except Exception:  # noqa: BLE001
            pass

    def on_screen(self, *texts: str) -> bool:
        """Every one of these words on the screen now (case and line breaks aside)."""
        try:
            shown = re.sub(r"\s+", " ", self.page.locator("body").inner_text(timeout=5000)).upper()
        except Exception:  # noqa: BLE001
            return False
        return all(t.upper() in shown for t in texts)

    # ---- login / logout ----
    def login(self, user: str, password: str) -> None:
        page = self.page
        try:
            page.goto(LOGIN_URL, wait_until="domcontentloaded", timeout=45000)
            pw = page.locator("input[type=password]").first
            pw.wait_for(state="visible", timeout=WAIT_MS)
        except SdmsError:
            raise
        except Exception:  # noqa: BLE001
            self.shot("error-timeout")
            raise Retry("SDMS Pro's login page didn't open") from None
        self.health()
        self.shot("01-login-loaded")
        started = time.time()
        body = page.locator("body").inner_text()
        if not SUM.search(body):
            page.wait_for_timeout(3000)
            body = page.locator("body").inner_text()
        answer_sum(body)                                    # (readable: else stop here)
        self.shot("02-math-question")
        button = page.get_by_role("button", name=re.compile(r"sign\s*in|log\s*in", re.I)).first
        # the page's own security check: at least CHECK_MIN_S, then until Sign in may be pressed
        page.wait_for_timeout(int(CHECK_MIN_S * 1000))
        while time.time() - started < CHECK_MAX_S + 15:
            try:
                if button.is_enabled():
                    break
            except Exception:  # noqa: BLE001
                pass
            page.wait_for_timeout(1000)
        body = page.locator("body").inner_text()            # (the sum as it is now)
        page.locator("input[placeholder*='SAP' i], input[name*=user i], input[id*=user i], "
                     "input[formcontrolname*=user i], input[type=text]").first.fill(user)
        pw.fill(password)
        page.locator("input[placeholder*='answer' i], input[placeholder*='math' i], input[name*=captcha i], "
                     "input[id*=captcha i], input[name*=answer i], input[formcontrolname*=captcha i]"
                     ).first.fill(answer_sum(body))
        button.click()                                      # once
        # the dashboard: the SAP code in its header (338821VRIDDHI FUELS) and its tiles, as
        # the screen shows them. (Not the first element with the words: the side menu has a
        # hidden "TT Acknowledgement" of its own, which never shows.)
        end = time.time() + DASHBOARD_MS / 1000
        while not self.on_screen(sap_code(user), "TT Acknowledgement") and time.time() < end:
            page.wait_for_timeout(1000)
        if not self.on_screen(sap_code(user), "TT Acknowledgement"):
            said = " · ".join(self.dialogs + self.shown())
            if page.locator("input[type=password]").count() and page.locator("input[type=password]").first.is_visible():
                self.shot("error-login")
                raise SdmsError(f"SDMS Pro didn't log in ({said or 'it stayed on the login page'})")
            self.health()
            self.shot("error-timeout")
            raise Retry(f"SDMS Pro's dashboard didn't show within {DASHBOARD_MS // 1000} s")
        self.settle(800)
        self.dealer = "VRIDDHI FUELS" in page.locator("body").inner_text().upper()
        self.shot("03-dashboard")

    def logout(self) -> bool:
        page = self.page
        self.accept = True                                  # ("do you want to log out?")
        try:
            self.close_popups()
            for sel in ("[title*='logout' i]", "[aria-label*='logout' i]", "[title*='log out' i]",
                        "[aria-label*='log out' i]", "[title*='sign out' i]", "a[href*='logout' i]",
                        "button:has-text('Logout')", "a:has-text('Logout')", "text=/^\\s*(log ?out|sign ?out)\\s*$/i",
                        "[class*=logout i]", ".bi-box-arrow-in-right", ".bi-box-arrow-right", ".fa-sign-out",
                        ".fa-sign-out-alt", ".fa-right-from-bracket"):
                el = page.locator(sel).first
                if el.count() and el.is_visible():
                    el.click()
                    page.wait_for_timeout(1500)
                    yes = page.locator(".swal2-confirm, .modal.show button, [role=dialog] button").filter(
                        has_text=re.compile(r"^\s*(yes|ok|logout|log out|confirm)\b", re.I))
                    if yes.count() and yes.first.is_visible():
                        yes.first.click()
                    try:
                        page.locator("input[type=password]").first.wait_for(state="visible", timeout=15000)
                        self.shot("11-logout")
                        return True
                    except Exception:  # noqa: BLE001
                        continue
        except Exception:  # noqa: BLE001
            pass
        finally:
            self.accept = False
        return False

    # ---- pages ----
    def dashboard(self) -> None:
        page = self.page
        if seen(page.get_by_text("Open Indents", exact=True)).count():
            return
        page.goto(ORIGIN + "/sdmspro", wait_until="domcontentloaded", timeout=45000)
        self.settle()
        if page.locator("input[type=password]").count() and page.locator("input[type=password]").first.is_visible():
            raise SdmsError("SDMS Pro logged us out on the way")

    def tile(self, name: str) -> None:
        self.dashboard()
        seen(self.page.get_by_text(name, exact=True)).first.click()
        self.settle()

    def go(self, url: str, ready, tile: str) -> None:
        """The page by its address, else by its dashboard tile; ready(): is it there?"""
        page = self.page
        try:
            page.goto(url, wait_until="domcontentloaded", timeout=45000)
            self.settle()
            if ready():
                return
        except Retry:
            raise
        except Exception:  # noqa: BLE001
            pass
        self.tile(tile)
        if not ready():
            raise SdmsError(f"the {tile} page didn't open as expected")

    def tables(self) -> list:
        return [t for t in self.page.locator("table").all() if t.is_visible()]


def read_table(locator) -> dict:
    cols = [_clean(c) for c in locator.locator("thead th").all_inner_texts()]
    if not cols:
        cols = [_clean(c) for c in locator.locator("tr").first.locator("th").all_inner_texts()]
    rows = []
    for tr in locator.locator("tbody tr").all():
        cells = [_clean(c) for c in tr.locator("td").all_inner_texts()]
        if any(cells):
            rows.append(cells)
    return {"columns": cols, "rows": rows}


def _set_date(field, day: date) -> str:
    """Typed into the box; -> what the box shows after."""
    try:
        kind = (field.get_attribute("type") or "text").lower()
        field.fill(day.isoformat() if kind == "date" else day.strftime("%d/%m/%Y"), timeout=5000)
        return field.input_value(timeout=3000)
    except Exception:  # noqa: BLE001
        return ""


def _date_boxes(page):
    return page.locator("input[type=date], input[placeholder*='date' i], input[name*=date i], "
                        "input[id*=date i], input[formcontrolname*=date i]")


# ---- ack ---------------------------------------------------------------------------------
def acknowledge(run: Run, latch: Latch, invoice: str, vehicle: str, own: bool, condition: str,
                invoice_day: date | None) -> dict:
    page = run.page
    prior = latch.get("invoice_ack", invoice)
    if prior and prior.get("status") == "done":
        return {"done": True, "already": True, "status": "acknowledged earlier by this server", "messages": []}
    run.go(RECEIPT_ACK, lambda: page.get_by_role("button", name=re.compile(r"^\s*fetch\s*$", re.I)).count() > 0,
           "TT Acknowledgement")
    boxes = _date_boxes(page)
    if boxes.count() >= 2:
        start = min(today() - timedelta(days=7), (invoice_day or today()) - timedelta(days=1))
        _set_date(boxes.nth(0), start)
        _set_date(boxes.nth(1), today())
    page.get_by_role("button", name=re.compile(r"^\s*fetch\s*$", re.I)).first.click()
    run.settle(2500)
    run.shot("04-receipt-ack-list")

    rows = [tr for tr in page.locator("table tbody tr").all()
            if any(_norm(c) == _norm(invoice) for c in tr.locator("td").all_inner_texts())]
    if len(rows) != 1:
        raise SdmsError(f"{'no row' if not rows else f'{len(rows)} rows'} for invoice {invoice} on the TT "
                        "Acknowledgement page (nothing was pressed)")
    row = rows[0]
    cells = [_clean(c) for c in row.locator("td").all_inner_texts()]
    shown_tt = next((c for c in cells if VEHICLE.search(c.upper()) and len(_norm(c)) <= 11), "")
    if vehicle and not any(_norm(c) == _norm(vehicle) for c in cells):
        raise SdmsError(f"invoice {invoice}'s row shows {shown_tt or 'another vehicle'}, not {vehicle} (nothing was pressed)")
    if not vehicle and not own:
        vehicle = shown_tt

    def status() -> str:
        before = len(run.dialogs)
        btn = row.get_by_role("button", name=re.compile(r"^\s*check\s*$", re.I)).first
        if not btn.count():
            return ""
        btn.click()
        run.settle(1500)
        said = " · ".join(run.dialogs[before:] + run.shown())
        run.close_popups()
        return said

    first = status()
    run.shot("06-check-ack-status")
    acked = bool(first and ACKED.search(first) and not NOT_ACKED.search(first))
    if acked:
        latch.set("invoice_ack", invoice, "done", vehicle=vehicle, note="already acknowledged")
        return {"done": True, "already": True, "status": first, "messages": [], "vehicle": vehicle}
    if prior and prior.get("status") in ("pending", "unverified"):
        latch.set("invoice_ack", invoice, "failed", vehicle=vehicle, note=f"earlier try unconfirmed; status now: {first}")
        raise SdmsError(f"an earlier try for invoice {invoice} wasn't confirmed and SDMS Pro now says "
                        f"'{first or 'nothing'}': not pressed again. Check it by hand; asking again will press it")

    # the line items: product, quantity and shortage
    items = {"columns": [], "rows": []}
    link = row.locator("a, button, [role=link], u").filter(has_text=re.compile(rf"^\s*{re.escape(invoice)}\s*$"))
    if link.count():
        try:
            link.first.click()
            run.settle(1500)
        except Exception:  # noqa: BLE001
            pass
    for t in run.tables():
        # (its heading: the nearest container whose text starts with "Line Items")
        near = t.evaluate("(t) => { let e = t.parentElement; for (let i = 0; i < 4 && e; i++, e = e.parentElement) "
                          "{ if (/line items/i.test(e.innerText.slice(0, 200))) return true; } return false; }")
        if near and t.locator("tbody tr").count():
            items = read_table(t)
    short = shortage_values(items["columns"], items["rows"])
    inputs = [i for i in row.locator("input").all() if re.search(
        r"short", " ".join(filter(None, [i.get_attribute("name"), i.get_attribute("placeholder"),
                                         i.get_attribute("id"), i.get_attribute("formcontrolname")])), re.I)]
    for i in inputs:
        v = (i.input_value() or "0").strip() or "0"
        try:
            short = (short or []) + [float(v)]
        except ValueError:
            raise SdmsError(f"invoice {invoice}'s shortage box shows '{v}' (nothing was pressed)") from None
    if short and any(abs(v) > 0 for v in short):
        raise SdmsError(f"invoice {invoice} shows a shortage ({', '.join(f'{v:g}' for v in short)}): not "
                        "acknowledged; do it by hand (nothing was pressed)")
    shortage = "0" if short is not None else "not shown"

    select = row.locator("select").first
    if not select.count():
        raise SdmsError(f"no Vehicle Condition list in invoice {invoice}'s row (nothing was pressed)")
    labels = [o.strip() for o in select.locator("option").all_inner_texts()]
    pick = next((o for o in labels if o.lower() == condition.lower()), None)
    if not pick:
        raise SdmsError(f"Vehicle Condition has no '{condition}' (it has: {', '.join(labels)}); nothing was pressed")
    select.select_option(label=pick)
    ack = row.get_by_role("button", name=re.compile(r"^\s*acknowledge\s*$", re.I)).first
    if not ack.count() or not ack.is_enabled():
        raise SdmsError(f"invoice {invoice}'s Acknowledge button isn't there to press (acknowledged already?)")

    # ---- the press: once ----
    latch.set("invoice_ack", invoice, "pending", vehicle=vehicle)
    before = len(run.dialogs)
    run.accept = True
    try:
        ack.click()
        run.settle(2000)
        said = run.dialogs[before:] + run.shown()
        question = " · ".join(run.shown())
        confirm = page.locator(".swal2-confirm, .modal.show button, [role=dialog] button").filter(
            has_text=re.compile(r"^\s*(yes|ok|confirm|submit|acknowledge)\b", re.I))
        if (re.search(r"sure|confirm|proceed|\?", question, re.I) and not ACKED.search(question)
                and confirm.count() and confirm.first.is_visible()):
            confirm.first.click()
            run.settle(2000)
            said += [m for m in run.dialogs[before:] + run.shown() if m not in said]
    finally:
        run.accept = False
    run.shot("05-ack-success")
    run.close_popups()
    after = status()
    text = " · ".join(said + ([after] if after else []))
    done = bool(ACKED.search(text)) and not NOT_ACKED.search(" · ".join(said))
    latch.set("invoice_ack", invoice, "done" if done else "unverified", vehicle=vehicle, said=text[:300])
    return {"done": done, "already": False, "status": after, "messages": said, "vehicle": vehicle,
            "shortage": shortage, "items": items}


# ---- indents -----------------------------------------------------------------------------
def open_indents(run: Run) -> dict:
    page = run.page
    run.tile("Open Indents")
    run.shot("07-open-indents")
    tables = run.tables()
    said = " · ".join(run.shown())
    if tables:
        opened = read_table(tables[-1])
    elif re.search(r"no (open )?indent|no record|no data", said, re.I):
        opened = {"columns": [], "rows": [], "note": said}
    else:
        raise SdmsError(f"the Open Indents table didn't show{f' ({said})' if said else ''}")
    run.close_popups()
    recent = {"columns": [], "rows": []}
    try:
        page.goto(RECENT, wait_until="domcontentloaded", timeout=45000)
        run.settle(2000)
        run.shot("07b-recent-indents")
        t = run.tables()
        if t:
            recent = read_table(t[-1])
            try:
                recent_tts(run, t[-1], recent)
            except Retry:
                raise
            except Exception:  # noqa: BLE001 - the table without its TTs
                pass
            keep = [i for i, c in enumerate(recent["columns"]) if not re.fullmatch(r"actions?", c.strip(), re.I)]
            recent = {"columns": [recent["columns"][i] for i in keep],          # (its icons: no words)
                      "rows": [[r[i] for i in keep if i < len(r)] for r in recent["rows"]]}
    except Retry:
        raise
    except Exception as exc:  # noqa: BLE001 - the open ones are what matters
        recent = {"columns": [], "rows": [], "note": f"recent indents didn't open ({type(exc).__name__})"}
    return {"open": opened, "recent": recent}


def cancel_indent(run: Run, latch: Latch, so: str) -> dict:
    """Recent indents: an Order Not Executed indent's Cancel, reason "vehicle combination or
    capacity", Cancel. Once per SO (the latch); anything unexpected stops it before the press."""
    page = run.page
    done = latch.get("indent_cancel", so)
    if done and done.get("status") == "done":
        return {"so": so, "done": True, "already": True, **open_indents(run)}
    if done:
        raise SdmsError(f"cancelling SO {so} was tried once already ({done.get('status')}): not again. Check it in SDMS Pro")
    run.close_popups()
    page.goto(RECENT, wait_until="domcontentloaded", timeout=45000)
    run.settle(2000)
    tables = run.tables()
    if not tables:
        raise SdmsError("the recent indents didn't show")
    table = tables[-1]
    data = read_table(table)
    soi, si = _so_col(data["columns"]), _status_col(data["columns"])
    trs = [tr for tr in table.locator("tbody tr").all() if any(_clean(c) for c in tr.locator("td").all_inner_texts())]
    hit = [(tr, row) for tr, row in zip(trs, data["rows"]) if soi < len(row) and _same_so(row[soi], so)]
    if len(hit) != 1:
        raise SdmsError(f"SO {so} is {'not' if not hit else 'more than once'} in the recent indents: not cancelled")
    tr, row = hit[0]
    status = row[si] if si is not None and si < len(row) else " ".join(row)
    if not re.search(r"not\s*executed", status, re.I):
        raise SdmsError(f"SO {so} is \u201c{status}\u201d, not Order Not Executed: not cancelled")
    tr.scroll_into_view_if_needed()
    run.shot("c1-recent-row")
    btn = row_action(tr, CANCEL_WORDS, DETAILS_WORDS)
    if not btn:
        raise SdmsError(f"no Cancel on SO {so}'s row in the recent indents: not cancelled")
    btn.click()
    run.settle(1200)
    box = page.locator(".modal.show, [role=dialog], .swal2-popup, mat-dialog-container, .cdk-overlay-pane").last
    if not (box.count() and box.is_visible()):
        raise SdmsError("the cancel box didn't open: not cancelled")
    # the reason: a list, a choice to tick, or a drop-down of its own
    reason = ""
    for sel in box.locator("select").all():
        opts = [o.strip() for o in sel.locator("option").all_inner_texts()]
        hit_o = next((o for o in opts if CANCEL_REASON.search(o)), None)
        if hit_o and sel.is_visible():
            sel.select_option(label=hit_o)
            reason = hit_o
            break
    if not reason:
        choice = box.locator("label, mat-radio-button, .form-check, [role=radio], li").filter(has_text=CANCEL_REASON)
        if choice.count() and choice.first.is_visible():
            choice.first.click()
            reason = _clean(choice.first.inner_text())
    if not reason:
        dd = box.locator("mat-select, ng-select, [role=combobox], .dropdown-toggle").first
        if dd.count() and dd.is_visible():
            dd.click()
            page.wait_for_timeout(600)
            opt = page.locator("[role=option], mat-option, .ng-option, .dropdown-item").filter(has_text=CANCEL_REASON)
            if opt.count() and opt.first.is_visible():
                reason = _clean(opt.first.inner_text())
                opt.first.click()
    run.settle(600)
    run.shot("c2-cancel-reason")
    if not reason:
        said = _clean(box.inner_text())[:200]
        run.close_popups()
        raise SdmsError(f"the reason \u201cvehicle combination or capacity\u201d isn't in the cancel box ({said}): not cancelled")
    # its button: "Cancel indent", else Submit / Confirm / Yes, else Cancel (never Close / Back / No)
    buttons = box.locator("button, [role=button], input[type=submit]")
    press = None
    for want in (r"^\s*cancel\s*indent\s*$", r"^\s*(submit|confirm|yes|proceed|ok)\s*$", r"^\s*cancel\s*$"):
        b = buttons.filter(has_text=re.compile(want, re.I))
        if b.count() and b.first.is_visible():
            press = b.first
            break
    if not press:
        run.close_popups()
        raise SdmsError("no Cancel button in the cancel box: not cancelled")
    latch.set("indent_cancel", so, "pending", reason=reason)
    before = len(run.dialogs)
    run.accept = True                                       # (its own "are you sure?")
    try:
        press.click()
        run.settle(2000)
        for _ in range(2):
            yes = page.locator(".swal2-confirm, .modal.show button, [role=dialog] button").filter(
                has_text=re.compile(r"^\s*(yes|confirm|ok|proceed)\b", re.I))
            ask = " · ".join(run.shown())
            if not (yes.count() and yes.first.is_visible()) or not re.search(r"sure|confirm|proceed|\?", ask, re.I):
                break
            yes.first.click()
            run.settle(2000)
    finally:
        run.accept = False
    said = run.dialogs[before:] + run.shown()
    run.shot("c3-cancel-result")
    run.close_popups()
    got = open_indents(run)
    after = next((r for r in got["recent"].get("rows") or [] if soi < len(r) and _same_so(r[soi], so)), None)
    after_status = (after[si] if after and si is not None and si < len(after) else "") if after else ""
    still_open = any(_same_so(r[_so_col(got["open"].get("columns") or [])], so)
                     for r in got["open"].get("rows") or [] if r)
    ok = bool(re.search(r"cancel", after_status, re.I)) or (not still_open and not re.search(r"not\s*executed", after_status, re.I))
    latch.set("indent_cancel", so, "done" if ok else "unverified", reason=reason, said=" · ".join(said)[:300])
    return {"so": so, "done": ok, "already": False, "reason": reason, "status": after_status, "messages": said, **got}


def same_day(table: dict, day: date) -> list[list[str]]:
    """Rows of an indents table with a delivery (else any) date of that day."""
    cols = [c.lower() for c in table.get("columns") or []]
    di = next((i for i, c in enumerate(cols) if "deliv" in c), None)
    out = []
    for r in table.get("rows") or []:
        cells = [r[di]] if di is not None and di < len(r) else r
        if any(parse_day(c) == day for c in cells):
            out.append(r)
    return out


def details_tt(run: Run, button, shot: str | None = None) -> tuple[str, dict]:
    """A row's Details (read only): -> (its TT, the label: value pairs it shows); closed after."""
    page = run.page
    url = page.url
    button.click()
    run.settle(1500)
    if shot:
        run.shot(shot)
    box = page.locator(".modal.show, [role=dialog], .swal2-popup").last
    text = box.inner_text() if box.count() and box.is_visible() else page.locator("body").inner_text()
    pairs = {}
    for line in text.splitlines():
        m = re.match(r"\s*([A-Za-z][A-Za-z ./#()-]{1,40}?)\s*[:\-–]\s*(.+?)\s*$", line)
        if m and len(pairs) < 30:
            pairs[_clean(m.group(1))] = _clean(m.group(2))[:80]
    tt = next((v for k, v in pairs.items() if re.search(r"\b(tt|truck|vehicle|lorry|tanker)\b", k, re.I)
               and VEHICLE.search(v.upper())), "")
    if not tt:
        m = VEHICLE.search(text.upper())
        tt = m.group(1) if m else ""
    if page.url != url:
        page.go_back()
        run.settle(1500)
    else:
        run.close_popups()
    return _clean(tt), pairs


# A row's action (Details, Cancel): a button, link or icon by its words, title or class
ACTION_JS = """(tr, [want, avoid]) => {
  const els = [...tr.querySelectorAll('button, a, [role=button], i, svg, img, span')];
  const words = (e) => [e.innerText || '', e.getAttribute('title') || '', e.getAttribute('aria-label') || '',
                        e.getAttribute('mattooltip') || '', e.getAttribute('ngbtooltip') || '', e.getAttribute('data-bs-original-title') || '',
                        e.getAttribute('class') || '', e.getAttribute('alt') || ''].join(' ');
  const w = new RegExp(want, 'i'), a = new RegExp(avoid, 'i');
  return els.findIndex((e) => w.test(words(e)) && !a.test(words(e)) && e.getBoundingClientRect().width > 0);
}"""
ACTION_EL = "button, a, [role=button], i, svg, img, span"
DETAILS_WORDS = r"detail|\bfa-eye\b|\bbi-eye\b|visibility|\bview\b|\binfo\b"
CANCEL_WORDS = r"cancel|trash|delete|\bfa-(times|ban|close)\b|\bbi-x\b"


def row_action(tr, want: str, avoid: str = "$^"):
    """The row's action matching want (a regex), or None."""
    i = tr.evaluate(ACTION_JS, [want, avoid])
    return tr.locator(ACTION_EL).nth(i) if i >= 0 else None


def _so_col(columns: list[str]) -> int:
    cols = [c.lower() for c in columns]
    return next((i for i, c in enumerate(cols) if re.search(r"sap order|so n|order no", c)), 0)


def _status_col(columns: list[str]) -> int | None:
    cols = [c.lower() for c in columns]
    return next((i for i, c in enumerate(cols) if "execution status" in c),
                next((i for i, c in enumerate(cols) if "status" in c), None))


def _same_so(a: str, b: str) -> bool:
    a, b = re.sub(r"\D", "", a or ""), re.sub(r"\D", "", b or "")
    return bool(a) and a.lstrip("0") == b.lstrip("0")


def recent_tts(run: Run, table, data: dict, limit: int = 10) -> None:
    """The Shipment Created rows of recent indents: each one's TT from its Details, as a TT column."""
    si = _status_col(data["columns"])
    if si is None:
        return
    trs = [tr for tr in table.locator("tbody tr").all() if any(_clean(c) for c in tr.locator("td").all_inner_texts())]
    tts, n = {}, 0
    for i, (tr, row) in enumerate(zip(trs, data["rows"])):
        if si >= len(row) or not re.search(r"shipment\s*created", row[si], re.I) or n >= limit:
            continue
        n += 1
        btn = row_action(tr, DETAILS_WORDS, CANCEL_WORDS)
        if not btn:
            continue
        try:
            tts[i] = details_tt(run, btn, "07c-recent-details-tt" if n == 1 else None)[0]
        except Retry:
            raise
        except Exception:  # noqa: BLE001 - its TT stays blank, never a guess
            run.close_popups()
    if tts:
        data["columns"] = [*data["columns"], "TT"]
        data["rows"] = [[*r, tts.get(i, "")] for i, r in enumerate(data["rows"])]


def indent_status(run: Run, limit: int = 15) -> dict:
    """View/Cancel Indent: Shipment Created ones, each one's TT from Details (never Cancel)."""
    page = run.page
    run.tile("View/Cancel Indent")
    picked = False
    for sel in page.locator("select").all():
        opts = [o.strip() for o in sel.locator("option").all_inner_texts()]
        hit = next((o for o in opts if re.fullmatch(r"shipment\s*created", o, re.I)), None)
        if hit and sel.is_visible():
            sel.select_option(label=hit)
            picked = True
            break
    if not picked:
        el = page.locator("button, a, label, [role=tab], li, span").filter(
            has_text=re.compile(r"^\s*shipment\s*created\s*$", re.I))
        if el.count() and el.first.is_visible():
            el.first.click()
            picked = True
    run.settle(1500)
    go = page.get_by_role("button", name=re.compile(r"^\s*(fetch|search|go|show|view|get)\s*$", re.I))
    if go.count() and go.first.is_visible():
        go.first.click()
        run.settle(2000)
    tables = run.tables()
    if not tables:
        said = " · ".join(run.shown())
        return {"filter": picked, "columns": [], "rows": [], "note": said or "no table on View/Cancel Indent"}
    table = tables[-1]
    data = read_table(table)
    out = []
    trs = [tr for tr in table.locator("tbody tr").all() if any(_clean(c) for c in tr.locator("td").all_inner_texts())]
    for n, tr in enumerate(trs[:limit]):
        cells = [_clean(c) for c in tr.locator("td").all_inner_texts()]
        if not picked and not re.search(r"shipment\s*created", " ".join(cells), re.I):
            continue
        item = {"cells": cells, "tt": "", "details": {}, "verified": False}
        btn = tr.locator("button, a").filter(has_text=re.compile(r"^\s*(view\s*)?details?\s*$", re.I))
        if not btn.count():
            item["note"] = "no Details button"
            out.append(item)
            continue
        try:
            tt, pairs = details_tt(run, btn.first, "08-shipment-created-details-tt" if n == 0 else None)
            item.update(tt=tt, details=pairs, verified=True)
        except Retry:
            raise
        except Exception as exc:  # noqa: BLE001 - "unverified", never "no TT"
            item["note"] = f"Details didn't open ({type(exc).__name__})"
            run.close_popups()
        out.append(item)
    return {"filter": picked, "columns": data["columns"], "indents": out}


# ---- place an indent --------------------------------------------------------------------
CHECKBOX_JS = """(boxes, words) => boxes.map((b) => {
  let e = b, t = '';
  for (let i = 0; i < 4 && e && t.length < 8; i++) { e = e.parentElement; t = e ? e.innerText.trim() : ''; }
  const lab = b.id ? document.querySelector(`label[for="${b.id}"]`) : null;
  return ((lab ? lab.innerText + ' ' : '') + t).replace(/\\s+/g, ' ').slice(0, 200);
})"""

PRODUCT_ROW_JS = """(tr, code) => {
  const bits = [...tr.querySelectorAll('*')].filter((e) => !e.children.length).map((e) => e.innerText.trim());
  return bits.includes(code);
}"""

PLUS_JS = """(tr) => {
  const els = [...tr.querySelectorAll('button, a, i, span, svg, [role=button]')];
  const words = (e) => [e.innerText || '', e.getAttribute('class') || '', e.getAttribute('title') || '',
                        e.getAttribute('aria-label') || ''].join(' ');
  const i = els.findIndex((e) => (e.innerText || '').trim() === '+' || /\\b(plus|add)\\b|fa-plus|bi-plus/i.test(words(e)));
  if (i < 0) return -1;
  if (/times|close|remove|delete|cross|xmark|bi-x\\b/i.test(words(els[i]))) return -1;
  return i;
}"""


def place_indent(run: Run, latch: Latch, req: str, product: str, kl: float, day: date, transport: bool) -> dict:
    page = run.page
    if latch.get("indent_so", req):
        raise SdmsError(f"this indent request ({req}) was already sent once: not again. Check recent indents")
    product = product.upper()
    if product not in PRODUCTS:
        raise SdmsError(f"unknown product {product} (HS, XG or MS)")
    run.tile("Create Indent")
    boxes = _date_boxes(page)
    if not boxes.count():
        raise SdmsError("no Delivery date box on Create Indent (nothing was submitted)")
    shows = _set_date(boxes.first, day)
    if parse_day(shows) != day:
        raise SdmsError(f"the Delivery date box shows '{shows}', not {day:%d/%m/%Y} (nothing was submitted)")

    checks = page.locator("input[type=checkbox]")
    texts = checks.evaluate_all(CHECKBOX_JS, None) if checks.count() else []
    split = [i for i, t in enumerate(texts) if re.search(r"split\s*load", t, re.I)]
    trans = [i for i, t in enumerate(texts) if re.search(r"transporter", t, re.I)]
    if len(trans) != 1:
        raise SdmsError(f"couldn't tell which box is the transporter one ({len(trans)} found; nothing was submitted)")
    for i in split:
        if checks.nth(i).is_checked():
            checks.nth(i).uncheck()
    box = checks.nth(trans[0])
    if box.is_checked() != transport:
        box.check() if transport else box.uncheck()
    if box.is_checked() != transport or any(checks.nth(i).is_checked() for i in split):
        raise SdmsError("the transporter / Split Load boxes didn't take (nothing was submitted)")

    rows = [tr for tr in page.locator("tr").all()
            if PRODUCTS[product] in tr.inner_text().upper().replace("\n", "").replace(" ", "")
            and tr.evaluate(PRODUCT_ROW_JS, product)]
    if len(rows) != 1:
        raise SdmsError(f"{len(rows)} rows for {PRODUCTS[product]} {product} on Create Indent (nothing was submitted)")
    row = rows[0]
    qty = row.locator("input").first
    qty.fill(f"{kl:g}")
    plus = row.evaluate(PLUS_JS)
    if plus < 0:
        raise SdmsError(f"no + to add {product} (nothing was submitted)")
    plus_el = row.locator("button, a, i, span, svg, [role=button]").nth(plus)
    try:
        plus_el.click(timeout=4000)
    except Exception:  # noqa: BLE001 - an icon with no size of its own: its click handler directly
        plus_el.dispatch_event("click")
    run.settle(1200)
    body = page.locator("body").inner_text()
    added = body[body.lower().rfind("added products"):] if "added products" in body.lower() else ""
    total = re.search(r"total\s*:\s*(\d+)", added, re.I)
    qty_shown = re.search(r"quantity\s*:\s*([\d.]+)\s*kl", added, re.I)
    if not (total and total.group(1) == "1" and re.search(rf"\b{product}\b", added)
            and qty_shown and float(qty_shown.group(1)) == float(kl)):
        run.shot("error-added-products")
        raise SdmsError(f"'Added products' doesn't show just {product} {kl:g} KL ({_clean(added)[:160]}); "
                        "nothing was submitted")
    run.shot("09-place-indent-confirm")
    submit = page.get_by_role("button", name=re.compile(r"^\s*submit\s*$", re.I))
    if submit.count() != 1:
        raise SdmsError(f"{submit.count()} Submit buttons (nothing was submitted)")

    # ---- the press: once ----
    latch.set("indent_so", req, "pending", product=product, kl=kl, day=day.isoformat(), transport=transport)
    before = len(run.dialogs)
    run.accept = True
    try:
        submit.first.click()
        run.settle(2500)
        for _ in range(2):                     # its own "are you sure?" / confirm screen
            ask = " · ".join(run.shown())
            yes = page.locator(".swal2-confirm, .modal.show button, [role=dialog] button, button").filter(
                has_text=re.compile(r"^\s*(yes|confirm|ok|proceed)\s*$", re.I))
            if SO_NO.search(ask) or not (yes.count() and yes.first.is_visible()):
                break
            if not re.search(r"sure|confirm|proceed|\?|review", ask + " " + page.locator("body").inner_text()[:2000], re.I):
                break
            yes.first.click()
            run.settle(2500)
    finally:
        run.accept = False
    said = run.dialogs[before:] + run.shown()
    run.shot("09b-place-indent-result")
    text = " · ".join(said) + " " + page.locator("body").inner_text()[:3000]
    so = next((m.group(1) for m in SO_NO.finditer(" · ".join(said))), "") or next(
        (m.group(1) for m in re.finditer(r"(?:SO|order|indent)[^\d]{0,30}(0?9\d{8,9})", text, re.I)), "")
    run.close_popups()
    seen = False
    try:
        page.goto(RECENT, wait_until="domcontentloaded", timeout=45000)
        run.settle(2000)
        recent_text = json.dumps([read_table(t)["rows"] for t in run.tables()])
        seen = bool(so) and so.lstrip("0") in recent_text
    except Exception:  # noqa: BLE001
        pass
    status = "done" if so and seen else "unverified"
    latch.set("indent_so", req, status, so=so, product=product, kl=kl, day=day.isoformat(), transport=transport,
              said=" · ".join(said)[:300])
    return {"so": so, "verified": seen, "messages": said}


# ---- training run (read only) ---------------------------------------------------------------
SUMMARY_JS = """() => {
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  const t = (e) => (e.innerText || e.value || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
  const attrs = (e) => Object.fromEntries(['type', 'name', 'id', 'placeholder', 'formcontrolname', 'title',
    'aria-label', 'class', 'href'].map((a) => [a, e.getAttribute(a)]).filter(([, v]) => v).map(([a, v]) => [a, v.slice(0, 80)]));
  return {
    url: location.pathname, title: document.title,
    headings: [...document.querySelectorAll('h1,h2,h3,h4,h5,.card-title,.modal-title')].filter(vis).map(t).filter(Boolean).slice(0, 30),
    buttons: [...document.querySelectorAll('button,[role=button],input[type=submit],a.btn')].filter(vis)
      .map((e) => ({text: t(e), ...attrs(e)})).slice(0, 60),
    inputs: [...document.querySelectorAll('input,select,textarea')].filter(vis).map((e) => ({tag: e.tagName.toLowerCase(), ...attrs(e),
      options: e.tagName === 'SELECT' ? [...e.options].map((o) => o.text.trim()).slice(0, 20) : undefined})).slice(0, 60),
    tables: [...document.querySelectorAll('table')].filter(vis).map((x) => ({
      columns: [...x.querySelectorAll('thead th')].map(t), rows: x.querySelectorAll('tbody tr').length})),
    links: [...document.querySelectorAll('a,[routerlink]')].filter(vis).map((e) => ({text: t(e), ...attrs(e)})).slice(0, 60),
    icons: [...document.querySelectorAll('header i, header svg, nav i, .navbar i')].map((e) => ({...attrs(e),
      parent: e.parentElement ? attrs(e.parentElement) : {}})).slice(0, 30),
  };
}"""


def train(run: Run) -> dict:
    """Every page the tasks use, read only: a picture and a summary of each."""
    page, report = run.page, {}

    def note(name):
        try:
            report[name] = page.evaluate(SUMMARY_JS)
        except Exception as exc:  # noqa: BLE001
            report[name] = {"error": type(exc).__name__}
    note("03-dashboard")
    steps = [
        ("04-receipt-ack-list", lambda: (run.go(RECEIPT_ACK, lambda: page.get_by_role(
            "button", name=re.compile(r"^\s*fetch\s*$", re.I)).count() > 0, "TT Acknowledgement"),
            page.get_by_role("button", name=re.compile(r"^\s*fetch\s*$", re.I)).first.click(), run.settle(2500))),
        ("07-open-indents", lambda: run.tile("Open Indents")),
        ("07b-recent-indents", lambda: (run.close_popups(), page.goto(RECENT, wait_until="domcontentloaded"), run.settle(2000))),
        ("08-view-cancel-indent", lambda: run.tile("View/Cancel Indent")),
        ("09-create-indent", lambda: run.tile("Create Indent")),
    ]
    for name, step in steps:
        try:
            step()
            run.settle(1000)
        except Retry:
            raise
        except Exception as exc:  # noqa: BLE001 - the next page all the same
            report[name] = {"error": f"{type(exc).__name__}: {str(exc).splitlines()[0][:150] if str(exc) else ''}"}
            run.shot(name + "-error")
            continue
        run.shot(name)
        note(name)
    return {"pages": report}


# ---- in a process of its own ------------------------------------------------------------------
def _browser(p):
    exe = os.environ.get("SDMS_CHROMIUM") or None             # (tests: a Chromium of their own)
    return p.chromium.launch(executable_path=exe, args=["--no-sandbox", "--disable-dev-shm-usage"])


def _do(run: Run, args, latch: Latch, out: Path) -> dict:
    t = args.task
    if t == "ack":
        return acknowledge(run, latch, args.invoice, args.vehicle, args.own, args.condition, parse_day(args.date))
    if t == "indents":
        return open_indents(run)
    if t == "check":
        day = parse_day(args.date)
        got = open_indents(run)
        return {**got, "same_day": same_day(got["open"], day) + [r for r in same_day(got["recent"], day)
                                                                 if r not in same_day(got["open"], day)]}
    if t == "status":
        return indent_status(run)
    if t == "place":
        return place_indent(run, latch, args.req, args.product, float(args.kl), parse_day(args.date), args.transport)
    if t == "train":
        return train(run)
    if t == "cancel":
        return cancel_indent(run, latch, args.so)
    raise SdmsError(f"unknown task {t}")


class Session:
    """The logged-in SDMS Pro browser: one task's, or (serve) kept between tasks."""

    def __init__(self, open_page, user: str, password: str):
        self.open_page = open_page             # () -> (page, close): a fresh browser tab
        self.user, self.password = user, password
        self.run: Run | None = None
        self._close = None

    def open(self, out: Path | None) -> Run:
        """A Run on the dashboard, logged in: the kept one if SDMS Pro still has it."""
        run = self.run
        if run:
            run.out, run.shots, run.dialogs = out, [], []
            try:
                run.page.goto(ORIGIN + "/sdmspro", wait_until="domcontentloaded", timeout=45000)
                run.settle(800)
                if run.on_screen(sap_code(self.user), "TT Acknowledgement"):
                    run.shot("03-dashboard")
                    run.kept = True
                    return run
            except Exception:  # noqa: BLE001 - not there any more: log in afresh
                pass
            self.close()
        page, self._close = self.open_page()
        page.set_default_timeout(WAIT_MS)
        self.run = Run(page, out)
        self.run.kept = False
        try:
            self.run.login(self.user, self.password)
        except BaseException:
            self.close(logout=False)
            raise
        return self.run

    def close(self, logout: bool = True) -> bool:
        """Logs out (if logged in) and closes the tab: did SDMS Pro confirm the logout?"""
        run, close = self.run, self._close
        self.run = self._close = None
        done = False
        if run and logout:
            done = run.logout()
        if run:
            try:
                run.page.remove_listener("dialog", run._dialog)
            except Exception:  # noqa: BLE001
                pass
        if close:
            try:
                close()
            except Exception:  # noqa: BLE001
                pass
        return done


def _attempt(sess: Session, args, latch: Latch, out: Path | None, started: float) -> dict:
    """One task in the session: a blank page / timeout gets one more try, in a fresh tab."""
    for attempt in (1, 2):
        try:
            run = sess.open(out)
            res = _do(run, args, latch, out or Path("."))
            res["dealer_seen"] = getattr(run, "dealer", False)
            res["was_logged_in"] = run.kept
            res["shots"] = run.shots
            return {"ok": True, **res}
        except Retry as exc:
            sess.close()
            # a write that got as far as its press is never tried again
            pressed = args.task in ("ack", "place", "cancel") and (
                (latch.get("invoice_ack", args.invoice) or {}).get("status") == "pending" if args.task == "ack"
                else bool(latch.get("indent_cancel", args.so)) if args.task == "cancel"
                else bool(latch.get("indent_so", args.req)))
            if attempt == 2 or pressed or time.time() - started > 150:
                raise SdmsError(f"{exc} (tried {attempt}x)") from None
        except BaseException:
            sess.close()
            raise
    raise SdmsError("it stopped")


def _login() -> tuple[str, str]:
    home = Path(os.environ.get("SDMS_HOME") or ".")
    try:
        cred = json.loads((home / "sdms-login.json").read_text())
        return str(cred["user"]), str(cred["password"])
    except (OSError, ValueError, KeyError):
        raise SdmsError("the SDMS Pro login isn't saved on the server (run infra/fueltrans/sdms-login.sh)") from None


def _tabs(browser):
    def open_page():
        ctx = browser.new_context(viewport={"width": 1366, "height": 900}, locale="en-IN",
                                  timezone_id="Asia/Kolkata", accept_downloads=True)
        return ctx.new_page(), ctx.close
    return open_page


def _task(args, sess: Session | None = None) -> dict:
    """The task, in the kept session (left logged in) or in a browser of its own (logged out)."""
    home = Path(os.environ.get("SDMS_HOME") or ".")
    out = Path(args.out) if args.out else None
    if out:
        out.mkdir(parents=True, exist_ok=True)
    latch = Latch(home / "sdms-state.json")
    started = time.time()
    if sess:
        res = _attempt(sess, args, latch, out, started)
        return {**res, "logged_out": False, "kept": sess.run is not None, "took_s": round(time.time() - started)}
    from playwright.sync_api import sync_playwright
    user, password = _login()
    with sync_playwright() as p:
        browser = _browser(p)
        try:
            one = Session(_tabs(browser), user, password)
            res = _attempt(one, args, latch, out, started)
            return {**res, "logged_out": one.close(), "took_s": round(time.time() - started)}
        finally:
            browser.close()


def _parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description="IOCL SDMS Pro tasks (one per run, or serve: kept logged in)")
    ap.add_argument("task", choices=("ack", "indents", "check", "status", "place", "train", "cancel", "serve"))
    ap.add_argument("--invoice", default="")
    ap.add_argument("--vehicle", default="")
    ap.add_argument("--own", action="store_true")
    ap.add_argument("--condition", default="Excellent")
    ap.add_argument("--date", default="")                     # dd/mm/yyyy
    ap.add_argument("--req", default="")
    ap.add_argument("--product", default="HS")
    ap.add_argument("--kl", default="22")
    ap.add_argument("--transport", action="store_true")
    ap.add_argument("--so", default="")                       # cancel: the SO number
    ap.add_argument("--out", default="")                      # pictures go here
    return ap


def answer(args, sess: Session | None = None) -> dict:
    """One task's JSON answer: {"ok": True, ...} or {"ok": False, "error"}."""
    if args.task == "ack" and not (args.invoice and (args.vehicle or not args.own)):
        return {"ok": False, "error": "an invoice number (and our TT's number) are needed"}
    if args.task in ("place", "check") and not parse_day(args.date):
        return {"ok": False, "error": "a delivery date is needed"}
    if args.task == "place" and not args.req:
        return {"ok": False, "error": "a request id is needed"}
    if args.task == "cancel" and not re.fullmatch(r"\d{8,12}", args.so or ""):
        return {"ok": False, "error": "the SO number to cancel is needed"}
    started = time.time()
    try:
        out = _task(args, sess)
    except SdmsError as exc:
        out = {"ok": False, "error": str(exc)}
    except Exception as exc:  # noqa: BLE001 - a line for Telegram, whatever it was
        if sess:
            sess.close()
        first = str(exc).splitlines()[0][:200] if str(exc) else ""
        out = {"ok": False, "error": f"{type(exc).__name__}: {first}"}
    out.setdefault("took_s", round(time.time() - started))
    if args.out and not out.get("ok"):
        out["shots"] = sorted(p.stem for p in Path(args.out).glob("*.png"))
    return out


def serve(stdin=None, stdout=None, keep_s: float = KEEP_S, open_page=None) -> None:
    """Tasks as JSON lines ({"argv": [...]}, or {"logout": true}) in one kept session.

    Ends (logged out) on a "logout" line, at the end of input, or keep_s after
    the last task; the server asks for the logout itself, this is the backstop."""
    stdin, stdout = stdin or sys.stdin, stdout or sys.stdout

    def say(d):
        stdout.write(json.dumps(d) + "\n")
        stdout.flush()

    def lines(sess):
        while True:
            if not select.select([stdin], [], [], keep_s)[0]:
                return
            line = stdin.readline()
            if not line:
                return
            try:
                req = json.loads(line)
            except ValueError:
                say({"ok": False, "error": "not a task"})
                continue
            if req.get("logout"):
                return
            try:
                args = _parser().parse_args(req.get("argv") or [])
            except SystemExit:
                say({"ok": False, "error": "not a task"})
                continue
            say(answer(args, sess) if args.task != "serve" else {"ok": False, "error": "not a task"})

    if open_page:
        sess = Session(open_page, *_login())
        try:
            lines(sess)
        finally:
            say({"ok": True, "logged_out": sess.close(), "ended": True})
        return
    from playwright.sync_api import sync_playwright
    try:
        user, password = _login()
    except SdmsError as exc:
        say({"ok": False, "error": str(exc), "ended": True})
        return
    with sync_playwright() as p:
        browser = _browser(p)
        sess = Session(_tabs(browser), user, password)
        try:
            lines(sess)
        finally:
            done = sess.close()
            browser.close()
            say({"ok": True, "logged_out": done, "ended": True})


def main(argv=None) -> int:
    args = _parser().parse_args(argv)
    if args.task == "serve":
        serve()
        return 0
    out = answer(args)
    print(json.dumps(out))
    return 0 if out.get("ok") else 1


def zip_shots(folder: Path, extra: dict | None = None) -> bytes:
    """The run's pictures (and a report) in one zip, for Telegram."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for p in sorted(folder.glob("*.png")):
            z.write(p, p.name)
        if extra is not None:
            z.writestr("report.json", json.dumps(extra, indent=1))
    return buf.getvalue()


if __name__ == "__main__":
    sys.exit(main())
