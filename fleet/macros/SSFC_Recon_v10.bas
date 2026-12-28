Attribute VB_Name = "SSFCRecon"
Option Explicit

'==================================================================
'  SSFC RECONCILIATION ENGINE  v10  (MAC SAFE)
'  Run SSFC_Menu.   Subs: ReconcileSSFC, RestoreLastRun, OpenMapping
'
'  Reads SSFC's monthly account WITHOUT trusting its layout:
'   - every sheet is looked at; the trip tables are found by their
'     heading row (VEHICLE + LOADING / LR), wherever it is (row 3, 4 ...)
'   - every column is found by its heading text, not its letter
'     (an extra column, a moved column, a 33-column June: all fine)
'   - deduction lines are found by their label, in any column, with
'     the amount in the TOTAL column or the first number to its right
'   - dates typed as text, saved day/month swapped, or month-first
'     ("11/12/25" for 12 Nov) are read the right way round
'   - the expense (bill) sheet is read by what is IN each column
'     (vehicle no., head, amount ...), with or without a header row
'   - DEF / AdBlue lines are found however SSFC spells them
'     (AD BLUE, URIA, CLEARLUE, DEF BUCKET, TATA TARINI ...)
'   - the LD (late delivery) sheet, when there is one
'
'  Posts into the Trip Register (backup first, Restore undoes it):
'   - Cash Office of each trip -> Y on that trip's row
'   - deductions -> AD Fastag, AE Maint., AF Tyre, AG Over/Unload,
'     AH RTO Entry, AI RTO Challan, AJ Shortage, AK Doc. Exp.;
'     anything else (union, GPS, fooding, LD, a new label) -> AA SSFC
'     Misc (it is in the SSFC Net formula) - never lost, never asked
'   - SSFC INSTALMENT / EMI lines are NOT posted (you pay the bank)
'     and are flagged. Column AM is never touched. AL is never written.
'   - the SSFC Config sheet (keyword -> column) still wins over the
'     built-in reading, so your own mappings are kept.
'
'  The "SSFC Check" sheet is LIVE (v9.1): SSFC's figures are written as values, yours as
'  formulas into the Trip Register, HSD Data and Urea DEF - and so are the differences, the
'  flags (Status columns) and the Rs to claim. Correct the register and the sheet follows,
'  as the v8 recon sheet did. Run the macro again only after adding or deleting trips.
'
'  Checks, what SSFC owes you first:
'   their arithmetic (fills, row totals, subtotal, net); trips paid /
'   missing / not in the register; rate (and if it is another route's);
'   loading weight; unloading weight (shortage risk); diesel litres and
'   price against HSD Data (SSFC pump fills on those trips); every
'   deduction against the bills behind it; EMI deducted; new labels to
'   prove; RTO entry above what the others pay; bills twice; DEF bills
'   against the Urea DEF sheet's refills bought from SSFC; LD days
'   against the register's dates; SSFC Net against the statement.
'
'  New in v10:
'   - a vehicle SSFC left out of the statement altogether is shown (v9 only looked at the
'     vehicles in the statement)
'   - SSFC Log: every posted month is remembered, so a trip or a bill charged again in a later
'     month is caught, and so is a trip that two statements have now left out
'   - every run is backed up (the last 12, not only the last one); Restore goes back run by run,
'     and finds each trip by its vehicle and trip no. if rows have moved since
'   - all or nothing: if anything fails while posting, the register is put back by itself; after
'     posting, it is read back and compared with the statement
'   - running a month twice no longer doubles the cash office of a trip registered in another month
'   - the statement's title is checked against its loading dates before anything is posted
'   - rows hidden by a filter, moved columns, #REF! cells, amounts typed "1,250/-" or "(500)",
'     tables repeated on a second sheet and hidden rows / sheets in SSFC's file are all handled
'   - finds SSFC's file among the open workbooks by itself, or lets you choose it
'
'  Needs the SDict class module (already in the workbook since v8).
'==================================================================

Private Const TR_SHEET As String = "Trip Register"
Private Const CFG_SHEET As String = "SSFC Config"
Private Const BAK_SHEET As String = "SSFC Backup"
Private Const RPT_SHEET As String = "SSFC Check"
Private Const LOG_SHEET As String = "SSFC Log"
Private Const KEEP_RUNS As Long = 12      ' backups kept
Private Const HEADS As String = "AD AE AF AG AH AI AJ AK"   ' the deduction heads' codes, in order
Private Const TR_HDR_ROWS As Long = 2

' ---- what is read -----------------------------------------------------------------------
Private Type STrip
    veh As String
    lr As String
    rawLoad As Variant
    rawUnload As Variant
    loadDate As Date
    unloadDate As Date
    dateFixed As Boolean
    loadWt As Double
    unloadWt As Double
    hasUnload As Boolean
    rate As Double
    total As Double
    hasTotal As Boolean
    diesel As Double          ' charged: fill amounts + pump cash
    cash As Double            ' the pump cash: diesel bought for cash (its litres aren't on the statement)
    litres As Double          ' litres with an amount (Vriddhi litres at Rs 0 are not charged)
    cashOffice As Double
    fillNote As String
    srcRow As Long
    srcSheet As String
    trRow As Long             ' the Trip Register row it is (0 = none)
    how As String
    hint As String            ' not found: another vehicle's trip it looks like
End Type
Private Type SVeh
    veh As String
    t0 As Long
    nT As Long
    subtotal As Double
    hasSub As Boolean
    net As Double
    hasNet As Boolean
    srcSheet As String
End Type
Private Type SDed
    veh As String
    label As String
    kind As String
    col As String             ' AD..AK, AA, or "" (EMI: not posted)
    amount As Double
    blk As Long               ' the vehicle table it is under (index in v)
End Type
Private Type SBill
    veh As String
    dt As Date
    desc As String
    cat As String
    kind As String
    isDef As Boolean
    amount As Double
    billNo As String
    others As String
    srcSheet As String
    srcRow As Long
End Type
Private Type SLd
    veh As String
    inv As Date
    days As Double
    wt As Double
    amount As Double
    trRow As Long             ' the Trip Register row of its trip (0 = none found)
End Type
Private Type SFind
    level As String           ' CLAIM / CHECK / NOTE
    area As String
    veh As String
    amount As Double
    text As String
End Type

Private T() As STrip, nT As Long
Private V() As SVeh, nV As Long
Private D() As SDed, nD As Long
Private B() As SBill, nB As Long
Private L() As SLd, nL As Long
Private F() As SFind, nF As Long
Private gMonth As Date            ' first of the statement month
Private gTitle As String
Private gFile As String

' Trip Register columns (found by their headings in row 2; these are the defaults)
Private cVeh As Long, cTrip As Long, cLoadDate As Long, cLW As Long, cUnloadDate As Long, cUW As Long
Private cPort As Long, cDest As Long, cRate As Long, cBhada As Long, cDslL As Long, cDslAmt As Long
Private cY As Long, cAA As Long, cAL As Long, cMonth As Long
Private cDed(0 To 7) As Long      ' the eight deduction columns (AD:AK), each found by its own heading
Private gStep As String           ' what the macro is doing, for an error message
Private gPosting As Boolean       ' the register is being changed: an error now puts it back
Private aTR As Variant            ' the Trip Register's values, read once
Private gRowsTR As Long
Private Const COLS_TR As Long = 60

'------------------------------------------------------------------
Sub SSFC_Menu()
    Dim ch As String
    ch = InputBox("SSFC RECONCILIATION  v10" & vbLf & vbLf & _
                  "1 = Check + post a month (open SSFC's file first)" & vbLf & _
                  "2 = Undo the last posting (again = the one before it)" & vbLf & _
                  "3 = Edit deduction mapping (optional)" & vbLf & vbLf & _
                  "Enter 1, 2 or 3:", "SSFC Engine")
    Select Case Trim(ch)
        Case "1": ReconcileSSFC
        Case "2": RestoreLastRun
        Case "3": OpenMapping
        Case "": Exit Sub
        Case Else: MsgBox "Invalid choice.", vbExclamation
    End Select
End Sub

Sub OpenMapping()
    EnsureConfig
    ThisWorkbook.Worksheets(CFG_SHEET).Activate
    MsgBox "Optional: the macro already knows SSFC's labels." & vbLf & _
           "Add a row here only to override it." & vbLf & vbLf & _
           "Column A = keyword (found anywhere in SSFC's label, UPPER CASE)" & vbLf & _
           "Column B = Trip Register column: AD AE AF AG AH AI AJ AK AA, or SKIP" & vbLf & _
           "Rows are checked top-down; the first keyword found wins." & vbLf & _
           "INSTALMENT / EMI lines are never posted.", vbInformation
End Sub

'------------------------------------------------------------------
' MAC-SAFE file choice: SSFC's statement from the OPEN workbooks
'------------------------------------------------------------------
Private Function PickSSFCWorkbook() As Workbook
    Dim cands As Collection: Set cands = New Collection
    Dim good As Collection: Set good = New Collection
    Dim wb As Workbook, i As Long, ans As String, msg As String
    For Each wb In Application.Workbooks
        If wb.FullName <> ThisWorkbook.FullName Then
            If LCase(wb.Name) <> "personal.xlsb" Then
                cands.Add wb
                If HasTripTable(wb) Then good.Add wb
            End If
        End If
    Next wb
    ' the only open workbook with SSFC's trip tables is the statement
    If good.Count = 1 Then Set PickSSFCWorkbook = good.Item(1): Exit Function
    If good.Count > 1 Then Set cands = good
    If good.Count = 0 Then
        msg = IIf(cands.Count = 0, "No other workbook is open.", "None of the other open workbooks has SSFC's trip tables.")
        If MsgBox(msg & vbLf & vbLf & "Choose SSFC's statement file now?", vbYesNo + vbQuestion, "SSFC file") <> vbYes Then Exit Function
        Dim path As Variant
        path = Application.GetOpenFilename()
        If VarType(path) = vbBoolean Then Exit Function
        Set PickSSFCWorkbook = Application.Workbooks.Open(CStr(path), 0, True)
        Exit Function
    End If
    msg = "Which open workbook is SSFC's statement?" & vbLf & vbLf
    For i = 1 To cands.Count
        msg = msg & i & " = " & cands.Item(i).Name & vbLf
    Next i
    ans = InputBox(msg & vbLf & "Enter the number:", "SSFC file")
    If Trim(ans) = "" Then Exit Function
    If Not IsNumeric(ans) Then MsgBox "Not a number.", vbExclamation: Exit Function
    i = CLng(ans)
    If i < 1 Or i > cands.Count Then MsgBox "Out of range.", vbExclamation: Exit Function
    Set PickSSFCWorkbook = cands.Item(i)
End Function

' does a workbook have a trip table (a heading row with VEHICLE and LOADING / LR near the top of a sheet)?
Private Function HasTripTable(wb As Workbook) As Boolean
    Dim ws As Worksheet, a As Variant, r As Long
    On Error Resume Next
    For Each ws In wb.Worksheets
        If ws.Name = TR_SHEET Then Exit Function      ' another copy of this workbook, not a statement
    Next ws
    For Each ws In wb.Worksheets
        a = ws.Range(ws.Cells(1, 1), ws.Cells(20, 40)).Value
        For r = 1 To 20
            If IsHeaderRow(a, r, 40) Then HasTripTable = True: Exit Function
        Next r
    Next ws
End Function

'==================================================================
Sub ReconcileSSFC()
    Dim wsTR As Worksheet, wbS As Workbook
    Dim calcSave As XlCalculation, evSave As Boolean
    calcSave = Application.Calculation: evSave = Application.EnableEvents
    gPosting = False: gStep = "starting"
    On Error GoTo Fail

    Set wsTR = FindSheet(TR_SHEET)
    If wsTR Is Nothing Then MsgBox "Sheet '" & TR_SHEET & "' not found.", vbExclamation: Exit Sub
    EnsureConfig
    Dim missing As String: missing = FindRegisterColumns(wsTR)
    If missing <> "" Then
        MsgBox "These headings are not in row " & TR_HDR_ROWS & " of the Trip Register:" & vbLf & vbLf & missing & vbLf & vbLf & _
               "Nothing was read or posted - posting without them could write into the wrong column. Put the headings back and run again.", vbExclamation, "SSFC v10"
        Exit Sub
    End If

    gStep = "choosing SSFC's file"
    Set wbS = PickSSFCWorkbook()
    If wbS Is Nothing Then Exit Sub
    gFile = wbS.Name

    Application.ScreenUpdating = False
    Application.EnableEvents = False
    Application.Calculation = xlCalculationManual
    Application.StatusBar = "Reading SSFC's statement..."

    ' ---- 1. read every sheet ----
    StartReading
    Dim ws As Worksheet, mains As String
    For Each ws In wbS.Worksheets
        gStep = "reading SSFC's sheet '" & ws.Name & "'"
        If IsLdSheet(ws) Then
            ReadLd ws
        ElseIf ReadTrips(ws) Then
            mains = mains & ws.Name & ", "
        End If
        If ws.Visible <> xlSheetVisible Then AddFind "CHECK", "file", "", 0, "SSFC's file has a hidden sheet, '" & ws.Name & "' - it was read too; look at what it is"
    Next ws
    If nT = 0 And nV = 0 Then
        MsgBox "No vehicle-wise trip table found in " & gFile & "." & vbLf & _
               "(Looked for a heading row with VEHICLE and LOADING / LR NO on every sheet.)", vbExclamation
        GoTo Cleanup
    End If
    DropRepeatedTables
    For Each ws In wbS.Worksheets
        If InStr(", " & mains, ", " & ws.Name & ",") = 0 Then
            If Not IsLdSheet(ws) Then
                gStep = "reading the bills on SSFC's sheet '" & ws.Name & "'"
                ReadBills ws
            End If
        End If
    Next ws
    Set wbS = Nothing                     ' left open

    ' ---- 2. the month ----
    gStep = "finding the statement's month"
    Application.ScreenUpdating = True
    If Not SettleMonth() Then GoTo Cleanup
    Application.ScreenUpdating = False
    ResolveDates

    ' ---- 3. where each deduction goes; the register's rows for the month; the match ----
    gStep = "matching the trips"
    MapDeductions
    LoadRegister wsTR
    MatchTrips
    Dim monthRows As Collection: Set monthRows = MonthRowsOf(True)
    If monthRows.Count = 0 Then
        Application.ScreenUpdating = True
        MsgBox "The statement is for " & Format(gMonth, "mmm yyyy") & ", but the Trip Register has no trips that month" & vbLf & _
               "for its vehicles (column " & ColLetter(cMonth) & "). Enter that month's trips first.", vbExclamation
        GoTo Cleanup
    End If

    ' ---- 4. confirm ----
    Application.StatusBar = False
    Application.ScreenUpdating = True
    Dim i As Long, vRow As Variant, matched As Long, posted As Boolean, outV As String
    For i = 1 To nT
        If t(i).trRow > 0 Then matched = matched + 1
    Next i
    For Each vRow In monthRows
        If Num(aTR(vRow, cY)) <> 0 Then posted = True: Exit For
    Next vRow
    outV = VehiclesLeftOut()
    Dim ans As VbMsgBoxResult
    ans = MsgBox("SSFC statement: " & Format(gMonth, "mmmm yyyy") & "   (" & gFile & ")" & vbLf & _
                 "Vehicles: " & VehCount() & "   SSFC trips: " & nT & "   found in your register: " & matched & vbLf & _
                 "Deduction lines: " & nD & "   Bills: " & nB & "   LD lines: " & nL & vbLf & _
                 IIf(outV <> "", vbLf & "NOT IN THE STATEMENT AT ALL, though they ran trips: " & outV & vbLf, "") & _
                 IIf(posted, vbLf & "This month already has values posted - they will be replaced (a backup is saved first)." & vbLf, "") & vbLf & _
                 "YES = post Cash Office + deductions into the Trip Register, then check" & vbLf & _
                 "NO  = only check (the Trip Register is not changed)" & vbLf & _
                 "CANCEL = stop", vbYesNoCancel + vbQuestion, "SSFC v10")
    If ans = vbCancel Then GoTo Cleanup
    If ans = vbYes And wsTR.ProtectContents Then
        MsgBox "The Trip Register sheet is protected. Unprotect it (Review > Unprotect Sheet) and run again.", vbExclamation, "SSFC v10"
        GoTo Cleanup
    End If
    Application.ScreenUpdating = False

    ' ---- 5. post (all of it, or none) ----
    Dim proof As String
    If ans = vbYes Then
        Application.StatusBar = "Posting..."
        gStep = "posting into the Trip Register"
        proof = PostStatement(wsTR, monthRows)
        Application.Calculate
        LoadRegister wsTR
    End If

    ' ---- 6. check, and the report ----
    Application.StatusBar = "Checking..."
    gStep = "checking the statement"
    RunChecks
    gStep = "building the " & RPT_SHEET & " sheet"
    BuildCheckSheet (ans = vbYes)
    If ans = vbYes Then
        gStep = "writing the " & LOG_SHEET & " sheet"
        WriteLog
    End If

    Application.StatusBar = False
    Application.EnableEvents = evSave
    Application.ScreenUpdating = True
    Application.Calculation = calcSave
    ' the totals, from the (live) sheet
    Dim wsC As Worksheet: Set wsC = ThisWorkbook.Worksheets(RPT_SHEET)
    Application.Calculate
    Dim claim As Double, nCheck As Long
    claim = Num(wsC.Range("A5").Value)
    nCheck = Num(wsC.Range("B5").Value) + Num(wsC.Range("C5").Value) + Num(wsC.Range("D5").Value) + Num(wsC.Range("E5").Value) + Num(wsC.Range("F5").Value)
    wsC.Activate
    MsgBox "Done - " & Format(gMonth, "mmmm yyyy") & IIf(ans = vbYes, " posted and checked.", " checked (nothing posted).") & vbLf & _
           IIf(proof <> "", vbLf & proof & vbLf, "") & vbLf & _
           "To claim from SSFC: Rs " & Format(claim, "#,##0") & vbLf & _
           "To check / ask for proof: " & nCheck & vbLf & vbLf & _
           "The '" & RPT_SHEET & "' sheet is live: correct the Trip Register, HSD Data or Urea DEF" & vbLf & _
           "and its flags and totals update. Run this again only after adding or deleting trips.", vbInformation, "SSFC v10"
    Exit Sub

Cleanup:
    On Error Resume Next
    Application.StatusBar = False
    Application.EnableEvents = evSave
    Application.ScreenUpdating = True
    Application.Calculation = calcSave
    Exit Sub
Fail:
    Dim eNo As Long, eText As String, back As String
    eNo = Err.Number: eText = Err.Description
    If gPosting Then
        gPosting = False
        back = vbLf & vbLf & IIf(TryPutBack(wsTR) >= 0, "The Trip Register was put back as it was before this run.", _
                                 "The Trip Register may be half posted: run SSFC_Menu, 2 = Restore.")
    End If
    MsgBox "Stopped while " & gStep & "." & vbLf & "Error " & eNo & ": " & eText & back, vbCritical, "SSFC Reconciliation"
    Resume Cleanup
End Sub

