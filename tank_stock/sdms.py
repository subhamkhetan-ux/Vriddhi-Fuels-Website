"""IOCL SDMS Pro (utkarsh.indianoil.co.in/sdmspro) for the tank stock server:
our own TT's receipt acknowledged there, and the open indents read.

- acknowledge: when the agent sends a decantation's "IOCL ACK4 …" message for
  our own TT (auto.py), SDMS Pro's "TT Acknowledgement" page gets it too: the
  invoice's row, its Vehicle Condition set, "Acknowledge" pressed. Strict: it
  presses only when exactly one row has that invoice number, that row shows
  our TT's number, and SDMS Pro doesn't say it's acknowledged already;
  anything else stops it before the press, and says why. Then its status is
  checked again.
- open_indents: the "Open Indents" table, for the Tank stock page.

Each task runs in a process of its own (``python -m tank_stock.sdms``, JSON
out) with its own headless Chromium, which ends with it. The login is the
RO's SAP code and password, saved on the server by
infra/fueltrans/sdms-login.sh (``sdms-login.json``, owner-only); the sum SDMS
Pro asks ("34 + 50 = ?") is worked out, not guessed.
"""
from __future__ import annotations

import argparse
import base64
import json
import operator
import os
import re
import signal
import subprocess
import sys
import threading
from datetime import date, datetime, timedelta
from pathlib import Path

ORIGIN = "https://utkarsh.indianoil.co.in"
LOGIN_URL = ORIGIN + "/sdmspro/auth/login"
TASK_TIMEOUT_S = 180
WAIT_MS = 30000
SUM = re.compile(r"(\d{1,4})\s*([+\-x×*])\s*(\d{1,4})\s*=\s*\?")
OPS = {"+": operator.add, "-": operator.sub, "x": operator.mul, "×": operator.mul, "*": operator.mul}
# a message on screen saying it's (now) acknowledged, or that it isn't
ACKED = re.compile(r"acknowledg(ed|ement (is )?(done|successful|submitted))|already acknowledg|success", re.I)
NOT_ACKED = re.compile(r"not\s+(yet\s+)?acknowledg|pending|fail|error|invalid|unable", re.I)
MESSAGES = (".swal2-popup, .swal2-html-container, .modal.show, [role=dialog], [role=alert], .alert, .toast, "
            ".toast-message, .snackbar, mat-snack-bar-container, .error, .text-danger")


class SdmsError(Exception):
    """What stopped it, in a line for Telegram / the page."""


