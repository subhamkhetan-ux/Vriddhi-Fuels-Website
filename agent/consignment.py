"""Consignment-note ingest — the cloud half of the IOCL-invoice automation.

Each run, on the HDFC mailbox (which also receives IndianOil tax invoices), we
look for new mails from ``B2BPRD@indianoil.in`` with a PDF attachment, extract
the invoice fields, and — only for OUR own tank truck — claim a consignment
note in Supabase (idempotent, serial auto-assigned). The /payments app then
lets the user set the reporting date and download the filled Word note.

Everything here is best-effort: a failure is surfaced to the caller as a string
(so it can Telegram-alert) but never sinks the credit-alert ingest. Idempotency
has two layers: a per-mailbox high-water mark in ``seen`` (so we don't re-fetch
old invoices) and the DB claim RPC (so a note is never double-created).
"""

from __future__ import annotations

import datetime as dt
import re

from . import invoice as invoice_mod
from . import state_store
from .config import ACCOUNTS, CONSIGNMENT, LOOKBACK_DAYS

# Separate high-water key so it never collides with the credit-alert cursor for
# the same mailbox.
SEEN_KEY = "consignment"


def _account_token_env() -> str | None:
    for acc in ACCOUNTS:
        if acc["id"] == CONSIGNMENT["account_id"]:
            return acc["token_env"]
    return None


def _note_key(sap_no: str | None, fields: invoice_mod.InvoiceFields) -> str | None:
    """The invoice number the note is filed under: the 10-digit IOCL number. When
    the PDF's file name doesn't carry it, the number printed on the invoice — so
    a mail, a resend and a PDF uploaded in the app all land on the same note."""
    if sap_no and re.fullmatch(r"70\d{8}", sap_no):
        return sap_no
    return fields.invoice_no or sap_no


def _note_from_invoice(msg_id: str, fields: invoice_mod.InvoiceFields, sap_no: str) -> dict:
    sap_no = _note_key(sap_no, fields)
    return {
        # Keyed on the SAP entry number (the PDF filename), NOT the gmail msg id,
        # so a resent invoice (a fresh mail for the same invoice) maps to the same
        # note id and the claim RPC returns it — no duplicate note, no wasted serial.
        "id": state_store.entry_id(sap_no),
        "gmail_msg_id": msg_id,
        "invoice_no": sap_no,
        "invoice_date": fields.invoice_date,
        "tt_no": fields.tt_no,
        # First product mirrors the fields for back-compat/display; ``columns``
        # carries every product line so multi-product invoices fill all columns.
        "product": fields.product,
        "column_key": fields.column_key,
        "qty": fields.qty,
        "columns": fields.columns,
        "value": fields.value,
        "origin": fields.origin,   # loading terminal → note's Place of Origin
    }


def run(seen: dict) -> tuple[int, list[str]]:
    """Scan for new IOCL invoices and claim consignment notes for our own TT.

    Returns ``(created, errors)``. Advances the high-water mark only past
    mails handled without error: a mail that fails (including an invoice
    whose truck cannot be read, so we cannot tell if it is ours) is alerted
    once via ``errors`` and retried next run, never silently skipped. Later
    mails still process; their ids are remembered. Best-effort: problems are
    returned as error strings, not raised."""
    import os

    from . import supabase_sync

    errors: list[str] = []
    if not supabase_sync.enabled():
        # Nowhere to store notes — skip quietly (payments still work).
        return 0, errors

    token_env = _account_token_env()
    token = os.environ.get(token_env) if token_env else None
    if not token:
        return 0, [f"consignment: missing secret {token_env}"]

    try:
        from .gmail_client import build_service, fetch_invoice_mails, pdf_to_text
    except Exception as exc:  # pragma: no cover - import guard
        return 0, [f"consignment: gmail client unavailable: {exc}"]

    acc_state = seen.setdefault(SEEN_KEY, {"high_water": 0, "ids": []})
    after_ms = acc_state.get("high_water") or None
    if after_ms is None:
        cutoff = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=LOOKBACK_DAYS)
        after_ms = int(cutoff.timestamp() * 1000)
    seen_ids = set(acc_state.get("ids", []))

    own_tt = CONSIGNMENT["own_tt"].upper()
    min_invoice_no = str(CONSIGNMENT.get("min_invoice_no") or "")
    created = 0
    try:
        service = build_service(token)
        mails = fetch_invoice_mails(service, CONSIGNMENT["gmail_query"],
                                    after_ms, seen_ids)
    except Exception as exc:
        return 0, [f"consignment: fetch failed: {exc}"]

    blocked = False                      # an earlier mail errored: hold the cursor before it
    for mail in mails:  # oldest first
        try:
            handled = _handle_mail(mail, own_tt, pdf_to_text, supabase_sync,
                                   min_invoice_no)
            created += handled
        except Exception as exc:
            invoice_mod.alert_once(
                acc_state, f"consignment:{mail.msg_id}",
                f"consignment: invoice mail {mail.msg_id} failed: {exc}", errors)
            blocked = True               # retry this mail next run
            continue
        if not blocked:
            acc_state["high_water"] = max(acc_state.get("high_water", 0), mail.internal_ms)
        if mail.msg_id not in acc_state["ids"]:
            acc_state["ids"].append(mail.msg_id)

    acc_state["ids"] = acc_state["ids"][-500:]
    return created, errors


def _handle_mail(mail, own_tt: str, pdf_to_text, supabase_sync,
                 min_invoice_no: str = "") -> int:
    """Extract the first usable own-TT invoice from a mail's PDFs and claim a
    note. Returns 1 if a note was claimed, else 0."""
    names = getattr(mail, "pdf_names", None) or []
    if not mail.pdfs:
        raise ValueError(f"invoice mail {mail.msg_id} has no PDF attachment")
    for idx, pdf in enumerate(mail.pdfs):
        text = pdf_to_text(pdf)
        fields = invoice_mod.extract_fields(text)
        if not fields.tt_no:
            # Cannot tell whose truck this is - it might be ours. Surface it
            # (alerted once, retried) instead of silently skipping.
            label = invoice_mod.mail_label(mail, idx, fields)
            raise ValueError(f"invoice {label} unusable - truck number not parsed")
        # Only our own truck; ignore invoices for other trucks / customers.
        if fields.tt_no.upper() != own_tt:
            continue
        # The SAP entry number (PDF filename) is the invoice's authoritative key —
        # it drives both the anchor check and the note id, so a resend is a no-op.
        sap_no = invoice_mod.sap_entry_no(names[idx] if idx < len(names) else "",
                                          fields.invoice_no)
        sap_no = _note_key(sap_no, fields)
        # Anchor: only number invoices from min_invoice_no onward. Older ones
        # (smaller IOCL document number) were noted manually up to 046 — skip
        # them quietly, they are not errors.
        if (min_invoice_no and sap_no and sap_no.isdigit()
                and int(sap_no) < int(min_invoice_no)):
            continue
        if not invoice_mod.is_complete(fields):
            # A partial parse on our own truck is worth surfacing loudly.
            raise ValueError(
                f"own-TT invoice {sap_no or '?'} parsed incompletely: "
                f"date={fields.invoice_date} product={fields.product} "
                f"qty={fields.qty} value={fields.value}")
        note = _note_from_invoice(mail.msg_id, fields, sap_no)
        claimed = supabase_sync.claim_consignment(note)
        if claimed is None:
            raise RuntimeError("supabase claim_consignment returned nothing")
        return 1
    return 0