' the last run put back after an error; -1 when that failed too
Private Function TryPutBack(wsTR As Worksheet) As Long
    On Error GoTo No
    TryPutBack = PutBack(wsTR, LastRunNo())
    Exit Function
No:
    TryPutBack = -1
End Function

' nothing read yet
Private Sub StartReading()
    nT = 0: nV = 0: nD = 0: nB = 0: nL = 0: nF = 0: gTitle = "": gMonth = 0
    ReDim t(1 To 64): ReDim v(1 To 16): ReDim d(1 To 64): ReDim b(1 To 64): ReDim L(1 To 16): ReDim F(1 To 64)
End Sub

' the statement's month: the title, else the file name, else the loading dates - and when the title
' (or file name) disagrees with most of the loading dates, you are asked: a title left over from
' last month would post into the wrong month
Private Function SettleMonth() As Boolean
    Dim byDates As Date, mStr As String, p() As String, ans As VbMsgBoxResult
    gMonth = MonthOfText(gTitle)
    If gMonth = 0 Then gMonth = MonthOfText(gFile)
    byDates = DominantMonth()
    If gMonth = 0 Then gMonth = byDates
    ' (day and month are often swapped in SSFC's dates: a date counts for the title's month if it fits either way round)
    Dim i As Long, inTitle As Long, x As Date
    For i = 1 To nT
        x = DateNear(t(i).rawLoad, gMonth)
        If x > 0 Then
            If MonthsApart(x, gMonth) = 0 Then inTitle = inTitle + 1
        End If
    Next i
    If gMonth > 0 And byDates > 0 And byDates <> gMonth And inTitle < nT * 0.3 Then
        ans = MsgBox("The statement says " & Format(gMonth, "mmmm yyyy") & ", but most of its trips were loaded in " & Format(byDates, "mmmm yyyy") & "." & vbLf & vbLf & _
                     "YES = it is " & Format(byDates, "mmmm yyyy") & " (the loading dates)" & vbLf & _
                     "NO  = it is " & Format(gMonth, "mmmm yyyy") & " (the title)" & vbLf & "CANCEL = stop", vbYesNoCancel + vbExclamation, "SSFC - Month")
        If ans = vbCancel Then Exit Function
        If ans = vbYes Then gMonth = byDates
    End If
    If gMonth = 0 Then
        mStr = InputBox("Couldn't tell the statement's month. Enter it as MM/YYYY:", "SSFC - Month")
        If Trim(mStr) = "" Then Exit Function
        p = Split(mStr, "/")
        If UBound(p) <> 1 Then MsgBox "Use MM/YYYY.", vbExclamation: Exit Function
        If Not IsNumeric(p(0)) Or Not IsNumeric(p(1)) Then MsgBox "Use MM/YYYY.", vbExclamation: Exit Function
        gMonth = ValidDate(CLng(p(1)), CLng(p(0)), 1)
        If gMonth = 0 Then MsgBox "Use MM/YYYY.", vbExclamation: Exit Function
    End If
    SettleMonth = True
End Function

' a vehicle's table that is on two sheets (or twice on one) is read once
Private Sub DropRepeatedTables()
    Dim i As Long, j As Long, k As Long, n As Long, same As Boolean, gone() As Boolean
    If nV < 2 Then Exit Sub
    ReDim gone(1 To nV)
    For i = 2 To nV
        For j = 1 To i - 1
            If Not gone(i) And Not gone(j) And v(i).veh = v(j).veh And v(i).nT = v(j).nT And v(i).nT > 0 Then
                same = True
                For k = 0 To v(i).nT - 1
                    If Abs(t(v(i).t0 + k).loadWt - t(v(j).t0 + k).loadWt) > 0.001 Or t(v(i).t0 + k).lr <> t(v(j).t0 + k).lr _
                       Or Abs(t(v(i).t0 + k).total - t(v(j).t0 + k).total) > 0.01 Then same = False
                Next k
                If same Then
                    gone(i) = True
                    AddFind "CHECK", "file", v(i).veh, 0, Short(v(i).veh) & "'s table is in the file twice (" & v(j).srcSheet & IIf(v(i).srcSheet <> v(j).srcSheet, " and " & v(i).srcSheet, "") & ") - counted once"
                End If
            End If
        Next j
    Next i
    Dim newOf() As Long, m As Long, x As Long: ReDim newOf(1 To nV)
    For i = 1 To nV
        If Not gone(i) Then
            m = m + 1: newOf(i) = m
            k = v(i).t0
            v(m) = v(i): v(m).t0 = n + 1
            For j = 0 To v(m).nT - 1
                n = n + 1: t(n) = t(k + j)
            Next j
        End If
    Next i
    For i = 1 To nD
        If newOf(d(i).blk) > 0 Then x = x + 1: d(x) = d(i): d(x).blk = newOf(d(i).blk)
    Next i
    nV = m: nT = n: nD = x
End Sub

' each deduction's column: your Config keywords first, then the built-in reading
Private Sub MapDeductions()
    Dim gMap As Collection: Set gMap = LoadMap()
    Dim i As Long, lt As String
    For i = 1 To nD
        lt = ResolveLabel(UCase(d(i).label), gMap)
        If lt = "" Then lt = ColOfKind(d(i).kind)
        If lt = "SKIP" Then lt = ""
        If d(i).kind = "emi" Then lt = ""
        d(i).col = lt
    Next i
End Sub

' the Trip Register's values, read once (also the rows a filter hides)
Private Sub LoadRegister(wsTR As Worksheet)
    Dim last As Long
    last = wsTR.UsedRange.Row + wsTR.UsedRange.Rows.Count - 1
    If last < TR_HDR_ROWS + 2 Then last = TR_HDR_ROWS + 2
    aTR = wsTR.Range(wsTR.Cells(1, 1), wsTR.Cells(last, COLS_TR)).Value
    gRowsTR = 0
    Dim r As Long
    For r = last To TR_HDR_ROWS + 1 Step -1
        If NormVeh(aTR(r, cVeh)) <> "" Then gRowsTR = r: Exit For
    Next r
End Sub

' the register's rows of the statement month: all of them, or only the statement's vehicles
Private Function MonthRowsOf(ByVal onlyStatement As Boolean) As Collection
    Dim found2 As Collection
    Dim r As Long, vs As String
    Set found2 = New Collection
    For r = TR_HDR_ROWS + 1 To gRowsTR
        If MonthOfCell(aTR(r, cMonth), aTR(r, cLoadDate)) = gMonth Then
            vs = NormVeh(aTR(r, cVeh))
            If vs <> "" Then
                If Not onlyStatement Then
                    found2.Add r
                ElseIf VehIndex(vs) > 0 Then
                    found2.Add r
                End If
            End If
        End If
    Next r
    Set MonthRowsOf = found2
End Function

' vehicles with a loaded trip this month that the statement doesn't have at all: "2010 (3 trips), ..."
Private Function VehiclesLeftOut() As String
    Dim names2 As String
    Dim c As SDict: Set c = New SDict
    Dim rw As Variant, vs As String, k As Variant
    For Each rw In MonthRowsOf(False)
        vs = NormVeh(aTR(rw, cVeh))
        If VehIndex(vs) = 0 And Num(aTR(rw, cLW)) > 0 Then c.SetItem vs, NZd(c.Item(vs)) + 1
    Next rw
    For Each k In c.keys
        names2 = names2 & IIf(names2 = "", "", ", ") & Short(CStr(k)) & " (" & c.Item(k) & IIf(c.Item(k) = 1, " trip)", " trips)")
    Next k
    VehiclesLeftOut = names2
End Function

'==================================================================
'  READING THE STATEMENT
'==================================================================
' a sheet's values from A1, as a 2-D array (1-based)
Private Function SheetValues(ws As Worksheet, ByRef nR As Long, ByRef nC As Long) As Variant
    Dim ur As Range
    Set ur = ws.UsedRange
    nR = ur.Row + ur.Rows.Count - 1
    nC = ur.Column + ur.Columns.Count - 1
    If nR < 1 Or nC < 1 Or (nR = 1 And nC = 1 And IsEmpty(ws.Range("A1").Value)) Then nR = 0: nC = 0: Exit Function
    If nR = 1 And nC = 1 Then
        Dim one(1 To 1, 1 To 1) As Variant
        one(1, 1) = ws.Range("A1").Value
        SheetValues = one
    Else
        Dim a As Variant, r As Long, c As Long
        a = ws.Range(ws.Cells(1, 1), ws.Cells(nR, nC)).Value
        ' a cell showing #REF! / #VALUE! is read as empty, not a crash
        For r = 1 To nR
            For c = 1 To nC
                If IsError(a(r, c)) Then a(r, c) = Empty
            Next c
        Next r
        SheetValues = a
    End If
End Function

Private Function IsLdSheet(ws As Worksheet) As Boolean
    Dim n As String: n = " " & UCase(ws.Name) & " "
    If InStr(n, " LD ") > 0 Or InStr(n, "LD SHEET") > 0 Or InStr(n, "LATE DEL") > 0 Then IsLdSheet = True: Exit Function
    Dim r As Long, c As Long, s As String
    For r = 1 To 4
        For c = 1 To 30
            s = Up(ws.Cells(r, c).Value)
            If InStr(s, "LD AMOUNT") > 0 Or InStr(s, "L D AMOUNT") > 0 Then IsLdSheet = True: Exit Function
        Next c
    Next r
End Function

' a heading row of a trip table: a vehicle heading and a loading / LR heading
Private Function IsHeaderRow(a As Variant, r As Long, nC As Long) As Boolean
    Dim c As Long, s As String, hasV As Boolean, hasL As Boolean
    For c = 1 To nC
        s = Up(a(r, c))
        If s <> "" Then
            If InStr(s, "VEHICLE") > 0 Or InStr(s, "TRUCK") > 0 Or InStr(s, "LORRY") > 0 Then hasV = True
            If InStr(s, "LOADING") > 0 Or InStr(s, "LOAD WT") > 0 Or InStr(s, "LR NO") > 0 Or InStr(s, "L.R") > 0 Then hasL = True
        End If
    Next c
    IsHeaderRow = hasV And hasL
End Function

' the trip tables on a sheet; True when it has one
Private Function ReadTrips(ws As Worksheet) As Boolean
    Dim a As Variant, nR As Long, nC As Long
    a = SheetValues(ws, nR, nC)
    If nR < 3 Then Exit Function
    Dim hidT As Long, hidD As String
    Dim r As Long, c As Long, k As Long
    Dim gQty(1 To 6) As Long, gRate(1 To 6) As Long, gAmt(1 To 6) As Long, gCash(1 To 6) As Long, nG As Long
    Dim dates(1 To 40) As Long, nDates As Long
    ' the title (month)
    For r = 1 To IIf(nR < 6, nR, 6)
        For c = 1 To nC
            If gTitle = "" And VarType(a(r, c)) = vbString Then
                If MonthOfText(CStr(a(r, c))) > 0 Then gTitle = Trim(CStr(a(r, c)))
            End If
        Next c
    Next r
    Dim heads() As Long, nH As Long: ReDim heads(1 To 64)
    For r = 1 To nR
        If IsHeaderRow(a, r, nC) Then
            nH = nH + 1
            If nH > UBound(heads) Then
                ReDim Preserve heads(1 To nH * 2)
            End If
            heads(nH) = r
        End If
    Next r
    If nH = 0 Then Exit Function
    ReadTrips = True

    For k = 1 To nH
        Dim h As Long, lastR As Long: h = heads(k)
        If k < nH Then lastR = heads(k + 1) - 1 Else lastR = nR
        ' the sub-heading row under it (DIESEL QTY., FUEL/LTR, AMOUNT, CASH ...)
        Dim subIsHead As Boolean: subIsHead = False
        If h + 1 <= nR Then
            Dim anyVeh As Boolean: anyVeh = False
            For c = 1 To nC
                If NormVeh(a(h + 1, c)) <> "" Then anyVeh = True
                Dim s2 As String: s2 = Up(a(h + 1, c))
                If InStr(s2, "QTY") > 0 Or InStr(s2, "AMOUNT") > 0 Or InStr(s2, "FUEL") > 0 Or InStr(s2, "CASH") > 0 Or InStr(s2, "DATE") > 0 Then subIsHead = True
            Next c
            If anyVeh Then subIsHead = False
        End If
        ' ---- the columns, by their headings ----
        Dim colVeh As Long, colLr As Long, colLW As Long, colUW As Long, colRate As Long, colTotal As Long, colCO As Long
        Dim colLD As Long, colUD As Long
        colVeh = 0: colLr = 0: colLW = 0: colUW = 0: colRate = 0: colTotal = 0: colCO = 0: colLD = 0: colUD = 0
        nG = 0: nDates = 0
        For c = 1 To 6: gQty(c) = 0: gRate(c) = 0: gAmt(c) = 0: gCash(c) = 0: Next c
        For c = 1 To nC
            Dim s1 As String, sb As String, both As String
            s1 = Up(a(h, c))
            If subIsHead Then sb = Up(a(h + 1, c)) Else sb = ""
            both = Trim(s1 & " " & sb)
            If both <> "" Then
                If s1 <> "" And (InStr(s1, "DIESEL") > 0 Or InStr(s1, "FUEL") > 0 Or InStr(s1, "HSD") > 0 Or InStr(s1, "PUMP") > 0 Or InStr(s1, "RAYAGADA") > 0 Or InStr(s1, "DASPALLA") > 0 Or InStr(s1, "VRID") > 0 Or InStr(s1, "MUNIGUDA") > 0 Or InStr(s1, "KORBA") > 0) _
                   And InStr(s1, "DATE") = 0 And InStr(s1, "QTY") = 0 And InStr(s1, "AMOUNT") = 0 And InStr(s1, "LTR") = 0 Then
                    If nG < 6 Then nG = nG + 1
                End If
                Dim x As String: If sb <> "" Then x = sb Else x = s1
                If colLr = 0 And (InStr(both, "LR NO") > 0 Or InStr(both, "L.R") > 0 Or both = "LR" Or InStr(both, "BILTY") > 0) Then
                    colLr = c
                ElseIf colVeh = 0 And (InStr(both, "VEHICLE") > 0 Or InStr(both, "TRUCK") > 0 Or InStr(both, "LORRY") > 0) Then
                    colVeh = c
                ElseIf (InStr(both, "UNL") > 0 Or InStr(both, "UNLOAD") > 0) And (InStr(both, "WT") > 0 Or InStr(both, "WEIGHT") > 0) Then
                    colUW = c
                ElseIf InStr(both, "LOAD") > 0 And (InStr(both, "WT") > 0 Or InStr(both, "WEIGHT") > 0) Then
                    colLW = c
                ElseIf InStr(both, "SHORT") > 0 Or InStr(both, "EXCESS") > 0 Then
                    ' shortage / excess: worked out, not read
                ElseIf InStr(both, "FRIEGHT") > 0 Or InStr(both, "FREIGHT") > 0 Or InStr(both, "BHADA") > 0 Or both = "RATE" Then
                    colRate = c
                ElseIf colTotal = 0 And (both = "TOTAL" Or InStr(" " & both & " ", " TOTAL ") > 0) Then
                    colTotal = c
                ElseIf InStr(both, "CASH") > 0 And InStr(both, "DATE") > 0 Then
                    ' the cash office date
                ElseIf InStr(both, "CASH OFFICE") > 0 Or InStr(both, "OFFICE CASH") > 0 Or InStr(both, "OFFICE") > 0 Then
                    colCO = c
                ElseIf nG > 0 And (InStr(x, "/LTR") > 0 Or InStr(x, "/ LTR") > 0 Or InStr(x, "PER LTR") > 0 Or InStr(x, "RATE") > 0 Or InStr(x, "RSP") > 0 Or InStr(x, "PRICE") > 0) Then
                    gRate(nG) = c
                ElseIf nG > 0 And (InStr(x, "QTY") > 0 Or InStr(x, "QUANTITY") > 0 Or InStr(x, "LTR") > 0 Or InStr(x, "LITRE") > 0) Then
                    gQty(nG) = c
                ElseIf nG > 0 And (InStr(x, "AMOUNT") > 0 Or InStr(x, "AMT") > 0) Then
                    gAmt(nG) = c
                ElseIf nG > 0 And InStr(" " & x & " ", " CASH ") > 0 Then
                    gCash(nG) = c
                ElseIf InStr(both, "DATE") > 0 Then
                    If nDates < 40 Then nDates = nDates + 1: dates(nDates) = c
                End If
            End If
        Next c
        ' loading / unloading date: the DATE just left of each weight
        For c = 1 To nDates
            If dates(c) < colLW Then colLD = dates(c)
            If colUW > 0 And dates(c) < colUW Then colUD = dates(c)
        Next c
        If colUD = colLD Then colUD = 0
        If colVeh = 0 Or colLW = 0 Then GoTo NextBlock

        ' the vehicle named above the table
        Dim named As String: named = ""
        For r = h - 1 To IIf(h - 3 < 1, 1, h - 3) Step -1
            For c = 1 To nC
                If named = "" Then named = NormVeh(a(r, c))
            Next c
            If named <> "" Then Exit For
        Next r
        ' ---- the trips ----
        Dim startR As Long, lastTrip As Long, firstT As Long, vehOfBlock As String
        If subIsHead Then startR = h + 2 Else startR = h + 1
        lastTrip = startR - 1: firstT = nT + 1: vehOfBlock = ""
        For r = startR To lastR
            Dim vv As String, wt As Double
            vv = NormVeh(a(r, colVeh))
            wt = Num(a(r, colLW))
            If vv <> "" And wt > 0 Then
                lastTrip = r
                nT = nT + 1
                If nT > UBound(T) Then
                    ReDim Preserve T(1 To nT * 2)
                End If
                With T(nT)
                    .veh = vv: .loadWt = wt: .srcRow = r: .srcSheet = ws.Name
                    If ws.Rows(r).Hidden Then hidT = hidT + 1
                    If colLr > 0 Then .lr = Trim(CStr(a(r, colLr))) Else .lr = ""
                    If colLD > 0 Then .rawLoad = a(r, colLD) Else .rawLoad = Empty
                    If colUD > 0 Then .rawUnload = a(r, colUD) Else .rawUnload = Empty
                    If colUW > 0 Then
                        If IsNum(a(r, colUW)) Then .unloadWt = Num(a(r, colUW)): .hasUnload = (.unloadWt > 0)
                    End If
                    If colRate > 0 Then .rate = Num(a(r, colRate))
                    If colTotal > 0 Then
                        If IsNum(a(r, colTotal)) Then .total = Num(a(r, colTotal)): .hasTotal = True
                    End If
                    If colCO > 0 Then .cashOffice = Num(a(r, colCO))
                    Dim g As Long, q As Double, pr As Double, am As Double, cs As Double
                    .diesel = 0: .litres = 0: .cash = 0: .fillNote = ""
                    For g = 1 To nG
                        q = 0: pr = 0: am = 0: cs = 0
                        If gQty(g) > 0 Then q = Num(a(r, gQty(g)))
                        If gRate(g) > 0 Then pr = Num(a(r, gRate(g)))
                        If gAmt(g) > 0 Then am = Num(a(r, gAmt(g)))
                        If gCash(g) > 0 Then cs = Num(a(r, gCash(g)))
                        .diesel = .diesel + am + cs: .cash = .cash + cs
                        If am > 0 Then .litres = .litres + q
                        If q > 0 And pr > 0 And am > 0 Then
                            If Abs(q * pr - am) > 1 Then .fillNote = .fillNote & Format(q, "0.##") & " L x " & Format(pr, "0.00") & " = " & Format(q * pr, "#,##0") & " but SSFC wrote " & Format(am, "#,##0") & "; "
                        End If
                    Next g
                End With
                If vehOfBlock = "" Then vehOfBlock = vv
            End If
        Next r
        If vehOfBlock = "" Then vehOfBlock = named
        If vehOfBlock = "" Then GoTo NextBlock
        nV = nV + 1
        If nV > UBound(V) Then
            ReDim Preserve V(1 To nV * 2)
        End If
        V(nV).veh = vehOfBlock: V(nV).t0 = firstT: V(nV).nT = nT - firstT + 1
        v(nV).hasSub = False: v(nV).hasNet = False: v(nV).srcSheet = ws.Name
        ' the subtotal row: a number in TOTAL just under the trips, with no words on the row
        For r = lastTrip + 1 To IIf(lastTrip + 2 < lastR, lastTrip + 2, lastR)
            If colTotal > 0 Then
                If IsNum(a(r, colTotal)) And Not RowHasWords(a, r, nC) Then
                    V(nV).subtotal = Num(a(r, colTotal)): V(nV).hasSub = True: Exit For
                End If
            End If
        Next r
        ' the deduction lines and NET AMOUNT: a label, and its number
        For r = lastTrip + 1 To lastR
            For c = 1 To nC
                If VarType(a(r, c)) = vbString Then
                    Dim lab As String, kind As String, amt As Double, found As Boolean
                    lab = Trim(CStr(a(r, c)))
                    If HasAlpha(lab) And NormVeh(lab) = "" Then
                        kind = KindOf(lab)
                        If kind <> "" And kind <> "total" Then
                            found = False
                            If colTotal > c Then
                                If IsNum(a(r, colTotal)) Then amt = Num(a(r, colTotal)): found = True
                            End If
                            If Not found Then
                                Dim c2 As Long
                                For c2 = c + 1 To nC
                                    If IsNum(a(r, c2)) Then amt = Num(a(r, c2)): found = True: Exit For
                                Next c2
                            End If
                            If found Then
                                If kind = "net" Then
                                    V(nV).net = amt: V(nV).hasNet = True
                                Else
                                    nD = nD + 1
                                    If nD > UBound(D) Then
                                        ReDim Preserve D(1 To nD * 2)
                                    End If
                                    D(nD).veh = vehOfBlock: D(nD).label = lab: d(nD).kind = kind: d(nD).amount = Round(amt, 2): d(nD).blk = nV
                                    If ws.Rows(r).Hidden Then hidD = hidD & IIf(hidD = "", "", ", ") & Short(vehOfBlock) & " " & lab & " " & Rs(amt)
                                End If
                                Exit For
                            End If
                        End If
                    End If
                End If
            Next c
        Next r
