# Vriddhi Fuels — Tanker Decanting (`/decant/`)

A phone app for decanting tank trucks into the underground tanks: it knows
what each truck carries (from the IndianOil invoice), reads the tank stock
from the automation's screenshots, picks the chambers for each tank, and
records the stock before and after — so every decantation ends with the
**variation** between what the chambers held and what the tank actually
gained. The reports show per product what was decanted, bought and is still
**in transit**, and the variation by day, truck, product, tank and month; the
**Plan** tab works out the least to dispense from each tank so the loads
you've placed an indent for fit.

It is a separate app (like `/payments/`, `/ledger/`, `/tally/`), installable
as a PWA, in the same glassmorphism style as the payments app.

## One-time setup

The app has its **own Supabase project** — never the payments one, so it
can't use up the payments project's free-tier limits (database, bandwidth,
realtime).

1. **New project** — on [supabase.com](https://supabase.com) create a new
   project (the free plan is fine; it limits how many active free projects
   one account can have, so this may need another account).
2. **Schema** — in that project open *SQL Editor*, paste
   [`supabase/decant-schema.sql`](../supabase/decant-schema.sql) and **Run**
   (safe to run again).
3. **Config** — *Project Settings → API Keys*: put the **Project URL** and the
   **publishable key** in [`decant/config.js`](./config.js) (replacing the
   `PASTE_…` placeholders) and commit. Never a secret / service_role key.
4. Open **`/decant/`** (e.g. `https://subhamkhetan-ux.github.io/Vriddhi-Fuels-Website/decant/`)
   and *Add to Home Screen*.

The payment agent reads `decant/config.js` too, and from its next run (every
~20 min) stores every IndianOil invoice in the new project — it doesn't use the
payments secrets for this, refuses to run if the config points at the payments
project, and runs after the payments work is done: a problem there is only
logged, never a failed payments run. Until the config is filled in, the app
works on one phone only and the agent skips it.

**Moving off the payments project** (the first version used it):

- Each phone that used the app sends its copy — decantations, invoices, tank
  stock, settings, indents — to the new project the first time it opens with
  the new config. A row goes across only if the new project doesn't have it
  yet or has an older version, so a phone that was closed for a while never
  overwrites newer work from another phone; a phone that's offline then
  keeps everything and tries again. Nothing is lost.
- To avoid any "this phone only" gap, put the new project's URL and key in
  `decant/config.js` **before** merging this change — then phones go
  straight from the old project to the new one, still in sync.
- The agent starts over in the new project, so it back-fills the recent
  invoices there too.
- Then run
  [`supabase/decant-remove-from-payments.sql`](../supabase/decant-remove-from-payments.sql)
  in the **payments** project. It drops only the `dec_*` tables, view and
  function.

On the first days the agent also brings in invoices from before the app was in
use; the app offers to **hide invoices from before today** (they were decanted
already), and older ones fold away under *Older* with a *Dismiss all*.

Hiding an invoice (its **⋯** menu) says why, which decides how the reports
count it:

- **Already decanted (outside the app)** / *hide invoices from before today* /
  *Dismiss all* — still a **purchase**, shown as *decanted outside the app*.
- **Not for our tanks** or **Delete** — not counted at all.

## Logins: each phone once, the owner's for Log and Reports

The decant project is for its **members' logins** only: the app's public key
alone reads and writes nothing. Each phone signs in **once** and stays signed
in (Supabase renews the session by itself). The **Log** and **Reports** tabs
open only for the **owner's** login: on a phone signed in with another login,
the owner signs in beside it, and *⚙ → Owner: sign out* shuts the tabs again
while the phone's own login stays. The automatic writers — the payments agent
(GitHub secret `DECANT_SUPABASE_KEY`) and the tank stock server
(`infra/fueltrans/decant-key.sh`) — use the project's **secret key**. The
Payments app's invoice upload signs in here with the Payments login (the same
email and password in both projects).

Set up once in the decant project:

1. **Authentication → Providers → Email**: turn off *Allow new users to sign up*.
2. **Authentication → Users → Add user** (tick *Auto Confirm User*): the
   owner's login (your email, or e.g. `owner@vriddhi.local`, which signs in as
   `owner`) and one for the pump phones (e.g. `pump@vriddhi.local`, signs in as
   `pump`), each with a strong password.
