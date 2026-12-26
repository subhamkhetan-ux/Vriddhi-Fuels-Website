"""Serial worker, durable uploads and reconciliation-first financial writes."""
import datetime as dt
import json
import random
import time
import uuid

from . import __version__
from .tally import (CHUNK, SERIES, CompanyNotOpen, NotReadYet, NotSent, Rejected, TallyProblem, alterable, business_equal,
                    fuel_voucher, identity, object_data, series_of, text, voucher_date, yes)
from .transport import CloudRejected, ConnectionProblem
from .recovery import TallyStarting, TallyWaiting

# Vouchers dated today and yesterday are watched; older ones are never read.
WINDOW_DAYS = 2

# 1.0.x mirrored every master and voucher type; 2 kept only HSD/MS/XG CREDIT vouchers;
# 3 re-reads them because 1.1.x details came from a collection export without fuel lines.
JOURNAL = 3
# A just-posted invoice that Tally lists before its Day Book returns it is read again after
# these pauses (under a minute in all) while the bridge still holds the job, rather than only
# after the job's three-minute lease runs out. The invoices queued behind it are posted meanwhile.
READ_AGAIN = (2, 3, 5, 5, 10, 10, 15)
# Invoices waiting in the web app's queue (a whole sheet of them) are posted one after another
# for this long (seconds) before Tally is looked at for changes again.
POST_FOR = 60
# A voucher Tally lists but its Day Book does not return is read again after this many seconds,
# then half as often each time (to five minutes), while uploads, postings and confirmations carry on.
UNREAD_EVERY = 30
# A read-back Tally keeps missing is put up for review after this many tries (a few minutes apart).
READ_TRIES = 5
# Tally's screen waits while it answers, so it is asked as little as possible: one small question
# this often (seconds), and after a slow answer proportionally later, so that watching takes
# about 3% of Tally's time at most (LEISURE), never waiting longer than SLOWEST.
POLL_EVERY = 15
LEISURE = 30
SLOWEST = 300
# Without $AltVchId every look means listing the two days' vouchers: then only this often.
UNMARKED_EVERY = 60
# While someone is typing in Tally, the bridge waits for a pause, at most this long (seconds).
TYPING_READ = 60
TYPING_POST = 15
# A voucher the web app asks to read again is read at most once a minute.
REFRESH_EVERY = 60


class NotPosted(TallyProblem):
    """Not posted, and certainly not in Tally: retried by itself (outcome "error") or, when nothing
    was sent at all, put back in the queue (outcome "retry")."""
    def __init__(self, message, outcome="error"):
        super().__init__(message)
        self.outcome = outcome


class Stopped(Exception):
    pass


