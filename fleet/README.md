# Shree Shyam Fleet — the Trip Register in the cloud (`/fleet/`)

A web app, in the ledger app's look, for the 10 bulkers that run on contract
with **SS Freight Carrier (SSFC)**. You keep the **Trip Register** workbook in
Excel as before; upload it here (from any phone or computer) and the app shows:

| Tab | What it shows | From the workbook |
|---|---|---|
| **Home** | Kept short for an everyday reader. The date, the fleet in one line (loaded / going to load / idle) and how far the register is updated. Then **the trucks**: a tile each (a small picture, full or empty, where it's going, and its pace: On time / Slow N d / Late N d), and **the one picked shown whole** — the bulker with its load in the tank, how full it is against the best load on the route then, a **load gauge**, a **diesel gauge** (taken of the trip's allotment, and what may still be filled or is owed) and a dark **trip card** (departed → diesel → loaded → refill → unloaded with dates, and the expected arrival). It opens on the loaded truck that's most behind; tap a tile for another. **Diesel slips** opens the truck's sheet: the diesel bar with the balance b/f, every **diesel slip** tagged to the trip (date, slip no., place, ₹/L, litres, amount; incentive greyed, not counted), the **trips before** (the last 8: allotted, taken, balance — tap one to open its own diesel slips), the advances, and buttons to the trip, vehicle, diesel recon and driver. Then *Trips* for the period picked (This month … This FY, All time or Custom months — remembered on this device): trips loaded and unloaded, tonnes, freight, on the road, and a tile per vehicle — its trip count (amber when well under the fleet's average), a dot per trip coloured by its load, tonnes, freight and driver. *Needs a look*: the top 3, with *Show more*. The SSFC balance. *Business*: freight, trips, profit before EMI and net after EMI; everything else (SSFC deductions, diesel, distance, where every ₹100 goes, month by month, vehicles, routes) folded under *More numbers*. | Trip Register, HSD Data, On-Trip Dashboard rules |
| **Day book** | Opens on **Yesterday & today** (most entries go in a day late, plus the morning's). The dates on top — Yesterday & today, Today, Yesterday, Last 7 days, This month, Last month or *Pick dates*, with ‹ › to step back and forth — a truck picker, and for more than a day the totals, a tile per kind. Then **each day as a card, with a separate table for each kind of entry**, its own columns and total: 📦 **Loading** (truck, trip & route, net / gross, freight and load grade), 🏭 **Unloading** (delivered, short), ⛽ **Diesel** (slip no., place, ₹/L, litres, amount, and a small **fill bar**: how much of its trip's allotment had been filled before this slip and after it — red past the allotment; incentive greyed), 💧 **Urea (DEF)** (bought from, place, litres, amount), 💵 **Driver advances**, 🏦 **SSFC payments received**, 🚚 **Trips started** — each linked to its trip, vehicle or account. *Each truck for these days* (folded): loaded, unloaded, diesel, urea, advances per truck — tap one to see only its entries. Anything that looks wrong is **marked on its row** (⚠ wrong trip? / entered twice? / date wrong? / days? / weight? / rate?), with a line on top saying how many. *Today's brief* (folded): the **owner's insight** — **Entries that look wrong** first: more diesel on a trip than its allotment **plus the 120–140 L mid-way buffer** (an entry to check) (naming the fill that probably belongs to the trip before or after, when that one is as far under), the same fill entered twice or a slip no. used twice, a fill dated in another trip of the truck / tagged to a trip it doesn't have / to no trip, an amount ≠ litres × ₹/L or a ₹/L far off the pump's that week, unloading far later after loading than the route's trucks lately take, dates out of order / in the future / a year typed wrong, a load far off the route's, more unloaded than loaded, a rate unlike the route's other trips that month, freight ≠ load × rate, urea or an advance entered twice (the last 60 days; all on screen, the first 12 on the picture); then yesterday's and today's work, trucks late / behind / due / idle, loads and the freight left behind by under-loading, money, diesel recon, dates to check — and the **drivers' instructions in Hindi** for the drivers' WhatsApp group (rules, yesterday, each truck's next stop and the date to reach it by, its pace, load and diesel), both shared as pictures. **Share** gives A4 pages laid out the same way: each day, a table per kind with its heading (repeated when a table runs on to the next page). A trip's undated costs (fastag, tyre, maintenance …) stay on the trip. | Trip Register, HSD Data, Urea DEF, Driver Payment, Ledger |
| **Home → Rates, costs & income** | For every route (or all): **when the rate changed** — ₹ old → new a ton, and the last 40 trips at the old rate against the first 40 at the new one: load, freight, diesel (litres and ₹ a litre), driver, fastag, tyre & maintenance, RTO & documents, other, what's kept — in one sentence and a table. **Where the bhada goes**: the % of freight to each cost and what's kept — overall, by route, by rate period and by month. **Month by month**: rate a ton, pump price, diesel ₹ and litres a trip, driver a trip, kept a trip and as % of freight, load — small charts and a table. | Trip Register, HSD Data |
| **Trips** | Every trip, newest first: one-tap filters (on the road / unloaded / short weight / under-loaded / diesel fill missing / loss before EMI / dates to check — a single scrolling row on a phone), a search box (trip no., truck, remarks), and truck / month / route folded under *Filter by*. Tap a trip for its timeline, weights, the full bhada → SSFC net → income working, diesel issued vs allotted, its HSD fills and urea. | Trip Register, HSD Data, Urea DEF |
| **Vehicles** | A card per vehicle (status, net, freight, before EMI, diesel recon); tap for its month-by-month, EMI, km and mileage, trips. | Trip Register |
| **Vehicles → Performance** | Every trip against the trips on the **same route that started within ±10 days** (±21 when few): days to get loaded, the loaded run, idle after unloading, diesel fills. **Behind on the road now** (a vehicle past the route's recent best, or others that started with it already further on — with the driver's name, to call him). Vehicles ranked by days a trip faster / slower than their peers, **⚠ Underperforming** (≥ 1 day a trip slower than the typical peer, or 40%+ slow trips), *Slipping* (≥ ½ day), *★ Top*; days and freight lost; stage by stage; **by driver** — the trips each driver drove, on whichever truck, ranked the same way; the slowest trips with the stage that lost the time and who drove. | Trip Register, HSD Data, Driver Payment |
| **Drivers** | Each trip: driver salary − your advances = what SSFC should pay; trips SSFC paid more; **overpaid drivers** (each driver's spell on a vehicle, with Driver Debit as money owed back); **each vehicle's driver now** (the drivers list); **driver changes** — who took over which truck on which trip; **advances paid by driver** with the notes typed beside them. A vehicle's drivers page lists every spell with its trips and advances; a trip shows its driver and the advances paid during it. | Trip Register, Driver Payment + Setup → Routes |
| **Tyre & Fastag** | **Tyre bill check**: SSFC bills tyres at **₹0.26 a tyre a km × 18 tyres + 18% GST = ₹5.52 a km** run (rate, GST, tyres and the tolerance are set in Setup → *Tyre bill*). For every vehicle in the tyre analysis and every month: what it should be for the km it ran (its trips' RTD added up), what was charged, the difference (₹ and %), and the km the bill works out to — a grid coloured *over* / *under* by more than the tolerance (10% to start with: a month's bill can run that far off the trips loaded that month) or *within*, totals per vehicle and month, and the months to check (over, under, not billed, billed twice). The month not billed yet isn't counted. Then SSFC's monthly charges per vehicle, judged by **how much each vehicle ran that month**: its trips' round trips (RTD — up and down km, from the Rates sheet's *RTD/Trip in Km* or Setup) added up. The grid shows each vehicle-month's **₹ a km** with the charge and the km run under it (darker = more a km), each vehicle's total km and ₹ a km, the fleet's km and ₹ a km per month; the tiles the km run and the fleet's ₹ a km. A month is **out of the usual trend** when its ₹ a km is well above / below both the fleet's that month and the vehicle's own last six months, or the charge is booked twice. Until nearly every trip has its distance it goes per trip (fastag) / per month (tyre); a month with a trip of unknown distance isn't judged. Each vehicle's first two months aren't judged. Vehicles can be switched out of either analysis in Setup. | Trip Register, Rates |
| **SSFC** | What SSFC owes (with and without GST), how much should come in the SSL account vs be settled in cash, every invoice cleared oldest first with its age, earned vs received by month, payments received, the Bridgestone notes. | Ledger sheet |
| **SSFC → Check SSFC's monthly statement** | Add SSFC's monthly account — the **Excel file** (with its expense / bill sheet and LD sheet) or the **PDF** for older months; several at once, any order. It's read **whatever its layout**: the trip tables found by their heading rows (row 3 or 4, any sheet), every column by its heading, deduction lines by their label in any column, the bill sheet by what's in each column (with or without a header), dates typed as text / month-first / saved day-and-month swapped read the right way round, **DEF / AdBlue however it's spelt** (AD BLUE, URIA, CLEARLUE, DEF bucket, TATA TARINI …). Each month is then checked line by line against your books, **what SSFC owes you or must explain first** with the ₹ (the month chips show it): their own arithmetic (each fill, row total, subtotal, net); trips paid / missing (bad once the next month is in and it isn't there either) / paid in another month / not in your register; the **rate** (grouped by route, naming the route it is the rate of when it's another one's); loading weight; unloading weight (a shortage SSFC could charge); **diesel, trip by trip** — each SSFC trip is paired with your trip by its loaded weight, and SSFC's diesel on it in ₹ (its pump *cash* is diesel bought for cash, whose litres aren't on the statement) set against the fills from SSFC tagged to that trip in HSD Data (the register's SSFC Diesel P / Q before HSD Data logged them; Vriddhi litres at ₹0 aren't counted as charged): SSFC charged more, yours is more (a fill entered twice / on the wrong trip / to be charged later), a fill on the next or last trip (one line: retag it), or P / Q to correct — with a *Diesel, trip by trip* table; cash office; every deduction against **the bills behind it**, head by head (driver fooding counts under over / unload, documents under maintenance); an **EMI deducted**; new labels to prove (*HYDRA*, *ACCIDENTAL CHARGE*, *GPS LOST* …); **RTO entry** above what most vehicles pay; the **tyre** deduction against the tyre rule for the km run; bills **twice** (in the month, or the same bill no. in another month's statement); one bill naming several vehicles; **DEF**: every DEF bill paired with a refill bought from SSFC in the Urea DEF sheet (same vehicle, ±3 days, across all months added) — no refill of yours, a refill of yours from another seller that day (charged twice?), or a higher price; **LD** days against your loading / unloading dates; your register's deduction columns and SSFC Net, and the Ledger's net, against the statement. Then each vehicle, the DEF table, and every trip (matched to your trip), deduction line and bill. **Settled**: once a month is dealt with, *Mark it settled* (or, in one tap, every month before the latest) — its findings fold away, its chip shows ✓ instead of the ₹ and it stops counting; a single finding you've claimed or explained can be ticked **✓ Settled** on its own (it moves to a folded *Settled* list, struck through). Either can be **reopened**. A settled finding shows again if the books or the statement change what it says. **Share** gives what's still open as pages. The statements (and what's settled) are kept in the fleet project's private storage (`fleet-uploads/ssfc/<month>.json`), not in this repository. The Excel macro `macros/SSFC_Recon_v9.bas` does the same checks for one month and posts the statement into the Trip Register (see `macros/README.md`). | SSFC's statements; Trip Register, HSD Data, Urea DEF, Rates, Ledger |
| **Loans & EMI** | The trucks' loans, from the **banks' EMI schedules** — add the PDFs the bank gives (HDFC's *Repayment Schedule*, ICICI's *Amortisation schedule*; several at once): the app reads every instalment (date, EMI, principal, interest, balance), the account no., amount, rate (worked out from the schedule when it isn't printed) and tenure, and suggests each loan's truck from the EMI the Trip Register charges it a month — check and pick, then save. **Every EMI due till today counts as paid**; tap one on its loan to mark it **not paid** (or paid again). Trucks are shown by their full number. **Paid and still to go** at a glance: a ring with the % of everything the loans cost (principal + interest) paid so far, and a bar split four ways — principal paid, interest paid, principal to go, interest to go — with the amounts and the EMIs left (on each truck's card too). For the fleet, each bank and each truck: principal repaid and still owed, interest paid and still to pay, EMIs paid of all, this month's EMIs and the next, what's marked not paid (also on Home's *Needs a look*), the last EMI; month by month, every EMI split into principal and interest — paid months solid, months to go faded; each loan's full schedule. A schedule that's a **scan** (no text to read) is **typed in** instead — the amount, EMI, number of EMIs, first EMI date and, to match the bank to the rupee, the last EMI (and the first EMI's interest when the loan was paid out mid-month): the app works out every EMI the way the bank does (interest on what's still owed, rounded to the rupee; the rate from the last EMI, else the rate given, else the EMI). **Any vehicle** in the firm's name can have its loan here — type its number; it needn't be on any trip. **Share** opens a picker: tick the vehicles (all to start; All / None) and, if wanted, *add each loan's EMIs* (ticked when one vehicle is picked) — the pictures are for those vehicles only: paid and still to go, by bank, each vehicle, and each loan's EMIs marked paid / not paid / to pay. Each loan's page has its own Share, for that vehicle. The schedules are kept with Setup's settings in your Supabase — not in this repository. | the banks' EMI schedules (PDF) |
| **Diesel** | Litres and ₹ by pump (SSFC / Vriddhi Fuels / SSL Own Filling / Extra / Other), per month and per place; the diesel recon per vehicle and trip by trip; urea by vendor. | HSD Data, Diesel Recon / Recon Engine, Rates, Urea DEF |
| **Share** (⇪ on each screen) | Data-rich pictures in the app's look, like the Ledger app's — **Share** (WhatsApp …), **Download**, or one **PDF** of the pages. **SSFC account**: what SSFC owes (with / without GST), every pending invoice with its age, month by month, every payment. **Vehicle statement** for the period chosen: every trip by month with freight, SSFC cut, own costs and net, where the freight went, the diesel recon; or the **diesel recon** trip by trip. **Trip**: the bulker drawing, dates, weights, the money line by line, each diesel fill, the driver's advances. **Driver**: his spell on the truck — trips checked against salary, every advance with its note, trips driven (to send to the driver). **Fleet report** for the period: by vehicle, route and month, SSFC today. **On the road now**: every bulker with its route, stage and pace. **Every SSFC card** also has its own ⇪: the invoices, earned vs received and payments on the SSFC screen; the findings (as filtered), each vehicle, diesel, DEF and one vehicle's trips, deductions and bills on the statement check. One picture, as tall as the card. | everything above |
| **Diesel per trip** | Every trip against its allotment (route diesel + overload − underload; the route's diesel until it's loaded): **allotted, taken** (the fills tagged to it: SSFC's diesel + our own bought for the trip when SSFC can't supply — *OWN DIESEL for Trip*, shown apart with its cost; *Own Diesel Extra* is the drivers' incentive diesel, settled, and isn't counted), **to take, extra** over the allotment, what it **carries in** from earlier trips (extra taken before is owed and comes off the next trips), what it **may still take**, and the **balance** it leaves — on the trip page (with a bar), each road card on Home, the vehicle's diesel page, and **Diesel on the road now** at the top of the Diesel tab (extra owed in litres and ₹, trucks over their allotment now, still to fill). **Fills that may be missing**: a trip with far less diesel tagged than allotted (under 75% of it and 100 L+ under the route's usual) — or a truck on the road past its usual refill day with none entered — is flagged on the trip, in the trips list (*Diesel fill missing?* filter), Home's road cards and a list on the Diesel tab (by month, for the monthly reconciliation); normal savings (to ~20% under) aren't. The owner's insight has a Diesel section and every truck in the drivers' Hindi instructions gets its diesel line (“अब X लीटर और ले सकते हैं” / “ज़्यादा लिया डीज़ल अगली ट्रिप में कटेगा”). **Mid-way buffer** (Setup → Diesel recon, 120–140 L): diesel filled at Muniguda over the allotment so the truck can unload at BALCO and get back to Muniguda without refilling at congested Korba — always 120–140 L (2 L either side is rounding). Over the allotment by that much is planned: amber, "comes off the next trip". **Less over is the driver's extra** — red, deducted in the next trips (the owner's insight lists them). **More is an entry to check** — red and flagged under *Entries that look wrong*. An owed balance past the buffer is red too. | Trip Register, HSD Data, Recon Engine |
| **Loads** (everywhere) | The RTO overload fee is paid, so **fuller is better**: each load is graded against the best load on the same route around the same time (±15 days) — *full* (green, ≤ 0.5 T below), *near full*, *under* (amber, ≤ 3 T), *well under* (red) — with the freight it left behind (gap × rate). Gross over the RTO 56 T shows green (“overload · RTO paid ✓”), under it red; the bulker hatches overload green. Trips list colours and an *Under-loaded* filter, the vehicle's “load vs the best”, the day book and the share pictures use the same. | Trip Register |
| **Setup** | **Upload** the workbook (preview with checks → Save). **Routes**: for every loading port × destination, the distance (km), the driver salary per trip and the diesel allotted — with an optional *From month* for a change, and *Paste from Excel*. **Vehicles in the analysis** (tyre / fastag switches). **Driver pay** options (Extra Own Driver Pay settled by default; does Driver Debit count). **Diesel recon**: the workbook's Recon Engine (default) or the diesel set here for every trip. **Tyre bill**: the rate a tyre a km (₹0.26), GST % (18), tyres per vehicle (18) and the % a bill may be off before it's flagged (10). | the database |