NextBlock:
    Next k
    If hidT > 0 Then AddFind "CHECK", "file", "", 0, hidT & " trip row(s) are hidden on SSFC's sheet '" & ws.Name & "' - they were read; unhide them and look"
    If hidD <> "" Then AddFind "CHECK", "file", "", 0, "Deductions on hidden rows of SSFC's sheet '" & ws.Name & "': " & hidD & " - they were read; ask why they are hidden"
End Function

' the expense (bill) sheet: True when it had bills
Private Function ReadBills(ws As Worksheet) As Boolean
    Dim a As Variant, nR As Long, nC As Long
    a = SheetValues(ws, nR, nC)
    If nR < 2 Then Exit Function
    Dim r As Long, c As Long, nBill As Long, firstBill As Long
    Dim isBill() As Boolean: ReDim isBill(1 To nR)
    For r = 1 To nR
        For c = 1 To nC
            If NormVeh(a(r, c)) <> "" Then isBill(r) = True: Exit For
        Next c
        If isBill(r) Then
            nBill = nBill + 1
            If firstBill = 0 Then firstBill = r
        End If
    Next r
    If nBill < 2 Then Exit Function
    ' what is in each column
    Dim sVeh() As Long, sCat() As Long, sNum() As Long, sDate() As Long, sText() As Long, sInt() As Long, sSum() As Double
    ReDim sVeh(1 To nC): ReDim sCat(1 To nC): ReDim sNum(1 To nC): ReDim sDate(1 To nC): ReDim sText(1 To nC): ReDim sInt(1 To nC): ReDim sSum(1 To nC)
    For r = 1 To nR
        If isBill(r) Then
            For c = 1 To nC
                Dim v As Variant: v = a(r, c)
                If Not IsEmpty(v) And CStr(v) <> "" Then
                    If NormVeh(v) <> "" Then sVeh(c) = sVeh(c) + 1
                    If VarType(v) = vbString Then
                        If IsCat(CStr(v)) Then sCat(c) = sCat(c) + 1
                        If HasAlpha(CStr(v)) And NormVeh(v) = "" Then sText(c) = sText(c) + Len(Trim(CStr(v)))
                    End If
                    If IsNumeric(v) And VarType(v) <> vbString Then
                        sNum(c) = sNum(c) + 1
                        If Num(v) > 0 Then sSum(c) = sSum(c) + Num(v)
                        If Num(v) = Int(Num(v)) Then sInt(c) = sInt(c) + 1
                    ElseIf VarType(v) = vbString Then
                        If IsNum(v) Then sNum(c) = sNum(c) + 1: sSum(c) = sSum(c) + Abs(Num(v))
                    End If
                    If LooksDate(v) Then sDate(c) = sDate(c) + 1
                End If
            Next c
        End If
    Next r
    ' a header row, when there is one, settles it
    Dim hVeh As Long, hAmt As Long, hCat As Long, hDesc As Long, hDate As Long, hBill As Long
    For r = 1 To firstBill - 1
        For c = 1 To nC
            Dim t As String: t = Up(a(r, c))
            If t <> "" Then
                If InStr(t, "VEHICLE") > 0 Or InStr(t, "TRUCK") > 0 Then
                    hVeh = c
                ElseIf InStr(t, "PAYMENT") > 0 Or InStr(t, "AMOUNT") > 0 Or InStr(t, "TOTAL") > 0 Or InStr(t, "AMT") > 0 Then
                    hAmt = c
                ElseIf InStr(t, "EXPENSE") > 0 Or InStr(t, "HEAD") > 0 Or InStr(t, "TYPE") > 0 Or InStr(t, "CATEG") > 0 Then
                    hCat = c
                ElseIf InStr(t, "REMARK") > 0 Or InStr(t, "PARTIC") > 0 Or InStr(t, "DESC") > 0 Or InStr(t, "ITEM") > 0 Or InStr(t, "DETAIL") > 0 Then
                    hDesc = c
                ElseIf InStr(t, "DATE") > 0 Then
                    hDate = c
                ElseIf InStr(t, "BILL") > 0 Or InStr(t, "VOUCH") > 0 Then
                    hBill = c
                End If
            End If
        Next c
    Next r
    Dim colVeh As Long, colCat As Long, colDate As Long, colAmt As Long, colDesc As Long, best As Long
    colVeh = hVeh
    If colVeh = 0 Then
        For c = 1 To nC
            If sVeh(c) > best Then best = sVeh(c): colVeh = c
        Next c
    End If
    colCat = hCat
    If colCat = 0 Then
        best = 0
        For c = 1 To nC
            If c <> colVeh And sCat(c) >= nBill * 0.5 And sCat(c) > best Then best = sCat(c): colCat = c
        Next c
    End If
    colDate = hDate
    If colDate = 0 Then
        best = 0
        For c = 1 To nC
            If c <> colVeh And c <> colCat And sDate(c) >= nBill * 0.4 And sDate(c) > best Then best = sDate(c): colDate = c
        Next c
    End If
    colAmt = hAmt
    If colAmt = 0 Then
        ' right of the vehicle, a number on most bills - the one adding up to most
        For c = colVeh + 1 To nC
            If c <> colCat And c <> colDate And sNum(c) >= nBill * 0.5 Then
                If colAmt = 0 Then
                    colAmt = c
                ElseIf sSum(c) > sSum(colAmt) Then
                    colAmt = c
                End If
            End If
        Next c
    End If
    colDesc = hDesc
    If colDesc = 0 Then
        best = 0
        For c = 1 To nC
            If c <> colVeh And c <> colCat And c <> colDate And c <> colAmt And sText(c) > best Then best = sText(c): colDesc = c
        Next c
    End If
    If colVeh = 0 Or colAmt = 0 Then
        AddFind "CHECK", "bill", "", 0, "Sheet '" & ws.Name & "': couldn't tell its vehicle / amount columns - its bills weren't read."
        Exit Function
    End If
    For r = 1 To nR
        If isBill(r) Then
            Dim vv As String: vv = NormVeh(a(r, colVeh))
            If vv = "" Then
                For c = 1 To nC
                    If vv = "" Then vv = NormVeh(a(r, c))
                Next c
            End If
            Dim amtV As Variant: amtV = a(r, colAmt)
            If vv <> "" And IsNum(amtV) Then
                nB = nB + 1
                If nB > UBound(B) Then
                    ReDim Preserve B(1 To nB * 2)
                End If
                With B(nB)
                    .veh = vv: .amount = Round(Num(amtV), 2): .srcSheet = ws.Name: .srcRow = r
                    If colDesc > 0 Then .desc = Squeeze(CStr(a(r, colDesc))) Else .desc = ""
                    If colCat > 0 Then .cat = Squeeze(CStr(a(r, colCat))) Else .cat = ""
                    If hBill > 0 Then .billNo = Trim(CStr(a(r, hBill))) Else .billNo = ""
                    If .cat <> "" Then .kind = KindOf(.cat) Else .kind = KindOf(.desc)
                    If .kind = "" Or .kind = "net" Or .kind = "total" Then .kind = "other"
                    .isDef = IsDef(.desc) Or IsDef(.cat)
                    If .isDef And (.kind = "maint" Or .kind = "other") Then .kind = "maint"
                    .dt = 0
                    If colDate > 0 Then .dt = DateNear(a(r, colDate), gMonth)
                    .others = OtherVehicles(.desc, vv)
                End With
            End If
        End If
    Next r
    ReadBills = True
End Function

Private Sub ReadLd(ws As Worksheet)
    Dim a As Variant, nR As Long, nC As Long
    a = SheetValues(ws, nR, nC)
    If nR < 2 Then Exit Sub
    Dim r As Long, c As Long, t As String
    Dim hAmt As Long, hVeh As Long, hDays As Long, hInv As Long, hWt As Long
    For r = 1 To IIf(nR < 4, nR, 4)
        For c = 1 To nC
            t = Up(a(r, c))
            If InStr(t, "LD AMOUNT") > 0 Or InStr(t, "L D AMOUNT") > 0 Then
                hAmt = c
            ElseIf InStr(t, "TRUCK") > 0 Or InStr(t, "VEHICLE") > 0 Then
                hVeh = c
            ElseIf Left(t, 4) = "DAYS" Then
                hDays = c
            ElseIf InStr(t, "INV") > 0 And InStr(t, "DATE") > 0 Then
                hInv = c
            ElseIf InStr(t, "NET W") > 0 Then
                hWt = c
            End If
        Next c
    Next r
    If hAmt = 0 Then Exit Sub
    For r = 1 To nR
        Dim vv As String: vv = ""
        If hVeh > 0 Then vv = NormVeh(a(r, hVeh))
        If vv <> "" Then
            nL = nL + 1
            If nL > UBound(L) Then
                ReDim Preserve L(1 To nL * 2)
            End If
            L(nL).veh = vv
            L(nL).amount = Num(a(r, hAmt))
            If hDays > 0 Then L(nL).days = Num(a(r, hDays))
            If hWt > 0 Then L(nL).wt = Num(a(r, hWt))
            If hInv > 0 Then L(nL).inv = DateNear(a(r, hInv), 0)
        End If
    Next r
End Sub

' dates, read against the month: each trip's loading and unloading date together
Private Sub ResolveDates()
    Dim i As Long, j As Long
    For i = 1 To nT
        TripDates T(i).rawLoad, T(i).rawUnload, T(i).loadDate, T(i).unloadDate, T(i).dateFixed
    Next i
    For j = 1 To nL
        If L(j).inv > 0 Then L(j).inv = SwapNear(L(j).inv, gMonth)
    Next j
End Sub

'==================================================================
'  MATCHING AND POSTING
'==================================================================
' the Trip Register's columns, each by its heading in row 2; "" when all are there, else the missing ones
Private Function FindRegisterColumns(wsTR As Worksheet) As String
    Dim miss As String
    Dim c As Long, k As Long, key As String, names As Variant, at() As Long, one As Variant
    names = Array("vehicleno|vehicle", "tripno", "loadingdate", "loadweight", "unloaddate", "unloadweight", "loadingport", "destination", _
                  "priceton", "tripbhada", "ssfcdieselltr", "ssfcdieselamount", "driverssfcpayment", "ssfcmisc", "ssfcnetamount", "month", _
                  "fastag", "maintainance|maintenance", "tyre", "lessoverunload|overunload", "rtoentry", "rtochallan", "shortage", "documentexpense")
    ReDim at(0 To UBound(names))
    For c = 1 To COLS_TR
        key = KeyOf(wsTR.Cells(TR_HDR_ROWS, c).Value)
        If key <> "" Then
            For k = 0 To UBound(names)
                If at(k) = 0 And InStr("|" & names(k) & "|", "|" & key & "|") > 0 Then at(k) = c: Exit For
            Next k
        End If
    Next c
    For k = 0 To UBound(names)
        If at(k) = 0 Then
            one = Split(names(k), "|")
            miss = miss & IIf(miss = "", "", ", ") & one(0)
        End If
    Next k
    cVeh = at(0): cTrip = at(1): cLoadDate = at(2): cLW = at(3): cUnloadDate = at(4): cUW = at(5): cPort = at(6): cDest = at(7)
    cRate = at(8): cBhada = at(9): cDslL = at(10): cDslAmt = at(11): cY = at(12): cAA = at(13): cAL = at(14): cMonth = at(15)
    For k = 0 To 7
        cDed(k) = at(16 + k)
    Next k
    FindRegisterColumns = miss
End Function

' each SSFC trip -> the register row. First every trip with the same weight within a week; then, of
' those left, the nearest date within 3 days (weight within 1 T); then the same weight within 45 days.
' (One pass at a time over all trips, so a near miss can't take the row another trip matches exactly.)
Private Sub MatchTrips()
    Dim i As Long, r As Long, best As Long, bestGap As Double, gap As Double, dw As Double, pass As Long, n As Long
    n = gRowsTR
    For i = 1 To nT
        t(i).trRow = 0: t(i).how = "": t(i).hint = ""
    Next i
    If n <= TR_HDR_ROWS Then Exit Sub
    Dim rv() As String, rw() As Double, rd() As Date, used() As Boolean
    ReDim rv(1 To n): ReDim rw(1 To n): ReDim rd(1 To n): ReDim used(1 To n)
    For r = TR_HDR_ROWS + 1 To n
        rv(r) = NormVeh(aTR(r, cVeh)): rw(r) = Num(aTR(r, cLW)): rd(r) = CDateOr0(aTR(r, cLoadDate))
    Next r
    For pass = 1 To 3
        For i = 1 To nT
            If t(i).trRow = 0 Then
                best = 0: bestGap = 1E+30
                For r = TR_HDR_ROWS + 1 To n
                    If rw(r) > 0 And Not used(r) Then
                        If rv(r) = t(i).veh Then
                            dw = Abs(rw(r) - t(i).loadWt)
                            If rd(r) = 0 Or t(i).loadDate = 0 Then gap = 45 Else gap = Abs(rd(r) - t(i).loadDate)
                            Select Case pass
                                Case 1
                                    If dw < 0.011 And gap <= 7 And gap < bestGap Then bestGap = gap: best = r
                                Case 2
                                    If gap <= 3 And dw <= 1 And gap + dw / 100 < bestGap Then bestGap = gap + dw / 100: best = r
                                Case 3
                                    If dw < 0.011 And gap <= 45 And gap < bestGap Then bestGap = gap: best = r
                            End Select
                        End If
                    End If
                Next r
                If best > 0 Then
                    t(i).trRow = best: used(best) = True
                    t(i).how = Choose(pass, "weight", "date", "weight, " & CLng(bestGap) & " days apart")
                    If pass = 3 Then AddFind "NOTE", "trip", t(i).veh, 0, Short(t(i).veh) & " " & Txt(aTR(best, cTrip)) & ": matched on its weight (" & t(i).loadWt & " T) only - SSFC's loading date " & DM(t(i).loadDate) & " is not yours, " & DM(rd(best))
                End If
            End If
        Next i
    Next pass
    ' a trip that isn't under its vehicle: is it under another one?
    For i = 1 To nT
        If t(i).trRow = 0 And t(i).loadDate > 0 Then
            For r = TR_HDR_ROWS + 1 To n
                If Not used(r) And rd(r) > 0 And rv(r) <> t(i).veh And t(i).hint = "" Then
                    If Abs(rw(r) - t(i).loadWt) < 0.011 And Abs(rd(r) - t(i).loadDate) <= 1 Then t(i).hint = Short(rv(r)) & " " & Txt(aTR(r, cTrip))
                End If
            Next r
        End If
    Next i
End Sub