def _norm(s: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", (s or "").upper())


def answer_sum(text: str) -> str:
    """SDMS Pro's security question ("34 + 50 = ?") answered."""
    m = SUM.search(text or "")
    if not m:
        raise SdmsError("SDMS Pro's security question wasn't a sum it could read")
    return str(OPS[m.group(2)](int(m.group(1)), int(m.group(3))))


def _shown(page) -> list[str]:
    """The messages on screen now (a popup, a toast, an alert)."""
    out = []
    for el in page.locator(MESSAGES).all():
        try:
            if el.is_visible():
                t = re.sub(r"\s+", " ", el.inner_text()).strip()
                if t and t not in out:
                    out.append(t[:200])
        except Exception:  # noqa: BLE001 - gone meanwhile
            pass
    return out


def _settle(page, ms: int = 1500) -> None:
    try:
        page.wait_for_load_state("networkidle", timeout=10000)
    except Exception:  # noqa: BLE001
        pass
    page.wait_for_timeout(ms)


def login(page, user: str, password: str) -> None:
    page.goto(LOGIN_URL, wait_until="domcontentloaded", timeout=45000)
    _settle(page)
    pw = page.locator("input[type=password]").first
    pw.wait_for(state="visible", timeout=WAIT_MS)
    page.locator("input[placeholder*='SAP' i], input[name*=user i], input[id*=user i], input[type=text]").first.fill(user)
    pw.fill(password)
    body = page.locator("body").inner_text()
    if not SUM.search(body):
        refresh = page.get_by_text(re.compile(r"refresh", re.I)).first
        if refresh.count():
            refresh.click()
            page.wait_for_timeout(1500)
            body = page.locator("body").inner_text()
    page.locator("input[placeholder*='answer' i], input[placeholder*='math' i], input[name*=captcha i], "
                 "input[id*=captcha i], input[name*=answer i]").first.fill(answer_sum(body))
    page.get_by_role("button", name=re.compile(r"sign\s*in|log\s*in", re.I)).first.click()
    try:
        page.get_by_text("TT Acknowledgement", exact=False).first.wait_for(state="visible", timeout=WAIT_MS)
    except Exception:  # noqa: BLE001 - still on the login page: say why
        said = " · ".join(_shown(page)) or "it stayed on the login page"
        raise SdmsError(f"SDMS Pro didn't log in ({said})") from None
    _settle(page, 800)


def _tile(page, name: str) -> None:
    page.get_by_text(name, exact=True).first.click()
    _settle(page)


def _table(locator) -> dict:
    """{columns, rows} of an HTML table: its cells' text."""
    cols = [re.sub(r"\s+", " ", c).strip() for c in locator.locator("thead th, tr:first-child th").all_inner_texts()]
    rows = []
    for tr in locator.locator("tbody tr").all():
        cells = [re.sub(r"\s+", " ", c).strip() for c in tr.locator("td").all_inner_texts()]
        if any(cells):
            rows.append(cells)
    return {"columns": cols, "rows": rows}


def open_indents(page) -> dict:
    _tile(page, "Open Indents")
    tables = [t for t in page.locator("table").all() if t.is_visible()]
    if not tables:
        said = " · ".join(_shown(page))
        if re.search(r"no (open )?indent|no record|no data", said, re.I):
            return {"columns": [], "rows": [], "note": said}
        raise SdmsError(f"the Open Indents table didn't show{f' ({said})' if said else ''}")
    return _table(tables[-1])


def _set_date(field, day: date) -> None:
    """(If the box won't take it, the page's own dates stand: the last week.)"""
    try:
        kind = (field.get_attribute("type") or "text").lower()
        field.fill(day.isoformat() if kind == "date" else day.strftime("%d/%m/%Y"), timeout=5000)
    except Exception:  # noqa: BLE001
        pass


def acknowledge(page, invoice: str, vehicle: str, condition: str, invoice_day: date | None, shot: Path | None) -> dict:
    """The invoice's receipt acknowledged on the TT Acknowledgement page.
    -> {done, already, messages, status}; SdmsError before pressing anything."""
    dialogs = []
    page.on("dialog", lambda d: (dialogs.append(d.message), d.accept()))
    _tile(page, "TT Acknowledgement")
    dates = page.locator("input[type=date], input[placeholder*='date' i], input[name*=date i], input[id*=date i]")
    if dates.count() >= 2:
        today = datetime.now().date()
        start = min(today - timedelta(days=7), (invoice_day or today) - timedelta(days=1))
        _set_date(dates.nth(0), start)
        _set_date(dates.nth(1), today)
    page.get_by_role("button", name=re.compile(r"^\s*fetch\s*$", re.I)).first.click()
    _settle(page, 2500)

    rows = page.locator("table tr").filter(has_text=invoice)
    n = rows.count()
    if n != 1:
        raise SdmsError(f"{'no row' if n == 0 else f'{n} rows'} for invoice {invoice} on the TT Acknowledgement page "
                        "(nothing was pressed)")
    row = rows.first
    if _norm(vehicle) not in _norm(row.inner_text()):
        raise SdmsError(f"invoice {invoice}'s row doesn't show {vehicle} (nothing was pressed)")

    def status() -> str:
        before = len(dialogs)
        btn = row.get_by_role("button", name=re.compile(r"^\s*check\s*$", re.I)).first
        if not btn.count():
            return ""
        btn.click()
        _settle(page, 1500)
        said = " · ".join(dialogs[before:] + _shown(page))
        _close_popups(page)
        return said

    first = status()
    if first and ACKED.search(first) and not NOT_ACKED.search(first):
        return {"done": True, "already": True, "status": first, "messages": []}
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

    # ---- the press ----
    before = len(dialogs)
    ack.click()
    _settle(page, 2000)
    said = dialogs[before:] + _shown(page)
    # its own "are you sure?" popup (not a browser dialog: those are accepted
    # above) is answered yes; a popup that only says how it went is just read
    question = " · ".join(_shown(page))
    confirm = page.locator(".swal2-confirm, .modal.show button, [role=dialog] button").filter(
        has_text=re.compile(r"^\s*(yes|ok|confirm|submit|acknowledge)\b", re.I))
    if (re.search(r"sure|confirm|proceed|\?", question, re.I) and not ACKED.search(question)
            and confirm.count() and confirm.first.is_visible()):
        confirm.first.click()
        _settle(page, 2000)
        said += [m for m in dialogs[before:] + _shown(page) if m not in said]
    _close_popups(page)
    after = status()
    if shot:
        try:
            row.scroll_into_view_if_needed()
            page.screenshot(path=str(shot), full_page=False)
        except Exception:  # noqa: BLE001 - a picture is a nice-to-have
            pass
    text = " · ".join(said + ([after] if after else []))
    done = bool(ACKED.search(text)) and not NOT_ACKED.search(" · ".join(said))
    return {"done": done, "already": False, "status": after, "messages": said}


def _close_popups(page) -> None:
    for sel in (".swal2-confirm", ".swal2-close", ".modal.show .close", ".modal.show button[aria-label*=close i]",
                "[role=dialog] button[aria-label*=close i]"):
        try:
            b = page.locator(sel).first
            if b.count() and b.is_visible():
                b.click()
                page.wait_for_timeout(400)
        except Exception:  # noqa: BLE001
            pass
    try:
        page.keyboard.press("Escape")
    except Exception:  # noqa: BLE001
        pass


# ---- in a process of its own ------------------------------------------------------
def _browser(p):
    exe = os.environ.get("SDMS_CHROMIUM") or None             # (tests: a Chromium of their own)
    return p.chromium.launch(executable_path=exe, args=["--no-sandbox", "--disable-dev-shm-usage"])


def _task(args) -> dict:
    from playwright.sync_api import sync_playwright
    login_file = Path(os.environ.get("SDMS_LOGIN_FILE") or "sdms-login.json")
    try:
        cred = json.loads(login_file.read_text())
        user, password = str(cred["user"]), str(cred["password"])
    except (OSError, ValueError, KeyError):
        raise SdmsError("the SDMS Pro login isn't saved on the server (run infra/fueltrans/sdms-login.sh)") from None
    with sync_playwright() as p:
        browser = _browser(p)
        try:
            page = browser.new_context(viewport={"width": 1366, "height": 900}, locale="en-IN",
                                       timezone_id="Asia/Kolkata").new_page()
            page.set_default_timeout(WAIT_MS)
            login(page, user, password)
            if args.task == "indents":
                return {"ok": True, "indents": open_indents(page)}
            day = None
            for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%Y-%m-%d"):
                try:
                    day = datetime.strptime(args.date.strip(), fmt).date()
                    break
                except ValueError:
                    continue
            shot = Path(args.shot) if args.shot else None
            res = acknowledge(page, args.invoice, args.vehicle, args.condition, day, shot)
            if shot and shot.exists():
                res["shot"] = base64.b64encode(shot.read_bytes()).decode()
            return {"ok": True, **res}
        finally:
            browser.close()


def run_task(task: str, home: Path, timeout: float = TASK_TIMEOUT_S, **kw) -> dict:
    """A task in a process of its own: {"ok": True, ...} or {"ok": False, "error"}."""
    cmd = [sys.executable, "-m", "tank_stock.sdms", task]
    for k, v in kw.items():
        if v:
            cmd += [f"--{k}", str(v)]
    env = {**os.environ, "SDMS_LOGIN_FILE": str(home / "sdms-login.json")}
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, start_new_session=True,
                            cwd=str(Path(__file__).resolve().parents[1]))
    try:
        out, err = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)           # (its Chromium too)
        except OSError:
            pass
        proc.communicate()
        return {"ok": False, "error": f"SDMS Pro took over {timeout:.0f} s"}
    try:
        return json.loads(out.decode().strip().splitlines()[-1])
    except (ValueError, IndexError):
        why = (err.decode("utf-8", "replace").strip().splitlines() or ["it stopped"])[-1]
        return {"ok": False, "error": why[:300]}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="IOCL SDMS Pro tasks (one per run)")
    ap.add_argument("task", choices=("ack", "indents"))
    ap.add_argument("--invoice", default="")
    ap.add_argument("--vehicle", default="")
    ap.add_argument("--condition", default="Excellent")
    ap.add_argument("--date", default="")                     # the invoice's date, dd/mm/yyyy
    ap.add_argument("--shot", default="")
    args = ap.parse_args(argv)
    if args.task == "ack" and not (args.invoice and args.vehicle):
        print(json.dumps({"ok": False, "error": "an invoice number and a vehicle are needed"}))
        return 2
    try:
        out = _task(args)
    except SdmsError as exc:
        out = {"ok": False, "error": str(exc)}
    except Exception as exc:  # noqa: BLE001 - a line for Telegram, whatever it was
        out = {"ok": False, "error": f"{type(exc).__name__}: {str(exc).splitlines()[0][:200] if str(exc) else ''}"}
    print(json.dumps(out))
    return 0 if out.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())