class Worker:
    def __init__(self, cloud, tally, store, clock=time.time, recovery=None, paused=None, log=None, busy=None):
        self.cloud, self.tally, self.store, self.clock = cloud, tally, store, clock
        self.sleep = time.sleep
        self.log = log or (lambda message: None)  # the app's Activity page
        self.unread, self.unread_at = {}, 0  # GUID -> label of vouchers the Day Book has not returned
        self.unread_tries = 0
        self.busy = busy or (lambda: False)  # True while someone is typing in Tally
        self.typing = {}  # work held back by typing -> since when
        self.every, self.polled = POLL_EVERY, 0
        self.unconfirmed = []  # [job, reads so far, next read at, posted at] of invoices not read back yet
        self.cloud.instance = str(uuid.uuid4())
        self.last_pulse = 0
        self.config = {}
        self.stop = None
        self.initial_scan = True
        self.recovery = recovery
        # paused(): True while the Tally export script drives Tally's keyboard; Tally is not touched then.
        self.paused = paused or (lambda: False)
        self.tally_ready = recovery is None
        self.pending_mark = None
        self.refreshed = ([], 0)
        self.notes = []  # objects the web app could not apply, shown in the status
        binding = {"company_guid": tally.guid, "cloud": cloud.url}
        if store.get("binding") not in (None, binding):
            raise TallyProblem("This recovery journal belongs to a different company or cloud project. Keep it for administrator review.")
        store.set("binding", binding)
        if store.get("journal") != JOURNAL:
            # Cursors from the old all-voucher/all-master snapshot do not apply to the
            # fuel-voucher watch. Re-read from scratch; in-flight write records are kept.
            store.reset_snapshot()
            store.set("journal", JOURNAL)

    def status(self, health, detail):
        """What Setup's Status button shows; the version tells an old worker's record apart."""
        self.store.note("status", {"health": health, "at": self.clock(), "detail": detail, "version": __version__})

    def progress(self, detail):
        self.status("syncing", detail)
        try:
            self.heartbeat("syncing", detail)
        except CloudRejected:
            raise
        except ConnectionProblem:
            pass

    def heartbeat(self, health="online", detail=""):
        self.config = self.cloud.rpc("tally_bridge_heartbeat", p_health=health, p_detail=detail, p_version=__version__) or {}
        self.last_pulse = self.clock()
        return self.config

    def pulse(self):
        if self.stop and self.stop.is_set():
            raise Stopped()
        if self.clock() - self.last_pulse > 20:
            try:
                self.heartbeat("syncing", "Reading Tally vouchers")
            except CloudRejected:
                raise
            except ConnectionProblem:
                pass  # Tally -> durable SQLite continues while the Internet is down

    def flush(self):
        pending = self.store.pending()
        if pending > 100:
            self.progress(f"Sending {pending:,} Tally vouchers to the web app")
        while rows := self.store.upload_batch():
            self.pulse()
            objects = [json.loads(r["payload"]) for r in rows]
            result = self.cloud.rpc("tally_bridge_ingest", p_objects=objects) or {}
            self.store.uploaded(rows)
            # One voucher the web app cannot apply never holds up the others; it is named in the status.
            self.notes = [str(x.get("error", ""))[:200] for x in result.get("rejected") or [] if isinstance(x, dict)][:3]

    def validate_snapshot(self, kind, meta):
        current = {identity(m)[0]: identity(m) for m in meta}
        known = self.store.identities(kind)
        # A restored backup brings back older revisions of vouchers already seen. Deleting
        # or retyping the newest voucher is ordinary work and must not pause sync.
        for guid, _, alter in current.values():
            if guid in known and not known[guid]["deleted"] and alter < known[guid]["alter_id"]:
                raise TallyProblem("Tally was restored to an older revision; sync is paused for reconciliation")
        return current, known

    def window(self):
        """Only vouchers dated today or yesterday are watched: sales are entered on the day
        (or the morning after) and never deleted, so older ones never need reading."""
        return dt.date.fromtimestamp(self.clock()) - dt.timedelta(days=WINDOW_DAYS - 1)

    def scan(self, kind, full=False, force_upload=False):
        """Read new and altered fuel vouchers of the two watched days. The days are listed whole
        (metadata only), so a voucher that left the list is noticed: it is asked for by GUID, and
        is then either re-dated or re-typed in Tally (read in full) or deleted (sent as deleted)."""
        cursor = self.store.get("cursor:" + kind, 0)
        since = self.window()
        meta = self.tally.metadata(kind, 0, since)
        listed = {identity(m)[0] for m in meta}
        # 'Use Tally version' / 'Read again' may name an older voucher: read just those, whatever their date.
        refresh = set(self.config.get("refresh_guids") or []) if full else set()
        absent = (set(self.store.dated_from(kind, since.strftime("%Y%m%d"))) | refresh) - listed
        if absent:
            found = self.tally.by_guid(sorted(absent))
            meta += found
            gone = absent - {identity(m)[0] for m in found}
        else:
            gone = set()
        current, known = self.validate_snapshot(kind, meta)
        by_guid = {identity(m)[0]: m for m in meta}
        # An optional voucher is not a sale (and Tally's Day Book leaves it out): never read, it leaves the app.
        optional = {g for g, m in by_guid.items() if yes(text(m, "ISOPTIONAL"))}
        changed = [i for g, i in current.items() if g not in optional and (g in refresh or g not in known
                   or i[2] != known[g]["alter_id"] or known[g]["deleted"])]
        if getattr(self.tally, "filters", True) is None:
            same = next((g for g, i in current.items() if g not in optional and g in known
                         and not known[g]["deleted"] and i[2] == known[g]["alter_id"]), None)
            if same:
                self.tally.probe(by_guid[same], self.store.object_payload(kind, same) or {})
        missing = self.read(kind, changed, by_guid, current)
        self.stage_gone(kind, gone | (optional & set(known)), known)
        self.waiting_for(kind, missing, by_guid)
        if force_upload:
            # Pairing a replacement PC/cloud bootstrap must republish unchanged cached objects too.
            self.store.stage([dict(kind=kind, guid=g, master_id=i[1], alter_id=i[2], data=self.store.object_payload(kind, g))
                              for g, i in current.items() if g in known and i not in changed])
        # Advance to the METADATA snapshot, not a later read's AlterID. Otherwise an edit
        # between these requests could skip another voucher's intermediate alteration.
        if not self.unread:
            self.store.set("cursor:" + kind, max([cursor] + [i[2] for i in current.values()]))
        self.store.set("scan:" + kind, self.clock())

    def read(self, kind, changed, by_guid, current):
        """Complete copies of these vouchers from Tally's Day Book, a few at a time (each part is
        kept at once, and leaves the person at the screen room). Returns those the Day Book did
        not return: they are read again later, and never hold up the rest (a just-posted invoice
        can be listed by Tally minutes before its Day Book returns it)."""
        if changed:
            self.progress(f"Reading {len(changed):,} new or altered voucher{'s' if len(changed) != 1 else ''} from Tally")
        by_date, missing = {}, []
        for i in changed:
            by_date.setdefault(voucher_date(by_guid[i[0]]), []).append(i)
        parts = [part for _, part in sorted(by_date.items(), reverse=True)]
        first = True
        while parts:
            batch = parts.pop(0)
            if getattr(self.tally, "filters", None) is not False and len(batch) > CHUNK:
                parts.insert(0, batch[CHUNK:])
                batch = batch[:CHUNK]
            if not first:
                self.breathe()
            first = False
            self.pulse()
            nodes = self.tally.details([by_guid[i[0]] for i in batch])
            got = {identity(n)[0] for n in nodes}
            missing += [i for i in batch if i[0] not in got]
            if any(identity(n)[2] < current[identity(n)[0]][2] for n in nodes):
                raise TallyProblem("Tally returned an older object than its metadata. No checkpoint was advanced; review a possible restore.")
            self.tally.verify()
            objects = [object_data(kind, n) for n in nodes]
            for o, n in zip(objects, nodes):
                # Moved to another voucher type in Tally: no longer a fuel voucher, nor watched.
                o["deleted"] = series_of(n) is None
            self.store.stage(objects)
        return missing

    def waiting_for(self, kind, missing, by_guid):
        """Remember (and log once) the vouchers Tally lists but its Day Book did not return."""
        def label(i):
            m = by_guid[i[0]]
            return text(m, "VOUCHERTYPENAME") + " #" + text(m, "VOUCHERNUMBER") + " of " + voucher_date(m).strftime("%d-%b-%y")
        unread = {i[0]: label(i) for i in missing}
        for g in sorted(set(unread) - set(self.unread)):
            self.log("Tally lists " + unread[g] + " but its Day Book did not return it; reading it again in "
                     + str(UNREAD_EVERY) + " seconds (other work carries on)")
        self.unread_tries = self.unread_tries + 1 if set(unread) <= set(self.unread) else 0
        known = self.store.identities(kind) if self.unread else {}
        for g in sorted(set(self.unread) - set(unread)):
            self.log(("Read " + self.unread[g] + " from Tally's Day Book") if g in known
                     else (self.unread[g] + " is no longer listed in Tally"))
        self.unread, self.unread_at = unread, self.clock()

    def unread_due(self):
        return bool(self.unread) and self.clock() - self.unread_at >= min(300, UNREAD_EVERY * 2 ** self.unread_tries)

    def breathe(self):
        """Between the parts of a long read: a moment for the person at the screen, more if typing."""
        self.rest(0.3)
        for _ in range(20):
            if not self.busy():
                return
            self.rest(0.5)

    def held(self, work, limit):
        """True while this piece of work should wait because someone is typing in Tally: a pause
        is looked for now, for a few seconds, then at the next step, `limit` seconds in all."""
        for _ in range(6):
            if not self.busy():
                self.typing.pop(work, None)
                return False
            if self.clock() - self.typing.setdefault(work, self.clock()) >= limit:
                break
            self.rest(0.5)
        else:
            return True
        self.typing.pop(work)  # waited long enough: do it now, and wait again next time
        return False

    def rest(self, seconds):
        if self.stop is None:
            self.sleep(seconds)
        elif self.stop.wait(seconds):
            raise Stopped() from None

    def stage_gone(self, kind, gone, known):
        """Vouchers Tally no longer has (deleted there). A reappearing one is read again."""
        objects = []
        for g in sorted(gone):
            k = known.get(g)
            if k and k["deleted"]:
                continue
            objects.append(dict(kind=kind, guid=g, master_id=k["master_id"] if k else 0, alter_id=k["alter_id"] if k else 0,
                                data=(self.store.object_payload(kind, g) if k else None) or {}, deleted=True))
        if objects:
            self.store.stage(objects)

    def refresh_due(self):
        """The web app asked for vouchers to be read again: at most once a minute for the same ones."""
        wanted = sorted(self.config.get("refresh_guids") or [])
        if not wanted or wanted == self.refreshed[0] and self.clock() - self.refreshed[1] < REFRESH_EVERY:
            return False
        self.refreshed = (wanted, self.clock())
        return True

    def finish(self, job, state, result=None, detail=""):
        self.store.write(job["id"], state, result)
        self.cloud.rpc("tally_bridge_finish", p_job=job["id"], p_lease=job["lease_token"],
                       p_state=state, p_result=result or {}, p_detail=detail)

    def confirmed(self, job, found):
        obj = object_data("Voucher", found)
        self.finish(job, "done", {"guid": obj["guid"], "alter_id": obj["alter_id"]})
        self.store.stage([obj])
        # Tally's change counter moved by this voucher alone, now read: nothing to list for it.
        # Any other change makes the counter differ, and the voucher list is read as usual.
        if self.store.get("mark") == obj["alter_id"] - 1:
            self.store.set("mark", obj["alter_id"])

    def seen_on(self, p):
        """The date Tally had this linked voucher on when last read, if its number is unchanged
        (a new number is checked against the whole year)."""
        copy = (self.store.object_payload("Voucher", p["guid"]) or {}) if p.get("guid") else {}
        if copy.get("number") != p["number"]:
            return None
        try:
            return dt.datetime.strptime(str(copy.get("date", "")).replace("-", ""), "%Y%m%d").date()
        except ValueError:
            return None

    def voucher(self, job):
        p = job["payload"]
        label = SERIES[p["series"]][0] + " #" + p["number"]
        if p.get("company") and p["company"] != self.tally.company:
            raise TallyProblem("This invoice belongs to a different financial-year company. Pairing needs accountant review before posting.")
        previous = self.store.written(job["id"])
        recovering = job.get("recover_only") or previous and previous["phase"] in ("writing", "done")
        self.tally.verify()
        seen = self.seen_on(p)
        found = self.tally.lookup(p, seen) if seen else self.tally.lookup(p)
        if found is not None:
            guid, _, alter = identity(found)
            if p.get("guid") and guid != p["guid"]:
                raise TallyProblem("The invoice number now belongs to a different GUID. Review in Tally Prime.")
            if business_equal(fuel_voucher(found), p):
                self.confirmed(job, found)
                return
            if recovering:
                raise TallyProblem("Posting outcome is uncertain. Review the invoice in Tally, then check again; it will not be posted twice.")
            if not p.get("guid"):
                raise TallyProblem(label + " already exists in Tally with different details. Use Tally version, or assign the next invoice number.")
            if alter != p.get("expected_alter"):
                raise TallyProblem(label + " was edited in Tally after this change was made. Review both versions.")
            if not alterable(found):
                raise TallyProblem(label + " was saved in Tally with details the web editor cannot change safely "
                                   "(cost centres, several bill references or batches). Choose Use Tally version, then edit it in Tally Prime.")
        elif recovering or p.get("guid"):
            raise TallyProblem("Invoice not found after an earlier posting. Review in Tally Prime; automatic recreation is blocked.")
        missing = self.tally.missing_masters(p)
        if missing:
            raise NotPosted("Not posted yet: create " + ", ".join(missing) + " in Tally Prime. It is posted by itself "
                            "within a few minutes once it exists (or correct the voucher here).")
        # The customer's GSTIN, address, PAN… come from the app's Master import (Tally's own
        # ledgers), not asked of Tally. A customer never imported waits for the Master rather
        # than being posted as unregistered.
        g = p.get("gst") or {}
        if not any(g.get(k) for k in ("master_at", "reg_type", "gstin", "state")):
            raise NotPosted("Not posted yet: " + p["party"] + " is not in the app's Master import. Import the Master XML "
                            "from Tally (Home → Import from Tally); it is posted by itself within a few minutes.")
        # Cloud guard is committed BEFORE touching Tally. A lost response is recovery-only.
        try:
            self.cloud.rpc("tally_bridge_begin_write", p_job=job["id"], p_lease=job["lease_token"])
        except CloudRejected as e:
            if "Voucher changed or job lease expired" in str(e):
                return  # edited in the web app meanwhile: the new revision is its own job; nothing was sent
            raise
        self.store.write(job["id"], "writing")
        try:
            self.tally.import_voucher(p, found)
        except NotSent as e:
            raise NotPosted(label + " waits: " + str(e), "retry") from None
        except Rejected as e:
            # Tally said no. Make sure it applied nothing before the voucher is offered for editing again.
            after = self.tally.lookup(p, seen) if seen else self.tally.lookup(p)
            if (after is None) == (found is None) and (after is None or identity(after) == identity(found)):
                raise NotPosted("Tally refused " + label + ": " + str(e).replace("Tally rejected the request: ", "")
                                + ". Nothing was posted; correct it here or in Tally Prime. It is tried again by itself.") from None
            raise TallyProblem("Tally refused " + label + " but its copy changed. Review it in Tally Prime, then choose Recheck Tally.") from None
        readback = self.tally.lookup(p, seen) if seen else self.tally.lookup(p)
        if readback is None or not business_equal(fuel_voucher(readback), p):
            raise TallyProblem("Tally read-back of " + label + " does not match the submitted voucher. Review in Tally Prime.")
        self.confirmed(job, readback)

    def post(self, job):
        """The voucher job. One whose read-back the Day Book has not returned yet is remembered and
        read again by confirm_waiting(), so it never holds up the invoices queued behind it."""
        try:
            self.voucher(job)
        except NotReadYet as e:
            if job.get("recover_only") or self.paused():
                raise  # checked again once the job's lease (three minutes) runs out
            self.progress(str(e))
            self.unconfirmed.append([job, 0, self.clock() + self.waits()[0], self.clock()])

    def waits(self):
        return READ_AGAIN if getattr(self.tally, "filters", None) is not False else (5, 15)  # whole-day reads: fewer

    def confirm_waiting(self, linger=False):
        """Read again the invoices posted but not read back yet, each when it is due. A second pass
        finds the invoice in Tally and only reads it: nothing is ever posted twice. `linger`: with
        nothing else queued, stay for the next one due within a few seconds."""
        # Held for too long (bridge off, PC asleep): its lease ran out and the web app offers it again.
        self.unconfirmed = [e for e in self.unconfirmed if self.clock() - e[3] < 150]
        while self.unconfirmed and not self.paused():
            entry = min(self.unconfirmed, key=lambda e: e[2])
            job, tries, due, posted = entry
            if due > self.clock():
                if not linger or due - self.clock() > 5:
                    return
                self.rest(due - self.clock())
            self.unconfirmed.remove(entry)
            waits = self.waits()
            def look():
                try:
                    self.voucher(job)
                except NotReadYet:
                    # Not beyond 100 seconds: then the job's lease runs out and it is checked again.
                    if tries + 1 < len(waits) and self.clock() + waits[tries + 1] - posted <= 100:
                        self.unconfirmed.append([job, tries + 1, self.clock() + waits[tries + 1], posted])
            self.settled(job, look)

    def watching(self):
        count = self.store.count("Voucher")
        notice = self.store.get("tally_notice")  # e.g. two Tally copies open (guard.py)
        notes = ("Not applied in the web app: " + "; ".join(self.notes) + ". ") if self.notes else ""
        if self.unread:
            notes += ("Waiting for Tally's Day Book to return " + ", ".join(sorted(self.unread.values()))[:200]
                      + " (read again by itself). ")
        return ((notice["text"] + " " if notice else "") + notes + "Watching " + format(count, ",") + " fuel voucher"
                + ("" if count == 1 else "s") + " in Tally; new web vouchers are checked every 5 seconds")

    def changed_in_tally(self):
        """An unchanged $AltVchId means no voucher changed, so the voucher list is not
        scanned (that scan is what slowed Tally for the people using it)."""
        self.pending_mark = self.tally.voucher_mark()
        if self.pending_mark is None:
            return self.clock() - self.store.get("scan:Voucher", 0) >= UNMARKED_EVERY
        return self.pending_mark != self.store.get("mark")

    def step(self):
        cloud_ok = True
        try:
            self.heartbeat("syncing", "Checking Tally")
        except CloudRejected:
            raise
        except ConnectionProblem:
            cloud_ok = False
        if self.stop and self.stop.is_set():
            raise Stopped()
        if cloud_ok and self.config.get("active") is False:
            return self.idle()
        if self.paused():
            self.tally_ready = False
            detail = "Paused while the Tally export script runs; nothing is sent to Tally until it finishes."
            self.status("paused", detail)
            if cloud_ok:
                self.heartbeat("paused", detail)
            return
        bootstrap = cloud_ok and not self.config.get("ready")
        # A manual conflict resolution requires a fresh read, even when AlterID has not changed.
        full = self.initial_scan or bootstrap or self.refresh_due()
        # Tally is asked every 15 seconds at most, later if it answers slowly or someone is
        # typing in it; the cloud queue is still checked every 5.
        if full or self.clock() - self.polled >= self.every and not self.held("read", TYPING_READ):
            self.polled = self.clock()
            self.tally_ready = False
            spent = getattr(self.tally, "spent", 0)
            if self.recovery:
                if self.recovery.ensure():
                    self.initial_scan = full = True
            else:
                self.tally.verify()
            self.tally_ready = True
            if self.initial_scan:
                self.status("syncing", "Bridge " + __version__ + " started; reading the fuel voucher list from Tally")
            if self.changed_in_tally() or full or self.unread_due():
                self.scan("Voucher", full, force_upload=bootstrap)
                # The counter read BEFORE the scan: a change during it is seen next time.
                self.store.set("mark", self.pending_mark)
            self.every = POLL_EVERY if full else min(SLOWEST, max(POLL_EVERY, LEISURE * (getattr(self.tally, "spent", 0) - spent)))
        self.initial_scan = False
        if not cloud_ok:
            self.status("internet_offline", "Changes retained on this PC; uploads resume on reconnection.")
            return
        self.flush()
        if not self.config.get("ready"):
            self.cloud.rpc("tally_bridge_ready")
        if not self.held("post", TYPING_POST):
            self.confirm_waiting()
            start = self.clock()
            while self.claim() and self.clock() - start < POST_FOR and not self.paused():
                self.breathe()
                self.pulse()
                self.confirm_waiting()
            self.confirm_waiting(linger=True)
        detail = self.watching()
        self.heartbeat("online", detail)
        self.status("online", detail)

    def claim(self):
        if not self.tally_ready:
            return False  # Tally closed or busy: queued work waits, nothing is marked failed
        job = self.cloud.rpc("tally_bridge_claim")
        if not job:
            return False
        self.unconfirmed = [e for e in self.unconfirmed if e[0]["id"] != job["id"]]
        def work():
            if job["kind"] == "report":
                self.tally.verify()
                self.finish(job, "done", {"content": self.tally.report(job["payload"])})
            else:
                self.post(job)
        self.settled(job, work)
        return True

    def settled(self, job, work):
        """Do `work` for this job and tell the web app when it could not be done."""
        try:
            work()
        except CompanyNotOpen:
            raise  # closed between checks: the job's lease expires and it is claimed again later
        except NotReadYet as e:
            if int(job.get("attempts") or 0) < READ_TRIES:
                return  # its lease expires and it is checked again; a posting is never repeated
            self.finish(job, "conflict", detail=str(e) + ". Open the invoice once in Tally Prime, then choose Recheck Tally.")
        except NotPosted as e:
            self.finish(job, e.outcome, {"not_written": True}, detail=str(e))
        except TallyProblem as e:
            self.finish(job, "conflict" if job["kind"] == "voucher" else "error", detail=str(e))
        # Network/HTTP failure leaves a leased/writing job for safe recovery after expiry.

    def idle(self):
        """Bridge switched off in the web app: Tally is not read or started. Only report
        requests and the recheck of an uncertain earlier posting are served."""
        if self.claim():
            return
        detail = "Bridge switched off in the web app; Tally is not being read"
        self.heartbeat("off", detail)
        self.status("off", detail)
        self.initial_scan = True  # a full reconciliation when it is switched back on

    def run(self, stop=None):
        self.stop = stop
        failures = 0
        while stop is None or not stop.is_set():
            try:
                self.step()
                failures = 0
            except Stopped:
                return
            except TallyStarting as e:
                # Waiting for people to open Tally is normal: keep checking every few seconds.
                failures = 0 if isinstance(e, TallyWaiting) else failures + 1
                self.status(e.health, str(e))
                try:
                    self.heartbeat(e.health, str(e))
                except ConnectionProblem:
                    pass
            except (ConnectionProblem, TallyProblem, ValueError) as e:
                failures += 1
                if isinstance(e, CloudRejected):
                    detail = "The web app refused the bridge: " + str(e)
                elif isinstance(e, TallyProblem):
                    detail = str(e)
                else:
                    detail = "Connection unavailable; queued work is retained and will be checked again."
                self.status("needs_attention", detail)
                try:
                    self.heartbeat("needs_attention", detail)
                except ConnectionProblem:
                    pass
            delay = min(60, 5 * 2 ** min(failures, 4)) + random.uniform(0, 1)
            if stop:
                stop.wait(delay)
            else:
                time.sleep(delay)
