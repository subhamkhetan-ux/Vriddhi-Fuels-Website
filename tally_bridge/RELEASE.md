Version **1.5.8** reads each new bill by itself on a Tally whose Day Book keeps to one date:

- **What 1.5.7 found.** The office's Tally gives its Day Book for the one date Tally is on, however the dates are sent. Only the voucher collection returned other dates, and 1.5.7 then set it aside because a few minor fields were missing. Each saved bill again cost the whole voucher list (over two seconds) and a whole day's Day Book.
- **Quicker ways to ask for one date.** The bridge now also tries a Day Book taken from a given date, one with its period set inside the report, and the vouchers of a single date. It keeps the first that returns complete bills within a second.
- **A few missing minor fields no longer rule a way out** when nothing better works. Amounts, quantity, rate, customer and vehicle must still match exactly.
- **Checked at every start**, also right after a restart. The Activity page shows the result of each way.
- No SQL change. Open the app and choose **Update now**.

Version **1.5.7** brings bills made in Tally to the app quickly again:

- **Bills of every date are read.** Tally's Day Book could keep to the one date Tally itself was on, whatever date the bridge asked for. Bills of another date were then *listed but not returned*, sometimes for hours, and the Activity page said *This Tally does not filter its Day Book*. The bridge now tries several ways of asking at each start, with bills it already holds from different days, and keeps the first that works. The Activity page says which.
- **Looks every 5 seconds instead of 15.** That question takes Tally a few hundredths of a second. It still backs off when Tally answers slowly.
- **The full voucher list waits for a real break.** Switching to another window for a moment no longer counts as one; Tally must have been left alone for five minutes.
- No SQL change. Open the app and choose **Update now**.

Version **1.5.6** keeps out of the way while you work in Tally:

- **Accepting a bill no longer sets off a search.** After every bill saved in Tally (cash bills too), the bridge had Tally go through its whole list of vouchers. Tally's screen waits while it does that. It now asks one small question for just the bill that changed.
- **It waits for a real pause.** A two-second pause used to count as "nobody is typing", so the bridge often cut in just after a bill was accepted or opened. It now waits 5 seconds, up to 30 where Tally answers slowly. While someone keeps working it waits one to ten minutes instead of one.
- **The whole voucher list is read when the bridge starts, not while you work.** Bills are altered, not deleted, so nothing else needs it.
- **Tally loads in peace.** For the first minute after Tally opens nothing is asked of it.
- **You can see it.** Once an hour the Activity page says how many seconds the bridge kept Tally busy, and with what.
- New bills, edited bills and bills saved as another voucher type come across as before, or a little later while someone keeps typing. A bill **deleted** in Tally, or moved to an older date, leaves the app only at the bridge's next start or in a long break.
- No SQL change. Open the app and choose **Update now**.

Version **1.5.5** posts a whole sheet of invoices in one go:

- **Queued invoices follow each other.** With many invoices waiting (the web app's new **Invoices from Excel**), the bridge posted one, looked at Tally, waited five seconds and posted the next. It now posts them one after another in number order, for up to a minute at a stretch, still pausing between them and while someone is typing.
- **One slow invoice no longer holds up the rest.** If Tally is late to return a just-posted invoice, the next ones are posted meanwhile and the slow one is read again until it is confirmed. It is still never posted twice.
- For Invoices from Excel, re-run `supabase/tally-schema.sql`, then `supabase/tally-bridge.sql`. Then open the app and choose **Update now**.

Version **1.5.4** stops the bridge slowing Tally down:

- **Only the vouchers needed, not the whole day.** Tally's screen waits while it answers the bridge. For every voucher saved in Tally, and up to 16 times for one invoice posted from the app, the bridge had Tally export its whole Day Book of the day. It now asks for just those vouchers, using Tally's own Day Book filter. If a Tally does not support that, the Activity page says so and the bridge reads whole days, less often.
- **It waits while you type.** While someone is typing in Tally, reading and posting wait for a two-second pause: 15 seconds at most for an app invoice, a minute for changes made in Tally.
- **Fewer questions.** One small question every 15 seconds instead of two every 10. Editing an invoice from the app no longer searches the whole year's vouchers.
- **No long freeze after a break.** When many vouchers are new (the bridge was off for the day), they are read ten at a time with pauses, not in one go.
- **Checked before it is trusted.** The first small read is compared with the copy the bridge already holds; if anything that matters differs, it keeps reading whole days.
- **No false "Needs review".** A posted invoice whose read-back Tally refused once (busy at that moment) is read again shortly instead of being flagged.
- **Lighter on the PC's disk**, which Tally shares.
- **It backs off by itself.** If Tally answers slowly, the bridge asks less often, and the Activity page names every answer that took 3 seconds or more.
- Includes 1.5.3, which was never published (below). No SQL change. Open the app and choose **Update now**.

Version **1.5.3** never lets one voucher Tally has not finished saving hold up the rest:

- **Postings no longer stall behind a "Confirming" invoice.** Tally can list a just-posted invoice minutes before its Day Book returns it. The bridge then stopped its whole cycle with *Needs attention: Tally changed during the read*, over and over, so the next invoices stayed *Queued for Tally* and the first stayed *Confirming*. Now the vouchers it can read are read, the one it cannot is read again every 30 seconds, and posting, confirming and uploading carry on. Home says which voucher it is waiting for, and the Activity page records when Tally lists it and when it is finally read.
- **Optional vouchers** (saved with Ctrl+L in Tally) are not sales and Tally's Day Book leaves them out: they no longer hold the bridge up either, and one the app had leaves it.
- A recheck of an earlier posting reads Tally once instead of waiting up to a minute and a half, so it does not hold up the invoices queued behind it.
- No SQL change. Open the app and choose **Update now**.

Version **1.5.2** confirms invoices posted from the app within seconds:

- **No more minutes in "Confirming".** After Tally creates an invoice, the bridge reads it back to confirm it. Tally sometimes lists a just-posted invoice a few seconds before its Day Book returns it. The bridge used to wait for its three-minute hold on the job to run out before reading again; it now reads again after 2, 3, 5… seconds (under two minutes in all), so the invoice shows *Confirmed* as soon as Tally returns it. It is still never posted twice.
- No SQL change. Open the app and choose **Update now**.

Version **1.5.1** posts invoices exactly as Tally's own invoice entry makes them, from the app's Master import:

- **Every party detail Tally fills in.** Checked field by field against 62 invoices made in Tally (Day Books of 22 and 23 Oct), invoices posted from the app were missing what Tally copies from the party ledger. They now carry it:
  - the **address** (Party Details → Address; this was blank);
  - the **PAN** (buyer's and consignee's PAN no.);
  - the **VAT dealer type**;
  - the ledger's **mailing name**.
- **From the Master import, not from Tally.** The bridge no longer reads the party ledger from Tally for each invoice. It posts with the customer's details from the app's Master import, which holds Tally's own ledgers, so Tally is asked less.
  - Details are taken when the invoice is picked up for posting, so a Master imported in the meantime is what goes to Tally.
  - A customer who has never been in a Master import is not posted as unregistered. The invoice waits with *is not in the app's Master import*, and posts by itself within a few minutes of the next Master import.
- **Round-off as Tally enters it.** The round-off line stays on the sales side whatever its sign, with its expense amount, as on every invoice made in Tally. Before, a negative round-off was posted on the debit side.
- **Edits replace them too.** Editing a voucher from the app replaces all of these details, so changing the customer leaves none of the old customer's details behind.
- **Earlier invoices.** Invoices posted earlier keep the old details until they are edited from the app, or the party is re-selected in Tally.
- **Re-run `tally-schema.sql`, then `tally-bridge.sql`, and import the Master XML once** (Home → Import from Tally): this stores the mailing names. Then open the app and choose **Update now**.

Version **1.5.0** brings Tally edits back reliably and updates itself:

- **Edits made in Tally show up in the app.** The bridge now reads any round-off ledger spelling (R/off, Round Off, Rounding Off…), names in any capitalisation, a blank rate, and vouchers saved in Accounting Voucher View. A voucher it still cannot hold is labelled with the reason (for example *Extra ledger in Tally: Freight*) and listed under Sync activity → **Changed in Tally**, with **Read again from Tally**. Vouchers older bridges marked *Changed in Tally* are read again.
- **No false "Needs review" after posting.** When Tally lists a just-posted invoice a moment before its Day Book returns it, the bridge checks again by itself instead of asking for review. For a posting that did end up in review, **Use Tally version** now takes the invoice Tally holds under that number.
- **Every edge between the app and Tally handled** (see README → *What happens when…*):
  - Vouchers of today and yesterday that are deleted, re-dated or moved to another voucher type in Tally are caught. They used to stay in the app unchanged. Only today and yesterday are watched, as before.
  - A voucher posting is retried by itself in three cases:
    - Tally refuses it. The bridge first checks nothing was posted, then shows Tally's reason.
    - A ledger is missing. It posts once the ledger is created.
    - The company was closed at that moment.
  - Uncertain postings are rechecked by themselves.
  - Web edits to Tally vouchers with a bill-wise New Ref work.
  - A web voucher never posted can be deleted.
  - After *Assign next invoice number*, Tally's invoice with the old number joins the app.
  - The same number twice in Tally is reported.
  - One voucher the web app cannot apply no longer stops the rest.
- **Update button.** The app checks for a newer version each time it opens (Settings → Check for updates), and **Update now** downloads it, verifies its checksum and switches the bridge over — no ZIP, no re-pairing, Tally need not be open.
- **Re-run tally-bridge.sql** (adds the reason column and re-reads vouchers marked *Changed in Tally*). Then extract this ZIP once, open the app and choose **Update now**; later versions install from the app itself.

Version **1.4.2** brings Tally's report layout to the web app:

- **Reports keep Tally's formatting.** 1.4.1 sent reports with every alignment, bold and rule removed, so amounts sat on the left and totals looked like any other row. The bridge now keeps Tally's own alignment, bold/italic, indents, column widths and rules (also when Tally sets them through style classes); it still drops scripts, links, images, colours and anything else. The web app shows, prints and saves the reports in Tally Prime's print layout either way.
- No SQL change. Open the new app and choose **Update now**.

Version **1.4.1** fits the bridge around how the office already uses Tally:

- **Nothing changes for employees.** With **Open Tally by itself** off (now the default), the bridge never opens, hides, closes or brings Tally forward and never shows a prompt. It syncs whenever Tally is open with the company loaded, and waits quietly while Tally is closed or at Select Company: web vouchers stay queued and post when Tally is next opened.
- **The export script runs undisturbed.** While `VriddhiTally.ahk` (any AutoHotkey script with "Tally" in its name) is running, the bridge sends Tally nothing, then resumes by itself. The script needs no change.
- A posting interrupted by someone closing the company is retried later instead of being marked for review.
- For a PC where nobody opens Tally by hand, **Open Tally by itself** can keep Tally hidden in the background (Show/Hide Tally on Home; shown by itself if a prompt waits for two minutes), and bring a running Tally forward if a second copy is opened.
- **If you turned on "Open Tally by itself" earlier, untick it in Settings and choose Save settings** (with Tally open). No SQL change.

Version **1.4.0** replaces Setup with the **Vriddhi Tally Bridge** app, and makes the bridge come back after a Windows restart.

- **A proper app.** Extract the ZIP and open **Open Vriddhi Tally Bridge**. **Home** shows the bridge live (running or stopped, the Tally company, fuel vouchers watched, what happens after a restart) with Start/Stop and Open web app. **Connect** walks through three steps: Check Tally, paste the pairing code with one click, choose options. **Settings** and **Activity** (with Copy for support) hold the rest. The window never freezes while Tally is busy, and closing it does not stop the bridge.
- **Start menu and desktop shortcuts** with the Vriddhi Fuels icon replace the desktop `.cmd`; the app also appears in Installed apps with its icon. When a newer app finds an older bridge running, Home offers **Update now**.
- **Auto-revive** (on by default): the bridge starts again by itself after every restart once you sign in. Earlier versions kept a **Stop**, or an upgrade that did not finish, in force across restarts. Now a Stop lasts until the next restart while auto-revive is on; untick it to keep the bridge from starting with Windows. Turning it on also re-enables the bridge if Windows Startup apps had switched it off.
- No SQL change. Open the new app and choose **Update now**.

The ZIP still opens through a one-line launcher that starts the bundled, Python-Software-Foundation-signed runtime: an unsigned standalone `.exe` was blocked by Defender in 1.0.1, and a code-signing certificate would be needed to ship one safely.

Version **1.3.0** makes the bridge optional and much lighter on Tally:

- **Switch the bridge on or off** in the web app (Tally connection & reports → Sync vouchers with Tally). Off, the app works exactly as before the bridge (day's XML, Import from Tally, free edits) and the PC leaves Tally alone.
- **Tally stays responsive.** 1.2.0 scanned the whole voucher list every 5 seconds and read a week of Day Book at a time to catch up on older vouchers. Now the bridge watches only vouchers dated **today and yesterday**: an idle check is one small question every 10 seconds (the voucher alteration counter), and those two days are listed only when something changed. There is no deletion scan and no catch-up of older vouchers (use Import from Tally). Posting looks up an invoice from its own date. Masters and GST details are cached.
- **Import from Tally no longer times out.** Linking imported vouchers to the bridge's copies used an unindexed search through every stored Tally voucher; it is now indexed and limited to the file being imported, in chunks of 250.
- Re-run tally-bridge.sql, then **Upgrade / save settings** in the new Setup.

Version **1.2.0** brings every fuel voucher in Tally into the app:

- **Vouchers made in Tally Prime appear in the app** (history, tanker bills, fuel slips, the customer's last price). 1.1.x read voucher details with a collection export that leaves out Tally's ledger and inventory lines, so a voucher made in Tally could not be shown, and a posted voucher's read-back looked different and was marked *Needs review*. Details now come from Tally's Day Book export, the same format as a Day Book XML file.
- **Existing vouchers are read in the background, newest week first**, after the one-request first sync. Status shows the progress.
- **Needs review clears itself** when Tally's copy matches the app's voucher (party compared the way Tally does, ignoring capitals).
- Stored Tally XML drops the hundreds of empty fields Tally exports.
- Re-run tally-bridge.sql, then **Upgrade / save settings** in the new Setup.

Version **1.1.1** finishes the 1.1 sync fix:

- **Setup tells you when the old worker is still running.** Opening a new Setup never replaced the background worker; until **Upgrade / save settings** is clicked, Windows keeps starting the old one. Setup now shows the installed worker version, marks status lines written by an older bridge as out of date, and says when background sync is not running.
- **First sync is one Tally request.** Vouchers seen for the first time are recorded from their identifiers (4,982 vouchers no longer means ~170 full-detail reads before any status appears). Details are read only for vouchers later altered in Tally. Progress is written to Status while reading and uploading.
- Re-run tally-bridge.sql for this version too.

Version **1.1.0** makes the bridge a fuel-voucher sync and fixes the first sync that stopped with *"Tally did not supply GUID, MasterID and AlterID; sync is paused"*.

**Before upgrading, re-run [tally-bridge.sql](https://github.com/subhamkhetan-ux/Vriddhi-Fuels-Website/blob/main/supabase/tally-bridge.sql)** in the dedicated **Tally** Supabase project `qlloauxmfenrrqvfqibp`. Publishing the website does not apply SQL.

- **What syncs now:** the app's HSD CREDIT, MS CREDIT and XG CREDIT vouchers post to Tally, and alterations, cancellations and deletions of those vouchers in Tally come back to the app. Masters and other voucher types are no longer mirrored; 1.0.x read them all and paused at the first record without Tally identifiers, before reaching any fuel voucher.
- **Import from Tally works again while paired.** DayBook and Master files import as before. Vouchers the bridge already tracks are kept as they are; nothing imported is posted back to Tally.
- **Real Tally exports are understood.** Tally's empty placeholder lists (`<BILLALLOCATIONS.LIST>  </BILLALLOCATIONS.LIST>`), bill-wise references and amount-mode quantities no longer make every voucher look unsupported, which previously turned every posting into a read-back conflict.
- **Clearer problems:** a missing party/ledger/stock item is named before posting; Tally's own rejection text and the cloud database's message are shown in Setup → Status and in the web app. Test Tally now reports how many fuel vouchers it can read.
- **Upgrade:** extract the ZIP, open `Setup.cmd` on the same Windows account, click **Test Tally**, then **Upgrade / save settings**. No re-pairing. The worker re-reads the fuel vouchers once; in-flight posting records are kept.

Download `VriddhiTallyBridge-Windows.zip`, Extract all, then open **Open Vriddhi Tally Bridge**. Python is bundled; its unmodified core runtime binaries are verified as signed by the Python Software Foundation in CI. The bridge source/scripts and ZIP are not Authenticode signed. `SECURITY.json` records signature and Defender scan results. Keep Windows Security enabled.

This is a **Windows preview**. Automated tests use synthetic Tally responses; verify the first posted invoice and a day-book report against your licensed Tally Prime, as described in the [setup guide](https://github.com/subhamkhetan-ux/Vriddhi-Fuels-Website/blob/main/tally_bridge/README.md).

`SHA256SUMS.txt` checks the ZIP, and `BUILD.txt` identifies the source commit:

```powershell
Get-FileHash .\VriddhiTallyBridge-Windows.zip -Algorithm SHA256
```