' ---- posting: backup, clear, write, read back. Returns the line that proves it for the last message ----
Private Function PostStatement(wsTR As Worksheet, monthRows As Collection) As String
    Dim i As Long, k As Long, r As Long, rw As Variant, c As Long, was As Double, now2 As Double
    Dim matched As SDict, mine As SDict, touched As Collection
    Set matched = New SDict: Set touched = New Collection
    Set mine = RowsPostedFor(gMonth)
    For i = 1 To nT
        If t(i).trRow > 0 Then matched.SetItem t(i).trRow, True
    Next i
    ' every row this run may change: the month's, and the matched trips registered in another month
    For Each rw In monthRows
        touched.Add rw
    Next rw
    For i = 1 To nT
        If t(i).trRow > 0 Then
            If Not InRows(monthRows, t(i).trRow) Then touched.Add t(i).trRow
        End If
    Next i
    BackupRows wsTR, touched
    gPosting = True

    ' what the register had by head (to say so when the statement has nothing for it)
    Dim had As SDict: Set had = New SDict
    For Each rw In monthRows
        For k = 0 To 8
            was = Num(aTR(rw, HeadColNo(k)))
            If was <> 0 Then had.SetItem NormVeh(aTR(rw, cVeh)) & "|" & k, NZd(had.Item(NormVeh(aTR(rw, cVeh)) & "|" & k)) + was
        Next k
    Next rw

    ' cash office (Y): this statement's trips. A trip of the month that isn't in it keeps what another
    ' statement put there - unless an earlier run of this same statement did
    Dim yv As SDict: Set yv = New SDict
    For i = 1 To nT
        If t(i).trRow > 0 Then yv.SetItem t(i).trRow, NZd(yv.Item(t(i).trRow)) + t(i).cashOffice
    Next i
    For Each rw In touched
        If matched.Exists(rw) Then
            PutCell wsTR, CLng(rw), cY, yv.Item(rw)
        ElseIf Num(aTR(rw, cY)) <> 0 Then
            If mine.Exists(NormVeh(aTR(rw, cVeh)) & "|" & UCase(Txt(aTR(rw, cTrip)))) Then
                PutCell wsTR, CLng(rw), cY, 0
            Else
                AddFind "CHECK", "register", NormVeh(aTR(rw, cVeh)), Num(aTR(rw, cY)), Short(NormVeh(aTR(rw, cVeh))) & " " & Txt(aTR(rw, cTrip)) & " (row " & rw & ") has a cash office of " & Rs(Num(aTR(rw, cY))) & " but isn't in this statement - left as it was"
            End If
        End If
    Next rw
    ' deductions: cleared on the month's rows, then each vehicle's total by head on its last trip
    For Each rw In monthRows
        For k = 0 To 8
            If Not IsEmpty(aTR(rw, HeadColNo(k))) Then PutCell wsTR, CLng(rw), HeadColNo(k), 0
        Next k
    Next rw
    Dim want As Double, wantD As Double, sums As SDict: Set sums = New SDict
    For i = 1 To nD
        If d(i).col <> "" Then
            r = 0
            For Each rw In monthRows
                If NormVeh(aTR(rw, cVeh)) = d(i).veh And CLng(rw) > r Then r = CLng(rw)
            Next rw
            If r > 0 Then
                sums.SetItem r & "|" & HeadIndex(d(i).col), NZd(sums.Item(r & "|" & HeadIndex(d(i).col))) + d(i).amount
                wantD = wantD + d(i).amount
            Else
                AddFind "CHECK", "register", d(i).veh, d(i).amount, d(i).veh & ": """ & d(i).label & """ Rs " & Format(d(i).amount, "#,##0") & " not posted - the vehicle has no trip in the Trip Register this month"
            End If
        End If
    Next i
    Dim key As Variant, p() As String
    For Each key In sums.keys
        p = Split(CStr(key), "|")
        PutCell wsTR, CLng(p(0)), HeadColNo(CLng(p(1))), Round(CDbl(sums.Item(key)), 2)
    Next key
    For Each key In had.keys
        p = Split(CStr(key), "|"): was = 0
        For i = 1 To nD
            If d(i).veh = p(0) And d(i).col <> "" Then
                If HeadIndex(d(i).col) = CLng(p(1)) Then was = was + 1
            End If
        Next i
        If was = 0 Then AddFind "CHECK", "register", p(0), CDbl(had.Item(key)), Short(p(0)) & ": your register had " & Rs(CDbl(had.Item(key))) & " under " & HeadName(CLng(p(1))) & " this month, but the statement has no such deduction - cleared (it is in '" & BAK_SHEET & "')"
    Next key

    ' ---- read back ----
    Dim gotY As Double, gotD As Double
    For i = 1 To nT
        If t(i).trRow > 0 Then want = want + t(i).cashOffice
    Next i
    For Each key In yv.keys
        gotY = gotY + NZ(wsTR.Cells(CLng(key), cY))
    Next key
    For Each rw In monthRows
        For k = 0 To 8
            gotD = gotD + NZ(wsTR.Cells(CLng(rw), HeadColNo(k)))
        Next k
    Next rw
    If Abs(gotY - want) > 1 Or Abs(gotD - wantD) > 1 Then
        Err.Raise 50513, , "read back, the register has cash office " & Rs(gotY) & " and deductions " & Rs(gotD) & "; the statement has " & Rs(want) & " and " & Rs(wantD)
    End If
    gPosting = False
    PostStatement = "Posted and read back: cash office " & Rs(gotY) & ", deductions " & Rs(gotD) & " - the same as the statement."
End Function

' a value into a register cell; 0 empties it. A formula there is never overwritten
Private Sub PutCell(wsTR As Worksheet, ByVal r As Long, ByVal c As Long, ByVal x As Double)
    If wsTR.Cells(r, c).HasFormula And HasAlpha(CStr(wsTR.Cells(r, c).Formula)) Then      ' (=5000+300 is a typed amount, not a formula to keep)
        If Abs(NZ(wsTR.Cells(r, c)) - x) > 0.5 Then Err.Raise 50514, , "cell " & ColLetter(c) & r & " of the Trip Register has a formula - make it a plain amount or empty, then run again"
        Exit Sub
    End If
    If x = 0 Then wsTR.Cells(r, c).ClearContents Else wsTR.Cells(r, c).Value = x
End Sub

Private Function InRows(rows2 As Collection, ByVal r As Long) As Boolean
    Dim rw As Variant
    For Each rw In rows2
        If CLng(rw) = r Then InRows = True: Exit Function
    Next rw
End Function

' the deduction heads by number: 0-7 = AD:AK's heads, 8 = SSFC Misc (AA)
Private Function HeadIndex(ByVal code As String) As Long
    Dim p As Long
    HeadIndex = -1
    If code = "AA" Then HeadIndex = 8: Exit Function
    p = InStr(" " & HEADS & " ", " " & UCase(Trim(code)) & " ")
    If p > 0 And Len(Trim(code)) = 2 Then HeadIndex = (p - 1) \ 3
End Function

Private Function HeadColNo(ByVal k As Long) As Long
    If k = 8 Then HeadColNo = cAA Else HeadColNo = cDed(k)
End Function

Private Function HeadName(ByVal k As Long) As String
    Dim n As Variant
    n = Array("Fastag", "Maintenance", "Tyre", "Over / unload", "RTO entry", "RTO challan", "Shortage", "Document exp.", "SSFC Misc (other labels)")
    HeadName = n(k)
End Function

'==================================================================
'  THE CHECKS
'==================================================================
Private Sub RunChecks()
    Dim i As Long, j As Long, k As Long, r As Long, dv As Double
    ' ---- their arithmetic ----
    For i = 1 To nV
        Dim rowSum As Double: rowSum = 0
        For j = V(i).t0 To V(i).t0 + V(i).nT - 1
            With T(j)
                If .fillNote <> "" Then AddFind "CHECK", "math", .veh, 0, Short(.veh) & " trip loaded " & DM(.loadDate) & ": " & .fillNote
                If .hasTotal Then
                    rowSum = rowSum + .total
                    dv = Round(.loadWt * .rate - .diesel - .cashOffice - .total, 2)
                    If Abs(dv) > 1 Then AddFind IIf(dv > 0, "CLAIM", "NOTE"), "math", .veh, IIf(dv > 0, dv, 0), Short(.veh) & " trip loaded " & DM(.loadDate) & " (" & .loadWt & " T): freight " & Rs(.loadWt * .rate) & " - diesel " & Rs(.diesel) & " - cash office " & Rs(.cashOffice) & " = " & Rs(.loadWt * .rate - .diesel - .cashOffice) & ", but SSFC's total is " & Rs(.total)
                End If
            End With
        Next j
        If V(i).hasSub And V(i).nT > 0 Then
            dv = Round(rowSum - V(i).subtotal, 2)
            If Abs(dv) > 1 Then AddFind IIf(dv > 0, "CLAIM", "NOTE"), "math", V(i).veh, IIf(dv > 0, dv, 0), Short(V(i).veh) & ": its trips' totals add up to " & Rs(rowSum) & ", but SSFC's subtotal is " & Rs(V(i).subtotal)
        End If
        If V(i).hasNet Then
            Dim baseAmt As Double, ded As Double
            If V(i).hasSub Then baseAmt = V(i).subtotal Else baseAmt = rowSum
            ded = 0
            For j = 1 To nD
                If d(j).blk = i Then ded = ded + d(j).amount
            Next j
            dv = Round(baseAmt - ded - V(i).net, 2)
            If Abs(dv) > 1 Then AddFind IIf(dv > 0, "CLAIM", "NOTE"), "math", V(i).veh, IIf(dv > 0, dv, 0), Short(V(i).veh) & ": " & Rs(baseAmt) & " - deductions " & Rs(ded) & " = " & Rs(baseAmt - ded) & ", but SSFC's NET AMOUNT is " & Rs(V(i).net)
        End If
    Next i

    ' (trips, rate, weights, diesel, DEF, LD and the register's figures are checked live, by
    '  formulas in the SSFC Check sheet: they follow your corrections to the Trip Register)
    Dim nFixed As Long
    For i = 1 To nT
        If T(i).dateFixed Then nFixed = nFixed + 1
    Next i
    If nFixed > 0 Then AddFind "NOTE", "trip", "", 0, nFixed & " of SSFC's dates were typed month-first or saved day/month swapped - read the right way round"
    ' a rate SSFC paid that is another route's rate (the rate gap itself is in the live trip table)
    Dim seen As String, other As String, key As String
    For i = 1 To nT
        If T(i).trRow > 0 Then
            If Abs(Num(aTR(T(i).trRow, cRate)) - T(i).rate) > 0.5 Then
                other = OtherRouteOfRate(T(i).rate, Txt(aTR(T(i).trRow, cPort)), Txt(aTR(T(i).trRow, cDest)))
                key = "|" & Txt(aTR(T(i).trRow, cPort)) & ">" & Txt(aTR(T(i).trRow, cDest)) & ">" & T(i).rate & "|"
                If other <> "" And InStr(seen, key) = 0 Then
                    seen = seen & key
                    AddFind "NOTE", "rate", "", 0, "SSFC paid Rs " & Format(T(i).rate, "#,##0") & "/T on " & Txt(aTR(T(i).trRow, cPort)) & " -> " & Txt(aTR(T(i).trRow, cDest)) & " trips (e.g. " & Short(T(i).veh) & " " & Txt(aTR(T(i).trRow, cTrip)) & "): that is your " & other & " rate - is the route right in the register, or did SSFC pay the wrong route?"
                End If
            End If
        End If
    Next i

    ' ---- deductions that need a paper; RTO entry against the others ----
    For i = 1 To nD
        If D(i).kind = "emi" And D(i).amount > 0 Then AddFind "CLAIM", "deduction", D(i).veh, D(i).amount, Short(D(i).veh) & ": SSFC deducted an instalment / EMI """ & D(i).label & """ " & Rs(D(i).amount) & " - you pay your EMIs to the bank yourself (not posted)"
        If (D(i).kind = "other" Or D(i).kind = "gps" Or D(i).kind = "penalty" Or D(i).kind = "union") And D(i).amount > 0 Then
            AddFind "CHECK", "deduction", D(i).veh, D(i).amount, Short(D(i).veh) & ": SSFC deducted """ & D(i).label & """ " & Rs(D(i).amount) & IIf(D(i).kind = "other", " - a line not in its usual list;", " -") & " ask for the bill / proof (posted to SSFC Misc)"
        End If
    Next i
    Dim ents() As Double, nE As Long, usual As Double, x As Double: ReDim ents(1 To nV + 1)
    For i = 1 To nV
        x = 0: If VehIndex(v(i).veh) = i Then x = DedSum(v(i).veh, "rtoEntry")
        If x > 0 Then nE = nE + 1: ents(nE) = x
    Next i
    If nE > 0 Then
        SortD ents, nE
        ' what most vehicles pay: the most common amount (a tie goes to the lower)
        Dim bestN As Long, runN As Long, q As Long
        usual = ents(1): bestN = 0
        For q = 1 To nE
            runN = 1
            If q > 1 Then
                If ents(q) = ents(q - 1) Then runN = runN + 1
            End If
            If runN > bestN Then bestN = runN: usual = ents(q)
        Next q
        For i = 1 To nV
            x = 0: If VehIndex(v(i).veh) = i Then x = DedSum(v(i).veh, "rtoEntry")
            If x > usual + 1 Then
                ' one or two charged more is a flag; as many on the higher amount as the lower is a question
                Dim sameN As Long: sameN = 0
                For q = 1 To nE
                    If ents(q) = x Then sameN = sameN + 1
                Next q
                If sameN >= nE * 0.4 Then
                    AddFind "CHECK", "deduction", V(i).veh, x - usual, Short(V(i).veh) & ": RTO entry " & Rs(x) & " - " & sameN & " vehicles were charged that, the others " & Rs(usual) & ": ask SSFC why"
                Else
                    AddFind "CLAIM", "deduction", V(i).veh, x - usual, Short(V(i).veh) & ": RTO entry " & Rs(x) & " - the other vehicles pay " & Rs(usual)
                End If
            End If
            If x > 0 And TripsOf(v(i).veh) = 0 Then AddFind "CHECK", "deduction", V(i).veh, x, Short(V(i).veh) & ": RTO entry " & Rs(x) & " in a month it ran no trip"
        Next i
    End If

    ' ---- the bills behind the deductions, head by head ----
    If nB > 0 Then
        Dim grp As Variant, gName As Variant, kinds As Variant
        grp = Array("maint", "over", "tyre", "rto")
        gName = Array("maintenance (incl. DEF, documents, GPS)", "over / unload (incl. driver fooding)", "tyre", "RTO challan")
        kinds = Array("|maint|docExp|other|gps|", "|lessOver|fooding|", "|tyre|", "|rtoChallan|")
        For i = 1 To nV
            For k = 0 To IIf(VehIndex(v(i).veh) = i, 3, -1)
                Dim dS As Double, bS As Double: dS = 0: bS = 0
                For j = 1 To nD
                    If D(j).veh = V(i).veh And InStr(kinds(k), "|" & D(j).kind & "|") > 0 Then dS = dS + D(j).amount
                Next j
                For j = 1 To nB
                    If B(j).veh = V(i).veh And InStr(kinds(k), "|" & B(j).kind & "|") > 0 Then bS = bS + B(j).amount
                Next j
                dv = Round(dS - bS, 2)
                If dv > 1 Then AddFind "CLAIM", "bill", V(i).veh, dv, Short(V(i).veh) & " - " & gName(k) & ": SSFC deducted " & Rs(dS) & ", its bills add up to " & Rs(bS) & " - " & Rs(dv) & " with no bill behind it"
                If dv < -1 Then AddFind "NOTE", "bill", V(i).veh, 0, Short(V(i).veh) & " - " & gName(k) & ": bills of " & Rs(bS) & ", SSFC deducted only " & Rs(dS)
            Next k
        Next i
        ' twice in the bills (RTO challans pass the same place on each trip: only past 2 a trip)
        For i = 1 To nB
            Dim same As Long: same = 0
            For j = 1 To i - 1
                If B(j).veh = B(i).veh And B(j).dt = B(i).dt And Abs(B(j).amount - B(i).amount) < 0.5 And UCase(B(j).desc) = UCase(B(i).desc) Then same = same + 1
            Next j
            If B(i).kind = "rtoChallan" Then
                Dim nTr As Long: nTr = TripsOf(B(i).veh)
                If same + 1 = nTr * 2 + 1 Then AddFind "CHECK", "bill", B(i).veh, B(i).amount, Short(B(i).veh) & ": """ & B(i).desc & """ " & Rs(B(i).amount) & " is charged " & (same + 1) & " times - more than twice for each of its " & nTr & " trips"
            ElseIf same = 1 And Not B(i).isDef Then
                AddFind "CHECK", "bill", B(i).veh, B(i).amount, Short(B(i).veh) & ": """ & B(i).desc & """ " & Rs(B(i).amount) & " on " & DM(B(i).dt) & " is in the bills twice (" & B(i).srcSheet & " row " & B(i).srcRow & ")"
            End If
            If B(i).billNo <> "" And B(i).billNo <> "0" Then
                For j = 1 To i - 1
                    If B(j).billNo = B(i).billNo And B(j).veh = B(i).veh And Abs(B(j).amount - B(i).amount) < 0.5 Then AddFind "CLAIM", "bill", B(i).veh, B(i).amount, Short(B(i).veh) & ": bill no. " & B(i).billNo & " (""" & B(i).desc & """, " & Rs(B(i).amount) & ") is charged twice": Exit For
                Next j
            End If
            If B(i).others <> "" Then AddFind "CHECK", "bill", B(i).veh, B(i).amount, Short(B(i).veh) & ": one bill """ & B(i).desc & """ (" & Rs(B(i).amount) & ") names " & B(i).others & " too, but is charged to " & Short(B(i).veh) & " alone - check it isn't charged to them as well"
        Next i
    End If

    CheckAgainstLog
    CheckRepeats

    ' ---- LD: each penalty's trip (the days are compared live) ----
    Dim bestG As Double, g2 As Double
    For i = 1 To nL
        L(i).trRow = 0: bestG = 1E+30
        If L(i).inv > 0 Then
            For r = TR_HDR_ROWS + 1 To gRowsTR
                If NormVeh(aTR(r, cVeh)) = L(i).veh Then
                    g2 = DayGap(aTR(r, cLoadDate), L(i).inv)
                    If g2 <= 7 And (L(i).wt = 0 Or Abs(Num(aTR(r, cLW)) - L(i).wt) < 0.6) And g2 < bestG Then bestG = g2: L(i).trRow = r
                End If
            Next r
        End If
    Next i
End Sub

'==================================================================
'  THE REPORT SHEET
'==================================================================
' The SSFC Check sheet. SSFC's figures are written as values (what SSFC billed); yours are
' FORMULAS into the Trip Register, HSD Data and Urea DEF, and so are the differences, the
' flags and the Rs to claim - correct the register and the sheet follows. Which register row
' each SSFC trip is (and each LD penalty's trip) is set when the macro runs: run it again only
' after adding or deleting trips.
Private Sub BuildCheckSheet(ByVal posted As Boolean)
    Dim ws As Worksheet, monthRows As Collection
    Set monthRows = MonthRowsOf(False)          ' every vehicle's trips, also of one the statement leaves out
    Set ws = FindSheet(RPT_SHEET)
    If ws Is Nothing Then
        Set ws = ThisWorkbook.Worksheets.Add(After:=ThisWorkbook.Worksheets(ThisWorkbook.Worksheets.Count))
        ws.Name = RPT_SHEET
    Else
        ws.Cells.FormatConditions.Delete
        ws.Cells.Clear
        ws.Columns.Hidden = False
    End If
    Dim i As Long, j As Long, r As Long, k As Long, fx As String
    Dim ms As String: ms = Trim(Str(CLng(gMonth)))
    ' HSD Data and Urea DEF columns, found by their headings
    Dim hV As String, hQ As String, hA As String, hS As String, hT As String
    hV = ColRef("HSD Data", "vehicle|vehicleno"): hQ = ColRef("HSD Data", "quantity|qty"): hA = ColRef("HSD Data", "amount")
    hS = ColRef("HSD Data", "roname"): hT = ColRef("HSD Data", "tripid")
    Dim hasH As Boolean: hasH = (hV <> "" And hQ <> "" And hA <> "" And hS <> "" And hT <> "")
    Dim uName As String: uName = "Urea DEF"
    If ColRef(uName, "date") = "" Then uName = "Urea"
    Dim uD As String, uV As String, uA As String, uF As String
    uD = ColRef(uName, "date"): uV = ColRef(uName, "vehicle|vehicleno"): uA = ColRef(uName, "amount"): uF = ColRef(uName, "purchasedfrom")
    Dim hasU As Boolean: hasU = (uD <> "" And uV <> "" And uA <> "" And uF <> "")

    ws.Range("A1").Value = "SSFC STATEMENT CHECK - " & UCase(Format(gMonth, "mmmm yyyy"))
    ws.Range("A1").Font.Bold = True: ws.Range("A1").Font.Size = 15
    ws.Range("A2").Value = gFile & "   |   run " & Format(Now, "dd-mmm-yyyy hh:mm") & "   |   " & IIf(posted, "posted into the Trip Register (backup in '" & BAK_SHEET & "')", "checked only - nothing posted")
    ws.Range("A2").Font.Italic = True
    ws.Range("A3").Value = "LIVE: SSFC's figures are fixed; yours, the differences, the flags and the Rs to claim are formulas - correct the Trip Register / HSD Data / Urea DEF and they update. Run the macro again only after adding or deleting trips."
    ws.Range("A3").Font.Color = RGB(0, 112, 192)

    ' ---- each trip ----
    r = 7
    Section ws, r, "EACH TRIP - SSFC's figures (fixed) against your Trip Register and HSD Data (live)"
    r = r + 1
    ws.Cells(r, 1).Resize(1, 28).Value = Array("Vehicle", "LR", "Loaded", "SSFC load T", "SSFC unload T", "SSFC rate", "SSFC diesel Rs", "SSFC litres", "of it cash diesel", "SSFC cash office", _
        "Register row", "Your trip", "Your load T", "Your unload T", "Your rate", "HSD Data Rs (SSFC fills)", "HSD Data L", "Your P (L)", "Your Q (Rs)", "Your cash office (Y)", _
        "Rate: short Rs", "Weight: short Rs", "Diesel: SSFC - yours", "P/Q to correct", "Cash office: SSFC - yours", "Fill on next/last trip", "To claim", "Status")
    Hdr ws.Range(ws.Cells(r, 1), ws.Cells(r, 28))
    Dim t0 As Long, tN As Long: t0 = r + 1
    For i = 1 To nT
        r = r + 1
        With T(i)
            ws.Cells(r, 1).Resize(1, 10).Value = Array(.veh, .lr, IIf(.loadDate > 0, .loadDate, ""), .loadWt, IIf(.hasUnload, .unloadWt, ""), .rate, .diesel, .litres, IIf(.cash > 0, .cash, ""), .cashOffice)
            If .trRow > 0 Then
                ws.Cells(r, 11).Value = .trRow
                ws.Cells(r, 12).Formula = "=" & TRCell(cTrip, .trRow)
                ws.Cells(r, 13).Formula = "=" & TRCell(cLW, .trRow)
                ws.Cells(r, 14).Formula = "=" & TRCell(cUW, .trRow)
                ws.Cells(r, 15).Formula = "=" & TRCell(cRate, .trRow)
                If hasH Then
                    ws.Cells(r, 16).Formula = "=SUMIFS(" & hA & "," & hT & ",L" & r & "," & hV & ",A" & r & "," & hS & ",""*SSFC*"")"
                    ws.Cells(r, 17).Formula = "=SUMIFS(" & hQ & "," & hT & ",L" & r & "," & hV & ",A" & r & "," & hS & ",""*SSFC*"")"
                Else
                    ws.Cells(r, 16).Value = 0: ws.Cells(r, 17).Value = 0
                End If
                ws.Cells(r, 18).Formula = "=" & TRCell(cDslL, .trRow)
                ws.Cells(r, 19).Formula = "=" & TRCell(cDslAmt, .trRow)
                ws.Cells(r, 20).Formula = "=" & TRCell(cY, .trRow)
                ws.Cells(r, 21).Formula = "=ROUND((N(O" & r & ")-F" & r & ")*D" & r & ",2)"
                ws.Cells(r, 22).Formula = "=ROUND((N(M" & r & ")-D" & r & ")*F" & r & ",2)"
                ' diesel: against HSD Data's SSFC fills on the trip, else the register's Q
                ws.Cells(r, 23).Formula = "=ROUND(G" & r & "-IF(Q" & r & ">0,P" & r & ",N(S" & r & ")),2)"
                ws.Cells(r, 24).Formula = "=IF(AND(Q" & r & ">0,ABS(G" & r & "-N(S" & r & "))>MAX(100,G" & r & "*0.002)),ROUND(G" & r & "-N(S" & r & "),2),0)"
                ws.Cells(r, 25).Formula = "=ROUND(J" & r & "-N(T" & r & "),2)"
                ' the same Rs over on this trip and under on the trip before / after it: a fill to retag
                ws.Cells(r, 26).Formula = "=IF(ABS(W" & r & ")<=MAX(50,G" & r & "*0.001),0,MIN(1," & _
                    "IF(AND($A" & (r - 1) & "=$A" & r & ",N($K" & (r - 1) & ")>0),IF(ABS(N(W" & (r - 1) & ")+W" & r & ")<=100,1,0),0)+" & _
                    "IF(AND($A" & (r + 1) & "=$A" & r & ",N($K" & (r + 1) & ")>0),IF(ABS(N(W" & (r + 1) & ")+W" & r & ")<=100,1,0),0)))"
                ws.Cells(r, 27).Formula = "=IF(U" & r & ">0.5,U" & r & ",0)+IF(V" & r & ">0.5,V" & r & ",0)+IF(AND(Z" & r & "=0,W" & r & ">MAX(50,G" & r & "*0.001)),W" & r & ",0)"
                fx = "IF(U" & r & ">0.5,""RATE SHORT; "","""")&IF(U" & r & "<-0.5,""your rate is lower; "","""")&IF(V" & r & ">0.5,""WEIGHT SHORT; "","""")" & _
                    "&IF(AND(N(E" & r & ")>0,N(N" & r & ")>0,N(E" & r & ")<N(N" & r & ")-0.011),""UNLOAD SHORTAGE RISK; "","""")" & _
                    "&IF(Z" & r & "=1,""DIESEL ON NEXT/LAST TRIP - RETAG; "",IF(W" & r & ">MAX(50,G" & r & "*0.001),""DIESEL: SSFC MORE; "",IF(W" & r & "<-MAX(100,G" & r & "*0.002),""DIESEL: YOURS MORE; "","""")))" & _
                    "&IF(X" & r & "<>0,""CORRECT P/Q; "","""")&IF(ABS(Y" & r & ")>1,""CASH OFFICE (Y) DIFFERS; "","""")"
                ws.Cells(r, 29).Formula = "=" & fx
                ws.Cells(r, 28).Formula = "=IF(AC" & r & "="""",""OK"",LEFT(AC" & r & ",LEN(AC" & r & ")-2))"
            Else
                ws.Cells(r, 27).Value = 0
                ws.Cells(r, 28).Value = "NOT IN REGISTER - " & IIf(.hint <> "", "your " & .hint & " has the same weight and date: is SSFC paying it under the wrong vehicle?", "enter it, or ask SSFC whose trip it is")
            End If
        End With
    Next i
    tN = r
    ws.Columns(29).Hidden = True
    If tN >= t0 Then
        ws.Range(ws.Cells(t0, 3), ws.Cells(tN, 3)).NumberFormat = "dd-mmm-yy"
        ws.Range(ws.Cells(t0, 7), ws.Cells(tN, 7)).NumberFormat = "#,##0"
        ws.Range(ws.Cells(t0, 16), ws.Cells(tN, 16)).NumberFormat = "#,##0"
        ws.Range(ws.Cells(t0, 19), ws.Cells(tN, 27)).NumberFormat = "#,##0"
        StatusColours ws.Range(ws.Cells(t0, 28), ws.Cells(tN, 28))
        ClaimColours ws.Range(ws.Cells(t0, 27), ws.Cells(tN, 27))
    End If

    ' ---- register trips this month not in the statement ----
    Dim rw As Variant, paid As Boolean, u0 As Long, uN As Long
    r = r + 2
    Section ws, r, "YOUR TRIPS THIS MONTH NOT IN THE STATEMENT (check they are in next month's)"
    r = r + 1
    ws.Cells(r, 1).Resize(1, 7).Value = Array("Register row", "Trip", "Vehicle", "Loaded", "Load T", "Trip Bhada", "Status")
    Hdr ws.Range(ws.Cells(r, 1), ws.Cells(r, 7))
    u0 = r + 1
    For Each rw In monthRows
        paid = False
        For i = 1 To nT
            If T(i).trRow = CLng(rw) Then paid = True: Exit For
        Next i
        If Not paid And Num(aTR(rw, cLW)) > 0 Then
            r = r + 1
            ws.Cells(r, 1).Value = CLng(rw)
            ws.Cells(r, 2).Formula = "=" & TRCell(cTrip, CLng(rw))
            ws.Cells(r, 3).Formula = "=" & TRCell(cVeh, CLng(rw))
            ws.Cells(r, 4).Formula = "=" & TRCell(cLoadDate, CLng(rw))
            ws.Cells(r, 5).Formula = "=" & TRCell(cLW, CLng(rw))
            ws.Cells(r, 6).Formula = "=" & TRCell(cBhada, CLng(rw))
            ws.Cells(r, 7).Value = IIf(VehIndex(NormVeh(aTR(rw, cVeh))) = 0, "VEHICLE NOT IN THE STATEMENT AT ALL", "NOT IN THIS STATEMENT") & PaidIn(NormVeh(aTR(rw, cVeh)), Txt(aTR(rw, cTrip)))
            ws.Cells(r, 4).NumberFormat = "dd-mmm-yy": ws.Cells(r, 6).NumberFormat = "#,##0"
        End If
    Next rw
    uN = r
    If uN < u0 Then r = r + 1: ws.Cells(r, 1).Value = "None - every trip of the month is paid in this statement."

    ' ---- each vehicle: deductions and SSFC Net against the register (live) ----
    r = r + 2
    Section ws, r, "EACH VEHICLE - SSFC's deductions and NET (fixed) against your Trip Register for " & Format(gMonth, "mmm yyyy") & " (live)"
    r = r + 1
    ws.Cells(r, 1).Resize(1, 10).Value = Array("Vehicle", "SSFC trips", "Your trips", "SSFC deductions (posted heads)", "Yours (" & ColLetter(cAA) & ", " & ColLetter(cDed(0)) & ":" & ColLetter(cDed(7)) & ")", "Yours - SSFC", "SSFC NET", "Your SSFC Net (" & ColLetter(cAL) & ")", "Yours - SSFC", "Status")
    Hdr ws.Range(ws.Cells(r, 1), ws.Cells(r, 10))
    Dim v0 As Long, vN As Long: v0 = r + 1
    Dim crit As String
    Dim netV As Double, hasN As Boolean
    For i = 1 To nV
        If VehIndex(v(i).veh) <> i Then GoTo NextVeh      ' its second table is in its first line
        r = r + 1
        crit = TRCol(cVeh) & ",$A" & r & "," & TRCol(cMonth) & "," & ms
        ws.Cells(r, 1).Value = V(i).veh
        ws.Cells(r, 2).Value = TripsOf(v(i).veh)
        ws.Cells(r, 3).Formula = "=COUNTIFS(" & crit & "," & TRCol(cLW) & ","">0"")"
        ws.Cells(r, 4).Value = DedSum(V(i).veh, "") - DedSum(V(i).veh, "emi")
        fx = "=SUMIFS(" & TRCol(cAA) & "," & crit & ")"
        For k = 0 To 7
            fx = fx & "+SUMIFS(" & TRCol(cDed(k)) & "," & crit & ")"
        Next k
        ws.Cells(r, 5).Formula = fx
        ws.Cells(r, 6).Formula = "=ROUND(E" & r & "-D" & r & ",2)"
        netV = 0: hasN = False
        For j = 1 To nV
            If v(j).veh = v(i).veh And v(j).hasNet Then netV = netV + v(j).net: hasN = True
        Next j
        If hasN Then
            ws.Cells(r, 7).Value = netV
            ws.Cells(r, 9).Formula = "=ROUND(H" & r & "-G" & r & ",2)"
        End If
        ws.Cells(r, 8).Formula = "=SUMIFS(" & TRCol(cAL) & "," & crit & ")"
        ws.Cells(r, 11).Formula = "=IF(C" & r & "<>B" & r & ",""TRIPS DIFFER; "","""")&IF(ABS(F" & r & ")>1,""DEDUCTIONS DIFFER; "","""")&IF(ABS(N(I" & r & "))>100,""NET DIFFERS; "","""")"
        ws.Cells(r, 10).Formula = "=IF(K" & r & "="""",""OK"",LEFT(K" & r & ",LEN(K" & r & ")-2))"
NextVeh:
    Next i
    vN = r
    ws.Columns(11).Hidden = True
    If vN >= v0 Then
        ws.Range(ws.Cells(v0, 4), ws.Cells(vN, 9)).NumberFormat = "#,##0"
        StatusColours ws.Range(ws.Cells(v0, 10), ws.Cells(vN, 10))
    End If

    ' ---- each deduction head (live) ----
    r = r + 2
    Section ws, r, "DEDUCTIONS BY HEAD - SSFC (fixed) against your Trip Register column (live)"
    r = r + 1
    ws.Cells(r, 1).Resize(1, 7).Value = Array("Vehicle", "Head", "Column", "SSFC Rs", "Yours", "Yours - SSFC", "Status")
    Hdr ws.Range(ws.Cells(r, 1), ws.Cells(r, 7))
    Dim d0 As Long, dN As Long: d0 = r + 1
    Dim hc As Long, ssfcAmt As Double, regAmt As Double
    For i = 1 To nV
        For k = 0 To IIf(VehIndex(v(i).veh) = i, 8, -1)
            hc = HeadColNo(k)
            ssfcAmt = 0
            For j = 1 To nD
                If d(j).veh = v(i).veh And d(j).col <> "" Then
                    If HeadIndex(d(j).col) = k Then ssfcAmt = ssfcAmt + d(j).amount
                End If
            Next j
            regAmt = 0
            For Each rw In monthRows
                If NormVeh(aTR(rw, cVeh)) = v(i).veh Then regAmt = regAmt + Num(aTR(rw, hc))
            Next rw
            If ssfcAmt <> 0 Or regAmt <> 0 Then
                r = r + 1
                ws.Cells(r, 1).Resize(1, 4).Value = Array(v(i).veh, HeadName(k), ColLetter(hc), ssfcAmt)
                ws.Cells(r, 5).Formula = "=SUMIFS(" & TRCol(hc) & "," & TRCol(cVeh) & ",$A" & r & "," & TRCol(cMonth) & "," & ms & ")"
                ws.Cells(r, 6).Formula = "=ROUND(E" & r & "-D" & r & ",2)"
                ws.Cells(r, 7).Formula = "=IF(ABS(F" & r & ")<=1,""OK"",IF(F" & r & "<0,""LESS IN YOURS - POST IT"",""MORE IN YOURS""))"
            End If
        Next k
    Next i
    dN = r
    If dN >= d0 Then
        ws.Range(ws.Cells(d0, 4), ws.Cells(dN, 6)).NumberFormat = "#,##0"
        StatusColours ws.Range(ws.Cells(d0, 7), ws.Cells(dN, 7))
    End If

    ' ---- DEF bills against your Urea DEF sheet (live) ----
    Dim e0 As Long, eN As Long: e0 = 0: eN = -1
    If hasU Then
        r = r + 2
        Section ws, r, "DEF / ADBLUE - SSFC's bills (fixed) against refills bought from SSFC in your " & uName & " sheet, same vehicle, 3 days either side (live)"
        r = r + 1
        ws.Cells(r, 1).Resize(1, 8).Value = Array("Vehicle", "Bill date", "What (as SSFC wrote it)", "SSFC Rs", "Your SSFC refills those days", "Their Rs", "To claim", "Status")
        Hdr ws.Range(ws.Cells(r, 1), ws.Cells(r, 8))
        e0 = r + 1
        Dim win As String
        For i = 1 To nB
            If B(i).isDef And B(i).amount > 0 Then
                r = r + 1
                ws.Cells(r, 1).Resize(1, 4).Value = Array(B(i).veh, IIf(B(i).dt > 0, B(i).dt, ""), B(i).desc, B(i).amount)
                ws.Cells(r, 2).NumberFormat = "dd-mmm-yy"
                If B(i).dt > 0 Then
                    win = uV & ",$A" & r & "," & uD & ","">=""&($B" & r & "-3)," & uD & ",""<=""&($B" & r & "+3)," & uF & ","
                    ws.Cells(r, 5).Formula = "=COUNTIFS(" & win & """*FREIGHT*"")+COUNTIFS(" & win & """*SSFC*"")-COUNTIFS(" & win & """*SSFC*FREIGHT*"")"
                    ws.Cells(r, 6).Formula = "=SUMIFS(" & uA & "," & win & """*FREIGHT*"")+SUMIFS(" & uA & "," & win & """*SSFC*"")-SUMIFS(" & uA & "," & win & """*SSFC*FREIGHT*"")"
                    ws.Cells(r, 7).Formula = "=IF(E" & r & "=0,D" & r & ",IF(AND(E" & r & "=1,D" & r & "-F" & r & ">1),D" & r & "-F" & r & ",0))"
                    ws.Cells(r, 8).Formula = "=IF(E" & r & "=0,""NO REFILL OF YOURS FROM SSFC"",IF(AND(E" & r & "=1,D" & r & "-F" & r & ">1),""SSFC CHARGED MORE"",""OK""))"
                Else
                    ws.Cells(r, 7).Value = 0
                    ws.Cells(r, 8).Value = "NO DATE ON THE BILL - check by hand"
                End If
            End If
        Next i
        eN = r
        If eN >= e0 Then
            ws.Range(ws.Cells(e0, 4), ws.Cells(eN, 7)).NumberFormat = "#,##0"
            StatusColours ws.Range(ws.Cells(e0, 8), ws.Cells(eN, 8))
            ClaimColours ws.Range(ws.Cells(e0, 7), ws.Cells(eN, 7))
        Else
            r = r + 1: ws.Cells(r, 1).Value = "No DEF bill in this statement."
        End If
    End If

    ' ---- LD: SSFC's days against your loading / unloading dates (live) ----
    Dim l0 As Long, lN As Long: l0 = 0: lN = -1
    If nL > 0 Then
        r = r + 2
        Section ws, r, "LATE DELIVERY (LD) - SSFC's days (fixed) against your loading / unloading dates (live)"
        r = r + 1
        ws.Cells(r, 1).Resize(1, 11).Value = Array("Vehicle", "Invoice", "SSFC days", "LD Rs", "Register row", "Your loaded", "Your unloaded", "Your days", "Days over", "To claim", "Status")
        Hdr ws.Range(ws.Cells(r, 1), ws.Cells(r, 11))
        l0 = r + 1
        For i = 1 To nL
            If L(i).amount > 0 Then
                r = r + 1
                ws.Cells(r, 1).Resize(1, 4).Value = Array(L(i).veh, IIf(L(i).inv > 0, L(i).inv, ""), L(i).days, L(i).amount)
                If L(i).trRow > 0 Then
                    ws.Cells(r, 5).Value = L(i).trRow
                    ws.Cells(r, 6).Formula = "=" & TRCell(cLoadDate, L(i).trRow)
                    ws.Cells(r, 7).Formula = "=" & TRCell(cUnloadDate, L(i).trRow)
                    ws.Cells(r, 8).Formula = "=IF(AND(N(F" & r & ")>0,N(G" & r & ")>0),G" & r & "-F" & r & ","""")"
                    ws.Cells(r, 9).Formula = "=IF(H" & r & "="""",0,MAX(0,C" & r & "-H" & r & "))"
                    ws.Cells(r, 10).Formula = "=IF(N(C" & r & ")>0,ROUND(D" & r & "/C" & r & "*I" & r & ",2),0)"
                    ws.Cells(r, 11).Formula = "=IF(H" & r & "="""",""YOUR DATES MISSING"",IF(I" & r & ">0,""SSFC COUNTS MORE DAYS"",""OK""))"
                Else
                    ws.Cells(r, 10).Value = 0
                    ws.Cells(r, 11).Value = "NO TRIP OF YOURS NEAR THE INVOICE DATE"
                End If
                ws.Range(ws.Cells(r, 2), ws.Cells(r, 2)).NumberFormat = "dd-mmm-yy"
                ws.Range(ws.Cells(r, 6), ws.Cells(r, 7)).NumberFormat = "dd-mmm-yy"
            End If
        Next i
        lN = r
        If lN >= l0 Then
            StatusColours ws.Range(ws.Cells(l0, 11), ws.Cells(lN, 11))
            ClaimColours ws.Range(ws.Cells(l0, 10), ws.Cells(lN, 10))
        End If
    End If

    ' ---- from SSFC's statement alone (fixed: their arithmetic, EMI, new labels, RTO entry, bills) ----
    Dim fixedClaim As Double, nFixedCheck As Long
    r = r + 2
    Section ws, r, "FROM SSFC's STATEMENT ITSELF (fixed - these don't depend on your books)"
    r = r + 1
    ws.Cells(r, 1).Resize(1, 5).Value = Array("Level", "Area", "Vehicle", "Rs", "Finding")
    Hdr ws.Range(ws.Cells(r, 1), ws.Cells(r, 5))
    Dim lv As Variant, n As Long
    For Each lv In Array("CLAIM", "CHECK", "NOTE")
        Dim idx() As Long, m As Long: ReDim idx(1 To nF + 1): m = 0
        For i = 1 To nF
            If F(i).level = lv Then m = m + 1: idx(m) = i
        Next i
        SortByAmount idx, m
        For j = 1 To m
            i = idx(j)
            r = r + 1: n = n + 1
            ws.Cells(r, 1).Value = Choose(IIf(lv = "CLAIM", 1, IIf(lv = "CHECK", 2, 3)), "SSFC owes / explain", "Check / proof", "Note")
            ws.Cells(r, 2).Value = F(i).area
            ws.Cells(r, 3).Value = F(i).veh
            If F(i).amount <> 0 Then ws.Cells(r, 4).Value = F(i).amount
            ws.Cells(r, 5).Value = F(i).text
            If lv = "CLAIM" Then
                fixedClaim = fixedClaim + F(i).amount
                ws.Range(ws.Cells(r, 1), ws.Cells(r, 5)).Interior.Color = RGB(253, 226, 222)
            ElseIf lv = "CHECK" Then
                nFixedCheck = nFixedCheck + 1
                ws.Range(ws.Cells(r, 1), ws.Cells(r, 5)).Interior.Color = RGB(255, 242, 204)
            Else
                ws.Range(ws.Cells(r, 1), ws.Cells(r, 5)).Font.Color = RGB(110, 110, 110)
            End If
        Next j
    Next lv
    If n = 0 Then r = r + 1: ws.Cells(r, 1).Value = "Nothing - their arithmetic, deductions and bills add up.": ws.Cells(r, 1).Font.Color = RGB(0, 128, 0)

    ' ---- each deduction line and each bill, as SSFC wrote them ----
    r = r + 2
    Section ws, r, "DEDUCTIONS (as SSFC wrote them)"
    r = r + 1
    ws.Cells(r, 1).Resize(1, 5).Value = Array("Vehicle", "SSFC's label", "Read as", "Posted to", "Rs")
    Hdr ws.Range(ws.Cells(r, 1), ws.Cells(r, 5))
    For i = 1 To nD
        r = r + 1
        ws.Cells(r, 1).Resize(1, 5).Value = Array(D(i).veh, D(i).label, KindName(D(i).kind), IIf(d(i).col = "", "not posted", ColLetterOf(d(i).col)), D(i).amount)
        If D(i).col = "" Then ws.Cells(r, 4).Font.Color = RGB(192, 0, 0)
    Next i
    If nB > 0 Then
        r = r + 2
        Section ws, r, "BILLS (SSFC's expense sheet)"
        r = r + 1
        ws.Cells(r, 1).Resize(1, 7).Value = Array("Vehicle", "Date", "What (as SSFC wrote it)", "Head", "Read as", "Rs", "DEF")
        Hdr ws.Range(ws.Cells(r, 1), ws.Cells(r, 7))
        For i = 1 To nB
            r = r + 1
            With B(i)
                ws.Cells(r, 1).Resize(1, 7).Value = Array(.veh, IIf(.dt > 0, .dt, ""), .desc, .cat, KindName(.kind), .amount, IIf(.isDef, "DEF", ""))
                ws.Cells(r, 2).NumberFormat = "dd-mmm-yy"
            End With
        Next i
    End If

    ' ---- the summary on top (live) ----
    Dim fr As Double, ds As Double, co As Double, dd As Double, netSum As Double
    For i = 1 To nT
        fr = fr + T(i).loadWt * T(i).rate: ds = ds + T(i).diesel: co = co + T(i).cashOffice
    Next i
    For i = 1 To nD
        dd = dd + D(i).amount
    Next i
    For i = 1 To nV
        netSum = netSum + V(i).net
    Next i
    ws.Range("A4").Resize(1, 12).Value = Array("To claim from SSFC", "Trips to check", "Vehicles to check", "Deduction heads to check", "DEF bills to check", "Statement findings to check", _
        "Trips", "Freight", "Diesel", "Cash office", "Deductions", "SSFC net")
    Hdr ws.Range("A4:L4")
    fx = "=" & Trim(Str(Round(fixedClaim, 2)))
    If tN >= t0 Then fx = fx & "+SUM(AA" & t0 & ":AA" & tN & ")"
    If eN >= e0 And e0 > 0 Then fx = fx & "+SUM(G" & e0 & ":G" & eN & ")"
    If lN >= l0 And l0 > 0 Then fx = fx & "+SUM(J" & l0 & ":J" & lN & ")"
    ws.Range("A5").Formula = fx
    ws.Range("B5").Formula = IIf(tN >= t0, "=COUNTIF(AB" & t0 & ":AB" & tN & ",""<>OK"")+" & (uN - u0 + 1), "=" & (uN - u0 + 1))
    ws.Range("C5").Formula = IIf(vN >= v0, "=COUNTIF(J" & v0 & ":J" & vN & ",""<>OK"")", "=0")
    ws.Range("D5").Formula = IIf(dN >= d0, "=COUNTIF(G" & d0 & ":G" & dN & ",""<>OK"")", "=0")
    ws.Range("E5").Formula = IIf(eN >= e0 And e0 > 0, "=COUNTIF(H" & e0 & ":H" & eN & ",""<>OK"")", "=0")
    ws.Range("F5").Value = nFixedCheck
    ws.Range("G5").Resize(1, 6).Value = Array(nT, fr, ds, co, dd, netSum)
    ws.Range("A5:L5").Font.Bold = True
    ws.Range("A5").NumberFormat = "#,##0": ws.Range("H5:L5").NumberFormat = "#,##0"
    ClaimColours ws.Range("A5")

    ws.Columns("A:AB").AutoFit
    ws.Columns("E").ColumnWidth = 22
    ws.Columns("AB").ColumnWidth = 60
    ws.Range("A1:A3").WrapText = False
End Sub

Private Sub Section(ws As Worksheet, ByVal r As Long, ByVal title As String)
    ws.Cells(r, 1).Value = title
    ws.Cells(r, 1).Font.Bold = True
    ws.Cells(r, 1).Font.Size = 12
End Sub

' a status column: OK green, anything else amber
Private Sub StatusColours(rg As Range)
    On Error Resume Next                 ' colours only: never stop a run over them
    With rg.FormatConditions.Add(Type:=xlCellValue, Operator:=xlEqual, Formula1:="=""OK""")
        .Font.Color = RGB(0, 128, 0)
    End With
    With rg.FormatConditions.Add(Type:=xlCellValue, Operator:=xlNotEqual, Formula1:="=""OK""")
        .Interior.Color = RGB(255, 242, 204)
    End With
