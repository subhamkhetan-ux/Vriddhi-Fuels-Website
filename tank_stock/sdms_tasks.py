"""The SDMS page's side on the tank stock server: SDMS Pro tasks (sdms.py)
started from the page, one at a time, in one browser kept logged in for 15
minutes after the last task (sdms.py serve), so the next one needn't log in
again; their results and pictures kept for the page. The recent indents a
read brought are dropped from it after 5 minutes.

Placing an indent goes in two steps: "check" (a read-only look at the
indents already open for that day) and then "place", only for that checked
request, within 10 minutes. Two switches on the page, off unless set:
auto-acknowledgement (our own TT's receipt, as its ACK message goes) and
auto-indent (a new invoice for our own TT in the decant app places its next
indent: HS 22 KL for that day, once per invoice).
"""
from __future__ import annotations

import json
import os
import queue
import re
import secrets
import shutil
import signal
import subprocess
import sys
import threading
import time
import traceback
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from . import sdms

TIMEOUTS = {"ack": 300, "indents": 240, "check": 240, "status": 420, "place": 300, "train": 480, "login": 240,
            "cancel": 360, "ack_bulk": 300}
KEEP_S = sdms.KEEP_S                                     # a kept session ends this long after its last task
RECENT_S = 5 * 60                                        # the recent indents stay on the page this long
USERNAME = re.compile(r"[0-9]{6,10}(_[0-9]{1,3})?")       # SDMS Pro's username: 0000338821_01
PASSWORD_DAYS = 30                                       # SDMS Pro asks for a new password every month
REFUSED = "didn't log in"                                # (sdms.py's words for a refused login)
PREPARED_S = 600
OWN_TTS = ("OD23U8210",)
AUTO_INDENT = {"product": "HS", "kl": 22.0, "transport": False}    # our own TT's next indent, that day
DECANTED_S = 60
BULK_MAX = 10                          # acknowledged at once, at most                        # the decant app's finished decantations: read again after
AUTO_INDENT_LOOK_S = 60                # how often the decant app's new invoices are looked at
AUTO_INDENT_BACK_S = 12 * 3600         # an invoice older than this places nothing (the server was off)
LABELS = {"ack": "acknowledging a receipt", "indents": "reading the open indents",
          "status": "reading the indents' status", "check": "checking the indents open that day",
          "place": "placing an indent", "train": "the training run", "cancel": "cancelling an indent", "ack_bulk": "acknowledging several", "login": "checking the new login"}


def _now() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _argv(task: str, out: Path | None, **kw) -> list[str]:
    argv = [task]
    for k, v in kw.items():
        if v is True:
            argv.append(f"--{k}")
        elif v not in (None, False, ""):
            argv += [f"--{k}", str(v)]
    if out:
        argv += ["--out", str(out)]
    return argv


def run_task(task: str, home: Path, out: Path | None, timeout: float, **kw) -> dict:
    """``python -m tank_stock.sdms TASK``: {"ok": True, ...} or {"ok": False, "error"}."""
    cmd = [sys.executable, "-m", "tank_stock.sdms", *_argv(task, out, **kw)]
    env = {**os.environ, "SDMS_HOME": str(home)}
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, start_new_session=True,
                            cwd=str(Path(__file__).resolve().parents[1]))
    try:
        stdout, stderr = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)              # (its Chromium too)
        except OSError:
            pass
        proc.communicate()
        return {"ok": False, "error": f"SDMS Pro took over {timeout / 60:.0f} minutes; stopped"}
    try:
        return json.loads(stdout.decode().strip().splitlines()[-1])
    except (ValueError, IndexError):
        why = (stderr.decode("utf-8", "replace").strip().splitlines() or ["it stopped"])[-1]
        return {"ok": False, "error": why[:300]}