# ---- for the service: one task at a time, in the background -------------------------
class SdmsTasks:
    """The service's side: the open indents for the page, and our own TT's
    acknowledgement (once per invoice, kept in sdms-acks.json)."""

    def __init__(self, st):
        self.st = st
        self.busy = None                 # {"what", "since"} while a task runs
        self.indents = None              # {"at", "columns", "rows"} or {"at", "error"}
        self._lock = threading.Lock()        # (guards busy)
        self._turn = threading.Lock()        # one SDMS Pro login at a time

    def login_saved(self) -> bool:
        try:
            d = json.loads((self.st.home / "sdms-login.json").read_text())
            return bool(d.get("user") and d.get("password"))
        except (OSError, ValueError):
            return False

    def view(self) -> dict:
        return {"login_saved": self.login_saved(), "busy": self.busy, "indents": self.indents}

    def _start(self, what: str, job, wait: bool = False) -> None:
        """job in the background, one at a time; busy: refused, or (wait) after the one running."""
        with self._lock:
            if self.busy and not wait:
                raise RuntimeError(f"SDMS Pro is busy ({self.busy['what']}); try again in a minute.")

        def go():
            with self._turn:
                self.busy = {"what": what, "since": datetime.now().astimezone().isoformat(timespec="seconds")}
                try:
                    job()
                finally:
                    self.busy = None
        threading.Thread(target=go, daemon=True, name=f"sdms-{what}").start()

    def check_indents(self) -> dict:
        if not self.login_saved():
            raise ValueError("Save the SDMS Pro login on the server first (infra/fueltrans/sdms-login.sh).")

        def job():
            res = run_task("indents", self.st.home)
            at = datetime.now().astimezone().isoformat(timespec="seconds")
            self.indents = {"at": at, **res["indents"]} if res.get("ok") else {"at": at, "error": res.get("error")}
        self._start("reading the open indents", job)
        return self.view()

    # ---- our own TT's acknowledgement ----
    def _acks(self) -> dict:
        try:
            return json.loads((self.st.home / "sdms-acks.json").read_text())
        except (OSError, ValueError):
            return {}

    def acknowledge(self, invoice: str, vehicle: str, invoice_date: str = "", condition: str = "Excellent") -> bool:
        """Start it (after any task running now); False: no login saved, or done already."""
        if not invoice or not vehicle or not self.login_saved():
            return False
        if (self._acks().get(invoice) or {}).get("done"):
            return False

        def job():
            shot = self.st.home / "sdms-ack.png"
            res = run_task("ack", self.st.home, invoice=invoice, vehicle=vehicle, condition=condition,
                           date=invoice_date, shot=str(shot))
            try:
                shot.unlink()
            except OSError:
                pass
            acks = self._acks()
            acks[invoice] = {"at": datetime.now().astimezone().isoformat(timespec="seconds"),
                             "done": bool(res.get("ok") and res.get("done")), "vehicle": vehicle,
                             "said": (res.get("status") or res.get("error") or " · ".join(res.get("messages") or []))[:300]}
            try:
                (self.st.home / "sdms-acks.json").write_text(json.dumps(acks, indent=1))
            except OSError:
                pass
            self._tell(invoice, vehicle, condition, res)
        self._start(f"acknowledging invoice {invoice}", job, wait=True)
        return True

    def _tell(self, invoice, vehicle, condition, res) -> None:
        png = base64.b64decode(res["shot"]) if res.get("shot") else b""
        if res.get("ok") and res.get("already"):
            text = f"✅ SDMS Pro: {vehicle} invoice {invoice} was acknowledged already ({res.get('status')})."
        elif res.get("ok") and res.get("done"):
            text = (f"✅ SDMS Pro: {vehicle} invoice {invoice} acknowledged (vehicle condition {condition})."
                    + (f"\nStatus: {res['status']}" if res.get("status") else ""))
        elif res.get("ok"):
            text = (f"⚠️ SDMS Pro: Acknowledge was pressed for {vehicle} invoice {invoice}, but it doesn't say it took: "
                    f"{' · '.join(res.get('messages') or []) or '(no message)'}"
                    + (f"; status: {res['status']}" if res.get("status") else "")
                    + ". Check it in SDMS Pro → TT Acknowledgement.")
        else:
            text = (f"⚠️ SDMS Pro: {vehicle} invoice {invoice} wasn't acknowledged: {res.get('error')}. "
                    "Acknowledge it by hand in SDMS Pro → TT Acknowledgement.")
        try:
            if png:
                self.st.notify_photo(png, text)
            else:
                self.st.notify(text)
        except Exception:  # noqa: BLE001 - Telegram is a nice-to-have
            pass