Our **bulkers are drawn** the way the Loading and Decanting apps draw our
diesel tankers: a navy livery band on top (the logo, SHREE SHYAM LOGISTICS and
*Driving Your Progress*), then one big **sight glass** over most of the mustard
V-belly tank, filled from the bottom with the alumina (white powder, heaped
under the three hatches) up to the trip's weight, with the tonnes written on
it; the twin navy stripes run along the belly, with a white Tata Signa tractor
and a tri-axle under-frame. The glass reads gross weight like a gauge — 40 T at
the bottom (every load is well over that), the register's highest gross at the
top — with the **RTO passing weight (56 T)** as a dashed red line, any weight
over it hatched amber, and *62 T rated* marked. They're on each vehicle's page
(now carrying / last load, poured in), each trip and the *On the road* picture
(Home shows the picked truck's, with a small flat picture for each of the others). A trip's page also lays it **side by side with the others that
started with it** — start, every diesel fill, loading, unloading — the
quickest highlighted.

On a phone the tab bar holds **Home, Day book, Trips, Diesel and More** (with
icons); *More* opens a sheet with Trucks, Drivers, Tyres & Fastag, SSFC
account, Loans & EMI, Setup and the Ledger app. A computer shows every tab.

Everywhere: the **Shree Shyam Logistics logo** (a glowing animation on Home and
while loading, the header, sign-in, the app icon), and **light and dark** —
the button in the header goes *Auto* (follows the phone / computer) → *Light*
→ *Dark*, remembered on that device.

## Rates, costs & income over time

The Trip Register is the truth for every past trip: its own rate per ton,
diesel and driver pay as recorded (rates, diesel prices and salaries changed
over time). For comparisons each trip's freight is split into diesel, driver,
fastag, tyre & maintenance, RTO & documents, other (urea, misc, shortage),
**yearly** (insurance, permit, road tax, Fleet Edge — an own misc / document
entry whose remarks say so) and what's **kept**. SSFC books fastag, tyre,
maintenance and RTO entry once a month per vehicle on whichever trip was
running, so each vehicle's month of those is spread evenly over its trips that
month (totals unchanged). Own misc entries go by their remarks: a tyre buy to
tyre & maintenance, a repair to maintenance. *Kept before yearly costs & EMI* is
the like-for-like figure. The running month is left out of the charts until
it's complete.

## A vehicle on the road

- **Stages** come from the diesel fills logged in HSD Data. Every route runs
  the same way — departure (often a small top-up), the outbound fill (Muniguda
  on our routes), loading at the port, the return refill, unloading — so for
  each route the app learns from the last 150 days where the outbound and
  return fills happen and on which day of the trip each step comes: the
  **best** (the quickest tenth of trips), the **usual** (the median) and each
  vehicle's **own best**. A fill of under 100 L is a top-up, not the outbound
  fill; a vehicle past the usual loading day without a loading date is
  *waiting to load*.
- **Pace**: the steps done so far, and the next one if it's overdue, against
  those days — *on the best pace*, *N d behind the best* (amber), or *late* —
  a day or more behind the usual (red).
- **Projected income** of the trip: freight (loaded × rate, or before loading
  the vehicle's usual load × the route's rate) − diesel (every fill logged for
  the trip + what the route usually still needs, at the last price) − the
  driver's salary (Setup, else the Rates sheet's *Driver Payment*, else what
  the route usually costs) − urea (as logged, or the average) − own misc
  logged on the trip. It is the **trip's own** income: SSFC's fastag, tyre,
  maintenance and RTO come once a month after a number of trips, and the EMI
  is monthly, so neither is charged to a single trip — they're shown apart
  (the vehicle's usual a month). A yearly cost booked on the trip (road tax,
  insurance, permit, fitness … in the remarks) is left out too.