3. **SQL Editor**: run [`supabase/decant-schema.sql`](../supabase/decant-schema.sql),
   then `select dec_add_owner('you@example.com');` and
   `select dec_add_member('pump@vriddhi.local');` (an owner is a member too;
   `dec_remove_member` / `dec_remove_owner` take one off — that phone is asked
   to sign in again).

Until step 3 the app works as before, without logins; after it, each phone
asks for its login once.

## Where the invoices come from

The payment agent (GitHub Actions, `agent/decant.py`) reads every IndianOil
tax invoice PDF in the HDFC mailbox — the same mails the payments app uses —
and stores in this app's own project, for each: the truck (TT) number, invoice no./date/time, each
product with its quantity, **"Comp No(s)"** (which chambers it was loaded
into), its Density@15, the seal/lock numbers, and the truck's **chamber
table** (`PL - cm · DIP - Cm · QTY - kl` at the foot of the invoice).

If a truck arrives before the agent has picked its invoice up (it runs every
~20 minutes), add it on the spot:

- **⬆ PDF** — pick the invoice PDF; the app reads it the same way.
- Or upload it in the **payments app** (*Consignment notes → ⬆ Upload invoice
  PDF*): it appears here under *To decant* on its own, and the payments side gets
  its Credit total and consignment note from the same upload (with no PDF at all, *✎ Type it in* there
  from the paper invoice: it shows here as *typed in*, with our TT's chambers from
  Settings).
- **＋ Add** — type the TT number (one of our own TTs fills its chambers in;
  for a transport TT tap its standard layout or type the chambers), tap the
  product in each chamber.

Each chamber's product comes from **Comp No(s)** on the invoice. When an
invoice doesn't list them, **MS is taken from chamber 1 upward** (C1, C2 …
until the MS quantity) and the other products take the next chambers — you can
change any chamber on the first step.

## Our TTs and transport TTs

- **Our own TTs** — OD23U8210 to start with — have their chambers saved in
  *Settings* (add one there, or with **＋ Our new TT** when adding an indent).
  Their invoices are marked **Our TT**.
- **Every other TT is a transport TT.** Their chambers aren't remembered: a
  transport TT has one of the standard layouts of its size (*Settings →
  Transport TT layouts*), and none is smaller than 20 KL:

  | Size | Chambers from C1 (KL) |
  |---|---|
  | 20 KL | 5+5+5+5 or 4+4+4+4+4 |
  | 22 KL | 4.5+4.5+4.5+4.5+4 or 5+5+4+4+4 |
  | 23 KL | 5+5+5+4+4 |
  | 24 KL | 5+5+5+5+4 |
  | 25 KL | 5+5+5+5+5 |

  The invoice normally carries the chamber table. When it doesn't, the
  truck step offers the layouts of the truck's size that can carry the
  invoice's products in whole chambers — tap the one it is.

## How full a tank may be filled

Our 20 KL IndianOil tanks hold about 21,000 L and are filled up to
**20,500 L**. The automation's ullage is measured to 20,000 L, so the app
counts a tank's **room** as *20,500 L − stock* instead — 500 L more than the
ullage on the screen — everywhere: the tank tiles, the Plan step (which never
plans past 20,500 L), the room check on each truck and the Plan tab. Stock
readings up to that (and beyond, as read) are taken as they are. The limit is
per tank under *Settings → Tanks → Fill up to*.

## Decanting a truck

**Room check.** Each truck under *To decant* shows, for each product, whether
its tanks have room for it now — on each tank's latest stock, keeping the
150 L room margin — the Plan tab's sums for this truck alone:

- **✓ Room now** — which chambers go into which tank, and each tank's stock
  and dip after (what the Plan step will suggest), or
- **Dispense X L first** — how much to dispense from each tank so every
  chamber fits, the least in total, and which chambers then go where.

A truck with no chamber table is planned for any standard layout of its size.
A tank being decanted from another truck isn't counted until its stock after
is read. An old stock reading, and another truck waiting with the same
product, are pointed out.

Tap **Start decanting** on the truck's card:

1. **Truck** — the chambers and their products (tap one to correct it — every
   chamber comes full, there are no part loads, so a chamber can't be marked
   empty; one the invoice doesn't reach is flagged to pick its product; the
   same goes for typing an invoice or an indent), and an optional **density
   check**: type the hydrometer reading and temperature of the truck's sample;
   the app works out the density at 15 °C (ASTM D1250 Table 53B) and compares
   it with the invoice's Density@15 (± 3 kg/m³ by default).