End Sub

' a "to claim" column: red when there is something to claim
Private Sub ClaimColours(rg As Range)
    On Error Resume Next                 ' colours only: never stop a run over them
    With rg.FormatConditions.Add(Type:=xlCellValue, Operator:=xlGreater, Formula1:="=0.5")
        .Font.Color = RGB(192, 0, 0)
        .Font.Bold = True
    End With
End Sub

' a whole column of another sheet, found by its heading in row 1: "'HSD Data'!$J:$J" ("" if not there)
Private Function ColRef(ByVal sheetName As String, ByVal keys As String) As String
    Dim ws As Worksheet, k As Long, key As String
    Set ws = FindSheet(sheetName)
    If ws Is Nothing Then Exit Function
    For k = 1 To 40
        key = KeyOf(ws.Cells(1, k).Value)
        If key <> "" And InStr("|" & keys & "|", "|" & key & "|") > 0 Then
            ColRef = "'" & ws.Name & "'!$" & ColLetter(k) & ":$" & ColLetter(k)
            Exit Function
        End If
    Next k
End Function

Private Function TRCol(ByVal c As Long) As String
    TRCol = "'" & TR_SHEET & "'!$" & ColLetter(c) & ":$" & ColLetter(c)
End Function

Private Function TRCell(ByVal c As Long, ByVal r As Long) As String
    TRCell = "'" & TR_SHEET & "'!$" & ColLetter(c) & "$" & r