- **Distance**: a route's round trip in km comes from Setup, else the Rates
  sheet's *RTD/Trip in Km*.

## The rules (the workbook's own)

- A trip counts in the **month it was loaded** (the sheet's *Month* column).
- The workbook's saved values are used as they are (Trip Bhada, SSFC Net
  Amount, Income/Trip, the SSFC diesel looked up from HSD Data…). If a cell has
  no value, the same formula fills it: bhada = load × rate; SSFC net = bhada −
  SSFC diesel − driver SSFC payment − SSFC misc − fastag − maintenance − tyre −
  less over/unload − RTO entry − RTO challan − shortage − document expense;
  income = SSFC net − extra HSD − own diesel − urea − extra driver pay − trip
  driver payment − own document − own misc − installment.
- **EMI** is charged to one trip a month, so the app shows *profit before EMI*
  next to *net after EMI* (Income/Trip) everywhere.
- **SSFC account**: SSFC net + GST, less everything received (paid in the SSL
  account + own diesel + cash), clears the not-invoiced months first and then
  each invoice oldest first — the Ledger sheet's clearance table. *To come in
  account* = invoices with GST − paid in account; *to settle in cash* = GST +
  the cash balance.
- **Diesel recon**: for every trip the Recon Engine sheet covers, Excel's own
  figures are used (the underload rule changed from 56 T to 58 T during the
  year and some allowances are typed by hand). Trips after the end of that
  sheet get the newest rule: the route's diesel (Rates) + 5 L a tonne over
  58 T gross − 5 L a tonne under the underload limit (not from Gangavaram);
  issued = SSFC litres + own trip litres.