2. **Before** — the stock of the tanks that can take this product.
   **📷 Read a screenshot** of the automation's tank page (one screenshot can
   show all four tanks), or **✎ type** the stock in litres or as a **dip in cm**.
   Every reading shows both the litres and the dip.
3. **Plan** — for each product, type **how many KL go into each tank**; the app
   picks the chambers that make it (tap a chamber to move it or hold it back).
   It starts with a suggestion: as much as fits, the tank with the most room
   taking the first chambers, and never leaving a tank with less than 150 L of
   room unless nothing else fits. The plan **only allows the same product**,
   never more than the tank's **room** (up to 20,500 L), and shows every tank's stock and dip
   after decanting. A tank already being decanted from another truck can't be
   used. Chambers that don't fit, or that you hold back, **stay in the
   truck** — start them into a tank whenever you like on the next screen.
   Then either:
   - **▶ Start decanting into all** — every tank at once, or
   - **Tank by tank** — start each tank when you're ready, e.g. Tank 2 now
     and Tank 3 later.

   No tank ever waits for another to finish: they start and finish on their
   own.
4. **Decant** — at the top, the truck and the tanks as they are: our TT
   (its number and capacity on the tank), a sight glass per chamber, the
   bottom-loading valves, and — as on the forecourt — **one pipe per tank**
   being filled (two tanks at once: two pipes). The pipe sits on one
   chamber's valve and moves to the tank's next chamber once that one is
   empty, in the order the chambers were put in. Moving it takes **0:45**
   (nothing runs meanwhile), and the picture acts it out: an IndianOil
   attendant walks up and the picture zooms in on him. He points up at the
   emptied chamber's sight glass and turns its valve shut. He unhooks the
   hose (a drip as it comes off), carries it to the next chamber and couples
   it (a click). Then he opens that valve and gives a thumbs-up as the fuel
   runs again. He walks off as the picture zooms out, and a caption counts
   the move down ("🔧 Moving the pipe · C2 → C3 · 0:23"). It all runs by the
   clock, so a phone opening the screen mid-move sees him mid-move. Every
   chamber shows full until its turn; the one on the pipe empties over its
   real time while the tank rises by what it gives (the dashed outline is
   where it will end).
   The numbers run with it, every second: above the chamber on the pipe, the
   litres left in it counting down; on the tank, **≈ its litres** counting up
   and what's gone in so far (≈ because they're worked out from the chambers'
   times — the stock after, read from the automation or a dip, is what
   counts). A tank waiting shows its stock before, one settling ≈ where it
   should be, one done its stock after.
   The times are in **Settings → Decanting time**: a 5 KL chamber empties in
   8:15 and a 4 KL one in 7:00 by default; other sizes are worked out on the
   line through the two (4.5 KL: 7:38; OD23U8210's 5+5+4+4+4 KL: 40:30 on
   one pipe, with its 4 pipe moves). Once all of a tank's chambers should be
   empty, its pipe stops flowing. *Next* tanks show a dashed pipe to their
   first chamber, *settling* ones sit at their new level, *done* ones show a
   ✓. The same picture runs on the Home screen's *In progress* card (there
   the pipe just moves over, with no one drawn), and a tank tile being
   filled shows where it will reach. The picture is smooth but kept light,
   so the app stays quick to tap. The attendant moves every frame (up to 60
   a second) and the ripples and flow 30 times a second, and only what
   changes is redrawn. Nothing moves while the picture is scrolled out of
   sight or the app is in the background. A phone that's held up again and
   again while the picture moves steps down to a lighter pace (24 and 10 a
   second), and if that's still too much, to the still picture: no
   attendant or ripples, and the pipe just moves over. Reduce motion on the
   phone gives the still picture too; either way the levels and the pipe
   still follow the clock. Then one card per tank, each
   going *not started → decanting → settling → stock after read* — a tank
   decanting says which
   chamber the pipe is on, what's next and about how long is left, then the
   litres left in that chamber and ≈ in the tank ("C4 ≈680 L left · Tank 3
   ≈10,357 L (+2,650 L)"); while the pipe is moved, where from and to and
   how long that takes ("Moving the pipe from C4 to C5 · 0:32 · about 7:32
   to go"):
   - **▶ Start Tank N**. A tank sells until its decanting starts, so its
     stock before must be from just before it starts: a reading from before
     the first tank started (or over 30 minutes old) is questioned — take a
     new screenshot or type it. The room is checked again with that reading.
   - **✓ Tank N done** — untick any chamber that wasn't emptied (it stays in
     the truck).
   - After the level settles (the app counts down 10 minutes per tank), read
     its **stock after** — **📷 Screenshot** reads each tank's stock before or
     after, whichever it needs, from one picture.
   - **Not now — keep in the truck** leaves a tank not started out; its
     chambers stay in the truck for later.
   - **Still in the truck** — chambers held back in the plan, kept for later
     or not emptied, while the other tanks go on: e.g. C1,2 decanting into
     Tank 3, and two minutes later C3–5 into Tank 2. Pick the tank for each
     chamber (the app suggests: as much as fits, shared so the truck is freed soonest)
     and **▶ Start**. A tank not in use starts — its stock before is checked
     as above, and if a fresh one is needed it waits on the screen with its
     own ▶ Start. A tank of this truck that is still decanting takes the
     chamber too — its pipe moves to it after its other chambers (its stock
     before stays; the result counts every chamber that went in). A tank another truck is decanting into, or one of this
     truck's that is settling or read, can't take more; chambers left when the
     decantation is saved are decanted later with **Decant the rest** on the
     list. The Home screen's *In progress* card says what's still in the
     truck.
   The IndianOil automation blocks sales from a tank while it is decanted, so
   nothing is sold in between: each tank is measured on its own window.
5. **Result** — per tank, with its own times:

   ```
   variation = (stock after − stock before) − chambers' litres
   ```

   negative = the tank got **less** than the chambers held (short). It is **OK**
   within ±0.25 % of the load or ±25 L (whichever is more), **Watch** up to
   twice that, and **High** beyond. Positive (**excess** — the tank got more)
   is good for us and shows in **green** everywhere, still marked by its size
   (▲ *Excess*, ▲ *High excess*). The value at the invoice price is shown too.
   **📤 Share as picture** makes a PNG of the result (the truck, each tank's
   before / after / gain / chambers / variation, and the ₹ value) to send on
   WhatsApp or save. Made **the same day**, on any phone, the picture also
   shows the screenshots behind the stock before / after under the figures —
   each tank's before beside its after, labelled; just one each, the last
   screenshot read that gave the reading used (the same screen read twice
   shows once) — and is then a JPEG. Each screenshot read is kept for its day
   on the phone and, shrunk to 1600 px, in the cloud (the private storage
   bucket `dec-shots` and the `dec_shots` table), so another phone's result
   picture finds it; the tank-stock agent (`tank_stock/`) adds its zoomed
   tank cards there too. The next day they're deleted, here and in the cloud,
   by the first phone that opens the app, and the picture is the figures
   alone.

**Chambers in the wrong tank?** If one tank came out well over and another
of the same product well under, the app works out which chambers most
likely went where from the stock and offers to fix it in one tap (or set it
yourself: *Which chamber went where?*).

**The chambers by the real stock.** While a tank decants, once its stock
has been read since it started (the tank stock agent's live monitoring sends
it every 10 s), the picture and the tank's card go by what the tank has
risen since its stock before: the chambers empty in the pipe's order by
those litres, and the tank shows the litres read (no "≈"). Without such a
reading they go by the chambers' times (Settings).

**Run by the tank stock agent.** A decantation set up on the tank stock page
(`tank_stock/README.md`, "Automatic decantation") is created here and run by
the agent: each tank starts, is done, settles and gets its stock after by
itself, and the result is saved. Its decanting screen says so, with any
question the agent is waiting on. Anything done on a phone meanwhile counts
(the agent takes it over), and "Hand over" on the tank stock page leaves the
rest to this app.

**Monitor tab: the tank stock server.** The same controls as the tank stock
page over Tailscale (`tank_stock/README.md`, "Check or monitor the stock from
the decant app"), for the tanks you tick (each phone remembers its picks):

- **Capture now** — tick the tanks, then
  - **📡 Send for decantation**: what the page's *Capture* then *Send for
    decantation* does — each tank's full figures saved as its latest stock,
    with its card's picture uploaded for the result pictures;
  - **📷 Capture only**: read them without saving.
- **Last capture** — the zoomed cards' picture and each tank's figures (stock,
  dip, ullage, water, temperature, density) with the app's check, and after a
  save whether each tank was saved. **⬆ Upload these to decant** saves a
  *Capture only* (as long as the server hasn't captured again since);
  **⤓ Save image** keeps the picture on the phone.
- **Live monitoring** — *read every* 5–3600 seconds (10 by default) and the
  tanks to watch: their volume comes every so often until **■ Stop** or 3
  hours, and the tank tiles on the Decant tab follow it. A capture meanwhile
  doesn't stop it.

The server looks every half minute, then takes about a minute to connect to
the automation PC; if nothing answers for 5 minutes the tab asks whether the
Mac is on and online. The requests wait in the shared settings, so every phone
sees them and their answers. Pictures are kept for the day, as the other stock
screenshots. While a tanker decants, "Let the tank stock server finish it" on
its decanting screen follows the tanks itself.

## Reading the automation screenshots

The screenshot is read on the phone (Tesseract.js, no server reads it) twice,
cleaned up two ways, and each tank card's figures are checked:

- **volume + ullage = capacity** (20,000 L), and
- **the dip chart** at the card's *Product Height* agrees with its volume.

Two readings that agree fix a misread digit on their own (the badge says
*Fixed & checked*); if nothing agrees you're asked to check the figure, which
is always editable. The card's **Last Updated** time is read too: the app warns
when a before-reading is more than 30 minutes old, and when an "after"
screenshot was taken before decanting finished. Any tank on the screenshot also
updates the **Tank stock** tiles on the home screen (📷 Stock does just that).
Tested on the four sample screenshots, their WhatsApp-compressed and shrunken
copies and a blurred, tilted "photo of the screen": every volume was read
correctly.

**Photos of the screen** (a phone camera instead of a screenshot) work too.
Glare, blur and a cut-off edge are expected:

- **Finding the cards.** They're found by their columns of figures, so a card
  whose "Tank N" heading is cut off or whose grey labels didn't read still
  counts. It's numbered from its heading, from a product only one tank holds, or
  from the card beside it.
- **A closer look.** When a card doesn't check out, each card is cut out,
  enlarged, its light evened out, and read again two ways. Every reading
  counts as a vote, and the dip chart and *volume + ullage = capacity* settle
  between them.
- **The time.** A **Last Updated** line that didn't read gets a second look on
  its own. The tanks on one screen update together, seconds apart, so each
  card's time is checked against the others'; a misread minute or year is
  caught that way. If only the clock reads (its date garbled), the date comes
  from the other cards, or else from the day the photo was taken.

On four real photos of the screen, every tank's volume, ullage, height and
water was read right. 14 of the 16 times read, one of them 33 seconds off; for
the one that didn't, the upload time is used, as the sheet says. Density and
temperature are read as well as the photo allows. They aren't checked against
anything, so look at them before relying on them.

## Dip chart

The app carries the 20 KL tanks' dip chart (`DIP_Chart.xlsm`, 1.0–209.0 cm
every 0.1 cm), which matches the automation's own volumes to within a litre.
One fix was made: the sheet's rows 143.2–143.9 cm all read 15,687.45 L (143.0
cm's value copied down); they're put back on the line from 143.1 to 144.0 cm
(e.g. 143.5 cm = 15,748.49 L). Correct the Excel sheet too. **Settings →
Upload a chart** takes a new chart (.xlsx/.xlsm/.csv, dip in the first column,
litres in the second) for every phone; **📏 Dip → Convert litres ↔ dip**
converts without saving anything.

## Stock by dip

When no automation screenshot can be taken, dip the tanks by hand: **📏 Dip**
on the Decant tab lists every tank — type each one's dip in cm and its litres
(and the room left) fill in from the dip chart as you type. **Save** stores
the tanks typed as readings taken now, for every phone; a tank left empty
keeps its stock, and a dip outside the chart is refused. For one tank, tap its
tile and type its dip there.

## Internal audit: what's behind each stock

Every stock reading keeps where it came from, and the app remarks on it:

- **Proof** — read from an **automation screenshot**, or from a **physical dip**
  (the dip is kept; the litres come from the dip chart). A screenshot figure
  corrected by hand still counts — the automation has its data errors — and
  the screen's own figure is kept with it (*"corrected by hand (the screen
  said 12,519.45 L)"*).
- **No solid proof** — the litres were typed in by hand.

It shows on the tank's sheet (tap a tile), under each reading in a
decantation, as *"✎ typed, no proof"* on a tile or a Log row, on the Result
(each stock's source, and one audit line) and on its shared picture, and in
the Excel / CSV export as three last columns: *Stock before from*, *Stock
after from* and *Stock proof* (Yes / No — typed litres). Nothing is
calculated differently; readings saved before this remark existed carry
their source already. For months older than the phone keeps, the FY export
has the sources once `supabase/decant-schema.sql` has been re-run (it's safe
to re-run).

## Plan: what to dispense before the indented loads

The **Plan** tab answers one question: *how little do I have to dispense from
each tank so the loads I've placed an indent for fit?*

1. **Stock now** — each tank's latest reading: the stock after the last
   decanting, or the last screenshot. **✎ Type** a new figure (litres or a dip)
   or **📷 Screenshot** to update it.
2. **Indents placed** — **＋ Add an indent** for each load, as many as you've
   placed:
   - **Our TT** (the default: OD23U8210, or another of ours from the list) —
     type the **KL of each product**; MS goes from chamber 1 up, then HSD, then
     XtraGreen (tap a chamber to change it). **＋ Our new TT** adds a TT of
     ours with its chambers, kept for next time.
   - **Transport TT** — type only the **KL of each product** (20 KL or more).
     Which truck comes isn't known, so the plan makes room for **every
     standard layout of its size** — 22 KL as 4.5+4.5+4.5+4.5+4 or as
     5+5+4+4+4. Each product fills the whole chambers closest to its KL, MS
     from C1: MS 5 + HSD 17 in a 4.5 KL-chamber TT is planned as MS 4.5 +
     HSD 17.5.

   **✎** changes an indent, **✕** removes it, **Clear all** removes them all.
3. **Off the plan as the invoices arrive** — an indent comes off by itself
   when its invoice comes in during the day: for our TT, that TT's next
   invoice; for a transport TT, the next invoice from a TT that isn't ours
   (the closest in KL first). Only invoices that come in after the indent was
   added count, so a TT's previous trip never clears its next indent. It shows
   under **Arrived** at the bottom of the tab — **Not this one** puts it back
   if the app picked the wrong invoice — and leaves the list a day and a half
   later. The truck's
   card on the Decant tab then shows the room to make for it.
4. **Dispense first** — per product and tank: the litres to **dispense**,
   which chambers go into which tank (for a transport TT, **each way it can
   come**), and the stock and dip after. All the chambers of a product (from
   every indent) are split over its tanks together, picking the split that
   needs **the least dispensing in total**, then the most even, keeping the
   150 L room margin — and for a transport TT, the least that works **whichever
   layout comes**. Chambers go in whole, so the figure can be a little above
   "incoming − room".
5. **Our delivery tankers** — the app reads how full each of our own tankers is
   from the **Loading app**, with no login: its `loading_tanker_fill()`
   function (`supabase/loading-schema.sql`, run in the Loading project) gives
   just the plate, chambers and fill to the publishable key, read again every
   minute. (Until that SQL has been run there, a phone signs in once with a
   Loading-app login instead — which "Log out all staff" in the Loading app
   ends.) It is read-only and
   shows the free space, leaving out **OD15AF5510** (change the list in
   *Settings*). Each tanker has an **available to load** switch: turn it off
   when a tanker can't be loaded now (out on a trip, under repair…). It then
   shows *Not available* (since when, and by whom if the phone has a name
   set), moves to the bottom and isn't counted — the total becomes *Free to
   load*. The switch is kept with the plan in this app's own cloud, so every
   phone sees it; nothing is written to the Loading app. A tanker **sent for
   sale** in the Loading app is off by itself for **6 hours** after — it is out
   on that trip: it shows *On a trip* and until when, and isn't counted. Switch
   it on if it's back sooner; its next sale takes it off again. (The time of
   each tanker's last sale comes with `loading_tanker_fill()`; re-run the
   Loading SQL once for it — until then no tanker is taken off this way.) The diesel card
   under **Dispense first** then says what the tankers available to load can
   take, whether one alone can take it all, and which aren't available — or
   that none is, and the diesel has to go through the pumps.

## Log and reports

- **Log** — every finished decantation of *today, 7 days, this month or last
  month*: **one card per invoice** with a line per tank filled (and the
  invoice's total variation), with filters by truck and product, search, and
  **⬇ Excel / CSV**. Tap a card for the full result and notes; an invoice
  decanted in two goes (part now, the rest later) is still one card, each line
  opening its own go.
- **Reports** — for **this month** (the default), **last month**, **this FY**
  (from 1 April), **all** (this FY and the last) or any dates, and any truck /
  product:
  - a **card per product**: KL **decanted** (by the day it went into the
    tank — except a truck bought in an earlier month, e.g. invoiced on the
    31st and decanted on the 1st: it counts on its invoice date, in the month
    it was bought, with its purchase; the Log still lists it on the day it
    was decanted), net variation, and KL **purchased** (by invoice date) split into
    *decanted in the app*, *decanted outside the app* and **in transit** —
    with each truck in transit: TT no., KL, chambers left, invoice no., date
    and time, and whether it is part-decanted, being decanted now or days old
    (decanted outside the app? hide it on the Decant tab);
  - the variation: decanted KL, net variation, short / excess, how many were
    outside tolerance, the value at invoice price and the worst one; **net
    variation per day** (per month for periods over two months); **every
    decantation** on a timeline against the tolerance band; and tables **by
    truck** (tap one to see only its trips), **by product**, **by tank** and
    **by month**; **⬇ Excel** of the period.

## What is kept

- **Decantations and invoices**: in the cloud, for **this financial year and
  the last** by default (⚙ Settings → *The cloud keeps*: or the last 12 / 6 /
  3 months). The phone keeps this month and last; *This FY* / *All* reports
  fetch the older months from the cloud (compact, via `dec_history`).
- **Monthly log files**: every finished month is an Excel file (Log tab →
  📥 *Monthly log files*; the Log tab's badge counts the ones to download).
  Each holds everything about the month:
  - **Fills**: one row per tank filled, with the stock before and after, where
    each came from, and the result;
  - **Decantations** and **Chambers**;
  - **Density** checks;
  - **Invoices** and **Invoice chambers**;
  - the app's own **totals**, for checking.

  A month edited after its file is flagged *changed — download it again*.
  **This month so far** can be downloaded too, for a look in Excel before the
  month ends. It records nothing and clears nothing; when the whole month's
  file comes, importing it replaces the "so far" one.
- **Clearing**: a month older than what the cloud keeps is cleared from it,
  but only once its file has been downloaded and nothing in it has changed
  since. Nothing is deleted unseen: the old `dec_purge_old()` no longer
  deletes anything. A decantation still open stays, with its invoice.
- **The Excel workbook**: [`EXCEL-WORKBOOK.md`](EXCEL-WORKBOOK.md) is the
  message to give Claude in Excel. It builds a macro workbook that imports the
  monthly files and rebuilds the Log, Reports and Result screens with the
  app's own rules. [`EXCEL-DESIGN.md`](EXCEL-DESIGN.md) is the second
  message: the app's look (glass cards, colours, type, charts) for Excel for
  Mac.
- **Screenshots are kept for one day only**: they're read on the phone and
  the figures are saved. The picture itself is kept on the phone that read
  it (IndexedDB) and, shrunk, in the cloud (bucket `dec-shots`, private:
  fetched with the app's key) for that day's result pictures on any phone,
  then deleted the next day. Run the updated `supabase/decant-schema.sql`
  once for the bucket and table.

### Supabase's free plan

The free plan allows 500 MB of database and 5 GB of downloads a month.

- **Database:** a finished decantation is about 5 KB and an invoice about
  1 KB, so even 100 loads a month is about 10 MB a year. The database is not
  what limits this app.
- **Downloads:** these were the thing to watch. Before, every save on any
  phone made every open phone download the whole two months again. At about
  60 loads a month with two phones open, that was roughly 2–2.5 GB a month,
  growing with the square of the load count.
- **What changed:** now a change downloads just that record, and a phone
  opening the app downloads only what changed. In a test with 90 decantations
  in the cloud, the second phone downloaded 14 KB instead of 1.6 MB for the
  same work.
- **Check it:** ⚙ Settings shows what the cloud holds and what the phone
  downloaded this month.
- **Once:** run the updated `supabase/decant-schema.sql` in Supabase. It adds
  the tiny `dec_months` view (the monthly-file check then needs a few rows)
  and makes `dec_purge_old()` harmless. Without it the app still works, with
  a slightly bigger check once a day.

## Several phones at once

Every phone opening `/decant/` uses the same project (from `decant/config.js`)
and sees the others' work live: new invoices, stock readings, indents (and
their coming off the plan) and the Plan's advice, a decantation in progress (its tanks show as busy, and a second
phone is offered *Continue* rather than a second start).

## Offline

Everything is saved on the phone first. With no signal the pill says
*offline · n to send*; the changes go to the cloud when the connection is
back, and other phones see them live.

## Light or dark

The **◐ / ☀ / ☾** button in the header picks the look on this phone. **Auto**
(the default) follows the phone's own light / dark setting and switches with
it as it changes (e.g. a phone that goes dark at sunset). A tap always
changes what you see: from Auto to the other look, then to the phone's look,
then back to Auto. The same choice is in Settings (*Look on this phone*). It
is this phone's own — not shared with other phones. The decanting picture
keeps its night scene and the shared result picture stays dark in both looks.

## Settings (⚙)

Tank products, capacities and how full each may be filled (20,500 L for our
20 KL tanks), the variation tolerance, the room warning, when
a reading counts as old, the settling wait, the density limit, how many days
of undecanted invoices to list, our delivery tankers to leave out on the Plan
tab (OD15AF5510 by default), the automation's date format (MM/DD/YYYY by
default), the dip chart, and:

- **Tanks** — the underground tanks: **＋ Add a tank**, change any tank's
  number, product, capacity and *fill up to*, or **✕ Remove** one. The tank
  number is the automation's "Tank N", so each needs its own (1–99); there must
  be at least one tank. A removed tank is only marked (↺ *Undo*) until *Save
  settings*. Its decantations stay in the Log and reports as
  *Tank N (removed)*, and a new tank never takes its id, so old figures are
  never put on the new tank — even if it gets the same number. A tank being
  decanted can't be removed or given another product until its stock after is
  read. Every tank uses the one dip chart.
- **Decanting time** — how long a 5 KL and a 4 KL chamber take to empty
  through the pipe (minutes and seconds; 8:15 and 7:00 by default), and how
  long moving the pipe to the tank's next chamber takes (0:45 by default;
  0:00 for none, up to 10 minutes; under 0:12 it isn't acted out). Other
  sizes follow from the two, and a note shows what they make (a 4.5 KL
  chamber, our TT on one pipe with its pipe moves). The decanting picture
  and each tank's time left use them.
- **Our TTs** — one per line with its chambers from C1: `OD23U8210: 5, 5, 4, 4, 4`
- **Transport TT layouts** — one size per line, its layouts split by `|`:
  `22: 4.5+4.5+4.5+4.5+4 | 5+5+4+4+4`
- **This phone** shows the app version it has (`sw.js`'s cache number). The
  app's files are always fetched fresh when there's a signal, so an update
  is in use from the second time the app is opened after it's published.

## Files

| File | What |
|---|---|
| `index.html` | The page and its styles |
| `config.js` | Supabase URL + publishable key of the app's own project |
| `js/app.js` | Home screen, stock screenshots, invoices, settings |
| `js/wizard.js` | The decanting steps, tank by tank |
| `js/shareimg.js` | The result as a picture (PNG) to share |
| `js/shots.js` | Today's stock screenshots, kept for the day (phone + cloud) for any phone's result picture |
| `js/theme.js` | Light / dark look: Auto (follows the phone), Light or Dark |
| `js/scene.js` | The decanting picture: truck, hoses and underground tanks (animated) |
| `js/worker.js` | The attendant who moves the pipe between chambers, in the decanting picture |
| `js/views.js` | Log and reports |
| `js/plan.js` | The Plan tab: stock now, indents placed (our TTs, transport TTs), what to dispense |
| `js/tankers.js` | Our delivery tankers' free space, read from the Loading app (`loading_tanker_fill`, no login) |
| `js/core.js` | The rules: dip chart, chambers, planning (decanting and dispensing), checks, variation, density |
| `js/automation.js` | Reading tank cards out of the screenshot text |
| `js/ocr.js` | The in-browser text reader (Tesseract.js) |
| `js/invoice.js` | Reading an invoice PDF in the browser (pdf.js) |
| `js/report.js` | Report maths (by day / truck / product / tank / month, purchases and in transit, periods, export) |
| `js/charts.js`, `js/xlsx.js`, `js/ui.js`, `js/store.js`, `js/dipchart.js` | Charts, Excel export, UI bits, storage + sync, the dip chart |
| `js/archive.js` | Monthly log files: which months are due, what the cloud keeps, the file's sheets |
| `../agent/decant.py` | The agent side: invoices → `dec_invoices` |
| `../supabase/decant-schema.sql` | The tables (in the app's own project) |
| `../supabase/decant-remove-from-payments.sql` | Takes the `dec_*` tables out of the payments project, if they were ever put there |

Tests: `python -m pytest tests/test_decant.py tests/test_decant_schema.py
tests/test_decant_web.py tests/test_invoice.py` (the web ones run
`node --test tests/decant_web`).