End Function

' the column letter a deduction code is in now (AD = the Fastag column, wherever it is)
Private Function ColLetterOf(ByVal code As String) As String
    If HeadIndex(code) >= 0 Then ColLetterOf = ColLetter(HeadColNo(HeadIndex(code)))
End Function

Private Sub Hdr(rg As Range)
    rg.Font.Bold = True
    rg.Interior.Color = RGB(244, 81, 30)
    rg.Font.Color = RGB(255, 255, 255)
End Sub

'==================================================================
'  BACKUP / RESTORE  (Y, AA and AD:AK of every row a run may change)
'==================================================================
' Each run adds its rows under a run number; the last 12 runs are kept. A row is kept with its vehicle
' and trip no., so Restore finds the trip even after rows were added, deleted or sorted.
Private Sub BackupRows(wsTR As Worksheet, rows2 As Collection)
    Dim ws As Worksheet, run As Long, last As Long, rw As Variant, k As Long, n As Long, out() As Variant
    Set ws = SheetNamed(BAK_SHEET)
    run = LastRunNo() + 1
    If Txt(ws.Range("M2").Value) <> "Run" Then
        ws.Range("A2:Q2").Value = Array("TRrow", "Y", "AD", "AE", "AF", "AG", "AH", "AI", "AJ", "AK", "MonthSerial", "AA", "Run", "Vehicle", "Trip", "Taken", "Statement")
        ws.Range("A2:Q2").Font.Bold = True
    End If
    ws.Range("A1").Value = "Backups of the Trip Register's SSFC columns, taken before each posting (the last " & KEEP_RUNS & " runs). SSFC_Menu, 2 = Restore puts back the newest."
    last = LastRowOf(ws): If last < 2 Then last = 2
    ' runs too old to keep (rows are in run order, so they are at the top)
    Dim r As Long, cut As Long: cut = 2
    For r = 3 To last
        If Num(ws.Cells(r, 13).Value) <= run - KEEP_RUNS Then cut = r Else Exit For
    Next r
    If cut > 2 Then ws.Range(ws.Cells(3, 1), ws.Cells(cut, 1)).EntireRow.Delete: last = last - (cut - 2)
    ReDim out(1 To rows2.Count, 1 To 17)
    For Each rw In rows2
        n = n + 1
        out(n, 1) = CLng(rw): out(n, 2) = aTR(rw, cY)
        For k = 0 To 7
            out(n, 3 + k) = aTR(rw, cDed(k))
        Next k
        out(n, 11) = CLng(gMonth): out(n, 12) = aTR(rw, cAA): out(n, 13) = run
        out(n, 14) = NormVeh(aTR(rw, cVeh)): out(n, 15) = Txt(aTR(rw, cTrip))
        out(n, 16) = Format(Now, "dd-mmm-yyyy hh:mm"): out(n, 17) = gFile
    Next rw
    ws.Range(ws.Cells(last + 1, 1), ws.Cells(last + n, 17)).Value = out
End Sub

Private Function LastRunNo() As Long
    Dim ws As Worksheet
    Set ws = FindSheet(BAK_SHEET)
    If ws Is Nothing Then Exit Function
    LastRunNo = CLng(Num(ws.Cells(LastRowOf(ws), 13).Value))
End Function

' puts a run's rows back (run 0: a backup made by v9) and removes it from the backups.
' Returns how many rows couldn't be put back, or -1 when there is no such backup
Private Function PutBack(wsTR As Worksheet, ByVal run As Long) As Long
    Dim ws As Worksheet, r As Long, r0 As Long, last As Long, rw As Long, k As Long, a As Variant, lost As Long, vs As String, tn As String, q As Long
    PutBack = -1
    Set ws = FindSheet(BAK_SHEET)
    If ws Is Nothing Then Exit Function
    last = LastRowOf(ws)
    If last < 3 Then Exit Function
    a = ws.Range(ws.Cells(1, 1), ws.Cells(last, 17)).Value
    Dim calcWas As XlCalculation: calcWas = Application.Calculation
    Application.Calculation = xlCalculationManual
    LoadRegister wsTR
    ' (from the bottom: in a v9 backup a row saved twice keeps its first, older values)
    For r = last To 3 Step -1
        If CLng(Num(a(r, 13))) = run And Num(a(r, 1)) > TR_HDR_ROWS Then
            r0 = r: rw = CLng(Num(a(r, 1))): vs = Txt(a(r, 14)): tn = UCase(Txt(a(r, 15)))
            If vs <> "" Then
                If Not IsTripRow(rw, vs, tn) Then
                    rw = 0
                    For q = TR_HDR_ROWS + 1 To gRowsTR
                        If IsTripRow(q, vs, tn) Then rw = q: Exit For
                    Next q
                End If
            End If
            If rw = 0 Then
                lost = lost + 1
            Else
                RestoreCell wsTR.Cells(rw, cY), a(r, 2)
                For k = 0 To 7
                    RestoreCell wsTR.Cells(rw, cDed(k)), a(r, 3 + k)
                Next k
                If Txt(a(2, 12)) = "AA" Then RestoreCell wsTR.Cells(rw, cAA), a(r, 12)
            End If
        End If
    Next r
    If r0 > 0 Then ws.Range(ws.Cells(r0, 1), ws.Cells(last, 1)).EntireRow.Delete
    Application.Calculation = calcWas
    Application.Calculate
    PutBack = lost
End Function

Private Sub RestoreCell(c As Range, ByVal x As Variant)
    If c.HasFormula And HasAlpha(CStr(c.Formula)) Then Exit Sub
    If IsEmpty(x) Then
        c.ClearContents
    ElseIf CStr(x) = "" Then
        c.ClearContents
    Else
        c.Value = x
    End If
End Sub

Private Function IsTripRow(ByVal r As Long, ByVal vs As String, ByVal tn As String) As Boolean
    If r <= TR_HDR_ROWS Or r > gRowsTR Then Exit Function
    IsTripRow = (NormVeh(aTR(r, cVeh)) = vs And UCase(Txt(aTR(r, cTrip))) = tn)
End Function

Sub RestoreLastRun()
    Dim wsTR As Worksheet, ws As Worksheet, last As Long, run As Long, lost As Long, r As Long, n As Long, note As String, mon As Date
    On Error GoTo Fail
    Set wsTR = FindSheet(TR_SHEET)
    Set ws = FindSheet(BAK_SHEET)
    If ws Is Nothing Or wsTR Is Nothing Then MsgBox "No backup found.", vbExclamation: Exit Sub
    last = LastRowOf(ws)
    If last < 3 Then MsgBox "No backup left to restore.", vbExclamation: Exit Sub
    If FindRegisterColumns(wsTR) <> "" Then MsgBox "The Trip Register's headings (row " & TR_HDR_ROWS & ") are not all there: " & FindRegisterColumns(wsTR), vbExclamation: Exit Sub
    If wsTR.ProtectContents Then MsgBox "The Trip Register sheet is protected. Unprotect it first.", vbExclamation: Exit Sub
    run = CLng(Num(ws.Cells(last, 13).Value))
    mon = CDateOr0(CDbl(Num(ws.Cells(last, 11).Value)))
    For r = 3 To last
        If CLng(Num(ws.Cells(r, 13).Value)) = run Then n = n + 1
    Next r
    note = IIf(run = 0, Txt(ws.Range("A1").Value), "the run of " & Txt(ws.Cells(last, 16).Value) & " (" & Txt(ws.Cells(last, 17).Value) & ")")
    If MsgBox("Put the Trip Register back as it was before " & note & "?" & vbLf & vbLf & _
              "Month: " & Format(mon, "mmmm yyyy") & "   Rows: " & n & vbLf & _
              "Only Cash Office (Y), SSFC Misc (AA) and the deductions (AD:AK) of those trips change.", vbYesNo + vbQuestion, "Restore") <> vbYes Then Exit Sub
    lost = PutBack(wsTR, run)
    If mon > 0 And run > 0 Then DropFromLog mon
    MsgBox "Restored " & (n - lost) & " trips." & IIf(lost > 0, vbLf & lost & " trip(s) of that backup are no longer in the register - nothing was changed for them.", "") & vbLf & _
           IIf(LastRunNo() > 0, "Run Restore again to go one run further back.", ""), vbInformation, "Restore"
    Exit Sub
Fail:
    MsgBox "Error " & Err.Number & ": " & Err.Description, vbCritical, "Restore"
End Sub