- **Distance** of a trip = empty from where the vehicle unloaded last to this
  trip's port + loaded from the port to the destination (a route's distance
  counts both ways). Mileage = that km ÷ the trip's diesel.
- **Driver pay** (Setup → Routes sets the salary; until then the Rates sheet's
  *Driver Payment* is used where it has one): SSFC should pay salary − Trip
  Driver Payment (your advance). *Extra Own Driver Pay* is the extra promised
  for those trips — on top of the salary and settled — so it's left out of the
  check (Setup can count it as an advance instead); it still counts as a cost
  in a trip's projected income. Only trips from the month set in Setup
  (*Check driver pay from*, this month by default) are checked: older ones are
  as the Trip Register has them, settled. A trip with no driver payment logged
  yet waits until there is one. A driver is
  *overpaid* when, over his spell on the vehicle, SSFC + your advances + Driver
  Debit is more than the salaries earned (₹500 slack); differences up to ₹100 a
  trip are ignored (both in Setup).
- **Who drove which trip** (Driver Payment sheet): the Trip Register's Trip
  Driver Payment adds up the advances paid on a vehicle between a trip's start
  and the vehicle's next trip start, so the drivers paid in that window drove
  it — the last one, when there are two (a new driver takes his first advance
  on his first trip). A trip without an advance keeps the driver before it;
  trips before a vehicle's first advance get its first driver. A payment noted
  as a settlement (security, bonus, balance, voucher clear, last trip …), a
  former driver paid once more while the new one carries on, and a payment to
  someone driving another truck at the time don't change who's driving.
  Names are matched loosely (Rafiq / Rafik, Ramesh / Ramesh Kumar) and
  shown as the drivers list spells them; the drivers list is who drives each
  truck now. Only names are read from it, not licence or bank details. The
  upload preview checks the advances add up to the Trip Driver Payment
  column. A workbook without the sheet falls back to remarks saying "New
  Driver" / "Driver Changed".