class Keeper:
    """``python -m tank_stock.sdms serve``: the tasks in one browser kept logged in, which
    is asked to log out keep_s after the last task (or at once: end()). Called as run_task."""

    def __init__(self, keep_s: float = KEEP_S, cmd: list[str] | None = None):
        self.keep_s = keep_s
        self.cmd = cmd or [sys.executable, "-m", "tank_stock.sdms", "serve"]
        self.proc = None
        self.until = 0.0                       # when the kept session is logged out (0: none)
        self._lines: queue.Queue = queue.Queue()
        self._lock = threading.Lock()
        self._timer = None

    def _spawn(self, home: Path) -> None:
        env = {**os.environ, "SDMS_HOME": str(home)}
        self.proc = proc = subprocess.Popen(
            self.cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env,      # (stderr: the service's log)
            start_new_session=True, cwd=str(Path(__file__).resolve().parents[1]), text=True, bufsize=1)
        self._lines = lines = queue.Queue()

        def read():
            for line in proc.stdout:
                lines.put(line)
            lines.put(None)                    # (it ended)
        threading.Thread(target=read, daemon=True, name="sdms-serve").start()

    def _kill(self) -> None:
        proc, self.proc, self.until = self.proc, None, 0.0
        if proc and proc.poll() is None:
            try:
                os.killpg(proc.pid, signal.SIGKILL)          # (its Chromium too)
            except OSError:
                pass
            proc.wait()

    def _ask(self, req: dict, timeout: float) -> dict | None:
        try:
            self.proc.stdin.write(json.dumps(req) + "\n")
            self.proc.stdin.flush()
        except (OSError, ValueError):
            return None
        end = time.time() + timeout
        while True:
            try:
                line = self._lines.get(timeout=max(0.1, end - time.time()))
            except queue.Empty:
                return None
            if line is None:
                return None
            try:
                return json.loads(line)
            except ValueError:
                if time.time() > end:
                    return None

    def __call__(self, task: str, home: Path, out: Path | None, timeout: float, **kw) -> dict:
        with self._lock:
            alive = self.proc and self.proc.poll() is None
            if alive and time.time() > self.until - 20:      # (about to end: a fresh one)
                self._end()
                alive = False
            if not alive:
                self._kill()
                self._spawn(home)
            res = self._ask({"argv": _argv(task, out, **kw)}, timeout)
            if res is None:
                self._kill()
                return {"ok": False, "error": f"SDMS Pro took over {timeout / 60:.0f} minutes, or its browser stopped"}
            if res.get("ended"):                              # (the login isn't saved, ...)
                self._kill()
                return {k: v for k, v in res.items() if k != "ended"}
            if res.get("kept"):
                self.until = time.time() + self.keep_s
                if self._timer:
                    self._timer.cancel()
                self._timer = threading.Timer(self.keep_s + 1, self.end)
                self._timer.daemon = True
                self._timer.start()
            else:
                self._end()
            return res

    def _end(self) -> bool:
        """(lock held) Log the kept session out and stop its browser."""
        done = False
        if self.proc and self.proc.poll() is None:
            res = self._ask({"logout": True}, 60) or {}
            done = bool(res.get("logged_out"))
            try:
                self.proc.wait(timeout=20)
            except subprocess.TimeoutExpired:
                pass
        self._kill()
        return done

    def end(self) -> bool:
        """Log out now (or when its time is up: a task since then keeps it)."""
        with self._lock:
            if isinstance(threading.current_thread(), threading.Timer) and time.time() < self.until - 1:
                return False                                 # (a task since: its own timer ends it)
            return self._end()


def check_indent(product: str, kl, day: str, transport: bool, now: date | None = None) -> tuple[str, float, date]:
    """The page's indent, checked against the playbook: -> (product, kl, day)."""
    product = str(product or "HS").upper()
    if product not in sdms.PRODUCTS:
        raise ValueError("Product: HS, XG or MS.")
    try:
        kl = float(kl)
    except (TypeError, ValueError):
        raise ValueError("Quantity: a number of KL.") from None
    if transport and not 18 <= kl <= 25:
        raise ValueError("A transport TT's indent is 18 to 25 KL.")
    if not transport and not 1 <= kl <= 22:
        raise ValueError("Our own TT carries up to 22 KL.")
    now = now or sdms.today()
    d = sdms.parse_day(day) if day else now + timedelta(days=1)
    if not d or not now <= d <= now + timedelta(days=7):
        raise ValueError("Delivery date: today to a week ahead.")
    return product, kl, d