'==================================================================
'  SSFC LOG: what every posted statement had (so a later one can be checked against it)
'==================================================================
' Kind | Statement (month) | Vehicle | LR / bill no. | Date | Tonnes | Rs | Your trip | What | File
Private Sub WriteLog()
    Dim ws As Worksheet, n As Long, i As Long, out() As Variant, last As Long
    If nT + nB = 0 Then Exit Sub
    Set ws = SheetNamed(LOG_SHEET)
    DropFromLog gMonth
    ws.Range("A1:J1").Value = Array("Kind", "Statement", "Vehicle", "LR / bill no.", "Date", "Tonnes", "Rs", "Your trip", "What", "File")
    ws.Range("A1:J1").Font.Bold = True
    ReDim out(1 To nT + nB, 1 To 10)
    For i = 1 To nT
        n = n + 1
        out(n, 1) = "TRIP": out(n, 2) = CLng(gMonth): out(n, 3) = t(i).veh: out(n, 4) = t(i).lr
        If t(i).loadDate > 0 Then out(n, 5) = CLng(t(i).loadDate)
        out(n, 6) = t(i).loadWt: out(n, 7) = t(i).total
        If t(i).trRow > 0 Then out(n, 8) = Txt(aTR(t(i).trRow, cTrip))
        out(n, 10) = gFile
    Next i
    For i = 1 To nB
        n = n + 1
        out(n, 1) = "BILL": out(n, 2) = CLng(gMonth): out(n, 3) = b(i).veh: out(n, 4) = b(i).billNo
        If b(i).dt > 0 Then out(n, 5) = CLng(b(i).dt)
        out(n, 7) = b(i).amount: out(n, 9) = b(i).desc: out(n, 10) = gFile
    Next i
    last = LastRowOf(ws)
    ws.Range(ws.Cells(last + 1, 4), ws.Cells(last + n, 4)).NumberFormat = "@"
    ws.Range(ws.Cells(last + 1, 1), ws.Cells(last + n, 10)).Value = out
    ws.Range(ws.Cells(2, 2), ws.Cells(last + n, 2)).NumberFormat = "mmm-yy"
    ws.Range(ws.Cells(2, 5), ws.Cells(last + n, 5)).NumberFormat = "dd-mmm-yy"
    ws.Columns("A:J").AutoFit
End Sub

' the log's values, or Empty when there is none
Private Function LogRows(ByRef n As Long) As Variant
    Dim ws As Worksheet
    n = 0
    Set ws = FindSheet(LOG_SHEET)
    If ws Is Nothing Then Exit Function
    n = LastRowOf(ws)
    If n < 2 Then n = 0: Exit Function
    LogRows = ws.Range(ws.Cells(1, 1), ws.Cells(n, 10)).Value
End Function

Private Sub DropFromLog(ByVal mon As Date)
    Dim ws As Worksheet, r As Long
    Set ws = FindSheet(LOG_SHEET)
    If ws Is Nothing Then Exit Sub
    For r = LastRowOf(ws) To 2 Step -1
        If CLng(Num2(ws.Cells(r, 2).Value)) = CLng(mon) Then ws.Rows(r).Delete
    Next r
End Sub

' the register trips an earlier run of the same statement month posted on: "vehicle|trip"
Private Function RowsPostedFor(ByVal mon As Date) As SDict
    Dim posted2 As SDict
    Dim a As Variant, n As Long, r As Long
    Set posted2 = New SDict
    a = LogRows(n)
    For r = 2 To n
        If Txt(a(r, 1)) = "TRIP" And CLng(Num2(a(r, 2))) = CLng(mon) And Txt(a(r, 8)) <> "" Then posted2.SetItem Txt(a(r, 3)) & "|" & UCase(Txt(a(r, 8))), True
    Next r
    Set RowsPostedFor = posted2
End Function

' " (paid in SSFC's Aug 2026 statement)" when another month's statement had the trip
Private Function PaidIn(ByVal veh As String, ByVal trip As String) As String
    Dim a As Variant, n As Long, r As Long
    a = LogRows(n)
    For r = 2 To n
        If Txt(a(r, 1)) = "TRIP" And Txt(a(r, 3)) = veh And UCase(Txt(a(r, 8))) = UCase(trip) And CLng(Num2(a(r, 2))) <> CLng(gMonth) Then
            PaidIn = " (it is in SSFC's " & Format(CDate(Num2(a(r, 2))), "mmm yyyy") & " statement)": Exit Function
        End If
    Next r
End Function