- **Tyre / fastag trend**: a month is flagged when its charge is over 1.3× the
  fleet's rate that month *and* over 1.3× the vehicle's own trend (its last six
  judged months), by at least ₹5,000 (tyre) / ₹2,500 (fastag); or under 0.6×
  both (not for the latest month — it may not be booked yet); or booked twice.
  With no history of its own yet, only a 1.6× gap from the fleet counts.
- On upload the app checks itself against the workbook: the SSFC total against
  the Ledger sheet's *TOTAL* and the recon against the *Diesel Recon* total
  (✓ when they match). It also lists trips whose dates can't be right (unloaded
  after today, before loading, or more than 60 days on the road — usually a
  day and month typed the wrong way round).

## Where the data lives

In **its own Supabase project** — not the ledger's or any other app's — in
`fleet_uploads` (the uploads; the newest 10 are kept) and `fleet_settings`
(Setup). Nothing is readable with the public key, and a login must also be on
the `fleet_members` list, which only the SQL Editor can change.

No trip data is ever written to this repository: the workbook is read in the
browser and only the figures the app needs are saved to the database.

## One-time setup

1. **Create a Supabase account and project** (supabase.com → *Start your
   project* → *New project*), e.g. `shree-shyam-fleet`, region **Mumbai
   (ap-south-1)**. Keep the database password somewhere safe (the app never
   needs it).
