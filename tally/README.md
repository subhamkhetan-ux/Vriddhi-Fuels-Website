# Tally Prime connection

The app now includes **Tally connection & reports**: a Windows bridge, durable voucher queue, Tally data explorer and cached native reports. Apply the separate bridge migration before pairing a PC. See [Windows setup and supported scope](../tally_bridge/README.md). The manual workflows below remain available for installations that have not paired a bridge.

# Vriddhi Fuels — Tally Voucher App

A mobile-first, installable PWA that lets a pump employee create sales vouchers
in seconds and export them as XML for import into **Tally Prime**
(Gateway of Tally → Import Data → Vouchers).

> This is a **third, separate app** in this repo — independent of the Master
> Ledger at `/index.html` and the Indent Management PWA at `/app/`. It lives
> entirely under `/tally/`, is fully static, and has two modes:
>
> - **Multi-employee (cloud) mode** — the intended production setup. A
>   dedicated Supabase project (separate from the indent app's) holds one
>   shared live dataset; every employee signs in with a username+password,
>   sees the same pending vouchers/customers/prices instantly (realtime),
>   and invoice numbers are allocated **on the server inside a lock**, so
>   two employees saving at the same moment can never get the same number.
> - **Single-device (local) mode** — if `config.js` is left with its
>   placeholders, the app runs exactly as before: no login, everything in
>   that browser's localStorage. Fine for one shared counter device.

## Multi-employee setup (one time)

1. Create a **new** Supabase project (free tier) — do NOT reuse the indent
   app's project.
2. In its **SQL Editor**, run [`../supabase/tally-schema.sql`](../supabase/tally-schema.sql)
   (safe to re-run; seeds series counters/prices verified from the daybook).
3. **Authentication → Users → Add user** for each employee:
   email `<username>@vriddhi.local` (e.g. `ramesh@vriddhi.local`), a 6+ char
   password, tick *Auto Confirm User*. Employees sign in with just the
   username + password.
4. Paste the project's **URL** and **anon/publishable key**
   (Project Settings → API) into [`config.js`](./config.js) and deploy.
5. On each phone: open `/tally/`, sign in, Add to Home Screen.

Every signed-in employee has equal rights (create/edit/export/import), per
the owner's decision. All writes go through server-side functions with
sign-in checks + Row Level Security; the anon key alone can read/write
nothing.

## What it does

- **Ledger / Decant glass theme** — warm orange accents, frosted panels and
  product-coloured voucher cards. The header theme button cycles **Dark → Light
  → Auto** and remembers the choice on that device. Desktop shows the products
  side by side; phones keep a single-column layout. Printed bills stay on white
  A4 pages.
- **Voucher entry flow** (customer-first, minimal taps): initiate a voucher
  from the home screen → search & pick the **customer** → optional **vehicle
  number** → **product** (Diesel/Petrol) → **quantity** → **price** (preset
  to the customer's last price for that product, else today's price;
  editable) → **amount** (auto-filled as quantity × price,
  editable). Editing the amount derives the quantity instead (the
  "₹20,000 ka diesel" case) — last-edited side wins, live in both directions.
- **Three independent invoice series**, matching the Tally voucher types
  (all verified against the client's real daybook):
  - Diesel → `HSD CREDIT`, item `High Speed Diesel`, ledger `SALE (HSD)`,
    plain numbers (`1639 → 1640`)
  - Petrol → `MS CREDIT`, item `Motor Spirit`, ledger `SALE (MS)`,
    prefixed numbers (`MS319 → MS320`)
  - XtraGreen → `XG CREDIT`, item `XtraGreen Diesel`, ledger **`SALE (HSD)`**
    (XG books to the HSD sales ledger in Tally), prefixed numbers (`XG6 → XG7`)
- **Fully automatic invoice numbers** — displayed but **not editable** by the
  employee (Tally numbering is "Automatic (Manual Override)", so the app
  supplies `<VOUCHERNUMBER>`). Numbers already present in the pending queue
  or in old vouchers are skipped automatically. The owner can correct the
  counters in Settings.
- **Import Tally XML** (home screen → "⬆ Import Tally XML (DayBook / Master)",
  auto-detects which file was given):
  - **DayBook export** (UTF-16 or UTF-8; Tally artifacts like
    `&#4; Not Applicable` are handled): loads all `HSD CREDIT` / `MS CREDIT` /
    `XG CREDIT` vouchers into **Old vouchers**, syncs all three invoice
    counters to the highest number seen, adds any unknown party ledgers, and
    picks up the latest rates. Cancelled and other voucher types (cash,
    receipts…) are skipped. **Tally is the source of truth**: a voucher
    already in the app with the same series + number is **overwritten** with
    the imported version (even an app-made pending one), so re-uploading a
    fresh daybook reconciles the app to Tally. Uses a plain-text scan rather
    than a DOM parser, so a full-year ~100 MB daybook imports in about a
    second.
  - **Masters (ledgers) export**: adds the ledgers under the **Sundry
    Debtors** group (subgroups such as RCP COMPANIES included) to the
    customer list. The merge is **additive** — existing customers are kept
    and only new ones are added, so re-uploading the whole file whenever new
    customers appear is always safe.
- **Auto-clear old vouchers** (Settings toggle, off by default): when on,
  vouchers older than 2 days are removed each time the app opens (today,
  yesterday and the day before are always kept). Invoice numbering advances
  as vouchers are exported/cleared, so a cleared number is **never reused**.
- **Customer price memory**: a new voucher is pre-filled with the price of
  the customer's last invoice for that product, up to the voucher's date,
  even when that invoice was cleared long ago. The cloud table
  `tally_customer_prices` keeps one row per customer, product and billing
  day (the day's last invoice by number), written by a database trigger on
  every way a voucher arrives or changes: saving, editing an old voucher,
  DayBook import and the Tally bridge. Auto-clear and **Reset ALL vouchers**
  leave it alone; a pending voucher deleted in the app, or a voucher
  cancelled/deleted in Tally, gives back that day's earlier price. Invoices
  Tally has not settled yet are not offered. Saving a voucher never changes
  the default price in Settings. (Cloud mode: re-run
  `supabase/tally-schema.sql` once to create the table; it is filled from
  the vouchers already there. Until then prices come from the kept vouchers
  alone.)
- **Danger zone** (Settings): **Reset ALL vouchers** clears every voucher but
  keeps customers, prices (including the customer price memory) and
  numbering (the next number continues); **Reset
  ALL customers** clears the customer list to start afresh. Both require
  typing `DELETE`.
- **Stock summary screen** (was *Old vouchers*): laid out like Tally Prime's
  Stock Summary. It opens on the products — High Speed Diesel, Motor Spirit
  and XtraGreen Diesel — with quantity (LTR), value and a grand total; tap a
  product for its dates (Tally shows months; the app keeps days), and a date
  for that day's vouchers with a day total. A day opens with **Customer
  totals** — each customer's quantity and value for the day, largest first —
  which folds away (remembered on the device). Voucher cards show the
  customer's full name. Under the day total, **Day Book · Excel / XML**
  downloads that day's vouchers (every product) as Tally Prime exports its Day
  Book — see *Day Book downloads* below. Back steps up one level, like Esc
  in Tally. Values are the stock-item value before round-off; vouchers
  deleted in Tally are listed but not counted. Pending vouchers and old ones
  are both included. The search box on the first level still finds vouchers
  by customer / vehicle / invoice number across every product and date.
  App vouchers moved here after a confirmed Tally import are kept too, so
  the full history stays in one place. Each voucher carries 🧾 to raise its
  customer bill and ✎ to **alter the voucher behind a confirmation** —
  both work on daybook-imported vouchers as well (see below).
- **Round-off is user-entered only** (never automatic): an optional
  "Round off (₹)" field (+ or −) posts to the `R/off` ledger with the correct
  debit/credit sign; party total = amount + round-off. Omitted from the XML
  when zero; values ≥ ₹1 ask for confirmation (typo guard).
- **Vehicle number** is exported into the company's existing Tally UDF
  (`UDF:EIVEHNO`, the "Vehicle No" field at the top of the voucher screen —
  exact structure copied from the real daybook), and shown in lists/search.
- **Party GST details in every export**: each voucher carries the party's
  `PARTYGSTIN`, registration type, state, place of supply, pincode and the
  consignee fields (plus the company's GST identity), sourced from the
  party's ledger in the Master import — so GSTR reports classify the sale
  correctly. Parties without a GSTIN are emitted as Unregistered/Consumer,
  matching how Tally itself records them.
- **Saved vouchers stay editable**: tap any voucher in the day list (or its
  ✎) to reopen it in the entry form — it keeps its invoice number, and
  amount-driven vouchers reopen amount-driven so resaving changes nothing.
  Switching the product while editing assigns the next number of the new
  series and frees the old number for reuse — invoice numbering is gap-free:
  the next number is computed from the numbers actually in use above the
  per-series baseline set by import/Settings.
- **Whole-day, repeatable export**: the home screen shows one day at a time
  (date picker, default today). "Download XML" always produces the complete
  file for that day — every app voucher of the date, including ones exported
  earlier or already moved to old vouchers, but not those the bridge has seen in
  Tally or those of an Excel sheet (they have their own file) — and can be downloaded again and
  again (`Sales_YYYY-MM-DD_Nvch.xml`, vouchers ordered by series + number).
  Duplicate-import management in Tally is deliberately left to the operator.
  After a day is confirmed imported, an optional "move day to old vouchers"
  tidies the list; the day remains exportable afterwards.
- **Tally company name and the financial year**: the XML's
  `SVCURRENTCOMPANY` must match the Tally company, which carries the year
  (`VRIDDHI FUELS (2026-27)`). Tick **Add the financial year automatically**
  in Settings and keep just the name: each day's XML then goes to that day's
  year — `VRIDDHI FUELS (2027-28)` from 1 April 2027 — and the home screen
  shows the company under the download button. Untick it to use the name
  exactly as typed. (Cloud mode: re-run `supabase/tally-schema.sql` once for
  the `company_fy` switch; until then the app says so.)
- **Settings**: company name, per-series last invoice no. + today's price
  (to fix counter drift if vouchers were entered directly in Tally), party
  management, and a read-only table of the fixed Tally names.
- **Customer bill from the voucher** — the tanker-billing module, moved into
  this app: one tap on the voucher screen opens the printable A4 bill with
  every field already filled (see [below](#customer-bill-the-billing-module)).
- **Persistence**: counters, prices, parties, queue and old vouchers survive
  restarts (localStorage). Installable to the home screen; works offline via
  a service worker.

## Customer bill (the billing module)

The tanker-billing module now lives in this app, so the printable customer
bill is raised from the voucher instead of a second app. On the voucher
screen, **"🧾 Create bill — fill the invoice from this voucher"** opens the
bill with every field already filled:

| Bill field | Comes from |
|---|---|
| Date, Vehicle, Quantity, Price/Ltr, Amount | the voucher being created (or the saved voucher you tapped 🧾 on) |
| Product | the voucher's series — Diesel → *High Speed Diesel*, Petrol → *Motor Spirit*, XtraGreen → *XtraGreen Diesel* |
| Customer name, address, GSTIN, P.O. label | the customer's row in the **Tanker Master** sheet of the Master Ledger uploaded to the Ledger app, matched to the Tally party ledger |
| P.O. number | the customer's **open PO from the Ledger app**: the PO the Ledger gives the bill by its *_Bulk sheet's `PO No.` formula (`ledger/js/po.js`): the one PO with enough litres left — when several have, the bill lists them to pick from with one tap (Excel's *Select PO ▼*); with the earlier formula, the first PO in the list with enough litres, counting this app's vouchers the Ledger has not imported yet. Falls back to the Tanker Master row when the customer has no PO list there. Editable; a number typed by hand is kept. |
| Payment / bank block | the same row |
| Density- / Seal No- lines | shown for diesel loads over 3 000 L, exactly as before |
| Bill no. | **the voucher's own invoice number** — `1640`, `MS320`, `XG7` — so the bill and the Tally invoice carry one reference |

**Ledger connection for open POs and customer details.** The Ledger app has its own Supabase project and members list.

*Once for every device (recommended):* the `tally-ledger` edge function keeps one ledger login on the server, so every signed-in Tally user gets the open POs and the Tanker Master with their Tally login alone — no ledger sign-in on any device, nothing that expires. Set it up once:

1. In the **ledger** project: a login on its members list — *Authentication → Users → Add user* (e.g. `tally-reader@…`, strong password), then in the *SQL Editor* `select ledger_add_member('tally-reader@…');`. The loading app's `loading-ledger` login can be reused.
2. In the **Tally** project: *Edge Functions → Secrets* → `LEDGER_EMAIL` and `LEDGER_PASSWORD` (that login), or `supabase secrets set LEDGER_EMAIL=… LEDGER_PASSWORD=…`.
3. *Edge Functions → Deploy a new function* named `tally-ledger`, pasting [`../supabase/functions/tally-ledger/index.ts`](../supabase/functions/tally-ledger/index.ts) (or `supabase functions deploy tally-ledger`).

Only a live Tally login can use it, and only the Ledger's read functions this app needs go through it (`ledger_po_data`, `ledger_tanker_list`, and `ledger_whoami` to check it is set up); nothing in the Ledger is changed and the password never reaches a device. To change it, change the secrets; to switch it off, delete the function.

*Without the function:* signing into this app also signs into the Ledger when the same login is a Ledger member; otherwise the bill screen shows **Connect the Ledger** once per device (the session is stored separately from this app's). Petrol and XtraGreen bills get no PO automatically, as in the Ledger; the open POs are offered in the field's suggestions. Unit-wise customers pick the unit's PO.

The customer details are the Ledger's copy of the **Tanker Master** sheet
(columns Company / HSD / Address 1–3 / Payment 1–5 / PO Label / PO No /
Price Tier), replaced by every **Upload Master Ledger** in the Ledger app and
read with `ledger_tanker_list()`. To change an address or the bank details,
edit the Tanker Master sheet and upload the Master Ledger again. The
`Tanker Billing.xlsm` workbook is not used by this app.

- **Not connected to the Ledger:** the bill still opens and prints, with the
  address and payment lines blank, and says so; **Connect the Ledger** fills
  them in. The last Tanker Master read is kept on the device for when the
  Ledger cannot be reached (marked as such), and forgotten on signing out.

- **Everything stays editable** on the bill screen, and editing a bill never
  changes the voucher, the day's XML export or the invoice numbering — a
  bill and a Tally voucher are two separate documents.
- **The rate is always the voucher's** (and the amount the voucher's), so the
  printed bill and the Tally invoice always agree; changing the customer or
  product on the bill keeps it. The Tanker Master's HSD rate is not used.
- **The bill number is the voucher's invoice number.** Raised from a saved
  voucher it is that voucher's number exactly; raised from a voucher still
  being typed it is the number the app is about to allocate, so save the
  voucher first if it must be guaranteed (in cloud mode the final number is
  assigned by the server on save). Editing it by hand is allowed and the
  screen then says what the voucher's number was.
- **Party ledger → Tanker Master customer matching** ignores case, spacing,
  punctuation and the usual `M/s` / `Private` / `Limited` / `&` variations.
  If a party is not in the Tanker Master the screen says so and offers the full
  customer list to pick from — the bill still prints, with those fields blank
  until one is chosen.
- **Unit-wise customers** (two or more Tanker Master rows that differ only by their
  unit — *SMC Power Generation LTD, UNIT I* and *UNIT II*) offer **only their
  units**, never the whole list. `UNIT II`, `Unit-2` and `unit 2` are the same
  unit. When the Ledger knows the unit (from the customer name, or the
  customer's latest Ledger bill with a unit), that unit is picked and said
  so; it can still be changed.
- **Print / Save PDF** gives the same two A4 pages as before (customer copy
  + greyscale "Receiving Copy"), and **Export Word (.docx)** the same
  editable document.
- **iPhone / iPad**: a home-screen web app cannot open the print dialog and
  has nowhere to put a download, so on iOS every print and PDF button (bill,
  fuel slips, Word export) makes the file first and shows a small **Ready to
  print / PDF ready** sheet. Its button opens the iOS share sheet, which
  has **Print**, **Save to Files**, WhatsApp and Mail. The PDF is made in
  the phone and uses the system's Times New Roman.
- 🧾 next to a voucher — in the day list **or in old vouchers** — raises its
  bill later, including for vouchers that came in from a **DayBook XML
  import**: the import carries the party, date, vehicle (`UDF:EIVEHNO`),
  quantity, rate and amount, and the rest of the bill comes from the
  Tanker Master as usual.

The letterhead, stamp, fonts and `.docx` builder are the files in
[`../tanker/`](../tanker/README.md) (where the old standalone tanker-bill app
lived), referenced rather than copied.

## Day Book downloads

At the bottom of a day in Stock Summary, **Excel (.xlsx)** and **XML (.xml)**
give that day's HSD, MS and XtraGreen credit vouchers as the files Tally Prime
exports from its Day Book — made in the app by [`daybook.js`](./daybook.js):

- **Excel** is Tally's "Sales Register" export cell for cell (company heading,
  Date / Particulars / Vch Type / Qty / Rate / Vehicle / Vch No. / Debit /
  Credit, Tally's fonts, rules, number formats and merges, the total where
  Tally puts it): the file the Ledger app's **Import Sales** reads. Debit is
  the customer amount after round-off; vouchers are by type, then number.
- **XML** is Tally's Day Book XML byte for byte (UTF-16, Tally's field order
  and placeholders), vouchers in Tally's entry order. For every voucher the
  bridge has read, Tally's own copy (kept in the cloud) supplies its internal
  keys (VCHKEY, MASTERID, VOUCHERKEY…) and the customer details Tally printed
  on it (address, PAN, GST registration, VAT dealer type), and its GUID gives
  the order — so the file is exactly Tally's. For vouchers the bridge never
  read, the customer details come from the **Master XML import** (import it
  once more to add addresses and PANs) and Tally's internal keys are left out.
- Checked against real Tally exports of 22-10-2026 and 23-10-2026: given the
  same data the XML is byte-identical (36 vouchers on the 23rd, including two
  renumbered in Tally and a customer that changed GST registration) and the
  Excel identical in every cell. `tests/fixtures/tally-daybook-sample.xml` is
  such an export with every name, address, GSTIN, PAN, vehicle and GUID made up.
- Vouchers deleted or changed in Tally are left out (the count is shown).

## Invoices from Excel

**Invoices from Excel** (home, under *Records & imports*) makes many new
invoices from one sheet, for customers with many bills a day.

1. Once per customer: pick it and **Download template**. It is laid out like the
   staff's own sheets (Date, Vehicle, Amount, RSP, Quantity) and keeps growing:
   nobody clears old days. They type **Vehicle** and **Amount** in the next empty
   row, the **Date** in the first bill of a new day and the **RSP** where the
   price changes; the rows below follow. The rest is locked (no password:
   *Review → Unprotect Sheet*), and Excel refuses a future or earlier date and
   text in a number cell. The cells between two dates only repeat the date
   above; a locked hidden column keeps it, so clearing, dragging or pasting an
   older date over such a cell changes nothing. *Bills* and *Day total* are there to compare with the
   slips. A file holds 6,000 bills. For *Several customers* every row has its own
   customer, product and rate.
2. **Choose Excel file.** One day is billed at a time (**Bills of**): yesterday
   if it still has bills not in the app, else the last day. Older days are
   ignored; correct a bill already uploaded in Tally, not in the sheet. Every
   invoice is shown with the number it will get; nothing is saved yet. Other
   sheets work if their headings are similar (Date, Vehicle, Litres, RSP, Amount).
3. **Save.** The invoices are saved together and one XML file with just them is
   downloaded (*Tally import 26-12-2026 No 7027 to 7030.xml*).
4. In Tally Prime: **Import → Transactions** (Alt+O), pick the file, **once only**.
   With the bridge on, the screen counts the invoices as Tally has them.

- **The bridge never posts them**, it only checks. An invoice is *Waiting for the
  XML import* until Tally holds the very same one (number, date, customer, vehicle,
  litres, rate and amounts). If Tally has another sale under its number, it shows
  under Sync activity (Use Tally version / Assign next invoice number) and nothing is
  overwritten. The bridge watches today's and yesterday's bills; for older ones
  use Import from Tally with that day's Day Book.
- **Never twice.** The file holds only this sheet's invoices that Tally does not
  have; fetching it again asks first, on every device. Not imported yet? *Not in
  Tally yet* on the same screen has the file. The home screen's whole-day XML
  leaves out these invoices and any the bridge has seen in Tally.

- **Numbers.** Invoices are numbered one after another by date, then in the
  order of the sheet, all in one step (`tally_save_vouchers`): all are saved
  or none. If someone saves another invoice meanwhile, nothing is saved and
  the new numbers are shown first. Used numbers are never changed or reused,
  and a repeated Save never creates the invoices twice. Invoices typed in
  Tally itself must wait until all are imported, or they take the same numbers.
- **Amount and round off.** The amount is always what Tally itself calculates,
  Litres × Rate to the paisa, so Tally never changes the rate. The round off is
  always less, never added:
  - *Bill amount only*: the fewest litres (2 decimals) that reach it. ₹2,000 at
    100.74 is 19.86 L = 2000.70, round off −0.70. None if it divides exactly.
  - *Litres and bill amount*: those litres. If they fall just short, 0.01 L is
    added and shown: for ₹2,800, 27.79 L is only 2799.56, so 27.80 L = 2800.57,
    round off −0.57. Litres further off are an error naming the right figure.
  - *Litres only*: whole litres are billed as they are (30 L = 3022.20).
    Otherwise paise are dropped, unless the customer's latest such invoice kept
    them. Typing the exact amount as Bill amount keeps them too.
  The template's grey columns show the same result while typing (from the amount).
- **Checks.** Rows that look already entered (same customer, product, date,
  vehicle and amount) are not ticked. Unknown customers are asked for once. Future dates, another financial
  year, a date going back and unreadable figures are errors. A truck whose bill
  was corrected in Tally that day is not ticked. Old dates, a changed rate, a
  previous day that was never uploaded and a customer missing from the Master
  import are pointed out.
- **Vehicle numbers.** One that cannot be an Indian registration number (state,
  2-digit district with 01 to 35 for Odisha, up to 3 letters without I and O, 4
  digits; BH series too) turns red in the template with the reason beside it, and
  is pointed out in the app. It can still be saved.
- Up to 200 invoices at a time. Cloud mode, also after updating to the XML flow: re-run `supabase/tally-schema.sql`,
  then `supabase/tally-bridge.sql`, once.

## Trial

**Settings → Trial → Start a trial** opens a private copy of today's customers,
prices and invoice numbers in this browser (`?trial`), to try anything, e.g.
Invoices from Excel. It has no cloud and no bridge, and its XML files name the
company `VRIDDHI FUELS TEST`, so Tally cannot import them into the real one.

To see the invoices in Tally, use a copy of the company. A copy keeps the same
name and GUID, so the bridge would take it for the real company: **stop the
bridge first**, open only the copy, and rename it to `VRIDDHI FUELS TEST` before
the bridge starts again. **End trial** removes the copy from the browser.

## Bulk bills & slips

**Bulk bills & slips** (home, under *Records & imports*) prints the tanker
bills and the fuel slips of many invoices at once — the bills as one A4 PDF,
the slips as a separate A5 PDF, since they print on different paper.

- It lists the invoices of **bulk customers** in the chosen dates: customers
  on a bulk ledger in the Ledger app (its `*_Bulk` groups), billed to their
  Tanker Master address. Without the Ledger connection it offers **Connect the
  Ledger** (with the Ledger unreachable, the Tanker Master copy last read on the
  device is used). Invoices waiting for review in Tally are left out
  and counted.
- Invoices are listed **newest first** (date, then invoice number — the PDF
  pages follow the same order), each with the customer's full name and bulk
  ledger, all ticked: untick, use **Select all**, or pick one **Customer** to
  see and print just theirs.
- **Edit** on an invoice changes what prints — bill-to customer (only the
  units for a unit-wise customer), P.O. No., date, bill no., vehicle,
  quantity, price and amount — and **Back to the voucher's details** undoes
  it. The vouchers are never changed. Each bill's P.O. No. is the Ledger's
  open PO, as on the bill screen; a P.O. No. typed here is kept.
- **Tanker bills · A4**: the customer copy and greyscale Receiving Copy of
  every ticked invoice. **Fuel slips · A5**: one slip per ticked invoice, with
  the signature and heading of the Fuel slips screen. Each has **Download
  PDF** and **Print**; Print goes to the browser's print dialog at that
  paper size (on iPhone/iPad, the PDF to the share sheet).

## Fuel slips (Print Bills)

The Ledger app's **Print Bills** — the HSD Bill sheet's A5 credit memo —
for every voucher in this app: pending, exported and old, including the
ones a **DayBook import** brought in.

- **🎫 next to any voucher** (day list or old vouchers) makes that voucher's
  slip and shows it straight away: **Download PDF** or **Print**.
- **On the voucher screen** (a new voucher, or one opened by tapping it or
  ✎ — old vouchers too) **🎫 Download fuel slip (PDF)** and **🖨 Print fuel
  slip** give that one voucher's slip in one tap, from what is on the form.
  For a new voucher, save it first so the slip carries its final number.
- **🎫 Fuel slips — every voucher of <day>** (home, under the XML button)
  makes the whole day's slips; **🎫 Fuel slips — any dates / customer**
  (Records & imports) takes any From..To range and, optionally, one
  customer (exact name, any case).
- Exactly like the Ledger app: one A5 page per voucher, **one PDF per
  customer** (`<Customer> Slips <date>.pdf`; diesel first, then petrol, then
  XtraGreen), **Download all PDFs (.zip)** in a `Fuel Bills <from> to <to>`
  folder, **Print all**, and a PDF / Print / Preview per customer.
- The slip shows the voucher's number, date, customer, vehicle, product,
  quantity, rate and **party total** (the amount the DayBook's Debit column
  — and so the Ledger app's slip — carries).
- **Signature:** *Choose signature* uploads the picture printed above
  "Sign.of Salesman" (where the Ledger app puts its stamp; PNG/JPEG under
  500 KB), *Change signature* replaces it and *Remove* deletes it. The
  **Print the signature on the slips** tick box leaves it off without
  removing it (remembered on that device).
- **Slip heading:** the top of the slip (title, mobile, up to 7 lines) is
  editable under *Slip heading*; until one is saved it prints the standard
  Vriddhi Fuels heading. The first line is the company name: with **End the
  first line with each bill's financial year** ticked (the standard heading
  does) it prints `VRIDDHI FUELS (2026-27)` for bills up to 31 March and
  `(2027-28)` from 1 April — nothing to change for a new year. Untick it to
  print the line exactly as typed.
- In cloud mode the signature and heading are shared by every employee.
  This needs the new `slip_header` / `slip_stamp` columns, so re-run
  [`../supabase/tally-schema.sql`](../supabase/tally-schema.sql) in the
  Supabase SQL Editor once (safe to re-run). Until then the screen says so
  and keeps them on that device only — slips still work.

The drawing and grouping are in [`slips.js`](./slips.js), a port of the
Ledger app's own code (the narrow Pages build serves only `/tally/` and its bill assets);
`tests/ledger_web/tally_slips.test.mjs` checks that both produce exactly the
same slips and PDFs. The PDF and zip libraries (jsPDF, JSZip) load from
cdnjs the first time slips are downloaded, as in the Ledger app.

## Altering an old voucher

Vouchers in **Old vouchers** — both the ones moved there after a Tally
import and the ones a **DayBook XML import** brought in — can be corrected
with ✎, behind a confirmation. This exists mainly so a bill prints right
when the daybook is missing a detail (a vehicle number, say) or a figure
was wrong.

- **The confirmation spells out what does not happen:** the voucher is
  already in Tally and the app cannot change it there.
  - A **daybook-imported** voucher is not part of the day's XML export, so
    it has to be corrected in Tally by hand.
  - A voucher the **app made** and later moved to old vouchers stays in the
    day's export, so re-downloading the day's XML carries the correction —
    the copy already imported into Tally still has to be corrected or
    re-imported there.
- **The invoice number and the product are locked.** The voucher exists in
  Tally under that voucher type and number; renumbering it here would only
  put the two out of step. Everything else — customer, vehicle, date,
  quantity, price, amount, round-off — is editable, with the same
  quantity ⇄ amount behaviour as a new voucher.
- Invoice numbering is untouched: nothing is allocated or freed, and the
  voucher stays in old vouchers with its source.

> **Cloud mode:** this uses a new `tally_edit_history_voucher` function, so
> re-run [`../supabase/tally-schema.sql`](../supabase/tally-schema.sql) in
> the Supabase SQL Editor once (it is safe to re-run). Until then the app
> says so instead of failing silently.

## XML format

The export follows the structure verified against the client's real DayBook
export (see `TALLY_VOUCHER_APP_REQUIREMENTS.md` handoff doc):

- UTF-8 envelope with `SVCURRENTCOMPANY` = `VRIDDHI FUELS (2026-27)`
  (editable in Settings).
- One `TALLYMESSAGE` per voucher, `ACTION="Create"`, Invoice Voucher View,
  Item Invoice mode.
- Sign convention: party debit = `ISDEEMEDPOSITIVE Yes` + negative amount;
  sales/item credit = `ISDEEMEDPOSITIVE No` + positive amount; round-off
  signed by direction. Party + round-off + item always balance to 0.00.
- Quantities as `" 600.000 LTR"` (3 dp), rates as `100.74/LTR` (2 dp),
  amounts 2 dp. Godown `Main Location`, batch `Primary Batch`.
- No GUID/REMOTEID/VCHKEY (Tally assigns them on import). No tax ledgers
  (petroleum products are outside GST).

## First-run verification (important)

Before daily use: create **one** test voucher, download the XML, import it
into a **backup** Tally company, and compare the resulting voucher against a
manually entered one. Only then go live.

## Hosting

Static — serve the `/tally/` folder anywhere (it deploys along with the rest
of this repo on GitHub Pages). On a phone, open it in Chrome/Safari and
**Add to Home Screen** to install.