' this statement against the earlier ones: a trip or a bill in two of them, and trips no statement has
Private Sub CheckAgainstLog()
    Dim a As Variant, n As Long, r As Long, i As Long, m As Long, hasPrev As Boolean, prev As Date, mon As String
    a = LogRows(n)
    If n = 0 Then Exit Sub
    prev = DateSerial(Year(gMonth), Month(gMonth) - 1, 1)
    Dim seen As SDict: Set seen = New SDict
    For r = 2 To n
        m = CLng(Num2(a(r, 2)))
        If m = CLng(prev) Then hasPrev = True
        If Txt(a(r, 1)) = "TRIP" And Txt(a(r, 8)) <> "" Then seen.SetItem Txt(a(r, 3)) & "|" & UCase(Txt(a(r, 8))), True
        If m <> CLng(gMonth) And m > 0 Then
            mon = Format(CDate(m), "mmm yyyy")
            If Txt(a(r, 1)) = "TRIP" Then
                For i = 1 To nT
                    If t(i).veh = Txt(a(r, 3)) And Abs(t(i).loadWt - Num(a(r, 6))) < 0.011 And t(i).loadDate > 0 Then
                        If Abs(CLng(t(i).loadDate) - Num2(a(r, 5))) <= 1 Then AddFind "CHECK", "trip", t(i).veh, t(i).diesel, Short(t(i).veh) & " trip loaded " & DM(t(i).loadDate) & " (" & t(i).loadWt & " T) was already in SSFC's " & mon & " statement - its diesel " & Rs(t(i).diesel) & " and cash office may be charged twice"
                    End If
                Next i
            ElseIf Txt(a(r, 1)) = "BILL" Then
                For i = 1 To nB
                    If b(i).veh = Txt(a(r, 3)) And b(i).amount > 0 And Abs(b(i).amount - Num(a(r, 7))) < 0.5 Then
                        If RealBillNo(b(i).billNo) And b(i).billNo = Txt(a(r, 4)) Then
                            AddFind "CLAIM", "bill", b(i).veh, b(i).amount, Short(b(i).veh) & ": bill no. " & b(i).billNo & " (""" & b(i).desc & """, " & Rs(b(i).amount) & ") was already charged in SSFC's " & mon & " statement"
                        ElseIf b(i).dt > 0 And CLng(b(i).dt) = CLng(Num2(a(r, 5))) And UCase(b(i).desc) = UCase(Txt(a(r, 9))) And b(i).desc <> "" And (Not RealBillNo(b(i).billNo) Or Not RealBillNo(Txt(a(r, 4)))) Then
                            AddFind "CLAIM", "bill", b(i).veh, b(i).amount, Short(b(i).veh) & ": """ & b(i).desc & """ of " & DM(b(i).dt) & " (" & Rs(b(i).amount) & ") was already charged in SSFC's " & mon & " statement"
                        End If
                    End If
                Next i
            End If
        End If
    Next r
    ' last month's trips that neither its statement nor this one has
    If Not hasPrev Then Exit Sub
    For i = 1 To nT
        If t(i).trRow > 0 Then seen.SetItem t(i).veh & "|" & UCase(Txt(aTR(t(i).trRow, cTrip))), True
    Next i
    Dim vs As String, tn As String, due As Double
    For r = TR_HDR_ROWS + 1 To gRowsTR
        If Num(aTR(r, cLW)) > 0 Then
            If MonthOfCell(aTR(r, cMonth), aTR(r, cLoadDate)) = prev Then
                vs = NormVeh(aTR(r, cVeh)): tn = Txt(aTR(r, cTrip))
                If Not seen.Exists(vs & "|" & UCase(tn)) Then
                    due = Num(aTR(r, cBhada)) - Num(aTR(r, cDslAmt))
                    AddFind "CLAIM", "trip", vs, due, Short(vs) & " " & tn & " (row " & r & ", loaded " & DM(CDateOr0(aTR(r, cLoadDate))) & ", " & Num(aTR(r, cLW)) & " T) is in neither SSFC's " & Format(prev, "mmm yyyy") & " statement nor this one - unpaid: freight less diesel " & Rs(due)
                End If
            End If
        End If
    Next r
End Sub

' the same trip twice in this statement
Private Sub CheckRepeats()
    Dim i As Long, j As Long
    For i = 2 To nT
        For j = 1 To i - 1
            If t(i).veh = t(j).veh And Abs(t(i).loadWt - t(j).loadWt) < 0.011 And t(i).loadDate > 0 And t(i).loadDate = t(j).loadDate Then
                AddFind "CHECK", "trip", t(i).veh, t(i).diesel, Short(t(i).veh) & " trip loaded " & DM(t(i).loadDate) & " (" & t(i).loadWt & " T) is in this statement twice - its diesel " & Rs(t(i).diesel) & " and cash office are charged twice too"
                Exit For
            End If
        Next j
    Next i
End Sub

Private Function RealBillNo(ByVal s As String) As Boolean
    RealBillNo = (Trim(s) <> "" And Trim(s) <> "0" And Trim(s) <> "-")
End Function

' a sheet of this workbook, or Nothing
Private Function FindSheet(ByVal nm As String) As Worksheet
    On Error Resume Next
    Set FindSheet = ThisWorkbook.Worksheets(nm)
End Function

' a sheet of this workbook, made (at the end) when it isn't there
Private Function SheetNamed(ByVal nm As String) As Worksheet
    Dim sh As Worksheet
    Set sh = FindSheet(nm)
    If sh Is Nothing Then
        Set sh = ThisWorkbook.Worksheets.Add(After:=ThisWorkbook.Worksheets(ThisWorkbook.Worksheets.Count))
        sh.Name = nm
    End If
    Set SheetNamed = sh
End Function

' the last row with anything in column A (End(xlUp) stops short when a filter hides rows)
Private Function LastRowOf(ws As Worksheet) As Long
    Dim r As Long
    r = ws.UsedRange.Row + ws.UsedRange.Rows.Count - 1
    Do While r > 1
        If Not IsEmpty(ws.Cells(r, 1).Value) Then Exit Do
        r = r - 1
    Loop
    LastRowOf = r
End Function

'==================================================================
'  CONFIG (optional keyword -> column overrides)
'==================================================================
Private Sub EnsureConfig()
    Dim ws As Worksheet
    Set ws = FindSheet(CFG_SHEET)
    If Not ws Is Nothing Then Exit Sub
    Set ws = ThisWorkbook.Worksheets.Add(After:=ThisWorkbook.Worksheets(ThisWorkbook.Worksheets.Count))
    ws.Name = CFG_SHEET
    ws.Range("A1:C1").Value = Array("Keyword (contains)", "Post To", "Description")
    ws.Range("A1:C1").Font.Bold = True
    ws.Range("E1").Value = "Optional. The macro reads SSFC's labels itself (fastag, maint., tyre, over/unload, RTO entry / challan, shortage, documents);"
    ws.Range("E2").Value = "anything else goes to AA SSFC Misc and is listed to check. Add a keyword here only to send a label somewhere else (or SKIP it)."
    ws.Columns("A:C").AutoFit
End Sub

Private Function LoadMap() As Collection
    Dim ws As Worksheet, c As New Collection, r As Long, last As Long
    Set ws = ThisWorkbook.Worksheets(CFG_SHEET)
    Dim key As String, code As String
    last = LastRowOf(ws)
    For r = 2 To last
        key = UCase(Txt(ws.Cells(r, 1).Value)): code = UCase(Txt(ws.Cells(r, 2).Value))
        If key <> "" Then
            If code = "SKIP" Or HeadIndex(code) >= 0 Then
                c.Add Array(key, code)
            Else
                ' anything else could post over a formula or the wrong column
                AddFind "CHECK", "config", "", 0, "'" & CFG_SHEET & "' row " & r & ": """ & code & """ is not a deduction column (AD AE AF AG AH AI AJ AK AA or SKIP) - that row was ignored"
            End If
        End If
    Next r
    Set LoadMap = c
End Function

Private Function ResolveLabel(ByVal lab As String, gMap As Collection) As String
    Dim e As Variant
    For Each e In gMap
        If InStr(lab, e(0)) > 0 Then ResolveLabel = e(1): Exit Function
    Next e
End Function

'==================================================================
'  WHAT A LABEL / A BILL IS
'==================================================================
Private Function KindOf(ByVal label As String) As String
    Dim s As String: s = " " & AlnumOnly(UCase(label)) & " "
    If Trim(s) = "" Then Exit Function
    If InStr(s, " NET ") > 0 Then KindOf = "net": Exit Function
    If InStr(s, " TOTAL ") > 0 Then KindOf = "total": Exit Function
    Dim rto As Boolean: rto = (InStr(s, " RTO") > 0 Or InStr(s, " R T O ") > 0 Or InStr(s, "LESSRTO") > 0)
    If rto And (InStr(s, "CHAL") > 0 Or InStr(s, "FINE") > 0) Then KindOf = "rtoChallan": Exit Function
    If rto And (InStr(s, "ENT") > 0 Or InStr(s, "TAX") > 0 Or InStr(s, "PERMIT") > 0) Then KindOf = "rtoEntry": Exit Function
    If rto Then KindOf = "rtoChallan": Exit Function
    If InStr(s, "BREAKFAST") > 0 Or InStr(s, "LUNCH") > 0 Or InStr(s, "DINNER") > 0 Then KindOf = "fooding": Exit Function
    If InStr(s, "FASTNER") > 0 Or InStr(s, "FASTENER") > 0 Or InStr(s, "OVERHAUL") > 0 Or InStr(s, "NUMBER PLATE") > 0 Then KindOf = "maint": Exit Function
    If InStr(s, "FAST") > 0 Or InStr(s, " TOLL") > 0 Then KindOf = "fastag": Exit Function
    If InStr(s, "INSTAL") > 0 Or InStr(s, "INSTL") > 0 Or InStr(s, " EMI ") > 0 Or InStr(s, "LOAN") > 0 Then KindOf = "emi": Exit Function
    If InStr(s, "TYRE") > 0 Or InStr(s, " TIRE") > 0 Or InStr(s, "TYER") > 0 Then KindOf = "tyre": Exit Function
    If InStr(s, " OVER") > 0 Or InStr(s, "LESSOVER") > 0 Or InStr(s, "UNLOAD") > 0 Or InStr(s, "UNLODING") > 0 Or InStr(s, "OVLD") > 0 Then KindOf = "lessOver": Exit Function
    If InStr(s, " DOC") > 0 Then KindOf = "docExp": Exit Function
    If InStr(s, "UNION") > 0 Then KindOf = "union": Exit Function
    If InStr(s, "GPS") > 0 Then KindOf = "gps": Exit Function
    If InStr(s, "SHORT") > 0 Then KindOf = "shortage": Exit Function
    If InStr(s, " LD ") > 0 Or InStr(s, " L D ") > 0 Or InStr(s, " LATE ") > 0 Or InStr(s, "DELAY") > 0 Or InStr(s, "DETENTION") > 0 Then KindOf = "ld": Exit Function
    If InStr(s, "PENAL") > 0 Or InStr(s, "FINE") > 0 Then KindOf = "penalty": Exit Function
    If InStr(s, "FOOD") > 0 Or InStr(s, "KHANA") > 0 Or InStr(s, "MEAL") > 0 Then KindOf = "fooding": Exit Function
    If InStr(s, "MAINT") > 0 Or InStr(s, "MANT") > 0 Or InStr(s, "REPAIR") > 0 Or InStr(s, "DEEP") > 0 Or InStr(s, "SERVICE") > 0 Or InStr(s, "WORKSHOP") > 0 Then KindOf = "maint": Exit Function
    KindOf = "other"
End Function

Private Function ColOfKind(ByVal kind As String) As String
    Select Case kind
        Case "fastag": ColOfKind = "AD"
        Case "maint": ColOfKind = "AE"
        Case "tyre": ColOfKind = "AF"
        Case "lessOver": ColOfKind = "AG"
        Case "rtoEntry": ColOfKind = "AH"
        Case "rtoChallan": ColOfKind = "AI"
        Case "shortage": ColOfKind = "AJ"
        Case "docExp": ColOfKind = "AK"
        Case "emi": ColOfKind = ""
        Case Else: ColOfKind = "AA"          ' union, GPS, fooding, LD, penalty, a new label
    End Select
End Function

Private Function KindName(ByVal kind As String) As String
    Select Case kind
        Case "fastag": KindName = "Fastag"
        Case "maint": KindName = "Maintenance"
        Case "tyre": KindName = "Tyre"
        Case "lessOver": KindName = "Over / unload"
        Case "rtoEntry": KindName = "RTO entry"
        Case "rtoChallan": KindName = "RTO challan"
        Case "shortage": KindName = "Shortage"
        Case "docExp": KindName = "Document exp."
        Case "emi": KindName = "Instalment (EMI)"
        Case "union": KindName = "Union"
        Case "gps": KindName = "GPS"
        Case "fooding": KindName = "Driver fooding"
        Case "ld": KindName = "Late delivery (LD)"
        Case "penalty": KindName = "Penalty"
        Case Else: KindName = "Other"
    End Select
End Function

' DEF / AdBlue / urea, however it's spelt
Private Function IsDef(ByVal s As String) As Boolean
    Dim u As String: u = " " & AlnumOnly(UCase(s)) & " "
    Dim nos As String: nos = Replace(u, " ", "")
    IsDef = InStr(nos, "ADBLUE") > 0 Or InStr(nos, "ABLUE") > 0 Or InStr(u, "UREA") > 0 Or InStr(u, "URIA") > 0 Or InStr(u, "URIYA") > 0 _
         Or InStr(u, "YURIA") > 0 Or InStr(u, " DEF ") > 0 Or InStr(nos, "CLEARBLUE") > 0 Or InStr(nos, "CLEARLUE") > 0
End Function

Private Function IsFromSsfc(ByVal frm As String) As Boolean
    Dim n As String: n = Replace(Replace(UCase(frm), ".", ""), " ", "")
    IsFromSsfc = InStr(n, "SSFREIGHT") > 0 Or InStr(n, "SSFC") > 0
End Function

Private Function IsCat(ByVal s As String) As Boolean
    Dim u As String: u = UCase(Trim(s))
    If Len(u) > 16 Or u = "" Then Exit Function
    IsCat = Left(u, 5) = "MAINT" Or Left(u, 4) = "TYRE" Or Left(u, 4) = "TIRE" Or Left(u, 5) = "OVERL" Or Left(u, 9) = "OVER LOAD" Or Left(u, 3) = "RTO" _
         Or Left(u, 3) = "DRI" Or Left(u, 4) = "FOOD" Or Left(u, 3) = "DOC" Or Left(u, 3) = "GPS" Or Left(u, 4) = "FAST" Or Left(u, 4) = "DEEP" _
         Or Left(u, 5) = "OTHER" Or Left(u, 5) = "SHORT" Or Left(u, 5) = "UNION" Or Left(u, 2) = "LD" Or Left(u, 5) = "PENAL"
End Function

' the other vehicles a bill names: "XX01AB1001,1002 & 1003 DEF" -> XX01AB1002, XX01AB1003
Private Function OtherVehicles(ByVal desc As String, ByVal veh As String) As String
    Dim u As String: u = UCase(desc)
    If Len(veh) < 5 Then Exit Function
    Dim pre As String: pre = Left(veh, Len(veh) - 4)
    Dim p As Long: p = InStr(Replace(u, " ", ""), pre)
    If p = 0 Then Exit Function
    Dim tail As String: tail = Mid(Replace(u, " ", ""), p + Len(pre) + 4)
    Dim i As Long, num As String, out As String, ch As String
    For i = 1 To Len(tail) + 1
        If i <= Len(tail) Then ch = Mid(tail, i, 1) Else ch = " "
        If ch >= "0" And ch <= "9" Then
            num = num & ch
        Else
            If Len(num) = 4 Then
                If pre & num <> veh Then out = out & IIf(out = "", "", ", ") & num
            End If
            num = ""
            If Not (ch = "," Or ch = "&" Or ch = "/" Or ch = "A" Or ch = "N" Or ch = "D") Then Exit For
        End If
    Next i
    OtherVehicles = out
End Function

'==================================================================
'  DATES
'==================================================================
' y / m / d of a cell as typed: a date, a serial, "11/12/25", "08.11.25", "5-Sep-2026"
Private Function SplitDate(v As Variant, ByRef y As Long, ByRef m As Long, ByRef d As Long) As Boolean
    On Error GoTo No
    If IsEmpty(v) Then Exit Function
    If VarType(v) = vbDate Then
        y = Year(v): m = Month(v): d = Day(v): SplitDate = True: Exit Function
    End If
    If VarType(v) <> vbString Then
        If IsNumeric(v) Then
            If CDbl(v) > 20000 And CDbl(v) < 80000 Then
                Dim dt As Date: dt = CDate(CDbl(v))
                y = Year(dt): m = Month(dt): d = Day(dt): SplitDate = True
            End If
        End If
        Exit Function
    End If
    Dim s As String: s = UCase(Trim(CStr(v)))
    s = Replace(Replace(Replace(s, ".", "/"), "-", "/"), " ", "/")
    Do While InStr(s, "//") > 0: s = Replace(s, "//", "/"): Loop
    Dim p() As String: p = Split(s, "/")
    If UBound(p) <> 2 Then Exit Function
    If Not IsNumeric(p(0)) Or Not IsNumeric(p(2)) Then Exit Function
    d = CLng(p(0))
    If IsNumeric(p(1)) Then
        m = CLng(p(1))
    Else
        m = MonthOfWord(p(1))
        If m = 0 Then Exit Function
    End If
    y = CLng(p(2))
    If y < 100 Then y = 2000 + y
    SplitDate = True
    Exit Function
No:
    SplitDate = False
End Function

Private Function ValidDate(ByVal y As Long, ByVal m As Long, ByVal d As Long) As Date
    If m < 1 Or m > 12 Or d < 1 Or d > 31 Or y < 2000 Or y > 2100 Then Exit Function
    Dim dt As Date: dt = DateSerial(y, m, d)
    If Day(dt) = d Then ValidDate = dt
End Function

Private Function MonthsApart(ByVal a As Date, ByVal b As Date) As Long
    MonthsApart = Abs((Year(a) * 12 + Month(a)) - (Year(b) * 12 + Month(b)))
End Function

' a date read against the statement month: as typed, else day/month swapped, else the year fixed
Private Function DateNear(ByVal v As Variant, ByVal mon As Date) As Date
    Dim y As Long, m As Long, d As Long, a As Date
    If Not SplitDate(v, y, m, d) Then Exit Function
    a = ValidDate(y, m, d)
    If mon = 0 Then DateNear = a: Exit Function
    If a > 0 Then
        If MonthsApart(a, mon) <= 1 Then DateNear = a: Exit Function
    End If
    a = ValidDate(y, d, m)
    If a > 0 Then
        If MonthsApart(a, mon) <= 1 Then DateNear = a: Exit Function
    End If
    Dim yy As Variant
    For Each yy In Array(Year(mon), Year(mon) - 1, Year(mon) + 1)
        a = ValidDate(CLng(yy), m, d)
        If a > 0 Then
            If MonthsApart(a, mon) <= 1 Then DateNear = a: Exit Function
        End If
        a = ValidDate(CLng(yy), d, m)
        If a > 0 Then
            If MonthsApart(a, mon) <= 1 Then DateNear = a: Exit Function
        End If
    Next yy
    DateNear = ValidDate(y, m, d)
End Function

Private Function SwapOf(ByVal dt As Date) As Date
    If Day(dt) > 12 Or Day(dt) = Month(dt) Then Exit Function
    SwapOf = ValidDate(Year(dt), Day(dt), Month(dt))
End Function

Private Function SwapNear(ByVal dt As Date, ByVal mon As Date) As Date
    SwapNear = dt
    If MonthsApart(dt, mon) > 1 And SwapOf(dt) > 0 Then
        If MonthsApart(SwapOf(dt), mon) <= 1 Then SwapNear = SwapOf(dt)
    End If
End Function

' a trip's loading and unloading dates read together: the reading where it unloads 0-20 days after loading
Private Sub TripDates(rawL As Variant, rawU As Variant, ByRef ld As Date, ByRef ud As Date, ByRef fixed As Boolean)
    Dim l0 As Date, u0 As Date
    l0 = DateNear(rawL, gMonth): u0 = DateNear(rawU, gMonth)
    ld = l0: ud = u0: fixed = False
    Dim y As Long, m As Long, d As Long
    If SplitDate(rawL, y, m, d) Then
        If l0 > 0 And ValidDate(y, m, d) <> l0 Then fixed = True
    End If
    If l0 = 0 Or u0 = 0 Then Exit Sub
    Dim cands(1 To 2, 1 To 2) As Date, i As Long, j As Long, best As Double, sc As Double, g As Double
    cands(1, 1) = l0: cands(1, 2) = SwapOf(l0)
    cands(2, 1) = u0: cands(2, 2) = SwapOf(u0)
    g = u0 - l0
    If g >= 0 And g <= 20 Then best = g Else best = 1000 + Abs(g)
    For i = 1 To 2
        For j = 1 To 2
            If cands(1, i) > 0 And cands(2, j) > 0 Then
                g = cands(2, j) - cands(1, i)
                If g >= 0 And g <= 20 Then sc = g Else sc = 1000 + Abs(g)
                sc = sc + IIf(i = 2, 0.5, 0) + IIf(j = 2, 0.5, 0)
                If sc < best Then best = sc: ld = cands(1, i): ud = cands(2, j): fixed = fixed Or i = 2
            End If
        Next j
    Next i
End Sub

Private Function DayGap(ByVal v As Variant, ByVal dt As Date) As Double
    Dim a As Date: a = CDateOr0(v)
    If a = 0 Or dt = 0 Then DayGap = 99 Else DayGap = Abs(a - dt)
End Function

Private Function CDateOr0(ByVal v As Variant) As Date
    On Error Resume Next
    If VarType(v) = vbDate Then
        CDateOr0 = v
    ElseIf IsNumeric(v) And VarType(v) <> vbString Then
        If CDbl(v) > 20000 And CDbl(v) < 80000 Then CDateOr0 = CDate(CDbl(v))
    End If
End Function

Private Function LooksDate(ByVal v As Variant) As Boolean
    Dim y As Long, m As Long, d As Long
    If VarType(v) = vbDate Then LooksDate = True: Exit Function
    If VarType(v) = vbString Then LooksDate = SplitDate(v, y, m, d)
    If IsNumeric(v) And VarType(v) <> vbString Then LooksDate = (CDbl(v) > 40000 And CDbl(v) < 80000)
End Function

Private Function MonthOfWord(ByVal w As String) As Long
    Dim m As Variant, i As Long
    m = Array("JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC")
    For i = 0 To 11
        If Left(UCase(w), 3) = m(i) Then MonthOfWord = i + 1: Exit Function
    Next i
End Function

' "SHREE SHYAM LOGISTIC SEP- 2026", "June 2026 SSL Accounts.xlsx", "JAN -26" -> first of that month
Private Function MonthOfText(ByVal s As String) As Date
    Dim u As String: u = " " & AlnumOnly(UCase(s)) & " "
    Dim m As Variant, i As Long, p As Long, rest As String, y As Long, k As Long
    m = Array("JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC")
    For i = 0 To 11
        p = InStr(u, " " & m(i))
        If p > 0 Then
            rest = Mid(u, p + 4)
            ' skip the rest of the month's word
            Do While Len(rest) > 0 And Left(rest, 1) >= "A" And Left(rest, 1) <= "Z": rest = Mid(rest, 2): Loop
            rest = LTrim(rest)
            y = 0
            For k = 1 To Len(rest)
                If Mid(rest, k, 1) < "0" Or Mid(rest, k, 1) > "9" Then Exit For
            Next k
            If k - 1 = 4 Then
                y = CLng(Left(rest, 4))
            ElseIf k - 1 = 2 Then
                y = 2000 + CLng(Left(rest, 2))
            End If
            If y > 2000 And y < 2100 Then MonthOfText = DateSerial(y, i + 1, 1): Exit Function
        End If
    Next i
End Function

Private Function DominantMonth() As Date
    Dim c As SDict: Set c = New SDict
    Dim i As Long, y As Long, m As Long, d As Long, a As Date, key As Variant, best As Long
    For i = 1 To nT
        If SplitDate(T(i).rawLoad, y, m, d) Then
            a = ValidDate(y, m, d)
            If a > 0 Then c.SetItem CLng(DateSerial(Year(a), Month(a), 1)), NZd(c.Item(CLng(DateSerial(Year(a), Month(a), 1)))) + 1
        End If
    Next i
    For Each key In c.Keys
        If c.Item(key) > best Then best = c.Item(key): DominantMonth = CDate(CLng(key))
    Next key
End Function

Private Function MonthOfCell(ByVal mv As Variant, ByVal ld As Variant) As Date
    Dim a As Date: a = CDateOr0(mv)
    If a = 0 Then a = CDateOr0(ld)
    If a > 0 Then MonthOfCell = DateSerial(Year(a), Month(a), 1)
End Function

'==================================================================
'  SMALL HELPERS
'==================================================================
Private Sub AddFind(ByVal level As String, ByVal area As String, ByVal veh As String, ByVal amount As Double, ByVal text As String)
    nF = nF + 1
    If nF > UBound(F) Then
        ReDim Preserve F(1 To nF * 2)
    End If
    F(nF).level = level: F(nF).area = area: F(nF).veh = veh: F(nF).amount = Round(amount, 2): F(nF).text = text
End Sub

Private Function DedSum(ByVal veh As String, ByVal kind As String) As Double
    Dim i As Long
    For i = 1 To nD
        If D(i).veh = veh And (kind = "" Or D(i).kind = kind) Then DedSum = DedSum + D(i).amount
    Next i
End Function

Private Function VehIndex(ByVal veh As String) As Long
    Dim i As Long
    For i = 1 To nV
        If V(i).veh = veh Then VehIndex = i: Exit Function
    Next i
End Function

Private Function TripsOf(ByVal veh As String) As Long
    Dim i As Long
    For i = 1 To nV
        If V(i).veh = veh Then TripsOf = TripsOf + V(i).nT
    Next i
End Function

' your Rates sheet's route paying this rate (when it isn't the trip's own route)
Private Function OtherRouteOfRate(ByVal rate As Double, ByVal port As String, ByVal dest As String) As String
    Dim ws As Worksheet
    On Error Resume Next
    Set ws = ThisWorkbook.Worksheets("Rates")
    On Error GoTo 0
    If ws Is Nothing Then Exit Function
    Dim r As Long, last As Long
    last = LastRowOf(ws)
    For r = 2 To last
        If Abs(NZ(ws.Cells(r, 3)) - rate) < 0.5 Then
            If Not (UCase(Trim(CStr(ws.Cells(r, 1).Value))) = UCase(Trim(port)) And UCase(Trim(CStr(ws.Cells(r, 2).Value))) = UCase(Trim(dest))) Then
                OtherRouteOfRate = ws.Cells(r, 1).Value & " -> " & ws.Cells(r, 2).Value: Exit Function
            End If
        End If
    Next r
End Function

' a vehicle no. as kept (XX01AB1001), or "" when it isn't one: 2 letters, 1-2 digits, 0-3 letters, 3-4 digits
Private Function NormVeh(ByVal v As Variant) As String
    If IsEmpty(v) Or IsError(v) Then Exit Function
    If VarType(v) <> vbString Then Exit Function
    Dim s As String: s = UCase(CStr(v))
    s = Replace(Replace(Replace(Replace(s, " ", ""), ".", ""), "-", ""), vbTab, "")
    Dim n As Long, i As Long, st As Long, cnt As Long, ch As String
    n = Len(s)
    If n < 6 Or n > 11 Then Exit Function
    i = 1
    For cnt = 1 To 2
        ch = Mid(s, i, 1): If ch < "A" Or ch > "Z" Then Exit Function
        i = i + 1
    Next cnt
    st = i
    Do While i <= n
        ch = Mid(s, i, 1): If ch < "0" Or ch > "9" Then Exit Do
        i = i + 1
    Loop
    If i - st < 1 Or i - st > 2 Then Exit Function
    st = i
    Do While i <= n
        ch = Mid(s, i, 1): If ch < "A" Or ch > "Z" Then Exit Do
        i = i + 1
    Loop
    If i - st > 3 Then Exit Function
    st = i
    Do While i <= n
        ch = Mid(s, i, 1): If ch < "0" Or ch > "9" Then Exit Do
        i = i + 1
    Loop
    If i - st < 3 Or i - st > 4 Or i <= n Then Exit Function
    NormVeh = s
End Function

Private Function Up(ByVal v As Variant) As String
    If IsError(v) Then Exit Function
    Up = Squeeze(UCase(CStr(v)))
End Function

Private Function Squeeze(ByVal s As String) As String
    s = Replace(Replace(Replace(s, vbLf, " "), vbCr, " "), vbTab, " ")
    Do While InStr(s, "  ") > 0: s = Replace(s, "  ", " "): Loop
    Squeeze = Trim(s)
End Function

Private Function AlnumOnly(ByVal s As String) As String
    Dim i As Long, ch As String, out As String
    For i = 1 To Len(s)
        ch = Mid(s, i, 1)
        If (ch >= "A" And ch <= "Z") Or (ch >= "0" And ch <= "9") Then out = out & ch Else out = out & " "
    Next i
    AlnumOnly = Squeeze(out)
End Function

' a heading as a key: "Price/Ton" -> "priceton", "SSFC Diesel Ltr " -> "ssfcdieselltr"
Private Function KeyOf(ByVal v As Variant) As String
    If IsError(v) Then Exit Function
    KeyOf = LCase(Replace(AlnumOnly(UCase(CStr(v))), " ", ""))
End Function

Private Function RowHasWords(a As Variant, r As Long, nC As Long) As Boolean
    Dim c As Long
    For c = 1 To nC
        If VarType(a(r, c)) = vbString Then
            If HasAlpha(CStr(a(r, c))) Then RowHasWords = True: Exit Function
        End If
    Next c
End Function

Private Function HasAlpha(ByVal s As String) As Boolean
    Dim i As Long, ch As String
    For i = 1 To Len(s)
        ch = UCase(Mid(s, i, 1))
        If ch >= "A" And ch <= "Z" Then HasAlpha = True: Exit Function
    Next i
End Function

' a cell as a number, also when typed as text: "1,250", "Rs 1,250/-", "(500)", "500-"
Private Function Num(ByVal v As Variant) As Double
    If IsEmpty(v) Or IsError(v) Then Exit Function
    If VarType(v) = vbString Then
        Dim s As String: s = CleanNum(CStr(v))
        If s <> "" Then Num = CDbl(s)
    ElseIf VarType(v) <> vbDate And VarType(v) <> vbBoolean Then
        If IsNumeric(v) Then Num = CDbl(v)
    End If
End Function

' a serial from a date cell, or a number
Private Function Num2(ByVal v As Variant) As Double
    If VarType(v) = vbDate Then Num2 = CDbl(CDate(v)) Else Num2 = Num(v)
End Function

Private Function IsNum(ByVal v As Variant) As Boolean
    If IsEmpty(v) Or IsError(v) Then Exit Function
    If VarType(v) = vbString Then
        IsNum = (CleanNum(CStr(v)) <> "")
    ElseIf VarType(v) <> vbDate And VarType(v) <> vbBoolean Then
        IsNum = IsNumeric(v)
    End If
End Function

' the digits of an amount typed as text, "" when it isn't one
Private Function CleanNum(ByVal s As String) As String
    Dim neg As Boolean, i As Long, ch As String, dots As Long, digits As Long
    s = Replace(Replace(Replace(UCase(Trim(s)), ",", ""), ChrW(8377), ""), " ", "")
    If Right(s, 2) = "/-" Then s = Left(s, Len(s) - 2)
    If Left(s, 3) = "RS." Then s = Mid(s, 4)
    If Left(s, 2) = "RS" Then s = Mid(s, 3)
    If Len(s) > 2 And Left(s, 1) = "(" And Right(s, 1) = ")" Then neg = True: s = Mid(s, 2, Len(s) - 2)
    If Left(s, 1) = "-" Then
        neg = Not neg: s = Mid(s, 2)
    ElseIf Right(s, 1) = "-" Then
        neg = Not neg: s = Left(s, Len(s) - 1)
    End If
    If Len(s) = 0 Or Len(s) > 15 Then Exit Function
    For i = 1 To Len(s)
        ch = Mid(s, i, 1)
        If ch = "." Then
            dots = dots + 1
        ElseIf ch >= "0" And ch <= "9" Then
            digits = digits + 1
        Else
            Exit Function
        End If
    Next i
    If dots > 1 Or digits = 0 Then Exit Function
    CleanNum = IIf(neg, "-", "") & s
End Function

' a cell as trimmed text ("" for an error)
Private Function Txt(ByVal v As Variant) As String
    If IsEmpty(v) Or IsError(v) Then Exit Function
    Txt = Trim(CStr(v))
End Function

' the vehicles of the statement (one in two tables counts once)
Private Function VehCount() As Long
    Dim i As Long
    For i = 1 To nV
        If VehIndex(v(i).veh) = i Then VehCount = VehCount + 1
    Next i
End Function

Private Function NZ(c As Range) As Double
    NZ = Num(c.Value)
End Function

Private Function NZd(ByVal v As Variant) As Double
    If IsEmpty(v) Then NZd = 0 Else NZd = CDbl(v)
End Function

Private Function Short(ByVal veh As String) As String
    Short = Right(veh, 4)
End Function

Private Function DM(ByVal dt As Date) As String
    If dt = 0 Then DM = "-" Else DM = Format(dt, "d mmm")
End Function

Private Function Rs(ByVal x As Double) As String
    Rs = "Rs " & Format(Round(x, 0), "#,##0")
End Function

Private Sub SortD(a() As Double, n As Long)
    Dim i As Long, j As Long, t As Double
    For i = 2 To n
        t = a(i): j = i - 1
        Do While j >= 1
            If a(j) <= t Then Exit Do
            a(j + 1) = a(j): j = j - 1
        Loop
        a(j + 1) = t
    Next i
End Sub

Private Sub SortByAmount(idx() As Long, n As Long)
    Dim i As Long, j As Long, t As Long
    For i = 2 To n
        t = idx(i): j = i - 1
        Do While j >= 1
            If F(idx(j)).amount >= F(t).amount Then Exit Do
            idx(j + 1) = idx(j): j = j - 1
        Loop
        idx(j + 1) = t
    Next i
End Sub

Private Function ColLetter(ByVal nCol As Long) As String
    Dim s As String
    Do While nCol > 0
        s = Chr(65 + ((nCol - 1) Mod 26)) & s
        nCol = (nCol - 1) \ 26
    Loop
    ColLetter = s
End Function