2. **Create the tables:** in that project, **SQL Editor** → *New query* →
   paste all of [`supabase/fleet-schema.sql`](../supabase/fleet-schema.sql) →
   **Run**. (Safe to run again; updates to this file are applied the same way.)
3. **Turn off public sign-ups:** Authentication → Sign In / Providers →
   switch off **Allow new users to sign up**.
4. **Add your login:** Authentication → Users → **Add user** → *Create new
   user* (email + password, tick *Auto Confirm User*). Then in the SQL Editor:

   ```sql
   select fleet_add_member('you@example.com');
   ```

   Repeat for anyone else who should use the app; `fleet_remove_member`
   takes a login away.
5. **Connect the page:** the project's **Connect** button (or Project
   Settings → API Keys) shows the **Project URL** and the **publishable**
   (anon) key — put both in [`config.js`](./config.js), or send them to Claude
   to do it. Both are meant to be public. **Never** use the `service_role` /
   secret key.
6. Open **`/fleet/`**, sign in, **Setup** → upload the Trip Register →
   **Save**; then **Setup → Routes**: each route's distance, driver salary and
   diesel → **Save setup**.

Until step 5 the page shows these steps, **Try the demo** (`/fleet/?demo`,
made-up data) and *open a Trip Register just on this device* (nothing saved).

