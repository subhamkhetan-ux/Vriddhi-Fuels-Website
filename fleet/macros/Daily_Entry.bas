Attribute VB_Name = "Daily"
Option Explicit
'==================================================================
'  DAILY ENTRY  (Mac and Windows)
'  The Entry sheet's own formulas decide whether a line is right (its Check
'  column says "Ready"); these macros only save lines that are, all or none.
'  Every save is noted in the hidden _Undo sheet: UndoLastSave puts it back.
'==================================================================
Private Const EN As String = "Entry"
Private Const TR As String = "Trip Register"
Private Const CHK As Long = 13        ' the Check column
Private uRow As Long
Private calcWas As Long

Private Sub Start_()
    calcWas = Application.Calculation
    Application.Calculate
    Application.ScreenUpdating = False
    Dim ws As Worksheet: Set ws = UndoSheet()
    ws.Cells.ClearContents
    ws.Range("A1").Value = Format(Now, "dd-mmm-yyyy hh:mm")
    uRow = 1
    Application.Calculation = xlCalculationManual
End Sub

Private Sub Finish_()
    Application.Calculation = calcWas
    Application.Calculate
    Application.ScreenUpdating = True
End Sub

Private Function UndoSheet() As Worksheet
    Dim ws As Worksheet, back As Worksheet
    For Each ws In ThisWorkbook.Worksheets
        If ws.Name = "_Undo" Then Set UndoSheet = ws: Exit Function
    Next ws
    Set back = ThisWorkbook.Worksheets(EN)
    Set ws = ThisWorkbook.Worksheets.Add(After:=ThisWorkbook.Worksheets(ThisWorkbook.Worksheets.Count))
    ws.Name = "_Undo"
    ws.Visible = xlSheetVeryHidden
    back.Activate
    Set UndoSheet = ws
End Function

' the whole Entry sheet as it stands, taken before anything is written: saving one line
' must not change what is read for the next. Plain numbers (Value2), so dates keep each sheet's format.
Private Function Typed() As Variant
    With ThisWorkbook.Worksheets(EN)
        Typed = .Range(.Cells(1, 1), .Cells(120, 20)).Value2
    End With
End Function

' the lines of a block that are filled: all must be Ready, else say which aren't and save nothing
Private Function ReadyRows(ByVal r0 As Long, ByVal n As Long, ByVal what As String) As Collection
    Dim ws As Worksheet, r As Long, s As String, bad As String, c As Collection
    Set ws = ThisWorkbook.Worksheets(EN)
    Set c = New Collection
    Application.Calculate
    For r = r0 To r0 + n - 1
        s = CStr(ws.Cells(r, CHK).Value)
        If s = "Ready" Then
            c.Add r
        ElseIf s <> "" Then
            bad = bad & vbLf & "Line " & (r - r0 + 1) & ": " & s
        End If
    Next r
    If bad <> "" Then
        MsgBox "Nothing saved. Please correct:" & vbLf & bad, vbExclamation, what
        Set c = New Collection
    ElseIf c.Count = 0 Then
        MsgBox "Nothing to save: fill a yellow line first.", vbInformation, what
    End If
    Set ReadyRows = c
End Function

' formulas in Excel's modern form (Formula2), so nothing gets an extra @; the old form where there is none
Private Function FormulaOf(ByVal cel As Object) As String
    On Error Resume Next
    FormulaOf = cel.Formula2R1C1
    If Err.Number <> 0 Or FormulaOf = "" Then Err.Clear: FormulaOf = cel.FormulaR1C1
End Function
Private Sub SetFormula(ByVal cel As Object, ByVal f As String)
    On Error Resume Next
    cel.Formula2R1C1 = f
    Err.Clear
    If Not cel.HasFormula Then cel.FormulaR1C1 = f
End Sub
Private Sub CopyFormula(ByVal a As Object, ByVal b As Object)
    On Error Resume Next
    b.Formula2R1C1 = a.Formula2R1C1
    Err.Clear
    If Not b.HasFormula Then b.FormulaR1C1 = a.FormulaR1C1
End Sub

' write a cell, noting what was there
Private Sub SetCell(ws As Worksheet, ByVal r As Long, ByVal c As Long, ByVal v As Variant)
    Dim u As Worksheet: Set u = UndoSheet()
    uRow = uRow + 1
    u.Range("B1").Value = uRow          ' how far the list goes
    u.Cells(uRow, 1).Value = ws.Name
    u.Cells(uRow, 2).Value = r
    u.Cells(uRow, 3).Value = c
    If ws.Cells(r, c).HasFormula Then
        u.Cells(uRow, 4).Value = "F"
        u.Cells(uRow, 5).Value = "'" & FormulaOf(ws.Cells(r, c))
    ElseIf IsEmpty(ws.Cells(r, c).Value) Then
        u.Cells(uRow, 4).Value = "E"
    Else
        u.Cells(uRow, 4).Value = "V"
        u.Cells(uRow, 5).Value = ws.Cells(r, c).Value2
    End If
    ws.Cells(r, c).Value = v
End Sub

' a new line at the end of a sheet's table; its formulas come from the line above when Excel didn't fill them
Private Function NewRow(ws As Worksheet, ByVal keyCol As Long, ByVal lastCol As Long) As Long
    Dim r As Long, c As Long, up As Long, lo As Object, u As Worksheet
    r = ws.Cells(ws.Rows.Count, keyCol).End(xlUp).Row + 1
    On Error Resume Next
    Set lo = ws.ListObjects(1)
    If Not lo Is Nothing Then
        If r > lo.Range.Row + lo.Range.Rows.Count - 1 Then lo.ListRows.Add
    End If
    On Error GoTo 0
    Set u = UndoSheet()
    uRow = uRow + 1
    u.Range("B1").Value = uRow          ' how far the list goes
    u.Cells(uRow, 1).Value = ws.Name
    u.Cells(uRow, 2).Value = r
    u.Cells(uRow, 4).Value = "N"
    For c = 1 To lastCol
        If Not ws.Cells(r, c).HasFormula Then
            For up = r - 1 To IIf(r > 60, r - 60, 2) Step -1
                If ws.Cells(up, c).HasFormula Then
                    If up = r - 1 Or c > 1 Then CopyFormula ws.Cells(up, c), ws.Cells(r, c)
                    Exit For
                End If
            Next up
        End If
        If ws.Cells(r, c).NumberFormat = "General" Then ws.Cells(r, c).NumberFormat = ws.Cells(r - 1, c).NumberFormat
    Next c
    NewRow = r
End Function

Private Sub ClearLines(ByVal rows As Collection, ByVal c1 As Long, ByVal c2 As Long)
    Dim r As Variant, ws As Worksheet, c As Long
    Set ws = ThisWorkbook.Worksheets(EN)
    For Each r In rows
        For c = c1 To c2
            If Not IsEmpty(ws.Cells(r, c).Value) Then SetCell ws, r, c, Empty
        Next c
    Next r
End Sub

Private Function RateOf(ByVal port As String, ByVal dest As String, ByVal col As Long) As Variant
    Dim ws As Worksheet, r As Long
    Set ws = ThisWorkbook.Worksheets("Rates")
    RateOf = Empty
    For r = 2 To ws.Cells(ws.Rows.Count, 1).End(xlUp).Row
        If LCase(Trim(ws.Cells(r, 1).Value)) = LCase(Trim(port)) And LCase(Trim(ws.Cells(r, 2).Value)) = LCase(Trim(dest)) Then RateOf = ws.Cells(r, col).Value
    Next r
End Function

'------------------------------------------------------------------
Sub SaveTrips()
    Dim rows As Collection, x As Variant, g As Variant, w As Worksheet, p As Long, n As Long, up As Long, k As Long, i As Long
    Dim veh As String, port As String, dest As String, done As String, warn As String, rate As Variant, tare As Variant
    Set w = ThisWorkbook.Worksheets(TR)
    Set rows = ReadyRows(8, 15, "Trips")
    If rows.Count = 0 Then Exit Sub
    g = Typed()
    On Error GoTo Fail
    Start_
    For Each x In rows
        veh = g(x, 2)
        p = 0
        If g(x, 15) <> "" Then p = g(x, 15) + 2
        If g(x, 6) <> "" Then
            SetCell w, p, 5, g(x, 6)
            SetCell w, p, 6, g(x, 7)
            If IsEmpty(w.Cells(p, 12).Value) Then
                For up = p - 1 To 3 Step -1
                    If w.Cells(up, 3).Value = veh And w.Cells(up, 12).Value <> "" Then SetCell w, p, 12, w.Cells(up, 12).Value: Exit For
                Next up
            End If
            ' the rate and the route's diesel as they are today: a later change in Rates won't touch this trip
            rate = RateOf(w.Cells(p, 10).Value, w.Cells(p, 11).Value, 3)
            If IsEmpty(rate) Then
                warn = warn & vbLf & Right(veh, 4) & ": no rate for " & w.Cells(p, 10).Value & " to " & w.Cells(p, 11).Value & " in Rates"
            Else
                SetCell w, p, 14, rate
                SetCell w, p, 44, RateOf(w.Cells(p, 10).Value, w.Cells(p, 11).Value, 4)
            End If
            done = done & vbLf & Right(veh, 4) & " " & w.Cells(p, 2).Value & " loaded " & Format(g(x, 6), "d mmm") & ", " & g(x, 7) & " T"
        End If
        If g(x, 8) <> "" Then
            SetCell w, p, 7, g(x, 8)
            SetCell w, p, 8, g(x, 9)
            done = done & vbLf & Right(veh, 4) & " " & w.Cells(p, 2).Value & " unloaded " & Format(g(x, 8), "d mmm") & ", " & g(x, 9) & " T"
            If Abs(g(x, 9) - w.Cells(p, 6).Value) > 0.5 Then warn = warn & vbLf & Right(veh, 4) & ": unloaded " & Format(g(x, 9) - w.Cells(p, 6).Value, "+0.00;-0.00") & " T against the load"
        End If
        If g(x, 10) <> "" Then
            port = CStr(g(x, 11)): dest = CStr(g(x, 12))
            If port = "" Then port = w.Cells(p, 10).Value
            If dest = "" Then dest = w.Cells(p, 11).Value
            n = 0
            For i = 3 To w.Cells(w.Rows.Count, 3).End(xlUp).Row
                If w.Cells(i, 3).Value = veh Then n = n + 1
            Next i
            k = NewRow(w, 3, 52)
            SetCell w, k, 3, veh
            SetCell w, k, 4, g(x, 10)
            SetCell w, k, 10, port
            SetCell w, k, 11, dest
            SetCell w, k, 2, "T" & Format(n + 1, "000") & IIf(UCase(dest) = "BALCO", "/BALCO", "/JSG")
            done = done & vbLf & Right(veh, 4) & " " & w.Cells(k, 2).Value & " started " & Format(g(x, 10), "d mmm") & ", " & port & " to " & dest
        End If
    Next x
    ClearLines rows, 6, 12
    Finish_
    MsgBox "Saved:" & vbLf & done & IIf(warn = "", "", vbLf & vbLf & "Please look at:" & warn), IIf(warn = "", vbInformation, vbExclamation), "Trips"
    Exit Sub
Fail:
    Oops "Trips"
End Sub

Sub SaveDiesel()
    Dim rows As Collection, x As Variant, g As Variant, w As Worksheet, k As Long, l As Double, a As Double
    Set w = ThisWorkbook.Worksheets("HSD Data")
    Set rows = ReadyRows(28, 15, "Diesel")
    If rows.Count = 0 Then Exit Sub
    g = Typed()
    On Error GoTo Fail
    Start_
    For Each x In rows
        k = NewRow(w, 3, 11)
        SetCell w, k, 1, g(x, 15)
        SetCell w, k, 2, CStr(g(x, 12))
        SetCell w, k, 3, g(x, 3)
        SetCell w, k, 4, g(x, 4)
        SetCell w, k, 5, g(x, 18)
        SetCell w, k, 7, g(x, 16)
        SetCell w, k, 8, g(x, 17)
        SetCell w, k, 10, g(x, 10)
        l = l + g(x, 4): a = a + g(x, 11)
    Next x
    ClearLines rows, 2, 9
    Finish_
    MsgBox rows.Count & " diesel entries saved: " & Format(l, "#,##0") & " L, Rs " & Format(a, "#,##0"), vbInformation, "Diesel"
    Exit Sub
Fail:
    Oops "Diesel"
End Sub

Sub SaveUrea()
    Dim rows As Collection, x As Variant, g As Variant, w As Worksheet, k As Long, l As Double
    Set w = ThisWorkbook.Worksheets("Urea DEF")
    Set rows = ReadyRows(48, 10, "DEF")
    If rows.Count = 0 Then Exit Sub
    g = Typed()
    On Error GoTo Fail
    Start_
    For Each x In rows
        k = NewRow(w, 3, 12)
        SetCell w, k, 1, g(x, 15)
        SetCell w, k, 2, g(x, 11)
        SetCell w, k, 3, g(x, 3)
        SetCell w, k, 4, g(x, 4)
        SetCell w, k, 5, g(x, 18)
        SetCell w, k, 7, g(x, 17)
        SetCell w, k, 9, g(x, 9)
        SetCell w, k, 10, "Shree Shyam Logistics"
        SetCell w, k, 11, g(x, 16)
        l = l + g(x, 4)
    Next x
    ClearLines rows, 2, 8
    Finish_
    MsgBox rows.Count & " DEF entries saved: " & Format(l, "#,##0") & " L", vbInformation, "DEF"
    Exit Sub
Fail:
    Oops "DEF"
End Sub

Sub SaveAdvances()
    Dim rows As Collection, x As Variant, g As Variant, w As Worksheet, k As Long, a As Double
    Set w = ThisWorkbook.Worksheets("Driver Payment")
    Set rows = ReadyRows(63, 10, "Driver advances")
    If rows.Count = 0 Then Exit Sub
    g = Typed()
    On Error GoTo Fail
    Start_
    For Each x In rows
        k = NewRow(w, 2, 5)
        SetCell w, k, 1, g(x, 15)
        SetCell w, k, 2, g(x, 3)
        SetCell w, k, 3, g(x, 4)
        SetCell w, k, 4, g(x, 7)
        If g(x, 6) <> "" Then SetCell w, k, 5, g(x, 6)
        a = a + g(x, 4)
    Next x
    ClearLines rows, 2, 6
    Finish_
    MsgBox rows.Count & " advances saved: Rs " & Format(a, "#,##0"), vbInformation, "Driver advances"
    Exit Sub
Fail:
    Oops "Driver advances"
End Sub

' SSFC's payment, on the first Ledger line of its oldest pending bill that has no payment yet
Sub SavePayment()
    Dim rows As Collection, x As Variant, g As Variant, w As Worksheet, r As Long, c As Long, last As Long, from As Long, at As Long, s As String
    Set w = ThisWorkbook.Worksheets("Ledger")
    Set rows = ReadyRows(78, 4, "Payment from SSFC")
    If rows.Count = 0 Then Exit Sub
    g = Typed()
    On Error GoTo Fail
    Start_
    last = w.Cells(w.Rows.Count, 2).End(xlUp).Row
    For Each x In rows
        from = last: at = 0
        For r = 7 To 186
            If Left(CStr(w.Cells(r, 31).Value), 1) = "P" Then from = w.Cells(r, 36).Value + 6: Exit For
        Next r
        For r = from To last
            If IsEmpty(w.Cells(r, 8).Value) And IsEmpty(w.Cells(r, 9).Value) And IsEmpty(w.Cells(r, 10).Value) And IsEmpty(w.Cells(r, 12).Value) And IsEmpty(w.Cells(r, 15).Value) Then at = r: Exit For
        Next r
        If at = 0 Then Err.Raise 1004, , "No free Ledger line for the payment: add the next month first."
        Select Case g(x, 4)
            Case "SSL Account": c = 12
            Case "Own diesel": c = 9
            Case "Cash": c = 10
            Case Else: c = 8
        End Select
        SetCell w, at, c, g(x, 3)
        SetCell w, at, 15, g(x, 2)
        If g(x, 5) <> "" Then SetCell w, at, 16, g(x, 5)
        s = s & vbLf & "Rs " & Format(g(x, 3), "#,##0") & " on Ledger row " & at
    Next x
    ClearLines rows, 2, 5
    Finish_
    MsgBox "Payment saved:" & s, vbInformation, "Payment from SSFC"
    Exit Sub
Fail:
    Oops "Payment from SSFC"
End Sub

' the next month in the Ledger: a line per vehicle, its SSFC Net from the Trip Register, the invoice split equally
Sub AddLedgerMonth()
    Dim w As Worksheet, t As Worksheet, g As Variant, r As Long, last As Long, n As Long, k As Long, i As Long, serial As Long
    Dim mName As String, inv As String, prevInv As String, s As String, total As Double, share As Double
    Dim vs As Collection, sorted As Collection, nets() As Double
    Set w = ThisWorkbook.Worksheets("Ledger"): Set t = ThisWorkbook.Worksheets(TR)
    Application.Calculate
    last = w.Cells(w.Rows.Count, 2).End(xlUp).Row
    serial = CLng(DateSerial(Year(w.Cells(last, 1).Value), Month(w.Cells(last, 1).Value) + 1, 1))
    mName = Format(serial, "mmmm yyyy")
    g = t.Range(t.Cells(1, 1), t.Cells(t.Cells(t.Rows.Count, 3).End(xlUp).Row, 43)).Value2
    Set vs = New Collection
    For r = 3 To UBound(g, 1)
        If InMonth(g(r, 43), serial) Then
            On Error Resume Next
            vs.Add CStr(g(r, 3)), CStr(g(r, 3))
            On Error GoTo 0
        End If
    Next r
    If vs.Count = 0 Then MsgBox "The Trip Register has no trips loaded in " & mName & " yet.", vbInformation, "Ledger": Exit Sub
    Set sorted = SortedList(vs)
    ReDim nets(1 To sorted.Count)
    For i = 1 To sorted.Count
        For r = 3 To UBound(g, 1)
            If CStr(g(r, 3)) = sorted.Item(i) And InMonth(g(r, 43), serial) And IsNumeric(g(r, 38)) Then nets(i) = nets(i) + g(r, 38)
        Next r
        nets(i) = Round(nets(i), 2)
        total = total + nets(i)
    Next i
    prevInv = CStr(w.Cells(last, 14).Value)
    If IsNumeric(Right(prevInv, 3)) Then inv = Left(prevInv, Len(prevInv) - 3) & Format(CLng(Right(prevInv, 3)) + 1, "000")
    If serial = CLng(DateSerial(Year(Date), Month(Date), 1)) Then
        If MsgBox(mName & " isn't over: trips and SSFC's deductions may still change. Add it now?", vbYesNo + vbQuestion, "Ledger") <> vbYes Then Exit Sub
    End If
    inv = InputBox("Adding " & mName & " for " & sorted.Count & " vehicles." & vbLf & vbLf & "Invoice number (blank if not invoiced yet):", "Ledger", inv)
    If inv <> "" Then
        s = InputBox("Invoice total before GST, split equally over " & sorted.Count & " vehicles." & vbLf & "(Filled in: the month's SSFC Net from the Trip Register.)", "Ledger", Format(total, "0.00"))
        If s = "" Then Exit Sub
        If Not IsNumeric(s) Then MsgBox "That isn't an amount. Nothing added.", vbExclamation, "Ledger": Exit Sub
        total = CDbl(s)
    ElseIf MsgBox("Add " & mName & " without an invoice?", vbYesNo + vbQuestion, "Ledger") <> vbYes Then
        Exit Sub
    End If
    On Error GoTo Fail
    Start_
    n = sorted.Count
    For i = 1 To n
        k = NewRow(w, 2, 20)
        SetCell w, k, 1, serial
        SetCell w, k, 2, sorted.Item(i)
        SetCell w, k, 3, nets(i)
        If inv <> "" Then
            share = Round(total / n, 2)
            If i = n Then share = Round(total - share * (n - 1), 2)
            SetCell w, k, 4, share
            SetCell w, k, 5, Round(share * 0.18, 2)
            SetCell w, k, 14, inv
        End If
    Next i
    Finish_
    MsgBox mName & " added for " & n & " vehicles." & vbLf & "The bills table on the right has picked it up.", vbInformation, "Ledger"
    Exit Sub
Fail:
    Oops "Ledger"
End Sub

Private Function InMonth(ByVal v As Variant, ByVal serial As Long) As Boolean
    If IsEmpty(v) Then Exit Function
    If Not IsNumeric(v) Then Exit Function
    InMonth = (CLng(v) = serial)
End Function

Private Function SortedList(c As Collection) As Collection
    Dim out As Collection, v As Variant, i As Long, ok As Boolean
    Set out = New Collection
    For Each v In c
        ok = False
        For i = 1 To out.Count
            If out.Item(i) > v Then out.Add v, , i: ok = True: Exit For
        Next i
        If Not ok Then out.Add v
    Next v
    Set SortedList = out
End Function

'------------------------------------------------------------------
' Trips loaded before a date: their looked-up figures (diesel, DEF, driver pay, recon) become plain
' values. The file stays as fast as today however long the register grows.
Sub FreezeOldTrips()
    Dim w As Worksheet, h As Worksheet, r As Long, c As Variant, last As Long, n As Long, s As String, upTo As Date
    Set w = ThisWorkbook.Worksheets(TR): Set h = ThisWorkbook.Worksheets("HSD Data")
    s = InputBox("Fix the diesel, DEF, driver pay and recon figures of trips loaded before this date as plain values." & vbLf & "(Do it for months already settled with SSFC. Later changes in HSD Data won't reach them.)", "Fix old trips", Format(DateSerial(Year(Date), Month(Date) - 3, 1), "dd-mmm-yyyy"))
    If s = "" Then Exit Sub
    If Not IsDate(s) Then MsgBox "That isn't a date.", vbExclamation: Exit Sub
    upTo = CDate(s)
    On Error GoTo Fail
    Start_
    last = w.Cells(w.Rows.Count, 3).End(xlUp).Row
    For r = 3 To last
        If w.Cells(r, 5).Value <> "" And w.Cells(r, 7).Value <> "" Then
            If w.Cells(r, 5).Value2 < CDbl(upTo) Then
                For Each c In Array(2, 14, 16, 17, 18, 19, 20, 21, 22, 24, 44, 45, 46, 47, 48, 49, 50)
                    If w.Cells(r, c).HasFormula Then SetCell w, r, c, w.Cells(r, c).Value2: n = n + 1
                Next c
            End If
        End If
    Next r
    For r = 2 To h.Cells(h.Rows.Count, 3).End(xlUp).Row
        If h.Cells(r, 11).HasFormula And h.Cells(r, 1).Value2 < CDbl(upTo) Then SetCell h, r, 11, h.Cells(r, 11).Value2: n = n + 1
    Next r
    Finish_
    MsgBox n & " figures fixed as values.", vbInformation, "Fix old trips"
    Exit Sub
Fail:
    Oops "Fix old trips"
End Sub

' the last save, taken back line by line (only the last one)
Sub UndoLastSave()
    Dim u As Worksheet, w As Worksheet, r As Long, last As Long, rr As Long, lo As Object, gone As Boolean
    Set u = UndoSheet()
    last = Val(u.Range("B1").Value)
    If last < 2 Then MsgBox "Nothing to undo.", vbInformation, "Undo": Exit Sub
    If MsgBox("Take back the last save (" & Format(u.Range("A1").Value, "dd-mmm hh:mm") & ")?", vbYesNo + vbQuestion, "Undo") <> vbYes Then Exit Sub
    Application.ScreenUpdating = False
    calcWas = Application.Calculation
    Application.Calculation = xlCalculationManual
    For r = last To 2 Step -1
        Set w = ThisWorkbook.Worksheets(CStr(u.Cells(r, 1).Value))
        rr = u.Cells(r, 2).Value
        Select Case CStr(u.Cells(r, 4).Value)
            Case "N"
                gone = False
                Set lo = Nothing
                On Error Resume Next
                Set lo = w.ListObjects(1)
                If Not lo Is Nothing Then lo.ListRows(rr - lo.HeaderRowRange.Row).Delete: gone = (Err.Number = 0)
                On Error GoTo 0
                If Not gone Then w.Range(w.Cells(rr, 1), w.Cells(rr, 52)).ClearContents
            Case "F": SetFormula w.Cells(rr, u.Cells(r, 3).Value), CStr(u.Cells(r, 5).Value)
            Case "E": w.Cells(rr, u.Cells(r, 3).Value).ClearContents
            Case Else: w.Cells(rr, u.Cells(r, 3).Value).Value = u.Cells(r, 5).Value
        End Select
    Next r
    u.Cells.ClearContents
    Finish_
    MsgBox "The last save has been taken back.", vbInformation, "Undo"
End Sub

Private Sub Oops(ByVal what As String)
    Dim m As String: m = Err.Description
    On Error Resume Next
    Finish_
    MsgBox "Stopped: " & m & vbLf & vbLf & "Press 'Undo last save' to take back anything already written.", vbCritical, what
End Sub