class SdmsTasks:
    def __init__(self, st, run=None):
        self.st, self._run = st, run or Keeper()
        self.home: Path = st.home
        self.busy = None                       # {"kind", "what", "since"}
        self.waiting: list[str] = []           # what waits its turn (an auto-ack)
        self.results: dict = {}                # kind -> its last result, for the page
        self.prepared = None                   # the checked indent waiting for "Place"
        self._lock = threading.Lock()
        self._turn = threading.Lock()
        self._auto_reqs: set[str] = set()
        self._decanted: tuple[float, dict] = (0.0, {"rows": []})
        self._decanting = threading.Event()      # auto-indents started here (one try per invoice)

    # ---- files ----
    def _json(self, name: str, default):
        try:
            return json.loads((self.home / name).read_text())
        except (OSError, ValueError):
            return default

    def login_saved(self) -> bool:
        d = self._json("sdms-login.json", {})
        return bool(d.get("user") and d.get("password"))

    def login_info(self) -> dict:
        """The saved login for the page: never its password."""
        d = self._json("sdms-login.json", {})
        if not d.get("user"):
            return {}
        info = {"user": d["user"], "saved_at": d.get("saved_at"), "refused_at": d.get("refused_at")}
        try:
            age = datetime.now(timezone.utc) - datetime.fromisoformat(d["saved_at"])
            info["days"] = age.days
            info["due"] = age.days >= PASSWORD_DAYS - 3
        except (KeyError, TypeError, ValueError):
            pass
        return info

    def save_login(self, user, password) -> dict:
        """The page's "Save login" (SDMS Pro's monthly new password), then one check that it logs in."""
        user, password = str(user or "").strip(), str(password or "")
        if not USERNAME.fullmatch(user):
            raise ValueError("The username: digits, e.g. 0000338821_01.")
        if not 1 <= len(password) <= 128 or "\n" in password or "\r" in password:
            raise ValueError("Type the password (one line, up to 128 characters).")
        if self.busy:
            raise RuntimeError(f"SDMS Pro is busy ({self.busy['what']}); save the login when it finishes.")
        self._write_login({"user": user, "password": password,
                           "saved_at": datetime.now(timezone.utc).isoformat(timespec="seconds")})
        self.results.pop("login", None)

        def check(out):
            self._log_out()                                  # (the kept session had the old one)
            self.results["login"] = self._task("login", out)
        self._start("login", check)
        return self.view()

    def _write_login(self, d: dict) -> None:
        f = self.home / "sdms-login.json"
        tmp = f.with_name(f".{f.name}.{os.getpid()}.tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as fh:
            json.dump(d, fh)
        os.replace(tmp, f)

    def _refused(self, res: dict) -> None:
        """A refused login stops every task until a new password is saved (no account lockout);
        a login that works clears it."""
        d = self._json("sdms-login.json", {})
        if not d.get("user"):
            return
        if not res.get("ok") and REFUSED in str(res.get("error") or ""):
            d["refused_at"] = _now()
        elif res.get("ok") and d.get("refused_at"):
            d.pop("refused_at")
        else:
            return
        self._write_login(d)

    @property
    def auto_ack(self) -> bool:
        return bool(self._json("sdms-settings.json", {}).get("auto_ack"))

    @property
    def auto_indent(self) -> bool:
        return bool(self._json("sdms-settings.json", {}).get("auto_indent"))

    def set_switch(self, name: str, on) -> dict:
        d = self._json("sdms-settings.json", {})
        if name == "auto_indent" and on and not d.get("auto_indent"):
            d["auto_indent_since"] = datetime.now(timezone.utc).isoformat(timespec="seconds")   # (none before)
        d[name] = bool(on)
        (self.home / "sdms-settings.json").write_text(json.dumps(d))
        return self.view()

    def shots_dir(self) -> Path:
        return self.home / "sdms-last"

    def view(self) -> dict:
        latch = self._json("sdms-state.json", {})
        recent = sorted(([k, kind, v] for kind in ("invoice_ack", "indent_so", "indent_cancel") for k, v in (latch.get(kind) or {}).items()),
                        key=lambda x: x[2].get("at", ""), reverse=True)[:10]
        prepared = None
        if self.prepared and time.time() < self.prepared["until"]:
            prepared = {k: v for k, v in self.prepared.items() if k != "req"}
        self._clear_recent()
        until = getattr(self._run, "until", 0)
        session = ({"until": datetime.fromtimestamp(until).astimezone().isoformat(timespec="seconds")}
                   if until > time.time() else None)
        return {"login_saved": self.login_saved(), "login": self.login_info(),
                "auto_ack": self.auto_ack, "auto_indent": self.auto_indent,
                "busy": self.busy, "session": session,
                "waiting": self.waiting, "results": self.results, "prepared": prepared,
                "latch": [{"key": k, "kind": kind, **v} for k, kind, v in recent],
                "decanted": self.decanted(latch)}

    def decanted(self, latch: dict | None = None) -> dict:
        """The decant app's decantations of today's and yesterday's invoices (IST) not acknowledged
        yet, to acknowledge from a list: {rows: [{invoice, tt, date, at, own, ack}], error?} (read
        at most once a minute). Older ones are acknowledged already, so not listed; one
        acknowledged from here leaves the list."""
        at, got = self._decanted
        dec = getattr(self.st, "decant", None)
        if dec and time.time() - at >= DECANTED_S and not self._decanting.is_set():
            self._decanting.set()                       # read in the background: never holds the page

            def read():
                try:
                    new = {"rows": dec.decanted(days=3)}
                except Exception as exc:  # noqa: BLE001 - the list is a help; typing still works
                    new = {"rows": self._decanted[1].get("rows") or [],
                           "error": f"the decant app didn't answer ({type(exc).__name__})"}
                self._decanted = (time.time(), new)
                self._decanting.clear()
            threading.Thread(target=read, daemon=True, name="sdms-decanted").start()
        acks = (latch if latch is not None else self._json("sdms-state.json", {})).get("invoice_ack") or {}
        own = {sdms._norm(t) for t in OWN_TTS}
        days = {sdms.today(), sdms.today() - timedelta(days=1)}

        def on(r) -> bool:                              # its invoice's date, else the day it was decanted
            d = sdms.parse_day(str(r.get("date") or ""))
            if d is None:
                try:
                    d = datetime.fromisoformat(str(r.get("at"))).astimezone(sdms.IST).date()
                except ValueError:
                    return False
            return d in days
        rows = [{**r, "own": sdms._norm(r.get("tt") or "") in own, "ack": (acks.get(r["invoice"]) or {}).get("status", "")}
                for r in got.get("rows") or [] if on(r)]
        return {**got, "rows": [r for r in rows if r["ack"] != "done"]}

    def _clear_recent(self) -> None:
        """The recent indents a read brought leave the page after RECENT_S."""
        res = self.results.get("indents")
        if not res or not (res.get("recent") or {}).get("rows"):
            return
        try:
            age = (datetime.now().astimezone() - datetime.fromisoformat(res["at"])).total_seconds()
        except (KeyError, TypeError, ValueError):
            return
        if age >= RECENT_S:
            res["recent"] = {"columns": [], "rows": [], "cleared": True}

    # ---- one at a time ----
    def _start(self, kind: str, job, wait: bool = False) -> None:
        if not self.login_saved():
            raise ValueError("Save the SDMS Pro login first (SDMS Pro login, at the top of the page).")
        refused = self.login_info().get("refused_at")
        if refused and kind != "login":
            raise ValueError(f"SDMS Pro refused the saved password ({refused[:16].replace('T', ' ')}): "
                             "save the new one first (SDMS Pro login, at the top of the page).")
        with self._lock:
            if self.busy and not wait:
                raise RuntimeError(f"SDMS Pro is busy ({self.busy['what']}); wait for it to finish.")
            if wait:
                self.waiting.append(LABELS[kind])

        def go():
            with self._turn:
                if wait:
                    self.waiting.remove(LABELS[kind])
                self.busy = {"kind": kind, "what": LABELS[kind], "since": _now()}
                out = self.shots_dir()
                shutil.rmtree(out, ignore_errors=True)
                out.mkdir(parents=True, exist_ok=True)
                os.chmod(out, 0o700)
                try:
                    job(out)
                except Exception as exc:  # noqa: BLE001 - always a result the page can show
                    traceback.print_exc()
                    self.results[kind] = {"at": _now(), "ok": False, "error": type(exc).__name__}
                finally:
                    self.busy = None
        threading.Thread(target=go, daemon=True, name=f"sdms-{kind}").start()

    def _task(self, kind: str, out: Path, **kw) -> dict:
        res = self._run("indents" if kind == "login" else kind, self.home, out, TIMEOUTS[kind], **kw)
        res["at"] = _now()
        self._refused(res)
        return res

    # ---- the page's buttons ----
    def act(self, action: str, body: dict) -> dict:
        if action == "login":
            return self.save_login(body.get("user"), body.get("password"))
        if action == "auto":
            return self.set_switch("auto_ack", body.get("on"))
        if action == "auto_indent":
            return self.set_switch("auto_indent", body.get("on"))
        if action == "ack_bulk":
            self.acknowledge_many(body.get("invoices"), bool(body.get("approved")))
        elif action == "ack_mark":
            self.mark_acknowledged(body.get("invoices"))
        elif action in ("indents", "status", "train"):
            self._start(action, lambda out: self._simple(action, out))
        elif action == "check":
            transport = bool(body.get("transport"))
            product, kl, day = check_indent(body.get("product"), body.get("kl") or (None if transport else 22),
                                            body.get("date"), transport)
            self._start("check", lambda out: self._checked(out, product, kl, day, transport))
        elif action == "place":
            p = self.prepared
            if not p or time.time() >= p["until"]:
                raise ValueError("Check the indent again first (a check holds for 10 minutes).")
            if str(body.get("code") or "") != p["code"]:
                raise ValueError("That isn't the indent that was checked; check it again.")
            self.prepared = None
            self._start("place", lambda out: self._place(out, p))
        elif action == "cancel":
            so = str(body.get("so") or "").strip()
            if not so.isdigit() or not 8 <= len(so) <= 12:
                raise ValueError("Cancel: the SO number (digits).")
            if not self._not_executed(so):
                raise ValueError(f"SO {so} isn't an Order Not Executed indent in the recent indents just read: "
                                 "read them again, then cancel.")
            self._start("cancel", lambda out: self._cancel(out, so))
        elif action == "forget":
            self.prepared = None
        elif action == "logout":
            threading.Thread(target=self._log_out, daemon=True, name="sdms-logout").start()
        else:
            raise ValueError("Not a task.")
        return self.view()

    def _not_executed(self, so: str) -> bool:
        """so is an Order Not Executed row of the recent indents on the page now."""
        rec = (self.results.get("indents") or {}).get("recent") or {}
        cols = [str(c) for c in rec.get("columns") or []]
        soi, si = sdms._so_col(cols), sdms._status_col(cols)
        return si is not None and any(
            soi < len(r) and sdms._same_so(str(r[soi]), so) and si < len(r) and re.search(r"not\s*executed", str(r[si]), re.I)
            for r in rec.get("rows") or [])

    def _cancel(self, out: Path, so: str) -> None:
        res = self._task("cancel", out, so=so)
        self.results["cancel"] = {k: v for k, v in res.items() if k not in ("open", "recent")}
        if res.get("ok") and res.get("open") is not None:           # the indents as they are after it
            self.results["indents"] = {"ok": True, "at": res["at"], "open": res["open"], "recent": res["recent"]}

    def _log_out(self) -> None:
        end = getattr(self._run, "end", None)
        if end and getattr(self._run, "until", 0):
            end()

    def _simple(self, kind: str, out: Path) -> None:
        res = self._task(kind, out)
        if kind == "train":
            (out / "report.json").write_text(json.dumps(res, indent=1))
        self.results[kind] = res

    def _checked(self, out: Path, product, kl, day: date, transport: bool) -> None:
        res = self._task("check", out, date=day.strftime("%d/%m/%Y"))
        self.results["check"] = res
        if res.get("ok"):
            self.prepared = {"code": secrets.token_hex(3), "req": f"{day:%Y%m%d}-{secrets.token_hex(4)}",
                             "product": product, "kl": kl, "date": day.strftime("%d/%m/%Y"),
                             "transport": transport, "same_day": res.get("same_day") or [],
                             "until": time.time() + PREPARED_S}

    def _place(self, out: Path, p: dict) -> None:
        self.results["place"] = {**self._task("place", out, req=p["req"], product=p["product"], kl=f"{p['kl']:g}",
                                             date=p["date"], transport=p["transport"]),
                                 "asked": {k: p[k] for k in ("product", "kl", "date", "transport")}}

    # ---- auto-indent: our own TT's new invoice places its next indent ----
    def watch_invoices(self, stop: threading.Event) -> None:
        while not stop.wait(AUTO_INDENT_LOOK_S):
            try:
                self.check_invoices()
            except Exception:  # noqa: BLE001 - the next look tries again
                traceback.print_exc()

    def check_invoices(self) -> list[str]:
        """Our own TT's invoices new since the switch went on: an indent each (started)."""
        s = self._json("sdms-settings.json", {})
        if not s.get("auto_indent") or not self.login_saved() or self.login_info().get("refused_at"):
            return []
        since = datetime.now(timezone.utc) - timedelta(seconds=AUTO_INDENT_BACK_S)
        try:
            since = max(since, datetime.fromisoformat(s.get("auto_indent_since") or ""))
        except ValueError:
            pass
        latch = self._json("sdms-state.json", {}).get("indent_so") or {}
        own = {sdms._norm(t) for t in OWN_TTS}
        started = []
        for row in self.st.decant.new_invoices(since):
            inv = str(row.get("invoice_no") or "")
            req = f"inv-{inv}"
            if (not inv or row.get("dismissed") or sdms._norm(row.get("tt_no") or "") not in own
                    or req in latch or req in self._auto_reqs):
                continue
            self._auto_reqs.add(req)               # (one try: a failure is told, never retried)
            self._start("place", lambda out, inv=inv, tt=row.get("tt_no"): self._auto_place(out, inv, tt),
                        wait=True)
            started.append(inv)
        return started

    def _auto_place(self, out: Path, invoice: str, tt: str) -> None:
        day = sdms.today().strftime("%d/%m/%Y")
        p = AUTO_INDENT
        res = self._task("place", out, req=f"inv-{invoice}", product=p["product"], kl=f"{p['kl']:g}",
                         date=day, transport=p["transport"])
        res["asked"] = {"product": p["product"], "kl": p["kl"], "date": day, "transport": False,
                        "auto": True, "invoice": invoice}
        self.results["place"] = res
        what = f"{p['product']} {p['kl']:g} KL for {day} (after {tt} invoice {invoice})"
        if res.get("ok") and res.get("so"):
            text = (f"{'✅' if res.get('verified') else '⚠️'} SDMS Pro: indent placed by itself — {what}: "
                    f"SO {res['so']}{'' if res.get('verified') else ', not seen in recent indents yet: check it'}.")
        elif res.get("ok"):
            text = f"⚠️ SDMS Pro: the indent {what} was submitted but no SO number showed: check recent indents."
        else:
            text = (f"⚠️ SDMS Pro: the indent {what} wasn't placed: {res.get('error') or 'no reason given'}. "
                    "It isn't tried again: place it on the SDMS page if it is still needed.")
        pics = sorted(out.glob("error-*.png")) or sorted(out.glob("09-*.png"))
        try:
            if pics:
                self.st.notify_photo(pics[0].read_bytes(), text)
            else:
                self.st.notify(text)
        except Exception:  # noqa: BLE001 - Telegram is a nice-to-have
            pass

    # ---- acknowledging (the page, and the automatic one) ----
    def acknowledge(self, invoice: str, vehicle: str, invoice_date: str = "", own: bool = True,
                    auto: bool = False) -> bool:
        if auto and (not self.auto_ack or not self.login_saved() or self.login_info().get("refused_at")):
            return False
        done = (self._json("sdms-state.json", {}).get("invoice_ack") or {}).get(invoice) or {}
        if done.get("status") == "done":
            if auto:
                return False
            raise ValueError(f"Invoice {invoice} was acknowledged already ({done.get('at', '')[:16]}).")

        def job(out):
            res = self._task("ack", out, invoice=invoice, vehicle=vehicle, own=own, date=invoice_date)
            res["asked"] = {"invoice": invoice, "tt": vehicle, "own": own, "auto": auto}
            self.results["ack"] = res
            if auto:
                self._tell_auto(invoice, vehicle, res, out)
        self._start("ack", job, wait=auto)
        return True

    def acknowledge_many(self, invoices, approved: bool) -> None:
        """Several of the Decanted list's invoices, one after another in one SDMS Pro session:
        each checked and pressed as one acknowledgement is (once per invoice). Only invoices on
        the list now, with the decant app's TT; a transport TT among them needs approved."""
        listed = {r["invoice"]: r for r in self.decanted()["rows"]}
        want = list(dict.fromkeys(str(i).strip() for i in invoices or [] if str(i).strip()))
        if not want:
            raise ValueError("Tick the TTs to acknowledge first.")
        if len(want) > BULK_MAX:
            raise ValueError(f"At most {BULK_MAX} at once.")
        gone = [i for i in want if i not in listed]
        if gone:
            raise ValueError(f"Not in the Decanted list now (acknowledged already, or too old): {', '.join(gone)}. "
                             "Refresh the page and tick them again.")
        items = [listed[i] for i in want]
        if any(not r["own"] for r in items) and not approved:
            raise ValueError("Tick that you approve acknowledging these transport TTs' invoices.")
        if any(not r.get("tt") for r in items):
            raise ValueError("A ticked one has no TT in the decant app: acknowledge it by typing instead.")

        def job(out: Path) -> None:
            done = []
            self.results["ack_bulk"] = {"at": _now(), "ok": True, "running": True, "items": done}
            for n, r in enumerate(items):
                if self.login_info().get("refused_at"):
                    done.append({"invoice": r["invoice"], "tt": r["tt"], "ok": False, "error": "not tried: the login was refused"})
                    continue
                sub = out / f"_{n}"
                sub.mkdir(exist_ok=True)
                try:
                    res = self._task("ack", sub, invoice=r["invoice"], vehicle=r["tt"], own=r["own"], date=r.get("date") or "")
                except Exception as exc:  # noqa: BLE001 - the next one still goes
                    traceback.print_exc()
                    res = {"ok": False, "error": type(exc).__name__}
                for pic in sub.glob("*.png"):          # its pictures, named by its invoice
                    pic.replace(out / f"{r['invoice']}-{pic.name}")
                shutil.rmtree(sub, ignore_errors=True)
                done.append({"invoice": r["invoice"], "tt": r["tt"], "own": r["own"],
                             **{k: res.get(k) for k in ("ok", "done", "already", "error", "shortage", "status")}})
            self.results["ack_bulk"] = {"at": _now(), "ok": True, "items": done}
            good = [d for d in done if d.get("ok") and (d.get("done") or d.get("already"))]
            lines = [f"{'✅' if d in good else '⚠️'} {d['tt']} · invoice {d['invoice']}"
                     + ("" if d in good else f": {d.get('error') or 'it does not say it took'}") for d in done]
            try:                                         # one text for the lot
                self.st.notify(f"SDMS Pro: {len(good)} of {len(done)} acknowledged — Excellent\n" + "\n".join(lines))
            except Exception:  # noqa: BLE001 - Telegram is a nice-to-have
                pass
        self._start("ack_bulk", job)

    def mark_acknowledged(self, invoices) -> None:
        """Invoices acknowledged by hand in SDMS Pro: kept as done (nothing pressed), so they
        leave the Decanted list and are never acknowledged from here."""
        listed = {r["invoice"]: r for r in self.decanted()["rows"]}
        want = [i for i in dict.fromkeys(str(i).strip() for i in invoices or []) if i]
        if not want:
            raise ValueError("Tick the ones acknowledged by hand first.")
        gone = [i for i in want if i not in listed]
        if gone:
            raise ValueError(f"Not in the Decanted list now: {', '.join(gone)}. Refresh the page.")
        with self._lock:                               # (an acknowledgement writes the same file)
            if self.busy:
                raise RuntimeError(f"SDMS Pro is busy ({self.busy['what']}); mark them once it's done.")
            latch = sdms.Latch(self.home / "sdms-state.json")
            for i in want:
                latch.set("invoice_ack", i, "done", vehicle=listed[i].get("tt", ""), note="acknowledged by hand in SDMS Pro")

    def _tell_auto(self, invoice, vehicle, res, out: Path) -> None:
        """(the automatic one: the page may not be open, so Telegram says how it went)"""
        if res.get("ok") and res.get("already"):
            text = f"✅ SDMS Pro: {vehicle} invoice {invoice} was acknowledged already."
        elif res.get("ok") and res.get("done"):
            text = (f"✅ SDMS Pro: {vehicle} invoice {invoice} acknowledged — Excellent, shortage "
                    f"{res.get('shortage', '0')} ({res.get('took_s', '?')} s).")
        else:
            text = (f"⚠️ SDMS Pro: {vehicle} invoice {invoice} wasn't acknowledged: "
                    f"{res.get('error') or 'it does not say it took'} ({res.get('took_s', '?')} s). "
                    "Check it on the SDMS page, or acknowledge it by hand.")
        ok = res.get("ok") and (res.get("already") or res.get("done"))
        pics = [] if ok else sorted(out.glob("error-*.png")) or sorted(out.glob("05-*.png"))   # (a picture only when it didn't take)
        try:
            if pics:
                self.st.notify_photo(pics[0].read_bytes(), text)
            else:
                self.st.notify(text)
        except Exception:  # noqa: BLE001 - Telegram is a nice-to-have
            pass