## Day to day

Keep entering, editing and deleting trips, advances, HSD, urea and the SSFC
ledger in Excel. Save the workbook, then upload it here (from the phone too).
Or let the Mac send it: the Google Drive sync on the Mac (`vriddhi_gdrive.sh`,
run by *Vriddhi 3 — Google Drive.command*) also uploads the Trip Register to the
fleet project's private storage (bucket `fleet-uploads`, members only — made by
`fleet-schema.sql`) whenever it changed. **The app saves it by itself** as soon
as it's open (and when it comes back into view) — unless the usual check finds
something that stops a save (fewer trips than saved, say): then the bar **New
Trip Register from your Mac** asks you to **Review & save** (**Not now** hides
it until the next upload). The script signs in as a
fleet member with the password kept in the Mac's Keychain
(`security add-generic-password -s vriddhi-fleet -a "<email>" -w`).

- **Each upload replaces the saved data as a whole**: the app shows exactly
  what the file has, so an edit or a deleted row in Excel is reflected as it
  is. Nothing is merged, so nothing goes stale. The newest 10 uploads are kept
  in the database.
- **Before saving, the preview checks the file:**
  - Excel error values (#N/A, #VALUE! …) in a column the app reads;
  - half-filled rows: a trip without a vehicle, or an advance without a date
    or vehicle;
  - the same trip twice;
  - a trip without a start date;
  - Gross Weight, Excess/Short, Trip Bhada, SSFC Net Amount, Income/Trip and
    Trip Driver Payment that don't match their formulas (Excel not
    recalculated, or a formula typed over);
  - advances on a vehicle with no trips, dated before its first trip or after
    today;
  - recent one-off driver names (a possible misspelling);
  - the drivers list naming two drivers for one truck.
- **It also shows what the file changes against what's saved right now**
  (fetched at that moment, so another device's upload counts):
  - trips added, edited (field by field, old → new) and deleted; trips are
    matched by vehicle and trip number, so inserting or deleting rows doesn't
    confuse it;
  - advances, HSD fills, urea, Ledger and drivers-list entries added and
    removed.
- **Saving is stopped until you tick "save anyway"** when the file looks like
  an old copy or is missing data:
  - a sheet that's saved now is empty;
  - its newest trip is older than the saved one;
  - 3+ saved trips are missing;
  - 3+ trips lost a loading / unloading date or weight;
  - 5+ fills, urea entries or advances are gone.
- **Two people saving at once:** if someone saved while you were looking at
  the preview, your save is stopped and the file is compared again with what
  they saved.
- **Another device uploads:** a tab left open loads the newer data when it
  comes back into view (or shows a notice with *Load it* while an upload or
  Setup is open). It checks every 5 minutes while open.
- **Setup changed on another device** since this page loaded it: you're asked
  before your save replaces it.

## Files

| File | What |
|---|---|
| `index.html` | The page and its styles. Kept light on purpose: solid cards, no blur, one full bulker drawing on Home, long lists drawn as they're scrolled to |
| `config.js` | Supabase URL + publishable key of the fleet's own project |
| `js/app.js` | The screens |
| `js/parse.js` | Reads the workbook: every sheet by its headings, every column by its name |
| `js/analyse.js` | The figures: periods, totals, costs, routes, live status, diesel recon, SSFC clearance, fuel, alerts |
| `js/live.js` | A vehicle on the road: its stage from the fills, pace against the best, projected income |
| `js/perf.js` | Who's slow: trip stages, the same-route-same-time groups, vehicle scores, behind on the road |
| `js/bulker.js` | The bulker drawing and the side-by-side trip lanes |
| `js/daybook.js` | The day book: every dated entry, the date ranges |
| `js/tripdiesel.js` | Each trip's diesel: allotted, taken, to take, extra, carried in, may still take; each fill's place in its trip's allotment |
| `js/irregular.js` | Entries that look wrong: diesel on the wrong trip or twice, odd amounts, dates, unloading days, weights, rates |
| `js/load.js` | Each load against the best on its route then; targets |
| `js/ssfcstmt.js` | Reads SSFC's monthly statement (Excel or a PDF's text) whatever its layout: trips, deductions, NET, the bill sheet, the LD sheet |
| `js/ssfcrecon.js` | Checks a statement against the books (trips, rate, weights, diesel, deductions and bills, DEF, LD, register, Ledger) |
| `macros/` | The Trip Register's SSFC macro (v9) and how to install it |
| `js/loans.js` | Loans: reading the banks' EMI schedules, or working one out from a loan's terms; principal and interest paid and left as of today; a new loan's truck |
| `js/brief.js` | Today's brief: owner's insight, drivers' instructions (Hindi) |
| `js/share-svg.js` | The share pictures (pages and cards); loaded the first time something is shared, as `ssfcstmt.js` and `ssfcrecon.js` are when the statement check opens |
| `js/render.js` | Pictures → JPEG / PDF / zip, the font and the bulker's look for them |
| `js/checks.js` | Checks on a freshly read workbook (formulas, duplicates, advances, names) |
| `js/changes.js` | What an upload changes against the saved one; when to stop and ask |
| `js/drivers.js` | Who drove which trip (Driver Payment sheet), names matched loosely, the driver now |
| `js/rules.js` | Setup's rules: route values, km per trip, driver pay check, tyre / fastag trend |
| `assets/` | The logo: the mark, and the wordmark for dark (light letters) and light (navy) |
| `js/charts.js` | SVG charts and their tooltips |
| `js/store.js` | Talks to the database (`fleet_*` functions); in-memory demo store |
| `js/demo.js` | Made-up demo data |
| `js/util.js` | Dates, numbers, names |
| `../supabase/fleet-schema.sql` | Members, the tables, row-level security and the `fleet_*` functions |

## Tests

```bash
node --test 'tests/fleet_web/*.test.mjs'
python -m pytest tests/test_fleet_schema.py -q    # needs a local Postgres; skipped otherwise
```

All test data is made up.
